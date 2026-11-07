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
DEFAULT_IT_EMAILS = ["it-support@lntpes.com", "av-support@lntpes.com"]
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
    for flag in ('smtp_use_tls', 'smtp_enabled', 'auto_notify_on_submission'):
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
            'auto_notify_on_submission': True
        }
        cursor.execute("""
        INSERT INTO master_data (category, item_key, display_name, default_unit, extra_data, is_active)
        VALUES ('notification_setting', 'IT_TEAM_EMAILS', 'IT Team Sound System Notification Emails', 'email_list', ?, 1)
        """, (json.dumps(setting_data),))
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

def build_it_sound_email_content(req_data, room_data, requester_data, add_req_data=None):
    """Build rich HTML and Plaintext email templates for IT sound system request."""
    req_num = req_data.get('request_number', 'CR-REQ')
    title = req_data.get('meeting_title', 'Conference Meeting')
    req_date = req_data.get('request_date', '')
    start_t = req_data.get('start_time', '')
    end_t = req_data.get('end_time', '')
    project_code = req_data.get('project_code', 'PRJ-N/A')
    priority = req_data.get('priority', 'NORMAL')
    
    room_name = room_data.get('room_name', 'Conference Room')
    room_loc = room_data.get('room_location', room_data.get('location', 'Admin Building'))
    room_cap = room_data.get('room_capacity', room_data.get('capacity', '—'))
    
    req_name = requester_data.get('name', 'Employee')
    req_emp_id = requester_data.get('employee_id', '—')
    req_dept = requester_data.get('department_name', 'Corporate')
    req_email = requester_data.get('email', '—')
    
    total_att = req_data.get('total_attendees', 10)
    
    subject = _line(f"[IT Sound System Action Required] {room_name} - {title} ({req_date} {start_t} - {end_t})", 250)
    
    body_text = f"""======================================================================
L&T PRECISION ENGINEERING & SYSTEMS - SSC ADMIN SERVICES PORTAL
IT SOUND SYSTEM & AUDIO-VISUAL SETUP NOTIFICATION
======================================================================

An executive conference room booking has been submitted requiring IT Sound System / PA Audio setup.

BOOKING & SCHEDULE DETAILS:
----------------------------------------------------------------------
* Request Number  : {req_num}
* Meeting Title   : {title}
* Date of Meeting : {req_date}
* Time Duration   : {start_t} to {end_t}
* Conference Room : {room_name} (Location: {room_loc}, Capacity: {room_cap} seats)
* Expected Pax    : {total_att} attendees
* Project Code    : {project_code}
* Priority        : {priority}

REQUESTER DETAILS:
----------------------------------------------------------------------
* Requester Name  : {req_name} (Emp ID: {req_emp_id})
* Department      : {req_dept}
* Requester Email : {req_email}

ACTION REQUIRED FOR IT & AV TEAM:
----------------------------------------------------------------------
1. Setup and test PA Sound System, podium/wireless microphones, and speakers in {room_name}.
2. Ensure audio visual / VC integration is fully operational at least 15 minutes prior to {start_t} on {req_date}.
3. Assign an IT support technician on standby for this session.

Portal Link: http://localhost:8000 (Request: {req_num})
----------------------------------------------------------------------
Automated notification generated by SSC Admin Services Portal.
"""

    # Everything below is HTML: neutralise markup in values users typed
    req_num, title, req_date, start_t, end_t, project_code, priority = (
        _html.escape(str(v)) for v in (req_num, title, req_date, start_t, end_t, project_code, priority))
    room_name, room_loc, room_cap, total_att = (_html.escape(str(v)) for v in (room_name, room_loc, room_cap, total_att))
    req_name, req_emp_id, req_dept, req_email = (_html.escape(str(v)) for v in (req_name, req_emp_id, req_dept, req_email))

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
    .alert-box {{ background-color: #EFF6FF; border-left: 4px solid #2563EB; padding: 14px 16px; border-radius: 0 8px 8px 0; margin-bottom: 22px; }}
    .alert-title {{ font-weight: 700; color: #1E40AF; font-size: 15px; margin-bottom: 4px; display: flex; align-items: center; gap: 8px; }}
    .alert-desc {{ font-size: 13px; color: #1E3A8A; line-height: 1.5; margin: 0; }}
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
      <div class="header-logo">L&T Precision Engineering & Systems</div>
      <div class="header-sub">SSC Admin Services Portal</div>
      <div class="badge-it">🔊 IT Sound System Setup Required</div>
    </div>

    <div class="content">
      <div class="alert-box">
        <div class="alert-title">🔊 IT Sound System Action Required</div>
        <p class="alert-desc">A conference room booking has been submitted with <strong>IT Sound System = Yes</strong>. Please arrange PA system, microphones, and audio readiness for the specified room and time.</p>
      </div>

      <div class="section-title">📅 Meeting & Schedule Information</div>
      <table class="detail-table">
        <tr><td class="detail-label">Request Number:</td><td class="detail-val">{req_num}</td></tr>
        <tr><td class="detail-label">Meeting Title:</td><td class="detail-val">{title}</td></tr>
        <tr><td class="detail-label">Date of Meeting:</td><td class="detail-val">{req_date}</td></tr>
        <tr><td class="detail-label">Time Duration:</td><td class="detail-val">{start_t} &ndash; {end_t}</td></tr>
        <tr><td class="detail-label">Conference Room:</td><td class="detail-val" style="color: #2563EB;">{room_name} ({room_loc})</td></tr>
        <tr><td class="detail-label">Room Capacity / Pax:</td><td class="detail-val">{total_att} Expected Attendees (Cap: {room_cap})</td></tr>
        <tr><td class="detail-label">Project / Debit Code:</td><td class="detail-val">{project_code}</td></tr>
        <tr><td class="detail-label">Priority:</td><td class="detail-val">{priority}</td></tr>
      </table>

      <div class="section-title">👤 Requester Information</div>
      <table class="detail-table">
        <tr><td class="detail-label">Booked By:</td><td class="detail-val">{req_name} (Emp ID: {req_emp_id})</td></tr>
        <tr><td class="detail-label">Department:</td><td class="detail-val">{req_dept}</td></tr>
        <tr><td class="detail-label">Requester Email:</td><td class="detail-val">{req_email}</td></tr>
      </table>

      <div class="action-box">
        <div class="action-title">🛠️ Action Items for IT & AV Support Team:</div>
        <ul class="action-list">
          <li>Setup wireless / collar microphones, amplifier, and PA audio sound system in <strong>{room_name}</strong>.</li>
          <li>Perform sound checks and audio testing prior to <strong>{start_t}</strong> on <strong>{req_date}</strong>.</li>
          <li>Ensure VC / video conferencing display audio pass-through is fully operational.</li>
        </ul>
      </div>
    </div>

    <div class="footer">
      This is an automated notification from the <strong>SSC Admin Services Portal</strong>.<br>
      L&T Precision Engineering & Systems &bull; Internal IT & Hospitality Operations
    </div>
  </div>
</body>
</html>"""

    return subject, body_text, body_html

def send_it_sound_system_email(conn, req_data, room_data, requester_data, add_req_data=None):
    """Send an email to the IT Team for IT Sound System requests."""
    recipients = get_recipient_emails(conn)
    if not recipients:
        recipients = DEFAULT_IT_EMAILS
        
    subject, body_text, body_html = build_it_sound_email_content(req_data, room_data, requester_data, add_req_data)
    cfg = get_it_notification_config(conn)
    
    recipient_str = ", ".join(recipients)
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
            
            part1 = MIMEText(body_text, 'plain')
            part2 = MIMEText(body_html, 'html')
            msg.attach(part1)
            msg.attach(part2)
            
            if smtp_use_tls:
                context = ssl.create_default_context()
                with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as server:
                    server.starttls(context=context)
                    if smtp_user and smtp_pass:
                        server.login(smtp_user, smtp_pass)
                    server.sendmail(smtp_from, recipients, msg.as_string())
            else:
                with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as server:
                    if smtp_user and smtp_pass:
                        server.login(smtp_user, smtp_pass)
                    server.sendmail(smtp_from, recipients, msg.as_string())
            status = 'SENT'
            print(f"[EMAIL DISPATCHED VIA SMTP to {recipient_str}] Subject: {subject}")
        except Exception as e:
            status = 'FAILED'
            error_msg = str(e)
            print(f"[SMTP SEND ERROR to {recipient_str}]: {e}")
    else:
        status = 'MOCK_SENT'
        print(f"\n================================================================================")
        print(f"[IT NOTIFICATION EMAIL DISPATCHED] -> Recipients: {recipient_str}")
        print(f"Subject: {subject}")
        print(f"Room: {room_data.get('room_name')} | Date: {req_data.get('request_date')} {req_data.get('start_time')}-{req_data.get('end_time')}")
        print(f"Requester: {requester_data.get('name')} ({requester_data.get('department_name')})")
        print(f"================================================================================\n")

    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO email_logs (request_id, recipient_emails, subject, body_html, body_text, status, error_message)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (req_data.get('id'), recipient_str, subject, body_html, body_text, status, error_msg))
    conn.commit()
    
    return {
        'success': status in ('SENT', 'MOCK_SENT'),
        'status': status,
        'recipients': recipients,
        'subject': subject,
        'error': error_msg
    }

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
