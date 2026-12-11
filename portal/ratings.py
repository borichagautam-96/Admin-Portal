"""
Corporate Admin Services Portal - service ratings.

After a conference room or a pantry service has taken place, the person who raised the request is asked to rate it with
one tap (1-5 stars) and may add a short comment. Admins see the satisfaction score, the trend, the split by service and
room, and the low ratings that need attention.

Routes (all under /api/ratings):
    GET  /pending        my services that are over and not rated yet (newest first)
    GET  /summary        satisfaction figures for the dashboard (admins only)
    POST /               rate a service {request_id, rating 1-5, comment?}; sending again changes it
    POST /skip           "not now" for one service {request_id}: it is not asked about again

Rules: only the person who raised the request can rate it; only conference room and pantry requests; only once the
service has actually happened (the request is approved or later and its end time has passed); a request is asked about
for 30 days after it took place.
"""

import re
from datetime import datetime, timedelta

ADMIN_ROLES = ('SUPER_ADMIN', 'ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR')

RATEABLE_TYPES = ('CONFERENCE_ROOM', 'PANTRY')
RATEABLE_STATUSES = ('APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED')
TYPE_LABELS = {'CONFERENCE_ROOM': 'Conference room', 'PANTRY': 'Pantry service'}
ASK_WITHIN_DAYS = 30
PENDING_MAX = 5
COMMENT_MAX = 500
ATTENTION_AT_OR_BELOW = 2
ATTENTION_MAX = 8

_CTRL_RE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]')


class Problem(Exception):
    """A user-facing validation or permission problem."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def init_tables(conn):
    conn.execute("""
    CREATE TABLE IF NOT EXISTS service_ratings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,            -- who raised the request (and rated it)
        service_type TEXT NOT NULL,          -- CONFERENCE_ROOM | PANTRY
        rating INTEGER,                      -- 1-5, NULL when the person chose "not now"
        comment TEXT,
        skipped INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (request_id) REFERENCES requests(id),
        FOREIGN KEY (user_id) REFERENCES users(id)
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_service_ratings_created ON service_ratings (created_at)")
    conn.commit()


def _now():
    return datetime.now().strftime('%Y-%m-%d %H:%M:%S')


def _is_admin(user):
    return bool(user) and user.get('role_name') in ADMIN_ROLES


def _clean_comment(value):
    text = _CTRL_RE.sub('', str(value or '')).strip()
    return text[:COMMENT_MAX]


# ----------------------------------------------------------------------------------------------
# Request handling
# ----------------------------------------------------------------------------------------------
def handle(h, method, path, query, body, conn, user):
    """Serve /api/ratings/*. Returns True when the path belongs to this module."""
    if path != '/api/ratings' and not path.startswith('/api/ratings/'):
        return False
    try:
        if not user:
            raise Problem("Please log in to continue.", 401)
        result = _route(method, path, body or {}, conn, user)
    except Problem as exc:
        h.send_error_json(str(exc), status=exc.status)
        return True
    if result is None:
        h.send_error_json("Not found.", status=404)
    else:
        h.send_json(result)
    return True


def _route(method, path, body, conn, user):
    parts = [p for p in path[len('/api/ratings'):].split('/') if p]
    if method == 'GET':
        if parts == ['pending']:
            return pending(conn, user)
        if parts == ['summary']:
            return summary(conn, user)
        return None
    if method == 'POST':
        if not parts:
            return rate(conn, user, body)
        if parts == ['skip']:
            return skip(conn, user, body)
    return None


# ----------------------------------------------------------------------------------------------
# Which services can be rated
# ----------------------------------------------------------------------------------------------
_ELIGIBLE_SQL = """
    r.created_by_id = ?
    AND r.request_type IN ('CONFERENCE_ROOM', 'PANTRY')
    AND r.status IN ('APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED')
    AND (r.request_date || ' ' || r.end_time) <= ?
"""


def _stamp(moment):
    return moment.strftime('%Y-%m-%d %H:%M')


def _room_name(conn, request_id):
    row = conn.execute("""SELECT cr.room_name FROM conference_bookings cb
                          JOIN conference_rooms cr ON cr.id = cb.conference_room_id
                          WHERE cb.request_id = ? LIMIT 1""", (request_id,)).fetchone()
    return row['room_name'] if row else None


def pending(conn, user, now=None):
    now = now or datetime.now()
    oldest = (now - timedelta(days=ASK_WITHIN_DAYS)).strftime('%Y-%m-%d')
    rows = conn.execute(f"""
        SELECT r.id, r.request_number, r.request_type, r.meeting_title, r.request_date, r.start_time, r.end_time, r.location
        FROM requests r
        LEFT JOIN service_ratings sr ON sr.request_id = r.id
        WHERE {_ELIGIBLE_SQL} AND r.request_date >= ? AND sr.id IS NULL
        ORDER BY r.request_date DESC, r.end_time DESC
        LIMIT ?""", (user['id'], _stamp(now), oldest, PENDING_MAX)).fetchall()
    items = []
    for r in rows:
        items.append({
            'request_id': r['id'], 'request_number': r['request_number'], 'request_type': r['request_type'],
            'service': TYPE_LABELS.get(r['request_type'], r['request_type']), 'title': r['meeting_title'],
            'date': r['request_date'], 'start_time': r['start_time'], 'end_time': r['end_time'],
            'location': r['location'], 'room': _room_name(conn, r['id']) if r['request_type'] == 'CONFERENCE_ROOM' else None,
        })
    return {'pending': items}


def _load_rateable(conn, user, body, now=None):
    try:
        request_id = int(body.get('request_id'))
    except (TypeError, ValueError):
        raise Problem("Choose the service you want to rate.")
    row = conn.execute(f"""SELECT r.id, r.request_type FROM requests r WHERE r.id = ? AND {_ELIGIBLE_SQL}""",
                       (request_id, user['id'], _stamp(now or datetime.now()))).fetchone()
    if not row:
        # same answer whether it is somebody else's request, not over yet, or not a rateable service
        raise Problem("This service cannot be rated (it may not be finished yet, or it was not raised by you).", 403)
    return row


def rate(conn, user, body, now=None):
    try:
        stars = int(body.get('rating'))
    except (TypeError, ValueError):
        raise Problem("Choose 1 to 5 stars.")
    if not 1 <= stars <= 5:
        raise Problem("Choose 1 to 5 stars.")
    req = _load_rateable(conn, user, body, now)
    comment = _clean_comment(body.get('comment'))
    when = _now()
    existing = conn.execute("SELECT id, comment FROM service_ratings WHERE request_id = ?", (req['id'],)).fetchone()
    if existing:
        # sending again changes the rating; an empty comment keeps the one already written
        conn.execute("""UPDATE service_ratings SET rating = ?, comment = ?, skipped = 0, updated_at = ? WHERE id = ?""",
                     (stars, comment or existing['comment'], when, existing['id']))
    else:
        conn.execute("""INSERT INTO service_ratings (request_id, user_id, service_type, rating, comment, skipped, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, 0, ?, ?)""", (req['id'], user['id'], req['request_type'], stars, comment or None, when, when))
    conn.commit()
    return {'success': True, 'request_id': req['id'], 'rating': stars}


def skip(conn, user, body, now=None):
    req = _load_rateable(conn, user, body, now)
    when = _now()
    conn.execute("""INSERT OR IGNORE INTO service_ratings (request_id, user_id, service_type, rating, skipped, created_at, updated_at)
                    VALUES (?, ?, ?, NULL, 1, ?, ?)""", (req['id'], user['id'], req['request_type'], when, when))
    conn.commit()
    return {'success': True, 'request_id': req['id']}


# ----------------------------------------------------------------------------------------------
# Satisfaction figures for admins
# ----------------------------------------------------------------------------------------------
def _avg(value):
    return round(float(value), 2) if value is not None else None


def summary(conn, user, now=None):
    if not _is_admin(user):
        raise Problem("Admin privileges required.", 403)
    now = now or datetime.now()
    cut30 = (now - timedelta(days=30)).strftime('%Y-%m-%d %H:%M:%S')
    cut60 = (now - timedelta(days=60)).strftime('%Y-%m-%d %H:%M:%S')

    total = conn.execute("""SELECT COUNT(*) AS n, AVG(rating) AS avg,
                                   SUM(CASE WHEN rating >= 4 THEN 1 ELSE 0 END) AS happy
                            FROM service_ratings WHERE rating IS NOT NULL""").fetchone()
    count = total['n'] or 0
    skipped = conn.execute("SELECT COUNT(*) AS n FROM service_ratings WHERE rating IS NULL").fetchone()['n']

    recent = conn.execute("SELECT COUNT(*) AS n, AVG(rating) AS avg FROM service_ratings WHERE rating IS NOT NULL AND created_at >= ?", (cut30,)).fetchone()
    before = conn.execute("""SELECT COUNT(*) AS n, AVG(rating) AS avg FROM service_ratings
                             WHERE rating IS NOT NULL AND created_at >= ? AND created_at < ?""", (cut60, cut30)).fetchone()
    trend = None
    if recent['n'] and before['n']:
        trend = round(recent['avg'] - before['avg'], 2)

    distribution = {str(i): 0 for i in range(1, 6)}
    for r in conn.execute("SELECT rating, COUNT(*) AS n FROM service_ratings WHERE rating IS NOT NULL GROUP BY rating"):
        distribution[str(r['rating'])] = r['n']

    by_type = []
    for key in RATEABLE_TYPES:
        r = conn.execute("SELECT COUNT(*) AS n, AVG(rating) AS avg FROM service_ratings WHERE rating IS NOT NULL AND service_type = ?", (key,)).fetchone()
        by_type.append({'type': key, 'label': TYPE_LABELS[key], 'count': r['n'] or 0, 'average': _avg(r['avg'])})

    by_room = [{'room': r['room_name'], 'count': r['n'], 'average': _avg(r['avg'])} for r in conn.execute("""
        SELECT cr.room_name, COUNT(*) AS n, AVG(sr.rating) AS avg
        FROM service_ratings sr
        JOIN conference_bookings cb ON cb.request_id = sr.request_id
        JOIN conference_rooms cr ON cr.id = cb.conference_room_id
        WHERE sr.rating IS NOT NULL
        GROUP BY cr.id ORDER BY avg DESC, n DESC LIMIT 8""")]

    attention = [{
        'request_id': r['request_id'], 'request_number': r['request_number'], 'service': TYPE_LABELS.get(r['service_type'], r['service_type']),
        'title': r['meeting_title'], 'rating': r['rating'], 'comment': r['comment'], 'by': r['name'], 'when': r['updated_at'],
    } for r in conn.execute("""
        SELECT sr.request_id, sr.service_type, sr.rating, sr.comment, sr.updated_at, r.request_number, r.meeting_title, u.name
        FROM service_ratings sr
        JOIN requests r ON r.id = sr.request_id
        LEFT JOIN users u ON u.id = sr.user_id
        WHERE sr.rating IS NOT NULL AND sr.rating <= ?
        ORDER BY sr.updated_at DESC LIMIT ?""", (ATTENTION_AT_OR_BELOW, ATTENTION_MAX))]

    return {
        'count': count,
        'average': _avg(total['avg']),
        'satisfied_pct': round(100.0 * (total['happy'] or 0) / count, 1) if count else None,
        'skipped': skipped,
        'last_30_days': {'count': recent['n'] or 0, 'average': _avg(recent['avg'])},
        'trend': trend,
        'distribution': distribution,
        'by_type': by_type,
        'by_room': by_room,
        'attention': attention,
    }
