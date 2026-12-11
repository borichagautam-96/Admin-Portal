"""
Global search (Ctrl+K): requests, conference rooms and people in one call.

What each person may find mirrors what the portal already shows them:
  * requests : staff find any request; everyone else only finds their own.
  * rooms    : every signed-in user (rooms are shared, public data).
  * users    : staff get name, PS number, e-mail, designation and department;
               everyone else gets name and PS number only, exactly as /api/users does.
"""

MIN_QUERY = 2
MAX_QUERY = 60
PER_GROUP = 8


def like_pattern(text):
    """'%text%' with LIKE wildcards in the text made literal (pair with ESCAPE '\\')."""
    escaped = text.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
    return '%' + escaped + '%'


def clean_query(raw):
    """The search text: trimmed, one-spaced, length-capped. Control characters are dropped."""
    text = ''.join(ch for ch in str(raw or '') if ch.isprintable())
    return ' '.join(text.split())[:MAX_QUERY]


def search(conn, user, is_admin, raw_query):
    q = clean_query(raw_query)
    empty = {'query': q, 'requests': [], 'rooms': [], 'users': []}
    if len(q) < MIN_QUERY:
        return empty

    pat = like_pattern(q)
    out = dict(empty)

    # ---- requests
    sql = """
        SELECT r.id, r.request_number, r.request_type, r.meeting_title, r.request_date, r.status,
               u.name AS requested_by
        FROM requests r
        LEFT JOIN users u ON u.id = r.created_by_id
        WHERE (r.request_number LIKE ? ESCAPE '\\' OR r.meeting_title LIKE ? ESCAPE '\\'
               OR r.project_code LIKE ? ESCAPE '\\' %s)
    """
    params = [pat, pat, pat]
    if is_admin:
        sql = sql % "OR u.name LIKE ? ESCAPE '\\'"
        params.append(pat)
    else:
        sql = sql % ''
        sql += ' AND r.created_by_id = ?'
        params.append(user['id'])
    sql += ' ORDER BY r.request_date DESC, r.id DESC LIMIT ?'
    params.append(PER_GROUP)
    out['requests'] = [dict(row) for row in conn.execute(sql, params).fetchall()]

    # ---- rooms
    out['rooms'] = [dict(row) for row in conn.execute("""
        SELECT id, room_name, room_code, location, capacity
        FROM conference_rooms
        WHERE is_active = 1
          AND (room_name LIKE ? ESCAPE '\\' OR room_code LIKE ? ESCAPE '\\' OR location LIKE ? ESCAPE '\\')
        ORDER BY room_name LIMIT ?""", (pat, pat, pat, PER_GROUP)).fetchall()]

    # ---- people
    if is_admin:
        rows = conn.execute("""
            SELECT u.id, u.employee_id, u.name, u.email, u.designation, d.department_name
            FROM users u LEFT JOIN departments d ON d.id = u.department_id
            WHERE u.is_deleted = 0 AND u.is_active = 1
              AND (u.name LIKE ? ESCAPE '\\' OR u.employee_id LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')
            ORDER BY u.name LIMIT ?""", (pat, pat, pat, PER_GROUP)).fetchall()
    else:
        rows = conn.execute("""
            SELECT u.id, u.employee_id, u.name
            FROM users u
            WHERE u.is_deleted = 0 AND u.is_active = 1
              AND (u.name LIKE ? ESCAPE '\\' OR u.employee_id LIKE ? ESCAPE '\\')
            ORDER BY u.name LIMIT ?""", (pat, pat, PER_GROUP)).fetchall()
    out['users'] = [dict(row) for row in rows]
    return out
