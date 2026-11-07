"""
ORG WORKFLOW PORTAL
===================
Digital replacement for 4 hard-copy organization forms:
  1. Laptop Gate Pass (L&T SSC Employees)
  2. EMP Mobile Permission (SSC Talegaon)
  3. TPC Mobile Without Camera (Vendor/Contractor)
  4. TPC-01 New Updated Mobile Permission (TPC/Contractor)

Workflow per request:
  Employee fills the form and selects their DH
  -> the DH (any Tier-3+ person chosen by the initiator) approves / returns / rejects
  -> Approved.

Authentication is pluggable (see AUTH_MODE in .env.example):
  local  -> username/password stored in the local database (demo / offline use)
  ldap   -> username/password validated against your company Active Directory (LDAP bind)
  sso    -> trust the Windows identity (REMOTE_USER) supplied by IIS / a reverse proxy

All file paths are relative to this file, so the whole folder can be copied to
any Windows PC / server unchanged.

Stack: Flask + SQLite + Tailwind CSS
"""

import os
import re
import io
import json
import uuid
import calendar
import smtplib
import threading
from datetime import datetime, date, timedelta
from email.mime.text import MIMEText
from functools import wraps

from flask import (
    Flask, render_template, request, redirect, url_for,
    session, flash, send_file
)
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import text, func, or_
from sqlalchemy.exc import IntegrityError
from werkzeug.security import generate_password_hash, check_password_hash

# ------------------------------------------------------------------
# App config  (all paths relative to this file -> portable)
# ------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# Load optional .env file sitting next to app.py (portable)
try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(BASE_DIR, '.env'))
except Exception:
    pass

app = Flask(__name__)
app.config['SECRET_KEY'] = os.environ.get('SECRET_KEY', 'dev-secret-key-change-me')
app.config['SQLALCHEMY_DATABASE_URI'] = 'sqlite:///' + os.path.join(BASE_DIR, 'instance', 'portal.db')
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
app.config['TEMPLATES_AUTO_RELOAD'] = True

os.makedirs(os.path.join(BASE_DIR, 'instance'), exist_ok=True)

# -------- Authentication mode: local | ldap | sso --------
AUTH_MODE = (os.environ.get('AUTH_MODE', 'local') or 'local').strip().lower()

# Minimum tier allowed to be selected as an approver (DH).
APPROVER_MIN_TIER = int(os.environ.get('APPROVER_MIN_TIER', '3') or 3)

# -------- Notification backend (email-ready; OFF unless configured) --------
#   NOTIFY_BACKEND = none | email
#   With 'none' events are only written to the server log (nothing is sent).
#   With 'email' the portal sends mail through the SMTP_* settings below.
NOTIFY_BACKEND = (os.environ.get('NOTIFY_BACKEND', 'none') or 'none').strip().lower()
SMTP_HOST = os.environ.get('SMTP_HOST', '')
SMTP_PORT = int(os.environ.get('SMTP_PORT', '25') or 25)
SMTP_USER = os.environ.get('SMTP_USER', '')
SMTP_PASSWORD = os.environ.get('SMTP_PASSWORD', '')
SMTP_FROM = os.environ.get('SMTP_FROM', '') or SMTP_USER or 'no-reply@ltpes.local'
SMTP_USE_TLS = (os.environ.get('SMTP_USE_TLS', '0') or '0') == '1'
PORTAL_URL = (os.environ.get('PORTAL_URL', '') or '').rstrip('/')
EMAIL_ENABLED = (NOTIFY_BACKEND == 'email' and bool(SMTP_HOST))

# -------- Expiry alerts (Excel export + "expired, by category" emails) --------
# How many days before expiry an item is flagged as "expiring soon".
EXPIRY_WARN_DAYS = int(os.environ.get('EXPIRY_WARN_DAYS', '30') or 30)
# Extra recipients (comma-separated) that always receive the category summary,
# on top of the security team and the administrators found in the database.
EXPIRY_ALERT_TO = [a.strip() for a in (os.environ.get('EXPIRY_ALERT_TO', '') or '').split(',') if a.strip()]

# -------- Security Console access --------
# Comma-separated usernames that get the Security Console (in addition to admins).
# Useful with AD: designate your security team once here, no panel needed.
SECURITY_USERS = {u.strip().lower()
                  for u in (os.environ.get('SECURITY_USERS', '') or '').split(',') if u.strip()}

# Show the Admin Panel? Set ENABLE_ADMIN_PANEL=0 in production when you only
# rely on AD + email and manage security access through SECURITY_USERS.
ENABLE_ADMIN_PANEL = (os.environ.get('ENABLE_ADMIN_PANEL', '1') or '1').strip() != '0'

db = SQLAlchemy(app)


# ------------------------------------------------------------------
# Models
# ------------------------------------------------------------------
class User(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(80), unique=True, nullable=False)
    email = db.Column(db.String(150))
    password_hash = db.Column(db.String(255))          # empty for AD / SSO users
    role = db.Column(db.String(20), nullable=False, default='employee')  # employee | admin
    display_name = db.Column(db.String(150))
    employee_id = db.Column(db.String(50))
    department = db.Column(db.String(100))
    tier = db.Column(db.String(20), default='T0')       # T1..T5 -> approval rights at T3+
    is_active = db.Column(db.Boolean, default=True)
    is_security = db.Column(db.Boolean, default=False, nullable=False)  # Security Console access
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    def set_password(self, password):
        self.password_hash = generate_password_hash(password)

    def check_password(self, password):
        return bool(self.password_hash) and check_password_hash(self.password_hash, password)

    @property
    def name(self):
        return self.display_name or self.username

    @property
    def can_verify(self):
        """May open the Security Console (search employee access records)."""
        return bool(self.is_active) and (self.role == 'admin' or bool(self.is_security))

    @property
    def role_label(self):
        if self.role == 'admin':
            return 'Administrator'
        return 'Security Officer' if self.is_security else 'Employee'


class Request(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    reference_no = db.Column(db.String(20), unique=True, nullable=False)
    serial_no = db.Column(db.Integer)                    # per-category serial (1,2,3...) assigned on submit
    form_type = db.Column(db.String(50), nullable=False)
    user_id = db.Column(db.Integer, db.ForeignKey('user.id'), nullable=False)
    approver_id = db.Column(db.Integer, db.ForeignKey('user.id'))   # chosen DH
    status = db.Column(db.String(30), default='draft')
    current_step = db.Column(db.String(30), default='draft')
    submitted_at = db.Column(db.DateTime)
    updated_at = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    decision_at = db.Column(db.DateTime)
    form_data = db.Column(db.Text)                       # JSON string of all form fields
    admin_comments = db.Column(db.Text)
    last_comment = db.Column(db.Text)                    # latest DH remark (return / reject)

    user = db.relationship('User', foreign_keys=[user_id], backref='requests')
    approver = db.relationship('User', foreign_keys=[approver_id])

    @property
    def ref_display(self):
        """Official form number once submitted, otherwise 'Draft'."""
        return self.reference_no if self.serial_no else 'Draft'

    @property
    def is_editable(self):
        return self.status in ('draft', 'returned')


class ApprovalStep(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    request_id = db.Column(db.Integer, db.ForeignKey('request.id'), nullable=False)
    step_name = db.Column(db.String(50))
    step_order = db.Column(db.Integer)
    role_required = db.Column(db.String(30))
    actor_id = db.Column(db.Integer, db.ForeignKey('user.id'))
    action = db.Column(db.String(20), default='pending')   # pending, approved, rejected, returned
    comments = db.Column(db.Text)
    action_at = db.Column(db.DateTime)

    actor = db.relationship('User', foreign_keys=[actor_id])


class AuditLog(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    request_id = db.Column(db.Integer, db.ForeignKey('request.id'))
    user_id = db.Column(db.Integer, db.ForeignKey('user.id'))
    action = db.Column(db.String(100))
    details = db.Column(db.Text)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    user = db.relationship('User', foreign_keys=[user_id])


class AccessCheck(db.Model):
    """A record of the Security team checking an employee's access."""
    id = db.Column(db.Integer, primary_key=True)
    officer_id = db.Column(db.Integer, db.ForeignKey('user.id'), nullable=False)
    employee_id = db.Column(db.Integer, db.ForeignKey('user.id'), nullable=False)
    outcome = db.Column(db.String(20), default='viewed')   # viewed | cleared | flagged
    note = db.Column(db.Text)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    officer = db.relationship('User', foreign_keys=[officer_id])
    employee = db.relationship('User', foreign_keys=[employee_id])


# ------------------------------------------------------------------
# Workflow configuration per form type  (single DH approval step)
# ------------------------------------------------------------------
FORM_CONFIG = {
    'laptop_gate_pass': {
        'title': 'Laptop Gate Pass – SSC Employees',
        'doc_no': 'Refer Circular 12 Dated 02 Apr 16',
        'steps': [
            {'name': 'pending_authority', 'role': 'authority', 'label': 'DH Approval'},
        ],
        'final_approved': 'approved',
    },
    'mobile_emp': {
        'title': 'Permission for Cell Phone – EMP',
        'doc_no': 'MOBREQ/EMP/2019, R1, Date: 01.04.2026',
        'steps': [
            {'name': 'pending_authority', 'role': 'authority', 'label': 'DH Approval'},
        ],
        'final_approved': 'approved',
    },
    'mobile_tpc_nocam': {
        'title': 'Requisition to Bring Mobile Without Camera',
        'doc_no': 'MOBREQ/TPC/2019, R1, Date: 01.04.2026',
        'steps': [
            {'name': 'pending_authority', 'role': 'authority', 'label': 'DH Approval'},
        ],
        'final_approved': 'approved',
    },
    'mobile_tpc01': {
        'title': 'Permission for Cell Phone – TPC-01',
        'doc_no': 'MOBREQ/TPC/2019, R1, Date: 01.04.2026',
        'steps': [
            {'name': 'pending_authority', 'role': 'authority', 'label': 'DH Approval'},
        ],
        'final_approved': 'approved',
    },
}

FORM_LABELS = {k: v['title'] for k, v in FORM_CONFIG.items()}

# Sequential form-number prefix per category (each series starts at 0001)
REF_PREFIX = {
    'laptop_gate_pass': 'LGP',
    'mobile_emp': 'EMP',
    'mobile_tpc_nocam': 'TPC',
    'mobile_tpc01': 'TPC01',
}

# ------------------------------------------------------------------
# Organization / portal identity (branding shown on every page)
# ------------------------------------------------------------------
ORG_NAME = 'L&T Precision Engineering & Systems'
ORG_SHORT = 'L&T PES'
ORG_SITE = 'Strategic Systems Complex - Talegaon'
PORTAL_NAME = 'Digital Forms & Approvals Portal'
PORTAL_SHORT = 'Digital Forms & Approvals'
SITE_TITLE = 'L&T PES · Digital Forms & Approvals Portal'
LOGO_FILE = 'img/lt_emblem.png'
# Bump this whenever CSS/JS changes, so browsers cannot keep serving a stale
# copy from cache. It is appended to every static URL as ?v=...
ASSET_VERSION = '2026-10-21-responsive-3'

ROLE_LABELS = {
    'employee': 'Employee',
    'admin': 'Administrator',
    'security': 'Security Officer',
}

# Human labels for request statuses
STATUS_LABELS = {
    'draft': 'Draft',
    'pending_authority': 'Pending DH Approval',
    'approved': 'Approved',
    'rejected': 'Rejected',
    'returned': 'Returned',
}


# ------------------------------------------------------------------
# Helpers
# ------------------------------------------------------------------
def tier_level(tier):
    """'T3' / 'tier-3' / '3' -> 3 ; anything unusable -> 0."""
    if tier is None:
        return 0
    s = str(tier).upper().replace('TIER', '').replace('T', '')
    digits = ''.join(ch for ch in s if ch.isdigit())
    return int(digits) if digits else 0


def can_approve(user):
    """A user may approve if they are active, not an employee-only, and Tier-3+."""
    if not user or not user.is_active:
        return False
    if user.role == 'admin':
        return True
    return tier_level(user.tier) >= APPROVER_MIN_TIER


def approver_candidates(exclude_id=None):
    """All active Tier-3+ people an initiator may pick as DH."""
    users = User.query.filter_by(is_active=True).all()
    pool = [u for u in users if tier_level(u.tier) >= APPROVER_MIN_TIER and u.id != exclude_id]
    pool.sort(key=lambda u: (-tier_level(u.tier), u.department or '', u.name.lower()))
    return pool


def security_officers():
    """All active people who may open the Security Console."""
    return [u for u in User.query.filter_by(is_active=True).all() if u.can_verify]


def split_access(reqs):
    """Group a person's requests into laptop passes vs mobile permissions."""
    laptop = [r for r in reqs if r.form_type == 'laptop_gate_pass']
    mobile = [r for r in reqs if r.form_type in ('mobile_emp', 'mobile_tpc_nocam', 'mobile_tpc01')]
    return laptop, mobile


# ------------------------------------------------------------------
# Validity window + countdown.
# The countdown starts on the day the DH APPROVED the permission and ends at
# the form's valid-upto date (Laptop Gate Pass) or approval date + the chosen
# duration (e.g. '6 months'). Shown to the initiator and to Security.
# ------------------------------------------------------------------
_DUR_RE = re.compile(r'(\d+)\s*(year|yr|month|mon|week|wk|day)', re.I)


def _as_date(value):
    if not value:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    s = str(value).strip()
    if not s:
        return None
    for f in ('%Y-%m-%d', '%d-%m-%Y', '%d/%m/%Y', '%d-%b-%Y', '%d %b %Y', '%d %B %Y'):
        try:
            return datetime.strptime(s, f).date()
        except Exception:
            continue
    if re.fullmatch(r'\d{4}', s):          # form shows only a year, e.g. "2027"
        return date(int(s), 12, 31)
    return None


def _add_months(d, months):
    m = d.month - 1 + months
    y = d.year + m // 12
    m = m % 12 + 1
    day = min(d.day, calendar.monthrange(y, m)[1])
    return date(y, m, day)


def _parse_duration(text):
    """'6 months' -> ('months', 6); '1 year' -> ('months', 12); '15 days' -> ('days', 15)."""
    if not text:
        return None
    m = _DUR_RE.search(str(text))
    if not m:
        return None
    n = int(m.group(1))
    unit = m.group(2).lower()
    if unit.startswith('y'):
        return 'months', n * 12
    if unit.startswith('mon'):
        return 'months', n
    if unit.startswith('w'):
        return 'days', n * 7
    return 'days', n


def validity_window(req):
    """Return (start, end) for a request's validity, or (None, None)."""
    d = json.loads(req.form_data or '{}')
    start = None
    for stamp in (req.decision_at, req.submitted_at, req.updated_at):
        start = _as_date(stamp)
        if start:
            break
    if not start:
        return None, None

    end = _as_date(d.get('valid_upto'))          # explicit date on the form
    if end:
        return start, end

    dur = _parse_duration(d.get('row_0_validity'))   # duration chosen on the form
    if dur:
        unit, n = dur
        end = _add_months(start, n) if unit == 'months' else start + timedelta(days=n)
        return start, end
    return start, None


def validity_info(req):
    """Display info for a permission's countdown, or None when it has no term."""
    start, end = validity_window(req)
    if not end:
        return None
    days = (end - date.today()).days
    if days < 0:
        state, label = 'expired', 'Expired %d day%s ago' % (abs(days), '' if abs(days) == 1 else 's')
    elif days == 0:
        state, label = 'expiring', 'Expires today'
    elif days <= 30:
        state, label = 'expiring', '%d day%s left' % (days, '' if days == 1 else 's')
    else:
        state, label = 'valid', '%d day%s left' % (days, '' if days == 1 else 's')
    # coarse form for very long terms ("1 year left")
    if days >= 365:
        yrs = days // 365
        coarse = '%d year%s' % (yrs, '' if yrs == 1 else 's')
    elif days > 30:
        mos = days // 30
        coarse = '%d month%s' % (mos, '' if mos == 1 else 's')
    else:
        coarse = label
    return {'start': start, 'end': end, 'days': days, 'state': state,
            'label': label, 'coarse': coarse}


# Templates can call {{ validity(req) }} to render the countdown anywhere.
app.jinja_env.globals['validity'] = validity_info


# ------------------------------------------------------------------
# Excel export + "expired, by category" email digests
# ------------------------------------------------------------------
EXPORT_HEADERS = ['Reference', 'Category', 'Employee', 'Emp. ID', 'Department',
                  'Status', 'Approver', 'Submitted', 'Approved on',
                  'Valid from', 'Expires', 'Days left', 'Validity', 'Device / Asset']

XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'


def device_summary(form_type, d):
    """Short one-line description of the asset/device on a form."""
    picked = []
    if d.get('make_model'):
        picked.append(str(d['make_model']))
    for key in ('row_0_device', 'row_0_make', 'row_0_model'):
        if d.get(key):
            picked.append(str(d[key]))
    if d.get('company_name'):
        picked.append(str(d['company_name']))
    for key in ('asset_no', 'serial_no', 'mobile_number'):
        if d.get(key):
            picked.append(str(d[key]))
    return ' · '.join(picked) if picked else '—'


def export_row(r):
    """A spreadsheet row for one request (includes its validity countdown)."""
    d = json.loads(r.form_data or '{}')
    v = validity_info(r)
    holder = r.user
    return [
        r.ref_display,
        FORM_LABELS.get(r.form_type, r.form_type),
        holder.name if holder else '',
        (holder.employee_id or '') if holder else '',
        (holder.department or '') if holder else '',
        STATUS_LABELS.get(r.status, r.status),
        r.approver.name if r.approver else '',
        r.submitted_at.strftime('%d-%b-%Y') if r.submitted_at else '',
        r.decision_at.strftime('%d-%b-%Y') if r.decision_at else '',
        v['start'].strftime('%d-%b-%Y') if v else '',
        v['end'].strftime('%d-%b-%Y') if v else '',
        (v['days'] if v else ''),
        (v['label'] if v else ''),
        device_summary(r.form_type, d),
    ]


def _xlsx_response(filename, sheets):
    """Build a styled .xlsx workbook and return it as a file download.

    ``sheets`` is a list of ``(title, headers, rows)`` tuples. openpyxl is
    imported lazily so the portal still runs if it is not installed.
    """
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    wb.remove(wb.active)                       # drop the default empty sheet
    head_font = Font(bold=True, color='FFFFFF')
    head_fill = PatternFill('solid', fgColor='1E3A8A')
    for title, headers, rows in sheets:
        ws = wb.create_sheet(title=(title or 'Sheet')[:31])
        ws.append(list(headers))
        for col in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col)
            cell.font = head_font
            cell.fill = head_fill
            cell.alignment = Alignment(vertical='center')
        for row in rows:
            ws.append(list(row))
        widths = {}
        for ridx, row in enumerate(ws.iter_rows(values_only=True), start=1):
            for i, val in enumerate(row, start=1):
                length = len(str(val)) if val is not None else 0
                widths[i] = max(widths.get(i, 0), length)
        for i, w in widths.items():
            ws.column_dimensions[get_column_letter(i)].width = min(max(w + 3, 10), 44)
        ws.freeze_panes = 'A2'
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return send_file(buf, as_attachment=True, download_name=filename,
                     mimetype=XLSX_MIME)


def _state_counts(reqs):
    """{'valid': n, 'expiring': n, 'expired': n, 'no_term': n} for a list of requests."""
    out = {'valid': 0, 'expiring': 0, 'expired': 0, 'no_term': 0}
    for r in reqs:
        v = validity_info(r) if r.status == 'approved' else None
        out[v['state'] if v else 'no_term'] += 1
    return out


def _summary_sheet(reqs):
    """A small 'one row per category' overview for the top of a workbook."""
    rows = []
    for ft in FORM_CONFIG:
        sub = [r for r in reqs if r.form_type == ft]
        if not sub:
            continue
        c = _state_counts(sub)
        rows.append([FORM_LABELS.get(ft, ft), REF_PREFIX.get(ft, ''), len(sub),
                     c['valid'], c['expiring'], c['expired'], c['no_term']])
    c = _state_counts(reqs)
    rows.append(['TOTAL', '', len(reqs), c['valid'], c['expiring'], c['expired'], c['no_term']])
    return ('Summary',
            ['Category', 'Prefix', 'Permissions', 'Valid', 'Expiring (≤%d d)' % EXPIRY_WARN_DAYS,
             'Expired', 'No term'],
            rows)


def expiry_buckets(scope='expired'):
    """Group approved permissions that are expired (or expiring) by category.

    Returns ``{form_type: {'label', 'prefix', 'items', 'count'}}`` in the
    canonical form order. Each item is
    ``{'req', 'v', 'holder', 'device', 'duration'}``.
    """
    out = {}
    approved = (Request.query.filter_by(status='approved')
                .order_by(Request.decision_at.asc()).all())
    for r in approved:
        v = validity_info(r)
        if not v or v['state'] != scope:
            continue
        d = json.loads(r.form_data or '{}')
        bucket = out.setdefault(r.form_type, {
            'label': FORM_LABELS.get(r.form_type, r.form_type),
            'prefix': REF_PREFIX.get(r.form_type, ''),
            'items': [],
        })
        bucket['items'].append({
            'req': r, 'v': v, 'holder': r.user,
            'device': device_summary(r.form_type, d),
            'duration': d.get('row_0_validity') or d.get('valid_upto') or '—',
        })
    for bucket in out.values():
        bucket['items'].sort(key=lambda x: x['v']['end'])
        bucket['count'] = len(bucket['items'])
    return {ft: out[ft] for ft in FORM_CONFIG if ft in out}


def expiry_recipients():
    """Security team + administrators (with an email) + EXPIRY_ALERT_TO."""
    out = []
    for u in User.query.filter_by(is_active=True).all():
        if (u.role == 'admin' or u.is_security) and u.email:
            out.append(u.email)
    out.extend(EXPIRY_ALERT_TO)
    seen, uniq = set(), []
    for e in out:
        if e.lower() not in seen:
            seen.add(e.lower())
            uniq.append(e)
    return uniq


def _expiry_mail_summary(buckets, scope):
    """One digest body per category (for the security team / admins)."""
    mails = {}
    for ft, b in buckets.items():
        lines = [f'{b["label"]}  [{b["prefix"]}]',
                 f'{b["count"]} permission(s) {scope} on record.',
                 '-' * 62]
        for it in b['items']:
            v = it['v']
            holder = it['holder']
            lines.append(
                f'{it["req"].ref_display}  |  {holder.name} ({(holder.employee_id or "no ID")})'
                f'  |  {it["device"]}  |  expiry {v["end"]:%d-%b-%Y}  |  {v["label"]}')
        lines += ['', 'Open the Expiry Report in the Security Console for the full list.']
        mails[ft] = '\n'.join(lines)
    return mails


def _expiry_mail_holders(buckets, scope):
    """One digest body per employee, covering every category they hold."""
    by_user = {}
    for ft, b in buckets.items():
        for it in b['items']:
            holder = it['holder']
            br = {'user': holder, 'items': []}
            by_user.setdefault(holder.id, br)['items'].append((ft, it))
    mails = {}
    for uid, pack in by_user.items():
        u = pack['user']
        lines = [f'Hello {u.name},', '',
                 'Our records show that the following permission(s) are '
                 f'{scope} and need your attention:', '']
        for ft, it in sorted(pack['items'], key=lambda x: x[1]['v']['end']):
            v = it['v']
            lines.append(f'  * {FORM_LABELS.get(ft, ft)} ({it["req"].ref_display}) — '
                         f'{it["device"]} — expired {v["end"]:%d-%b-%Y} ({v["label"]})')
        lines += ['', 'Please renew the permission or return the item to Security.', '',
                  'Digital Forms & Approvals Portal']
        mails[uid] = ('\n'.join(lines), u)
    return mails



def log_audit(request_id, user_id, action, details=''):
    db.session.add(AuditLog(request_id=request_id, user_id=user_id,
                            action=action, details=details))
    db.session.commit()


# ------------------------------------------------------------------
# Notifications (in-app today; email-ready via NOTIFY_BACKEND=email)
# ------------------------------------------------------------------
def send_email(to_address, subject, body):
    """Send a plain-text email through the SMTP_* settings.

    Safe by design: returns False (and logs) unless NOTIFY_BACKEND=email and
    SMTP_HOST are configured, so nothing is ever sent by accident.
    """
    if not (EMAIL_ENABLED and to_address):
        return False
    try:
        msg = MIMEText(body, 'plain', 'utf-8')
        msg['Subject'] = subject
        msg['From'] = SMTP_FROM
        msg['To'] = to_address
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=10) as s:
            if SMTP_USE_TLS:
                s.starttls()
            if SMTP_USER:
                s.login(SMTP_USER, SMTP_PASSWORD)
            s.sendmail(SMTP_FROM, [to_address], msg.as_string())
        app.logger.info('Notification email sent to %s', to_address)
        return True
    except Exception as exc:                     # a mail failure must never break a request
        app.logger.warning('Notification email to %s failed: %s', to_address, exc)
        return False


_NOTIFY_EVENTS = {
    'submitted':   ('New request {ref} is awaiting your approval',
                    'Hello {to_name},\n\n{actor_name} submitted "{form}" ({ref}) and '
                    'selected you as the approving DH.\n\nOpen it here: {link}\n'),
    'resubmitted': ('Request {ref} was corrected and resubmitted',
                    'Hello {to_name},\n\n{actor_name} corrected and resubmitted '
                    '"{form}" ({ref}) for your approval.\n\nOpen it here: {link}\n'),
    'approved':    ('Your request {ref} has been approved',
                    'Hello {to_name},\n\nYour "{form}" ({ref}) was APPROVED by '
                    '{actor_name}.\n\nView the approved form: {link}\n'),
    'returned':    ('Your request {ref} was returned for correction',
                    'Hello {to_name},\n\nYour "{form}" ({ref}) was RETURNED by '
                    '{actor_name}{comment_block}.\n\nEdit and resubmit it here: {link}\n'),
    'rejected':    ('Your request {ref} was rejected',
                    'Hello {to_name},\n\nYour "{form}" ({ref}) was REJECTED by '
                    '{actor_name}{comment_block}.\n\nView it here: {link}\n'),
}


def notify(event, req, actor=None, comment=''):
    """Record a workflow event and, when enabled, email the other party.

    Always writes to the server log. Email is only sent when the email
    backend is switched on, so this is safe to leave in place.
    """
    tmpl = _NOTIFY_EVENTS.get(event)
    if not tmpl:
        return False
    subject_t, body_t = tmpl
    recipient = req.approver if event in ('submitted', 'resubmitted') else req.user
    if not recipient:
        return False
    try:
        link = PORTAL_URL + url_for('view_request', request_id=req.id)
    except Exception:
        link = PORTAL_URL or ''
    fields = dict(
        ref=req.ref_display,
        form=FORM_LABELS.get(req.form_type, req.form_type),
        to_name=recipient.name,
        actor_name=(actor.name if actor else 'The system'),
        link=link,
        comment_block=(f' with the remark: "{comment}"' if comment else ''),
    )
    try:
        subject = subject_t.format(**fields)
        body = body_t.format(**fields)
    except Exception:
        subject, body = 'Portal update', f'Request {req.ref_display} updated.'
    app.logger.info('[notify:%s] %s -> %s', event, subject, recipient.name)
    return send_email(recipient.email, subject, body)


def generate_reference(form_type):
    """Temporary unique reference used while a request is still a draft.

    The official, sequential form number is allocated on submit
    (see allocate_reference), so each category starts at 0001.
    """
    return 'DRAFT-' + uuid.uuid4().hex[:8].upper()


_reference_lock = threading.Lock()


def allocate_reference(req):
    """Assign the next per-category form number, e.g. LGP-0001.

    The number is derived from the database (max serial for that category + 1),
    so every category has its own series starting at 0001.
    """
    prefix = REF_PREFIX.get(req.form_type, 'REQ')
    with _reference_lock:
        current = (db.session.query(func.max(Request.serial_no))
                   .filter(Request.form_type == req.form_type).scalar())
        nxt = (current or 0) + 1
        req.serial_no = nxt
        req.reference_no = f'{prefix}-{nxt:04d}'
        return req.reference_no


@app.template_filter('fmtdate')
def fmtdate(value):
    """Render a date / datetime / ISO string as e.g. 16-Oct-2026."""
    if not value:
        return ''
    if isinstance(value, datetime):
        return value.strftime('%d-%b-%Y')
    s = str(value)
    for f in ('%Y-%m-%d', '%d-%m-%Y', '%d/%m/%Y'):
        try:
            return datetime.strptime(s, f).strftime('%d-%b-%Y')
        except Exception:
            continue
    return s


# ------------------------------------------------------------------
# Authentication (pluggable: local / ldap / sso)
# ------------------------------------------------------------------
def _admin_usernames():
    raw = os.environ.get('ADMIN_USERS', '')
    return {u.strip().lower() for u in raw.split(',') if u.strip()}


def provision_user(username, info=None):
    """Create/refresh a local User record from an AD / SSO lookup."""
    info = info or {}
    username = (username or '').strip()
    u = User.query.filter_by(username=username).first()
    created = False
    if not u:
        u = User(username=username)
        db.session.add(u)
        created = True
    if info.get('email'):
        u.email = info['email']
    if info.get('display_name'):
        u.display_name = info['display_name']
    if info.get('employee_id'):
        u.employee_id = info['employee_id']
    if info.get('department') is not None:
        u.department = info['department']
    if info.get('tier'):
        u.tier = info['tier']
    # admin rights from configured list
    if username.lower() in _admin_usernames():
        u.role = 'admin'
    elif created:
        u.role = 'employee'
    if created:
        u.role = 'admin' if username.lower() in _admin_usernames() else 'employee'
        if not u.tier:
            u.tier = os.environ.get('DEFAULT_TIER', 'T1')
    # Security Console rights from the configured list. Only ever grants, so a
    # flag given through the Admin Panel is never revoked by a later login.
    if username.lower() in SECURITY_USERS:
        u.is_security = True
    db.session.commit()
    return u


def ldap_authenticate(username, password):
    """Validate username/password against Active Directory. Returns (info|None, error|None)."""
    if not password:
        return None, 'empty password'
    try:
        import ldap3
    except Exception:
        return None, 'ldap3 is not installed (pip install ldap3)'

    server_uri = os.environ.get('LDAP_SERVER')
    if not server_uri:
        return None, 'LDAP_SERVER is not configured'

    domain = os.environ.get('LDAP_DOMAIN', '')
    user_format = os.environ.get('LDAP_USER_FORMAT', '{username}')
    bind_user = user_format.format(username=username, domain=domain)

    info = {'username': username, 'email': None, 'display_name': None,
            'employee_id': None, 'department': None, 'tier': None}
    try:
        server = ldap3.Server(server_uri, get_info=ldap3.ALL, connect_timeout=8)
        conn = ldap3.Connection(server, user=bind_user, password=password,
                                authentication=ldap3.SIMPLE, auto_bind=True)
    except Exception as e:
        return None, f'bind failed: {e}'

    base_dn = os.environ.get('LDAP_BASE_DN', '')
    search_filter = os.environ.get('LDAP_FILTER', '(sAMAccountName={username})').format(username=username)
    if base_dn:
        try:
            attrs = ['mail', 'displayName', 'department', 'employeeID', 'title',
                     'extensionAttribute1', 'extensionAttribute2']
            conn.search(base_dn, search_filter, attributes=attrs)
            if conn.entries:
                e = conn.entries[0]
                def av(a):
                    try:
                        v = e[a].value
                        return v if v else None
                    except Exception:
                        return None
                info['email'] = av('mail')
                info['display_name'] = av('displayName')
                info['employee_id'] = av('employeeID')
                info['department'] = av('department')
                # Tier can be supplied through an AD attribute (default extensionAttribute1)
                tier_attr = os.environ.get('LDAP_TIER_ATTR', 'extensionAttribute1')
                info['tier'] = av(tier_attr)
        except Exception:
            pass
    try:
        conn.unbind()
    except Exception:
        pass
    return info, None


def start_session(user):
    session['user_id'] = user.id
    session['username'] = user.username
    session['role'] = user.role


# ------------------------------------------------------------------
# Decorators
# ------------------------------------------------------------------
def login_required(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if 'user_id' not in session:
            flash('Please log in.', 'warning')
            return redirect(url_for('login'))
        return f(*args, **kwargs)
    return wrapper


def role_required(*roles):
    def decorator(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            if 'user_id' not in session:
                flash('Please log in.', 'warning')
                return redirect(url_for('login'))
            user = db.session.get(User, session['user_id'])
            if not user or user.role not in roles:
                flash('You are not authorized to access this page.', 'danger')
                return redirect(url_for('dashboard'))
            return f(*args, **kwargs)
        return wrapper
    return decorator


def approver_required(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if 'user_id' not in session:
            flash('Please log in.', 'warning')
            return redirect(url_for('login'))
        user = db.session.get(User, session['user_id'])
        if not can_approve(user):
            flash('You do not have approval rights (Tier %d+ required).' % APPROVER_MIN_TIER, 'danger')
            return redirect(url_for('dashboard'))
        return f(*args, **kwargs)
    return wrapper


def security_required(f):
    """Allows admins and users granted Security Console access."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        if 'user_id' not in session:
            flash('Please log in.', 'warning')
            return redirect(url_for('login'))
        user = db.session.get(User, session['user_id'])
        if not user or not user.can_verify:
            flash('The Security Console is restricted to the security team.', 'danger')
            return redirect(url_for('dashboard'))
        return f(*args, **kwargs)
    return wrapper


# ------------------------------------------------------------------
# Global template context (user + labels + notification badge)
# ------------------------------------------------------------------
@app.context_processor
def inject_globals():
    user = None
    pending = 0
    if session.get('user_id'):
        user = db.session.get(User, session['user_id'])
        if can_approve(user):
            pending = Request.query.filter_by(approver_id=user.id,
                                              status='pending_authority').count()
    return dict(user=user, role_labels=ROLE_LABELS, form_labels=FORM_LABELS,
                status_labels=STATUS_LABELS, pending_count=pending,
                can_approve=can_approve, auth_mode=AUTH_MODE,
                approver_min_tier=APPROVER_MIN_TIER,
                can_verify=(user.can_verify if user else False),
                enable_admin_panel=ENABLE_ADMIN_PANEL,
                notify_backend=NOTIFY_BACKEND, email_enabled=EMAIL_ENABLED,
                portal_name=PORTAL_NAME, portal_short=PORTAL_SHORT,
                org_name=ORG_NAME, org_site=ORG_SITE, logo_file=LOGO_FILE,
                org_short=ORG_SHORT, site_title=SITE_TITLE,
                asset_version=ASSET_VERSION)


# ------------------------------------------------------------------
# Routes
# ------------------------------------------------------------------
@app.route('/')
def index():
    if 'user_id' in session:
        return redirect(url_for('dashboard'))
    return redirect(url_for('login'))


@app.route('/favicon.ico')
def favicon():
    return redirect(url_for('static', filename=LOGO_FILE))


@app.route('/login', methods=['GET', 'POST'])
def login():
    # ---- Windows SSO: trust the identity supplied by IIS / reverse proxy ----
    if AUTH_MODE == 'sso':
        remote = (request.environ.get('REMOTE_USER')
                  or request.headers.get('X-Remote-User')
                  or request.headers.get('X-Forwarded-User'))
        if remote:
            username = remote.split('\\')[-1].split('@')[0].strip()
            u = provision_user(username, {'display_name': remote})
            if u.is_active:
                start_session(u)
                return redirect(url_for('dashboard'))
            flash('Your account is inactive. Contact the administrator.', 'danger')
        return render_template('login.html', sso_pending=True)

    if request.method == 'POST':
        username = request.form.get('username', '').strip()
        password = request.form.get('password', '')

        if AUTH_MODE == 'ldap':
            info, err = ldap_authenticate(username, password)
            if not info:
                flash(f'Active Directory sign-in failed. {err or ""}'.strip(), 'danger')
                return render_template('login.html')
            u = provision_user(username, info)
        else:  # local
            u = User.query.filter_by(username=username).first()
            if not (u and u.check_password(password)):
                flash('Invalid credentials.', 'danger')
                return render_template('login.html')

        if not u.is_active:
            flash('Your account is inactive. Contact the administrator.', 'danger')
            return render_template('login.html')

        start_session(u)
        flash(f'Welcome back, {u.name}!', 'success')
        return redirect(url_for('dashboard'))

    return render_template('login.html')


@app.route('/logout')
def logout():
    session.clear()
    flash('Logged out successfully.', 'info')
    return redirect(url_for('login'))


# --------------------------------------------------------------- Dashboard
@app.route('/dashboard')
@login_required
def dashboard():
    user = db.session.get(User, session['user_id'])

    if user.role == 'admin':
        return redirect(url_for('admin'))
    if user.is_security:
        # A security officer's home is the console (the registry of permissions).
        return redirect(url_for('security'))

    my_requests = (Request.query.filter_by(user_id=user.id)
                   .order_by(Request.updated_at.desc()).all())
    pending = []
    if can_approve(user):
        pending = (Request.query.filter_by(approver_id=user.id, status='pending_authority')
                   .order_by(Request.submitted_at.asc()).all())
    return render_template('dashboard.html', user=user,
                           requests=my_requests, pending=pending)


# --------------------------------------------------------------- Select form
@app.route('/select-form', methods=['GET', 'POST'])
@login_required
def select_form():
    if request.method == 'POST':
        form_type = request.form.get('form_type')
        if form_type not in FORM_CONFIG:
            flash('Invalid form type.', 'danger')
            return redirect(url_for('select_form'))
        ref = generate_reference(form_type)
        req = Request(reference_no=ref, form_type=form_type,
                      user_id=session['user_id'], status='draft',
                      current_step='draft', submitted_at=None,
                      form_data=json.dumps({}))
        db.session.add(req)
        db.session.commit()
        flash(f'Started {FORM_CONFIG[form_type]["title"]} form.', 'success')
        return redirect(url_for('fill_form', request_id=req.id))
    return render_template('select_form.html', form_config=FORM_CONFIG)


# --------------------------------------------------------------- Fill form
@app.route('/form/<int:request_id>', methods=['GET', 'POST'])
@login_required
def fill_form(request_id):
    req = Request.query.get_or_404(request_id)
    user = db.session.get(User, session['user_id'])
    if req.user_id != user.id:
        flash('Not authorized.', 'danger')
        return redirect(url_for('dashboard'))
    if req.form_type not in FORM_CONFIG:
        flash('Invalid form.', 'danger')
        return redirect(url_for('dashboard'))
    cfg = FORM_CONFIG[req.form_type]

    # Only drafts and DH-returned requests can be edited / (re)submitted.
    if not req.is_editable:
        flash('This request has been submitted and can no longer be edited.', 'warning')
        return redirect(url_for('view_request', request_id=req.id))

    form_data = json.loads(req.form_data or '{}')
    approvers = approver_candidates(exclude_id=user.id)

    if request.method == 'POST':
        action = request.form.get('action', 'save')

        data = {k: v for k, v in request.form.items() if k not in ('action', 'approver_id')}
        req.form_data = json.dumps(data)
        req.updated_at = datetime.utcnow()

        if action == 'submit':
            approver_id = request.form.get('approver_id', '')
            approver = db.session.get(User, int(approver_id)) if approver_id.isdigit() else None
            if not approver or not can_approve(approver):
                db.session.commit()
                flash('Please choose your approver (Tier %d or above) before submitting.' % APPROVER_MIN_TIER, 'danger')
                return redirect(url_for('fill_form', request_id=req.id))

            was_returned = (req.status == 'returned')
            if req.serial_no is None:
                allocate_reference(req)          # official number: LGP-0001, EMP-0001, ...

            req.approver_id = approver.id
            req.submitted_at = datetime.utcnow()
            req.updated_at = datetime.utcnow()
            req.decision_at = None
            req.last_comment = None
            req.status = 'pending_authority'
            req.current_step = 'pending_authority'

            # (re)create the single approval step for this submission
            ApprovalStep.query.filter_by(request_id=req.id).delete()
            db.session.add(ApprovalStep(request_id=req.id, step_name='pending_authority',
                                        step_order=1, role_required='authority',
                                        action='pending'))
            db.session.commit()

            event = 'resubmitted' if was_returned else 'submitted'
            log_audit(req.id, session['user_id'], event,
                      f"{cfg['title']} {req.ref_display} sent to {approver.name}")
            notify(event, req, actor=user)
            flash(f"{'Resubmitted' if was_returned else 'Submitted'} successfully. "
                  f"Sent to {approver.name} for DH approval.", 'success')
            return redirect(url_for('my_requests'))

        db.session.commit()
        flash('Draft saved. You can continue later from My Requests.', 'info')
        return redirect(url_for('my_requests'))

    return render_template('fill_form.html', req=req, cfg=cfg,
                           form_data=form_data, approvers=approvers)


# --------------------------------------------------------------- Delete draft
@app.route('/form/<int:request_id>/delete', methods=['POST'])
@login_required
def delete_draft(request_id):
    req = Request.query.get_or_404(request_id)
    if req.user_id != session['user_id']:
        flash('Not authorized.', 'danger')
        return redirect(url_for('my_requests'))
    if req.status not in ('draft', 'returned'):
        flash('Only drafts or returned requests can be deleted.', 'warning')
        return redirect(url_for('my_requests'))
    db.session.delete(req)
    db.session.commit()
    flash('Request deleted.', 'info')
    return redirect(url_for('my_requests'))


# --------------------------------------------------------------- My requests
@app.route('/my-requests')
@login_required
def my_requests():
    user = db.session.get(User, session['user_id'])
    requests = (Request.query.filter_by(user_id=user.id)
                .order_by(Request.updated_at.desc()).all())
    return render_template('my_requests.html', user=user, requests=requests)


@app.route('/export/my-requests.xlsx')
@login_required
def export_my_requests():
    """Download the signed-in user's own permissions as a spreadsheet."""
    user = db.session.get(User, session['user_id'])
    reqs = (Request.query.filter_by(user_id=user.id)
            .order_by(Request.updated_at.desc()).all())
    sheets = [_summary_sheet(reqs),
              ('My permissions', EXPORT_HEADERS, [export_row(r) for r in reqs])]
    return _xlsx_response(f'my-permissions-{date.today():%Y%m%d}.xlsx', sheets)


@app.route('/export/employee/<int:user_id>.xlsx')
@security_required
def export_employee(user_id):
    """Download one employee's full access record as a spreadsheet."""
    emp = User.query.get_or_404(user_id)
    reqs = (Request.query.filter_by(user_id=emp.id)
            .order_by(Request.updated_at.desc()).all())
    safe = re.sub(r'[^A-Za-z0-9]+', '-', emp.name).strip('-') or f'user{emp.id}'
    sheets = [_summary_sheet(reqs),
              (safe[:31], EXPORT_HEADERS, [export_row(r) for r in reqs])]
    return _xlsx_response(f'{safe}-{date.today():%Y%m%d}.xlsx', sheets)


@app.route('/export/requests.xlsx')
@security_required
def export_requests():
    """Download every permission on record (security / admin only).

    Optional filters: ``category``, ``status``, ``validity``
    (valid | expiring | expired). The workbook has a Summary sheet and one
    sheet per category on top of the flat list.
    """
    category = (request.args.get('category') or '').strip()
    status = (request.args.get('status') or '').strip()
    validity = (request.args.get('validity') or '').strip()

    q = Request.query
    if category in FORM_CONFIG:
        q = q.filter(Request.form_type == category)
    if status in STATUS_LABELS:
        q = q.filter(Request.status == status)
    reqs = q.order_by(Request.updated_at.desc()).all()
    if validity in ('valid', 'expiring', 'expired'):
        reqs = [r for r in reqs if (validity_info(r) or {}).get('state') == validity]

    sheets = [_summary_sheet(reqs),
              ('All permissions', EXPORT_HEADERS, [export_row(r) for r in reqs])]
    if not category:
        for ft in FORM_CONFIG:
            rows = [export_row(r) for r in reqs if r.form_type == ft]
            sheets.append((REF_PREFIX.get(ft, ft), EXPORT_HEADERS, rows))
    return _xlsx_response(f'permissions-{date.today():%Y%m%d}.xlsx', sheets)


@app.route('/export/expiry.xlsx')
@security_required
def export_expiry():
    """Download the expired (or expiring) permissions, grouped by category."""
    scope = (request.args.get('scope') or 'expired').strip()
    if scope not in ('expired', 'expiring'):
        scope = 'expired'
    buckets = expiry_buckets(scope)
    sheets = []
    total = sum(b['count'] for b in buckets.values())
    for ft, b in buckets.items():
        rows = [export_row(it['req']) for it in b['items']]
        sheets.append((f'{b["prefix"]} ({b["count"]})', EXPORT_HEADERS, rows))
    if not sheets:
        sheets.append(('No results', EXPORT_HEADERS, []))
    sheets.insert(0, (f'{scope.upper()} summary',
                      ['Category', 'Prefix', f'{scope} count'],
                      [[b['label'], b['prefix'], b['count']] for b in buckets.values()]
                      + [['TOTAL', '', total]]))
    return _xlsx_response(f'{scope}-permissions-{date.today():%Y%m%d}.xlsx', sheets)


@app.route('/security/expiry')
@security_required
def security_expiry():
    """Expiry Report: expired / expiring permissions grouped by category."""
    officer = db.session.get(User, session['user_id'])
    scope = (request.args.get('scope') or 'expired').strip()
    if scope not in ('expired', 'expiring'):
        scope = 'expired'
    buckets = expiry_buckets(scope)
    total = sum(b['count'] for b in buckets.values())
    holder_mails = _expiry_mail_holders(buckets, scope)
    return render_template(
        'expiry_report.html', officer=officer, scope=scope, buckets=buckets,
        total=total, previews=_expiry_mail_summary(buckets, scope),
        holder_count=len(holder_mails), warning_days=EXPIRY_WARN_DAYS,
        recipients=expiry_recipients(),
        expired_count=sum(b['count'] for b in expiry_buckets('expired').values()),
        expiring_count=sum(b['count'] for b in expiry_buckets('expiring').values()),
        email_enabled=EMAIL_ENABLED)


@app.route('/security/expiry/notify', methods=['POST'])
@security_required
def security_expiry_notify():
    """Email the expiry report: per-category summary, or a notice per holder."""
    scope = request.form.get('scope', 'expired')
    if scope not in ('expired', 'expiring'):
        scope = 'expired'
    mode = request.form.get('mode', 'summary')
    officer = db.session.get(User, session['user_id'])
    buckets = expiry_buckets(scope)

    if not buckets:
        flash(f'Nothing is {scope} right now — no email sent.', 'info')
        return redirect(url_for('security_expiry', scope=scope))

    sent = failed = 0
    if mode == 'holders':
        for _uid, (body, holder) in _expiry_mail_holders(buckets, scope).items():
            subject = f'Your permission(s) are {scope} — action needed'
            if EMAIL_ENABLED and holder.email:
                if send_email(holder.email, subject, body):
                    sent += 1
                else:
                    failed += 1
            else:
                failed += 1
                app.logger.info('[expiry:holders] would email %s — %s', holder.email, subject)
        log_audit(None, officer.id, 'expiry_notify',
                  f'{scope}: holders — {sent} sent, {failed} skipped')
    else:
        subject_of = {ft: f'[Expiry] {b["label"]} — {b["count"]} {scope}'
                      for ft, b in buckets.items()}
        tos = expiry_recipients()
        for ft, body in _expiry_mail_summary(buckets, scope).items():
            subject = subject_of[ft]
            delivered = False
            if EMAIL_ENABLED:
                for to in tos:
                    if send_email(to, subject, body):
                        delivered = True
            if delivered:
                sent += 1
            else:
                failed += 1
                app.logger.info('[expiry:summary] would email %s — %s', tos, subject)
        log_audit(None, officer.id, 'expiry_notify',
                  f'{scope}: per-category summary — {sent} categories sent, {failed} not sent')
    db.session.commit()

    if sent:
        flash(f'{sent} expiry email(s) sent' + (f', {failed} skipped (no address or SMTP off).'
                                                if failed else '.'), 'success')
    else:
        flash(f'Email backend is off — {failed} expiry digest(s) were prepared but not sent. '
              'Set NOTIFY_BACKEND=email and SMTP_* in .env to enable sending. '
              'The exact messages are shown in the previews below.', 'warning')
    return redirect(url_for('security_expiry', scope=scope))


# --------------------------------------------------------------- Approval tray
@app.route('/approval-queue')
@approver_required
def approval_queue():
    user = db.session.get(User, session['user_id'])
    # only requests explicitly assigned to me (the initiator chose me)
    pending = (Request.query.filter_by(approver_id=user.id, status='pending_authority')
               .order_by(Request.submitted_at.asc()).all())
    return render_template('approval_queue.html', user=user, requests=pending)


# --------------------------------------------------------------- View request
@app.route('/request/<int:request_id>')
@login_required
def view_request(request_id):
    req = Request.query.get_or_404(request_id)
    user = db.session.get(User, session['user_id'])
    is_owner = req.user_id == user.id
    is_approver = req.approver_id == user.id
    if not (is_owner or is_approver or user.role == 'admin' or user.is_security):
        flash('Not authorized.', 'danger')
        return redirect(url_for('dashboard'))

    form_data = json.loads(req.form_data or '{}')
    top_fields = {}
    personnel_rows = {}
    for k, v in form_data.items():
        if k.startswith('row_'):
            parts = k.split('_')
            idx = parts[1]
            fname = '_'.join(parts[2:])
            personnel_rows.setdefault(idx, {})[fname] = v
        else:
            top_fields[k] = v

    steps = (ApprovalStep.query.filter_by(request_id=req.id)
             .order_by(ApprovalStep.step_order).all())
    audits = (AuditLog.query.filter_by(request_id=req.id)
              .order_by(AuditLog.created_at.desc()).all())
    cfg = FORM_CONFIG.get(req.form_type, {})

    can_act = (req.status == 'pending_authority'
               and (is_approver or user.role == 'admin'))
    can_edit = (is_owner and req.is_editable)

    return render_template('view_request.html', req=req, cfg=cfg,
                           top_fields=top_fields, personnel_rows=personnel_rows,
                           steps=steps, audits=audits, can_act=can_act,
                           can_edit=can_edit, is_owner=is_owner)


# --------------------------------------------------------------- Printable filled form
@app.route('/request/<int:request_id>/document')
@login_required
def request_document(request_id):
    """Reproduce the original paper form, filled with the saved data.

    This is the document the request 'converts into' once the approval
    process is complete. It can be printed or saved as PDF from the browser.
    """
    req = Request.query.get_or_404(request_id)
    user = db.session.get(User, session['user_id'])
    if not (req.user_id == user.id or req.approver_id == user.id
            or user.role == 'admin' or user.is_security):
        flash('Not authorized.', 'danger')
        return redirect(url_for('dashboard'))

    d = json.loads(req.form_data or '{}')
    rows = []
    for i in range(5):
        rows.append({k: d.get(f'row_{i}_{k}', '') for k in
                     ('name', 'ps_no', 'cadre', 'dh', 'landline',
                      'device', 'make', 'model', 'validity')})
    cfg = FORM_CONFIG.get(req.form_type, {})
    step = ApprovalStep.query.filter_by(request_id=req.id).first()
    return render_template('document.html', req=req, cfg=cfg, d=d, rows=rows,
                           step=step, generated=datetime.utcnow())


# --------------------------------------------------------------- Act on request
@app.route('/request/<int:request_id>/action', methods=['POST'])
@login_required
def request_action(request_id):
    req = Request.query.get_or_404(request_id)
    actor = db.session.get(User, session['user_id'])
    action = request.form.get('action')
    comments = request.form.get('comments', '').strip()

    if req.status != 'pending_authority' or (req.approver_id != actor.id and actor.role != 'admin'):
        flash('This request is not awaiting your action.', 'warning')
        return redirect(url_for('view_request', request_id=req.id))

    if action in ('return', 'reject') and not comments:
        flash('Please add a remark so the initiator knows what to change.', 'warning')
        return redirect(url_for('view_request', request_id=req.id))

    aps = ApprovalStep.query.filter_by(request_id=req.id, step_name='pending_authority').first()
    if aps:
        aps.actor_id = actor.id
        aps.comments = comments
        aps.action_at = datetime.utcnow()

    if action == 'approve':
        req.status = 'approved'
        req.current_step = 'completed'
        req.last_comment = comments
        if aps:
            aps.action = 'approved'
        flash('Request approved. The initiator can now see the approval.', 'success')
    elif action == 'reject':
        req.status = 'rejected'
        req.current_step = 'rejected'
        req.admin_comments = comments
        req.last_comment = comments
        if aps:
            aps.action = 'rejected'
        flash('Request rejected.', 'danger')
    elif action == 'return':
        req.status = 'returned'
        req.current_step = 'returned'
        req.last_comment = comments
        if aps:
            aps.action = 'returned'
        flash('Request returned to the initiator for corrections.', 'warning')
    else:
        flash('Unknown action.', 'warning')
        return redirect(url_for('view_request', request_id=req.id))

    req.decision_at = datetime.utcnow()
    db.session.commit()
    log_audit(req.id, actor.id, action, comments)
    notify(action, req, actor=actor, comment=comments)
    back = 'admin' if actor.role == 'admin' else 'approval_queue'
    return redirect(url_for(back))


# --------------------------------------------------------------- Security console
@app.route('/security')
@security_required
def security():
    """Security team: the registry of every issued permission + employee search."""
    officer = db.session.get(User, session['user_id'])
    q = (request.args.get('q') or '').strip()
    status = (request.args.get('status') or 'all').strip()

    # ---- employee search ----
    results = []
    counts = {}
    if q:
        like = f'%{q}%'
        results = (User.query.filter(or_(
            User.username.ilike(like),
            User.display_name.ilike(like),
            User.employee_id.ilike(like),
            User.department.ilike(like),
            User.email.ilike(like))
        ).order_by(User.display_name, User.username).limit(40).all())

        ids = [u.id for u in results]
        if ids:
            rows = (db.session.query(Request.user_id, Request.form_type,
                                     Request.status, func.count())
                    .filter(Request.user_id.in_(ids))
                    .group_by(Request.user_id, Request.form_type, Request.status).all())
            for uid, ft, st, n in rows:
                c = counts.setdefault(uid, {'laptop': 0, 'mobile': 0, 'pending': 0})
                if st == 'approved':
                    c['laptop' if ft == 'laptop_gate_pass' else 'mobile'] += n
                elif st == 'pending_authority':
                    c['pending'] += n

    # ---- full permission registry (every employee, every pass/permission) ----
    counts_by_status = dict(db.session.query(Request.status, func.count())
                            .group_by(Request.status).all())
    total_all = sum(counts_by_status.values())
    reg_q = Request.query
    if status in STATUS_LABELS:
        reg_q = reg_q.filter(Request.status == status)
    registry = reg_q.order_by(Request.updated_at.desc()).limit(300).all()
    registry_data = {r.id: json.loads(r.form_data or '{}') for r in registry}

    # ---- validity & expiry countdown (starts on the DH approval date) ----
    vfilter = (request.args.get('validity') or 'all').strip()
    validities = []
    vcounts = {'valid': 0, 'expiring': 0, 'expired': 0}
    approved = (Request.query.filter_by(status='approved')
                .order_by(Request.decision_at.asc()).all())
    for r in approved:
        v = validity_info(r)
        if not v:
            continue
        vcounts[v['state']] += 1
        d = json.loads(r.form_data or '{}')
        validities.append({'req': r, 'v': v,
                           'duration': d.get('row_0_validity') or d.get('valid_upto') or '—'})
    validities.sort(key=lambda x: x['v']['end'])
    if vfilter in vcounts:
        validities = [x for x in validities if x['v']['state'] == vfilter]
    vtotal = vcounts['valid'] + vcounts['expiring'] + vcounts['expired']

    recent = AccessCheck.query.order_by(AccessCheck.created_at.desc()).limit(12).all()
    expired_buckets = expiry_buckets('expired')
    expiring_buckets = expiry_buckets('expiring')
    return render_template('security.html', officer=officer, q=q, results=results,
                           counts=counts, recent=recent, registry=registry,
                           registry_data=registry_data, status=status,
                           counts_by_status=counts_by_status, total_all=total_all,
                           validities=validities, vfilter=vfilter, vcounts=vcounts,
                           vtotal=vtotal, expired_buckets=expired_buckets,
                           expiring_buckets=expiring_buckets,
                           warning_days=EXPIRY_WARN_DAYS, email_enabled=EMAIL_ENABLED)


@app.route('/security/employee/<int:user_id>')
@security_required
def security_employee(user_id):
    """Full access record for one employee (laptop passes + mobile permissions)."""
    officer = db.session.get(User, session['user_id'])
    emp = User.query.get_or_404(user_id)

    reqs = (Request.query.filter_by(user_id=emp.id)
            .order_by(Request.updated_at.desc()).all())
    laptop, mobile = split_access(reqs)

    # Record the lookup: gives the security team a traceable session of who
    # checked whom, at what time.
    db.session.add(AccessCheck(officer_id=officer.id, employee_id=emp.id, outcome='viewed'))
    db.session.commit()

    checks = (AccessCheck.query.filter_by(employee_id=emp.id)
              .order_by(AccessCheck.created_at.desc()).limit(20).all())
    form_data = {r.id: json.loads(r.form_data or '{}') for r in reqs}
    return render_template('security_employee.html', emp=emp, reqs=reqs,
                           laptop=laptop, mobile=mobile, checks=checks,
                           form_data=form_data,
                           status_labels=STATUS_LABELS, form_labels=FORM_LABELS)


@app.route('/security/employee/<int:user_id>/check', methods=['POST'])
@security_required
def security_check(user_id):
    """Record a gate verification outcome for an employee."""
    officer = db.session.get(User, session['user_id'])
    emp = User.query.get_or_404(user_id)
    outcome = request.form.get('outcome', 'cleared')
    if outcome not in ('cleared', 'flagged'):
        outcome = 'cleared'
    note = request.form.get('note', '').strip()
    db.session.add(AccessCheck(officer_id=officer.id, employee_id=emp.id,
                               outcome=outcome, note=note))
    db.session.commit()
    log_audit(None, officer.id, 'security_check',
              f'{outcome} — {emp.name}' + (f' ({note})' if note else ''))
    flash(f'Verification recorded for {emp.name}.', 'success')
    return redirect(url_for('security_employee', user_id=emp.id))


# --------------------------------------------------------------- Admin
@app.route('/admin')
@role_required('admin')
def admin():
    if not ENABLE_ADMIN_PANEL:
        flash('The Admin Panel is switched off on this deployment.', 'info')
        me = db.session.get(User, session['user_id'])
        return redirect(url_for('security') if me.can_verify else url_for('dashboard'))
    uq = (request.args.get('uq') or '').strip()
    q_users = User.query
    if uq:
        like = f'%{uq}%'
        q_users = q_users.filter(or_(User.username.ilike(like),
                                     User.display_name.ilike(like),
                                     User.employee_id.ilike(like),
                                     User.department.ilike(like),
                                     User.email.ilike(like)))
    users = q_users.order_by(User.role, User.username).all()
    total_users = User.query.count()
    security_count = User.query.filter_by(is_security=True).count()
    all_requests = Request.query.order_by(Request.updated_at.desc()).all()
    return render_template('admin.html', users=users, requests=all_requests, uq=uq,
                           total_users=total_users, security_count=security_count,
                           ldap_configured=bool(os.environ.get('LDAP_SERVER')),
                           smtp_configured=bool(SMTP_HOST))

@app.route('/admin/user/<int:user_id>/toggle', methods=['POST'])
@role_required('admin')
def admin_toggle_user(user_id):
    u = User.query.get_or_404(user_id)
    if u.id == session['user_id']:
        flash('Cannot deactivate yourself.', 'warning')
        return redirect(url_for('admin'))
    u.is_active = not u.is_active
    db.session.commit()
    flash(f'User {u.username} {"activated" if u.is_active else "deactivated"}.', 'info')
    return redirect(url_for('admin') + '#users')


@app.route('/admin/user/<int:user_id>/security', methods=['POST'])
@role_required('admin')
def admin_toggle_security(user_id):
    """Grant / revoke Security Console access (the security team's session)."""
    u = User.query.get_or_404(user_id)
    u.is_security = not u.is_security
    db.session.commit()
    flash('Security Console access '
          + ('granted to ' if u.is_security else 'revoked from ')
          + f'{u.username}.', 'info')
    return redirect(url_for('admin') + '#users')


# ------------------------------------------------------------------
# Init DB on first run
# ------------------------------------------------------------------
def ensure_schema():
    """Create tables and add any columns introduced by newer versions.

    Keeps an existing database usable after an upgrade (portable in-place
    migration) instead of forcing a wipe.
    """
    db.create_all()
    additions = {
        'request': {
            'serial_no': 'ALTER TABLE request ADD COLUMN serial_no INTEGER',
            'last_comment': 'ALTER TABLE request ADD COLUMN last_comment TEXT',
        },
        'user': {
            'is_security': 'ALTER TABLE user ADD COLUMN is_security BOOLEAN DEFAULT 0',
        },
    }
    for table, wanted in additions.items():
        try:
            existing = {c['name'] for c in db.inspect(db.engine).get_columns(table)}
        except Exception:
            continue
        for col, stmt in wanted.items():
            if col not in existing:
                try:
                    with db.engine.begin() as conn:
                        conn.execute(text(stmt))
                    app.logger.info('schema: added column %s.%s', table, col)
                except Exception as exc:
                    app.logger.warning('schema upgrade failed for %s.%s: %s', table, col, exc)


with app.app_context():
    ensure_schema()


def _port_in_use(port, host='127.0.0.1'):
    """True when something is already listening on this port."""
    import socket
    s = socket.socket()
    s.settimeout(1)
    try:
        return s.connect_ex((host, port)) == 0
    finally:
        s.close()


if __name__ == '__main__':
    port = int(os.environ.get('PORT', '5000') or 5000)
    # Debug OFF by default so the portal is safe to run on a server.
    # Set FLASK_DEBUG=1 in .env for auto-reload while developing.
    debug = (os.environ.get('FLASK_DEBUG', '0') or '0') == '1'
    # Reload templates from disk when developing (ignored in production).
    app.config['TEMPLATES_AUTO_RELOAD'] = debug

    if _port_in_use(port):
        bar = '=' * 62
        print('\n' + bar)
        print('  Port %d is ALREADY IN USE on this PC.' % port)
        print(bar)
        print('  Most likely this portal is already running in another window.')
        print('  In that case just open your browser at:')
        print('      http://localhost:%d' % port)
        print()
        print('  If it is a different program, stop it, or run this copy on')
        print('  another port - open a Command Prompt here and type:')
        print('      set PORT=5001')
        print('      start_windows.bat')
        print(bar + '\n')
        try:
            input('Press Enter to close this window...')
        except Exception:
            pass
        raise SystemExit(1)

    print('\n  Portal starting on http://localhost:%d' % port)
    print('  KEEP THIS WINDOW OPEN. Press CTRL+C only to stop the server.\n')
    app.run(debug=debug, host='0.0.0.0', port=port)
