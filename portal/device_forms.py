"""
Laptop & Mobile Forms module.

Digital versions of four hard-copy forms (Laptop Gate Pass, Smart Mobile Phone - EMP, Non-Smart
Mobile Phone (Without Camera), Smart Mobile Phone - TPC) with a single Department-Head (DH) approval step,
sequential form numbers per category, a printable official form, a validity / expiry countdown
and a Security Console.

Everything lives under /api/device-forms and is called from server.py through handle().
Authorization is enforced here, on the server:
  * the initiator can only see and edit their own forms (drafts / returned only);
  * only a Department Head can approve: the initiator picks one, and only the chosen DH can act on a pending form;
  * the Security Console is for admins and users granted security access.
"""
import calendar
import json
import re
import threading
import uuid
from datetime import date, datetime, timedelta

from portal import mailer

ADMIN_ROLES = ('SUPER_ADMIN', 'ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR')
APPROVER_ROLE = 'DEPARTMENT_HEAD'      # the only role that can approve, return or reject these forms

FORM_TYPES = {
    'laptop_gate_pass': {
        'title': 'Laptop Gate Pass – SSC Employees',
        'short': 'Laptop Gate Pass',
        'doc_no': 'Refer Circular 12 Dated 02 Apr 16',
        'prefix': 'LGP', 'kind': 'laptop', 'group': 'laptop',
    },
    # mobile permissions have a fixed validity per category (counted from the DH approval date)
    'mobile_emp': {
        'title': 'Permission for Smart Mobile Phone – EMP',
        'short': 'Smart Mobile – EMP',
        'doc_no': 'MOBREQ/EMP/2019, R1, Date: 01.04.2026',
        'prefix': 'EMP', 'kind': 'mobile', 'group': 'mobile',
        'validity_months': 12, 'validity_label': '1 Year',
    },
    'mobile_tpc_nocam': {
        'title': 'Permission for Non-Smart Mobile Phone (Without Camera)',
        'short': 'Non-Smart Mobile (Without Camera)',
        'doc_no': 'MOBREQ/TPC/2019, R1, Date: 01.04.2026',
        'prefix': 'TPC', 'kind': 'tpc', 'group': 'mobile',
        'validity_months': 6, 'validity_label': '6 Months',
    },
    'mobile_tpc01': {
        'title': 'Permission for Smart Mobile Phone – TPC',
        'short': 'Smart Mobile – TPC',
        'doc_no': 'MOBREQ/TPC/2019, R1, Date: 01.04.2026',
        'prefix': 'TPC01', 'kind': 'mobile', 'group': 'mobile',
        'validity_months': 3, 'validity_label': '3 Months',
    },
}

STATUS_LABELS = {
    'draft': 'Draft',
    'pending_authority': 'Pending DH Approval',
    'approved': 'Approved',
    'rejected': 'Rejected',
    'returned': 'Returned',
}
EDITABLE = ('draft', 'returned')
EXPIRY_WARN_DAYS = 30
MOBILE_ROWS = 5
MOBILE_ROW_FIELDS = ('name', 'ps_no', 'cadre', 'dh', 'landline', 'make', 'model', 'validity')  # validity is set by the category

# field -> kind ('text' | 'date' | 'flag'); anything not listed is dropped
FIELDS = {
    'laptop': {
        'date_of_issue': 'date', 'valid_upto': 'date', 'pass_no': 'text', 'name': 'text', 'ps_no': 'text',
        'dept_code': 'text', 'asset_no': 'text', 'serial_no': 'text', 'make_model': 'text',
        'accessory_power': 'text', 'accessory_mouse': 'text', 'accessory_other': 'text',
    },
    'mobile': dict(
        [('dept_name', 'text'), ('dept_code', 'text'), ('declarations_agreed', 'flag')] +
        [('row_%d_%s' % (i, f), 'text') for i in range(MOBILE_ROWS) for f in MOBILE_ROW_FIELDS]),
    'tpc': {
        'company_name': 'text', 'representative': 'text', 'vendor_code': 'text', 'mobile_number': 'text',
        'make_model': 'text', 'certification_agreed': 'flag', 'validity': 'text',
    },
}
FIELD_LABELS = {
    'date_of_issue': 'Date of Issue', 'valid_upto': 'Valid Upto', 'name': 'Name', 'ps_no': 'PS No',
    'company_name': "Company's / Contractor's Name", 'representative': 'Name of Representative',
}

_DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
_PHONE_RE = re.compile(r'^[0-9+\-\s]{7,15}$')
_CTRL_RE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]')
_DUR_RE = re.compile(r'(\d+)\s*(year|yr|month|mon|week|wk|day)', re.I)
_ref_lock = threading.Lock()


class Problem(Exception):
    """A user-facing validation or permission problem."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


# ----------------------------------------------------------------------------------------------
# Schema
# ----------------------------------------------------------------------------------------------
def init_tables(conn):
    cur = conn.cursor()
    cur.execute("""
    CREATE TABLE IF NOT EXISTS device_forms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reference_no TEXT UNIQUE NOT NULL,
        serial_no INTEGER,
        form_type TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        approver_id INTEGER,
        status TEXT NOT NULL DEFAULT 'draft',
        form_data TEXT NOT NULL DEFAULT '{}',
        last_comment TEXT,
        submitted_at TEXT,
        decision_at TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (approver_id) REFERENCES users(id)
    )""")
    cur.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_device_forms_serial ON device_forms(form_type, serial_no) "
                "WHERE serial_no IS NOT NULL")
    cur.execute("CREATE INDEX IF NOT EXISTS ix_device_forms_user ON device_forms(user_id)")
    cur.execute("CREATE INDEX IF NOT EXISTS ix_device_forms_approver ON device_forms(approver_id, status)")
    cur.execute("""
    CREATE TABLE IF NOT EXISTS device_form_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        form_id INTEGER,
        user_id INTEGER,
        action TEXT NOT NULL,
        details TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (form_id) REFERENCES device_forms(id) ON DELETE CASCADE
    )""")
    cur.execute("""
    CREATE TABLE IF NOT EXISTS device_access (
        user_id INTEGER PRIMARY KEY,
        is_approver INTEGER NOT NULL DEFAULT 0,
        is_security INTEGER NOT NULL DEFAULT 0,
        granted_by INTEGER,
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (user_id) REFERENCES users(id)
    )""")
    cur.execute("""
    CREATE TABLE IF NOT EXISTS device_security_checks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        officer_id INTEGER NOT NULL,
        employee_id INTEGER NOT NULL,
        outcome TEXT NOT NULL DEFAULT 'viewed',
        note TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (officer_id) REFERENCES users(id),
        FOREIGN KEY (employee_id) REFERENCES users(id)
    )""")
    conn.commit()


# ----------------------------------------------------------------------------------------------
# Helpers
# ----------------------------------------------------------------------------------------------
def _now():
    return datetime.now().strftime('%Y-%m-%d %H:%M:%S')


def _is_admin(user):
    return bool(user) and user.get('role_name') in ADMIN_ROLES


def _access_row(conn, user_id):
    row = conn.execute("SELECT is_approver, is_security FROM device_access WHERE user_id = ?", (user_id,)).fetchone()
    return (bool(row['is_approver']), bool(row['is_security'])) if row else (False, False)


def can_approve(conn, user):
    """Only a Department Head approves. Administrators and Super Admins do not, and granting access does not change that."""
    return bool(user) and user.get('role_name') == APPROVER_ROLE


def can_security(conn, user):
    if not user:
        return False
    return _is_admin(user) or _access_row(conn, user['id'])[1]


def _user_brief(conn, user_id):
    if not user_id:
        return None
    row = conn.execute("""
        SELECT u.id, u.name, u.employee_id, u.email, u.designation, d.department_name
        FROM users u LEFT JOIN departments d ON u.department_id = d.id WHERE u.id = ?""", (user_id,)).fetchone()
    if not row:
        return None
    return {'id': row['id'], 'name': row['name'], 'employee_id': row['employee_id'],
            'department': row['department_name'] or '', 'designation': row['designation'] or ''}


def approver_candidates(conn, exclude_id=None):
    """Who can be chosen as the approver: every active Department Head, and nobody else (never the person asking)."""
    rows = conn.execute("""
        SELECT u.id, u.name, u.employee_id, u.designation, d.department_name
        FROM users u
        JOIN roles r ON u.role_id = r.id
        LEFT JOIN departments d ON u.department_id = d.id
        WHERE u.is_active = 1 AND r.name = ?
        ORDER BY u.name COLLATE NOCASE""", (APPROVER_ROLE,)).fetchall()
    return [{'id': r['id'], 'name': r['name'], 'employee_id': r['employee_id'],
             'department': r['department_name'] or '', 'designation': r['designation'] or '', 'role': 'Department Head'}
            for r in rows if r['id'] != exclude_id]


def clean_text(value, limit=120):
    return _CTRL_RE.sub('', str(value if value is not None else '')).strip()[:limit]


def clean_data(form_type, raw):
    """Keep only the known fields of this form, trimmed and type-checked."""
    kind = FORM_TYPES[form_type]['kind']
    raw = raw if isinstance(raw, dict) else {}
    out = {}
    for key, ftype in FIELDS[kind].items():
        value = raw.get(key)
        if ftype == 'flag':
            out[key] = '1' if str(value).strip().lower() in ('1', 'true', 'on', 'yes') else ''
        elif ftype == 'date':
            text = clean_text(value, 10)
            if text and not _DATE_RE.match(text):
                raise Problem("'%s' must be a valid date." % FIELD_LABELS.get(key, key))
            if text:
                try:
                    datetime.strptime(text, '%Y-%m-%d')
                except ValueError:
                    raise Problem("'%s' must be a valid date." % FIELD_LABELS.get(key, key))
            out[key] = text
        else:
            out[key] = clean_text(value, 80 if key.startswith('row_') else 120)
    if kind == 'tpc' and out.get('mobile_number') and not _PHONE_RE.match(out['mobile_number']):
        raise Problem("Mobile Number must contain 7 to 15 digits.")
    # the validity is not chosen by the person filling the form: it is fixed by the category
    label = FORM_TYPES[form_type].get('validity_label')
    if label and kind == 'tpc':
        out['validity'] = label
    elif label and kind == 'mobile':
        for i in range(MOBILE_ROWS):
            filled = any(out.get('row_%d_%s' % (i, f)) for f in MOBILE_ROW_FIELDS if f != 'validity')
            out['row_%d_validity' % i] = label if filled else ''
    return out


def check_complete(form_type, data):
    """Extra rules that apply when the form is submitted for approval."""
    kind = FORM_TYPES[form_type]['kind']
    missing = []
    if kind == 'laptop':
        for key in ('date_of_issue', 'valid_upto', 'name', 'ps_no'):
            if not data.get(key):
                missing.append(FIELD_LABELS[key])
        if data.get('date_of_issue') and data.get('valid_upto') and data['valid_upto'] < data['date_of_issue']:
            raise Problem("'Valid Upto' cannot be before 'Date of Issue'.")
    elif kind == 'tpc':
        for key in ('company_name', 'representative'):
            if not data.get(key):
                missing.append(FIELD_LABELS[key])
        if not data.get('certification_agreed'):
            raise Problem("Please tick the certification before submitting.")
    else:
        if not any(data.get('row_%d_name' % i) for i in range(MOBILE_ROWS)):
            raise Problem("Add at least one person (Name) in the personnel table.")
        if not data.get('declarations_agreed'):
            raise Problem("Please confirm the declarations before submitting.")
    if missing:
        raise Problem("Please fill: %s." % ', '.join(missing))


def device_summary(data):
    parts = []
    for key in ('make_model', 'row_0_device', 'row_0_make', 'row_0_model', 'company_name',
                'asset_no', 'serial_no', 'mobile_number'):
        if data.get(key):
            parts.append(str(data[key]))
    return ' · '.join(parts) if parts else ''


# ----------------------------------------------------------------------------------------------
# Validity / expiry (the countdown starts on the DH approval date)
# ----------------------------------------------------------------------------------------------
def _as_date(value):
    if not value:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value).strip()
    for fmt in ('%Y-%m-%d %H:%M:%S', '%Y-%m-%d'):
        try:
            return datetime.strptime(text[:19] if ' ' in text else text[:10], fmt).date()
        except ValueError:
            continue
    return None


def _add_months(d, months):
    m = d.month - 1 + months
    y = d.year + m // 12
    m = m % 12 + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def _parse_duration(text):
    m = _DUR_RE.search(str(text or ''))
    if not m:
        return None
    n, unit = int(m.group(1)), m.group(2).lower()
    if unit.startswith('y'):
        return 'months', n * 12
    if unit.startswith('mon'):
        return 'months', n
    if unit.startswith('w'):
        return 'days', n * 7
    return 'days', n


def validity_info(row, data):
    start = _as_date(row['decision_at']) or _as_date(row['submitted_at']) or _as_date(row['updated_at'])
    if not start:
        return None
    end = _as_date(data.get('valid_upto'))
    if not end:
        # the validity stored on the form (older forms kept what was typed), else the category's fixed validity
        dur = _parse_duration(data.get('row_0_validity') or data.get('validity'))
        months = FORM_TYPES.get(row['form_type'], {}).get('validity_months')
        if not dur and months:
            dur = ('months', months)
        if dur:
            end = _add_months(start, dur[1]) if dur[0] == 'months' else start + timedelta(days=dur[1])
    if not end:
        return None
    days = (end - date.today()).days
    if days < 0:
        state, label = 'expired', 'Expired %d day%s ago' % (-days, '' if days == -1 else 's')
    elif days == 0:
        state, label = 'expiring', 'Expires today'
    elif days <= EXPIRY_WARN_DAYS:
        state, label = 'expiring', '%d day%s left' % (days, '' if days == 1 else 's')
    else:
        state, label = 'valid', '%d day%s left' % (days, '' if days == 1 else 's')
    return {'start': start.isoformat(), 'end': end.isoformat(), 'days': days, 'state': state, 'label': label}


# ----------------------------------------------------------------------------------------------
# Serialising
# ----------------------------------------------------------------------------------------------
def _form_out(conn, row, detail=False):
    data = json.loads(row['form_data'] or '{}')
    cfg = FORM_TYPES.get(row['form_type'], {})
    out = {
        'id': row['id'],
        'reference_no': row['reference_no'] if row['serial_no'] else 'Draft',
        'serial_no': row['serial_no'],
        'form_type': row['form_type'],
        'form_title': cfg.get('title', row['form_type']),
        'form_short': cfg.get('short', row['form_type']),
        'group': cfg.get('group', ''),
        'status': row['status'],
        'status_label': STATUS_LABELS.get(row['status'], row['status']),
        'owner': _user_brief(conn, row['user_id']),
        'approver': _user_brief(conn, row['approver_id']),
        'submitted_at': row['submitted_at'],
        'decision_at': row['decision_at'],
        'updated_at': row['updated_at'],
        'last_comment': row['last_comment'] or '',
        'device': device_summary(data),
        'validity': validity_info(row, data) if row['status'] == 'approved' else None,
        'stuck': is_stuck(conn, row),
    }
    if detail:
        out['data'] = data
        out['doc_no'] = cfg.get('doc_no', '')
        out['audit'] = [dict(a) for a in conn.execute("""
            SELECT a.action, a.details, a.created_at, u.name AS user_name
            FROM device_form_audit a LEFT JOIN users u ON a.user_id = u.id
            WHERE a.form_id = ? ORDER BY a.id DESC""", (row['id'],)).fetchall()]
    return out


def _get_form(conn, form_id):
    return conn.execute("SELECT * FROM device_forms WHERE id = ?", (form_id,)).fetchone()


def is_stuck(conn, row):
    """A submitted form whose chosen approver can no longer decide it (deactivated, or no longer a Department Head)."""
    if row['status'] != 'pending_authority':
        return False
    if not row['approver_id']:
        return True
    ok = conn.execute("""SELECT 1 FROM users u JOIN roles r ON u.role_id = r.id
                         WHERE u.id = ? AND u.is_active = 1 AND r.name = ?""", (row['approver_id'], APPROVER_ROLE)).fetchone()
    return not ok


def _can_view(conn, user, row):
    return (row['user_id'] == user['id'] or row['approver_id'] == user['id'] or can_security(conn, user))


def _can_reassign(conn, user, row):
    """The person who submitted it may change the approver while it waits; an admin only when it is stuck."""
    if row['status'] != 'pending_authority':
        return False
    return row['user_id'] == user['id'] or (_is_admin(user) and is_stuck(conn, row))


def _audit(conn, form_id, user_id, action, details=''):
    conn.execute("INSERT INTO device_form_audit (form_id, user_id, action, details) VALUES (?, ?, ?, ?)",
                 (form_id, user_id, action, details[:500]))


def _notify(conn, to_user_id, title, message, mail=None):
    if to_user_id:
        conn.execute("""INSERT INTO notifications (user_id, request_id, notification_type, title, message, is_read)
                        VALUES (?, NULL, 'DEVICE_FORM', ?, ?, 0)""", (to_user_id, title[:200], message[:500]))
        mailer.queue_mail(conn, to_user_id, 'DEVICE_FORM', None, title[:200], message[:500], detail=mail)


def _form_rows(form_type, data, ref):
    """Label / value rows describing a form in a letter."""
    dash = mailer.DASH
    rows = [('Reference', ref), ('Form', FORM_TYPES[form_type]['title'])]
    device = ' '.join(str(data.get(k) or '').strip() for k in ('make_model',)).strip()
    if data.get('serial_no'):
        device += (', ' if device else '') + 'Serial No. %s' % data['serial_no']
    if device:
        rows.append(('Device', device))
    if data.get('asset_no'):
        rows.append(('Asset No.', data['asset_no']))
    if data.get('mobile_number'):
        rows.append(('Mobile number', data['mobile_number']))
    if data.get('date_of_issue') or data.get('valid_upto'):
        rows.append(('Valid from %s to' % dash, '%s %s %s' % (mailer._pretty_date(data.get('date_of_issue')), dash,
                                                               mailer._pretty_date(data.get('valid_upto')))))
    return rows


def _decision_mail(row, data, ref, approver, action, comments):
    """Letter wording for the initiator once the approver has decided."""
    title = FORM_TYPES[row['form_type']]['title']
    role = 'Department Head' if approver.get('role_name') == 'DEPARTMENT_HEAD' else \
        str(approver.get('role_name') or '').replace('_', ' ').title()
    rows = _form_rows(row['form_type'], data, ref)
    rows.append(('Decided by', '%s, %s' % (approver['name'], role)))
    if action == 'approve':
        gate = FORM_TYPES[row['form_type']]['kind'] == 'laptop'
        return {'subject': '%s Issued %s Reference %s' % (title, mailer.DASH, ref) if gate
                else '%s Approved %s Reference %s' % (title, mailer.DASH, ref),
                'intro': 'Your %s has been approved by %s (%s).' % (title, approver['name'], role),
                'outro': ('Please carry a printed copy or show the digital pass at the gate. The device must be returned '
                          'on or before the expiry date.') if gate else
                         'Please carry the approved permission with you and show it at the gate when asked.',
                'button': 'View Form', 'rows': rows}
    returned = action == 'return'
    return {'subject': '%s %s %s Reference %s' % (title, 'Returned for Correction' if returned else 'Not Approved',
                                                  mailer.DASH, ref),
            'intro': ('Your %s has been returned to you by %s (%s). Kindly make the corrections below and resubmit it.'
                      if returned else
                      'We regret to inform you that your %s could not be approved by %s (%s).') % (title, approver['name'], role),
            'message': ('Remarks: ' + comments) if comments else '', 'button': 'View Form', 'rows': rows}


def _allocate_reference(conn, form_type):
    prefix = FORM_TYPES[form_type]['prefix']
    with _ref_lock:
        current = conn.execute("SELECT MAX(serial_no) AS m FROM device_forms WHERE form_type = ?",
                               (form_type,)).fetchone()['m'] or 0
        nxt = current + 1
        return nxt, '%s-%04d' % (prefix, nxt)


# ----------------------------------------------------------------------------------------------
# Request handling
# ----------------------------------------------------------------------------------------------
def handle(h, method, path, query, body, conn, user):
    """Serve /api/device-forms/*. Returns True when the path belongs to this module."""
    if path != '/api/device-forms' and not path.startswith('/api/device-forms/'):
        return False
    try:
        result = _route(method, path, query, body or {}, conn, user)
    except Problem as exc:
        h.send_error_json(str(exc), status=exc.status)
        return True
    if result is None:
        h.send_error_json("Not found.", status=404)
    else:
        h.send_json(result)
    return True


def _route(method, path, query, body, conn, user):
    parts = [p for p in path[len('/api/device-forms'):].split('/') if p]

    if method == 'GET':
        if not parts:
            return _list(conn, user, query)
        if parts == ['meta']:
            return _meta(conn, user)
        if parts == ['expiry']:
            return _expiry(conn, user)
        if parts == ['access']:
            return _access_list(conn, user, query)
        if parts[:2] == ['security', 'search'] or parts == ['security']:
            return _security_search(conn, user, query)
        if len(parts) == 3 and parts[:2] == ['security', 'employee'] and parts[2].isdigit():
            return _security_employee(conn, user, int(parts[2]))
        if len(parts) == 1 and parts[0].isdigit():
            return _detail(conn, user, int(parts[0]))
        return None

    if method == 'POST':
        if not parts:
            return _create(conn, user, body)
        if parts == ['access']:
            return _access_set(conn, user, body)
        if len(parts) == 4 and parts[:2] == ['security', 'employee'] and parts[2].isdigit() and parts[3] == 'check':
            return _security_check(conn, user, int(parts[2]), body)
        if len(parts) == 2 and parts[0].isdigit() and parts[1] == 'save':
            return _save(conn, user, int(parts[0]), body)
        if len(parts) == 2 and parts[0].isdigit() and parts[1] == 'action':
            return _action(conn, user, int(parts[0]), body)
        if len(parts) == 2 and parts[0].isdigit() and parts[1] == 'reassign':
            return _reassign(conn, user, int(parts[0]), body)
        return None

    if method == 'DELETE':
        if len(parts) == 1 and parts[0].isdigit():
            return _delete(conn, user, int(parts[0]))
        return None
    return None


def _meta(conn, user):
    return {
        'form_types': [{'key': k, 'title': v['title'], 'short': v['short'], 'prefix': v['prefix'],
                        'group': v['group'], 'kind': v['kind'], 'doc_no': v['doc_no'],
                        'validity_label': v.get('validity_label', '')}
                       for k, v in FORM_TYPES.items()],
        'status_labels': STATUS_LABELS,
        'can_approve': can_approve(conn, user),
        'can_security': can_security(conn, user),
        'is_admin': _is_admin(user),
        'approvers': approver_candidates(conn, exclude_id=user['id']),
        'stuck_count': _stuck_count(conn) if _is_admin(user) else 0,
        'pending_count': conn.execute(
            "SELECT COUNT(*) AS n FROM device_forms WHERE approver_id = ? AND status = 'pending_authority'",
            (user['id'],)).fetchone()['n'],
        'warn_days': EXPIRY_WARN_DAYS,
    }


def _list(conn, user, query):
    scope = (query.get('scope', ['mine'])[0] or 'mine')
    status = (query.get('status', [''])[0] or '').strip()
    term = (query.get('q', [''])[0] or '').strip()[:80]
    sql = "SELECT * FROM device_forms WHERE 1=1"
    args = []
    if scope == 'approvals':
        sql += " AND approver_id = ? AND status = 'pending_authority'"
        args.append(user['id'])
        order = "submitted_at ASC"
    elif scope == 'stuck':
        if not _is_admin(user):
            raise Problem("Only an administrator can see forms that are waiting on an unavailable approver.", 403)
        rows = [r for r in conn.execute("SELECT * FROM device_forms WHERE status = 'pending_authority' "
                                        "ORDER BY submitted_at ASC LIMIT 300").fetchall() if is_stuck(conn, r)]
        return {'forms': [_form_out(conn, r) for r in rows]}
    elif scope == 'registry':
        if not can_security(conn, user):
            raise Problem("The registry is restricted to the security team.", 403)
        order = "updated_at DESC"
        if status in STATUS_LABELS:
            sql += " AND status = ?"
            args.append(status)
        if term:
            like = '%' + term.replace('%', '').replace('_', '') + '%'
            sql += """ AND (reference_no LIKE ? OR user_id IN (SELECT id FROM users WHERE name LIKE ?
                       OR employee_id LIKE ?))"""
            args += [like, like, like]
    else:
        sql += " AND user_id = ?"
        args.append(user['id'])
        order = "updated_at DESC"
    sql += " ORDER BY " + order + " LIMIT 300"
    rows = conn.execute(sql, args).fetchall()
    return {'forms': [_form_out(conn, r) for r in rows]}


def _detail(conn, user, form_id):
    row = _get_form(conn, form_id)
    if not row or not _can_view(conn, user, row):
        raise Problem("Form not found.", 404)
    out = _form_out(conn, row, detail=True)
    is_owner = row['user_id'] == user['id']
    out['is_owner'] = is_owner
    out['can_edit'] = is_owner and row['status'] in EDITABLE
    out['can_act'] = row['status'] == 'pending_authority' and row['approver_id'] == user['id'] and can_approve(conn, user)
    out['can_reassign'] = _can_reassign(conn, user, row)
    out['reassign_options'] = [c for c in approver_candidates(conn, exclude_id=row['user_id'])
                               if c['id'] != row['approver_id']] if out['can_reassign'] else []
    return {'form': out}


def _create(conn, user, body):
    """Create a form from what the person entered. Nothing is stored until they save a draft or submit."""
    form_type = str(body.get('form_type') or '')
    if form_type not in FORM_TYPES:
        raise Problem("Choose a valid form.")
    if 'data' not in body:
        # an out-of-date page that still creates empty forms on "open": refuse instead of storing junk
        raise Problem("This page is out of date. Please reload it (Ctrl+F5) and try again.", 409)
    data = clean_data(form_type, {})
    ref = 'DRAFT-' + uuid.uuid4().hex.upper()[:8]
    cur = conn.execute("""INSERT INTO device_forms (reference_no, form_type, user_id, status, form_data)
                          VALUES (?, ?, ?, 'draft', ?)""", (ref, form_type, user['id'], json.dumps(data)))
    form_id = cur.lastrowid
    _audit(conn, form_id, user['id'], 'created', FORM_TYPES[form_type]['title'])
    try:
        result = _save(conn, user, form_id, body)
    except Exception:
        conn.rollback()           # a rejected save leaves nothing behind
        raise
    result['id'] = form_id
    return result


def _save(conn, user, form_id, body):
    row = _get_form(conn, form_id)
    if not row or row['user_id'] != user['id']:
        raise Problem("Form not found.", 404)
    if row['status'] not in EDITABLE:
        raise Problem("This form has been submitted and can no longer be edited.", 409)

    data = clean_data(row['form_type'], body.get('data'))
    submit = bool(body.get('submit'))
    approver_id = body.get('approver_id')
    approver_id = int(approver_id) if str(approver_id or '').isdigit() else None

    if not submit:
        conn.execute("UPDATE device_forms SET form_data = ?, approver_id = ?, updated_at = ? WHERE id = ?",
                     (json.dumps(data), approver_id if approver_id else row['approver_id'], _now(), form_id))
        _audit(conn, form_id, user['id'], 'saved', '')
        conn.commit()
        return {'success': True, 'message': 'Draft saved.'}

    check_complete(row['form_type'], data)
    approver = conn.execute("SELECT id, name, is_active FROM users WHERE id = ?", (approver_id,)).fetchone() \
        if approver_id else None
    if not approver or not approver['is_active'] or approver['id'] == user['id']:
        raise Problem("Please choose your approver (DH) before submitting.")
    cand = approver_candidates(conn, exclude_id=user['id'])
    if approver['id'] not in [c['id'] for c in cand]:
        raise Problem("Only a Department Head can approve these forms. Choose a Department Head.")

    was_returned = row['status'] == 'returned'
    serial, ref = row['serial_no'], row['reference_no']
    if not serial:
        serial, ref = _allocate_reference(conn, row['form_type'])
    now = _now()
    conn.execute("""UPDATE device_forms SET form_data = ?, approver_id = ?, status = 'pending_authority',
                    serial_no = ?, reference_no = ?, submitted_at = ?, decision_at = NULL, last_comment = NULL,
                    updated_at = ? WHERE id = ?""",
                 (json.dumps(data), approver['id'], serial, ref, now, now, form_id))
    event = 'resubmitted' if was_returned else 'submitted'
    _audit(conn, form_id, user['id'], event, '%s sent to %s' % (ref, approver['name']))
    _notify(conn, approver['id'],
            'Form %s awaiting your approval' % ref,
            '%s %s "%s" (%s) and selected you as the approving DH.' % (
                user['name'], 'resubmitted' if was_returned else 'submitted', FORM_TYPES[row['form_type']]['title'], ref),
            mail={'subject': 'Action Required: Approval of %s %s %s' % (FORM_TYPES[row['form_type']]['title'], mailer.DASH, ref),
                  'intro': 'A form has been %s and is awaiting your approval as Department Head.' % event,
                  'outro': 'Kindly review the form using the link below.', 'button': 'Review Form',
                  'rows': _form_rows(row['form_type'], data, ref) + [
                      ('Requested by', '%s (PS %s)' % (user['name'], user.get('employee_id') or ''))]})
    conn.commit()
    return {'success': True, 'reference_no': ref, 'approver': approver['name'],
            'message': '%s successfully. Sent to %s for DH approval.' % (
                'Resubmitted' if was_returned else 'Submitted', approver['name'])}


def _action(conn, user, form_id, body):
    row = _get_form(conn, form_id)
    if not row or not _can_view(conn, user, row):
        raise Problem("Form not found.", 404)
    if row['status'] != 'pending_authority' or not (row['approver_id'] == user['id'] and can_approve(conn, user)):
        raise Problem("This form is not awaiting your action.", 409)
    action = str(body.get('action') or '')
    comments = clean_text(body.get('comments'), 500)
    if action not in ('approve', 'return', 'reject'):
        raise Problem("Unknown action.")
    if action in ('return', 'reject') and not comments:
        raise Problem("Please add a remark so the initiator knows why.")
    status = {'approve': 'approved', 'return': 'returned', 'reject': 'rejected'}[action]
    conn.execute("""UPDATE device_forms SET status = ?, last_comment = ?, decision_at = ?, updated_at = ?
                    WHERE id = ?""", (status, comments, _now(), _now(), form_id))
    _audit(conn, form_id, user['id'], action, comments)
    verb = {'approve': 'APPROVED', 'return': 'RETURNED for correction', 'reject': 'REJECTED'}[action]
    _notify(conn, row['user_id'], 'Form %s %s' % (row['reference_no'], verb.split()[0].lower()),
            'Your "%s" (%s) was %s by %s.%s' % (FORM_TYPES[row['form_type']]['title'], row['reference_no'], verb,
                                                 user['name'], (' Remark: ' + comments) if comments else ''),
            mail=_decision_mail(row, json.loads(row['form_data'] or '{}'), row['reference_no'], user, action, comments))
    conn.commit()
    return {'success': True, 'status': status}


def _stuck_count(conn):
    rows = conn.execute("SELECT * FROM device_forms WHERE status = 'pending_authority'").fetchall()
    return sum(1 for r in rows if is_stuck(conn, r))


def _reassign(conn, user, form_id, body):
    """Hand a waiting form to another Department Head (the owner at any time; an admin when the approver is unavailable)."""
    row = _get_form(conn, form_id)
    if not row or not _can_view(conn, user, row):
        raise Problem("Form not found.", 404)
    if not _can_reassign(conn, user, row):
        raise Problem("The approver of this form cannot be changed.", 409)
    new_id = body.get('approver_id')
    new_id = int(new_id) if str(new_id or '').isdigit() else None
    cand = {c['id']: c for c in approver_candidates(conn, exclude_id=row['user_id'])}
    if not new_id or new_id not in cand:
        raise Problem("Choose a Department Head to take over this form.")
    if new_id == row['approver_id']:
        raise Problem("That Department Head already has this form.")
    new = cand[new_id]
    old = _user_brief(conn, row['approver_id'])
    reason = clean_text(body.get('reason'), 200)
    conn.execute("UPDATE device_forms SET approver_id = ?, updated_at = ? WHERE id = ?", (new_id, _now(), form_id))
    detail = '%s to %s%s' % ('from %s' % old['name'] if old else 'set', new['name'], (' (%s)' % reason) if reason else '')
    _audit(conn, form_id, user['id'], 'approver changed', detail)
    data = json.loads(row['form_data'] or '{}')
    ref = row['reference_no']
    title = FORM_TYPES[row['form_type']]['title']
    owner = _user_brief(conn, row['user_id']) or {}
    _notify(conn, new_id, 'Form %s awaiting your approval' % ref,
            '%s is now waiting for your approval as Department Head: "%s" (%s) from %s.' % (ref, title, ref, owner.get('name', '')),
            mail={'subject': 'Action Required: Approval of %s %s %s' % (title, mailer.DASH, ref),
                  'intro': 'A form has been passed to you and is awaiting your approval as Department Head.',
                  'outro': 'Kindly review the form using the link below.', 'button': 'Review Form',
                  'rows': _form_rows(row['form_type'], data, ref) + [
                      ('Requested by', '%s (PS %s)' % (owner.get('name', ''), owner.get('employee_id') or ''))]})
    if row['user_id'] != user['id']:
        _notify(conn, row['user_id'], 'Form %s has a new approver' % ref,
                'Your "%s" (%s) was passed to %s for approval by %s.' % (title, ref, new['name'], user['name']))
    conn.commit()
    return {'success': True, 'approver': new['name'], 'message': 'Sent to %s for DH approval.' % new['name']}


def _delete(conn, user, form_id):
    row = _get_form(conn, form_id)
    if not row or row['user_id'] != user['id']:
        raise Problem("Form not found.", 404)
    if row['status'] not in EDITABLE:
        raise Problem("Only drafts or returned forms can be deleted.", 409)
    conn.execute("DELETE FROM device_form_audit WHERE form_id = ?", (form_id,))
    conn.execute("DELETE FROM device_forms WHERE id = ?", (form_id,))
    conn.commit()
    return {'success': True}


# ---- Security Console ------------------------------------------------------------------------
def _require_security(conn, user):
    if not can_security(conn, user):
        raise Problem("The Security Console is restricted to the security team.", 403)


def _security_search(conn, user, query):
    _require_security(conn, user)
    term = (query.get('q', [''])[0] or '').strip()[:80]
    if not term:
        return {'results': []}
    like = '%' + term.replace('%', '').replace('_', '') + '%'
    rows = conn.execute("""
        SELECT u.id, u.name, u.employee_id, u.email, d.department_name
        FROM users u LEFT JOIN departments d ON u.department_id = d.id
        WHERE u.name LIKE ? OR u.employee_id LIKE ? OR u.email LIKE ? OR d.department_name LIKE ?
        ORDER BY u.name COLLATE NOCASE LIMIT 40""", (like, like, like, like)).fetchall()
    results = []
    for r in rows:
        counts = {'laptop': 0, 'mobile': 0, 'pending': 0}
        for f in conn.execute("SELECT form_type, status FROM device_forms WHERE user_id = ?", (r['id'],)):
            if f['status'] == 'approved':
                counts[FORM_TYPES.get(f['form_type'], {}).get('group', 'mobile')] += 1
            elif f['status'] == 'pending_authority':
                counts['pending'] += 1
        results.append({'id': r['id'], 'name': r['name'], 'employee_id': r['employee_id'], 'email': r['email'],
                        'department': r['department_name'] or '', 'counts': counts})
    return {'results': results}


def _security_employee(conn, user, employee_id):
    _require_security(conn, user)
    emp = _user_brief(conn, employee_id)
    if not emp:
        raise Problem("Employee not found.", 404)
    rows = conn.execute("SELECT * FROM device_forms WHERE user_id = ? AND serial_no IS NOT NULL "
                        "ORDER BY updated_at DESC", (employee_id,)).fetchall()
    forms = [_form_out(conn, r, detail=True) for r in rows]
    conn.execute("INSERT INTO device_security_checks (officer_id, employee_id, outcome) VALUES (?, ?, 'viewed')",
                 (user['id'], employee_id))
    conn.commit()
    checks = [dict(c) for c in conn.execute("""
        SELECT c.outcome, c.note, c.created_at, u.name AS officer
        FROM device_security_checks c LEFT JOIN users u ON c.officer_id = u.id
        WHERE c.employee_id = ? ORDER BY c.id DESC LIMIT 20""", (employee_id,)).fetchall()]
    return {'employee': emp, 'forms': forms, 'checks': checks}


def _security_check(conn, user, employee_id, body):
    _require_security(conn, user)
    if not _user_brief(conn, employee_id):
        raise Problem("Employee not found.", 404)
    outcome = str(body.get('outcome') or 'cleared')
    if outcome not in ('cleared', 'flagged'):
        outcome = 'cleared'
    conn.execute("INSERT INTO device_security_checks (officer_id, employee_id, outcome, note) VALUES (?, ?, ?, ?)",
                 (user['id'], employee_id, outcome, clean_text(body.get('note'), 300)))
    conn.commit()
    return {'success': True}


def _expiry(conn, user):
    _require_security(conn, user)
    rows = conn.execute("SELECT * FROM device_forms WHERE status = 'approved' ORDER BY decision_at").fetchall()
    items = []
    counts = {'valid': 0, 'expiring': 0, 'expired': 0}
    for r in rows:
        out = _form_out(conn, r)
        v = out['validity']
        if not v:
            continue
        counts[v['state']] += 1
        items.append(out)
    items.sort(key=lambda x: x['validity']['end'])
    return {'items': items, 'counts': counts, 'warn_days': EXPIRY_WARN_DAYS}


# ---- Access (who may approve / who is security) ---------------------------------------------
def _require_admin(user):
    if not _is_admin(user):
        raise Problem("Administrator access is required.", 403)


def _access_list(conn, user, query):
    _require_admin(user)
    term = (query.get('q', [''])[0] or '').strip()[:80]
    sql = """SELECT u.id, u.name, u.employee_id, d.department_name, r.name AS role_name,
                    COALESCE(a.is_approver, 0) AS is_approver, COALESCE(a.is_security, 0) AS is_security
             FROM users u JOIN roles r ON u.role_id = r.id
             LEFT JOIN departments d ON u.department_id = d.id
             LEFT JOIN device_access a ON a.user_id = u.id
             WHERE u.is_active = 1"""
    args = []
    if term:
        like = '%' + term.replace('%', '').replace('_', '') + '%'
        sql += " AND (u.name LIKE ? OR u.employee_id LIKE ? OR d.department_name LIKE ?)"
        args += [like, like, like]
    else:
        sql += " AND a.is_security = 1"
    sql += " ORDER BY u.name COLLATE NOCASE LIMIT 60"
    return {'users': [{'id': r['id'], 'name': r['name'], 'employee_id': r['employee_id'],
                       'department': r['department_name'] or '', 'role_name': r['role_name'],
                       'is_admin': r['role_name'] in ADMIN_ROLES, 'is_dh': r['role_name'] == 'DEPARTMENT_HEAD',
                       'is_approver': bool(r['is_approver']), 'is_security': bool(r['is_security'])}
                      for r in conn.execute(sql, args).fetchall()]}


def _access_set(conn, user, body):
    _require_admin(user)
    uid = body.get('user_id')
    if not str(uid or '').isdigit() or not _user_brief(conn, int(uid)):
        raise Problem("User not found.", 404)
    uid = int(uid)
    cur_ap, cur_sec = _access_row(conn, uid)
    is_approver = int(cur_ap)             # approving is for Department Heads only, by role: it cannot be granted here
    is_security = int(bool(body['is_security'])) if 'is_security' in body else int(cur_sec)
    conn.execute("""INSERT INTO device_access (user_id, is_approver, is_security, granted_by, updated_at)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(user_id) DO UPDATE SET is_approver = excluded.is_approver,
                      is_security = excluded.is_security, granted_by = excluded.granted_by,
                      updated_at = excluded.updated_at""",
                 (uid, is_approver, is_security, user['id'], _now()))
    conn.commit()
    return {'success': True}
