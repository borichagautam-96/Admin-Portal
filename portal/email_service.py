"""
Corporate Admin Services Portal - Email Notification Service
Handles automated email dispatching for IT Sound System setup and AV requirements.
Supports single or multiple IT team recipient email addresses, rich HTML templates,
SMTP relay dispatch, mock transport logging, and database audit logs.
"""

import smtplib
import ssl
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
import os
import re
import json
import html as _html
import sqlite3
from datetime import datetime

# Default configuration
# IT support (sound system / PA audio) mails go to the IT person and the Talegaon IT helpdesk
DEFAULT_IT_EMAILS = ["G.udaykiran@larsentoubro.com", "Talegaon.helpdesk@larsentoubro.com"]
# Admin team: new-request / revised-booking / new-stationery alerts are one letter to these people (set under Master Data > IT email)
DEFAULT_ADMIN_TO = ["Talegaon.admin@larsentoubro.com", "PRATHMESH.PATIL2@larsentoubro.com", "Ashish.Kekare@LARSENTOUBRO.COM"]
DEFAULT_ADMIN_CC = ["SIDDHARTH.RAJPUT@larsentoubro.com", "Atul.Khedekar@larsentoubro.com"]
# sample addresses an earlier build stored; a list made only of these is replaced by the real IT addresses
PLACEHOLDER_IT_EMAILS = {"it-support@lntpes.com", "av-support@lntpes.com", "it-admin@lntpes.com", "sound-lead@lntpes.com"}
DEFAULT_SMTP_HOST = os.environ.get("SMTP_HOST", "localhost")
DEFAULT_SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
DEFAULT_SMTP_USER = os.environ.get("SMTP_USER", "")
DEFAULT_SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
DEFAULT_SMTP_FROM = os.environ.get("SMTP_FROM", "admin-portal@lntpes.com")
DEFAULT_SMTP_USE_TLS = os.environ.get("SMTP_USE_TLS", "true").lower() in ("true", "1", "yes")

class EmailConfigError(Exception):
    """Invalid mail settings; the message is safe to show to the admin who sent them."""
    public = True


_EMAIL = re.compile(r'^[^@\s,;<>"\\]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$')
_HOST = re.compile(r'^[A-Za-z0-9.-]{0,253}$')
SECRET_KEYS = ('smtp_password',)


def _line(value, limit=200):
    """Single-line text: no CR/LF, so it can never inject mail headers."""
    return re.sub(r'[\r\n\x00-\x1f\x7f]+', ' ', str(value or '')).strip()[:limit]


def clean_recipients(raw, limit=10):
    """Validated list of addresses (or None when nothing was given)."""
    if raw is None or raw == '':
        return None
    items = raw.replace(';', ',').split(',') if isinstance(raw, str) else list(raw)
    out = []
    for item in items:
        addr = str(item).strip()
        if not addr:
            continue
        if len(addr) > 254 or not _EMAIL.match(addr):
            raise EmailConfigError(f"'{_line(addr, 60)}' is not a valid email address.")
        out.append(addr)
    if len(out) > limit:
        raise EmailConfigError(f"At most {limit} recipients are allowed.")
    return out or None


def public_config(cfg):
    """The mail settings without secrets (the SMTP password never leaves the server)."""
    safe = {k: v for k, v in dict(cfg or {}).items() if k not in SECRET_KEYS}
    safe['smtp_password_set'] = bool((cfg or {}).get('smtp_password'))
    return safe


def sanitize_config(body, existing):
    """Merge admin-supplied settings into the stored ones, keeping only known, valid keys."""
    cfg = dict(existing or {})
    body = body or {}
    if 'emails' in body:
        cfg['emails'] = clean_recipients(body['emails']) or []
    if 'smtp_host' in body:
        host = _line(body['smtp_host'], 253)
        if not _HOST.match(host):
            raise EmailConfigError("SMTP host contains invalid characters.")
        cfg['smtp_host'] = host
    if 'smtp_port' in body:
        try:
            port = int(body['smtp_port'])
        except (TypeError, ValueError):
            raise EmailConfigError("SMTP port must be a number.")
        if not 1 <= port <= 65535:
            raise EmailConfigError("SMTP port must be between 1 and 65535.")
        cfg['smtp_port'] = port
    if 'smtp_user' in body:
        cfg['smtp_user'] = _line(body['smtp_user'], 254)
    if body.get('smtp_password'):
        cfg['smtp_password'] = str(body['smtp_password'])[:256]
    if 'smtp_from' in body:
        sender = _line(body['smtp_from'], 254)
        if sender and not _EMAIL.match(sender):
            raise EmailConfigError("The From address is not a valid email address.")
        cfg['smtp_from'] = sender
    # Shop Round e-mail: who is told when a booking asks for a shop round (To and Cc), and whether it is switched on
    for key in ('shop_round_to', 'shop_round_cc', 'admin_to', 'admin_cc'):
        if key in body:
            cfg[key] = clean_recipients(body[key]) or []
    for flag in ('smtp_use_tls', 'smtp_enabled', 'auto_notify_on_submission', 'shop_round_notify', 'admin_notify'):
        if flag in body:
            cfg[flag] = bool(body[flag])
    return cfg


def init_email_tables(conn):
    """Ensure email_logs table exists and default IT notification settings are seeded."""
    cursor = conn.cursor()
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS email_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER,
        recipient_emails TEXT NOT NULL,
        subject TEXT NOT NULL,
        body_html TEXT,
        body_text TEXT,
        status TEXT NOT NULL DEFAULT 'SENT', -- SENT, MOCK_SENT, FAILED
        error_message TEXT,
        sent_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE SET NULL
    )
    """)

    # Check if IT_TEAM_EMAILS setting exists in master_data
    cursor.execute("""
    SELECT id, extra_data FROM master_data 
    WHERE category = 'notification_setting' AND item_key = 'IT_TEAM_EMAILS'
    """)
    row = cursor.fetchone()
    if not row:
        setting_data = {
            'emails': DEFAULT_IT_EMAILS,
            'smtp_host': DEFAULT_SMTP_HOST,
            'smtp_port': DEFAULT_SMTP_PORT,
            'smtp_user': DEFAULT_SMTP_USER,
            'smtp_from': DEFAULT_SMTP_FROM,
            'smtp_use_tls': DEFAULT_SMTP_USE_TLS,
            'smtp_enabled': False,
            'auto_notify_on_submission': True,
            'admin_to': list(DEFAULT_ADMIN_TO),
            'admin_cc': list(DEFAULT_ADMIN_CC)
        }
        cursor.execute("""
        INSERT INTO master_data (category, item_key, display_name, default_unit, extra_data, is_active)
        VALUES ('notification_setting', 'IT_TEAM_EMAILS', 'IT Team Sound System Notification Emails', 'email_list', ?, 1)
        """, (json.dumps(setting_data),))
    else:
        # the IT list still holds only the sample addresses: point it at the real IT people (an admin's own list is kept)
        try:
            stored = json.loads(row['extra_data'] or '{}')
        except Exception:
            stored = None
        if isinstance(stored, dict) and 'admin_to' not in stored:
            # first start with the Admin team list: give it the people the business named (editable in Master Data)
            stored['admin_to'], stored['admin_cc'] = list(DEFAULT_ADMIN_TO), list(DEFAULT_ADMIN_CC)
            cursor.execute("UPDATE master_data SET extra_data = ? WHERE id = ?", (json.dumps(stored), row['id']))
        if isinstance(stored, dict):
            emails = stored.get('emails') or []
            if isinstance(emails, str):
                emails = [e.strip() for e in emails.replace(';', ',').split(',') if e.strip()]
            if not emails or all(str(e).strip().lower() in PLACEHOLDER_IT_EMAILS for e in emails):
                stored['emails'] = list(DEFAULT_IT_EMAILS)
                cursor.execute("UPDATE master_data SET extra_data = ? WHERE id = ?", (json.dumps(stored), row['id']))
    conn.commit()

def _env_overrides(cfg):
    """Deployment settings from .env win over what is stored in the database (blank values are ignored)."""
    def given(name):
        return os.environ.get(name, '').strip()
    if given('SMTP_HOST'):
        cfg['smtp_host'] = given('SMTP_HOST')
    if given('SMTP_PORT').isdigit():
        cfg['smtp_port'] = int(given('SMTP_PORT'))
    if given('SMTP_USER'):
        cfg['smtp_user'] = given('SMTP_USER')
    if given('SMTP_FROM'):
        cfg['smtp_from'] = given('SMTP_FROM')
    for name, key in (('SMTP_USE_TLS', 'smtp_use_tls'), ('SMTP_ENABLED', 'smtp_enabled')):
        if given(name):
            cfg[key] = given(name).lower() in ('true', '1', 'yes')
    return cfg


def get_it_notification_config(conn):
    """Retrieve IT notification settings from DB or env."""
    return _env_overrides(_stored_notification_config(conn))


def _stored_notification_config(conn):
    cursor = conn.cursor()
    cursor.execute("""
    SELECT extra_data FROM master_data
    WHERE category = 'notification_setting' AND item_key = 'IT_TEAM_EMAILS'
    """)
    row = cursor.fetchone()
    if row and row['extra_data']:
        try:
            return json.loads(row['extra_data'])
        except Exception:
            pass
    return {
        'emails': DEFAULT_IT_EMAILS,
        'smtp_host': DEFAULT_SMTP_HOST,
        'smtp_port': DEFAULT_SMTP_PORT,
        'smtp_user': DEFAULT_SMTP_USER,
        'smtp_from': DEFAULT_SMTP_FROM,
        'smtp_use_tls': DEFAULT_SMTP_USE_TLS,
        'smtp_enabled': False,
        'auto_notify_on_submission': True
    }

def update_it_notification_config(conn, config_dict):
    """Update IT notification settings in master_data."""
    config_dict = sanitize_config(config_dict, _stored_notification_config(conn))
    cursor = conn.cursor()
    cursor.execute("""
    UPDATE master_data 
    SET extra_data = ? 
    WHERE category = 'notification_setting' AND item_key = 'IT_TEAM_EMAILS'
    """, (json.dumps(config_dict),))
    if cursor.rowcount == 0:
        cursor.execute("""
        INSERT INTO master_data (category, item_key, display_name, default_unit, extra_data, is_active)
        VALUES ('notification_setting', 'IT_TEAM_EMAILS', 'IT Team Sound System Notification Emails', 'email_list', ?, 1)
        """, (json.dumps(config_dict),))
    conn.commit()
    return True

def get_recipient_emails(conn):
    """Return a clean list of recipient email addresses."""
    env_emails = os.environ.get("IT_TEAM_EMAILS")
    if env_emails:
        return [e.strip() for e in env_emails.replace(';', ',').split(',') if e.strip()]
    
    cfg = get_it_notification_config(conn)
    raw_emails = cfg.get('emails', DEFAULT_IT_EMAILS)
    if isinstance(raw_emails, str):
        return [e.strip() for e in raw_emails.replace(';', ',').split(',') if e.strip()]
    elif isinstance(raw_emails, list):
        return [str(e).strip() for e in raw_emails if str(e).strip()]
    return DEFAULT_IT_EMAILS

def build_it_sound_email_content(req_data, room_data, requester_data, add_req_data=None, change='NEW', event='CONFERENCE',
                                 equipment=None):
    """The IT support mail (sound system / PA audio): HTML and plain text.

    change: NEW (set it up), UPDATED (the date, time or place changed) or CANCELLED (no setup needed any more).
    event: CONFERENCE (conference room booking) or FLAG_OFF (flag-off ceremony).
    equipment: optional list of what is needed, e.g. ['PA sound system', '2 microphones'].
    """
    change = change if change in IT_MAIL_CHANGES else 'NEW'
    tag, lead, badge = IT_MAIL_CHANGES[change]
    noun, place_label = IT_MAIL_EVENTS.get(event, IT_MAIL_EVENTS['CONFERENCE'])

    req_num = req_data.get('request_number', 'CR-REQ')
    title = req_data.get('meeting_title', 'Conference Meeting')
    req_date = req_data.get('request_date', '')
    start_t = req_data.get('start_time', '')
    end_t = req_data.get('end_time', '')
    project_code = req_data.get('project_code', 'PRJ-N/A')
    priority = req_data.get('priority', 'NORMAL')

    room_name = room_data.get('room_name', 'Conference Room')
    room_loc = room_data.get('room_location', room_data.get('location', 'Admin Building'))
    room_cap = room_data.get('room_capacity', room_data.get('capacity', '-'))

    req_name = requester_data.get('name', 'Employee')
    req_emp_id = requester_data.get('employee_id', '-')
    req_dept = requester_data.get('department_name', 'Corporate')
    req_email = requester_data.get('email', '-')

    total_att = req_data.get('total_attendees', 10)
    equipment = [str(e) for e in (equipment or []) if str(e).strip()] or ['PA sound system, microphones, amplifier and speakers']
    portal_url = (os.environ.get('PORTAL_URL') or 'https://localhost:8000').rstrip('/')

    subject = _line(f"[{tag}] {room_name} - {title} ({req_date} {start_t} - {end_t})", 250)
    alert_text = f"{noun} {lead}"

    if change == 'CANCELLED':
        actions = [f"No sound system setup is needed for this {noun.split(' ', 1)[1]}.",
                   "Release the equipment and the technician kept for this session."]
    else:
        actions = [f"Set up and test: {', '.join(equipment)} at {room_name}.",
                   f"Finish the sound check at least 15 minutes before {start_t} on {req_date}.",
                   "Keep an IT support technician on standby for the session."]
        if change == 'UPDATED':
            actions.insert(0, "The details below replace the ones sent earlier.")

    lines_text = '\n'.join(f"{i}. {a}" for i, a in enumerate(actions, 1))
    body_text = f"""======================================================================
L&T PRECISION ENGINEERING & SYSTEMS - SSC ADMIN SERVICES PORTAL
IT SUPPORT - SOUND SYSTEM / PA AUDIO
======================================================================

{alert_text}

BOOKING & SCHEDULE DETAILS:
----------------------------------------------------------------------
* Request Number  : {req_num}
* Title           : {title}
* Date            : {req_date}
* Time            : {start_t} to {end_t}
* {place_label:<15} : {room_name} (Location: {room_loc}, Capacity: {room_cap})
* Expected Pax    : {total_att} attendees
* Needed          : {', '.join(equipment)}
* Project Code    : {project_code}
* Priority        : {priority}

REQUESTER DETAILS:
----------------------------------------------------------------------
* Requester Name  : {req_name} (Emp ID: {req_emp_id})
* Department      : {req_dept}
* Requester Email : {req_email}

ACTION FOR THE IT TEAM:
----------------------------------------------------------------------
{lines_text}

Portal Link: {portal_url} (Request: {req_num})
----------------------------------------------------------------------
Automated notification generated by SSC Admin Services Portal.
"""

    # Everything below is HTML: neutralise markup in values users typed
    esc = lambda v: _html.escape(str(v))
    req_num, title, req_date, start_t, end_t, project_code, priority = (
        esc(v) for v in (req_num, title, req_date, start_t, end_t, project_code, priority))
    room_name, room_loc, room_cap, total_att = (esc(v) for v in (room_name, room_loc, room_cap, total_att))
    req_name, req_emp_id, req_dept, req_email = (esc(v) for v in (req_name, req_emp_id, req_dept, req_email))
    tag_h, badge_h, alert_h, place_h = esc(tag), esc(badge), esc(alert_text), esc(place_label)
    equipment_h = esc(', '.join(equipment))
    actions_h = ''.join(f"<li>{esc(a)}</li>" for a in actions)
    tone = {'NEW': ('#EFF6FF', '#2563EB', '#1E40AF', '#1E3A8A'),
            'UPDATED': ('#FFFBEB', '#D97706', '#92400E', '#78350F'),
            'CANCELLED': ('#FEF2F2', '#DC2626', '#991B1B', '#7F1D1D')}[change]

    body_html = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F8FAFC; margin: 0; padding: 20px; color: #1E293B; }}
    .email-card {{ max-width: 650px; margin: 0 auto; background: #FFFFFF; border-radius: 12px; border: 1px solid #E2E8F0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.08); }}
    .header {{ background: linear-gradient(135deg, #002B49 0%, #0B4F6C 100%); color: #FFFFFF; padding: 24px 28px; }}
    .header-logo {{ font-size: 20px; font-weight: 800; letter-spacing: 0.5px; margin-bottom: 4px; }}
    .header-sub {{ font-size: 13px; color: #93C5FD; font-style: italic; }}
    .badge-it {{ display: inline-block; background-color: #F59E0B; color: #78350F; font-size: 11px; font-weight: 800; padding: 4px 10px; border-radius: 20px; text-transform: uppercase; margin-top: 10px; }}
    .content {{ padding: 28px; }}
    .alert-box {{ background-color: {tone[0]}; border-left: 4px solid {tone[1]}; padding: 14px 16px; border-radius: 0 8px 8px 0; margin-bottom: 22px; }}
    .alert-title {{ font-weight: 700; color: {tone[2]}; font-size: 15px; margin-bottom: 4px; }}
    .alert-desc {{ font-size: 13px; color: {tone[3]}; line-height: 1.5; margin: 0; }}
    .section-title {{ font-size: 14px; font-weight: 700; text-transform: uppercase; color: #64748B; letter-spacing: 0.5px; margin-bottom: 12px; border-bottom: 1px solid #E2E8F0; padding-bottom: 6px; }}
    .detail-table {{ width: 100%; border-collapse: collapse; margin-bottom: 22px; font-size: 13.5px; }}
    .detail-table td {{ padding: 8px 10px; border-bottom: 1px solid #F1F5F9; vertical-align: top; }}
    .detail-label {{ width: 38%; color: #64748B; font-weight: 600; }}
    .detail-val {{ width: 62%; color: #0F172A; font-weight: 700; }}
    .action-box {{ background-color: #FFFBEB; border: 1px solid #FDE68A; border-radius: 8px; padding: 16px; margin-bottom: 22px; }}
    .action-title {{ font-weight: 700; color: #92400E; font-size: 14px; margin-bottom: 8px; }}
    .action-list {{ margin: 0; padding-left: 20px; font-size: 13px; color: #78350F; line-height: 1.6; }}
    .footer {{ background-color: #F8FAFC; border-top: 1px solid #E2E8F0; padding: 16px 28px; font-size: 12px; color: #64748B; text-align: center; }}
  </style>
</head>
<body>
  <div class="email-card">
    <div class="header">
      <div class="header-logo">L&amp;T Precision Engineering &amp; Systems</div>
      <div class="header-sub">SSC Admin Services Portal</div>
      <div class="badge-it">{badge_h}</div>
    </div>

    <div class="content">
      <div class="alert-box">
        <div class="alert-title">{tag_h}</div>
        <p class="alert-desc">{alert_h}</p>
      </div>

      <div class="section-title">Schedule</div>
      <table class="detail-table">
        <tr><td class="detail-label">Request Number:</td><td class="detail-val">{req_num}</td></tr>
        <tr><td class="detail-label">Title:</td><td class="detail-val">{title}</td></tr>
        <tr><td class="detail-label">Date:</td><td class="detail-val">{req_date}</td></tr>
        <tr><td class="detail-label">Time:</td><td class="detail-val">{start_t} &ndash; {end_t}</td></tr>
        <tr><td class="detail-label">{place_h}:</td><td class="detail-val" style="color: #2563EB;">{room_name} ({room_loc})</td></tr>
        <tr><td class="detail-label">Expected Attendees:</td><td class="detail-val">{total_att} (Capacity: {room_cap})</td></tr>
        <tr><td class="detail-label">Needed:</td><td class="detail-val">{equipment_h}</td></tr>
        <tr><td class="detail-label">Project / Debit Code:</td><td class="detail-val">{project_code}</td></tr>
        <tr><td class="detail-label">Priority:</td><td class="detail-val">{priority}</td></tr>
      </table>

      <div class="section-title">Requester</div>
      <table class="detail-table">
        <tr><td class="detail-label">Booked By:</td><td class="detail-val">{req_name} (Emp ID: {req_emp_id})</td></tr>
        <tr><td class="detail-label">Department:</td><td class="detail-val">{req_dept}</td></tr>
        <tr><td class="detail-label">Requester Email:</td><td class="detail-val">{req_email}</td></tr>
      </table>

      <div class="action-box">
        <div class="action-title">Action for the IT team</div>
        <ul class="action-list">{actions_h}</ul>
      </div>
    </div>

    <div class="footer">
      This is an automated notification from the <strong>SSC Admin Services Portal</strong>.<br>
      L&amp;T Precision Engineering &amp; Systems &bull; Internal IT &amp; Hospitality Operations
    </div>
  </div>
</body>
</html>"""

    return subject, body_text, body_html


# what each kind of IT mail says: (subject tag, sentence after the event noun, header badge)
IT_MAIL_CHANGES = {
    'NEW': ('IT Sound System Action Required',
            'has been submitted with IT Sound System / PA Audio = Yes. Please arrange the PA system, microphones and audio for the place and time below.',
            'IT Sound System Setup Required'),
    'UPDATED': ('IT Sound System - Booking Changed',
                'that needs IT Sound System / PA Audio has been changed. Please go by the date, time and place below.',
                'IT Sound System Booking Changed'),
    'CANCELLED': ('IT Sound System - Not Needed Any More',
                  'that needed IT Sound System / PA Audio has been cancelled, or no longer needs it.',
                  'IT Sound System Cancelled'),
}
# event noun used in the sentence, and the label of the place row
IT_MAIL_EVENTS = {
    'CONFERENCE': ('A conference room booking', 'Conference Room'),
    'FLAG_OFF': ('A flag-off ceremony', 'Venue'),
}

def _deliver(conn, request_id, recipients, cc, subject, body_text, body_html, console_lines=()):
    """Send one e-mail (To + Cc) through the configured relay, or log it when the mock mailer is selected; write it to email_logs."""
    cfg = get_it_notification_config(conn)
    cc = [a for a in (cc or []) if a not in recipients]
    everyone = list(recipients) + cc

    recipient_str = ", ".join(recipients) + (f"  (Cc: {', '.join(cc)})" if cc else "")
    smtp_enabled = cfg.get('smtp_enabled', False)
    smtp_host = cfg.get('smtp_host', DEFAULT_SMTP_HOST)
    smtp_port = int(cfg.get('smtp_port', DEFAULT_SMTP_PORT))
    smtp_user = cfg.get('smtp_user', DEFAULT_SMTP_USER)
    smtp_pass = cfg.get('smtp_password', DEFAULT_SMTP_PASSWORD)
    smtp_from = cfg.get('smtp_from', DEFAULT_SMTP_FROM)
    smtp_use_tls = cfg.get('smtp_use_tls', DEFAULT_SMTP_USE_TLS) or bool(smtp_user and smtp_pass)  # never send a password in clear text

    status = 'SENT'
    error_msg = None

    if smtp_enabled and smtp_host and smtp_host != 'localhost':
        try:
            msg = MIMEMultipart('alternative')
            msg['Subject'] = subject
            msg['From'] = smtp_from
            msg['To'] = ", ".join(recipients)
            if cc:
                msg['Cc'] = ", ".join(cc)

            msg.attach(MIMEText(body_text, 'plain'))
            msg.attach(MIMEText(body_html, 'html'))

            if smtp_use_tls:
                context = ssl.create_default_context()
                with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as server:
                    server.starttls(context=context)
                    if smtp_user and smtp_pass:
                        server.login(smtp_user, smtp_pass)
                    server.sendmail(smtp_from, everyone, msg.as_string())
            else:
                with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as server:
                    if smtp_user and smtp_pass:
                        server.login(smtp_user, smtp_pass)
                    server.sendmail(smtp_from, everyone, msg.as_string())
            status = 'SENT'
            print(f"[EMAIL DISPATCHED VIA SMTP to {recipient_str}] Subject: {subject}")
        except Exception as e:
            status = 'FAILED'
            error_msg = str(e)
            print(f"[SMTP SEND ERROR to {recipient_str}]: {e}")
    else:
        status = 'MOCK_SENT'
        print("\n" + "=" * 80)
        print(f"[NOTIFICATION EMAIL DISPATCHED] -> Recipients: {recipient_str}")
        print(f"Subject: {subject}")
        for line in console_lines:
            print(line)
        print("=" * 80 + "\n")

    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO email_logs (request_id, recipient_emails, subject, body_html, body_text, status, error_message)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (request_id, recipient_str, subject, body_html, body_text, status, error_msg))
    conn.commit()

    return {
        'success': status in ('SENT', 'MOCK_SENT'),
        'status': status,
        'recipients': recipients,
        'cc': cc,
        'subject': subject,
        'error': error_msg
    }


def send_it_sound_system_email(conn, req_data, room_data, requester_data, add_req_data=None, change='NEW', event='CONFERENCE',
                               equipment=None):
    """Send the IT support mail (sound system / PA audio) to the IT team: G. Uday Kiran and the Talegaon IT helpdesk by default."""
    recipients = get_recipient_emails(conn)
    if not recipients:
        recipients = list(DEFAULT_IT_EMAILS)

    subject, body_text, body_html = build_it_sound_email_content(req_data, room_data, requester_data, add_req_data,
                                                                 change=change, event=event, equipment=equipment)
    return _deliver(conn, req_data.get('id'), recipients, [], subject, body_text, body_html, console_lines=(
        f"Room: {room_data.get('room_name')} | Date: {req_data.get('request_date')} {req_data.get('start_time')}-{req_data.get('end_time')}",
        f"Requester: {requester_data.get('name')} ({requester_data.get('department_name')})"))


# ----------------------------------------------------------------------------------------------
# Shop Round: told to the people who run the shop floor whenever a booking asks for a shop round
# ----------------------------------------------------------------------------------------------
def get_shop_round_recipients(conn):
    """{'to': [...], 'cc': [...], 'enabled': bool}. Nothing is sent until at least one 'To' address has been configured."""
    cfg = get_it_notification_config(conn)

    def addresses(key):
        raw = cfg.get(key) or []
        if isinstance(raw, str):
            raw = raw.replace(';', ',').split(',')
        return [str(a).strip() for a in raw if str(a).strip()]

    return {'to': addresses('shop_round_to'), 'cc': addresses('shop_round_cc'), 'enabled': bool(cfg.get('shop_round_notify', True))}


def get_admin_recipients(conn):
    """{'to': [...], 'cc': [...], 'enabled': bool}: who gets the Admin alerts (new request, revised booking, new stationery)."""
    cfg = get_it_notification_config(conn)

    def addresses(key):
        raw = cfg.get(key) or []
        if isinstance(raw, str):
            raw = raw.replace(';', ',').split(',')
        return [str(a).strip() for a in raw if str(a).strip()]

    return {'to': addresses('admin_to'), 'cc': addresses('admin_cc'), 'enabled': bool(cfg.get('admin_notify', True))}


def build_shop_round_email_content(req_data, room_data, requester_data, shops, attendees, add_req_data=None):
    """Plain text and HTML for the shop round notification."""
    add_req_data = add_req_data or {}
    pairs = [
        ('Request Number', req_data.get('request_number', '')),
        ('Meeting Title', req_data.get('meeting_title', '')),
        ('Date', req_data.get('request_date', '')),
        ('Time', f"{req_data.get('start_time', '')} to {req_data.get('end_time', '')}"),
        ('Conference Room', room_data.get('room_name', '')),
        ('Shop Round', shops),
        ('Project / Debit Code', req_data.get('project_code', '')),
    ]
    people = [
        ('L&T team', attendees.get('internal', 0)),
        ('Customer guests', attendees.get('customer', 0)),
        ('Visitors / external guests', attendees.get('visitor', 0)),
        ('Other than customers', attendees.get('other', 0)),
        ('Foreign nationals', attendees.get('foreign', 0)),
        ('Total', attendees.get('total', 0)),
    ]
    extras = []
    if add_req_data.get('helmet_count'):
        extras.append(('Safety helmets', add_req_data.get('helmet_count')))
    if add_req_data.get('buggy_required'):
        extras.append(('Buggy', add_req_data.get('buggy_count') or 'Yes'))
    if add_req_data.get('photographer_type') not in (None, '', 'NOT_REQUIRED', 'NONE'):
        extras.append(('Photographer', add_req_data.get('photographer_type')))
    who = [
        ('Booked by', f"{requester_data.get('name', '')} (Emp ID: {requester_data.get('employee_id', '')})"),
        ('Department', requester_data.get('department_name', '')),
        ('Email', requester_data.get('email', '')),
    ]

    subject = _line(f"[Shop Round] {req_data.get('request_number', '')} - {req_data.get('meeting_title', '')} "
                    f"({req_data.get('request_date', '')} {req_data.get('start_time', '')})", 250)

    def text_block(title, rows):
        return title + "\n" + "-" * 60 + "\n" + "\n".join(f"* {k:<28}: {v}" for k, v in rows) + "\n"

    body_text = ("SSC ADMIN SERVICES PORTAL - SHOP ROUND NOTIFICATION\n" + "=" * 60 + "\n\n"
                 "A conference room booking has been submitted with a SHOP ROUND. Please make the arrangements.\n\n"
                 + text_block("BOOKING", pairs) + "\n" + text_block("GUESTS", people) + "\n"
                 + (text_block("SAFETY & EXTRAS", extras) + "\n" if extras else "")
                 + text_block("REQUESTER", who) + "\nAutomated notification from the SSC Admin Services Portal.\n")

    def html_rows(rows):
        return "".join(f"<tr><td style='padding:6px 10px;border-bottom:1px solid #F1F5F9;color:#64748B;width:38%'>{_html.escape(str(k))}</td>"
                       f"<td style='padding:6px 10px;border-bottom:1px solid #F1F5F9;font-weight:700;color:#0F172A'>{_html.escape(str(v))}</td></tr>"
                       for k, v in rows)

    def html_block(title, rows):
        return (f"<div style='font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:#64748B;margin:18px 0 6px'>"
                f"{_html.escape(title)}</div><table style='width:100%;border-collapse:collapse;font-size:13.5px'>{html_rows(rows)}</table>")

    body_html = ("<!DOCTYPE html><html><head><meta charset='utf-8'></head>"
                 "<body style=\"font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#F8FAFC;margin:0;padding:20px;color:#1E293B\">"
                 "<div style='max-width:640px;margin:0 auto;background:#fff;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden'>"
                 "<div style='background:linear-gradient(135deg,#002B49,#0B4F6C);color:#fff;padding:22px 26px'>"
                 "<div style='font-size:19px;font-weight:800'>L&amp;T Precision Engineering &amp; Systems</div>"
                 "<div style='font-size:13px;color:#93C5FD'>SSC Admin Services Portal</div>"
                 "<div style='display:inline-block;margin-top:10px;background:#F59E0B;color:#78350F;font-size:11px;font-weight:800;"
                 "padding:4px 10px;border-radius:20px;text-transform:uppercase'>Shop round requested</div></div>"
                 "<div style='padding:22px 26px'>"
                 "<p style='margin:0;font-size:13.5px;line-height:1.5'>A conference room booking has been submitted with a "
                 "<strong>shop round</strong>. Please make the arrangements.</p>"
                 + html_block("Booking", pairs) + html_block("Guests", people)
                 + (html_block("Safety & extras", extras) if extras else "") + html_block("Requester", who)
                 + "</div><div style='background:#F8FAFC;border-top:1px solid #E2E8F0;padding:14px 26px;font-size:12px;color:#64748B;"
                   "text-align:center'>Automated notification from the SSC Admin Services Portal.</div></div></body></html>")
    return subject, body_text, body_html


def send_shop_round_email(conn, req_data, room_data, requester_data, shops, attendees, add_req_data=None):
    """Tell the configured people that a booking asks for a shop round. Does nothing until To addresses are configured."""
    rec = get_shop_round_recipients(conn)
    if not rec['enabled'] or not rec['to']:
        return {'success': False, 'status': 'NOT_CONFIGURED', 'recipients': [], 'cc': []}
    subject, body_text, body_html = build_shop_round_email_content(req_data, room_data, requester_data, shops, attendees, add_req_data)
    return _deliver(conn, req_data.get('id'), rec['to'], rec['cc'], subject, body_text, body_html, console_lines=(
        f"Shop round: {shops} | Room: {room_data.get('room_name')} | Date: {req_data.get('request_date')} {req_data.get('start_time')}",
        f"Requester: {requester_data.get('name')} ({requester_data.get('department_name')})"))


def send_test_email(conn, custom_recipients=None):
    """Dispatch a test email to verify IT notification configuration."""
    recipients = custom_recipients or get_recipient_emails(conn)
    dummy_req = {
        'id': None,
        'request_number': 'TEST-IT-NOTIF-001',
        'meeting_title': 'Test IT Sound System Setup Notification',
        'request_date': datetime.now().strftime("%Y-%m-%d"),
        'start_time': '10:00',
        'end_time': '11:00',
        'project_code': 'PRJ-TEST-IT',
        'priority': 'NORMAL',
        'total_attendees': 15
    }
    dummy_room = {
        'room_name': 'Chanakya Board Room',
        'room_location': 'Main Building - 2nd Floor',
        'room_capacity': 25
    }
    dummy_requester = {
        'name': 'Rajesh Gupta',
        'employee_id': 'EXEC001',
        'department_name': 'Corporate Services (Super Admin)',
        'email': 'rajesh.gupta@lntpes.com'
    }
    
    return send_it_sound_system_email(conn, dummy_req, dummy_room, dummy_requester)
