"""
Corporate Admin Services Portal - user feedback about the portal itself.

Every signed-in person can send feedback. Only admins can read it, filter it and move it
through a simple workflow (new -> in review -> planned -> resolved / closed) with an internal note.

Routes (all under /api/feedback):
    GET  /meta                  choices for the form (everyone)
    POST /                      send feedback (everyone signed in)
    GET  /                      list + summary (admins only)
    POST /{id}/status           change status / internal note (admins only)
"""

import re
from datetime import datetime

ADMIN_ROLES = ('SUPER_ADMIN', 'ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR')

CATEGORIES = {
    'problem': 'Problem / bug',
    'suggestion': 'Suggestion or new idea',
    'praise': 'Something that works well',
    'question': 'Question / need help',
    'other': 'Other',
}
AREAS = {
    'general': 'Whole portal / general',
    'login': 'Login & my account',
    'conference': 'Conference room booking',
    'pantry': 'Pantry services',
    'flagoff': 'Flag Off ceremony',
    'fat': 'FATs arrangements',
    'industrialVisit': 'Industrial visit',
    'stationery': 'Stationery requirement',
    'laptopMobile': 'Laptop & mobile forms',
    'calendar': 'Schedule & calendar',
    'requests': 'My requests & approvals',
    'reports': 'Reports & analytics',
    'notifications': 'Notifications & e-mails',
    'other': 'Something else',
}
# which part of the portal feedback about a request belongs to
REQUEST_TYPE_AREAS = {
    'CONFERENCE_ROOM': 'conference', 'PANTRY': 'pantry', 'FLAG_OFF': 'flagoff', 'FAT': 'fat',
    'INDUSTRIAL_VISIT': 'industrialVisit', 'STATIONERY': 'stationery',
}
STATUSES = {
    'new': 'New',
    'in_review': 'In review',
    'planned': 'Planned',
    'resolved': 'Resolved',
    'closed': 'Closed',
}

SUBJECT_MAX = 120
MESSAGE_MIN = 10
MESSAGE_MAX = 2000
NOTE_MAX = 1000
DAILY_LIMIT = 10          # per person
LIST_MAX = 500

_CTRL_RE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]')


class Problem(Exception):
    """A user-facing validation or permission problem."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def init_tables(conn):
    conn.execute("""
    CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reference_no TEXT UNIQUE,
        user_id INTEGER,                    -- the sender
        category TEXT NOT NULL,
        area TEXT NOT NULL,
        rating INTEGER NOT NULL,
        subject TEXT NOT NULL,
        message TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new',
        admin_note TEXT,
        handled_by INTEGER,
        handled_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback (status, created_at)")
    # feedback given from My Requests belongs to that request
    try:
        conn.execute("ALTER TABLE feedback ADD COLUMN request_id INTEGER")
    except Exception:
        pass
    conn.execute("CREATE INDEX IF NOT EXISTS idx_feedback_request ON feedback (request_id)")
    conn.commit()


def _now():
    return datetime.now().strftime('%Y-%m-%d %H:%M:%S')


def _clean(value, limit, keep_newlines=False):
    text = _CTRL_RE.sub('', str(value if value is not None else '')).replace('\r\n', '\n').replace('\r', '\n')
    if not keep_newlines:
        text = text.replace('\n', ' ')
    return text.strip()[:limit]


def _is_admin(user):
    return bool(user) and user.get('role_name') in ADMIN_ROLES


# ----------------------------------------------------------------------------------------------
# Request handling
# ----------------------------------------------------------------------------------------------
def handle(h, method, path, query, body, conn, user):
    """Serve /api/feedback/*. Returns True when the path belongs to this module."""
    if path != '/api/feedback' and not path.startswith('/api/feedback/'):
        return False
    try:
        if not user:
            raise Problem("Please log in to continue.", 401)
        result = _route(method, path, query or {}, body or {}, conn, user)
    except Problem as exc:
        h.send_error_json(str(exc), status=exc.status)
        return True
    if result is None:
        h.send_error_json("Not found.", status=404)
    else:
        h.send_json(result)
    return True


def _route(method, path, query, body, conn, user):
    parts = [p for p in path[len('/api/feedback'):].split('/') if p]
    if method == 'GET':
        if parts == ['meta']:
            return _meta(conn, user)
        if not parts:
            return _list(conn, user, query)
        return None
    if method == 'POST':
        if not parts:
            return _create(conn, user, body)
        if len(parts) == 2 and parts[0].isdigit() and parts[1] == 'status':
            return _set_status(conn, user, int(parts[0]), body)
    return None


def _meta(conn, user):
    return {
        'categories': [{'key': k, 'label': v} for k, v in CATEGORIES.items()],
        'areas': [{'key': k, 'label': v} for k, v in AREAS.items()],
        'statuses': [{'key': k, 'label': v} for k, v in STATUSES.items()],
        'is_admin': _is_admin(user),
        'limits': {'subject': SUBJECT_MAX, 'message': MESSAGE_MAX, 'message_min': MESSAGE_MIN, 'note': NOTE_MAX},
    }


def _own_request(conn, user, request_id):
    """The request feedback is about: it must be the sender's own, and it must have been submitted."""
    try:
        request_id = int(request_id)
    except (TypeError, ValueError):
        raise Problem("Unknown request.")
    row = conn.execute("SELECT id, request_number, request_type, status, created_by_id FROM requests WHERE id = ?",
                       (request_id,)).fetchone()
    if not row or row['created_by_id'] != user['id']:
        raise Problem("Request not found.", 404)
    if row['status'] == 'DRAFT':
        raise Problem("Submit the request first; feedback can be given once it has been sent.")
    return row


def request_feedback(conn, request_id):
    """The feedback already sent about a request (the newest one), or None. Used by the request screen."""
    row = conn.execute("""SELECT id, reference_no, rating, category, subject, message, status, created_at
                           FROM feedback WHERE request_id = ? ORDER BY id DESC LIMIT 1""", (request_id,)).fetchone()
    if not row:
        return None
    d = dict(row)
    d['category_label'] = CATEGORIES.get(d['category'], d['category'])
    d['status_label'] = STATUSES.get(d['status'], d['status'])
    return d


def _create(conn, user, body):
    linked = None
    if body.get('request_id') not in (None, ''):
        # feedback about one request: the area follows the request, and one message per request is enough
        linked = _own_request(conn, user, body.get('request_id'))
        if conn.execute("SELECT 1 FROM feedback WHERE request_id = ? AND user_id = ?", (linked['id'], user['id'])).fetchone():
            raise Problem("You have already sent feedback for %s. Thank you!" % linked['request_number'], 409)
        body = dict(body, area=REQUEST_TYPE_AREAS.get(linked['request_type'], 'requests'))
    category = str(body.get('category') or '')
    area = str(body.get('area') or '')
    if category not in CATEGORIES:
        raise Problem("Please choose what kind of feedback this is.")
    if area not in AREAS:
        raise Problem("Please choose which part of the portal this is about.")
    try:
        rating = int(body.get('rating'))
    except (TypeError, ValueError):
        raise Problem("Please rate your overall experience from 1 to 5.")
    if not 1 <= rating <= 5:
        raise Problem("Please rate your overall experience from 1 to 5.")
    subject = _clean(body.get('subject'), SUBJECT_MAX)
    message = _clean(body.get('message'), MESSAGE_MAX, keep_newlines=True)
    if not subject:
        raise Problem("Please add a short subject.")
    if len(message) < MESSAGE_MIN:
        raise Problem("Please describe your feedback in a few words (at least %d characters)." % MESSAGE_MIN)

    today = conn.execute("SELECT COUNT(*) FROM feedback WHERE user_id = ? AND created_at >= date('now', 'localtime')",
                         (user['id'],)).fetchone()[0]
    if today >= DAILY_LIMIT:
        raise Problem("You have sent %d feedback messages today. Please try again tomorrow." % DAILY_LIMIT, 429)

    now = _now()
    cur = conn.execute("""INSERT INTO feedback (user_id, category, area, rating, subject, message, status, created_at, updated_at,
                                                  request_id)
                          VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)""",
                       (user['id'], category, area, rating, subject, message, now, now, linked['id'] if linked else None))
    reference = 'FB-%d-%04d' % (datetime.now().year, cur.lastrowid)
    conn.execute("UPDATE feedback SET reference_no = ? WHERE id = ?", (reference, cur.lastrowid))
    conn.commit()
    return {'success': True, 'reference_no': reference,
            'message': 'Thank you. Your feedback has been sent to the admin team.'}


def _require_admin(user):
    if not _is_admin(user):
        raise Problem("Admin privileges required.", 403)


def _row(r):
    d = dict(r)
    d['category_label'] = CATEGORIES.get(d['category'], d['category'])
    d['area_label'] = AREAS.get(d['area'], d['area'])
    d['status_label'] = STATUSES.get(d['status'], d['status'])
    d['anonymous'] = d.get('user_id') is None
    return d


def _list(conn, user, query):
    _require_admin(user)

    def arg(name, limit=60):
        return (query.get(name, [''])[0] or '').strip()[:limit]

    where, params = [], []
    for column, name, allowed in (('f.status', 'status', STATUSES), ('f.category', 'category', CATEGORIES),
                                  ('f.area', 'area', AREAS)):
        value = arg(name)
        if value:
            if value not in allowed:
                raise Problem("Unknown %s filter." % name)
            where.append('%s = ?' % column)
            params.append(value)
    rating = arg('rating')
    if rating:
        if not rating.isdigit() or not 1 <= int(rating) <= 5:
            raise Problem("Unknown rating filter.")
        where.append('f.rating = ?')
        params.append(int(rating))
    term = arg('q', 80)
    if term:
        like = '%' + term.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
        where.append("(f.subject LIKE ? ESCAPE '\\' OR f.message LIKE ? ESCAPE '\\' OR f.reference_no LIKE ? ESCAPE '\\' "
                     "OR u.name LIKE ? ESCAPE '\\' OR u.employee_id LIKE ? ESCAPE '\\' OR rq.request_number LIKE ? ESCAPE '\\')")
        params += [like] * 6
    clause = ('WHERE ' + ' AND '.join(where)) if where else ''

    rows = conn.execute("""
        SELECT f.*, u.name AS user_name, u.employee_id AS user_ps, d.department_name AS user_department,
               h.name AS handled_by_name, rq.request_number AS request_number
        FROM feedback f
        LEFT JOIN requests rq ON rq.id = f.request_id
        LEFT JOIN users u ON u.id = f.user_id
        LEFT JOIN departments d ON d.id = u.department_id
        LEFT JOIN users h ON h.id = f.handled_by
        %s ORDER BY f.id DESC LIMIT ?""" % clause, params + [LIST_MAX]).fetchall()

    stats = conn.execute("""SELECT COUNT(*) AS total, ROUND(AVG(rating), 1) AS avg_rating,
                                   SUM(status = 'new') AS new_count FROM feedback""").fetchone()
    by_category = {r['category']: r['n'] for r in conn.execute("SELECT category, COUNT(*) AS n FROM feedback GROUP BY category")}
    by_status = {r['status']: r['n'] for r in conn.execute("SELECT status, COUNT(*) AS n FROM feedback GROUP BY status")}
    by_rating = {str(r['rating']): r['n'] for r in conn.execute("SELECT rating, COUNT(*) AS n FROM feedback GROUP BY rating")}
    return {
        'feedback': [_row(r) for r in rows],
        'summary': {'total': stats['total'] or 0, 'new': stats['new_count'] or 0, 'average_rating': stats['avg_rating'] or 0,
                    'by_category': by_category, 'by_status': by_status, 'by_rating': by_rating},
        'shown': len(rows),
    }


def _set_status(conn, user, feedback_id, body):
    _require_admin(user)
    row = conn.execute("SELECT id FROM feedback WHERE id = ?", (feedback_id,)).fetchone()
    if not row:
        raise Problem("Feedback not found.", 404)
    status = str(body.get('status') or '')
    if status not in STATUSES:
        raise Problem("Unknown status.")
    note = _clean(body.get('admin_note'), NOTE_MAX, keep_newlines=True)
    now = _now()
    conn.execute("""UPDATE feedback SET status = ?, admin_note = ?, handled_by = ?, handled_at = ?, updated_at = ?
                    WHERE id = ?""", (status, note or None, user['id'], now, now, feedback_id))
    conn.commit()
    return {'success': True, 'status': status}
