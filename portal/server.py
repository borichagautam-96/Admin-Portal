"""
High-performance Corporate Admin Services Portal Server.
Built with Python 3 Standard Library (http.server, sqlite3, json, urllib, datetime).
Implements full REST API, role-based authorization simulation, conflict engine,
task automation, audit logging, analytics aggregation, and static asset serving.
"""

from portal import env_loader  # loads .env before any module reads settings
import http.server
import http.cookies
import collections
import hmac
import html as _html
import logging
import secrets
import ssl
import socket
import sys
import threading
import time
import socketserver
import urllib.parse
import json
import sqlite3
import os
import io
import re
import mimetypes
from datetime import datetime, date, timedelta
import openpyxl
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.styles import Alignment, Font
from portal import db
from portal import device_forms
from portal import feedback
from portal import ratings
from portal import hub
from portal import roomfinder
from portal import ad_auth
from portal import passwords
from portal import email_service
from portal import mailer
from portal import analytics
from portal import search as portal_search

DEFAULT_PORT = 8000
PORT = int(os.environ.get('PORT', DEFAULT_PORT))
PACKAGE_DIR = os.path.dirname(os.path.abspath(__file__))
BASE_DIR = os.path.dirname(PACKAGE_DIR)          # project root: .env, certs/, the default database
STATIC_DIR = os.path.join(PACKAGE_DIR, 'static')

# Sites offered on the first-login profile screen.
SITES = ['Powai', 'Talegaon']

# Role groups. Hierarchy: Super Admin > Admin Executive > Admin Manager >
# Admin Supervisor > Employee. ADMIN_ROLES may work the admin screens;
# MANAGER_ROLES may also manage users and approvals.
ADMIN_ROLES = ('SUPER_ADMIN', 'ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR')
MANAGER_ROLES = ('SUPER_ADMIN', 'ADMIN_MANAGER')
ROLE_RANK = {'SUPER_ADMIN': 1, 'ADMIN_EXECUTIVE': 2, 'ADMIN_MANAGER': 3, 'ADMIN_SUPERVISOR': 4, 'DEPARTMENT_HEAD': 5, 'EMPLOYEE': 6}

# ---------------------------------------------------------------------------
# Sessions: one per browser, identified by an HttpOnly cookie. Nothing is
# shared between users, and nobody is logged in until they authenticate.
# ---------------------------------------------------------------------------
SESSION_COOKIE = 'portal_session'
SESSION_TTL = int(os.environ.get('SESSION_IDLE_MINUTES', '60')) * 60        # idle lifetime in seconds
SESSION_MAX_AGE = int(os.environ.get('SESSION_MAX_HOURS', '12')) * 3600     # absolute lifetime
SESSIONS = {}                      # token -> {'user_id', 'employee_id', 'ldap_profile', 'last_seen', 'created', 'csrf'}
_SESSIONS_LOCK = threading.Lock()
_ctx = threading.local()           # per-request: session dict, token, Set-Cookie header

# Endpoints that work without being logged in (login itself and the lookup
# lists the login page needs while it loads).
PUBLIC_API_PATHS = {
    '/api/auth/login', '/api/auth/logout', '/api/auth/current_user', '/api/auth/config',
}

# Failed-login throttles (sliding windows):
#   5 failures per (client, PS number) per 5 min, 10 per PS number from anywhere
#   per 15 min, and 30 per client per 5 min (password spraying).
_FAILED_LOGINS = {}
_FAIL_LIMIT = 5
_FAIL_WINDOW = 300
_FAIL_LIMIT_ACCOUNT = 10
_FAIL_WINDOW_ACCOUNT = 900
_FAIL_LIMIT_CLIENT = 30
_FAILED_LOCK = threading.Lock()

# Request limits
MAX_BODY_BYTES = 1024 * 1024        # 1 MB of JSON is far more than any form sends

# File attachments on a request: one raw file per upload (not JSON), kept on disk outside the web root.
MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
MAX_ATTACHMENTS_PER_REQUEST = 20
STATIONERY_LEAD_DAYS = 10                                   # stationery is needed by: the day the request is raised + this many days
ATTACHMENT_LOCKED_STATUSES = ('COMPLETED', 'REJECTED', 'CANCELLED')     # only an admin removes files from a finished request
# Stationery: the stages each administrator step may start from, and how to word a refusal
_STN_PRE_ISSUE = ('SUBMITTED', 'UNDER_REVIEW')
STATIONERY_ACTION_STAGES = {
    'APPROVE': _STN_PRE_ISSUE,
    'PARTIAL_APPROVE': _STN_PRE_ISSUE,
    'ISSUE': ('APPROVED', 'PARTIALLY_APPROVED', 'PARTIALLY_ISSUED'),
    'PARTIAL_ISSUE': ('APPROVED', 'PARTIALLY_APPROVED', 'PARTIALLY_ISSUED'),
    'COMPLETE': ('ISSUED', 'PARTIALLY_ISSUED'),
    'REJECT': _STN_PRE_ISSUE + ('APPROVED', 'PARTIALLY_APPROVED'),
}
STATIONERY_ACTION_VERB = {'APPROVE': 'approved', 'PARTIAL_APPROVE': 'approved', 'ISSUE': 'issued', 'PARTIAL_ISSUE': 'issued',
                          'COMPLETE': 'completed', 'REJECT': 'rejected'}
ATTACHMENT_TYPES = {
    '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.csv': 'text/csv', '.txt': 'text/plain',
}
ATTACHMENT_TYPES_TEXT = 'PDF, PNG/JPG images, Word, Excel, PowerPoint, CSV and text files'
MAX_STRING_LEN = 20000
MAX_JSON_DEPTH = 8
MAX_LIST_ITEMS = 500
SOCKET_TIMEOUT = 30                 # seconds: stops slow-client (slowloris) connections hogging threads

# Optional built-in TLS (otherwise terminate TLS at a reverse proxy).
def _app_path(path):
    path = (path or '').strip()
    return path if not path or os.path.isabs(path) else os.path.join(BASE_DIR, path)


SSL_CERTFILE = _app_path(os.environ.get('SSL_CERTFILE', ''))
SSL_KEYFILE = _app_path(os.environ.get('SSL_KEYFILE', ''))
TLS_ENABLED = bool(SSL_CERTFILE and SSL_KEYFILE)
# Extra origins allowed to call the API (only needed behind a proxy that rewrites Host).
ALLOWED_ORIGINS = {o.strip().lower() for o in os.environ.get('ALLOWED_ORIGINS', '').split(',') if o.strip()}
HOST = os.environ.get('HOST', '').strip()   # '' = every interface; forced to loopback in development mode

PRIORITIES = ('NORMAL', 'HIGH', 'URGENT')

# Flood protection, per minute. A signed-in person is counted on their own session, so a noisy neighbour on the
# same office / VPN address (or a scanner) cannot lock them out; anonymous requests are counted per address.
RATE_LIMIT = int(os.environ.get('API_RATE_LIMIT_PER_MIN', '1200'))              # per signed-in session
RATE_LIMIT_ANON = int(os.environ.get('API_RATE_LIMIT_ANON_PER_MIN', '300'))     # per address, not signed in
_RATE = {}
_RATE_LOCK = threading.Lock()

CSP = "; ".join([
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
])

logger = logging.getLogger('portal')
if not logger.handlers:
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(name)s: %(message)s')


class BadRequest(Exception):
    """Raised for malformed input; answered with HTTP 400."""


def sanitize_json(value, depth=0):
    """Bound and clean a decoded JSON body: depth, list size, string length, control characters."""
    if depth > MAX_JSON_DEPTH:
        raise BadRequest("Request data is nested too deeply.")
    if isinstance(value, str):
        if len(value) > MAX_STRING_LEN:
            raise BadRequest("A text value is too long.")
        # drop control characters except tab / newline / carriage return
        return re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]', '', value)
    if isinstance(value, list):
        if len(value) > MAX_LIST_ITEMS:
            raise BadRequest("Too many items in the request.")
        return [sanitize_json(v, depth + 1) for v in value]
    if isinstance(value, dict):
        if len(value) > 200:
            raise BadRequest("Too many fields in the request.")
        return {str(k)[:100]: sanitize_json(v, depth + 1) for k, v in value.items()}
    if isinstance(value, float) and (value != value or value in (float('inf'), float('-inf'))):
        raise BadRequest("Invalid number.")
    return value


_NUMERIC_KEY = re.compile(r'(qty|quantity|count|attendees|capacity|rate|amount|people|size)', re.I)

# The screens limit these fields; the server must too, because requests can be sent without the screens.
BUSINESS_MAX = {
    'quantity': 9999, 'qty': 9999,
    'internal_attendees': 2000, 'customer_attendees': 2000, 'visitor_attendees': 2000, 'other_attendees': 2000,
    'foreign_national_attendees': 2000, 'total_attendees': 2000, 'attendee_count': 2000,
    'table_count': 50, 'chair_count': 200, 'garland_count': 50, 'coconut_count': 50, 'sweets_count': 500,
    'tea_count': 200, 'coffee_count': 200, 'buttermilk_count': 200, 'biscuits_count': 200,
    'water_bottle_count': 200, 'snacks_count': 200, 'bouquet_count': 50,
}


def check_numbers(value, key=''):
    """Quantities, counts and amounts must be sane, non-negative numbers."""
    if isinstance(value, dict):
        for k, v in value.items():
            check_numbers(v, k)
    elif isinstance(value, list):
        for v in value:
            check_numbers(v, key)
    elif _NUMERIC_KEY.search(key or '') and isinstance(value, (int, float)) and not isinstance(value, bool):
        if value < 0 or value > 10_000_000:
            raise BadRequest(f"'{key}' must be between 0 and 10,000,000.")
        limit = BUSINESS_MAX.get((key or '').lower())
        if limit is not None and value > limit:
            raise BadRequest(f"'{key}' cannot be more than {limit}.")


PANTRY_SNACK_WORDS = ['BISCUIT', 'COOKIE', 'SNACK', 'SAVORY', 'SAVOURY', 'NUT', 'ALMOND', 'CASHEW', 'DRY_FRUIT', 'DRY FRUIT', 'FRUIT', 'CANDY', 'MINT', 'SAMOSA', 'SANDWICH', 'SWEET', 'POHA', 'PUFF']
PANTRY_BEVERAGE_WORDS = ['TEA', 'COFFEE', 'CHAI', 'JUICE', 'WATER', 'BEVERAGE', 'DRINK', 'BUTTERMILK', 'SODA', 'LATTE', 'ESPRESSO', 'SMOOTHIE']


def pantry_beverage_keys(cursor):
    """Item keys of the pantry master catalogue that count toward the beverage quota."""
    cursor.execute("SELECT item_key, display_name, extra_data FROM master_data WHERE category = 'pantry_item'")
    keys = set()
    for row in cursor.fetchall():
        key = row['item_key'].upper()
        text = f"{key} {(row['display_name'] or '').upper()}"
        is_bev = False
        if row['extra_data']:
            try:
                flag = json.loads(row['extra_data']).get('is_beverage')
                if flag in (True, 'true', '1', 1):
                    is_bev = True
                elif flag in (False, 'false', '0', 0):
                    is_bev = False
            except Exception:
                pass
        if any(w in text for w in PANTRY_SNACK_WORDS):
            is_bev = False
        elif any(w in text for w in PANTRY_BEVERAGE_WORDS) and is_bev is not False:
            is_bev = True
        if is_bev:
            keys.add(key)
    return keys


MAX_SERVINGS = 4                                         # beverage servings in one booking (the main one + 3 more)
SERVE_TIME_RE = re.compile(r'^([01]\d|2[0-3]):[0-5]\d$')
CASHEW_WORDS = ('ALMOND', 'CASHEW', 'DRY_FRUIT')
PANTRY_OPEN, PANTRY_CLOSE = '08:30', '17:30'              # pantry service hours


def pantry_hours_error(start_time, end_time, tea_time=None):
    """Why a pantry request's times fall outside service hours (08:30-17:30), or None when they are fine."""
    def clean(value):
        value = str(value or '').strip()
        if len(value) == 4 and value[1] == ':':           # 8:30 -> 08:30
            value = '0' + value
        return value[:5]
    start, end, tea = clean(start_time), clean(end_time), clean(tea_time)
    for label, value in (('Time From', start), ('Time To', end)):
        if not SERVE_TIME_RE.match(value):
            return f"{label} is not a valid time (use HH:MM)."
    if start < PANTRY_OPEN or end > PANTRY_CLOSE:
        return "Pantry service is available only between 8:30 AM and 5:30 PM."
    if tea:
        if not SERVE_TIME_RE.match(tea):
            return "Time of Tea / Beverage Serving is not a valid time (use HH:MM)."
        if tea < PANTRY_OPEN or tea > PANTRY_CLOSE:
            return "Tea / beverage serving must be between 8:30 AM and 5:30 PM."
    return None


def _serving_number(item):
    try:
        number = int(item.get('serving_no') or 1)
    except (TypeError, ValueError):
        raise BadRequest("Invalid serving number.")
    if not 1 <= number <= MAX_SERVINGS:
        raise BadRequest(f"A booking can have at most {MAX_SERVINGS} beverage servings.")
    return number


def enforce_beverage_quota(cursor, items, total_attendees):
    """In each serving, all beverages combined cannot exceed the number of attendees (snacks are not limited)."""
    beverage_keys = pantry_beverage_keys(cursor)
    totals = {}
    for item in items or []:
        if not isinstance(item, dict):
            continue
        stype = str(item.get('service_type') or '').upper()
        qty = int(item.get('quantity') or 0)
        if qty < 0:
            raise BadRequest("Quantities cannot be negative.")
        if stype in beverage_keys and not any(w in stype for w in PANTRY_SNACK_WORDS):
            number = _serving_number(item)
            totals[number] = totals.get(number, 0) + qty
    for number, total in sorted(totals.items()):
        if total > total_attendees:
            where = f" in serving {number}" if len(totals) > 1 else ""
            raise BadRequest(f"Total summation of all beverages{where} ({total}) cannot exceed total attendees count ({total_attendees}).")


def room_cashew_bowls(cursor, room_id):
    """How many bowls of Almond & Cashew that room carries (0 = not set for the room)."""
    if not room_id:
        return 0
    row = cursor.execute("SELECT cashew_bowls FROM conference_rooms WHERE id = ?", (room_id,)).fetchone()
    return int(row['cashew_bowls'] or 0) if row else 0


def prepare_conference_services(cursor, services, room_id, customer_att, default_time):
    """The rows to store for a booking's services: (service_type, quantity, other_description, serving_no, serve_time).

    * Almond & Cashew goes to customers only, and the number of bowls is fixed by the room, not typed by the person booking.
    * Beverages belong to a serving (1 = the main one, up to MAX_SERVINGS) and carry the time they are served.
    * Snacks and other items are not tied to a serving."""
    beverage_keys = pantry_beverage_keys(cursor)
    bowls = room_cashew_bowls(cursor, room_id)
    rows, cashew_done = [], False
    for item in services or []:
        if not isinstance(item, dict):
            item = {'service_type': item, 'quantity': 1}
        stype = item.get('service_type')
        if not stype:
            continue
        key = str(stype).upper()
        qty = int(item.get('quantity', 1) or 0)
        desc = item.get('other_description')
        if any(w in key for w in CASHEW_WORDS):
            if customer_att <= 0 or qty <= 0 or cashew_done:
                continue
            cashew_done = True
            rows.append((stype, bowls if bowls > 0 else qty, desc, 1, None))
            continue
        number, serve_time = 1, None
        if key in beverage_keys and not any(w in key for w in PANTRY_SNACK_WORDS):
            if qty <= 0:
                continue
            number = _serving_number(item)
            serve_time = str(item.get('serve_time') or '').strip()
            if not serve_time:
                if number > 1:
                    raise BadRequest(f"Please enter the time for beverage serving {number}.")
                serve_time = default_time or ''
            if serve_time and not SERVE_TIME_RE.match(serve_time):
                raise BadRequest(f"The serving time '{serve_time[:20]}' is not a valid time (use HH:MM).")
        rows.append((stype, qty, desc, number, serve_time or None))
    return rows


def notify_shop_round(conn, request_id, requester, info, attendees, add_req):
    """Tell the shop round team (To / Cc are set under Settings) that a booking asks for a shop round.
    A mail problem must never fail the booking."""
    try:
        room_row = conn.execute("SELECT * FROM conference_rooms WHERE id = ?", (info.get('room_id'),)).fetchone()
        room = dict(room_row) if room_row else {'room_name': info.get('location', '')}
        data = dict(info, id=request_id)
        email_service.send_shop_round_email(conn, data, room, requester, info['shops'], attendees, add_req)
    except Exception as err:
        print(f"Error dispatching Shop Round email: {err}")


def shop_round_requested(value):
    return str(value or '').strip().upper() not in ('', 'NONE')


# ----------------------------------------------------------------------------------------------
# IT support mail: every request that needs the IT team (sound system / PA audio) is mailed to the IT
# addresses (Master Data > IT email; by default G. Uday Kiran and the Talegaon IT helpdesk).
# Where IT is needed: Conference Room "IT Sound System & PA Audio" and Flag Off "PA System Required".
# ----------------------------------------------------------------------------------------------
IT_LIVE_STATUSES_EXCLUDED = ('DRAFT', 'CANCELLED', 'REJECTED')


def it_support_details(conn, request_id):
    """What the IT team has to set up for a request, read from the database; None for requests IT never handles."""
    req = conn.execute("""
        SELECT r.*, u.name AS requester_name, u.employee_id AS requester_emp, u.email AS requester_email,
               d.department_name AS requester_dept
        FROM requests r LEFT JOIN users u ON u.id = r.created_by_id
        LEFT JOIN departments d ON d.id = u.department_id WHERE r.id = ?""", (request_id,)).fetchone()
    if not req:
        return None
    req = dict(req)
    if req['request_type'] == 'CONFERENCE_ROOM':
        row = conn.execute("""
            SELECT cb.total_attendees, car.it_sound_system_required AS it_sound, cr.room_name, cr.location AS room_location,
                   cr.capacity AS room_capacity
            FROM conference_bookings cb
            LEFT JOIN conference_additional_requirements car ON car.conference_booking_id = cb.id
            LEFT JOIN conference_rooms cr ON cr.id = cb.conference_room_id
            WHERE cb.request_id = ?""", (request_id,)).fetchone()
        if not row:
            return None
        needed = row['it_sound'] in (1, '1', True)
        event, attendees = 'CONFERENCE', row['total_attendees']
        place = {'room_name': row['room_name'] or req.get('location') or 'Conference Room',
                 'room_location': row['room_location'] or req.get('location') or '-', 'room_capacity': row['room_capacity'] or '-'}
        equipment = ['PA sound system, microphones, amplifier and speakers']
    elif req['request_type'] == 'FLAG_OFF':
        row = conn.execute("""
            SELECT f.attendee_count, its.pa_system_required, its.laptop_count, its.speaker_count, its.microphone_count,
                   its.other_equipment
            FROM flag_off_requests f LEFT JOIN flag_off_it_support its ON its.flag_off_request_id = f.id
            WHERE f.request_id = ?""", (request_id,)).fetchone()
        if not row:
            return None
        needed = row['pa_system_required'] in (1, '1', True)
        event, attendees = 'FLAG_OFF', row['attendee_count']
        place = {'room_name': req.get('location') or 'Flag-off venue', 'room_location': req.get('location') or '-',
                 'room_capacity': '-'}
        equipment = ['PA sound system and podium']
        for count, label in ((row['speaker_count'], 'speaker'), (row['microphone_count'], 'microphone'),
                             (row['laptop_count'], 'laptop')):
            if count and int(count) > 0:
                equipment.append('%d %s%s' % (int(count), label, '' if int(count) == 1 else 's'))
        other = str(row['other_equipment'] or '').strip()
        if other and other.upper() not in ('NONE', 'PA SOUND SYSTEM', 'PA SOUND SYSTEM & PODIUM'):
            equipment.append(other)
    else:
        return None
    return {
        'needed': needed, 'event': event, 'status': req['status'], 'equipment': equipment, 'place': place,
        'req': {'id': req['id'], 'request_number': req['request_number'], 'meeting_title': req['meeting_title'],
                'request_date': req['request_date'], 'start_time': req['start_time'], 'end_time': req['end_time'],
                'project_code': req['project_code'], 'priority': req['priority'], 'total_attendees': attendees or 0},
        'requester': {'name': req['requester_name'] or '', 'employee_id': req['requester_emp'] or '',
                      'department_name': req['requester_dept'] or '', 'email': req['requester_email'] or ''},
    }


def _it_live(details):
    return bool(details and details['needed'] and details['status'] not in IT_LIVE_STATUSES_EXCLUDED)


def _it_key(details):
    """What the IT team works from: when, where and what. A change in any of these is worth a new mail."""
    r = details['req']
    return (r['request_date'], r['start_time'], r['end_time'], details['place']['room_name'], tuple(details['equipment']))


def notify_it_support(conn, request_id, change='NEW', details=None):
    """Mail the IT team about one request. A mail problem must never fail the request."""
    try:
        details = details or it_support_details(conn, request_id)
        if not details:
            return None
        return email_service.send_it_sound_system_email(conn, details['req'], details['place'], details['requester'], None,
                                                        change=change, event=details['event'],
                                                        equipment=details['equipment'])
    except Exception as err:
        print(f"Error dispatching IT support email: {err}")
        return None


def notify_it_after_change(conn, request_id, before):
    """After a request was edited: tell IT it is new to them, changed, or no longer needed (nothing when nothing changed for IT)."""
    after = it_support_details(conn, request_id)
    was, now = _it_live(before), _it_live(after)
    if now and not was:
        notify_it_support(conn, request_id, 'NEW', after)
    elif was and not now:
        notify_it_support(conn, request_id, 'CANCELLED', before)
    elif was and now and _it_key(before) != _it_key(after):
        notify_it_support(conn, request_id, 'UPDATED', after)


def clean_header_text(text, limit=200):
    """Single-line text safe to use in email headers / filenames."""
    return re.sub(r'[\r\n\x00-\x1f\x7f]+', ' ', str(text or '')).strip()[:limit]


def attachments_dir():
    """Where uploaded files live: next to the database (not under static/), or ATTACHMENTS_DIR when set."""
    configured = _app_path(os.environ.get('ATTACHMENTS_DIR', ''))
    return configured or os.path.join(os.path.dirname(os.path.abspath(db.DB_FILE)), 'attachments')


def human_size(num_bytes):
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.1f} MB"
    return f"{max(1, round(num_bytes / 1024))} KB"


def attachment_content_ok(ext, data):
    """The bytes must look like what the extension claims (a renamed program is not a PDF)."""
    if ext == '.pdf':
        return b'%PDF-' in data[:1024]
    if ext == '.png':
        return data.startswith(b'\x89PNG\r\n\x1a\n')
    if ext in ('.jpg', '.jpeg'):
        return data.startswith(b'\xff\xd8\xff')
    if ext in ('.docx', '.xlsx', '.pptx'):
        return data.startswith(b'PK\x03\x04')
    if ext in ('.doc', '.xls', '.ppt'):
        return data.startswith(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')
    return b'\x00' not in data           # .txt / .csv: plain text has no NUL bytes


EMAIL_RE = re.compile(r'^[^@\s]{1,64}@[^@\s]+\.[^@\s]+$')
EMP_ID_RE = re.compile(r'^[A-Za-z0-9._-]{1,64}$')
DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')


def can_manage_role(actor_role, target_role):
    """Super Admin manages every role; everyone else only roles strictly below their own."""
    if actor_role == 'SUPER_ADMIN':
        return True
    return ROLE_RANK.get(target_role, 6) > ROLE_RANK.get(actor_role, 6)


class _SessionProxy:
    """Dict-like view of the current request's session."""

    def _d(self):
        return getattr(_ctx, 'session', None) or {}

    def get(self, key, default=None):
        return self._d().get(key, default)

    def __getitem__(self, key):
        return self._d()[key]

    def __setitem__(self, key, value):
        sess = getattr(_ctx, 'session', None)
        if sess is not None:
            sess[key] = value


CURRENT_SESSION = _SessionProxy()

def get_current_user(conn):
    if CURRENT_SESSION.get('user_id') is None:
        return None
    cursor = conn.cursor()
    cursor.execute("""
    SELECT u.*, r.name as role_name, r.display_name as role_display_name, d.department_name, d.department_code
    FROM users u
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN departments d ON u.department_id = d.id
    WHERE u.id = ?
    """, (CURRENT_SESSION['user_id'],))
    row = cursor.fetchone()
    if row:
        user = dict(row)
        user.pop('password_hash', None)  # never leaves the server
        return user
    return None

def log_audit(conn, user_id, request_id, action, old_val, new_val, remarks, ip=None):
    ip = ip or getattr(_ctx, 'client_ip', None) or '127.0.0.1'
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO audit_logs (user_id, request_id, action, old_value, new_value, remarks, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (user_id, request_id, action, str(old_val) if old_val is not None else None, 
          str(new_val) if new_val is not None else None, remarks, ip))
    conn.commit()

def create_notification(conn, user_id, request_id, notif_type, title, message, mail=None, email=True):
    """In-app notification, plus the formal e-mail (unless email=False). `mail` carries extra letter details (approver, reason ...)."""
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO notifications (user_id, request_id, notification_type, title, message, is_read)
    VALUES (?, ?, ?, ?, ?, 0)
    """, (user_id, request_id, notif_type, title, message))
    if email:
        mailer.queue_mail(conn, user_id, notif_type, request_id, title, message, detail=mail)
    conn.commit()


ADMIN_ALERT_USER_ID = 6      # the Admin Manager who sees these alerts in the bell


def notify_admin_team(conn, request_id, notif_type, title, message, mail=None, requester_id=None):
    """An alert for the Admin team: the bell notification as before, and ONE letter with the Admin To list in To and
    the Admin Cc list in Cc (Master Data > IT email). The person who raised the request (`requester_id`) is copied.
    When no To address is set the Admin Manager is mailed personally, as before.
    Returns True when the team letter was queued, so the requester needs no separate acknowledgement."""
    team = email_service.get_admin_recipients(conn)
    sent = False
    if team['enabled'] and team['to']:
        requester = mailer.user_address(conn, requester_id) if requester_id else None
        cc = ([requester] if requester else []) + team['cc']
        sent = mailer.queue_team_mail(conn, team['to'], cc, notif_type, request_id, title, message, detail=mail)
    create_notification(conn, ADMIN_ALERT_USER_ID, request_id, notif_type, title, message, mail=mail, email=not sent)
    return sent

def generate_request_number(conn, req_type):
    cursor = conn.cursor()
    prefix_map = {
        'CONFERENCE_ROOM': 'CR',
        'PANTRY': 'PAN',
        'FLAG_OFF': 'FO',
        'FAT': 'FAT',
        'FAT_ARRANGEMENT': 'FAT',
        'FATS_ARRANGEMENT': 'FAT',
        'INDUSTRIAL_VISIT': 'IV',
        'IV': 'IV'
    }
    prefix = prefix_map.get(req_type, 'REQ')
    year = datetime.now().year
    
    # Find max sequence for current prefix and year
    cursor.execute("""
    SELECT request_number FROM requests 
    WHERE request_number LIKE ?
    ORDER BY id DESC LIMIT 1
    """, (f"{prefix}-{year}-%",))
    row = cursor.fetchone()
    if row:
        try:
            last_seq = int(row['request_number'].split('-')[-1])
            new_seq = last_seq + 1
        except Exception:
            new_seq = 1
    else:
        new_seq = 1
    
    return f"{prefix}-{year}-{new_seq:04d}"

def parse_tallies_text(tallies_text):
    if not tallies_text or not str(tallies_text).strip():
        return []
    text = str(tallies_text).strip()
    raw_lines = [l.strip() for l in text.split('\n') if l.strip()]
    cleaned_lines = []
    for l in raw_lines:
        if re.match(r'^(internal|visitors?|foreign(\s+nationals)?|attendees?|guests?)\s*:?$', l, re.IGNORECASE):
            continue
        cleaned = re.sub(r'^\d+[\.\)\s\-]+', '', l).strip()
        if cleaned:
            cleaned_lines.append(cleaned)
    if not cleaned_lines:
        return []
    entries = []
    blocks = [b.strip() for b in text.split('\n\n') if b.strip()]
    if len(blocks) > 1 or (len(blocks) == 1 and len(cleaned_lines) <= 2):
        for b in blocks:
            blines = [re.sub(r'^\d+[\.\)\s\-]+', '', l).strip() for l in b.split('\n') if l.strip() and not re.match(r'^(internal|visitors?|foreign(\s+nationals)?|attendees?|guests?)\s*:?$', l.strip(), re.IGNORECASE)]
            if len(blines) >= 2:
                entries.append((blines[0], ' '.join(blines[1:])))
            elif len(blines) == 1:
                if ' - ' in blines[0]:
                    p = blines[0].split(' - ', 1)
                    entries.append((p[0].strip(), p[1].strip()))
                else:
                    entries.append((blines[0], ''))
    else:
        i = 0
        while i < len(cleaned_lines):
            curr = cleaned_lines[i]
            if ' - ' in curr:
                p = curr.split(' - ', 1)
                entries.append((p[0].strip(), p[1].strip()))
                i += 1
            elif i + 1 < len(cleaned_lines):
                entries.append((curr, cleaned_lines[i + 1]))
                i += 2
            else:
                entries.append((curr, ''))
                i += 1
    return entries

def with_required_by(row):
    """A requirement is needed LEAD days after it was raised. Older rows that never stored the date get it worked out here."""
    if not row.get('required_by_date') and row.get('request_date'):
        try:
            row['required_by_date'] = (date.fromisoformat(row['request_date'][:10]) + timedelta(days=STATIONERY_LEAD_DAYS)).isoformat()
        except ValueError:
            pass
    return row


def stationery_export_rows(conn, status_filter='', search=''):
    """Every submitted requirement with its items, one row per item, honouring the status and search shown on the screen."""
    sql = """
    SELECT sr.requirement_no, sr.request_date, sr.required_by_date, sr.status, sr.project_debit_code, sr.delivery_location,
           sr.remarks, sr.admin_remarks, u.name AS requested_by, u.employee_id, d.department_name,
           sri.item_code_snapshot, sri.item_name_snapshot, sri.uom_snapshot, sri.rate_per_uom_snapshot,
           sri.requested_qty, sri.approved_qty, sri.issued_qty, sri.amount
    FROM stationery_requirements sr
    LEFT JOIN users u ON u.id = sr.created_by_id
    LEFT JOIN departments d ON d.id = sr.department_id
    LEFT JOIN stationery_requirement_items sri ON sri.requirement_id = sr.id
    WHERE sr.status != 'DRAFT'"""
    params = []
    if status_filter and status_filter != 'ALL':
        if status_filter == 'PENDING_APPROVAL':
            sql += " AND sr.status IN ('SUBMITTED', 'UNDER_REVIEW')"
        elif status_filter == 'PENDING_ISSUE':
            sql += " AND sr.status IN ('APPROVED', 'PARTIALLY_APPROVED')"
        else:
            sql += " AND sr.status = ?"
            params.append(status_filter)
    if search:
        like = f"%{search}%"
        sql += " AND (sr.requirement_no LIKE ? OR sr.project_debit_code LIKE ? OR sr.delivery_location LIKE ? OR u.name LIKE ? OR u.employee_id LIKE ?)"
        params += [like] * 5
    sql += " ORDER BY sr.id DESC, sri.id ASC LIMIT 20000"
    return [with_required_by(dict(r)) for r in conn.execute(sql, params).fetchall()]


def generate_stationery_excel(rows):
    """The stationery requirements as a workbook: a detailed sheet (one row per item) and a one-row-per-requirement summary."""
    def put(ws, row, col, value, bold=False):
        cell = ws.cell(row=row, column=col)
        cell.value = value
        if isinstance(value, str):
            cell.data_type = 's'          # text that starts with = + - @ stays text (no formula injection)
        if bold:
            cell.font = Font(bold=True)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Items'
    headers = ['Requirement No', 'Request Date', 'Required By', 'Status', 'Requested By', 'PS No', 'Department',
               'Project / Debit Code', 'Delivery Location', 'Item Code', 'Item', 'UOM', 'Rate (Rs.)',
               'Requested Qty', 'Approved Qty', 'Issued Qty', 'Amount (Rs.)', 'Remarks', 'Admin Remarks']
    for c, h in enumerate(headers, 1):
        put(ws, 1, c, h, bold=True)
    for r, row in enumerate(rows, 2):
        for c, value in enumerate([row['requirement_no'], row['request_date'], row['required_by_date'], (row['status'] or '').replace('_', ' '),
                                   row['requested_by'], row['employee_id'], row['department_name'], row['project_debit_code'],
                                   row['delivery_location'], row['item_code_snapshot'], row['item_name_snapshot'], row['uom_snapshot'],
                                   row['rate_per_uom_snapshot'], row['requested_qty'], row['approved_qty'], row['issued_qty'],
                                   row['amount'], row['remarks'], row['admin_remarks']], 1):
            put(ws, r, c, value)
    for c, h in enumerate(headers, 1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(c)].width = max(12, min(40, len(h) + 4))
    ws.freeze_panes = 'A2'

    summary = wb.create_sheet('Requirements')
    s_headers = ['Requirement No', 'Request Date', 'Required By', 'Status', 'Requested By', 'Department', 'Project / Debit Code',
                 'Items', 'Requested Qty', 'Approved Qty', 'Issued Qty', 'Total Amount (Rs.)']
    for c, h in enumerate(s_headers, 1):
        put(summary, 1, c, h, bold=True)
    grouped = {}
    for row in rows:
        g = grouped.setdefault(row['requirement_no'], dict(row, items=0, req=0, appr=0, iss=0, amount_sum=0.0))
        if row['item_code_snapshot']:
            g['items'] += 1
            g['req'] += row['requested_qty'] or 0
            g['appr'] += row['approved_qty'] or 0
            g['iss'] += row['issued_qty'] or 0
            g['amount_sum'] += row['amount'] or 0.0
    for r, g in enumerate(grouped.values(), 2):
        for c, value in enumerate([g['requirement_no'], g['request_date'], g['required_by_date'], (g['status'] or '').replace('_', ' '),
                                   g['requested_by'], g['department_name'], g['project_debit_code'], g['items'], g['req'], g['appr'],
                                   g['iss'], round(g['amount_sum'], 2)], 1):
            put(summary, r, c, value)
    for c, h in enumerate(s_headers, 1):
        summary.column_dimensions[openpyxl.utils.get_column_letter(c)].width = max(12, min(40, len(h) + 4))
    summary.freeze_panes = 'A2'

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def generate_tallies_excel(tallies_text, request_number="CR-2026-000010", request_date="2026-08-20"):
    wb = openpyxl.Workbook()
    ws = wb.active
    
    clean_req = re.sub(r'[\\/*?:\[\]]', '_', str(request_number))
    sheet_title = f"Name Tallies {clean_req}"[:31]
    ws.title = sheet_title
    
    ws.column_dimensions['A'].width = 120
    
    entries = parse_tallies_text(tallies_text)
    if not entries:
        entries = [(str(tallies_text).strip() or 'Attendee Name', '')]
        
    font_name = InlineFont(rFont='Cambria', sz=60, b=True, color='000000')
    font_desig = InlineFont(rFont='Cambria', sz=26, b=True, color='C00000')

    row_idx = 1
    for name, desig in entries:
        ws.row_dimensions[row_idx].height = 190
        cell = ws.cell(row=row_idx, column=1)
        
        clean_name = re.sub(r'^\d+[\.\)\s\-]+', '', name).strip()
        clean_desig = re.sub(r'^\d+[\.\)\s\-]+', '', desig).strip()
        
        if clean_desig:
            rich_string = CellRichText(
                TextBlock(font_name, clean_name),
                TextBlock(font_desig, f"\n{clean_desig}")
            )
            cell.value = rich_string
        else:
            rich_string = CellRichText(
                TextBlock(font_name, clean_name)
            )
            cell.value = rich_string
            
        cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        row_idx += 1

    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    return out.getvalue()

def generate_all_tallies_excel(all_records):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "All Name Tallies"
    ws.column_dimensions['A'].width = 120
    
    font_name = InlineFont(rFont='Cambria', sz=60, b=True, color='000000')
    font_desig = InlineFont(rFont='Cambria', sz=26, b=True, color='C00000')
    
    row_idx = 1
    for rec in all_records:
        tallies_text = rec.get('name_tallies', '')
        entries = parse_tallies_text(tallies_text)
        for name, desig in entries:
            ws.row_dimensions[row_idx].height = 190
            cell = ws.cell(row=row_idx, column=1)
            clean_name = re.sub(r'^\d+[\.\)\s\-]+', '', name).strip()
            clean_desig = re.sub(r'^\d+[\.\)\s\-]+', '', desig).strip()
            if clean_desig:
                rich_string = CellRichText(
                    TextBlock(font_name, clean_name),
                    TextBlock(font_desig, f"\n{clean_desig}")
                )
                cell.value = rich_string
            else:
                rich_string = CellRichText(
                    TextBlock(font_name, clean_name)
                )
                cell.value = rich_string
            cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
            row_idx += 1
            
    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    return out.getvalue()

def get_project_billing_summary(conn):
    cursor = conn.cursor()
    # Get all active requests grouped by project_code
    cursor.execute("""
    SELECT p_code FROM (
        SELECT COALESCE(NULLIF(TRIM(project_code), ''), 'GENERAL-OVERHEAD') as p_code
        FROM requests
        WHERE status NOT IN ('CANCELLED', 'REJECTED')
        UNION
        SELECT TRIM(project_debit_code) as p_code
        FROM stationery_requirements
        WHERE status NOT IN ('DRAFT', 'CANCELLED', 'REJECTED') AND TRIM(COALESCE(project_debit_code, '')) != ''
    )
    ORDER BY p_code ASC
    """)
    proj_rows = cursor.fetchall()
    
    # Master data for pretty display names
    cursor.execute("SELECT item_key, display_name, default_unit FROM master_data WHERE category = 'pantry_item'")
    master_pantry = {row['item_key']: {'name': row['display_name'], 'unit': row['default_unit'] or 'Units'} for row in cursor.fetchall()}
    
    billing_list = []
    for p_row in proj_rows:
        p_code = p_row['p_code']
        where_code = "r.project_code = ?" if p_code != 'GENERAL-OVERHEAD' else "(r.project_code IS NULL OR TRIM(r.project_code) = '')"
        params = (p_code,) if p_code != 'GENERAL-OVERHEAD' else ()
        
        # 1. Total requests & department breakdown
        cursor.execute(f"""
        SELECT COUNT(r.id) as total_requests,
               SUM(CASE WHEN r.request_type = 'CONFERENCE_ROOM' THEN 1 ELSE 0 END) as conf_count,
               SUM(CASE WHEN r.request_type = 'PANTRY' THEN 1 ELSE 0 END) as pantry_count,
               SUM(CASE WHEN r.request_type = 'FLAG_OFF' THEN 1 ELSE 0 END) as flag_off_count,
               GROUP_CONCAT(DISTINCT d.department_code) as depts
        FROM requests r
        LEFT JOIN departments d ON r.department_id = d.id
        WHERE {where_code} AND r.status NOT IN ('CANCELLED', 'REJECTED')
        """, params)
        base_stats = dict(cursor.fetchone() or {})
        
        # 2. Pantry Services (from Pantry Requests)
        cursor.execute(f"""
        SELECT ps.service_type, SUM(ps.quantity) as qty
        FROM pantry_services ps
        JOIN pantry_requests pr ON ps.pantry_request_id = pr.id
        JOIN requests r ON pr.request_id = r.id
        WHERE {where_code} AND r.status NOT IN ('CANCELLED', 'REJECTED')
        GROUP BY ps.service_type
        ORDER BY qty DESC
        """, params)
        pantry_items = []
        total_pantry_qty = 0
        for ps_row in cursor.fetchall():
            stype = ps_row['service_type']
            qty = ps_row['qty'] or 0
            total_pantry_qty += qty
            m_info = master_pantry.get(stype, {'name': stype.replace('_', ' ').title(), 'unit': 'Units'})
            pantry_items.append({
                'service_type': stype,
                'display_name': m_info['name'],
                'quantity': qty,
                'unit': m_info['unit']
            })

        # 3. Conference Refreshments & Meals
        cursor.execute(f"""
        SELECT cs.service_type, SUM(cs.quantity) as qty
        FROM conference_services cs
        JOIN conference_bookings cb ON cs.conference_booking_id = cb.id
        JOIN requests r ON cb.request_id = r.id
        WHERE {where_code} AND r.status NOT IN ('CANCELLED', 'REJECTED')
        GROUP BY cs.service_type
        """, params)
        conf_services = []
        for cs_row in cursor.fetchall():
            stype = cs_row['service_type']
            qty = cs_row['qty'] or 0
            total_pantry_qty += qty
            m_info = master_pantry.get(stype, {'name': stype.replace('_', ' ').title(), 'unit': 'Units'})
            conf_services.append({
                'service_type': stype,
                'display_name': m_info['name'],
                'quantity': qty,
                'unit': m_info['unit']
            })

        cursor.execute(f"""
        SELECT fa.meal_type, fa.breakfast_location, SUM(fa.count) as meal_count
        FROM food_arrangements fa
        JOIN conference_bookings cb ON fa.conference_booking_id = cb.id
        JOIN requests r ON cb.request_id = r.id
        WHERE {where_code} AND r.status NOT IN ('CANCELLED', 'REJECTED')
        GROUP BY fa.meal_type, fa.breakfast_location
        """, params)
        meals = []
        for m_row in cursor.fetchall():
            mtype = m_row['meal_type']
            loc = m_row['breakfast_location']
            cnt = m_row['meal_count'] or 0
            label = f"{mtype.replace('_', ' ').title()}"
            if loc:
                label += f" ({loc})"
            meals.append({'label': label, 'count': cnt})

        # 4. Flag Off Services
        cursor.execute(f"""
        SELECT COUNT(fo.id) as ceremony_count,
               SUM(COALESCE(fos.garland_vehicle_count, 0)) as garland_vehicle_count,
               SUM(COALESCE(fos.garland_count, 0)) as garland_count,
               SUM(COALESCE(fos.garland_small_count, 0)) as garland_small_count,
               SUM(COALESCE(fos.sweets_count, 0)) as sweets_count,
               SUM(COALESCE(fos.coconut_count, 0)) as coconut_count,
               SUM(CASE WHEN fos.lamp_required = 1 THEN 1 ELSE 0 END) as lamp_count
        FROM flag_off_requests fo
        JOIN requests r ON fo.request_id = r.id
        LEFT JOIN flag_off_services fos ON fo.id = fos.flag_off_request_id
        WHERE {where_code} AND r.status NOT IN ('CANCELLED', 'REJECTED')
        """, params)
        fo_stats = dict(cursor.fetchone() or {})

        # Additional flag off media/IT details
        cursor.execute(f"""
        SELECT 
            SUM(CASE WHEN foa.photographer_type = 'DRONE' THEN 1 ELSE 0 END) as drone_count,
            SUM(CASE WHEN foa.photographer_type IN ('ADMIN_PHOTOGRAPHER', 'PROFESSIONAL_EXTERNAL') THEN 1 ELSE 0 END) as photo_count,
            SUM(CASE WHEN foi.pa_system_required = 1 THEN 1 ELSE 0 END) as pa_system_count
        FROM flag_off_requests fo
        JOIN requests r ON fo.request_id = r.id
        LEFT JOIN flag_off_additional foa ON fo.id = foa.flag_off_request_id
        LEFT JOIN flag_off_it_support foi ON fo.id = foi.flag_off_request_id
        WHERE {where_code} AND r.status NOT IN ('CANCELLED', 'REJECTED')
        """, params)
        fo_extra = dict(cursor.fetchone() or {})

        # 5. Industrial Visit arrangements
        cursor.execute(f"""
        SELECT COUNT(iv.id) as visit_count,
               SUM(COALESCE(iv.people_count, 0)) as visitors,
               SUM(CASE WHEN iv.memento_given = 1 THEN COALESCE(iv.memento_count, 0) ELSE 0 END) as mementos,
               SUM(CASE WHEN iv.breakfast_snacks_required = 1 THEN COALESCE(iv.breakfast_snacks_count, 0) ELSE 0 END) as breakfast_snacks,
               SUM(CASE WHEN iv.tea_coffee_required = 1 THEN COALESCE(iv.tea_coffee_count, 0) * MAX(COALESCE(iv.tea_coffee_frequency, 1), 1) ELSE 0 END) as tea_coffee,
               SUM(CASE WHEN iv.lunch_dinner_required = 1 THEN COALESCE(iv.meal_count, 0) ELSE 0 END) as meals,
               SUM(CASE WHEN COALESCE(iv.photography_videography, 'NOT_REQUIRED') NOT IN ('NOT_REQUIRED', '') THEN 1 ELSE 0 END) as photo_count
        FROM industrial_visit_requests iv
        JOIN requests r ON iv.request_id = r.id
        WHERE {where_code} AND r.status NOT IN ('CANCELLED', 'REJECTED')
        """, params)
        iv_stats = dict(cursor.fetchone() or {})

        # 6. Stationery requirements raised against this project / debit code
        st_stats = {}
        if p_code != 'GENERAL-OVERHEAD':
            cursor.execute("""
            SELECT COUNT(sr.id) as req_count,
                   COALESCE(SUM(sr.total_amount), 0) as total_amount,
                   COALESCE(SUM((SELECT SUM(sri.requested_qty) FROM stationery_requirement_items sri WHERE sri.requirement_id = sr.id)), 0) as item_qty
            FROM stationery_requirements sr
            WHERE TRIM(sr.project_debit_code) = ? AND sr.status NOT IN ('DRAFT', 'CANCELLED', 'REJECTED')
            """, (p_code,))
            st_stats = dict(cursor.fetchone() or {})

        # Standardized item counts map for column-by-column tabular rendering
        item_counts = {
            'TEA_COFFEE': 0,
            'MILK_COFFEE': 0,
            'GREEN_TEA': 0,
            'BLACK_COFFEE': 0,
            'JUICES': 0,
            'BUTTERMILK': 0,
            'WATER': 0,
            'COLD_BEVERAGES': 0,
            'COOKIES': 0,
            'SNACKS_SAVORY': 0,
            'DRY_FRUITS': 0,
            'BREAKFAST_WORKING': 0,
            'BREAKFAST_VIP': 0,
            'LUNCH': 0,
            'DINNER': 0,
            'HI_TEA': 0,
            'GARLAND_VEHICLE': int(fo_stats.get('garland_vehicle_count') or 0),
            'GARLAND_STAGE': int(fo_stats.get('garland_count') or 0) + int(fo_stats.get('garland_small_count') or 0),
            'SWEETS': int(fo_stats.get('sweets_count') or 0),
            'COCONUTS': int(fo_stats.get('coconut_count') or 0),
            'LAMP': int(fo_stats.get('lamp_count') or 0),
            'DRONE': int(fo_extra.get('drone_count') or 0),
            'PHOTOGRAPHER': int(fo_extra.get('photo_count') or 0),
            'PA_AUDIO': int(fo_extra.get('pa_system_count') or 0),
            'IV_VISITS': int(iv_stats.get('visit_count') or 0),
            'IV_VISITORS': int(iv_stats.get('visitors') or 0),
            'IV_MEMENTO': int(iv_stats.get('mementos') or 0),
            'IV_BREAKFAST': int(iv_stats.get('breakfast_snacks') or 0),
            'IV_TEA': int(iv_stats.get('tea_coffee') or 0),
            'IV_MEALS': int(iv_stats.get('meals') or 0),
            'IV_PHOTO': int(iv_stats.get('photo_count') or 0),
            'ST_REQS': int(st_stats.get('req_count') or 0),
            'ST_ITEMS': int(st_stats.get('item_qty') or 0),
            'ST_AMOUNT': round(float(st_stats.get('total_amount') or 0), 2)
        }

        for pi in pantry_items:
            k = pi['service_type']
            if k in item_counts:
                item_counts[k] += pi['quantity']
            elif k in ('BISCUITS', 'BISCUIT'):
                item_counts['COOKIES'] += pi['quantity']
            elif k in ('ALMOND_CASHEW', 'ALMONDS_CASHEWS', 'NUTS'):
                item_counts['DRY_FRUITS'] += pi['quantity']

        for cs in conf_services:
            k = cs['service_type']
            if k in item_counts:
                item_counts[k] += cs['quantity']
            elif k in ('BISCUITS', 'BISCUIT'):
                item_counts['COOKIES'] += cs['quantity']
            elif k in ('ALMOND_CASHEW', 'ALMONDS_CASHEWS', 'NUTS'):
                item_counts['DRY_FRUITS'] += cs['quantity']

        cursor.execute(f"""
        SELECT fa.meal_type, fa.breakfast_location, SUM(fa.count) as meal_count
        FROM food_arrangements fa
        JOIN conference_bookings cb ON fa.conference_booking_id = cb.id
        JOIN requests r ON cb.request_id = r.id
        WHERE {where_code} AND r.status NOT IN ('CANCELLED', 'REJECTED')
        GROUP BY fa.meal_type, fa.breakfast_location
        """, params)
        for m_row in cursor.fetchall():
            mtype = (m_row['meal_type'] or '').upper()
            loc = (m_row['breakfast_location'] or '').upper()
            cnt = int(m_row['meal_count'] or 0)
            if mtype == 'BREAKFAST':
                if 'VIP' in loc:
                    item_counts['BREAKFAST_VIP'] += cnt
                else:
                    item_counts['BREAKFAST_WORKING'] += cnt
            elif mtype == 'LUNCH':
                item_counts['LUNCH'] += cnt
            elif mtype == 'DINNER':
                item_counts['DINNER'] += cnt
            elif mtype == 'HI_TEA':
                item_counts['HI_TEA'] += cnt

        billing_list.append({
            'project_code': p_code,
            'departments': base_stats.get('depts') or 'ALL',
            'total_requests': (base_stats.get('total_requests') or 0) + int(st_stats.get('req_count') or 0),
            'conf_count': base_stats.get('conf_count') or 0,
            'pantry_count': base_stats.get('pantry_count') or 0,
            'flag_off_count': base_stats.get('flag_off_count') or 0,
            'item_counts': item_counts,
            'pantry_items': pantry_items,
            'conf_services': conf_services,
            'meals': meals,
            'total_pantry_items_count': total_pantry_qty,
            'flag_off_ceremonies': fo_stats.get('ceremony_count') or 0,
            'garland_vehicle_count': fo_stats.get('garland_vehicle_count') or 0,
            'garland_count': fo_stats.get('garland_count') or 0,
            'sweets_count': fo_stats.get('sweets_count') or 0,
            'coconut_count': fo_stats.get('coconut_count') or 0,
            'lamp_count': fo_stats.get('lamp_count') or 0,
            'drone_count': fo_extra.get('drone_count') or 0,
            'photo_count': fo_extra.get('photo_count') or 0,
            'pa_system_count': fo_extra.get('pa_system_count') or 0
        })

    return billing_list

class AdminPortalHandler(http.server.SimpleHTTPRequestHandler):
    server_version = 'SSCPortal'
    sys_version = ''
    timeout = SOCKET_TIMEOUT
    protocol_version = 'HTTP/1.0'

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=STATIC_DIR, **kwargs)

    # Static files: never list a directory, never serve hidden files.
    def list_directory(self, path):
        self.send_error(404, "Not found")
        return None

    _WINDOWS_DEVICES = {'CON', 'PRN', 'AUX', 'NUL', 'CLOCK$'} | {f'COM{i}' for i in range(1, 10)} | {f'LPT{i}' for i in range(1, 10)}

    def translate_path(self, path):
        decoded = urllib.parse.unquote(urllib.parse.urlparse(path).path)
        parts = [p for p in decoded.split('/') if p]
        blocked = (
            '\x00' in decoded or '\\' in decoded
            or any(p.startswith('.') or p == '..' for p in parts)
            or any(p.split('.')[0].upper() in self._WINDOWS_DEVICES for p in parts)   # NUL, CON, ... open devices on Windows
        )
        if blocked:
            return os.path.join(STATIC_DIR, '__blocked__')
        return super().translate_path(path)

    def _is_https(self):
        return TLS_ENABLED or self.headers.get('X-Forwarded-Proto', '').lower() == 'https'

    def _cookie_flags(self):
        return 'Path=/; HttpOnly; SameSite=Strict' + ('; Secure' if self._is_https() else '')

    def log_message(self, format, *args):
        # Concise logging
        pass

    # ------------------------------------------------------------------
    # Session handling
    # ------------------------------------------------------------------
    def _begin_request(self):
        """Attach this request to its session (if the cookie names a live one)."""
        _ctx.cookie_header = None
        _ctx.token = None
        _ctx.session = None
        token = None
        raw = self.headers.get('Cookie')
        if raw:
            jar = http.cookies.SimpleCookie()
            try:
                jar.load(raw)
                if SESSION_COOKIE in jar:
                    token = jar[SESSION_COOKIE].value
            except http.cookies.CookieError:
                token = None
        now = time.time()
        _ctx.client_ip = self.client_address[0]
        with _SESSIONS_LOCK:
            sess = SESSIONS.get(token) if token else None
            if sess is not None and (now - sess['last_seen'] > SESSION_TTL or now - sess.get('created', now) > SESSION_MAX_AGE):
                SESSIONS.pop(token, None)
                sess = None
            if sess is not None:
                sess['last_seen'] = now
        _ctx.session = sess if sess is not None else {'user_id': None, 'employee_id': None, 'ldap_profile': None}
        _ctx.token = token if sess is not None else None

    def _start_login_session(self, user, ldap_profile=None):
        """Create a fresh session for a user who just authenticated."""
        token = secrets.token_urlsafe(32)
        sess = {'user_id': user['id'], 'employee_id': user['employee_id'],
                'ldap_profile': ldap_profile, 'last_seen': time.time(), 'created': time.time(),
                'csrf': secrets.token_urlsafe(32)}
        with _SESSIONS_LOCK:
            if len(SESSIONS) > 2000:
                cutoff = time.time() - SESSION_TTL
                for t in [t for t, v in SESSIONS.items() if v['last_seen'] < cutoff]:
                    SESSIONS.pop(t, None)
            SESSIONS[token] = sess
        _ctx.session = sess
        _ctx.token = token
        _ctx.cookie_header = f'{SESSION_COOKIE}={token}; {self._cookie_flags()}; Max-Age={SESSION_MAX_AGE}'

    def _end_session(self):
        token = getattr(_ctx, 'token', None)
        if token:
            with _SESSIONS_LOCK:
                SESSIONS.pop(token, None)
        _ctx.session = {'user_id': None, 'employee_id': None, 'ldap_profile': None}
        _ctx.token = None
        _ctx.cookie_header = f'{SESSION_COOKIE}=; {self._cookie_flags()}; Max-Age=0'

    def _rate_ok(self):
        """True when this request is within its limit. Sets self._retry_after (seconds) when it is not."""
        token = getattr(_ctx, 'token', None)
        key, limit = (('s', token), RATE_LIMIT) if token else (('ip', self.client_address[0]), RATE_LIMIT_ANON)
        now = time.time()
        with _RATE_LOCK:
            q = _RATE.setdefault(key, collections.deque())
            while q and now - q[0] > 60:
                q.popleft()
            if len(q) >= limit:
                self._retry_after = max(1, int(60 - (now - q[0])) + 1)
                return False
            q.append(now)
            if len(_RATE) > 10000:
                for k in [k for k, v in _RATE.items() if not v or now - v[-1] > 60]:
                    _RATE.pop(k, None)
        return True

    def _require_login(self, conn, path, method):
        """Return True when the request may continue; otherwise answer 401 (or 429 when flooding)."""
        if not self._rate_ok():
            self.send_json({'error': "Too many requests. Please wait a moment and try again.", 'status': 429,
                            'retry_after': self._retry_after}, status=429,
                           headers={'Retry-After': str(self._retry_after)})
            conn.close()
            return False
        if get_current_user(conn) is not None or path in PUBLIC_API_PATHS:
            return True
        self.send_error_json("Please log in to continue.", status=401)
        conn.close()
        return False

    def _csrf_ok(self, path):
        """State-changing requests must come from this site and carry the session's CSRF token."""
        host = (self.headers.get('Host') or '').lower()
        source = self.headers.get('Origin') or self.headers.get('Referer') or ''
        if source:
            origin_host = urllib.parse.urlparse(source).netloc.lower()
            if origin_host != host and origin_host not in ALLOWED_ORIGINS:
                return False
        token = (getattr(_ctx, 'session', None) or {}).get('csrf')
        # Login has no session token to present yet (a stale cookie must not block it): it relies on the
        # same-site check above plus a JSON body, which a cross-site form cannot send.
        if path == '/api/auth/login' or not token:
            return 'application/json' in (self.headers.get('Content-Type') or '').lower()
        return hmac.compare_digest(self.headers.get('X-CSRF-Token', ''), token)

    def _guard_write(self, conn, path):
        """Common gate for POST/PUT/DELETE. Returns True when the request may continue."""
        if not self._csrf_ok(path):
            self.send_error_json("Security check failed. Please reload the page and try again.", status=403)
            conn.close()
            return False
        return True

    def _internal_error(self, exc):
        """Never show internals to the client; keep them in the server log."""
        if isinstance(exc, BadRequest) or getattr(exc, 'public', False):
            self.send_error_json(str(exc), status=400)
        elif isinstance(exc, (ValueError, TypeError, KeyError, AttributeError)) and not isinstance(exc, sqlite3.Error):
            logger.warning("Bad input on %s %s: %s: %s", self.command, self.path.split('?')[0], exc.__class__.__name__, exc)
            self.send_error_json("The request contains invalid data.", status=400)
        elif isinstance(exc, sqlite3.IntegrityError):
            logger.warning("Integrity error on %s %s: %s", self.command, self.path.split('?')[0], exc)
            self.send_error_json("That change conflicts with existing data.", status=409)
        else:
            logger.exception("Unhandled error on %s %s", self.command, self.path.split('?')[0])
            self.send_error_json("An internal error occurred. Please try again or contact support.", status=500)

    # ---- authorization helpers ----
    @staticmethod
    def _is_admin(user):
        return bool(user) and user.get('role_name') in ADMIN_ROLES

    def _owns_or_admin(self, user, created_by_id):
        return self._is_admin(user) or (bool(user) and created_by_id == user['id'])

    def _request_for(self, conn, user, req_id):
        """The request, if this user may work with it. Otherwise answers 404 and returns None."""
        cur = conn.cursor()
        cur.execute("SELECT * FROM requests WHERE id = ? OR request_number = ?", (req_id, req_id))
        row = cur.fetchone()
        if not row or not self._owns_or_admin(user, row['created_by_id']):
            self.send_error_json("Request not found", status=404)
            return None
        return dict(row)

    def _delete_attachment(self, conn, user, attachment_id):
        """DELETE /api/attachments/<id>: the request's owner or an admin removes a file; the stored copy goes with it."""
        cursor = conn.cursor()
        cursor.execute("""
        SELECT a.id, a.request_id, a.file_name, a.stored_name, r.created_by_id, r.status
        FROM attachments a JOIN requests r ON r.id = a.request_id WHERE a.id = ?
        """, (attachment_id,))
        row = cursor.fetchone()
        if not row or not self._owns_or_admin(user, row['created_by_id']):
            self.send_error_json("File not found", status=404)
            return
        if row['status'] in ATTACHMENT_LOCKED_STATUSES and not self._is_admin(user):
            self.send_error_json("Files on a finished request can only be removed by an administrator.", status=409)
            return
        cursor.execute("DELETE FROM attachments WHERE id = ?", (attachment_id,))
        conn.commit()
        if row['stored_name']:
            try:
                os.remove(os.path.join(attachments_dir(), os.path.basename(row['stored_name'])))
            except OSError:
                pass                                           # already gone: the row was the thing that mattered
        log_audit(conn, user['id'], row['request_id'], 'DELETE_ATTACHMENT', row['file_name'], None, f"Removed {row['file_name']}")
        self.send_json({'success': True})

    def _handle_attachment_upload(self, path):
        """POST /api/requests/<id>/attachments - the raw bytes of ONE file (not JSON); its name travels in X-File-Name."""
        conn = db.get_db()
        if not self._guard_write(conn, path):
            return
        if not self._require_login(conn, path, self.command):
            return
        current_user = get_current_user(conn)
        saved_path = None
        try:
            # Read the whole body BEFORE answering anything: an error sent while the browser is still uploading makes the
            # connection reset on some systems, and the person would see "network error" instead of the reason.
            try:
                length = int(self.headers.get('Content-Length') or 0)
            except ValueError:
                length = -1
            data = b''
            if 0 < length <= MAX_ATTACHMENT_BYTES:
                data = self.rfile.read(length)
            elif MAX_ATTACHMENT_BYTES < length <= MAX_ATTACHMENT_BYTES * 4:
                remaining = length                              # too big to keep, small enough to read and throw away
                while remaining > 0:
                    chunk = self.rfile.read(min(65536, remaining))
                    if not chunk:
                        break
                    remaining -= len(chunk)

            target = self._request_for(conn, current_user, path.split('/')[3])
            if not target:
                return
            if length <= 0:
                self.send_error_json("Choose a file to upload.", status=400)
                return
            if length > MAX_ATTACHMENT_BYTES:
                self.send_error_json(f"That file is too large. The limit is {MAX_ATTACHMENT_BYTES // (1024 * 1024)} MB.", status=413)
                return
            if 'application/octet-stream' not in (self.headers.get('Content-Type') or '').lower():
                self.send_error_json("Send the file itself as application/octet-stream.", status=415)
                return
            if len(data) != length:
                self.send_error_json("The upload was cut short. Please try again.", status=400)
                return

            raw_name = urllib.parse.unquote(self.headers.get('X-File-Name') or '', errors='replace')
            name = os.path.basename(clean_header_text(raw_name.replace('\\', '/'), 150)).strip().lstrip('.')
            ext = os.path.splitext(name)[1].lower()
            if ext not in ATTACHMENT_TYPES:
                self.send_error_json(f"That file type is not allowed. You can attach: {ATTACHMENT_TYPES_TEXT}.", status=400)
                return

            cursor = conn.cursor()
            cursor.execute("SELECT COUNT(*) AS n FROM attachments WHERE request_id = ?", (target['id'],))
            if cursor.fetchone()['n'] >= MAX_ATTACHMENTS_PER_REQUEST:
                self.send_error_json(f"A request can hold at most {MAX_ATTACHMENTS_PER_REQUEST} attachments.", status=400)
                return

            if not attachment_content_ok(ext, data):
                self.send_error_json(f"The contents of that file do not look like a {ext} file.", status=400)
                return

            folder = attachments_dir()
            os.makedirs(folder, exist_ok=True)
            stored_name = secrets.token_hex(16) + ext          # the name the person gave is never used on disk
            saved_path = os.path.join(folder, stored_name)
            with open(saved_path, 'wb') as fh:
                fh.write(data)

            size_text = human_size(length)
            cursor.execute("""
            INSERT INTO attachments (request_id, file_name, file_size, file_type, uploaded_by_id, stored_name, size_bytes)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (target['id'], name, size_text, ATTACHMENT_TYPES[ext], current_user['id'], stored_name, length))
            attachment_id = cursor.lastrowid
            conn.commit()
            saved_path = None                                  # kept: the row now owns the file
            log_audit(conn, current_user['id'], target['id'], 'UPLOAD_ATTACHMENT', None, name, f"Uploaded {name} ({size_text})")
            self.send_json({'success': True, 'attachment_id': attachment_id, 'file_name': name, 'file_size': size_text}, status=201)
        except Exception as e:
            self._internal_error(e)
        finally:
            if saved_path:                                     # something failed after the file was written
                try:
                    os.remove(saved_path)
                except OSError:
                    pass
            conn.close()

    def _role_by_id(self, conn, role_id):
        cur = conn.cursor()
        cur.execute("SELECT id, name FROM roles WHERE id = ?", (int(role_id),))
        return cur.fetchone()

    def _deny(self, message="You do not have permission to do that."):
        self.send_error_json(message, status=403)

    def _fail_keys(self, ps_number):
        ps = str(ps_number or '').strip().upper()[:64]
        ip = self.client_address[0]
        return ('pair', ip, ps), ('acct', ps), ('ip', ip)

    def _login_throttled(self, ps_number):
        now = time.time()
        pair, acct, ip = self._fail_keys(ps_number)
        with _FAILED_LOCK:
            for key, window, limit in ((pair, _FAIL_WINDOW, _FAIL_LIMIT),
                                       (acct, _FAIL_WINDOW_ACCOUNT, _FAIL_LIMIT_ACCOUNT),
                                       (ip, _FAIL_WINDOW, _FAIL_LIMIT_CLIENT)):
                stamps = [t for t in _FAILED_LOGINS.get(key, []) if now - t < window]
                if stamps:
                    _FAILED_LOGINS[key] = stamps
                else:
                    _FAILED_LOGINS.pop(key, None)
                if len(stamps) >= limit:
                    return True
            if len(_FAILED_LOGINS) > 5000:          # bound memory
                for k in [k for k, v in _FAILED_LOGINS.items() if not v or now - v[-1] > _FAIL_WINDOW_ACCOUNT]:
                    _FAILED_LOGINS.pop(k, None)
        return False

    def _record_login_failure(self, ps_number):
        now = time.time()
        with _FAILED_LOCK:
            for key in self._fail_keys(ps_number):
                _FAILED_LOGINS.setdefault(key, []).append(now)

    def _clear_login_failures(self, ps_number):
        with _FAILED_LOCK:
            _FAILED_LOGINS.pop(self._fail_keys(ps_number)[0], None)

    def send_json(self, data, status=200, headers=None):
        response_bytes = json.dumps(data, default=str).encode('utf-8')
        self.send_response(status)
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(response_bytes)))
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(response_bytes)

    def send_error_json(self, message, status=400, details=None):
        payload = {'error': message, 'status': status}
        if details:
            payload['details'] = details
        self.send_json(payload, status=status)

    def parse_body(self):
        """Read and validate the JSON body. Returns a dict, or None after answering 4xx."""
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            self.send_error_json("Invalid Content-Length.", status=400)
            return None
        if length < 0:
            self.send_error_json("Invalid Content-Length.", status=400)
            return None
        if length == 0:
            return {}
        if length > MAX_BODY_BYTES:
            self.send_error_json("Request is too large.", status=413)
            return None
        if 'application/json' not in (self.headers.get('Content-Type') or '').lower():
            self.send_error_json("Content-Type must be application/json.", status=415)
            return None
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode('utf-8'))
            if not isinstance(data, dict):
                raise BadRequest("Request body must be a JSON object.")
            data = sanitize_json(data)
            check_numbers(data)
            return data
        except BadRequest as exc:
            self.send_error_json(str(exc), status=400)
        except (ValueError, UnicodeDecodeError):
            self.send_error_json("Request body is not valid JSON.", status=400)
        return None

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Pragma', 'no-cache')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', CSP)
        self.send_header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        if self._is_https():
            self.send_header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
        cookie = getattr(_ctx, 'cookie_header', None)
        if cookie:
            self.send_header('Set-Cookie', cookie)
            _ctx.cookie_header = None
        super().end_headers()

    def do_OPTIONS(self):
        # No cross-origin access is offered: this API is only for its own pages.
        self.send_error_json("Method not allowed.", status=405)

    def do_PATCH(self):
        self.send_error_json("Method not allowed.", status=405)

    def do_TRACE(self):
        self.send_error_json("Method not allowed.", status=405)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        # Static routing
        if not path.startswith('/api/'):
            if path == '/' or path == '':
                self.path = '/index.html'
            return super().do_GET()

        self._begin_request()
        conn = db.get_db()
        if not self._require_login(conn, path, 'GET'):
            return
        current_user = get_current_user(conn)

        try:
            if device_forms.handle(self, 'GET', path, query, None, conn, current_user):
                return
            if feedback.handle(self, 'GET', path, query, None, conn, current_user):
                return
            if ratings.handle(self, 'GET', path, query, None, conn, current_user):
                return
            if hub.handle(self, 'GET', path, query, None, conn, current_user):
                return
            if roomfinder.handle(self, 'GET', path, query, None, conn, current_user):
                return

            # 0. Login page configuration (public)
            if path == '/api/auth/config':
                self.send_json({'mode': ad_auth.auth_mode(), 'auto_create_accounts': ad_auth.auto_create_enabled()})
                return

            # 1. Auth & Current User
            if path == '/api/auth/current_user':
                payload = {'user': current_user}
                if current_user:
                    payload['csrf_token'] = CURRENT_SESSION.get('csrf')
                if current_user and not current_user.get('profile_completed'):
                    payload['ldap_profile'] = CURRENT_SESSION.get('ldap_profile')
                self.send_json(payload)
                return

            # 2. All Users (for persona switching and assignee picking)
            elif path == '/api/users':
                if self._is_admin(current_user):
                    include_inactive = query.get('include_inactive', ['false'])[0].lower() in ('true', '1', 'yes')
                    users = db.get_all_users(conn, include_inactive=include_inactive)
                else:
                    # everyone else only needs names, not contact details or role data
                    users = [{'id': u['id'], 'employee_id': u['employee_id'], 'name': u['name']}
                             for u in db.get_all_users(conn)]
                self.send_json({'users': users})
                return

            # 3. Roles & Departments
            elif path == '/api/roles':
                cursor = conn.cursor()
                cursor.execute("SELECT r.* FROM roles r ORDER BY " + db.ROLE_RANK_SQL)
                self.send_json({'roles': [dict(r) for r in cursor.fetchall()]})
                return

            elif path == '/api/departments':
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM departments WHERE is_active = 1 ORDER BY department_name ASC")
                self.send_json({'departments': [dict(r) for r in cursor.fetchall()]})
                return

            # 4. Conference Rooms
            elif path == '/api/conference-rooms':
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM conference_rooms WHERE is_active = 1 ORDER BY room_name ASC")
                rooms = []
                for r in cursor.fetchall():
                    item = dict(r)
                    if item.get('facilities'):
                        try:
                            item['facilities'] = json.loads(item['facilities'])
                        except Exception:
                            item['facilities'] = []
                    rooms.append(item)
                self.send_json({'rooms': rooms})
                return

            # 5. Room Availability Timeline (30-Minute Intervals for All Rooms)
            elif path == '/api/conference-rooms/availability':
                req_date = query.get('date', [''])[0] or date.today().isoformat()
                target_room_id = query.get('room_id', [None])[0]
                exclude_req_id = query.get('exclude_request_id', [None])[0]

                cursor = conn.cursor()
                cursor.execute("SELECT * FROM conference_rooms WHERE is_active = 1 ORDER BY room_name ASC")
                rooms = [dict(r) for r in cursor.fetchall()]

                # Generate 30-minute time intervals from 08:00 to 20:00 (24 slots)
                time_slots_defs = []
                for hour in range(8, 20):
                    time_slots_defs.append((f"{hour:02d}:00", f"{hour:02d}:30"))
                    time_slots_defs.append((f"{hour:02d}:30", f"{hour+1:02d}:00"))

                rooms_availability = []

                for r in rooms:
                    if r.get('facilities'):
                        try:
                            r['facilities'] = json.loads(r['facilities'])
                        except Exception:
                            r['facilities'] = []

                    # Get active bookings for this room on this date
                    # the booking being modified must not block its own slots
                    cursor.execute("""
                    SELECT r.id, r.request_number, r.meeting_title, r.start_time, r.end_time, r.status, r.created_by_id,
                           d.department_name, u.name as booked_by, u.employee_id as booked_by_emp_id
                    FROM requests r
                    JOIN conference_bookings cb ON r.id = cb.request_id
                    LEFT JOIN departments d ON r.department_id = d.id
                    LEFT JOIN users u ON r.created_by_id = u.id
                    WHERE cb.conference_room_id = ? 
                      AND r.request_date = ? 
                      AND r.status NOT IN ('CANCELLED', 'REJECTED')
                      AND (? IS NULL OR r.id != ?)
                    ORDER BY r.start_time ASC
                    """, (r['id'], req_date, exclude_req_id, exclude_req_id))
                    bookings = [dict(b) for b in cursor.fetchall()]
                    if not self._is_admin(current_user):
                        # an employee sees that a slot is taken, and the details of their own bookings only
                        for b in bookings:
                            if b['created_by_id'] != current_user['id']:
                                b.update(meeting_title='Reserved', booked_by='Another user', booked_by_emp_id=None,
                                         request_number=None, department_name=None)
                    for b in bookings:
                        b.pop('created_by_id', None)

                    timeline = []
                    for slot_start, slot_end in time_slots_defs:
                        booked_info = None
                        for b in bookings:
                            if not (slot_end <= b['start_time'] or slot_start >= b['end_time']):
                                booked_info = b
                                break

                        timeline.append({
                            'start_time': slot_start,
                            'end_time': slot_end,
                            'slot_label': f"{slot_start}",
                            'is_available': booked_info is None,
                            'booked_by': booked_info['booked_by'] if booked_info else None,
                            'booked_by_emp_id': booked_info['booked_by_emp_id'] if booked_info else None,
                            'meeting_title': booked_info['meeting_title'] if booked_info else None,
                            'request_number': booked_info['request_number'] if booked_info else None,
                            'booking_range': f"{booked_info['start_time']} - {booked_info['end_time']}" if booked_info else None
                        })

                    rooms_availability.append({
                        'room': r,
                        'bookings': bookings,
                        'timeline': timeline
                    })

                # If a specific single room was requested, include legacy single room fields too
                first_room_data = rooms_availability[0] if len(rooms_availability) > 0 else {}
                single_room = next((ra for ra in rooms_availability if str(ra['room']['id']) == str(target_room_id)), first_room_data)

                self.send_json({
                    'date': req_date,
                    'rooms_availability': rooms_availability,
                    'room': single_room.get('room'),
                    'timeline': single_room.get('timeline', [])
                })
                return

            # Stationery Item Master & Requirements Endpoints
            elif path == '/api/stationery/items':
                active_only = query.get('active_only', ['0'])[0] == '1'
                cursor = conn.cursor()
                if active_only:
                    cursor.execute("SELECT * FROM stationery_item_master WHERE is_active = 1 ORDER BY category ASC, item_name ASC")
                else:
                    cursor.execute("SELECT * FROM stationery_item_master ORDER BY category ASC, item_name ASC")
                items = [dict(i) for i in cursor.fetchall()]

                cursor.execute("SELECT DISTINCT category FROM stationery_item_master WHERE category IS NOT NULL ORDER BY category ASC")
                categories = [r['category'] for r in cursor.fetchall()]

                cursor.execute("SELECT DISTINCT uom FROM stationery_item_master WHERE uom IS NOT NULL ORDER BY uom ASC")
                uoms = [r['uom'] for r in cursor.fetchall()]

                self.send_json({
                    'items': items,
                    'categories': categories,
                    'uoms': uoms
                })
                return

            elif path == '/api/stationery/requirements':
                my_only = query.get('my_only', ['0'])[0] == '1'
                status_filter = query.get('status', [''])[0]
                date_from = query.get('date_from', [''])[0]
                date_to = query.get('date_to', [''])[0]
                search = query.get('search', [''])[0].strip()
                loc_filter = query.get('location', [''])[0].strip()
                proj_filter = query.get('project_code', [''])[0].strip()

                is_admin = current_user['role_name'] in ADMIN_ROLES
                
                sql = """
                SELECT sr.*, u.name as requested_by_name, u.employee_id as requested_by_emp_id,
                       u.email as requested_by_email, d.department_name, d.department_code,
                       COUNT(sri.id) as item_count,
                       SUM(sri.requested_qty) as total_qty,
                       SUM(sri.approved_qty) as total_approved_qty,
                       SUM(sri.issued_qty) as total_issued_qty
                FROM stationery_requirements sr
                LEFT JOIN users u ON sr.created_by_id = u.id
                LEFT JOIN departments d ON sr.department_id = d.id
                LEFT JOIN stationery_requirement_items sri ON sr.id = sri.requirement_id
                WHERE 1=1
                """
                params = []

                if my_only or not is_admin:
                    sql += " AND sr.created_by_id = ?"
                    params.append(current_user['id'])

                if status_filter and status_filter != 'ALL':
                    if status_filter == 'PENDING_APPROVAL':
                        sql += " AND sr.status IN ('SUBMITTED', 'UNDER_REVIEW')"
                    elif status_filter == 'PENDING_ISSUE':
                        sql += " AND sr.status IN ('APPROVED', 'PARTIALLY_APPROVED')"
                    else:
                        sql += " AND sr.status = ?"
                        params.append(status_filter)

                if date_from:
                    sql += " AND sr.request_date >= ?"
                    params.append(date_from)
                if date_to:
                    sql += " AND sr.request_date <= ?"
                    params.append(date_to)
                if loc_filter:
                    sql += " AND sr.delivery_location LIKE ?"
                    params.append(f"%{loc_filter}%")
                if proj_filter:
                    sql += " AND sr.project_debit_code LIKE ?"
                    params.append(f"%{proj_filter}%")
                if search:
                    sql += " AND (sr.requirement_no LIKE ? OR sr.project_debit_code LIKE ? OR sr.delivery_location LIKE ? OR u.name LIKE ? OR sr.remarks LIKE ?)"
                    s_term = f"%{search}%"
                    params.extend([s_term, s_term, s_term, s_term, s_term])

                sql += " GROUP BY sr.id ORDER BY sr.id DESC"

                cursor = conn.cursor()
                cursor.execute(sql, params)
                requirements = [with_required_by(dict(r)) for r in cursor.fetchall()]
                self.send_json({'requirements': requirements})
                return

            elif path.startswith('/api/stationery/requirements/') and len(path.split('/')) == 5:
                req_id = path.split('/')[4]
                cursor = conn.cursor()
                cursor.execute("""
                SELECT sr.*, u.name as requested_by_name, u.employee_id as requested_by_emp_id,
                       u.email as requested_by_email, d.department_name, d.department_code
                FROM stationery_requirements sr
                LEFT JOIN users u ON sr.created_by_id = u.id
                LEFT JOIN departments d ON sr.department_id = d.id
                WHERE sr.id = ? OR sr.requirement_no = ?
                """, (req_id, req_id))
                req_row = cursor.fetchone()
                if not req_row:
                    self.send_error_json("Stationery requirement not found.", status=404)
                    return

                req_dict = dict(req_row)
                if not self._owns_or_admin(current_user, req_dict['created_by_id']):
                    self.send_error_json("Stationery requirement not found.", status=404)
                    return

                # Fetch items
                cursor.execute("""
                SELECT sri.*, sim.category, sim.is_active as master_is_active
                FROM stationery_requirement_items sri
                LEFT JOIN stationery_item_master sim ON sri.stationery_item_id = sim.id
                WHERE sri.requirement_id = ?
                ORDER BY sri.id ASC
                """, (req_dict['id'],))
                items = [dict(i) for i in cursor.fetchall()]
                req_dict['items'] = items

                # Fetch history
                cursor.execute("""
                SELECT srh.*, u.name as action_by_name, u.employee_id as action_by_emp_id
                FROM stationery_requirement_history srh
                LEFT JOIN users u ON srh.action_by_id = u.id
                WHERE srh.requirement_id = ?
                ORDER BY srh.action_at DESC, srh.id DESC
                """, (req_dict['id'],))
                history = [dict(h) for h in cursor.fetchall()]
                req_dict['history'] = history

                self.send_json({'requirement': with_required_by(req_dict)})
                return

            # Download the stationery requirements, one row per item (administrators, from "Manage & Issue Requirements")
            elif path == '/api/stationery/export':
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                xlsx_bytes = generate_stationery_excel(stationery_export_rows(
                    conn, query.get('status', [''])[0], query.get('search', [''])[0].strip()))
                filename = f"Stationery_Requirements_{date.today().isoformat()}.xlsx"
                self.send_response(200)
                self.send_header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
                self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
                self.send_header('Content-Length', str(len(xlsx_bytes)))
                self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
                self.end_headers()
                self.wfile.write(xlsx_bytes)
                return

            # IT Notification Settings & Email Logs
            elif path == '/api/settings/it-notification':
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                cfg = email_service.public_config(email_service.get_it_notification_config(conn))
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM email_logs ORDER BY id DESC LIMIT 20")
                recent_logs = [dict(l) for l in cursor.fetchall()]
                self.send_json({
                    'config': cfg,
                    'recipient_emails': email_service.get_recipient_emails(conn),
                    'recent_logs': recent_logs
                })
                return

            elif path == '/api/mail/outbox':
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                counts = {r['status']: r['n'] for r in conn.execute(
                    "SELECT status, COUNT(*) AS n FROM mail_outbox GROUP BY status").fetchall()}
                recent = [dict(r) for r in conn.execute(
                    """SELECT id, event, to_addr, subject, status, attempts, error, created_at, sent_at
                       FROM mail_outbox ORDER BY id DESC LIMIT 100""").fetchall()]
                mail = mailer.settings(conn)
                self.send_json({'enabled': mail['enabled'], 'relay': '%s:%s' % (mail['host'], mail['port']),
                                'counts': counts, 'recent': recent})
                return

            elif path == '/api/email-logs':
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM email_logs ORDER BY id DESC LIMIT 50")
                logs = [dict(l) for l in cursor.fetchall()]
                self.send_json({'logs': logs})
                return

            # ODC External Catering Packages Master
            elif path in ('/api/master/odc_packages', '/api/master-data/odc_packages', '/api/odc-packages'):
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM odc_packages WHERE is_active = 1 ORDER BY id ASC")
                packages = [dict(p) for p in cursor.fetchall()]
                self.send_json({'packages': packages})
                return

            # 6. Master Data
            elif path == '/api/master-data':
                category = query.get('category', [None])[0]
                cursor = conn.cursor()
                if category:
                    cursor.execute("SELECT * FROM master_data WHERE category = ? AND is_active = 1 ORDER BY id ASC", (category,))
                else:
                    cursor.execute("SELECT * FROM master_data WHERE is_active = 1 ORDER BY category, id ASC")
                records = [dict(r) for r in cursor.fetchall()]
                self.send_json({'master_data': records})
                return

            elif path == '/api/sites':
                self.send_json({'sites': SITES})
                return

            # 7. Locations
            elif path in ('/api/locations', '/api/master-data/locations'):
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM locations ORDER BY name ASC")
                locations = [dict(l) for l in cursor.fetchall()]
                self.send_json({'locations': locations})
                return

            # 8. Requests List with Filters
            elif path == '/api/requests':
                req_type = query.get('type', [None])[0]
                status_filter = query.get('status', [None])[0]
                dept_id = query.get('department_id', [None])[0]
                assigned_to = query.get('assigned_to_id', [None])[0]
                date_filter = query.get('date', [None])[0]
                search = query.get('search', [None])[0]
                my_only = query.get('my_only', ['false'])[0] == 'true'

                # Base query
                sql = """
                SELECT r.*, d.department_name, d.department_code,
                       u.name as created_by_name, u.employee_id as created_by_emp_id,
                       assignee.name as assigned_to_name,
                       cb.total_attendees as conf_attendees, cr.room_name as conf_room_name,
                       pr.total_attendees as pantry_attendees,
                       fo.attendee_count as flag_off_attendees,
                       iv.people_count as iv_attendees,
                       iv.visit_date_to as iv_date_to,
                       (SELECT COUNT(*) FROM tasks WHERE request_id = r.id) as task_total,
                       (SELECT COUNT(*) FROM tasks WHERE request_id = r.id AND status = 'COMPLETED') as task_completed
                FROM requests r
                LEFT JOIN departments d ON r.department_id = d.id
                LEFT JOIN users u ON r.created_by_id = u.id
                LEFT JOIN users assignee ON r.assigned_to_id = assignee.id
                LEFT JOIN conference_bookings cb ON r.id = cb.request_id
                LEFT JOIN conference_rooms cr ON cb.conference_room_id = cr.id
                LEFT JOIN pantry_requests pr ON r.id = pr.request_id
                LEFT JOIN flag_off_requests fo ON r.id = fo.request_id
                LEFT JOIN fat_requests fat ON r.id = fat.request_id
                LEFT JOIN industrial_visit_requests iv ON r.id = iv.request_id
                WHERE 1=1
                """
                params = []

                # Role enforcement: Normal employees only see their own requests unless specified
                user_role = current_user['role_name']
                if not self._is_admin(current_user) or my_only:
                    sql += " AND r.created_by_id = ?"
                    params.append(current_user['id'])

                if req_type:
                    sql += " AND r.request_type = ?"
                    params.append(req_type)

                if status_filter and status_filter != 'ALL':
                    if status_filter == 'OVERDUE':
                        sql += " AND r.request_date < ? AND r.status NOT IN ('COMPLETED', 'CANCELLED', 'REJECTED')"
                        params.append(date.today().isoformat())
                    elif status_filter == 'PENDING_APPROVAL':
                        sql += " AND r.status IN ('SUBMITTED', 'UNDER_REVIEW', 'RE_SUBMITTED')"
                    else:
                        sql += " AND r.status = ?"
                        params.append(status_filter)

                if dept_id:
                    sql += " AND r.department_id = ?"
                    params.append(dept_id)

                if assigned_to:
                    sql += " AND r.assigned_to_id = ?"
                    params.append(assigned_to)

                if date_filter:
                    if date_filter == 'TODAY':
                        sql += " AND r.request_date = ?"
                        params.append(date.today().isoformat())
                    elif date_filter == 'TOMORROW':
                        sql += " AND r.request_date = ?"
                        params.append((date.today() + timedelta(days=1)).isoformat())
                    elif date_filter == 'THIS_WEEK':
                        s = (date.today() - timedelta(days=date.today().weekday())).isoformat()
                        e = (date.today() + timedelta(days=6 - date.today().weekday())).isoformat()
                        sql += " AND r.request_date BETWEEN ? AND ?"
                        params.extend([s, e])
                    elif date_filter.startswith('20'):
                        sql += " AND r.request_date = ?"
                        params.append(date_filter)

                if search:
                    s_term = f"%{search.strip()}%"
                    sql += " AND (r.request_number LIKE ? OR r.meeting_title LIKE ? OR r.location LIKE ? OR u.name LIKE ? OR r.project_code LIKE ?)"
                    params.extend([s_term, s_term, s_term, s_term, s_term])

                sql += """ ORDER BY 
                    CASE 
                        WHEN r.status IN ('SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW') THEN 0 
                        ELSE 1 
                    END ASC,
                    CASE 
                        WHEN r.status IN ('SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW') THEN r.request_date 
                    END ASC,
                    CASE 
                        WHEN r.status IN ('SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW') THEN r.start_time 
                    END ASC,
                    CASE 
                        WHEN r.status IN ('SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW') THEN r.created_at 
                    END ASC,
                    r.request_date DESC, 
                    r.start_time DESC,
                    r.id DESC"""

                cursor = conn.cursor()
                cursor.execute(sql, params)
                requests = [dict(r) for r in cursor.fetchall()]
                self.send_json({'requests': requests})
                return

            # Export All Name Tallies (.xlsx)
            elif path == '/api/requests/export-all-tallies':
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                cursor = conn.cursor()
                cursor.execute("""
                SELECT r.id, r.request_number, r.request_date, cb.name_tallies
                FROM requests r
                JOIN conference_bookings cb ON r.id = cb.request_id
                WHERE cb.name_tallies IS NOT NULL AND TRIM(cb.name_tallies) != ''
                ORDER BY r.id DESC
                """)
                rows = cursor.fetchall()
                all_recs = [dict(r) for r in rows]
                if not all_recs:
                    all_recs = [{'request_number': 'CR-2026-000010', 'name_tallies': 'Lt Gen Rajiv K Sahni\nAVSM, VSM, PhD, DGEME & Colonel Commandant'}]
                    
                xlsx_bytes = generate_all_tallies_excel(all_recs)
                filename = f"All_Name_Tallies_{date.today().isoformat()}.xlsx"
                
                self.send_response(200)
                self.send_header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
                self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
                self.send_header('Content-Length', str(len(xlsx_bytes)))
                self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
                self.end_headers()
                self.wfile.write(xlsx_bytes)
                return

            # Download an uploaded attachment (its owner or an admin only)
            elif re.fullmatch(r'/api/attachments/\d+/download', path):
                cursor = conn.cursor()
                cursor.execute("""
                SELECT a.file_name, a.stored_name, r.created_by_id
                FROM attachments a JOIN requests r ON r.id = a.request_id
                WHERE a.id = ?
                """, (int(path.split('/')[3]),))
                row = cursor.fetchone()
                if not row or not row['stored_name'] or not self._owns_or_admin(current_user, row['created_by_id']):
                    self.send_error_json("File not found", status=404)
                    return
                try:
                    with open(os.path.join(attachments_dir(), os.path.basename(row['stored_name'])), 'rb') as fh:
                        payload = fh.read()
                except OSError:
                    self.send_error_json("This file is no longer available on the server.", status=404)
                    return
                safe_name = re.sub(r'[^A-Za-z0-9._ -]+', '_', row['file_name']) or 'download'
                self.send_response(200)
                self.send_header('Content-Type', 'application/octet-stream')       # always a download, never rendered by the browser
                self.send_header('Content-Disposition', f"attachment; filename=\"{safe_name}\"; filename*=UTF-8''{urllib.parse.quote(row['file_name'])}")
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return

            # Export Name Tallies for a Single Request (.xlsx)
            elif path.startswith('/api/requests/') and path.endswith('/export-tallies'):
                req_id = path.split('/')[3]
                cursor = conn.cursor()
                cursor.execute("""
                SELECT r.id, r.request_number, r.request_date, r.created_by_id, cb.name_tallies
                FROM requests r
                LEFT JOIN conference_bookings cb ON r.id = cb.request_id
                WHERE r.id = ? OR r.request_number = ?
                """, (req_id, req_id))
                row = cursor.fetchone()
                if not row or not self._owns_or_admin(current_user, row['created_by_id']):
                    self.send_error_json("Request not found", status=404)
                    return
                req_dict = dict(row)
                tallies = req_dict.get('name_tallies') or 'Lt Gen Rajiv K Sahni\nAVSM, VSM, PhD, DGEME & Colonel Commandant'
                req_num = req_dict.get('request_number', 'CR-2026-000010')
                req_date = req_dict.get('request_date', date.today().isoformat())
                
                xlsx_bytes = generate_tallies_excel(tallies, req_num, req_date)
                filename = re.sub(r'[^A-Za-z0-9._ -]', '_', f"Name Tallies {req_num} {req_date}.xlsx")
                
                self.send_response(200)
                self.send_header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
                self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
                self.send_header('Content-Length', str(len(xlsx_bytes)))
                self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
                self.end_headers()
                self.wfile.write(xlsx_bytes)
                return

            # 9. Single Request Detail
            elif path.startswith('/api/requests/') and len(path.split('/')) == 4:
                req_id = path.split('/')[3]
                cursor = conn.cursor()
                
                # Fetch main request
                cursor.execute("""
                SELECT r.*, d.department_name, d.department_code,
                       u.name as created_by_name, u.email as created_by_email, u.employee_id as created_by_emp_id,
                       assignee.name as assigned_to_name, assignee.email as assigned_to_email
                FROM requests r
                LEFT JOIN departments d ON r.department_id = d.id
                LEFT JOIN users u ON r.created_by_id = u.id
                LEFT JOIN users assignee ON r.assigned_to_id = assignee.id
                WHERE r.id = ? OR r.request_number = ?
                """, (req_id, req_id))
                main_row = cursor.fetchone()

                if not main_row:
                    self.send_error_json("Request not found", status=404)
                    return

                req_dict = dict(main_row)
                if not self._owns_or_admin(current_user, req_dict['created_by_id']):
                    self.send_error_json("Request not found", status=404)
                    return
                real_id = req_dict['id']

                # Fetch sub-module specifics
                if req_dict['request_type'] == 'CONFERENCE_ROOM':
                    cursor.execute("""
                    SELECT cb.*, cr.room_name, cr.room_code, cr.location as room_location, cr.capacity as room_capacity, cr.facilities
                    FROM conference_bookings cb
                    JOIN conference_rooms cr ON cb.conference_room_id = cr.id
                    WHERE cb.request_id = ?
                    """, (real_id,))
                    cb_row = cursor.fetchone()
                    if cb_row:
                        cb_dict = dict(cb_row)
                        if cb_dict.get('facilities'):
                            try:
                                cb_dict['facilities'] = json.loads(cb_dict['facilities'])
                            except Exception:
                                cb_dict['facilities'] = []
                        req_dict['conference_booking'] = cb_dict

                        # Services
                        cursor.execute("SELECT * FROM conference_services WHERE conference_booking_id = ?", (cb_dict['id'],))
                        req_dict['conference_services'] = [dict(s) for s in cursor.fetchall()]

                        # Food
                        cursor.execute("SELECT * FROM food_arrangements WHERE conference_booking_id = ?", (cb_dict['id'],))
                        req_dict['food_arrangements'] = [dict(f) for f in cursor.fetchall()]

                        # Additional
                        cursor.execute("SELECT * FROM conference_additional_requirements WHERE conference_booking_id = ?", (cb_dict['id'],))
                        add_row = cursor.fetchone()
                        req_dict['additional_requirements'] = dict(add_row) if add_row else {}

                elif req_dict['request_type'] == 'PANTRY':
                    cursor.execute("SELECT * FROM pantry_requests WHERE request_id = ?", (real_id,))
                    pr_row = cursor.fetchone()
                    if pr_row:
                        pr_dict = dict(pr_row)
                        req_dict['pantry_request'] = pr_dict
                        cursor.execute("SELECT * FROM pantry_services WHERE pantry_request_id = ?", (pr_dict['id'],))
                        req_dict['pantry_services'] = [dict(s) for s in cursor.fetchall()]

                elif req_dict['request_type'] == 'FLAG_OFF':
                    cursor.execute("SELECT * FROM flag_off_requests WHERE request_id = ?", (real_id,))
                    fo_row = cursor.fetchone()
                    if fo_row:
                        fo_dict = dict(fo_row)
                        req_dict['flag_off_request'] = fo_dict
                        cursor.execute("SELECT * FROM flag_off_services WHERE flag_off_request_id = ?", (fo_dict['id'],))
                        s_row = cursor.fetchone()
                        req_dict['flag_off_services'] = dict(s_row) if s_row else {}

                        cursor.execute("SELECT * FROM flag_off_it_support WHERE flag_off_request_id = ?", (fo_dict['id'],))
                        it_row = cursor.fetchone()
                        req_dict['flag_off_it_support'] = dict(it_row) if it_row else {}

                        cursor.execute("SELECT * FROM flag_off_additional WHERE flag_off_request_id = ?", (fo_dict['id'],))
                        add_row = cursor.fetchone()
                        req_dict['flag_off_additional'] = dict(add_row) if add_row else {}

                elif req_dict['request_type'] in ('FAT', 'FAT_ARRANGEMENT', 'FATS_ARRANGEMENT'):
                    cursor.execute("SELECT * FROM fat_requests WHERE request_id = ?", (real_id,))
                    fat_row = cursor.fetchone()
                    if fat_row:
                        fat_dict = dict(fat_row)
                        req_dict['fat_request'] = fat_dict
                        req_dict['fat_details'] = fat_dict

                elif req_dict['request_type'] in ('INDUSTRIAL_VISIT', 'IV'):
                    cursor.execute("SELECT * FROM industrial_visit_requests WHERE request_id = ?", (real_id,))
                    iv_row = cursor.fetchone()
                    if iv_row:
                        iv_dict = dict(iv_row)
                        req_dict['industrial_visit_request'] = iv_dict
                        req_dict['industrial_visit_details'] = iv_dict

                # Tasks
                cursor.execute("""
                SELECT t.*, u.name as assigned_to_name 
                FROM tasks t 
                LEFT JOIN users u ON t.assigned_to_id = u.id 
                WHERE t.request_id = ? 
                ORDER BY t.id ASC
                """, (real_id,))
                req_dict['tasks'] = [dict(t) for t in cursor.fetchall()]

                # Comments
                cursor.execute("""
                SELECT c.*, u.name as user_name, u.avatar_url, r.name as user_role
                FROM comments c
                JOIN users u ON c.user_id = u.id
                JOIN roles r ON u.role_id = r.id
                WHERE c.request_id = ?
                ORDER BY c.created_at ASC
                """, (real_id,))
                req_dict['comments'] = [dict(c) for c in cursor.fetchall()]

                # Attachments
                cursor.execute("""
                SELECT a.id, a.request_id, a.file_name, a.file_size, a.file_type, a.uploaded_by_id, a.created_at,
                       (a.stored_name IS NOT NULL) AS has_file, u.name as uploaded_by_name
                FROM attachments a
                JOIN users u ON a.uploaded_by_id = u.id
                WHERE a.request_id = ?
                ORDER BY a.created_at ASC
                """, (real_id,))
                req_dict['attachments'] = [dict(a) for a in cursor.fetchall()]

                # Audit Logs
                cursor.execute("""
                SELECT al.*, u.name as user_name, r.name as user_role
                FROM audit_logs al
                LEFT JOIN users u ON al.user_id = u.id
                LEFT JOIN roles r ON u.role_id = r.id
                WHERE al.request_id = ?
                ORDER BY al.created_at DESC
                """, (real_id,))
                req_dict['audit_logs'] = [dict(al) for al in cursor.fetchall()]

                # Revisions & Change Diffs
                cursor.execute("""
                SELECT rev.*, u.name as changed_by_name
                FROM request_revisions rev
                LEFT JOIN users u ON rev.changed_by_id = u.id
                WHERE rev.request_id = ?
                ORDER BY rev.revision_number DESC, rev.id DESC
                """, (real_id,))
                rev_rows = cursor.fetchall()
                revisions_list = []
                for rr in rev_rows:
                    rd = dict(rr)
                    if rd.get('diff_summary'):
                        try:
                            rd['diff_summary'] = json.loads(rd['diff_summary'])
                        except Exception:
                            pass
                    revisions_list.append(rd)
                req_dict['revisions'] = revisions_list
                if req_dict['created_by_id'] == current_user['id']:
                    req_dict['my_feedback'] = feedback.request_feedback(conn, real_id)

                self.send_json({'request': req_dict})
                return

            # 10. Unified Calendar Feed
            elif path == '/api/calendar':
                start_d = query.get('start', [date.today().isoformat()])[0]
                end_d = query.get('end', [(date.today() + timedelta(days=30)).isoformat()])[0]
                room_id = query.get('room_id', [None])[0]
                req_type = query.get('type', [None])[0]

                sql = """
                SELECT r.id, r.request_number, r.request_type, r.meeting_title, r.request_date,
                       r.start_time, r.end_time, r.location, r.status, r.priority,
                       r.created_by_id, d.department_name, u.name as created_by_name,
                       cr.id as room_id, cr.room_name, cr.color_code as room_color
                FROM requests r
                LEFT JOIN departments d ON r.department_id = d.id
                LEFT JOIN users u ON r.created_by_id = u.id
                LEFT JOIN conference_bookings cb ON r.id = cb.request_id
                LEFT JOIN conference_rooms cr ON cb.conference_room_id = cr.id
                WHERE r.request_date BETWEEN ? AND ?
                """
                params = [start_d, end_d]

                if room_id:
                    sql += " AND cb.conference_room_id = ?"
                    params.append(room_id)
                if req_type:
                    sql += " AND r.request_type = ?"
                    params.append(req_type)

                sql += " ORDER BY r.request_date ASC, r.start_time ASC"
                cursor = conn.cursor()
                cursor.execute(sql, params)
                events = [dict(e) for e in cursor.fetchall()]
                if not self._is_admin(current_user):
                    # the shared schedule shows that a slot is taken, not what the meeting is about
                    for e in events:
                        if e['created_by_id'] != current_user['id']:
                            e.update(meeting_title='Reserved', created_by_name=None, department_name=None,
                                     location=None, masked=True)
                for e in events:
                    e.pop('created_by_id', None)
                self.send_json({'events': events})
                return

            # 11. Notifications Feed
            elif path == '/api/notifications':
                cursor = conn.cursor()
                cursor.execute("""
                SELECT n.*, r.request_number, r.meeting_title, r.request_type
                FROM notifications n
                LEFT JOIN requests r ON n.request_id = r.id
                WHERE n.user_id = ?
                ORDER BY n.created_at DESC LIMIT 30
                """, (current_user['id'],))
                notifications = [dict(n) for n in cursor.fetchall()]
                unread_count = sum(1 for n in notifications if not n['is_read'])
                self.send_json({'notifications': notifications, 'unread_count': unread_count})
                return

            # 12. Audit Logs Feed
            elif path == '/api/audit-logs':
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                limit = max(1, min(int(query.get('limit', [50])[0]), 500))
                cursor = conn.cursor()
                cursor.execute("""
                SELECT al.*, u.name as user_name, u.employee_id, r.request_number, r.meeting_title, r.request_type
                FROM audit_logs al
                LEFT JOIN users u ON al.user_id = u.id
                LEFT JOIN requests r ON al.request_id = r.id
                ORDER BY al.created_at DESC LIMIT ?
                """, (limit,))
                logs = [dict(l) for l in cursor.fetchall()]
                self.send_json({'audit_logs': logs})
                return

            # 13. Reports & Analytics Aggregation
            elif path == '/api/reports':
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                cursor = conn.cursor()
                
                # Room Utilization
                cursor.execute("""
                SELECT cr.room_name, cr.capacity,
                       COUNT(cb.id) as total_bookings,
                       SUM(CASE WHEN r.status = 'COMPLETED' THEN 1 ELSE 0 END) as completed_bookings,
                       SUM(CASE WHEN r.status = 'CANCELLED' THEN 1 ELSE 0 END) as cancelled_bookings,
                       SUM(CASE WHEN r.status = 'APPROVED' THEN 1 ELSE 0 END) as approved_bookings,
                       ROUND(AVG(cb.total_attendees), 1) as avg_attendees
                FROM conference_rooms cr
                LEFT JOIN conference_bookings cb ON cr.id = cb.conference_room_id
                LEFT JOIN requests r ON cb.request_id = r.id
                GROUP BY cr.id, cr.room_name
                """)
                room_util = [dict(r) for r in cursor.fetchall()]

                # Department-wise Requests
                cursor.execute("""
                SELECT d.department_name, d.department_code,
                       COUNT(r.id) as total_requests,
                       SUM(CASE WHEN r.request_type = 'CONFERENCE_ROOM' THEN 1 ELSE 0 END) as conf_count,
                       SUM(CASE WHEN r.request_type = 'PANTRY' THEN 1 ELSE 0 END) as pantry_count,
                       SUM(CASE WHEN r.request_type = 'FLAG_OFF' THEN 1 ELSE 0 END) as flag_off_count
                FROM departments d
                LEFT JOIN requests r ON d.id = r.department_id
                GROUP BY d.id, d.department_name
                ORDER BY total_requests DESC
                """)
                dept_stats = [dict(d) for d in cursor.fetchall()]

                # Pantry consumption summary
                cursor.execute("""
                SELECT ps.service_type, SUM(ps.quantity) as total_quantity
                FROM pantry_services ps
                JOIN pantry_requests pr ON ps.pantry_request_id = pr.id
                JOIN requests r ON pr.request_id = r.id
                WHERE r.status NOT IN ('CANCELLED', 'REJECTED')
                GROUP BY ps.service_type
                ORDER BY total_quantity DESC
                """)
                pantry_summary = [dict(p) for p in cursor.fetchall()]

                # Flag off summary
                cursor.execute("""
                SELECT COUNT(fo.id) as total_ceremonies,
                       SUM(fos.garland_vehicle_count) as total_garland_vehicles,
                       SUM(fos.sweets_count) as total_sweets_pieces,
                       SUM(fos.coconut_count) as total_coconuts,
                       SUM(CASE WHEN foa.photographer_type = 'DRONE' THEN 1 ELSE 0 END) as drone_ceremonies
                FROM flag_off_requests fo
                JOIN requests r ON fo.request_id = r.id
                LEFT JOIN flag_off_services fos ON fo.id = fos.flag_off_request_id
                LEFT JOIN flag_off_additional foa ON fo.id = foa.flag_off_request_id
                WHERE r.status NOT IN ('CANCELLED', 'REJECTED')
                """)
                fo_summary = dict(cursor.fetchone() or {})

                # SLA Metrics
                cursor.execute("""
                SELECT COUNT(*) as total_reqs,
                       SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) as completed_reqs,
                       SUM(CASE WHEN status IN ('SUBMITTED', 'UNDER_REVIEW') THEN 1 ELSE 0 END) as pending_reqs,
                       SUM(CASE WHEN priority = 'URGENT' THEN 1 ELSE 0 END) as urgent_reqs
                FROM requests
                """)
                sla_base = dict(cursor.fetchone() or {})

                # Workload per Admin Executive
                cursor.execute("""
                SELECT u.name as admin_name, u.employee_id,
                       COUNT(t.id) as total_tasks,
                       SUM(CASE WHEN t.status = 'IN_PROGRESS' THEN 1 ELSE 0 END) as active_tasks,
                       SUM(CASE WHEN t.status = 'COMPLETED' THEN 1 ELSE 0 END) as completed_tasks,
                       SUM(CASE WHEN t.status = 'PENDING' THEN 1 ELSE 0 END) as pending_tasks
                FROM users u
                LEFT JOIN tasks t ON u.id = t.assigned_to_id
                WHERE u.role_id IN (2, 3) -- Admin Executive, Admin Manager
                GROUP BY u.id, u.name
                ORDER BY total_tasks DESC
                """)
                workload = [dict(w) for w in cursor.fetchall()]

                # Dashboard KPI counts
                today_str = date.today().isoformat()
                cursor.execute("""
                SELECT 
                    COUNT(*) as total_all,
                    SUM(CASE WHEN request_date = ? THEN 1 ELSE 0 END) as today_total,
                    SUM(CASE WHEN status IN ('SUBMITTED', 'UNDER_REVIEW', 'RE_SUBMITTED') THEN 1 ELSE 0 END) as pending_approval,
                    SUM(CASE WHEN request_type = 'CONFERENCE_ROOM' AND request_date = ? THEN 1 ELSE 0 END) as today_room_bookings,
                    SUM(CASE WHEN request_type = 'PANTRY' AND request_date = ? THEN 1 ELSE 0 END) as today_pantry,
                    SUM(CASE WHEN request_type = 'FLAG_OFF' THEN 1 ELSE 0 END) as flag_off_total,
                    SUM(CASE WHEN status = 'IN_PROGRESS' THEN 1 ELSE 0 END) as in_progress,
                    SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) as completed,
                    SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END) as approved,
                    SUM(CASE WHEN status = 'RE_SUBMITTED' THEN 1 ELSE 0 END) as resubmitted,
                    SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END) as rejected,
                    SUM(CASE WHEN request_date < ? AND status NOT IN ('COMPLETED', 'CANCELLED', 'REJECTED') THEN 1 ELSE 0 END) as overdue
                FROM requests
                """, (today_str, today_str, today_str, today_str))
                kpi_counts = dict(cursor.fetchone() or {})

                # Stationery Statistics
                cursor.execute("""
                SELECT 
                    COUNT(DISTINCT sr.id) as total_stationery_reqs,
                    SUM(CASE WHEN sr.status IN ('SUBMITTED', 'UNDER_REVIEW') THEN 1 ELSE 0 END) as pending_approval,
                    SUM(CASE WHEN sr.status IN ('APPROVED', 'PARTIALLY_APPROVED') THEN 1 ELSE 0 END) as pending_issue,
                    SUM(CASE WHEN sr.status IN ('ISSUED', 'PARTIALLY_ISSUED', 'COMPLETED') THEN 1 ELSE 0 END) as issued_reqs,
                    SUM(CASE WHEN strftime('%Y-%m', sr.request_date) = strftime('%Y-%m', 'now') THEN sr.total_amount ELSE 0.0 END) as month_value,
                    SUM(CASE WHEN strftime('%Y-%m', sr.request_date) = strftime('%Y-%m', 'now') THEN 1 ELSE 0 END) as month_count
                FROM stationery_requirements sr
                """)
                stationery_kpis = dict(cursor.fetchone() or {})

                cursor.execute("""
                SELECT sri.item_name_snapshot as item_name, sri.uom_snapshot as uom, 
                       SUM(sri.requested_qty) as total_qty, SUM(sri.amount) as total_amount
                FROM stationery_requirement_items sri
                GROUP BY sri.item_name_snapshot, sri.uom_snapshot
                ORDER BY total_qty DESC LIMIT 5
                """)
                stationery_kpis['top_items'] = [dict(t) for t in cursor.fetchall()]

                billing_summary = get_project_billing_summary(conn)

                self.send_json({
                    'room_utilization': room_util,
                    'department_stats': dept_stats,
                    'project_billing_stats': billing_summary,
                    'pantry_summary': pantry_summary,
                    'flag_off_summary': fo_summary,
                    'sla_metrics': dict(analytics.sla_metrics(conn, mailer.ESCALATE_AFTER_HOURS), base=sla_base),
                    'workload': workload,
                    'kpi_counts': kpi_counts,
                    'stationery_summary': stationery_kpis
                })
                return

            # 14. Global search (Ctrl+K): requests, rooms and people, limited to what this user may see
            elif path == '/api/search':
                self.send_json(portal_search.search(conn, current_user, self._is_admin(current_user),
                                                    query.get('q', [''])[0]))
                return

            # 15. Admin analytics (peak hours, room utilisation, departments, approval time) and its Excel workbook
            elif path in ('/api/reports/analytics', '/api/reports/analytics/export'):
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                try:
                    data = analytics.build(conn, query.get('from', [''])[0], query.get('to', [''])[0])
                except ValueError as exc:
                    self.send_error_json(str(exc), status=400)
                    return
                if not path.endswith('/export'):
                    self.send_json(data)
                    return
                rng = data['range']
                rows = analytics.request_rows(conn, rng['from'], rng['to'])
                xlsx_bytes = analytics.build_workbook(data, rows, current_user.get('name') or '')
                filename = f"Admin_Analytics_{rng['from']}_to_{rng['to']}.xlsx"
                log_audit(conn, current_user['id'], None, 'EXPORT_ANALYTICS', None, filename, 'Analytics workbook downloaded')
                self.send_response(200)
                self.send_header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
                self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
                self.send_header('Content-Length', str(len(xlsx_bytes)))
                self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
                self.end_headers()
                self.wfile.write(xlsx_bytes)
                return

            else:
                self.send_error_json(f"Endpoint GET {path} not found", status=404)

        except Exception as e:
            self._internal_error(e)
        finally:
            conn.close()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        self._begin_request()
        if re.fullmatch(r'/api/requests/[^/]+/attachments', path):
            return self._handle_attachment_upload(path)         # a file, not JSON: it has its own reader
        body = self.parse_body()
        if body is None:
            return
        conn = db.get_db()
        if not self._guard_write(conn, path):
            return
        if not self._require_login(conn, path, self.command):
            return
        current_user = get_current_user(conn)

        try:
            if device_forms.handle(self, 'POST', path, None, body, conn, current_user):
                return
            if feedback.handle(self, 'POST', path, None, body, conn, current_user):
                return
            if ratings.handle(self, 'POST', path, None, body, conn, current_user):
                return

            # Stationery Items Master Create
            if path == '/api/stationery/items':
                if current_user['role_name'] not in ADMIN_ROLES:
                    self.send_error_json("Admin privileges required.", status=403)
                    return
                item_code = body.get('item_code', '').strip().upper()
                item_name = body.get('item_name', '').strip()
                category = body.get('category', 'General Office Supplies').strip()
                uom = body.get('uom', 'Nos.').strip()
                rate_per_uom = float(body.get('rate_per_uom', 0.0))
                is_active = 1 if body.get('is_active', True) else 0

                if not item_name:
                    self.send_error_json("Item name is required.", status=400)
                    return
                if not item_code:
                    item_code = f"STN-{category[:3].upper()}-{item_name[:3].upper()}"

                cursor = conn.cursor()
                cursor.execute("""
                INSERT INTO stationery_item_master (item_code, item_name, category, uom, rate_per_uom, is_active)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(item_code) DO UPDATE SET
                    item_name = excluded.item_name,
                    category = excluded.category,
                    uom = excluded.uom,
                    rate_per_uom = excluded.rate_per_uom,
                    is_active = excluded.is_active,
                    updated_at = datetime('now', 'localtime')
                """, (item_code, item_name, category, uom, rate_per_uom, is_active))
                new_item_id = cursor.lastrowid
                if not new_item_id:
                    cursor.execute("SELECT id FROM stationery_item_master WHERE item_code = ?", (item_code,))
                    r_item = cursor.fetchone()
                    new_item_id = r_item['id'] if r_item else None
                conn.commit()

                log_audit(conn, current_user['id'], None, 'CREATE_STATIONERY_ITEM', None, item_name, f"Added stationery item '{item_name}' ({item_code}) @ Rs.{rate_per_uom}/{uom}")
                self.send_json({'success': True, 'item_id': new_item_id, 'message': f"Stationery item '{item_name}' added successfully."})
                return

            # Stationery Requirements Create
            elif path == '/api/stationery/requirements':
                project_code = body.get('project_debit_code', '').strip()
                delivery_location = body.get('delivery_location', '').strip()
                remarks = body.get('remarks', '').strip()
                is_draft = bool(body.get('is_draft', False))
                items_payload = body.get('items', [])

                if not is_draft:
                    if not project_code:
                        self.send_error_json("Project / Debit Code is mandatory.", status=400)
                        return
                    if not delivery_location:
                        self.send_error_json("Delivery Location is mandatory.", status=400)
                        return
                    if not items_payload or len(items_payload) == 0:
                        self.send_error_json("Please select at least one stationery item.", status=400)
                        return

                req_date = date.today().isoformat()
                required_by_date = (date.today() + timedelta(days=STATIONERY_LEAD_DAYS)).isoformat()
                year_str = str(date.today().year)

                cursor = conn.cursor()
                cursor.execute("""
                SELECT requirement_no FROM stationery_requirements 
                WHERE requirement_no LIKE ? 
                ORDER BY id DESC LIMIT 1
                """, (f"STR-{year_str}-%",))
                last_row = cursor.fetchone()
                if last_row:
                    try:
                        seq = int(last_row['requirement_no'].split('-')[-1]) + 1
                    except Exception:
                        seq = 1
                else:
                    seq = 1
                requirement_no = f"STR-{year_str}-{seq:04d}"

                status = 'DRAFT' if is_draft else 'SUBMITTED'

                total_amount = 0.0
                snapshot_items = []

                for it in items_payload:
                    item_id = it.get('stationery_item_id') or it.get('id')
                    qty = int(it.get('requested_qty', 0))
                    if qty <= 0 and not is_draft:
                        continue

                    cursor.execute("SELECT * FROM stationery_item_master WHERE id = ?", (item_id,))
                    m_item = cursor.fetchone()
                    if m_item:
                        rate_snap = float(m_item['rate_per_uom'])
                        uom_snap = m_item['uom']
                        name_snap = m_item['item_name']
                        code_snap = m_item['item_code']
                        line_amount = round(qty * rate_snap, 2)
                        total_amount += line_amount
                        snapshot_items.append({
                            'stationery_item_id': item_id,
                            'name': name_snap,
                            'code': code_snap,
                            'uom': uom_snap,
                            'rate': rate_snap,
                            'qty': qty,
                            'amount': line_amount
                        })

                if not is_draft and len(snapshot_items) == 0:
                    self.send_error_json("At least one stationery item with quantity greater than zero is required.", status=400)
                    return

                dept_id = current_user.get('department_id') or 1

                cursor.execute("""
                INSERT INTO stationery_requirements (
                    requirement_no, request_date, created_by_id, department_id,
                    project_debit_code, delivery_location, required_by_date,
                    remarks, status, total_amount
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    requirement_no, req_date, current_user['id'], dept_id,
                    project_code, delivery_location, required_by_date,
                    remarks, status, total_amount
                ))
                new_req_id = cursor.lastrowid

                for s in snapshot_items:
                    cursor.execute("""
                    INSERT INTO stationery_requirement_items (
                        requirement_id, stationery_item_id, item_name_snapshot,
                        item_code_snapshot, uom_snapshot, rate_per_uom_snapshot,
                        requested_qty, approved_qty, issued_qty, amount
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)
                    """, (
                        new_req_id, s['stationery_item_id'], s['name'],
                        s['code'], s['uom'], s['rate'], s['qty'], s['amount']
                    ))

                action_text = 'DRAFT_CREATED' if is_draft else 'REQUIREMENT_SUBMITTED'
                cursor.execute("""
                INSERT INTO stationery_requirement_history (
                    requirement_id, action, old_status, new_status, remarks, action_by_id
                ) VALUES (?, ?, NULL, ?, ?, ?)
                """, (new_req_id, action_text, status, f"Requirement {requirement_no} with {len(snapshot_items)} item(s) created", current_user['id']))

                log_audit(conn, current_user['id'], None, 'CREATE_STATIONERY_REQ', None, status,
                          f"Raised Stationery Requirement {requirement_no} (Total: Rs.{total_amount})")

                if not is_draft:
                    copied = notify_admin_team(
                        conn, None, 'NEW_STATIONERY_REQUEST',
                        f"New Stationery Requirement: {requirement_no}",
                        f"{current_user['name']} submitted stationery request {requirement_no} ({len(snapshot_items)} items, Rs.{total_amount:,.2f}).",
                        requester_id=current_user['id']
                    )
                    create_notification(
                        conn, current_user['id'], None, 'STATIONERY_SUBMITTED',
                        f"Stationery Requirement {requirement_no} Submitted",
                        f"Your stationery requirement with {len(snapshot_items)} items (Value: Rs.{total_amount:,.2f}) has been submitted for approval.",
                        email=not copied
                    )

                conn.commit()

                self.send_json({
                    'success': True,
                    'requirement_id': new_req_id,
                    'requirement_no': requirement_no,
                    'message': f"Stationery Requirement {requirement_no} {'saved as draft' if is_draft else 'submitted successfully'}!"
                }, status=201)
                return

            # Stationery Requirement Actions (Approve, Issue, Reject, Cancel, Complete)
            elif path.startswith('/api/stationery/requirements/') and path.endswith('/action'):
                req_id = path.split('/')[4]
                action = body.get('action')
                remarks = body.get('remarks', '').strip()
                reason = body.get('reason', '').strip()
                items_updates = body.get('items', [])

                cursor = conn.cursor()
                cursor.execute("SELECT * FROM stationery_requirements WHERE id = ?", (req_id,))
                req_row = cursor.fetchone()
                if not req_row:
                    self.send_error_json("Stationery requirement not found", status=404)
                    return

                old_status = req_row['status']
                new_status = old_status

                is_owner = req_row['created_by_id'] == current_user['id']
                staff = self._is_admin(current_user)
                if action in ('SUBMIT', 'CANCEL'):
                    if not (is_owner or staff):
                        self.send_error_json("Stationery requirement not found", status=404)
                        return
                    if action == 'SUBMIT' and old_status != 'DRAFT':
                        self.send_error_json("Only a draft can be submitted.", status=400)
                        return
                    if action == 'CANCEL' and not staff and old_status in ('ISSUED', 'PARTIALLY_ISSUED', 'COMPLETED', 'CANCELLED', 'REJECTED'):
                        self.send_error_json("This requirement can no longer be cancelled.", status=400)
                        return
                elif action in ('APPROVE', 'PARTIAL_APPROVE', 'ISSUE', 'PARTIAL_ISSUE', 'COMPLETE', 'REJECT'):
                    if not staff:
                        self._deny("Admin privileges required.")
                        return
                else:
                    self.send_error_json("Unknown action.", status=400)
                    return

                # A requirement moves forward through its life (submitted -> approved -> issued -> completed) and each step is
                # open only from the stage before it. Without this, an approved requirement could be approved again, and an issued
                # or closed one could be dragged back to "approved".
                allowed_from = STATIONERY_ACTION_STAGES.get(action)
                if allowed_from and old_status not in allowed_from:
                    label = old_status.replace('_', ' ').lower()
                    self.send_error_json(f"This requirement is already {label}; it can no longer be {STATIONERY_ACTION_VERB[action]}.", status=409)
                    return

                if action == 'SUBMIT':
                    new_status = 'SUBMITTED'
                    cursor.execute("UPDATE stationery_requirements SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?", (new_status, req_id))
                    notify_admin_team(conn, None, 'NEW_STATIONERY_REQUEST', f"Stationery Requirement Submitted: {req_row['requirement_no']}", f"Requirement {req_row['requirement_no']} was submitted for approval.", requester_id=req_row['created_by_id'])

                elif action in ('APPROVE', 'PARTIAL_APPROVE'):
                    is_partial = False
                    for it in items_updates:
                        item_id = it.get('id')
                        line = conn.execute("SELECT requested_qty FROM stationery_requirement_items WHERE id = ? AND requirement_id = ?",
                                            (item_id, req_id)).fetchone()
                        if not line:
                            self.send_error_json("Unknown stationery item.", status=400)
                            return
                        app_qty = int(it.get('approved_qty', 0))
                        req_qty = int(line['requested_qty'])
                        if app_qty < 0 or app_qty > req_qty:
                            self.send_error_json("Approved quantity must be between 0 and the requested quantity.", status=400)
                            return
                        if app_qty < req_qty:
                            is_partial = True
                        cursor.execute("UPDATE stationery_requirement_items SET approved_qty = ? WHERE id = ? AND requirement_id = ?", (app_qty, item_id, req_id))

                    new_status = 'PARTIALLY_APPROVED' if is_partial else 'APPROVED'
                    cursor.execute("""
                    UPDATE stationery_requirements 
                    SET status = ?, admin_remarks = ?, updated_at = datetime('now', 'localtime') 
                    WHERE id = ?
                    """, (new_status, remarks or f"Approved by {current_user['name']}", req_id))

                    create_notification(conn, req_row['created_by_id'], None, 'STATIONERY_APPROVED',
                                        f"Stationery {req_row['requirement_no']} {new_status.replace('_', ' ').title()}",
                                        f"Your requirement {req_row['requirement_no']} was {new_status.replace('_', ' ').lower()}. Remarks: {remarks or 'None'}")

                elif action in ('ISSUE', 'PARTIAL_ISSUE'):
                    is_partial_issue = False
                    for it in items_updates:
                        item_id = it.get('id')
                        line = conn.execute("SELECT approved_qty FROM stationery_requirement_items WHERE id = ? AND requirement_id = ?",
                                            (item_id, req_id)).fetchone()
                        if not line:
                            self.send_error_json("Unknown stationery item.", status=400)
                            return
                        iss_qty = int(it.get('issued_qty', 0))
                        app_qty = int(line['approved_qty'])
                        if iss_qty < 0 or iss_qty > app_qty:
                            self.send_error_json("Issued quantity must be between 0 and the approved quantity.", status=400)
                            return
                        if iss_qty < app_qty:
                            is_partial_issue = True
                        cursor.execute("UPDATE stationery_requirement_items SET issued_qty = ? WHERE id = ? AND requirement_id = ?", (iss_qty, item_id, req_id))

                    new_status = 'PARTIALLY_ISSUED' if is_partial_issue else 'ISSUED'
                    cursor.execute("""
                    UPDATE stationery_requirements 
                    SET status = ?, admin_remarks = ?, updated_at = datetime('now', 'localtime') 
                    WHERE id = ?
                    """, (new_status, remarks or f"Items issued by {current_user['name']}", req_id))

                    create_notification(conn, req_row['created_by_id'], None, 'STATIONERY_ISSUED',
                                        f"Stationery {req_row['requirement_no']} {new_status.replace('_', ' ').title()}",
                                        f"Stationery items for {req_row['requirement_no']} have been issued. Please collect from Store / Delivery Point.")

                elif action == 'COMPLETE':
                    new_status = 'COMPLETED'
                    cursor.execute("UPDATE stationery_requirements SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?", (new_status, req_id))
                    create_notification(conn, req_row['created_by_id'], None, 'STATIONERY_COMPLETED',
                                        f"Stationery {req_row['requirement_no']} Completed",
                                        f"Stationery requirement {req_row['requirement_no']} has been fully closed and fulfilled.")

                elif action == 'REJECT':
                    if not reason:
                        self.send_error_json("Rejection reason is mandatory.", status=400)
                        return
                    new_status = 'REJECTED'
                    cursor.execute("""
                    UPDATE stationery_requirements 
                    SET status = ?, rejection_reason = ?, admin_remarks = ?, updated_at = datetime('now', 'localtime') 
                    WHERE id = ?
                    """, (new_status, reason, remarks, req_id))
                    create_notification(conn, req_row['created_by_id'], None, 'STATIONERY_REJECTED',
                                        f"Stationery {req_row['requirement_no']} Rejected",
                                        f"Your stationery requirement was rejected. Reason: {reason}")

                elif action == 'CANCEL':
                    new_status = 'CANCELLED'
                    cursor.execute("UPDATE stationery_requirements SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?", (new_status, req_id))

                cursor.execute("""
                INSERT INTO stationery_requirement_history (
                    requirement_id, action, old_status, new_status, remarks, action_by_id
                ) VALUES (?, ?, ?, ?, ?, ?)
                """, (req_id, action, old_status, new_status, remarks or reason or f"Action {action} performed", current_user['id']))

                log_audit(conn, current_user['id'], None, f"STATIONERY_{action}", old_status, new_status,
                          f"Stationery {req_row['requirement_no']} transition from {old_status} to {new_status}")

                conn.commit()
                self.send_json({
                    'success': True,
                    'status': new_status,
                    'message': f"Stationery Requirement {req_row['requirement_no']} updated to {new_status}."
                })
                return

            # Test IT Sound System Email Notification
            elif path == '/api/settings/it-notification/test':
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                custom_emails = email_service.clean_recipients(body.get('emails'))
                res = email_service.send_test_email(conn, custom_emails)
                log_audit(conn, current_user['id'] if current_user else 1, None, 'TEST_IT_EMAIL', None, str(res['recipients']), "Dispatched Test IT Sound Notification Email")
                self.send_json({
                    'success': res['success'],
                    'status': res['status'],
                    'recipients': res['recipients'],
                    'message': f"Test notification sent to {', '.join(res['recipients'])}",
                    'details': res
                })
                return

            # User Registration & Role Access Provision (Super Admin & Admin Manager)
            elif path == '/api/users':
                if not current_user or current_user['role_name'] not in MANAGER_ROLES:
                    self.send_error_json("Only Super Admin or Admin Manager can register users.", status=403)
                    return
                emp_id = str(body.get('employee_id') or '').strip().upper()
                name = str(body.get('name') or '').strip()
                email = str(body.get('email') or '').strip()
                dept_id = int(body.get('department_id') or 1)
                designation = str(body.get('designation') or 'Project Engineer').strip()[:100]
                role_id = int(body.get('role_id') or 1)  # default: Employee

                if not emp_id or not name or not email:
                    self.send_error_json("Employee ID, Full Name, and Email are required.", status=400)
                    return
                if not EMP_ID_RE.match(emp_id):
                    self.send_error_json("PS number may only contain letters, digits, dot, dash and underscore.", status=400)
                    return
                if len(name) > 100 or len(email) > 254 or not EMAIL_RE.match(email):
                    self.send_error_json("Please enter a valid name and email address.", status=400)
                    return
                new_role = self._role_by_id(conn, role_id)
                if not new_role:
                    self.send_error_json("Unknown role.", status=400)
                    return
                if not can_manage_role(current_user['role_name'], new_role['name']):
                    self._deny("You can only create users with a role below your own.")
                    return
                if not conn.execute("SELECT 1 FROM departments WHERE id = ?", (dept_id,)).fetchone():
                    self.send_error_json("Unknown department.", status=400)
                    return

                cursor = conn.cursor()
                cursor.execute("SELECT id FROM users WHERE UPPER(employee_id) = UPPER(?) OR UPPER(email) = UPPER(?)", (emp_id, email))
                if cursor.fetchone():
                    self.send_error_json(f"User with Employee ID '{emp_id}' or Email '{email}' already exists.", status=400)
                    return

                local_password = body.get('local_password') or ''
                if local_password:
                    pw_error = passwords.validate(local_password)
                    if pw_error:
                        self.send_error_json(pw_error, status=400)
                        return

                new_user = db.create_user_with_role(conn, emp_id, name, email, dept_id, designation, role_id)
                if local_password:
                    db.set_user_password(conn, new_user['id'], local_password)
                log_audit(conn, current_user['id'], None, 'CREATE_USER', None, f"{emp_id} ({new_user['role_name']})", f"Created user {name} ({emp_id}) with role {new_user['role_display_name']}")
                self.send_json({'success': True, 'user': new_user, 'message': f"User '{name}' registered successfully with role '{new_user['role_display_name']}'."})
                return

            # 1. Active Directory / Employee Register Login
            if path == '/api/auth/login':
                emp_id = body.get('employee_id') or body.get('ps_number') or body.get('username')
                password = body.get('password')
                if not isinstance(password, str) and password is not None:
                    password = None
                if not isinstance(emp_id, str):
                    emp_id = ''

                if self._login_throttled(emp_id):
                    log_audit(conn, None, None, 'LOGIN_THROTTLED', None, str(emp_id)[:64], "Login blocked: too many failed attempts")
                    self.send_error_json("Too many failed attempts. Please wait a few minutes and try again.", status=429)
                    return

                success, user_or_err, auth_source = ad_auth.authenticate_user(emp_id, password, None, conn)
                if success:
                    ldap_profile = user_or_err.pop('_ldap', None)
                    self._clear_login_failures(emp_id)
                    self._start_login_session(user_or_err, ldap_profile)
                    updated_user = get_current_user(conn)
                    log_audit(conn, user_or_err['id'], None, 'AD_LOGIN', None, updated_user['employee_id'], f"Logged in via {auth_source}")
                    payload = {
                        'success': True,
                        'user': updated_user,
                        'auth_source': auth_source,
                        'message': f"Authenticated successfully via {auth_source}"
                    }
                    payload['csrf_token'] = CURRENT_SESSION.get('csrf')
                    if not updated_user.get('profile_completed'):
                        payload['ldap_profile'] = ldap_profile
                    self.send_json(payload)
                else:
                    self._record_login_failure(emp_id)
                    log_audit(conn, None, None, 'LOGIN_FAILED', None, str(emp_id)[:64], "Failed login attempt")
                    self.send_error_json(str(user_or_err), status=401)
                return

            elif path == '/api/auth/logout':
                if CURRENT_SESSION.get('user_id'):
                    log_audit(conn, CURRENT_SESSION['user_id'], None, 'LOGOUT', CURRENT_SESSION.get('employee_id'), None, "User logged out")
                self._end_session()
                self.send_json({'success': True, 'message': 'Logged out successfully'})
                return

            # First-login profile setup: confirm name, email and site once.
            elif path == '/api/auth/complete-profile':
                if not current_user:
                    self.send_error_json("Not signed in.", status=401)
                    return
                name = (body.get('name') or '').strip()
                email = (body.get('email') or '').strip().lower()
                site = (body.get('site') or '').strip()
                if len(name) < 2 or len(name) > 100:
                    self.send_error_json("Please enter your full name.")
                    return
                if len(email) > 254 or not EMAIL_RE.match(email):
                    self.send_error_json("Please enter a valid email address.")
                    return
                if site not in SITES:
                    self.send_error_json("Please select your location / site.")
                    return
                cursor = conn.cursor()
                cursor.execute("SELECT id FROM users WHERE LOWER(email) = ? AND id != ?", (email, current_user['id']))
                if cursor.fetchone():
                    self.send_error_json("That email address is already used by another account.", status=409)
                    return
                cursor.execute(
                    "UPDATE users SET name = ?, email = ?, site = ?, profile_completed = 1 WHERE id = ?",
                    (name, email, site, current_user['id'])
                )
                conn.commit()
                log_audit(conn, current_user['id'], None, 'PROFILE_COMPLETED', None, f"{name} / {email} / {site}", "Completed first-login profile setup")
                self.send_json({'success': True, 'user': get_current_user(conn)})
                return

            # 2. Real-Time Conflict & Capacity Check
            elif path == '/api/conflict-check':
                room_id = body.get('room_id')
                room_name = body.get('room_name')
                req_date = body.get('request_date')
                start_time = body.get('start_time')
                end_time = body.get('end_time')
                attendees = int(body.get('attendees', 0))
                exclude_req_id = body.get('exclude_request_id')
                photographer = body.get('photographer_type')

                cursor = conn.cursor()
                if not room_id and room_name:
                    cursor.execute("SELECT id, room_name, capacity FROM conference_rooms WHERE room_name = ?", (room_name,))
                    r = cursor.fetchone()
                    if r:
                        room_id = r['id']

                conflicts = []
                warnings = []

                # Room overlap check
                if room_id and req_date and start_time and end_time:
                    query_sql = """
                    SELECT r.id, r.request_number, r.meeting_title, r.start_time, r.end_time, u.name as booked_by, cr.room_name
                    FROM requests r
                    JOIN conference_bookings cb ON r.id = cb.request_id
                    JOIN conference_rooms cr ON cb.conference_room_id = cr.id
                    LEFT JOIN users u ON r.created_by_id = u.id
                    WHERE cb.conference_room_id = ?
                      AND r.request_date = ?
                      AND r.status NOT IN ('CANCELLED', 'REJECTED')
                      AND NOT (r.end_time <= ? OR r.start_time >= ?)
                    """
                    params = [room_id, req_date, start_time, end_time]
                    if exclude_req_id:
                        query_sql += " AND r.id != ?"
                        params.append(exclude_req_id)
                    
                    cursor.execute(query_sql, params)
                    clashes = cursor.fetchall()
                    for c in clashes:
                        conflicts.append({
                            'type': 'ROOM_DOUBLE_BOOKING',
                            'message': f"Conference Room '{c['room_name']}' is already booked from {c['start_time']} to {c['end_time']} by {c['booked_by']} ({c['request_number']} - {c['meeting_title']}).",
                            'clashing_request': dict(c)
                        })

                    # Room capacity warning
                    cursor.execute("SELECT room_name, capacity FROM conference_rooms WHERE id = ?", (room_id,))
                    room_info = cursor.fetchone()
                    if room_info and attendees > room_info['capacity']:
                        warnings.append({
                            'type': 'CAPACITY_EXCEEDED',
                            'message': f"Selected room capacity is {room_info['capacity']}. You have entered {attendees} attendees. Extra seating or a larger hall is recommended."
                        })

                # Resource conflict check: Drone photographer
                if photographer == 'DRONE' and req_date and start_time and end_time:
                    cursor.execute("""
                    SELECT r.id, r.request_number, r.meeting_title, r.start_time, r.end_time
                    FROM requests r
                    LEFT JOIN conference_bookings cb ON r.id = cb.request_id
                    LEFT JOIN conference_additional_requirements car ON cb.id = car.conference_booking_id
                    LEFT JOIN flag_off_requests fo ON r.id = fo.request_id
                    LEFT JOIN flag_off_additional foa ON fo.id = foa.flag_off_request_id
                    WHERE r.request_date = ?
                      AND r.status NOT IN ('CANCELLED', 'REJECTED')
                      AND (car.photographer_type = 'DRONE' OR foa.photographer_type = 'DRONE')
                      AND NOT (r.end_time <= ? OR r.start_time >= ?)
                    """, (req_date, start_time, end_time))
                    drone_clashes = cursor.fetchall()
                    for dc in drone_clashes:
                        warnings.append({
                            'type': 'RESOURCE_CONFLICT',
                            'message': f"Drone media team is already allocated to {dc['request_number']} ({dc['meeting_title']}) from {dc['start_time']} to {dc['end_time']}."
                        })

                self.send_json({
                    'has_conflicts': len(conflicts) > 0,
                    'conflicts': conflicts,
                    'has_warnings': len(warnings) > 0,
                    'warnings': warnings
                })
                return

            # 3. Create Request (Conference Room, Pantry, Flag Off, FAT)
            elif path == '/api/requests':
                req_type = body.get('request_type') # CONFERENCE_ROOM, PANTRY, FLAG_OFF, FAT
                if req_type not in ('CONFERENCE_ROOM', 'PANTRY', 'FLAG_OFF', 'FAT', 'FAT_ARRANGEMENT', 'FATS_ARRANGEMENT', 'INDUSTRIAL_VISIT', 'IV'):
                    self.send_error_json("Invalid request_type")
                    return

                cursor = conn.cursor()
                req_number = generate_request_number(conn, req_type)
                
                # Resolve Department
                dept_id = body.get('department_id') or current_user.get('department_id') or 1
                meeting_title = body.get('meeting_title', '').strip() or f"New {req_type.replace('_', ' ').title()}"
                project_code = body.get('project_code', '').strip()
                req_date = body.get('request_date', date.today().isoformat())
                start_time = body.get('start_time', '10:00')
                end_time = body.get('end_time', '11:00')
                location = body.get('location', '').strip()
                priority = body.get('priority', 'NORMAL')
                priority_reason = str(body.get('priority_reason', ''))[:500]
                is_draft = bool(body.get('is_draft', False))
                initial_status = 'DRAFT' if is_draft else 'SUBMITTED'
                if priority not in PRIORITIES:
                    self.send_error_json("Invalid priority.", status=400)
                    return
                if not conn.execute("SELECT 1 FROM departments WHERE id = ?", (int(dept_id),)).fetchone():
                    self.send_error_json("Unknown department.", status=400)
                    return

                if not is_draft and not project_code:
                    self.send_error_json("Project / Debit Code is required.", status=400)
                    return

                # Date validation
                try:
                    p_date = datetime.strptime(req_date, "%Y-%m-%d").date()
                    if p_date < date.today() and not self._is_admin(current_user):
                        self.send_error_json("Booking date cannot be in the past.")
                        return
                except Exception:
                    pass

                # Time validation
                if start_time >= end_time:
                    self.send_error_json("End time must be after Start time.")
                    return
                if req_type == 'PANTRY':
                    hours_error = pantry_hours_error(start_time, end_time, body.get('tea_serving_time') or start_time)
                    if hours_error:
                        self.send_error_json(hours_error, status=400)
                        return

                # Conflict Validation for Conference Room (if not draft)
                if req_type == 'CONFERENCE_ROOM' and not is_draft:
                    room_id = body.get('conference_room_id')
                    if not room_id and location:
                        cursor.execute("SELECT id FROM conference_rooms WHERE room_name = ?", (location,))
                        r_row = cursor.fetchone()
                        if r_row:
                            room_id = r_row['id']
                    
                    if room_id:
                        cursor.execute("""
                        SELECT r.request_number, r.meeting_title, r.start_time, r.end_time 
                        FROM requests r
                        JOIN conference_bookings cb ON r.id = cb.request_id
                        WHERE cb.conference_room_id = ? 
                          AND r.request_date = ? 
                          AND r.status NOT IN ('CANCELLED', 'REJECTED')
                          AND NOT (r.end_time <= ? OR r.start_time >= ?)
                        """, (room_id, req_date, start_time, end_time))
                        conflict = cursor.fetchone()
                        if conflict and not (body.get('admin_override') and self._is_admin(current_user)):
                            self.send_error_json(
                                f"Conference room is already booked from {conflict['start_time']} to {conflict['end_time']} ({conflict['request_number']}).",
                                status=409,
                                details={'conflict': dict(conflict)}
                            )
                            return

                # Insert parent request
                cursor.execute("""
                INSERT INTO requests (
                    request_number, request_type, created_by_id, department_id,
                    meeting_title, project_code, request_date, start_time, end_time,
                    location, status, priority, priority_reason, admin_remarks
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    req_number, req_type, current_user['id'], dept_id,
                    meeting_title, project_code, req_date, start_time, end_time,
                    location, initial_status, priority, priority_reason, (body.get('admin_remarks') if self._is_admin(current_user) else None)
                ))
                new_req_id = cursor.lastrowid

                # 3A. Module Specific: Conference Room
                if req_type == 'CONFERENCE_ROOM':
                    room_id = body.get('conference_room_id')
                    if not room_id and location:
                        cursor.execute("SELECT id FROM conference_rooms WHERE room_name = ?", (location,))
                        r_row = cursor.fetchone()
                        room_id = r_row['id'] if r_row else 1

                    internal_att = int(body.get('internal_attendees', 0))
                    customer_att = int(body.get('customer_attendees', 0))
                    visitor_att = int(body.get('visitor_attendees', 0))
                    other_att = int(body.get('other_attendees', 0))
                    foreign_att = int(body.get('foreign_national_attendees', 0))
                    total_att = internal_att + customer_att + visitor_att + other_att + foreign_att
                    if total_att == 0:
                        total_att = int(body.get('total_attendees', 1))
                    enforce_beverage_quota(cursor, body.get('services', []), total_att)
                    service_rows = prepare_conference_services(cursor, body.get('services', []), room_id, customer_att, start_time)

                    cursor.execute("""
                    INSERT INTO conference_bookings (
                        request_id, conference_room_id, internal_attendees, customer_attendees, visitor_attendees,
                        other_attendees, foreign_national_attendees, total_attendees, name_tallies
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (new_req_id, room_id, internal_att, customer_att, visitor_att, other_att, foreign_att, total_att, body.get('name_tallies', '')))
                    cb_id = cursor.lastrowid

                    # Services
                    for stype, qty, desc, serving_no, serve_time in service_rows:
                        cursor.execute("""
                        INSERT INTO conference_services (conference_booking_id, service_type, quantity, other_description, serving_no, serve_time)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """, (cb_id, stype, qty, desc, serving_no, serve_time))

                    # Food arrangements
                    foods = body.get('food_arrangements', [])
                    for f in foods:
                        mtype = f.get('meal_type', 'LUNCH').upper()
                        source_val = f.get('source', 'INHOUSE').upper()
                        if mtype == 'BREAKFAST':
                            bk_loc = f.get('breakfast_location', 'Working Breakfast')
                            t_serve = f.get('time_to_serve', '08:30')
                            if t_serve < '08:00' or t_serve > '10:00':
                                t_serve = '08:30'
                            cursor.execute("""
                            INSERT INTO food_arrangements (
                                conference_booking_id, meal_type, breakfast_location, source, count, food_type, cuisine, time_to_serve,
                                odc_package_option, transportation_cost
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """, (
                                cb_id, 'BREAKFAST', bk_loc, 'INHOUSE',
                                int(f.get('count', total_att)), 'VEG',
                                bk_loc, t_serve,
                                None, 0
                            ))
                        else:
                            odc_opt = f.get('odc_package_option')
                            transport_cost = 0
                            if source_val == 'ODC':
                                if not odc_opt:
                                    odc_opt = 'OPTION_1'
                                if odc_opt == 'OPTION_3':
                                    f_type = 'VEG'
                                    cuis = 'ODC - Option 3: Classic Vegetarian Feast (₹1050/plate)'
                                elif odc_opt == 'OPTION_2':
                                    f_type = 'MIXED'
                                    cuis = 'ODC - Option 2: Executive Non-Veg & Veg Spread (₹1250/plate)'
                                else:
                                    f_type = 'MIXED'
                                    cuis = 'ODC - Option 1: Premium Non-Veg & Veg Banquet (₹1650/plate)'
                                transport_cost = 3000
                            else:
                                f_type = f.get('food_type', 'VEG')
                                cuis = f.get('cuisine', 'North Indian Executive Thali')
                                odc_opt = None
                                transport_cost = 0

                            cursor.execute("""
                            INSERT INTO food_arrangements (
                                conference_booking_id, meal_type, breakfast_location, source, count, food_type, cuisine, time_to_serve,
                                odc_package_option, transportation_cost
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """, (
                                cb_id, mtype, None, source_val,
                                int(f.get('count', total_att)), f_type,
                                cuis, f.get('time_to_serve', '13:00'),
                                odc_opt, transport_cost
                            ))

                    # Additional requirements
                    add_req = body.get('additional_requirements', {})
                    shop_round_val = add_req.get('shop_round', 'None')
                    if isinstance(shop_round_val, list):
                        shop_round_val = ', '.join([str(s).strip() for s in shop_round_val if str(s).strip() and str(s).strip() != 'None']) or 'None'
                    elif not shop_round_val:
                        shop_round_val = 'None'

                    # Security restriction: Foreign nationals cannot visit restricted AIT-2
                    if foreign_att > 0 and 'AIT-2' in shop_round_val:
                        shop_round_val = ', '.join([s.strip() for s in shop_round_val.split(',') if s.strip() and s.strip() != 'AIT-2']) or 'None'

                    # Safety helmet count cap (visitors, guests other than customers, and foreign nationals)
                    max_helmets = visitor_att + other_att + foreign_att
                    helmet_count = min(max(0, int(add_req.get('helmet_count', 0))), max_helmets)

                    it_sound_val = 1 if (add_req.get('it_sound_system_required') in (1, '1', True, 'true', 'Yes', 'YES')) else 0
                    bouquet_val = 1 if (add_req.get('bouquet_required') in (1, '1', True, 'true', 'Yes', 'YES') or int(add_req.get('bouquet_count') or 0) > 0) else 0
                    bouquet_count = int(add_req.get('bouquet_count') or 0) if bouquet_val else 0
                    if bouquet_val and bouquet_count <= 0:
                        bouquet_count = 1
                    bouquet_type = add_req.get('bouquet_type', 'Standard Welcome Bouquet') if bouquet_val else 'NONE'

                    cursor.execute("""
                    INSERT INTO conference_additional_requirements (
                        conference_booking_id, photographer_type, helmet_count, buggy_required,
                        buggy_count, shop_round, memento_option, tree_certificate_required,
                        tree_certificate_name, visitor_book_required, visitor_book_name,
                        it_sound_system_required, bouquet_required, bouquet_count, bouquet_type
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (
                        cb_id, add_req.get('photographer_type', 'NOT_REQUIRED'),
                        helmet_count,
                        1 if add_req.get('buggy_required') else 0,
                        int(add_req.get('buggy_count', 0)),
                        shop_round_val,
                        add_req.get('memento_option', 'NONE'),
                        1 if add_req.get('tree_certificate_required') else 0,
                        add_req.get('tree_certificate_name'),
                        1 if add_req.get('visitor_book_required') else 0,
                        add_req.get('visitor_book_name'),
                        it_sound_val,
                        bouquet_val,
                        bouquet_count,
                        bouquet_type
                    ))

                    # IT Sound System is required: the IT team gets a task here and a mail once the request is saved
                    if it_sound_val == 1 and not is_draft:
                        cursor.execute("SELECT * FROM conference_rooms WHERE id = ?", (room_id,))
                        r_info = cursor.fetchone()
                        room_data_dict = dict(r_info) if r_info else {'room_name': location, 'location': location, 'capacity': total_att}

                        # Auto-assign IT task
                        cursor.execute("""
                        INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status)
                        VALUES (?, ?, 4, ?, ?, 'PENDING')
                        """, (new_req_id, f"IT Sound System & AV Setup ({room_data_dict.get('room_name')}) - PA Testing", priority, req_date))

                    # A shop round is part of this booking: tell the people who arrange it
                    if shop_round_requested(shop_round_val) and not is_draft:
                        notify_shop_round(conn, new_req_id, current_user, {
                            'request_number': req_number, 'meeting_title': meeting_title, 'request_date': req_date,
                            'start_time': start_time, 'end_time': end_time, 'project_code': project_code,
                            'room_id': room_id, 'location': location, 'shops': shop_round_val,
                        }, {'internal': internal_att, 'customer': customer_att, 'visitor': visitor_att, 'other': other_att,
                            'foreign': foreign_att, 'total': total_att},
                            {'helmet_count': helmet_count, 'buggy_required': add_req.get('buggy_required'),
                             'buggy_count': add_req.get('buggy_count'), 'photographer_type': add_req.get('photographer_type')})

                    # Auto generate standard tasks
                    cursor.execute("""
                    INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status)
                    VALUES (?, ?, 4, ?, ?, 'PENDING')
                    """, (new_req_id, f"Conference Room Setup ({location}) & VC Check", priority, req_date))

                    if len(foods) > 0:
                        cursor.execute("""
                        INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status)
                        VALUES (?, ?, 5, ?, ?, 'PENDING')
                        """, (new_req_id, f"Arrange Catering ({foods[0].get('meal_type', 'Meal')}) for {total_att} attendees", priority, req_date))

                    if bouquet_val == 1:
                        cursor.execute("""
                        INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status)
                        VALUES (?, ?, 5, ?, ?, 'PENDING')
                        """, (new_req_id, f"Arrange {bouquet_count} Welcome Flower Bouquet(s) ({bouquet_type}) for {location}", priority, req_date))

                # 3B. Module Specific: Pantry
                elif req_type == 'PANTRY':
                    internal_att = int(body.get('internal_attendees', 0))
                    customer_att = int(body.get('customer_attendees', 0))
                    visitor_att = int(body.get('visitor_attendees', 0))
                    other_att = int(body.get('other_attendees', 0))
                    total_att = internal_att + customer_att + visitor_att + other_att
                    if total_att == 0:
                        total_att = int(body.get('total_attendees', 1))

                    items = body.get('pantry_services', [])
                    enforce_beverage_quota(cursor, items, total_att)

                    tea_serve_time = body.get('tea_serving_time', start_time)
                    tea_frequency = min(4, max(1, int(body.get('tea_frequency') or 1)))
                    tea_sched = body.get('tea_serving_schedule', '')

                    cursor.execute("""
                    INSERT INTO pantry_requests (
                        request_id, location, internal_attendees, customer_attendees, visitor_attendees, other_attendees,
                        total_attendees, special_instructions, tea_serving_time, tea_frequency, tea_serving_schedule
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (new_req_id, location, internal_att, customer_att, visitor_att, other_att, total_att, body.get('special_instructions', ''), tea_serve_time, tea_frequency, tea_sched))
                    pr_id = cursor.lastrowid

                    # Pantry items
                    for itm in items:
                        stype = itm.get('service_type')
                        qty = int(itm.get('quantity', 1))
                        # Almond / Cashew only if customer_att > 0
                        if customer_att <= 0 and any(k in str(stype).upper() for k in ['ALMOND', 'CASHEW', 'DRY_FRUIT']):
                            continue
                        cursor.execute("""
                        INSERT INTO pantry_services (pantry_request_id, service_type, quantity)
                        VALUES (?, ?, ?)
                        """, (pr_id, stype, qty))

                    # Task
                    cursor.execute("""
                    INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status)
                    VALUES (?, ?, 5, ?, ?, 'PENDING')
                    """, (new_req_id, f"Prepare & Deliver Refreshments to {location}", priority, req_date))

                # 3C. Module Specific: Flag Off Ceremony
                elif req_type == 'FLAG_OFF':
                    total_att = int(body.get('attendee_count', 20))
                    cursor.execute("INSERT INTO flag_off_requests (request_id, attendee_count) VALUES (?, ?)", (new_req_id, total_att))
                    fo_id = cursor.lastrowid

                    # Services
                    srv = body.get('flag_off_services', {})
                    garland_big = int(srv.get('garland_big_count', srv.get('garland_vehicle_count', 0)))
                    garland_small = int(srv.get('garland_small_count', 0))
                    garland_count = int(srv.get('garland_count', garland_big + garland_small))
                    if garland_count == 0 and (garland_big > 0 or garland_small > 0):
                        garland_count = garland_big + garland_small
                    garland_type = srv.get('garland_type', 'BOTH' if (garland_big > 0 and garland_small > 0) else ('BIG' if garland_big > 0 else ('SMALL' if garland_small > 0 else 'NONE')))
                    sweets_count = int(srv.get('sweets_count', 0))
                    coconut_count = int(srv.get('coconut_count', 0))

                    cursor.execute("""
                    INSERT INTO flag_off_services (
                        flag_off_request_id, garland_count, garland_vehicle_count, garland_small_count,
                        sweets_count, coconut_count, lamp_required, garland_type, garland_big_count
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (
                        fo_id, garland_count,
                        garland_big,
                        garland_small,
                        sweets_count, coconut_count,
                        1 if srv.get('lamp_required') else 0,
                        garland_type, garland_big
                    ))

                    # IT Support
                    it_sup = body.get('flag_off_it_support', {})
                    pa_req = 1 if it_sup.get('pa_system_required', True) in (True, '1', 1, 'YES', 'true') else 0
                    cursor.execute("""
                    INSERT INTO flag_off_it_support (
                        flag_off_request_id, pa_system_required, laptop_count, speaker_count, microphone_count, other_equipment
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """, (
                        fo_id, pa_req,
                        int(it_sup.get('laptop_count', 0)),
                        int(it_sup.get('speaker_count', 0)),
                        int(it_sup.get('microphone_count', 0)),
                        it_sup.get('other_equipment', 'PA Sound System')
                    ))

                    # Additional / Photographer
                    add_fo = body.get('flag_off_additional', {})
                    photo_req = add_fo.get('photographer_type', 'ADMIN_PHOTOGRAPHER')
                    cursor.execute("INSERT INTO flag_off_additional (flag_off_request_id, photographer_type) VALUES (?, ?)", 
                                   (fo_id, photo_req))

                    # Auto generate Flag Off tasks
                    fo_tasks = []
                    if garland_count > 0:
                        fo_tasks.append((new_req_id, f"Arrange Garlands ({garland_count} Qty)", 4, priority, req_date))
                    if sweets_count > 0 or coconut_count > 0:
                        fo_tasks.append((new_req_id, f"Procure Sweets ({sweets_count} pcs) & {coconut_count} Coconuts", 5, priority, req_date))
                    if pa_req:
                        fo_tasks.append((new_req_id, f"Setup & Test PA Sound System at {location}", 5, priority, req_date))
                    if photo_req and photo_req != 'NOT_REQUIRED':
                        photo_label = 'Admin Photographer' if photo_req == 'ADMIN_PHOTOGRAPHER' else ('Professional Photographer' if photo_req == 'PROFESSIONAL_PHOTOGRAPHER' else photo_req.replace('_', ' ').title())
                        fo_tasks.append((new_req_id, f"Coordinate {photo_label}", 4, priority, req_date))

                    for ft in fo_tasks:
                        cursor.execute("""
                        INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status)
                        VALUES (?, ?, ?, ?, ?, 'PENDING')
                        """, ft)

                # 3D. Module Specific: FAT (Factory Acceptance Tests) Arrangements
                elif req_type in ('FAT', 'FAT_ARRANGEMENT', 'FATS_ARRANGEMENT'):
                    fat_req = body.get('fat_details') or body.get('fat_request') or body
                    
                    fat_date_to = fat_req.get('fat_date_to') or req_date
                    tc_loc = fat_req.get('table_chairs_location') or location
                    t_count = int(fat_req.get('table_count') or 0)
                    c_count = int(fat_req.get('chair_count') or 0)
                    
                    puja_req = 1 if (fat_req.get('puja_required') or fat_req.get('garland_count') or fat_req.get('coconut_count') or fat_req.get('sweets_count') or fat_req.get('pooja_thali_required')) else 0
                    p_date = fat_req.get('puja_date') or req_date
                    p_time = fat_req.get('puja_time') or start_time
                    garland_count = int(fat_req.get('garland_count') or 0)
                    coconut_count = int(fat_req.get('coconut_count') or 0)
                    sweets_count = int(fat_req.get('sweets_count') or 0)
                    pooja_thali_req = 1 if fat_req.get('pooja_thali_required') in (True, 1, '1', 'YES', 'true', 'Yes') else 0
                    photo_inhouse = 1 if fat_req.get('photographer_inhouse') in (True, 1, '1', 'YES', 'true', 'Yes') else 0
                    
                    ref_loc = fat_req.get('refreshments_location') or location
                    ref_time = fat_req.get('refreshments_time') or start_time
                    ref_freq = min(4, max(1, int(fat_req.get('refreshments_frequency') or 1)))
                    ref_sched = fat_req.get('refreshments_schedule') or ''
                    tea_count = int(fat_req.get('tea_count') or 0)
                    coffee_count = int(fat_req.get('coffee_count') or 0)
                    buttermilk_count = int(fat_req.get('buttermilk_count') or 0)
                    biscuits_count = int(fat_req.get('biscuits_count') or fat_req.get('biscuit_count') or 0)
                    water_bottle_count = int(fat_req.get('water_bottle_count') or 0)
                    
                    snack_req = 1 if (fat_req.get('snacks_required') or fat_req.get('snacks_count')) else 0
                    snack_loc = fat_req.get('snacks_location') or location
                    snack_time = fat_req.get('snacks_time') or '17:30'
                    snack_count = int(fat_req.get('snacks_count') or 0)

                    if (snack_req or snack_count > 0 or fat_req.get('snacks_time')) and not is_draft:
                        snack_time_val = str(snack_time).strip()[:5]
                        if snack_time_val < '17:30' or snack_time_val > '19:30':
                            self.send_error_json("Evening snacks serving time must be between 5:30 PM and 7:30 PM (17:30 - 19:30).", status=400)
                            return
                    
                    special_inst = fat_req.get('special_instructions') or body.get('special_instructions') or ''

                    cursor.execute("""
                    INSERT INTO fat_requests (
                        request_id, fat_date_to, table_chairs_location, table_count, chair_count,
                        puja_required, puja_date, puja_time, garland_count, coconut_count, sweets_count,
                        pooja_thali_required, photographer_inhouse,
                        refreshments_location, refreshments_time, refreshments_frequency, refreshments_schedule,
                        tea_count, coffee_count, buttermilk_count, biscuits_count, water_bottle_count,
                        snacks_required, snacks_location, snacks_time, snacks_count, special_instructions
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (
                        new_req_id, fat_date_to, tc_loc, t_count, c_count,
                        puja_req, p_date, p_time, garland_count, coconut_count, sweets_count,
                        pooja_thali_req, photo_inhouse,
                        ref_loc, ref_time, ref_freq, ref_sched,
                        tea_count, coffee_count, buttermilk_count, biscuits_count, water_bottle_count,
                        snack_req, snack_loc, snack_time, snack_count, special_inst
                    ))

                    # Auto generate FAT fulfillment tasks
                    fat_tasks = []
                    if t_count > 0 or c_count > 0:
                        fat_tasks.append((new_req_id, f"Setup {t_count} Tables & {c_count} Chairs at {tc_loc}", 4, priority, req_date))
                    if garland_count > 0 or coconut_count > 0 or sweets_count > 0 or pooja_thali_req:
                        thali_str = ' + Pooja Thali' if pooja_thali_req else ''
                        fat_tasks.append((new_req_id, f"Arrange Puja Material ({garland_count} Garlands, {coconut_count} Coconuts, {sweets_count} Sweets{thali_str}) by {p_time}", 5, priority, req_date))
                    if photo_inhouse:
                        fat_tasks.append((new_req_id, f"Coordinate Inhouse Photographer for FAT at {location} ({p_time})", 4, priority, req_date))
                    if (tea_count + coffee_count + buttermilk_count + biscuits_count + water_bottle_count) > 0:
                        ref_items = []
                        if tea_count > 0: ref_items.append(f"{tea_count} Tea")
                        if coffee_count > 0: ref_items.append(f"{coffee_count} Coffee")
                        if buttermilk_count > 0: ref_items.append(f"{buttermilk_count} Butter Milk")
                        if biscuits_count > 0: ref_items.append(f"{biscuits_count} Biscuits")
                        if water_bottle_count > 0: ref_items.append(f"{water_bottle_count} Water")
                        fat_tasks.append((new_req_id, f"Deliver Refreshments ({', '.join(ref_items)}) to {ref_loc} at {ref_time}", 5, priority, req_date))
                    if snack_count > 0:
                        fat_tasks.append((new_req_id, f"Prepare & Serve Evening Snacks ({snack_count} Qty) at {snack_loc} by {snack_time}", 5, priority, req_date))

                    for ft in fat_tasks:
                        cursor.execute("""
                        INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status)
                        VALUES (?, ?, ?, ?, ?, 'PENDING')
                        """, ft)

                
                # 3E. Module Specific: Industrial Visit
                elif req_type in ('INDUSTRIAL_VISIT', 'IV'):
                    iv_req = body.get('industrial_visit_details') or body.get('industrial_visit_request') or body
                    
                    v_date_to = iv_req.get('visit_date_to') or req_date
                    p_count = int(iv_req.get('people_count') or body.get('people_count') or body.get('attendee_count') or 1)
                    
                    memento_given = 1 if (iv_req.get('memento_given') in (1, True, '1', 'YES', 'true', 'Yes') or iv_req.get('memento_count')) else 0
                    memento_type = iv_req.get('memento_type') or 'Executive Memento'
                    memento_count = int(iv_req.get('memento_count') or (p_count if memento_given else 0))
                    
                    bk_req = 1 if (iv_req.get('breakfast_snacks_required') in (1, True, '1', 'YES', 'true', 'Yes') or iv_req.get('breakfast_snacks_count')) else 0
                    bk_time = iv_req.get('breakfast_snacks_time') or '09:30'
                    bk_count = int(iv_req.get('breakfast_snacks_count') or (p_count if bk_req else 0))
                    bk_details = iv_req.get('breakfast_snacks_details') or 'Refreshment Snacks'
                    
                    tea_req = 1 if (iv_req.get('tea_coffee_required') in (1, True, '1', 'YES', 'true', 'Yes') or iv_req.get('tea_coffee_count')) else 0
                    tea_time = iv_req.get('tea_coffee_time') or start_time
                    tea_freq = min(4, max(1, int(iv_req.get('tea_coffee_frequency') or 1)))
                    tea_count = int(iv_req.get('tea_coffee_count') or (p_count if tea_req else 0))
                    tea_sched = iv_req.get('tea_coffee_schedule') or ''
                    
                    meal_req = 1 if (iv_req.get('lunch_dinner_required') in (1, True, '1', 'YES', 'true', 'Yes') or iv_req.get('meal_count')) else 0
                    m_type = iv_req.get('meal_type') or 'LUNCH'
                    m_source = iv_req.get('meal_source') or 'INHOUSE'
                    m_time = iv_req.get('meal_time') or '13:00'
                    m_count = int(iv_req.get('meal_count') or (p_count if meal_req else 0))
                    m_opt = iv_req.get('meal_package_option') or ''
                    
                    photo_video = iv_req.get('photography_videography') or 'NOT_REQUIRED'
                    spec_ins = iv_req.get('special_instructions') or body.get('special_instructions') or ''

                    cursor.execute("""
                    INSERT INTO industrial_visit_requests (
                        request_id, visit_date_to, people_count,
                        memento_given, memento_type, memento_count,
                        breakfast_snacks_required, breakfast_snacks_time, breakfast_snacks_count, breakfast_snacks_details,
                        tea_coffee_required, tea_coffee_time, tea_coffee_frequency, tea_coffee_count, tea_coffee_schedule,
                        lunch_dinner_required, meal_type, meal_source, meal_time, meal_count, meal_package_option,
                        photography_videography, special_instructions
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (
                        new_req_id, v_date_to, p_count,
                        memento_given, memento_type, memento_count,
                        bk_req, bk_time, bk_count, bk_details,
                        tea_req, tea_time, tea_freq, tea_count, tea_sched,
                        meal_req, m_type, m_source, m_time, m_count, m_opt,
                        photo_video, spec_ins
                    ))

                    # Auto generate Industrial Visit tasks
                    iv_tasks = []
                    iv_tasks.append((new_req_id, f"Arrange Plant Gate Pass & Security Protocol ({p_count} Visitors)", 4, priority, req_date))
                    if memento_given and memento_count > 0:
                        iv_tasks.append((new_req_id, f"Procure & Package Mementos ({memento_count} pcs - {memento_type})", 5, priority, req_date))
                    if bk_req and bk_count > 0:
                        iv_tasks.append((new_req_id, f"Serve Breakfast/Snacks ({bk_count} Pax) at {bk_time}", 5, priority, req_date))
                    if tea_req and tea_count > 0:
                        iv_tasks.append((new_req_id, f"Coordinate Tea/Coffee Serving (Frequency: {tea_freq}x, {tea_count} cups)", 5, priority, req_date))
                    if meal_req and m_count > 0:
                        iv_tasks.append((new_req_id, f"Arrange {m_type.title()} Dining ({m_count} Pax - {m_source}) at {m_time}", 5, priority, req_date))
                    if photo_video and photo_video != 'NOT_REQUIRED':
                        label = photo_video.replace('_', ' ').title()
                        iv_tasks.append((new_req_id, f"Coordinate {label} Coverage for Industrial Visit", 4, priority, req_date))

                    for it in iv_tasks:
                        cursor.execute("""
                        INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status)
                        VALUES (?, ?, ?, ?, ?, 'PENDING')
                        """, it)

                conn.commit()

                # Audit Log
                log_audit(conn, current_user['id'], new_req_id, 'CREATE_REQUEST', None, initial_status, 
                          f"Created new {req_type.replace('_', ' ').title()} request {req_number}")

                # Notification to requester & Admin
                if not is_draft:
                    # one letter: Admin team in To, requester in Cc (Admin Manager also sees it in the bell)
                    copied = notify_admin_team(
                        conn, new_req_id, 'NEW_INCOMING_REQUEST',
                        f"New Request: {req_number}",
                        f"{current_user['name']} submitted a {req_type.replace('_', ' ').title()} request: '{meeting_title}'.",
                        requester_id=current_user['id']
                    )
                    create_notification(
                        conn, current_user['id'], new_req_id, 'REQUEST_SUBMITTED',
                        f"Request {req_number} Submitted",
                        f"Your request '{meeting_title}' for {req_date} has been submitted successfully.",
                        email=not copied
                    )
                    # IT sound system / PA audio needed (conference room or flag off): mail the IT team
                    it_details = it_support_details(conn, new_req_id)
                    if _it_live(it_details):
                        notify_it_support(conn, new_req_id, 'NEW', it_details)

                self.send_json({
                    'success': True,
                    'request_id': new_req_id,
                    'request_number': req_number,
                    'message': f"Request {req_number} created successfully!"
                }, status=201)
                return

            # 4. Request Action Transitions (Approve, Reject, Cancel, Assign, etc.)
            elif path.startswith('/api/requests/') and path.endswith('/action'):
                req_id = path.split('/')[3]
                action = body.get('action') # APPROVE, REJECT, RETURN_FOR_CORRECTION, ASSIGN, IN_PROGRESS, COMPLETE, CANCEL, OVERRIDE
                remarks = body.get('remarks', '').strip()
                reason = body.get('reason', '').strip()

                cursor = conn.cursor()
                cursor.execute("SELECT * FROM requests WHERE id = ?", (req_id,))
                req_row = cursor.fetchone()
                if not req_row:
                    self.send_error_json("Request not found", status=404)
                    return

                old_status = req_row['status']
                new_status = old_status

                # Who may do what: staff handle requests; the requester may only cancel their own.
                if action in ('APPROVE', 'REJECT', 'RETURN_FOR_CORRECTION', 'ASSIGN', 'IN_PROGRESS', 'COMPLETE', 'SET_PRIORITY'):
                    if not self._is_admin(current_user):
                        self._deny("Admin privileges required.")
                        return
                elif action == 'CANCEL':
                    if not self._owns_or_admin(current_user, req_row['created_by_id']):
                        self.send_error_json("Request not found", status=404)
                        return
                    if not self._is_admin(current_user) and old_status in ('CANCELLED', 'REJECTED', 'COMPLETED'):
                        self.send_error_json("This request can no longer be cancelled.", status=400)
                        return
                else:
                    self.send_error_json("Unknown action.", status=400)
                    return

                if action == 'APPROVE':
                    new_status = 'APPROVED'
                    cursor.execute("""
                    UPDATE requests SET status = ?, admin_remarks = ?, updated_at = datetime('now', 'localtime')
                    WHERE id = ?
                    """, (new_status, remarks or 'Approved by Admin', req_id))
                    create_notification(
                        conn, req_row['created_by_id'], req_id, 'REQUEST_APPROVED',
                        f"Request {req_row['request_number']} Approved",
                        f"Your {req_row['request_type'].replace('_', ' ').title()} booking has been approved. Admin remarks: {remarks or 'None'}",
                        mail={'approved_by': current_user['role_name'].replace('_', ' ').title(), 'remarks': remarks}
                    )

                elif action == 'REJECT':
                    if not reason:
                        self.send_error_json("Rejection reason is mandatory.")
                        return
                    new_status = 'REJECTED'
                    cursor.execute("""
                    UPDATE requests SET status = ?, rejection_reason = ?, admin_remarks = ?, updated_at = datetime('now', 'localtime')
                    WHERE id = ?
                    """, (new_status, reason, remarks, req_id))
                    create_notification(
                        conn, req_row['created_by_id'], req_id, 'REQUEST_REJECTED',
                        f"Request {req_row['request_number']} Rejected",
                        f"Your request was rejected. Reason: {reason}",
                        mail={'reason': reason}
                    )

                elif action == 'RETURN_FOR_CORRECTION':
                    if not reason and not remarks:
                        self.send_error_json("Correction remarks are mandatory.")
                        return
                    new_status = 'RETURNED_FOR_CORRECTION'
                    cursor.execute("""
                    UPDATE requests SET status = ?, correction_remarks = ?, updated_at = datetime('now', 'localtime')
                    WHERE id = ?
                    """, (new_status, reason or remarks, req_id))
                    create_notification(
                        conn, req_row['created_by_id'], req_id, 'RETURNED_FOR_CORRECTION',
                        f"Request {req_row['request_number']} Returned for Correction",
                        f"Please update your request based on feedback: {reason or remarks}"
                    )

                elif action == 'ASSIGN':
                    assigned_to_id = body.get('assigned_to_id')
                    if not assigned_to_id:
                        self.send_error_json("Please select an assignee.")
                        return
                    assignee = db.get_user_by_id(conn, int(assigned_to_id))
                    if not assignee or assignee['role_name'] not in ADMIN_ROLES:
                        self.send_error_json("Requests can only be assigned to admin staff.", status=400)
                        return
                    assigned_to_id = assignee['id']
                    new_status = 'ASSIGNED' if old_status in ('APPROVED', 'SUBMITTED', 'UNDER_REVIEW') else old_status
                    cursor.execute("""
                    UPDATE requests SET assigned_to_id = ?, status = ?, updated_at = datetime('now', 'localtime')
                    WHERE id = ?
                    """, (assigned_to_id, new_status, req_id))
                    create_notification(
                        conn, assigned_to_id, req_id, 'TASK_ASSIGNED',
                        f"Assigned to Request {req_row['request_number']}",
                        f"You have been assigned to fulfill request '{req_row['meeting_title']}'."
                    )
                    # the requester hears about it too (unless they assigned their own request to themselves)
                    if req_row['created_by_id'] != assigned_to_id:
                        create_notification(
                            conn, req_row['created_by_id'], req_id, 'REQUEST_ASSIGNED',
                            f"Request {req_row['request_number']} Assigned",
                            f"Your request has been assigned to {assignee['name']} for fulfilment.",
                            mail={'rows': [('Assigned to', assignee['name'])]}
                        )

                elif action == 'IN_PROGRESS':
                    new_status = 'IN_PROGRESS'
                    cursor.execute("""
                    UPDATE requests SET status = ?, updated_at = datetime('now', 'localtime')
                    WHERE id = ?
                    """, (new_status, req_id))
                    create_notification(
                        conn, req_row['created_by_id'], req_id, 'STATUS_UPDATE',
                        f"Request {req_row['request_number']} In Progress",
                        f"Admin team is currently fulfilling your service requirements."
                    )

                elif action == 'COMPLETE':
                    new_status = 'COMPLETED'
                    cursor.execute("""
                    UPDATE requests SET status = ?, completed_at = datetime('now', 'localtime'), 
                                        admin_remarks = COALESCE(?, admin_remarks), updated_at = datetime('now', 'localtime')
                    WHERE id = ?
                    """, (new_status, remarks, req_id))
                    
                    # Mark pending tasks as completed
                    cursor.execute("UPDATE tasks SET status = 'COMPLETED', completed_at = datetime('now', 'localtime') WHERE request_id = ? AND status != 'COMPLETED'", (req_id,))

                    create_notification(
                        conn, req_row['created_by_id'], req_id, 'REQUEST_COMPLETED',
                        f"Request {req_row['request_number']} Completed",
                        f"Your service request '{req_row['meeting_title']}' has been marked completed."
                    )

                elif action == 'CANCEL':
                    new_status = 'CANCELLED'
                    cursor.execute("""
                    UPDATE requests SET status = ?, rejection_reason = ?, updated_at = datetime('now', 'localtime')
                    WHERE id = ?
                    """, (new_status, reason or 'Cancelled by user', req_id))
                    create_notification(
                        conn, req_row['created_by_id'], req_id, 'REQUEST_CANCELLED',
                        f"Request {req_row['request_number']} Cancelled",
                        f"Your request '{req_row['meeting_title']}' has been cancelled."
                    )

                elif action == 'SET_PRIORITY':
                    priority = body.get('priority', 'NORMAL')
                    p_reason = str(body.get('priority_reason', ''))[:500]
                    if priority not in PRIORITIES:
                        self.send_error_json("Invalid priority.", status=400)
                        return
                    cursor.execute("""
                    UPDATE requests SET priority = ?, priority_reason = ?, updated_at = datetime('now', 'localtime')
                    WHERE id = ?
                    """, (priority, p_reason, req_id))

                conn.commit()
                log_audit(conn, current_user['id'], req_id, action, old_status, new_status, remarks or reason)

                # a cancelled or rejected request that needed IT sound system / PA audio: tell the IT team it is off
                if action in ('CANCEL', 'REJECT') and old_status not in IT_LIVE_STATUSES_EXCLUDED:
                    it_details = it_support_details(conn, req_id)
                    if it_details and it_details['needed']:
                        notify_it_support(conn, req_id, 'CANCELLED', it_details)

                self.send_json({'success': True, 'new_status': new_status, 'message': f"Action '{action}' executed successfully."})
                return

            # 5. Add Task to Request
            elif path.startswith('/api/requests/') and path.endswith('/tasks'):
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                req_id = path.split('/')[3]
                target_req = self._request_for(conn, current_user, req_id)
                if not target_req:
                    return
                req_id = target_req['id']
                task_name = str(body.get('task_name') or '').strip()[:200]
                if not task_name:
                    self.send_error_json("Task name is required.")
                    return
                assigned_to_id = body.get('assigned_to_id') or current_user['id']
                priority = body.get('priority', 'NORMAL')
                due_date = body.get('due_date', date.today().isoformat())
                if priority not in PRIORITIES:
                    self.send_error_json("Invalid priority.", status=400)
                    return
                if not DATE_RE.match(str(due_date)):
                    self.send_error_json("Invalid due date.", status=400)
                    return
                if not db.get_user_by_id(conn, int(assigned_to_id)):
                    self.send_error_json("Unknown assignee.", status=400)
                    return

                cursor = conn.cursor()
                cursor.execute("""
                INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status)
                VALUES (?, ?, ?, ?, ?, 'PENDING')
                """, (req_id, task_name, assigned_to_id, priority, due_date))
                task_id = cursor.lastrowid
                conn.commit()

                log_audit(conn, current_user['id'], req_id, 'ADD_TASK', None, task_name, f"Added task: {task_name}")
                self.send_json({'success': True, 'task_id': task_id})
                return

            # 6. Post Comment
            elif path.startswith('/api/requests/') and path.endswith('/comments'):
                req_id = path.split('/')[3]
                target_req = self._request_for(conn, current_user, req_id)
                if not target_req:
                    return
                req_id = target_req['id']
                message = str(body.get('message') or '').strip()[:2000]
                if not message:
                    self.send_error_json("Comment message cannot be empty.")
                    return

                cursor = conn.cursor()
                cursor.execute("""
                INSERT INTO comments (request_id, user_id, message)
                VALUES (?, ?, ?)
                """, (req_id, current_user['id'], message))
                comment_id = cursor.lastrowid
                conn.commit()

                self.send_json({'success': True, 'comment_id': comment_id})
                return

            # 7. Upload Attachment: handled before the JSON body is read (see _handle_attachment_upload)

            # 8. Mark Notification Read
            elif path.startswith('/api/notifications/') and path.endswith('/read'):
                notif_id = path.split('/')[3]
                cursor = conn.cursor()
                cursor.execute("UPDATE notifications SET is_read = 1, read_at = datetime('now', 'localtime') WHERE id = ? AND user_id = ?", (notif_id, current_user['id']))
                conn.commit()
                self.send_json({'success': True})
                return

            elif path == '/api/notifications/read_all':
                cursor = conn.cursor()
                cursor.execute("UPDATE notifications SET is_read = 1, read_at = datetime('now', 'localtime') WHERE user_id = ?", (current_user['id'],))
                conn.commit()
                self.send_json({'success': True})
                return

            # 9. Master Data Conference Rooms CRUD (Admin Manager & Super Admin)
            elif path == '/api/master-data/rooms':
                if current_user['role_name'] not in ADMIN_ROLES:
                    self.send_error_json("Admin privileges required.", status=403)
                    return
                room_name = body.get('room_name', '').strip()
                room_code = body.get('room_code', '').strip() or f"CR-{room_name.upper()[:4]}"
                location = body.get('location', '').strip()
                capacity = int(body.get('capacity', 10))
                cashew_bowls = max(0, min(200, int(body.get('cashew_bowls') or 0)))
                facilities = body.get('facilities', [])
                if isinstance(facilities, list):
                    facilities_json = json.dumps(facilities)
                else:
                    facilities_json = str(facilities)
                color_code = body.get('color_code', '#3B82F6')

                cursor = conn.cursor()
                cursor.execute("""
                INSERT INTO conference_rooms (room_name, room_code, location, capacity, facilities, color_code, cashew_bowls, is_active)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1)
                ON CONFLICT(room_name) DO UPDATE SET
                    room_code = excluded.room_code,
                    location = excluded.location,
                    capacity = excluded.capacity,
                    facilities = excluded.facilities,
                    color_code = excluded.color_code,
                    cashew_bowls = excluded.cashew_bowls,
                    is_active = 1,
                    updated_at = datetime('now', 'localtime')
                """, (room_name, room_code, location, capacity, facilities_json, color_code, cashew_bowls))
                room_id = cursor.lastrowid
                conn.commit()

                log_audit(conn, current_user['id'], None, 'CREATE_ROOM', None, room_name, f"Saved conference room {room_name} (Capacity: {capacity})")
                self.send_json({'success': True, 'room_id': room_id, 'message': f"Room '{room_name}' saved successfully."})
                return

            # 10. Master Data Pantry Items CRUD
            elif path == '/api/master-data/pantry-items':
                if current_user['role_name'] not in ADMIN_ROLES:
                    self.send_error_json("Admin privileges required.", status=403)
                    return
                display_name = body.get('display_name', '').strip()
                item_key = body.get('item_key', '').strip() or display_name.upper().replace(' ', '_').replace('/', '_')
                default_unit = body.get('default_unit', 'Units').strip()
                icon = body.get('icon', '☕')
                is_beverage = body.get('is_beverage', True)
                extra_data = json.dumps({'icon': icon, 'is_beverage': bool(is_beverage)})

                cursor = conn.cursor()
                cursor.execute("""
                INSERT INTO master_data (category, item_key, display_name, default_unit, extra_data, is_active)
                VALUES ('pantry_item', ?, ?, ?, ?, 1)
                ON CONFLICT(category, item_key) DO UPDATE SET
                    display_name = excluded.display_name,
                    default_unit = excluded.default_unit,
                    extra_data = excluded.extra_data,
                    is_active = 1
                """, (item_key, display_name, default_unit, extra_data))
                conn.commit()

                log_audit(conn, current_user['id'], None, 'CREATE_PANTRY_ITEM', None, display_name, f"Added/updated pantry item '{display_name}'")
                self.send_json({'success': True, 'message': f"Pantry item '{display_name}' saved."})
                return

            # 11. Master Data Delivery Locations CRUD
            elif path == '/api/master-data/locations':
                if current_user['role_name'] not in ADMIN_ROLES:
                    self.send_error_json("Admin privileges required.", status=403)
                    return
                name = body.get('name', '').strip()
                code = body.get('code', '').strip() or f"LOC-{name.upper()[:4]}"

                cursor = conn.cursor()
                cursor.execute("""
                INSERT INTO locations (name, code, is_active)
                VALUES (?, ?, 1)
                ON CONFLICT(name) DO UPDATE SET
                    code = excluded.code,
                    is_active = 1
                """, (name, code))
                conn.commit()

                log_audit(conn, current_user['id'], None, 'CREATE_LOCATION', None, name, f"Added/updated delivery location '{name}'")
                self.send_json({'success': True, 'message': f"Delivery location '{name}' saved."})
                return

            elif path == '/api/master-data/items':
                if current_user['role_name'] not in MANAGER_ROLES:
                    self.send_error_json("Admin privileges required.", status=403)
                    return
                category = body.get('category')
                item_key = body.get('item_key')
                display_name = body.get('display_name')
                default_unit = body.get('default_unit')

                cursor = conn.cursor()
                cursor.execute("""
                INSERT INTO master_data (category, item_key, display_name, default_unit)
                VALUES (?, ?, ?, ?)
                """, (category, item_key, display_name, default_unit))
                conn.commit()
                self.send_json({'success': True})
                return

            else:
                self.send_error_json(f"Endpoint POST {path} not found", status=404)

        except Exception as e:
            self._internal_error(e)
        finally:
            conn.close()

    def do_PUT(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        self._begin_request()
        body = self.parse_body()
        if body is None:
            return
        conn = db.get_db()
        if not self._guard_write(conn, path):
            return
        if not self._require_login(conn, path, self.command):
            return
        current_user = get_current_user(conn)

        try:
            # Update IT Notification Settings
            if path == '/api/settings/it-notification':
                if not current_user or current_user.get('role_name') not in ADMIN_ROLES:
                    self.send_error_json("Admin privileges required.", status=403)
                    return
                email_service.update_it_notification_config(conn, body)
                log_audit(conn, current_user['id'], None, 'UPDATE_IT_NOTIF_SETTINGS', None,
                          json.dumps(email_service.public_config(body)), "Updated IT Notification Mailer Configuration")
                self.send_json({
                    'success': True,
                    'message': "IT Notification settings updated successfully.",
                    'config': email_service.public_config(email_service.get_it_notification_config(conn)),
                    'recipient_emails': email_service.get_recipient_emails(conn)
                })
                return

            # Stationery Item Master Update
            elif path.startswith('/api/stationery/items/') and len(path.split('/')) == 5:
                item_id = path.split('/')[4]
                if current_user['role_name'] not in ADMIN_ROLES:
                    self.send_error_json("Admin privileges required.", status=403)
                    return
                item_name = body.get('item_name', '').strip()
                category = body.get('category', '').strip()
                uom = body.get('uom', '').strip()
                rate_per_uom = float(body.get('rate_per_uom', 0.0))
                is_active = 1 if body.get('is_active', True) else 0

                cursor = conn.cursor()
                cursor.execute("""
                UPDATE stationery_item_master
                SET item_name = COALESCE(NULLIF(?, ''), item_name),
                    category = COALESCE(NULLIF(?, ''), category),
                    uom = COALESCE(NULLIF(?, ''), uom),
                    rate_per_uom = ?,
                    is_active = ?,
                    updated_at = datetime('now', 'localtime')
                WHERE id = ?
                """, (item_name, category, uom, rate_per_uom, is_active, item_id))
                conn.commit()

                log_audit(conn, current_user['id'], None, 'UPDATE_STATIONERY_ITEM', None, item_name, f"Updated stationery item #{item_id} (Rate: Rs.{rate_per_uom}/{uom}, Active: {is_active})")
                self.send_json({'success': True, 'message': "Stationery item updated successfully."})
                return

            # Update User & Role Access
            elif path.startswith('/api/users/') and path.endswith('/role'):
                user_id = int(path.split('/')[3])
                if not current_user or current_user['role_name'] not in MANAGER_ROLES:
                    self.send_error_json("Admin privileges required to modify user role access.", status=403)
                    return
                role_id = int(body.get('role_id', 1))
                old_user = db.get_user_by_id(conn, user_id)
                if not old_user:
                    self.send_error_json("User not found.", status=404)
                    return
                new_role = self._role_by_id(conn, role_id)
                if not new_role:
                    self.send_error_json("Unknown role.", status=400)
                    return
                if user_id == current_user['id']:
                    self._deny("You cannot change your own role.")
                    return
                if not (can_manage_role(current_user['role_name'], old_user['role_name'])
                        and can_manage_role(current_user['role_name'], new_role['name'])):
                    self._deny("You can only manage users, and grant roles, below your own role.")
                    return
                updated_user = db.update_user_role(conn, user_id, role_id)
                log_audit(conn, current_user['id'], None, 'UPDATE_USER_ROLE', old_user['role_name'], updated_user['role_name'],
                          f"Changed role for {old_user['name']} ({old_user['employee_id']}) from {old_user['role_display_name']} to {updated_user['role_display_name']}")
                self.send_json({'success': True, 'user': updated_user, 'message': f"Role for {updated_user['name']} updated to {updated_user['role_display_name']}."})
                return

            elif path.startswith('/api/users/') and path.endswith('/toggle-active'):
                user_id = int(path.split('/')[3])
                if not current_user or current_user['role_name'] not in MANAGER_ROLES:
                    self.send_error_json("Admin privileges required to change user status.", status=403)
                    return
                is_active = bool(body.get('is_active', True))
                if user_id == current_user['id'] and not is_active:
                    self.send_error_json("You cannot deactivate your own account.", status=400)
                    return
                target = db.get_user_by_id(conn, user_id)
                if not target:
                    self.send_error_json("User not found.", status=404)
                    return
                if user_id != current_user['id'] and not can_manage_role(current_user['role_name'], target['role_name']):
                    self._deny("You can only manage users below your own role.")
                    return
                updated_user = db.toggle_user_active_status(conn, user_id, is_active)
                log_audit(conn, current_user['id'], None, 'TOGGLE_USER_STATUS', None, str(is_active),
                          f"Set user {updated_user['name']} active status to {is_active}")
                self.send_json({'success': True, 'user': updated_user, 'message': f"User status updated."})
                return

            elif path.startswith('/api/users/') and len(path.split('/')) == 4:
                user_id = int(path.split('/')[3])
                if not current_user or current_user['role_name'] not in MANAGER_ROLES:
                    self.send_error_json("Admin privileges required to update user profile.", status=403)
                    return
                old_user = db.get_user_by_id(conn, user_id)
                if not old_user:
                    self.send_error_json("User not found.", status=404)
                    return
                name = str(body.get('name', old_user['name'])).strip()[:100] or old_user['name']
                dept_id = int(body.get('department_id', old_user['department_id']) or 1)
                designation = str(body.get('designation', old_user['designation']) or '').strip()[:100]
                role_id = int(body.get('role_id', old_user['role_id']))
                is_active = 1 if int(body.get('is_active', old_user['is_active'])) else 0

                is_self = user_id == current_user['id']
                if is_self:
                    # your own account: profile only, never role or status
                    if role_id != old_user['role_id'] or is_active != old_user['is_active']:
                        self._deny("You cannot change your own role or status.")
                        return
                else:
                    new_role = self._role_by_id(conn, role_id)
                    if not new_role:
                        self.send_error_json("Unknown role.", status=400)
                        return
                    if not (can_manage_role(current_user['role_name'], old_user['role_name'])
                            and can_manage_role(current_user['role_name'], new_role['name'])):
                        self._deny("You can only manage users, and grant roles, below your own role.")
                        return
                if not conn.execute("SELECT 1 FROM departments WHERE id = ?", (dept_id,)).fetchone():
                    self.send_error_json("Unknown department.", status=400)
                    return

                local_password = body.get('local_password') or ''
                if local_password:
                    pw_error = passwords.validate(local_password)
                    if pw_error:
                        self.send_error_json(pw_error, status=400)
                        return

                updated_user = db.update_user_details(conn, user_id, name, dept_id, designation, role_id, is_active)
                if local_password:
                    db.set_user_password(conn, user_id, local_password)
                    log_audit(conn, current_user['id'], None, 'SET_LOCAL_PASSWORD', None, None,
                              f"Set local password for {updated_user['name']} ({updated_user['employee_id']})")
                log_audit(conn, current_user['id'], None, 'UPDATE_USER', old_user['role_name'], updated_user['role_name'],
                          f"Updated profile for {updated_user['name']} ({updated_user['employee_id']})")
                self.send_json({'success': True, 'user': updated_user, 'message': f"User details updated."})
                return

            # Update ODC External Catering Package Master
            elif (path.startswith('/api/master/odc_packages/') or path.startswith('/api/master-data/odc_packages/')) and len(path.split('/')) == 5:
                pkg_id = path.split('/')[4]
                if not current_user or current_user['role_name'] not in ADMIN_ROLES:
                    self.send_error_json("Admin privileges required to modify ODC master data.", status=403)
                    return

                rate = float(body.get('rate_per_plate', 1050.0))
                short_name = body.get('short_name', '')
                tag_badge = body.get('tag_badge', '')
                food_type = body.get('food_type', 'MIXED')
                soup = body.get('soup', '')
                salad = body.get('salad', '')
                curd_acc = body.get('curd_accompaniments', '')
                non_veg_starter = body.get('non_veg_starter', '')
                veg_starter = body.get('veg_starter', '')
                non_veg_main = body.get('non_veg_main', '')
                veg_main = body.get('veg_main', '')
                rice_dal = body.get('rice_dal', '')
                bread = body.get('bread', '')
                dessert = body.get('dessert', '')

                cursor = conn.cursor()
                cursor.execute("""
                UPDATE odc_packages
                SET rate_per_plate = ?, short_name = ?, tag_badge = ?, food_type = ?,
                    soup = ?, salad = ?, curd_accompaniments = ?, non_veg_starter = ?,
                    veg_starter = ?, non_veg_main = ?, veg_main = ?, rice_dal = ?,
                    bread = ?, dessert = ?, updated_at = datetime('now', 'localtime')
                WHERE id = ? OR package_key = ?
                """, (
                    rate, short_name, tag_badge, food_type,
                    soup, salad, curd_acc, non_veg_starter,
                    veg_starter, non_veg_main, veg_main, rice_dal,
                    bread, dessert, pkg_id, pkg_id
                ))
                conn.commit()

                cursor.execute("SELECT * FROM odc_packages WHERE id = ? OR package_key = ?", (pkg_id, pkg_id))
                updated_row = cursor.fetchone()
                if updated_row:
                    log_audit(conn, current_user['id'], None, 'UPDATE_ODC_PACKAGE', None, str(dict(updated_row)),
                              f"Updated ODC Package {updated_row['package_key']} rate to Rs.{rate}")
                    self.send_json({'success': True, 'package': dict(updated_row)})
                else:
                    self.send_error_json("Package not found", status=404)
                return

            # Update Request Details (Conference Room, Pantry, Flag Off)
            elif path.startswith('/api/requests/') and len(path.split('/')) == 4:
                req_id = path.split('/')[3]
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM requests WHERE id = ?", (req_id,))
                req_row = cursor.fetchone()
                if not req_row or not self._owns_or_admin(current_user, req_row['created_by_id']):
                    self.send_error_json("Request not found.", status=404)
                    return

                req_dict = dict(req_row)
                req_type = req_dict['request_type']
                old_status = req_dict['status']
                if not self._is_admin(current_user) and old_status in ('CANCELLED', 'REJECTED', 'COMPLETED'):
                    self.send_error_json("A closed request can no longer be modified.", status=403)
                    return
                it_before = it_support_details(conn, req_id)     # what IT was told before this edit

                meeting_title = body.get('meeting_title', req_dict['meeting_title'])
                project_code = body.get('project_code', req_dict['project_code'])
                req_date = body.get('request_date', req_dict['request_date'])
                start_time = body.get('start_time', req_dict['start_time'])
                end_time = body.get('end_time', req_dict['end_time'])
                location = body.get('location', req_dict['location'])
                priority = body.get('priority', req_dict['priority'])
                dept_id = body.get('department_id', req_dict['department_id'])
                if priority not in PRIORITIES:
                    self.send_error_json("Invalid priority.", status=400)
                    return
                if not conn.execute("SELECT 1 FROM departments WHERE id = ?", (int(dept_id or 1),)).fetchone():
                    self.send_error_json("Unknown department.", status=400)
                    return

                if not body.get('is_draft', False) and not str(project_code).strip():
                    self.send_error_json("Project / Debit Code is required.", status=400)
                    return

                # Track Field Diffs
                diffs = []
                if meeting_title != req_dict.get('meeting_title'):
                    diffs.append({'field': 'Meeting / Event Title', 'old': req_dict.get('meeting_title') or 'None', 'new': meeting_title})
                if project_code != req_dict.get('project_code'):
                    diffs.append({'field': 'Project / Debit Code', 'old': req_dict.get('project_code') or 'None', 'new': project_code})
                if req_date != req_dict.get('request_date'):
                    diffs.append({'field': 'Event Date', 'old': req_dict.get('request_date'), 'new': req_date})
                if start_time != req_dict.get('start_time') or end_time != req_dict.get('end_time'):
                    diffs.append({'field': 'Schedule Timing', 'old': f"{req_dict.get('start_time')} - {req_dict.get('end_time')}", 'new': f"{start_time} - {end_time}"})
                if location != req_dict.get('location'):
                    diffs.append({'field': 'Location / Gate', 'old': req_dict.get('location') or 'None', 'new': location})

                # Determine updated status (transition to RE_SUBMITTED for active/approved bookings)
                if old_status in ('APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'SUBMITTED', 'RETURNED_FOR_CORRECTION', 'RE_SUBMITTED'):
                    new_status = 'RE_SUBMITTED'
                else:
                    new_status = old_status

                # A pantry request stays inside service hours (08:30-17:30)
                if req_type == 'PANTRY':
                    hours_error = pantry_hours_error(start_time, end_time, body.get('tea_serving_time') or start_time)
                    if not hours_error and not (str(start_time) < str(end_time)):
                        hours_error = "End time must be after Start time."
                    if hours_error:
                        self.send_error_json(hours_error, status=400)
                        return

                # A modified conference booking may not overlap another booking (it never conflicts with itself)
                if req_type == 'CONFERENCE_ROOM' and not body.get('is_draft', False):
                    cursor.execute("SELECT conference_room_id FROM conference_bookings WHERE request_id = ?", (req_id,))
                    own_cb = cursor.fetchone()
                    room_for_check = body.get('conference_room_id') or (own_cb['conference_room_id'] if own_cb else None)
                    if room_for_check and start_time and end_time and not (start_time < end_time):
                        self.send_error_json("End time must be after start time.", status=400)
                        return
                    if room_for_check:
                        cursor.execute("""
                        SELECT r.request_number, r.start_time, r.end_time
                        FROM requests r
                        JOIN conference_bookings cb ON r.id = cb.request_id
                        WHERE cb.conference_room_id = ? AND r.request_date = ? AND r.id != ?
                          AND r.status NOT IN ('CANCELLED', 'REJECTED')
                          AND NOT (r.end_time <= ? OR r.start_time >= ?)
                        """, (room_for_check, req_date, req_id, start_time, end_time))
                        clash = cursor.fetchone()
                        if clash and not (body.get('admin_override') and self._is_admin(current_user)):
                            self.send_error_json(
                                f"Conference room is already booked from {clash['start_time']} to {clash['end_time']} ({clash['request_number']}).",
                                status=409, details={'conflict': dict(clash)})
                            return

                # Update core request row
                cursor.execute("""
                UPDATE requests
                SET meeting_title = ?, project_code = ?, request_date = ?,
                    start_time = ?, end_time = ?, location = ?, priority = ?,
                    department_id = ?, status = ?, updated_at = datetime('now', 'localtime')
                WHERE id = ?
                """, (meeting_title, project_code, req_date, start_time, end_time, location, priority, dept_id, new_status, req_id))

                # Update module-specific tables
                if req_type == 'CONFERENCE_ROOM':
                    cursor.execute("SELECT * FROM conference_bookings WHERE request_id = ?", (req_id,))
                    cb_row = cursor.fetchone()
                    if cb_row:
                        cb_id = cb_row['id']
                        cr_id = body.get('conference_room_id')
                        int_att = int(body.get('internal_attendees', 0))
                        cust_att = int(body.get('customer_attendees', 0))
                        vis_att = int(body.get('visitor_attendees', 0))
                        oth_att = int(body.get('other_attendees', 0))
                        fn_att = int(body.get('foreign_national_attendees', 0))
                        tot_att = int_att + cust_att + vis_att + oth_att + fn_att
                        if tot_att == 0:
                            tot_att = int(body.get('total_attendees', 0))
                        enforce_beverage_quota(cursor, body.get('services', []), tot_att)
                        service_rows = prepare_conference_services(cursor, body.get('services', []), cr_id or cb_row['conference_room_id'],
                                                                   cust_att, start_time)
                        name_tallies = body.get('name_tallies', '')

                        if tot_att != (cb_row['total_attendees'] or 0):
                            diffs.append({'field': 'Total Attendees', 'old': str(cb_row['total_attendees'] or 0), 'new': str(tot_att)})
                        if name_tallies != (cb_row['name_tallies'] or ''):
                            diffs.append({'field': 'Attendee Names / Tallies', 'old': 'Updated name roster', 'new': name_tallies[:80] + ('...' if len(name_tallies) > 80 else '')})

                        cursor.execute("""
                        UPDATE conference_bookings
                        SET conference_room_id = COALESCE(?, conference_room_id),
                            internal_attendees = ?, customer_attendees = ?, visitor_attendees = ?, other_attendees = ?,
                            foreign_national_attendees = ?, total_attendees = ?,
                            name_tallies = ?
                        WHERE id = ?
                        """, (cr_id, int_att, cust_att, vis_att, oth_att, fn_att, tot_att, name_tallies, cb_id))

                        # Update services
                        cursor.execute("DELETE FROM conference_services WHERE conference_booking_id = ?", (cb_id,))
                        for stype, qty, desc, serving_no, serve_time in service_rows:
                            cursor.execute("""
                            INSERT INTO conference_services (conference_booking_id, service_type, quantity, other_description, serving_no, serve_time)
                            VALUES (?, ?, ?, ?, ?, ?)
                            """, (cb_id, stype, qty, desc, serving_no, serve_time))

                        # Update food
                        cursor.execute("DELETE FROM food_arrangements WHERE conference_booking_id = ?", (cb_id,))
                        for food in body.get('food_arrangements', []):
                            mtype = food.get('meal_type', 'LUNCH').upper()
                            if mtype == 'BREAKFAST':
                                bk_loc = food.get('breakfast_location', 'Working Breakfast')
                                t_serve = food.get('time_to_serve', '08:30')
                                if t_serve < '08:00' or t_serve > '10:00':
                                    t_serve = '08:30'
                                cursor.execute("""
                                INSERT INTO food_arrangements (
                                    conference_booking_id, meal_type, breakfast_location, source, count, food_type, cuisine, time_to_serve
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                                """, (
                                    cb_id, 'BREAKFAST', bk_loc, 'INHOUSE',
                                    int(food.get('count', tot_att)), 'VEG',
                                    bk_loc, t_serve
                                ))
                            else:
                                cursor.execute("""
                                INSERT INTO food_arrangements (
                                    conference_booking_id, meal_type, breakfast_location, source, count, food_type, cuisine, time_to_serve
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                                """, (
                                    cb_id, mtype, None, food.get('source', 'INHOUSE'),
                                    int(food.get('count', tot_att)), food.get('food_type', 'VEG'),
                                    food.get('cuisine', 'North Indian Executive Thali'),
                                    food.get('time_to_serve', '13:00')
                                ))

                        # Update additional requirements
                        add_req = body.get('additional_requirements', {})
                        shop_round_val = add_req.get('shop_round', 'None')
                        if isinstance(shop_round_val, list):
                            shop_round_val = ', '.join([str(s).strip() for s in shop_round_val if str(s).strip() and str(s).strip() != 'None']) or 'None'
                        elif not shop_round_val:
                            shop_round_val = 'None'

                        # Security restriction: Foreign nationals cannot visit restricted AIT-2
                        if fn_att > 0 and 'AIT-2' in shop_round_val:
                            shop_round_val = ', '.join([s.strip() for s in shop_round_val.split(',') if s.strip() and s.strip() != 'AIT-2']) or 'None'

                        # Safety helmet count cap (visitors, guests other than customers, and foreign nationals)
                        max_helmets = vis_att + oth_att + fn_att
                        helmet_count = min(max(0, int(add_req.get('helmet_count', 0))), max_helmets)

                        it_sound_val = 1 if (add_req.get('it_sound_system_required') in (1, '1', True, 'true', 'Yes', 'YES')) else 0
                        bouquet_val = 1 if (add_req.get('bouquet_required') in (1, '1', True, 'true', 'Yes', 'YES') or int(add_req.get('bouquet_count') or 0) > 0) else 0
                        bouquet_count = int(add_req.get('bouquet_count') or 0) if bouquet_val else 0
                        if bouquet_val and bouquet_count <= 0:
                            bouquet_count = 1
                        bouquet_type = add_req.get('bouquet_type', 'Standard Welcome Bouquet') if bouquet_val else 'NONE'

                        old_add = cursor.execute("SELECT shop_round FROM conference_additional_requirements WHERE conference_booking_id = ?",
                                                 (cb_id,)).fetchone()
                        old_shops = (old_add['shop_round'] if old_add else None) or 'None'

                        cursor.execute("""
                        UPDATE conference_additional_requirements
                        SET photographer_type = ?,
                            helmet_count = ?,
                            buggy_required = ?,
                            buggy_count = ?,
                            shop_round = ?,
                            memento_option = ?,
                            tree_certificate_required = ?,
                            tree_certificate_name = ?,
                            visitor_book_required = ?,
                            visitor_book_name = ?,
                            it_sound_system_required = ?,
                            bouquet_required = ?,
                            bouquet_count = ?,
                            bouquet_type = ?
                        WHERE conference_booking_id = ?
                        """, (
                            add_req.get('photographer_type', 'NOT_REQUIRED'),
                            helmet_count,
                            1 if add_req.get('buggy_required') else 0,
                            int(add_req.get('buggy_count', 0)),
                            shop_round_val,
                            add_req.get('memento_option', 'NONE'),
                            1 if add_req.get('tree_certificate_required') else 0,
                            add_req.get('tree_certificate_name', ''),
                            1 if add_req.get('visitor_book_required') else 0,
                            add_req.get('visitor_book_name', ''),
                            it_sound_val,
                            bouquet_val,
                            bouquet_count,
                            bouquet_type,
                            cb_id
                        ))

                        if shop_round_requested(shop_round_val) and shop_round_val != old_shops and not body.get('is_draft', False):
                            owner = cursor.execute("""SELECT u.name, u.employee_id, u.email, d.department_name
                                                       FROM users u LEFT JOIN departments d ON d.id = u.department_id
                                                       WHERE u.id = ?""", (req_dict['created_by_id'],)).fetchone()
                            notify_shop_round(conn, req_id, dict(owner) if owner else dict(current_user), {
                                'request_number': req_dict.get('request_number'), 'meeting_title': meeting_title,
                                'request_date': req_date, 'start_time': start_time, 'end_time': end_time,
                                'project_code': project_code, 'room_id': cr_id or cb_row['conference_room_id'],
                                'location': location, 'shops': shop_round_val,
                            }, {'internal': int_att, 'customer': cust_att, 'visitor': vis_att, 'other': oth_att,
                                'foreign': fn_att, 'total': tot_att},
                                {'helmet_count': helmet_count, 'buggy_required': add_req.get('buggy_required'),
                                 'buggy_count': add_req.get('buggy_count'), 'photographer_type': add_req.get('photographer_type')})

                elif req_type == 'PANTRY':
                    cursor.execute("SELECT * FROM pantry_requests WHERE request_id = ?", (req_id,))
                    pr_row = cursor.fetchone()
                    if pr_row:
                        pr_id = pr_row['id']
                        int_att = int(body.get('internal_attendees', 0))
                        cust_att = int(body.get('customer_attendees', 0))
                        vis_att = int(body.get('visitor_attendees', 0))
                        oth_att = int(body.get('other_attendees', 0))
                        tot_att = int_att + cust_att + vis_att + oth_att
                        if tot_att == 0:
                            tot_att = int(body.get('total_attendees', 0))
                        enforce_beverage_quota(cursor, body.get('pantry_services', []), tot_att)
                        spec_ins = body.get('special_instructions', '')

                        if tot_att != (pr_row['total_attendees'] or 0):
                            diffs.append({'field': 'Total Attendees', 'old': str(pr_row['total_attendees'] or 0), 'new': str(tot_att)})
                        if spec_ins != (pr_row['special_instructions'] or ''):
                            diffs.append({'field': 'Special Instructions', 'old': pr_row['special_instructions'] or 'None', 'new': spec_ins or 'None'})

                        tea_serve_time = body.get('tea_serving_time', start_time)
                        tea_freq = min(4, max(1, int(body.get('tea_frequency') or 1)))
                        tea_sched = body.get('tea_serving_schedule', '')

                        cursor.execute("""
                        UPDATE pantry_requests
                        SET location = ?, internal_attendees = ?, customer_attendees = ?, visitor_attendees = ?, other_attendees = ?,
                            total_attendees = ?, special_instructions = ?, tea_serving_time = ?, tea_frequency = ?, tea_serving_schedule = ?
                        WHERE id = ?
                        """, (location, int_att, cust_att, vis_att, oth_att, tot_att, spec_ins, tea_serve_time, tea_freq, tea_sched, pr_id))

                        cursor.execute("DELETE FROM pantry_services WHERE pantry_request_id = ?", (pr_id,))
                        for itm in body.get('pantry_services', []):
                            stype = itm.get('service_type')
                            # Almond / Cashew only if cust_att > 0
                            if cust_att <= 0 and any(k in str(stype).upper() for k in ['ALMOND', 'CASHEW', 'DRY_FRUIT']):
                                continue
                            cursor.execute("""
                            INSERT INTO pantry_services (pantry_request_id, service_type, quantity)
                            VALUES (?, ?, ?)
                            """, (pr_id, stype, int(itm.get('quantity', 1))))

                elif req_type == 'FLAG_OFF':
                    cursor.execute("SELECT * FROM flag_off_requests WHERE request_id = ?", (req_id,))
                    fo_row = cursor.fetchone()
                    if fo_row:
                        fo_id = fo_row['id']
                        tot_att = int(body.get('attendee_count', 20))
                        if tot_att != (fo_row['attendee_count'] or 0):
                            diffs.append({'field': 'Attendee Count', 'old': str(fo_row['attendee_count'] or 0), 'new': str(tot_att)})

                        cursor.execute("UPDATE flag_off_requests SET attendee_count = ? WHERE id = ?", (tot_att, fo_id))

                        cursor.execute("SELECT * FROM flag_off_services WHERE flag_off_request_id = ?", (fo_id,))
                        old_srv = cursor.fetchone()
                        old_garlands = (old_srv['garland_count'] if old_srv and 'garland_count' in old_srv.keys() and old_srv['garland_count'] is not None else 0) if old_srv else 0
                        old_sweets = (old_srv['sweets_count'] if old_srv and 'sweets_count' in old_srv.keys() else 0) if old_srv else 0
                        old_coconuts = (old_srv['coconut_count'] if old_srv and 'coconut_count' in old_srv.keys() else 0) if old_srv else 0

                        srv = body.get('flag_off_services', {})
                        garland_big = int(srv.get('garland_big_count', srv.get('garland_vehicle_count', 0)))
                        garland_small = int(srv.get('garland_small_count', 0))
                        garland_count = int(srv.get('garland_count', garland_big + garland_small))
                        if garland_count == 0 and (garland_big > 0 or garland_small > 0):
                            garland_count = garland_big + garland_small
                        garland_type = srv.get('garland_type', 'BOTH' if (garland_big > 0 and garland_small > 0) else ('BIG' if garland_big > 0 else ('SMALL' if garland_small > 0 else 'NONE')))
                        sweets_count = int(srv.get('sweets_count', 0))
                        coconut_count = int(srv.get('coconut_count', 0))

                        if garland_count != old_garlands:
                            diffs.append({'field': 'Garland Qty', 'old': str(old_garlands), 'new': str(garland_count)})
                        if sweets_count != old_sweets:
                            diffs.append({'field': 'Sweets Count', 'old': str(old_sweets), 'new': str(sweets_count)})
                        if coconut_count != old_coconuts:
                            diffs.append({'field': 'Coconut Count', 'old': str(old_coconuts), 'new': str(coconut_count)})

                        cursor.execute("""
                        UPDATE flag_off_services
                        SET garland_count = ?, garland_vehicle_count = ?, garland_small_count = ?,
                            sweets_count = ?, coconut_count = ?, garland_type = ?, garland_big_count = ?
                        WHERE flag_off_request_id = ?
                        """, (garland_count, garland_big, garland_small, sweets_count, coconut_count, garland_type, garland_big, fo_id))

                        cursor.execute("SELECT * FROM flag_off_it_support WHERE flag_off_request_id = ?", (fo_id,))
                        old_it = cursor.fetchone()
                        old_pa = (old_it['pa_system_required'] in (1, True, '1')) if old_it else False

                        it_sup = body.get('flag_off_it_support', {})
                        pa_req = 1 if it_sup.get('pa_system_required', True) in (True, '1', 1, 'YES', 'true') else 0

                        if (pa_req == 1) != old_pa:
                            diffs.append({'field': 'PA System Required', 'old': 'Yes' if old_pa else 'No', 'new': 'Yes' if pa_req else 'No'})

                        cursor.execute("""
                        UPDATE flag_off_it_support
                        SET pa_system_required = ?, other_equipment = ?
                        WHERE flag_off_request_id = ?
                        """, (pa_req, it_sup.get('other_equipment', 'PA Sound System'), fo_id))

                        cursor.execute("SELECT * FROM flag_off_additional WHERE flag_off_request_id = ?", (fo_id,))
                        old_add = cursor.fetchone()
                        old_photo = old_add['photographer_type'] if old_add else 'ADMIN_PHOTOGRAPHER'

                        add_fo = body.get('flag_off_additional', {})
                        photo_req = add_fo.get('photographer_type', 'ADMIN_PHOTOGRAPHER')

                        if photo_req != old_photo:
                            diffs.append({'field': 'Photographer Requirement', 'old': old_photo.replace('_', ' ').title(), 'new': photo_req.replace('_', ' ').title()})

                        cursor.execute("""
                        UPDATE flag_off_additional
                        SET photographer_type = ?
                        WHERE flag_off_request_id = ?
                        """, (photo_req, fo_id))
                elif req_type in ('FAT', 'FAT_ARRANGEMENT', 'FATS_ARRANGEMENT'):
                    cursor.execute("SELECT * FROM fat_requests WHERE request_id = ?", (req_id,))
                    fat_row = cursor.fetchone()
                    if fat_row:
                        fat_id = fat_row['id']
                        fat_req = body.get('fat_details') or body.get('fat_request') or body
                        
                        fat_date_to = fat_req.get('fat_date_to') or req_date
                        tc_loc = fat_req.get('table_chairs_location') or location
                        t_count = int(fat_req.get('table_count') or 0)
                        c_count = int(fat_req.get('chair_count') or 0)
                        
                        puja_req = 1 if (fat_req.get('puja_required') or fat_req.get('garland_count') or fat_req.get('coconut_count') or fat_req.get('sweets_count') or fat_req.get('pooja_thali_required')) else 0
                        p_date = fat_req.get('puja_date') or req_date
                        p_time = fat_req.get('puja_time') or start_time
                        garland_count = int(fat_req.get('garland_count') or 0)
                        coconut_count = int(fat_req.get('coconut_count') or 0)
                        sweets_count = int(fat_req.get('sweets_count') or 0)
                        pooja_thali_req = 1 if fat_req.get('pooja_thali_required') in (True, 1, '1', 'YES', 'true', 'Yes') else 0
                        photo_inhouse = 1 if fat_req.get('photographer_inhouse') in (True, 1, '1', 'YES', 'true', 'Yes') else 0
                        
                        ref_loc = fat_req.get('refreshments_location') or location
                        ref_time = fat_req.get('refreshments_time') or start_time
                        ref_freq = min(4, max(1, int(fat_req.get('refreshments_frequency') or 1)))
                        ref_sched = fat_req.get('refreshments_schedule') or ''
                        tea_count = int(fat_req.get('tea_count') or 0)
                        coffee_count = int(fat_req.get('coffee_count') or 0)
                        buttermilk_count = int(fat_req.get('buttermilk_count') or 0)
                        biscuits_count = int(fat_req.get('biscuits_count') or fat_req.get('biscuit_count') or 0)
                        water_bottle_count = int(fat_req.get('water_bottle_count') or 0)
                        
                        snack_req = 1 if (fat_req.get('snacks_required') or fat_req.get('snacks_count')) else 0
                        snack_loc = fat_req.get('snacks_location') or location
                        snack_time = fat_req.get('snacks_time') or '17:30'
                        snack_count = int(fat_req.get('snacks_count') or 0)

                        if (snack_req or snack_count > 0 or fat_req.get('snacks_time')) and not body.get('is_draft', False):
                            snack_time_val = str(snack_time).strip()[:5]
                            if snack_time_val < '17:30' or snack_time_val > '19:30':
                                self.send_error_json("Evening snacks serving time must be between 5:30 PM and 7:30 PM (17:30 - 19:30).", status=400)
                                return
                        
                        special_inst = fat_req.get('special_instructions') or body.get('special_instructions') or ''

                        cursor.execute("""
                        UPDATE fat_requests
                        SET fat_date_to = ?, table_chairs_location = ?, table_count = ?, chair_count = ?,
                            puja_required = ?, puja_date = ?, puja_time = ?, garland_count = ?, coconut_count = ?, sweets_count = ?,
                            pooja_thali_required = ?, photographer_inhouse = ?,
                            refreshments_location = ?, refreshments_time = ?, refreshments_frequency = ?, refreshments_schedule = ?,
                            tea_count = ?, coffee_count = ?, buttermilk_count = ?, biscuits_count = ?, water_bottle_count = ?,
                            snacks_required = ?, snacks_location = ?, snacks_time = ?, snacks_count = ?, special_instructions = ?,
                            updated_at = datetime('now', 'localtime')
                        WHERE id = ?
                        """, (
                            fat_date_to, tc_loc, t_count, c_count,
                            puja_req, p_date, p_time, garland_count, coconut_count, sweets_count,
                            pooja_thali_req, photo_inhouse,
                            ref_loc, ref_time, ref_freq, ref_sched,
                            tea_count, coffee_count, buttermilk_count, biscuits_count, water_bottle_count,
                            snack_req, snack_loc, snack_time, snack_count, special_inst,
                            fat_id
                        ))

                elif req_type in ('INDUSTRIAL_VISIT', 'IV'):
                    cursor.execute("SELECT * FROM industrial_visit_requests WHERE request_id = ?", (req_id,))
                    iv_row = cursor.fetchone()
                    if iv_row:
                        iv_id = iv_row['id']
                        iv_req = body.get('industrial_visit_details') or body.get('industrial_visit_request') or body
                        
                        v_date_to = iv_req.get('visit_date_to') or req_date
                        p_count = int(iv_req.get('people_count') or body.get('people_count') or body.get('attendee_count') or 1)
                        
                        memento_given = 1 if (iv_req.get('memento_given') in (1, True, '1', 'YES', 'true', 'Yes') or iv_req.get('memento_count')) else 0
                        memento_type = iv_req.get('memento_type') or 'Executive Memento'
                        memento_count = int(iv_req.get('memento_count') or (p_count if memento_given else 0))
                        
                        bk_req = 1 if (iv_req.get('breakfast_snacks_required') in (1, True, '1', 'YES', 'true', 'Yes') or iv_req.get('breakfast_snacks_count')) else 0
                        bk_time = iv_req.get('breakfast_snacks_time') or '09:30'
                        bk_count = int(iv_req.get('breakfast_snacks_count') or (p_count if bk_req else 0))
                        bk_details = iv_req.get('breakfast_snacks_details') or 'Refreshment Snacks'
                        
                        tea_req = 1 if (iv_req.get('tea_coffee_required') in (1, True, '1', 'YES', 'true', 'Yes') or iv_req.get('tea_coffee_count')) else 0
                        tea_time = iv_req.get('tea_coffee_time') or start_time
                        tea_freq = min(4, max(1, int(iv_req.get('tea_coffee_frequency') or 1)))
                        tea_count = int(iv_req.get('tea_coffee_count') or (p_count if tea_req else 0))
                        tea_sched = iv_req.get('tea_coffee_schedule') or ''
                        
                        meal_req = 1 if (iv_req.get('lunch_dinner_required') in (1, True, '1', 'YES', 'true', 'Yes') or iv_req.get('meal_count')) else 0
                        m_type = iv_req.get('meal_type') or 'LUNCH'
                        m_source = iv_req.get('meal_source') or 'INHOUSE'
                        m_time = iv_req.get('meal_time') or '13:00'
                        m_count = int(iv_req.get('meal_count') or (p_count if meal_req else 0))
                        m_opt = iv_req.get('meal_package_option') or ''
                        
                        photo_video = iv_req.get('photography_videography') or 'NOT_REQUIRED'
                        spec_ins = iv_req.get('special_instructions') or body.get('special_instructions') or ''

                        cursor.execute("""
                        UPDATE industrial_visit_requests
                        SET visit_date_to = ?, people_count = ?,
                            memento_given = ?, memento_type = ?, memento_count = ?,
                            breakfast_snacks_required = ?, breakfast_snacks_time = ?, breakfast_snacks_count = ?, breakfast_snacks_details = ?,
                            tea_coffee_required = ?, tea_coffee_time = ?, tea_coffee_frequency = ?, tea_coffee_count = ?, tea_coffee_schedule = ?,
                            lunch_dinner_required = ?, meal_type = ?, meal_source = ?, meal_time = ?, meal_count = ?, meal_package_option = ?,
                            photography_videography = ?, special_instructions = ?,
                            updated_at = datetime('now', 'localtime')
                        WHERE id = ?
                        """, (
                            v_date_to, p_count,
                            memento_given, memento_type, memento_count,
                            bk_req, bk_time, bk_count, bk_details,
                            tea_req, tea_time, tea_freq, tea_count, tea_sched,
                            meal_req, m_type, m_source, m_time, m_count, m_opt,
                            photo_video, spec_ins,
                            iv_id
                        ))

                # Record Revision Snapshot and Diffs
                cursor.execute("SELECT COUNT(*) as cnt FROM request_revisions WHERE request_id = ?", (req_id,))
                rev_num = (cursor.fetchone()['cnt'] or 0) + 1
                cursor.execute("""
                INSERT INTO request_revisions (request_id, revision_number, changed_by_id, previous_data, new_data, diff_summary)
                VALUES (?, ?, ?, ?, ?, ?)
                """, (
                    req_id,
                    rev_num,
                    current_user['id'],
                    json.dumps(req_dict),
                    json.dumps(body),
                    json.dumps(diffs)
                ))

                conn.commit()

                # Audit Logconn.commit()

                # Audit Log with detailed changes
                diff_desc = '; '.join([f"{d['field']}: {d['old']} -> {d['new']}" for d in diffs]) if diffs else "Booking modified"
                log_audit(conn, current_user['id'], req_id, 'REVISE_REQUEST', old_status, new_status,
                          f"Modified booking details (Rev {rev_num}). {diff_desc}")

                # Create Notification for Admin Manager (User 6)
                notify_admin_team(
                    conn, req_id, 'REVISE_REQUEST',
                    f"Booking Revised: {req_dict['request_number']} (Rev {rev_num})",
                    f"{current_user['name']} modified {req_dict['request_number']}. Status transitioned to RE-SUBMITTED. Changes: {diff_desc[:140]}",
                    requester_id=req_dict['created_by_id']
                )
                # the IT team hears when sound system / PA audio is added, removed, or its date, time or place changes
                notify_it_after_change(conn, req_id, it_before)

                self.send_json({
                    'success': True,
                    'request_id': req_id,
                    'request_number': req_dict['request_number'],
                    'status': new_status,
                    'revision_number': rev_num,
                    'diffs': diffs,
                    'message': f"Request {req_dict['request_number']} modified and re-submitted for approval (Rev {rev_num})!"
                })
                return

            # Update Task
            elif path.startswith('/api/tasks/'):
                if not self._is_admin(current_user):
                    self._deny("Admin privileges required.")
                    return
                task_id = path.split('/')[3]
                status_val = body.get('status') # PENDING, ASSIGNED, IN_PROGRESS, COMPLETED, NOT_APPLICABLE
                if status_val is not None and status_val not in ('PENDING', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'NOT_APPLICABLE'):
                    self.send_error_json("Invalid task status.", status=400)
                    return
                remarks = body.get('remarks')
                assigned_to_id = body.get('assigned_to_id')

                cursor = conn.cursor()
                current = cursor.execute("SELECT status FROM tasks WHERE id = ?", (task_id,)).fetchone()
                if not current:
                    self.send_error_json("Task not found.", status=404)
                    return
                if current['status'] == 'COMPLETED' and status_val not in (None, 'COMPLETED'):
                    self.send_error_json("A completed task cannot be reopened.", status=409)
                    return
                cursor.execute("""
                UPDATE tasks
                SET status = COALESCE(?, status),
                    remarks = COALESCE(?, remarks),
                    assigned_to_id = COALESCE(?, assigned_to_id),
                    completed_at = CASE WHEN ? = 'COMPLETED' THEN datetime('now', 'localtime') ELSE completed_at END,
                    updated_at = datetime('now', 'localtime')
                WHERE id = ?
                """, (status_val, remarks, assigned_to_id, status_val, task_id))
                conn.commit()
                self.send_json({'success': True})
                return

            # Update Conference Room (Admin Manager & Super Admin)
            elif path.startswith('/api/master-data/rooms/'):
                if current_user['role_name'] not in ADMIN_ROLES:
                    self.send_error_json("Admin privileges required.", status=403)
                    return
                room_id = path.split('/')[4]
                room_name = body.get('room_name')
                room_code = body.get('room_code')
                location = body.get('location')
                capacity = body.get('capacity')
                facilities = body.get('facilities')
                facilities_json = json.dumps(facilities) if isinstance(facilities, list) else facilities
                color_code = body.get('color_code')
                is_active = body.get('is_active')
                cashew_bowls = body.get('cashew_bowls')
                cashew_bowls = max(0, min(200, int(cashew_bowls))) if cashew_bowls not in (None, '') else None

                cursor = conn.cursor()
                cursor.execute("""
                UPDATE conference_rooms
                SET room_name = COALESCE(?, room_name),
                    room_code = COALESCE(?, room_code),
                    location = COALESCE(?, location),
                    capacity = COALESCE(?, capacity),
                    facilities = COALESCE(?, facilities),
                    color_code = COALESCE(?, color_code),
                    cashew_bowls = COALESCE(?, cashew_bowls),
                    is_active = COALESCE(?, is_active),
                    updated_at = datetime('now', 'localtime')
                WHERE id = ?
                """, (room_name, room_code, location, capacity, facilities_json, color_code, cashew_bowls, is_active, room_id))
                conn.commit()

                log_audit(conn, current_user['id'], None, 'UPDATE_ROOM', None, room_name, f"Updated room ID {room_id}")
                self.send_json({'success': True, 'message': 'Conference room updated successfully.'})
                return

            # Update Pantry Item
            elif path.startswith('/api/master-data/pantry-items/'):
                if current_user['role_name'] not in ADMIN_ROLES:
                    self.send_error_json("Admin privileges required.", status=403)
                    return
                item_id = path.split('/')[4]
                display_name = body.get('display_name')
                default_unit = body.get('default_unit')
                is_active = body.get('is_active')
                is_beverage = body.get('is_beverage')
                icon = body.get('icon')

                cursor = conn.cursor()
                cursor.execute("SELECT extra_data FROM master_data WHERE id = ? AND category = 'pantry_item'", (item_id,))
                existing_row = cursor.fetchone()
                extra_dict = {}
                if existing_row and existing_row['extra_data']:
                    try:
                        extra_dict = json.loads(existing_row['extra_data'])
                    except Exception:
                        pass
                if is_beverage is not None:
                    extra_dict['is_beverage'] = bool(is_beverage)
                if icon:
                    extra_dict['icon'] = icon
                new_extra = json.dumps(extra_dict)

                cursor.execute("""
                UPDATE master_data
                SET display_name = COALESCE(?, display_name),
                    default_unit = COALESCE(?, default_unit),
                    extra_data = ?,
                    is_active = COALESCE(?, is_active)
                WHERE id = ? AND category = 'pantry_item'
                """, (display_name, default_unit, new_extra, is_active, item_id))
                conn.commit()

                self.send_json({'success': True, 'message': 'Pantry item updated successfully.'})
                return

            # Update Delivery Location
            elif path.startswith('/api/master-data/locations/'):
                if current_user['role_name'] not in ADMIN_ROLES:
                    self.send_error_json("Admin privileges required.", status=403)
                    return
                loc_id = path.split('/')[4]
                name = body.get('name')
                code = body.get('code')
                is_active = body.get('is_active')

                cursor = conn.cursor()
                cursor.execute("""
                UPDATE locations
                SET name = COALESCE(?, name),
                    code = COALESCE(?, code),
                    is_active = COALESCE(?, is_active)
                WHERE id = ?
                """, (name, code, is_active, loc_id))
                conn.commit()

                self.send_json({'success': True, 'message': 'Delivery location updated successfully.'})
                return

            else:
                self.send_error_json(f"Endpoint PUT {path} not found", status=404)

        except Exception as e:
            self._internal_error(e)
        finally:
            conn.close()

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        self._begin_request()
        conn = db.get_db()
        if not self._guard_write(conn, path):
            return
        if not self._require_login(conn, path, 'DELETE'):
            return
        current_user = get_current_user(conn)

        try:
            if device_forms.handle(self, 'DELETE', path, None, None, conn, current_user):
                return

            match = re.match(r'^/api/users/(\d+)$', path)
            if match:
                user_id = int(match.group(1))
                if not current_user or current_user['role_name'] not in MANAGER_ROLES:
                    self.send_error_json("Admin privileges required to delete users.", status=403)
                    return
                if user_id == current_user['id']:
                    self.send_error_json("You cannot delete your own account.", status=400)
                    return
                target = db.get_user_by_id(conn, user_id)
                if not target:
                    self.send_error_json("User not found.", status=404)
                    return
                if not can_manage_role(current_user['role_name'], target['role_name']):
                    self.send_error_json("You can only delete users below your own role.", status=403)
                    return
                if target['role_name'] == 'SUPER_ADMIN':
                    cursor = conn.cursor()
                    cursor.execute("""
                        SELECT COUNT(*) FROM users u JOIN roles r ON u.role_id = r.id
                        WHERE r.name = 'SUPER_ADMIN' AND u.is_active = 1 AND u.is_deleted = 0 AND u.id != ?
                    """, (user_id,))
                    if cursor.fetchone()[0] == 0:
                        self.send_error_json("This is the last Super Admin and cannot be deleted.", status=400)
                        return

                outcome = db.delete_user(conn, user_id)
                log_audit(conn, current_user['id'], None, 'DELETE_USER', f"{target['employee_id']} ({target['role_name']})", None,
                          f"Deleted user {target['name']} ({target['employee_id']})" + (" - kept as archived record" if outcome == 'archived' else ""))
                self.send_json({'success': True, 'outcome': outcome, 'message': f"User '{target['name']}' deleted."})
                return

            match = re.match(r'^/api/attachments/(\d+)$', path)
            if match:
                self._delete_attachment(conn, current_user, int(match.group(1)))
                return

            self.send_error_json(f"Endpoint DELETE {path} not found", status=404)

        except Exception as e:
            self._internal_error(e)
        finally:
            conn.close()

class PortalServer(socketserver.ThreadingTCPServer):
    """Threaded server that never shares its port with another program.

    On Windows, SO_REUSEADDR lets a second program bind a port that is already
    in use, so requests end up split between unrelated servers. Use the
    exclusive flag there instead and fail loudly if the port is taken.
    """
    allow_reuse_address = (os.name != 'nt')
    daemon_threads = True
    request_queue_size = 64

    tls_context = None

    def server_bind(self):
        if os.name == 'nt' and hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def get_request(self):
        """With TLS on, wrap each connection; a plain-HTTP request on the same port gets a redirect to https."""
        sock, addr = self.socket.accept()
        if self.tls_context is None:
            return sock, addr
        try:
            sock.settimeout(10)
            first = sock.recv(1, socket.MSG_PEEK)
            if first[:1] == b'\x16':                      # a TLS ClientHello
                tls = self.tls_context.wrap_socket(sock, server_side=True, do_handshake_on_connect=False)
                return tls, addr                         # the handshake happens in the request thread
            self._redirect_to_https(sock)
        except OSError:
            pass
        try:
            sock.close()
        except OSError:
            pass
        raise OSError('connection handled without TLS')

    def handle_error(self, request, client_address):
        """Clients that drop the connection mid-handshake (health probes,
        scanners, closed tabs) raise ConnectionResetError in their request
        thread. That is routine noise, not a server fault: swallow it
        quietly instead of printing a full traceback each time."""
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError,
                            BrokenPipeError, TimeoutError, socket.timeout,
                            ssl.SSLError)):
            return
        super().handle_error(request, client_address)

    _HOST_OK = re.compile(r'^[A-Za-z0-9.\-]+(:[0-9]{1,5})?$|^\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?$')
    _TARGET_OK = re.compile(r'^/[\x21-\x7e]*$')

    def _redirect_to_https(self, sock):
        head = sock.recv(4096).decode('latin-1', 'replace')
        lines = head.split('\r\n')
        parts = lines[0].split(' ')
        target = parts[1] if len(parts) >= 2 else '/'
        host = ''
        for line in lines[1:]:
            if line.lower().startswith('host:'):
                host = line.split(':', 1)[1].strip()
                break
        if not self._HOST_OK.match(host) or not self._TARGET_OK.match(target):
            sock.sendall(b'HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
            return
        body = b'This portal is served over HTTPS.'
        sock.sendall(('HTTP/1.1 301 Moved Permanently\r\nLocation: https://%s%s\r\n'
                      'Content-Type: text/plain\r\nContent-Length: %d\r\nConnection: close\r\n\r\n' % (host, target, len(body))
                      ).encode('latin-1') + body)


def run_server(port=PORT):
    # Ensure database is created
    db.init_db()
    boot_conn = db.get_db()
    try:
        note = db.ensure_bootstrap_admin(boot_conn)
        if note:
            print('  ' + note)
    finally:
        boot_conn.close()
    mailer.start_worker(db.get_db)

    # Ensure static directories exist
    os.makedirs(os.path.join(STATIC_DIR, 'css'), exist_ok=True)
    os.makedirs(os.path.join(STATIC_DIR, 'js', 'components'), exist_ok=True)
    os.makedirs(os.path.join(STATIC_DIR, 'assets'), exist_ok=True)

    # Development mode skips the password check, so it is only ever reachable from this computer.
    dev_mode = ad_auth.auth_mode() == 'development'
    bind_host = '127.0.0.1' if dev_mode else HOST

    try:
        httpd = PortalServer((bind_host, port), AdminPortalHandler)
    except OSError as exc:
        print("================================================================")
        print(f"  Cannot start: port {port} is already in use ({exc.strerror or exc}).")
        print("  Another program (another copy of this portal, Docker, ...) owns it.")
        print("  Stop that program first (or set a different PORT in .env).")
        print("================================================================")
        sys.exit(1)

    if TLS_ENABLED:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(SSL_CERTFILE, SSL_KEYFILE)
        httpd.tls_context = ctx

    scheme = 'https' if TLS_ENABLED else 'http'
    with httpd:
        print("================================================================")
        print("  CORPORATE ADMIN SERVICES PORTAL (v1.0)")
        print(f"  Server running live at: {scheme}://localhost:{port}")
        print(f"  Login mode: {ad_auth.auth_mode()}"
              + ("  (passwords are NOT checked - reachable from this computer only)" if dev_mode else "  (PS number + domain password)"))
        if TLS_ENABLED:
            print("  HTTPS is on: the session cookie is Secure and HSTS is sent. http:// requests are redirected.")
        if not TLS_ENABLED and not dev_mode:
            print("  NOTE: traffic is not encrypted. Set SSL_CERTFILE / SSL_KEYFILE, or run behind an HTTPS proxy.")
        print("================================================================")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server gracefully...")
            httpd.shutdown()

if __name__ == '__main__':
    run_server()
