"""
Corporate Admin Services Portal - formal e-mail notifications.

Every in-app notification (request submitted / approved / rejected, stationery, Laptop & Mobile forms ...) is
also queued here as a formal e-mail to the person concerned. Requests never wait for the mail server: mails are
written to the `mail_outbox` table inside the same transaction and a background worker delivers them through
the SMTP relay, retrying with a growing delay when the relay is unreachable.

Settings (see .env / DEPLOYMENT_GUIDE.md):
  SMTP_ENABLED, SMTP_HOST, SMTP_PORT, SMTP_USE_TLS, SMTP_USER, SMTP_PASSWORD, SMTP_FROM
  PORTAL_URL           address used for the "Open in portal" button
  MAIL_REDIRECT_TO     send EVERY mail to this address instead (use while testing)
  MAIL_DISABLED_EVENTS comma separated notification types that must not be mailed
"""

import html as _html
import logging
import os
import smtplib
import ssl
import threading
import time
from datetime import datetime, timedelta
from email.header import Header
from email.mime.image import MIMEImage
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.utils import formataddr, formatdate, make_msgid

from portal import email_service

log = logging.getLogger('portal')

SENDER_NAME = 'SSC Admin Services Portal'
LOGO_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static', 'assets', 'lt_logo_white.png')
LOGO_CID = 'ltlogo'
MAX_ATTEMPTS = 6
RETRY_MINUTES = (1, 5, 15, 60, 180, 360)   # delay after the 1st, 2nd ... failed attempt
BATCH = 25
SCHEDULE_EVERY = 600                       # seconds between reminder / escalation scans
ESCALATE_AFTER_HOURS = 48

TABLES = """
CREATE TABLE IF NOT EXISTS mail_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    request_id INTEGER,
    event TEXT NOT NULL,
    to_addr TEXT NOT NULL,
    subject TEXT NOT NULL,
    body_text TEXT NOT NULL,
    body_html TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING',      -- PENDING, SENT, FAILED
    attempts INTEGER NOT NULL DEFAULT 0,
    next_try TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_mail_outbox_due ON mail_outbox (status, next_try);
CREATE TABLE IF NOT EXISTS mail_marks (
    mark TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);
"""


def logo_bytes():
    """The white L&T mark shown in the mail header (None when the file is missing: the mail still works)."""
    try:
        with open(LOGO_PATH, 'rb') as handle:
            return handle.read()
    except OSError:
        return None


# Colour of the status banner under the greeting: (background, border, text colour, symbol)
TONES = {
    'good': ('#E8F5EC', '#A9D9B8', '#1E7B34', '&#10004;'),
    'bad': ('#FDECEC', '#F2B8B8', '#B42318', '&#10006;'),
    'action': ('#FFF6E0', '#F0D58C', '#8A5A00', '&#9888;'),
    'info': ('#EAF3FB', '#B9D3EA', '#1B4F82', '&#9432;'),
}
EVENT_TONE = {
    'REQUEST_APPROVED': 'good', 'REQUEST_COMPLETED': 'good', 'STATIONERY_COMPLETED': 'good', 'STATIONERY_ISSUED': 'good',
    'REQUEST_REJECTED': 'bad', 'REQUEST_CANCELLED': 'bad', 'STATIONERY_REJECTED': 'bad',
    'NEW_INCOMING_REQUEST': 'action', 'NEW_STATIONERY_REQUEST': 'action', 'RETURNED_FOR_CORRECTION': 'action',
    'TASK_ASSIGNED': 'action', 'PENDING_ESCALATION': 'action', 'REVISE_REQUEST': 'action',
    'REQUEST_ASSIGNED': 'info',
}


def init_tables(conn):
    conn.executescript(TABLES)
    try:                                        # letters to a team can carry Cc addresses; to_addr may hold several To addresses
        conn.execute("ALTER TABLE mail_outbox ADD COLUMN cc_addr TEXT")
    except Exception:
        pass
    conn.commit()


# ----------------------------------------------------------------------------------------------
# What each notification type looks like as a letter: (subject keyword, heading, opening sentence)
# ----------------------------------------------------------------------------------------------
EVENTS = {
    'REQUEST_SUBMITTED': ('Acknowledgement', 'Request Received',
                          'This is to acknowledge that your request has been received and is awaiting review by the Administration team.'),
    'NEW_INCOMING_REQUEST': ('Action Required', 'Approval Required',
                             'A new request has been submitted and requires your review. Kindly take appropriate action at your earliest convenience.'),
    'REQUEST_APPROVED': ('Approved', 'Request Approved',
                         'We are pleased to inform you that your request has been approved.'),
    'REQUEST_REJECTED': ('Update', 'Request Not Approved',
                         'We regret to inform you that your request could not be approved.'),
    'RETURNED_FOR_CORRECTION': ('Action Required', 'Request Returned for Correction',
                                'Your request has been returned to you. Kindly review the remarks below, make the necessary corrections and resubmit it.'),
    'REVISE_REQUEST': ('Update', 'Booking Revised',
                       'A booking has been modified by the requester and is awaiting your review.'),
    'TASK_ASSIGNED': ('Task Assigned', 'Request Assigned to You',
                      'A request has been assigned to you for fulfilment. Kindly arrange the required services.'),
    'REQUEST_ASSIGNED': ('Update', 'Your Request Has Been Assigned',
                         'Your request has been assigned to a member of the Administration team, who will arrange the required services.'),
    'STATUS_UPDATE': ('Update', 'Request In Progress',
                      'This is to inform you that the status of your request has changed.'),
    'REQUEST_COMPLETED': ('Completed', 'Request Completed',
                          'This is to inform you that your request has been completed.'),
    'REQUEST_CANCELLED': ('Cancelled', 'Request Cancelled',
                          'This is to confirm that the following request has been cancelled.'),
    'STATIONERY_SUBMITTED': ('Acknowledgement', 'Stationery Requirement Received',
                             'This is to acknowledge that your stationery requirement has been submitted for approval.'),
    'NEW_STATIONERY_REQUEST': ('Action Required', 'Stationery Approval Required',
                               'A stationery requirement has been submitted and requires your review.'),
    'STATIONERY_APPROVED': ('Update', 'Stationery Requirement Reviewed',
                            'Your stationery requirement has been reviewed by the Administration team.'),
    'STATIONERY_ISSUED': ('Update', 'Stationery Issued',
                          'Your stationery items are ready for collection.'),
    'STATIONERY_COMPLETED': ('Completed', 'Stationery Requirement Closed',
                             'Your stationery requirement has been fulfilled and closed.'),
    'STATIONERY_REJECTED': ('Update', 'Stationery Requirement Not Approved',
                            'We regret to inform you that your stationery requirement could not be approved.'),
    'DEVICE_FORM': ('Laptop & Mobile Form', 'Laptop & Mobile Form Update',
                    'There is an update on a Laptop & Mobile form.'),
    'BOOKING_REMINDER': ('Reminder', 'Upcoming Booking',
                         'This is a courtesy reminder of the following booking scheduled for tomorrow.'),
    'PENDING_ESCALATION': ('Escalation', 'Requests Awaiting Action',
                           'The following requests have been pending for more than %d hours without a decision.' % ESCALATE_AFTER_HOURS),
}
GENERIC = ('Notification', 'Portal Notification', 'This is to inform you of the following update.')

STATUS_WORDS = {
    'SUBMITTED': 'Submitted', 'UNDER_REVIEW': 'Under review', 'APPROVED': 'Approved', 'ASSIGNED': 'Assigned',
    'IN_PROGRESS': 'In progress', 'COMPLETED': 'Completed', 'REJECTED': 'Rejected', 'CANCELLED': 'Cancelled',
    'RETURNED_FOR_CORRECTION': 'Returned for correction',
}


# ----------------------------------------------------------------------------------------------
# Settings
# ----------------------------------------------------------------------------------------------
def settings(conn):
    cfg = email_service.get_it_notification_config(conn)
    return {
        'enabled': bool(cfg.get('smtp_enabled')) and bool(cfg.get('smtp_host')),
        'host': cfg.get('smtp_host') or '',
        'port': int(cfg.get('smtp_port') or 25),
        'user': cfg.get('smtp_user') or '',
        'password': cfg.get('smtp_password') or os.environ.get('SMTP_PASSWORD', ''),
        'from': cfg.get('smtp_from') or email_service.DEFAULT_SMTP_FROM,
        'tls': bool(cfg.get('smtp_use_tls')) or bool(cfg.get('smtp_user') and (cfg.get('smtp_password') or os.environ.get('SMTP_PASSWORD'))),
    }


def _disabled_events():
    return {e.strip() for e in os.environ.get('MAIL_DISABLED_EVENTS', '').split(',') if e.strip()}


def _portal_url():
    return (os.environ.get('PORTAL_URL') or 'https://localhost:8000').rstrip('/')


# ----------------------------------------------------------------------------------------------
# Writing the letter
# ----------------------------------------------------------------------------------------------
def _pretty_date(value):
    try:
        return datetime.strptime(str(value), '%Y-%m-%d').strftime('%d %B %Y').lstrip('0')
    except ValueError:
        return str(value or '')


def _request_rows(conn, request_id):
    """Label / value pairs describing a request (empty when there is none)."""
    if not request_id:
        return []
    r = conn.execute("""
        SELECT r.request_number, r.request_type, r.meeting_title, r.request_date, r.start_time, r.end_time,
               r.status, cr.room_name
        FROM requests r
        LEFT JOIN conference_bookings cb ON cb.request_id = r.id
        LEFT JOIN conference_rooms cr ON cr.id = cb.conference_room_id
        WHERE r.id = ?""", (request_id,)).fetchone()
    if not r:
        return []
    rows = [('Reference', r['request_number']),
            ('Type', str(r['request_type']).replace('_', ' ').title()),
            ('Subject', r['meeting_title'])]
    if r['room_name']:
        rows.append(('Venue', r['room_name']))
    rows.append(('Date', _pretty_date(r['request_date'])))
    if r['start_time'] and r['end_time']:
        rows.append(('Time', '%s – %s' % (r['start_time'], r['end_time'])))
    rows.append(('Status', STATUS_WORDS.get(r['status'], str(r['status']).replace('_', ' ').title())))
    return rows


DASH = chr(0x2013)


def _clock(start, end):
    return '%s %s %s' % (start, DASH, end)


def _hours_between(start, end):
    """'5 hours', '1 hour 30 minutes' (empty when the times cannot be read)."""
    try:
        minutes = (datetime.strptime(end, '%H:%M') - datetime.strptime(start, '%H:%M')).seconds // 60
    except (TypeError, ValueError):
        return ''
    hours, mins = divmod(minutes, 60)
    parts = []
    if hours:
        parts.append('%d hour%s' % (hours, '' if hours == 1 else 's'))
    if mins:
        parts.append('%d minute%s' % (mins, '' if mins == 1 else 's'))
    return ' '.join(parts)


def _request_info(conn, request_id):
    if not request_id:
        return None
    return conn.execute("""
        SELECT r.id, r.request_number, r.request_type, r.meeting_title, r.request_date, r.start_time, r.end_time,
               r.status, cr.id AS room_id, cr.room_name, cb.total_attendees,
               u.name AS who, u.employee_id AS ps_no, d.department_name AS dept
        FROM requests r
        JOIN users u ON u.id = r.created_by_id
        LEFT JOIN departments d ON d.id = r.department_id
        LEFT JOIN conference_bookings cb ON cb.request_id = r.id
        LEFT JOIN conference_rooms cr ON cr.id = cb.conference_room_id
        WHERE r.id = ?""", (request_id,)).fetchone()


def _free_rooms(conn, info, limit=3):
    """Other active rooms with no booking that overlaps this request's slot."""
    busy = ('SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'ASSIGNED', 'IN_PROGRESS')
    return [r['room_name'] for r in conn.execute("""
        SELECT room_name FROM conference_rooms
        WHERE is_active = 1 AND id != ? AND id NOT IN (
            SELECT cb.conference_room_id FROM conference_bookings cb JOIN requests o ON o.id = cb.request_id
            WHERE o.request_date = ? AND o.status IN (%s) AND o.start_time < ? AND o.end_time > ?)
        ORDER BY room_name LIMIT ?""" % ','.join('?' * len(busy)),
        (info['room_id'] or 0, info['request_date'], *busy, info['end_time'], info['start_time'], limit)).fetchall()]


def _join_names(names):
    return names[0] if len(names) == 1 else ', '.join(names[:-1]) + ' and ' + names[-1]


def build_request_letter(conn, event, request_id, detail):
    """Event specific wording built from the request itself (the formal samples). {} when not applicable."""
    info = _request_info(conn, request_id)
    if not info or event not in ('REQUEST_APPROVED', 'NEW_INCOMING_REQUEST', 'REQUEST_REJECTED'):
        return {}
    kind = str(info['request_type']).replace('_', ' ').title()
    venue = info['room_name'] or kind
    day = _pretty_date(info['request_date'])
    clock = _clock(info['start_time'], info['end_time'])
    span = _hours_between(info['start_time'], info['end_time'])
    when = '%s, %s' % (day, clock) + (' (%s)' % span if span else '')
    ref = info['request_number']
    out = {'rows': [], 'message': ''}
    if event == 'REQUEST_APPROVED':
        out.update(subject='Approved: %s %s %s, %s' % (venue, DASH, day.rsplit(' ', 1)[0], clock),
                   intro='Your booking has been approved.',
                   outro='Should you need to change or cancel it, please do so from the portal before the booking starts.',
                   button='View Request')
        out['rows'] = [('Reference', ref), ('Venue' if info['room_name'] else 'Type', venue), ('When', when)]
        if info['total_attendees']:
            out['rows'].append(('Attendees', str(info['total_attendees'])))
        out['rows'].append(('Purpose', info['meeting_title']))
        if detail.get('approved_by'):
            out['rows'].append(('Approved by', detail['approved_by']))
        if detail.get('remarks'):
            out['rows'].append(('Remarks', detail['remarks']))
    elif event == 'NEW_INCOMING_REQUEST':
        out.update(subject='Action Required: Approval of %s Request %s %s' % (kind, DASH, ref),
                   intro='A %s request has been submitted and is awaiting your approval.' % kind.lower(),
                   outro='Kindly review the request using the link below. This request will be escalated to the next '
                         'level if no action is taken within %d hours.' % ESCALATE_AFTER_HOURS,
                   button='Review Request')
        out['rows'] = [('Reference', ref),
                       ('Requested by', '%s (PS %s)%s' % (info['who'], info['ps_no'], ', ' + info['dept'] if info['dept'] else ''))]
        if info['room_name']:
            out['rows'].append(('Venue', info['room_name']))
        out['rows'] += [('Date and time', when), ('Purpose', info['meeting_title'])]
    else:   # REQUEST_REJECTED
        out.update(subject='Update on Your %s Request %s %s' % (kind, DASH, ref),
                   intro='We regret to inform you that your request for %s on %s could not be approved.' % (venue, day),
                   button='Book an Alternative')
        out['message'] = ('Reason: ' + detail['reason']) if detail.get('reason') else ''
        out['rows'] = [('Reference', ref), ('Date and time', when)]
        alternatives = _free_rooms(conn, info) if info['room_id'] else []
        out['outro'] = (('The following alternatives are available for the same time: %s. ' % _join_names(alternatives))
                        if alternatives else '') + 'We apologise for the inconvenience.'
    return out


def compose(event, name, title, message, rows, intro=None, outro=None, button='Open in Portal', subject=None):
    """(subject, plain text, html) for one formal letter."""
    keyword, heading, opening = EVENTS.get(event, GENERIC)
    opening = intro or opening
    subject = email_service._line(subject or '%s: %s' % (keyword, title), 200)
    link = _portal_url()
    sign = 'Administration Services, SSC'
    note = 'This is a system-generated message. Please do not reply.'

    text = ['Dear %s,' % name, '', opening, '']
    if message:
        text += [message, '']
    for label, value in rows:
        text.append('  %-10s: %s' % (label, value))
    if rows:
        text.append('')
    if outro:
        text += [outro, '']
    text += ['%s: %s' % (button, link), '', 'Regards,', sign, '', note]

    # The HTML is laid out with tables and inline styles on purpose: desktop Outlook draws mail with the Word
    # engine, which ignores max-width, div padding and padding on links. The logo is an attached image (cid:).
    e = _html.escape
    font = "font-family:'Segoe UI',Arial,Helvetica,sans-serif;"
    tone_bg, tone_border, tone_ink, tone_mark = TONES[EVENT_TONE.get(event, 'info')]
    detail = ''.join(
        '<tr><td width="32%%" valign="top" bgcolor="#EAF3FB" style="%(font)sfont-size:14px;font-weight:bold;padding:6px 12px;'
        'border:1px solid #9FB3C8;background:#EAF3FB;color:#0F172A;">%(label)s</td>'
        '<td valign="top" style="%(font)sfont-size:14px;padding:6px 12px;border:1px solid #9FB3C8;color:#0F172A;">%(value)s</td></tr>'
        % {'font': font, 'label': e(str(label)), 'value': e(str(value))} for label, value in rows)
    table = ('<table role="presentation" width="86%%" cellspacing="0" cellpadding="0" border="0" '
             'style="width:86%%;border-collapse:collapse;margin:0 0 18px;">%s</table>' % detail) if rows else ''
    paragraph = ('<p style="margin:0 0 16px;">%s</p>' % e(message).replace('\n', '<br>')) if message else ''
    outro_html = ('<p style="margin:0 0 18px;">%s</p>' % e(outro)) if outro else ''
    html = (
        '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        '<meta name="x-apple-disable-message-reformatting"><title>%(subject)s</title></head>'
        '<body style="margin:0;padding:0;background:#FFFFFF;" bgcolor="#FFFFFF">'
        '<table role="presentation" width="100%%" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFFFFF">'
        '<tr><td align="center" style="padding:12px;">'
        '<table role="presentation" width="640" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFFFFF" '
        'style="width:640px;max-width:100%%;background:#FFFFFF;">'
        # header: logo | divider | company name
        '<tr><td bgcolor="#0B2545" style="background:#0B2545;padding:14px 22px;">'
        '<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>'
        '%(logo)s'
        '<td width="1" bgcolor="#6F86A6" style="background:#6F86A6;width:1px;font-size:1px;line-height:1px;">&nbsp;</td>'
        '<td style="padding-left:18px;%(font)sfont-size:22px;font-style:italic;color:#FFFFFF;">'
        'L&amp;T Precision Engineering &amp; Systems</td></tr></table></td></tr>'
        '<tr><td style="padding:14px 4px 0;%(font)sfont-size:15px;line-height:22px;color:#1E293B;">'
        '<div style="font-size:20px;font-weight:bold;color:#0B2545;padding-bottom:12px;">SSC Admin Services Portal</div>'
        # status banner
        '<table role="presentation" width="100%%" cellspacing="0" cellpadding="0" border="0" '
        'style="border-collapse:separate;margin:0 0 16px;"><tr>'
        '<td bgcolor="%(tone_bg)s" style="background:%(tone_bg)s;border:1px solid %(tone_border)s;padding:11px 16px;%(font)s'
        'font-size:18px;font-weight:bold;color:%(tone_ink)s;">'
        '<span style="font-size:20px;">%(tone_mark)s</span>&nbsp;&nbsp;%(heading)s</td></tr></table>'
        '<p style="margin:0 0 8px;">Dear %(name)s,</p>'
        '<p style="margin:0 0 14px;">%(opening)s</p>'
        '%(paragraph)s%(table)s%(outro)s'
        '<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:4px 0 20px;"><tr>'
        '<td bgcolor="#0B2545" style="background:#0B2545;padding:11px 36px;border-radius:6px;">'
        '<a href="%(link)s" style="%(font)sfont-size:14px;font-weight:bold;color:#FFFFFF;text-decoration:none;">%(button)s</a>'
        '</td></tr></table>'
        '<p style="margin:0 0 14px;">Regards,<br><strong>%(sign)s</strong></p></td></tr>'
        '<tr><td style="border-top:1px solid #0B2545;padding:8px 4px 0;%(font)sfont-size:13px;font-style:italic;'
        'color:#334155;">%(note)s</td></tr>'
        '</table></td></tr></table></body></html>'
    ) % {'subject': e(subject), 'font': font, 'heading': e(heading), 'name': e(name), 'opening': e(opening),
         'paragraph': paragraph, 'table': table, 'outro': outro_html,
         'link': e(link, quote=True), 'sign': e(sign), 'note': e(note), 'button': e(button),
         'tone_bg': tone_bg, 'tone_border': tone_border, 'tone_ink': tone_ink, 'tone_mark': tone_mark,
         'logo': ('<td style="padding-right:18px;"><img src="cid:%s" width="56" height="56" alt="L&amp;T" '
                  'style="display:block;border:0;width:56px;height:56px;"></td>' % LOGO_CID) if logo_bytes() else ''}
    return subject, '\n'.join(text), html


# ----------------------------------------------------------------------------------------------
# Queueing (called while the caller's transaction is open; never commits, never raises)
# ----------------------------------------------------------------------------------------------
def _address_for(addr):
    redirect = os.environ.get('MAIL_REDIRECT_TO', '').strip()
    return redirect or addr


# Letters to a person about their own request: the Admin team (To and Cc lists in Master Data) is copied.
# Task assignments, escalations (already for admin staff) and Laptop & Mobile forms are not copied.
ADMIN_COPY_EVENTS = frozenset((
    'REQUEST_SUBMITTED', 'REQUEST_APPROVED', 'REQUEST_REJECTED', 'RETURNED_FOR_CORRECTION', 'REQUEST_ASSIGNED',
    'STATUS_UPDATE', 'REQUEST_COMPLETED', 'REQUEST_CANCELLED', 'BOOKING_REMINDER',
    'STATIONERY_SUBMITTED', 'STATIONERY_APPROVED', 'STATIONERY_ISSUED', 'STATIONERY_COMPLETED', 'STATIONERY_REJECTED',
))


def _admin_copy(conn, event, to_addr):
    """Cc addresses for a letter to one person. Empty when the Admin switch is off or mail is redirected for testing."""
    if event not in ADMIN_COPY_EVENTS or os.environ.get('MAIL_REDIRECT_TO', '').strip():
        return []
    team = email_service.get_admin_recipients(conn)
    if not team['enabled']:
        return []
    seen = {to_addr.lower()}
    copy = []
    for addr in team['to'] + team['cc']:
        if email_service._EMAIL.match(addr) and addr.lower() not in seen:
            seen.add(addr.lower())
            copy.append(addr)
    return copy


def user_address(conn, user_id):
    """The mail address of an active user, or None."""
    user = conn.execute("SELECT email, is_active FROM users WHERE id = ?", (user_id,)).fetchone()
    if not user or not user['is_active'] or not user['email'] or '~deleted~' in user['email']:
        return None
    return user['email'].strip()


def queue_mail(conn, user_id, event, request_id, title, message, rows=None, detail=None):
    """Queue a letter for one user. Returns True when a mail was queued."""
    try:
        if not settings(conn)['enabled'] or event in _disabled_events():
            return False
        user = conn.execute("SELECT name, email, is_active FROM users WHERE id = ?", (user_id,)).fetchone()
        if not user or not user['is_active'] or not user['email'] or '~deleted~' in user['email']:
            return False
        to_addr = _address_for(user['email'].strip())
        if not email_service._EMAIL.match(to_addr):
            return False
        detail = detail or {}
        letter = build_request_letter(conn, event, request_id, detail) if rows is None else {}
        letter.update({k: v for k, v in detail.items() if k in ('subject', 'intro', 'outro', 'button', 'message')})
        if rows is None:
            rows = letter.get('rows') or (_request_rows(conn, request_id) + list(detail.get('rows') or []))
        subject, text, html = compose(event, user['name'] or 'Colleague', title, letter.get('message', message), rows,
                                      intro=letter.get('intro'), outro=letter.get('outro'),
                                      button=letter.get('button') or 'Open in Portal', subject=letter.get('subject'))
        cc_addr = ', '.join(_admin_copy(conn, event, to_addr)) or None
        conn.execute("""INSERT INTO mail_outbox (user_id, request_id, event, to_addr, cc_addr, subject, body_text, body_html)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)""", (user_id, request_id, event, to_addr, cc_addr, subject, text, html))
        return True
    except Exception as exc:                    # a mail problem must never break the request itself
        log.warning('Could not queue mail for user %s (%s): %s', user_id, event, exc)
        return False


def queue_team_mail(conn, to_list, cc_list, event, request_id, title, message, rows=None, detail=None, team_name='Administration Team'):
    """Queue ONE letter for a team: every address in `to_list` is in To, every address in `cc_list` in Cc.
    Returns True when a mail was queued (False when mail is off, switched off for this event, or nobody is listed)."""
    try:
        if not settings(conn)['enabled'] or event in _disabled_events():
            return False
        redirect = os.environ.get('MAIL_REDIRECT_TO', '').strip()
        if redirect:                            # testing: everything goes to one address, nobody else is copied
            to_list, cc_list = [redirect], []
        to_list = [a for a in dict.fromkeys(a.strip() for a in (to_list or [])) if email_service._EMAIL.match(a)]
        taken = {a.lower() for a in to_list}
        cc_list = [a for a in dict.fromkeys(a.strip() for a in (cc_list or [])) if email_service._EMAIL.match(a) and a.lower() not in taken]
        if not to_list:
            return False
        detail = detail or {}
        letter = build_request_letter(conn, event, request_id, detail) if rows is None else {}
        letter.update({k: v for k, v in detail.items() if k in ('subject', 'intro', 'outro', 'button', 'message')})
        if rows is None:
            rows = letter.get('rows') or (_request_rows(conn, request_id) + list(detail.get('rows') or []))
        subject, text, html = compose(event, team_name, title, letter.get('message', message), rows,
                                      intro=letter.get('intro'), outro=letter.get('outro'),
                                      button=letter.get('button') or 'Open in Portal', subject=letter.get('subject'))
        conn.execute("""INSERT INTO mail_outbox (user_id, request_id, event, to_addr, cc_addr, subject, body_text, body_html)
                        VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)""",
                     (request_id, event, ', '.join(to_list), ', '.join(cc_list) or None, subject, text, html))
        return True
    except Exception as exc:                    # a mail problem must never break the request itself
        log.warning('Could not queue team mail (%s): %s', event, exc)
        return False


# ----------------------------------------------------------------------------------------------
# Delivery
# ----------------------------------------------------------------------------------------------
def _open(cfg):
    server = smtplib.SMTP(cfg['host'], cfg['port'], timeout=20)
    try:
        if cfg['tls']:
            server.starttls(context=ssl.create_default_context())
        if cfg['user'] and cfg['password']:
            server.login(cfg['user'], cfg['password'])
    except Exception:
        server.close()
        raise
    return server


def _addresses(value):
    return [a.strip() for a in str(value or '').split(',') if a.strip()]


def _message(cfg, to_addr, subject, text, html, cc_addr=None):
    msg = MIMEMultipart('alternative')
    msg['Subject'] = Header(subject, 'utf-8')
    msg['From'] = formataddr((SENDER_NAME, cfg['from']))
    msg['To'] = to_addr
    if cc_addr:
        msg['Cc'] = cc_addr
    msg['Date'] = formatdate(localtime=True)
    msg['Message-ID'] = make_msgid(domain=(cfg['from'].split('@')[-1] or None))
    msg['Auto-Submitted'] = 'auto-generated'
    msg['X-Auto-Response-Suppress'] = 'All'
    msg.attach(MIMEText(text, 'plain', 'utf-8'))
    logo = logo_bytes() if 'cid:%s' % LOGO_CID in html else None
    if logo:
        related = MIMEMultipart('related')           # the HTML and the picture it shows travel together
        related.attach(MIMEText(html, 'html', 'utf-8'))
        image = MIMEImage(logo, 'png')
        image.add_header('Content-ID', '<%s>' % LOGO_CID)
        image.add_header('Content-Disposition', 'inline', filename='lt-logo.png')
        related.attach(image)
        msg.attach(related)
    else:
        msg.attach(MIMEText(html, 'html', 'utf-8'))
    return msg


def send_now(cfg, to_addr, subject, text, html):
    """Deliver one letter immediately (used by the test tool). Raises on failure."""
    server = _open(cfg)
    try:
        server.send_message(_message(cfg, to_addr, subject, text, html), cfg['from'], [to_addr])
    finally:
        try:
            server.quit()
        except Exception:
            server.close()


def deliver_pending(conn):
    """Send every mail that is due. Returns the number sent."""
    cfg = settings(conn)
    if not cfg['enabled']:
        return 0
    rows = conn.execute("""SELECT * FROM mail_outbox WHERE status = 'PENDING' AND next_try <= datetime('now', 'localtime')
                           ORDER BY id LIMIT ?""", (BATCH,)).fetchall()
    if not rows:
        return 0
    try:
        server = _open(cfg)
    except Exception as exc:                    # relay unreachable: try everything again later
        log.warning('Mail relay %s:%s unreachable: %s', cfg['host'], cfg['port'], exc)
        _fail(conn, [r['id'] for r in rows], exc)
        return 0
    sent = 0
    try:
        for row in rows:
            try:
                server.send_message(_message(cfg, row['to_addr'], row['subject'], row['body_text'], row['body_html'], row['cc_addr']),
                                    cfg['from'], _addresses(row['to_addr']) + _addresses(row['cc_addr']))
                conn.execute("UPDATE mail_outbox SET status = 'SENT', sent_at = datetime('now', 'localtime'), error = NULL, "
                             "attempts = attempts + 1 WHERE id = ?", (row['id'],))
                sent += 1
            except smtplib.SMTPServerDisconnected as exc:
                _fail(conn, [row['id']], exc)
                break
            except Exception as exc:
                _fail(conn, [row['id']], exc)
            conn.commit()
    finally:
        try:
            server.quit()
        except Exception:
            server.close()
    conn.commit()
    if sent:
        log.info('Mail: %d sent', sent)
    return sent


def _fail(conn, ids, exc):
    message = str(exc)[:300]
    for mail_id in ids:
        attempts = conn.execute("SELECT attempts FROM mail_outbox WHERE id = ?", (mail_id,)).fetchone()['attempts'] + 1
        if attempts >= MAX_ATTEMPTS:
            conn.execute("UPDATE mail_outbox SET status = 'FAILED', attempts = ?, error = ? WHERE id = ?",
                         (attempts, message, mail_id))
            log.error('Mail %s gave up after %d attempts: %s', mail_id, attempts, message)
        else:
            wait = RETRY_MINUTES[min(attempts - 1, len(RETRY_MINUTES) - 1)]
            conn.execute("UPDATE mail_outbox SET attempts = ?, error = ?, "
                         "next_try = datetime('now', 'localtime', ?) WHERE id = ?",
                         (attempts, message, '+%d minutes' % wait, mail_id))
    conn.commit()


# ----------------------------------------------------------------------------------------------
# Scheduled letters: tomorrow's bookings, requests nobody has acted on
# ----------------------------------------------------------------------------------------------
def _mark(conn, key):
    """True the first time a key is seen (so a scheduled letter goes out once)."""
    return conn.execute("INSERT OR IGNORE INTO mail_marks (mark) VALUES (?)", (key,)).rowcount == 1


def schedule_scan(conn):
    cfg = settings(conn)
    if not cfg['enabled']:
        return
    now = datetime.now()
    if now.hour >= 8:                           # reminders go out in the morning, not at midnight
        tomorrow = (now + timedelta(days=1)).strftime('%Y-%m-%d')
        for r in conn.execute("""SELECT id, created_by_id, request_number, meeting_title FROM requests
                                 WHERE request_date = ? AND status IN ('APPROVED', 'ASSIGNED', 'IN_PROGRESS')""",
                              (tomorrow,)).fetchall():
            if _mark(conn, 'reminder:%s:%s' % (r['id'], tomorrow)):
                queue_mail(conn, r['created_by_id'], 'BOOKING_REMINDER', r['id'],
                           'Tomorrow: %s (%s)' % (r['meeting_title'], r['request_number']), '')
    overdue = conn.execute("""SELECT id, request_number, meeting_title, request_date FROM requests
                              WHERE status IN ('SUBMITTED', 'UNDER_REVIEW', 'RESUBMITTED', 'RE-SUBMITTED')
                              AND request_date >= date('now', 'localtime')
                              AND updated_at <= datetime('now', 'localtime', ?)""",
                           ('-%d hours' % ESCALATE_AFTER_HOURS,)).fetchall()
    fresh = [r for r in overdue if _mark(conn, 'escalate:%s' % r['id'])]
    if fresh:
        lines = '\n'.join('%s – %s (%s)' % (r['request_number'], r['meeting_title'], _pretty_date(r['request_date']))
                          for r in fresh)
        approvers = conn.execute("""SELECT u.id FROM users u JOIN roles ro ON ro.id = u.role_id
                                    WHERE ro.name IN ('ADMIN_MANAGER', 'ADMIN_EXECUTIVE') AND u.is_active = 1""").fetchall()
        for a in approvers:
            queue_mail(conn, a['id'], 'PENDING_ESCALATION', None,
                       '%d request(s) awaiting your decision' % len(fresh), lines, rows=[])
    conn.commit()


# ----------------------------------------------------------------------------------------------
# Background worker
# ----------------------------------------------------------------------------------------------
def start_worker(connect, interval=15):
    """Start the delivery thread. `connect` returns a new sqlite connection (db.get_db)."""
    def loop():
        last_scan = 0.0
        while True:
            conn = None
            try:
                conn = connect()
                deliver_pending(conn)
                if time.time() - last_scan >= SCHEDULE_EVERY:
                    schedule_scan(conn)
                    last_scan = time.time()
            except Exception as exc:
                log.warning('Mail worker: %s', exc)
            finally:
                if conn is not None:
                    conn.close()
            time.sleep(interval)

    thread = threading.Thread(target=loop, name='mail-worker', daemon=True)
    thread.start()
    return thread
