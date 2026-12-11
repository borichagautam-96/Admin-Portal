"""
Corporate Admin Services Portal - what the home screen (module hub) shows about the signed-in person.

    GET /api/hub/summary

Returns, for the person asking and nobody else:
  badges   a small count per module tile: what needs the person's attention there
  your_day the person's next booking, how many of their requests wait for approval, and the ones that were
           rejected or returned for correction recently
  admin    for admin roles, how many requests wait for approval portal-wide (the dashboard's "Pending Approval")

Badge rules, per module (the first that applies wins):
  1. my requests that were rejected / returned for correction in the last 14 days   -> "N need action"   (red)
  2. admin roles: everything waiting for review in that module                      -> "N to review"    (amber)
     laptop & mobile forms: forms waiting for MY approval as a department head      -> "N to approve"   (amber)
  3. my requests waiting for approval                                               -> "N pending"      (blue)
No badge when the count is zero.
"""

from datetime import datetime, timedelta

ADMIN_ROLES = ('SUPER_ADMIN', 'ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR')

# hub tile id -> the request_type values stored for it
REQUEST_MODULES = {
    'conference': ('CONFERENCE_ROOM',),
    'pantry': ('PANTRY',),
    'flagoff': ('FLAG_OFF',),
    'fat': ('FAT', 'FAT_ARRANGEMENT', 'FATS_ARRANGEMENT'),
    'industrialVisit': ('INDUSTRIAL_VISIT', 'IV'),
}
TYPE_LABELS = {
    'CONFERENCE_ROOM': 'Conference room', 'PANTRY': 'Pantry service', 'FLAG_OFF': 'Flag off ceremony',
    'FAT': 'FAT arrangement', 'FAT_ARRANGEMENT': 'FAT arrangement', 'FATS_ARRANGEMENT': 'FAT arrangement',
    'INDUSTRIAL_VISIT': 'Industrial visit', 'IV': 'Industrial visit',
}
PENDING_STATUSES = ('SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW')
ATTENTION_STATUSES = ('REJECTED', 'RETURNED_FOR_CORRECTION')
CONFIRMED_STATUSES = ('APPROVED', 'ASSIGNED', 'IN_PROGRESS')
ATTENTION_DAYS = 14
ATTENTION_LIST_MAX = 3


def _marks(values):
    return ','.join('?' * len(values))


def _is_admin(user):
    return bool(user) and user.get('role_name') in ADMIN_ROLES


def _count(conn, sql, params):
    return conn.execute(sql, params).fetchone()[0] or 0


def _badge(count, label, tone):
    return {'count': count, 'label': label, 'tone': tone} if count else None


def summary(conn, user, now=None):
    now = now or datetime.now()
    admin = _is_admin(user)
    since = (now - timedelta(days=ATTENTION_DAYS)).strftime('%Y-%m-%d %H:%M:%S')
    uid = user['id']
    badges = {}

    for module, types in REQUEST_MODULES.items():
        t = _marks(types)
        attention = _count(conn, f"SELECT COUNT(*) FROM requests WHERE created_by_id = ? AND request_type IN ({t}) "
                                 f"AND status IN ({_marks(ATTENTION_STATUSES)}) AND updated_at >= ?",
                           (uid, *types, *ATTENTION_STATUSES, since))
        review = _count(conn, f"SELECT COUNT(*) FROM requests WHERE request_type IN ({t}) AND status IN ({_marks(PENDING_STATUSES)})",
                        (*types, *PENDING_STATUSES)) if admin else 0
        mine = _count(conn, f"SELECT COUNT(*) FROM requests WHERE created_by_id = ? AND request_type IN ({t}) AND status IN ({_marks(PENDING_STATUSES)})",
                      (uid, *types, *PENDING_STATUSES))
        badges[module] = (_badge(attention, 'need action', 'red') or _badge(review, 'to review', 'amber')
                          or _badge(mine, 'pending', 'blue'))

    # stationery requirements live in their own table
    s_attention = _count(conn, "SELECT COUNT(*) FROM stationery_requirements WHERE created_by_id = ? AND status = 'REJECTED' AND updated_at >= ?", (uid, since))
    s_review = _count(conn, "SELECT COUNT(*) FROM stationery_requirements WHERE status IN ('SUBMITTED', 'UNDER_REVIEW')", ()) if admin else 0
    s_mine = _count(conn, "SELECT COUNT(*) FROM stationery_requirements WHERE created_by_id = ? AND status IN ('SUBMITTED', 'UNDER_REVIEW')", (uid,))
    badges['stationery'] = _badge(s_attention, 'need action', 'red') or _badge(s_review, 'to review', 'amber') or _badge(s_mine, 'pending', 'blue')

    # laptop & mobile forms: a department head approves; everyone else tracks their own
    d_attention = _count(conn, "SELECT COUNT(*) FROM device_forms WHERE user_id = ? AND status IN ('returned', 'rejected') AND updated_at >= ?", (uid, since))
    d_approve = _count(conn, "SELECT COUNT(*) FROM device_forms WHERE approver_id = ? AND status = 'pending_authority'", (uid,))
    d_mine = _count(conn, "SELECT COUNT(*) FROM device_forms WHERE user_id = ? AND status = 'pending_authority'", (uid,))
    badges['laptopMobile'] = _badge(d_attention, 'need action', 'red') or _badge(d_approve, 'to approve', 'amber') or _badge(d_mine, 'pending', 'blue')

    # ---- your day
    today = now.strftime('%Y-%m-%d')
    stamp = now.strftime('%Y-%m-%d %H:%M')
    nxt = conn.execute(f"""
        SELECT id, request_number, request_type, meeting_title, request_date, start_time, end_time, location
        FROM requests
        WHERE created_by_id = ? AND status IN ({_marks(CONFIRMED_STATUSES)}) AND (request_date || ' ' || end_time) >= ?
        ORDER BY request_date, start_time LIMIT 1""", (uid, *CONFIRMED_STATUSES, stamp)).fetchone()
    next_booking = None
    if nxt:
        room = None
        if nxt['request_type'] == 'CONFERENCE_ROOM':
            r = conn.execute("""SELECT cr.room_name FROM conference_bookings cb JOIN conference_rooms cr ON cr.id = cb.conference_room_id
                                WHERE cb.request_id = ? LIMIT 1""", (nxt['id'],)).fetchone()
            room = r['room_name'] if r else None
        started = (nxt['request_date'] + ' ' + nxt['start_time']) <= stamp
        next_booking = {
            'request_id': nxt['id'], 'request_number': nxt['request_number'], 'service': TYPE_LABELS.get(nxt['request_type'], nxt['request_type']),
            'title': nxt['meeting_title'], 'date': nxt['request_date'], 'start_time': nxt['start_time'], 'end_time': nxt['end_time'],
            'place': room or nxt['location'], 'is_today': nxt['request_date'] == today, 'in_progress': started,
        }

    attention_rows = conn.execute(f"""
        SELECT id, request_number, meeting_title, status FROM requests
        WHERE created_by_id = ? AND status IN ({_marks(ATTENTION_STATUSES)}) AND updated_at >= ?
        ORDER BY updated_at DESC LIMIT ?""", (uid, *ATTENTION_STATUSES, since, ATTENTION_LIST_MAX)).fetchall()
    attention_total = _count(conn, f"SELECT COUNT(*) FROM requests WHERE created_by_id = ? AND status IN ({_marks(ATTENTION_STATUSES)}) AND updated_at >= ?",
                             (uid, *ATTENTION_STATUSES, since))

    your_day = {
        'next': next_booking,
        'today_count': _count(conn, "SELECT COUNT(*) FROM requests WHERE created_by_id = ? AND request_date = ? AND status NOT IN ('DRAFT', 'CANCELLED', 'REJECTED')", (uid, today)),
        'pending_approval': _count(conn, f"SELECT COUNT(*) FROM requests WHERE created_by_id = ? AND status IN ({_marks(PENDING_STATUSES)})", (uid, *PENDING_STATUSES)),
        'attention_total': attention_total,
        'attention': [{'request_id': r['id'], 'request_number': r['request_number'], 'title': r['meeting_title'],
                       'status': r['status'], 'status_label': 'Returned for correction' if r['status'] == 'RETURNED_FOR_CORRECTION' else 'Rejected'}
                      for r in attention_rows],
    }

    out = {'badges': badges, 'your_day': your_day, 'is_admin': admin}
    if admin:
        out['pending_approvals'] = _count(conn, f"SELECT COUNT(*) FROM requests WHERE status IN ({_marks(PENDING_STATUSES)})", PENDING_STATUSES)
    return out


def handle(h, method, path, query, body, conn, user):
    """Serve /api/hub/summary. Returns True when the path belongs to this module."""
    if path != '/api/hub/summary':
        return False
    if not user:
        h.send_error_json("Please log in to continue.", status=401)
    elif method != 'GET':
        h.send_error_json("Not found.", status=404)
    else:
        h.send_json(summary(conn, user))
    return True
