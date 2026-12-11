"""
Admin analytics: peak hours, room utilisation, department-wise requests and approval time,
plus the Excel workbook that carries the same numbers.

Definitions (shown to the reader in the UI and in the workbook):
  * A booking "counts" when its request is live or finished: SUBMITTED, RE_SUBMITTED, UNDER_REVIEW,
    APPROVED, ASSIGNED, IN_PROGRESS or COMPLETED. Drafts, rejected and cancelled requests do not.
  * Peak hours: for every hour of the day, how many room bookings occupy it.
  * Room utilisation: booked hours / bookable hours, where bookable = 12 hours (08:00-20:00) per
    weekday (Mon-Fri) in the period. Weekend bookings still count as booked; the result is capped at 100%.
  * Approval time: from the moment a request was created to its first APPROVE action in the audit log.
"""
import io
import re
import statistics
from datetime import date, datetime, timedelta

import openpyxl
from openpyxl.styles import Font

COUNTED = ('SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED')
PENDING = ('SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW')
APPROVED_OR_DONE = ('APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED')
NEGATIVE = ('REJECTED', 'CANCELLED')

DAY_START_HOUR = 8
DAY_END_HOUR = 20
BOOKABLE_HOURS_PER_DAY = DAY_END_HOUR - DAY_START_HOUR
DEFAULT_DAYS = 90
MAX_DAYS = 731
EXPORT_ROW_LIMIT = 20000

_ISO = re.compile(r'^\d{4}-\d{2}-\d{2}$')
_IN = lambda values: ','.join('?' * len(values))   # noqa: E731  (placeholders for an IN list)


# --------------------------------------------------------------------------- period
def parse_range(date_from=None, date_to=None, today=None):
    """(from, to) as ISO dates. Defaults to the last 90 days. Raises ValueError with a readable message."""
    today = today or date.today()

    def one(value, label):
        if not value:
            return None
        if not _ISO.match(str(value)):
            raise ValueError('%s must be a date like 2026-01-31.' % label)
        try:
            return date.fromisoformat(str(value))
        except ValueError:
            raise ValueError('%s is not a real date.' % label)

    end = one(date_to, 'The end date') or today
    start = one(date_from, 'The start date') or (end - timedelta(days=DEFAULT_DAYS - 1))
    if start > end:
        raise ValueError('The start date must not be after the end date.')
    if (end - start).days + 1 > MAX_DAYS:
        raise ValueError('Please choose a period of at most %d days.' % MAX_DAYS)
    return start.isoformat(), end.isoformat()


def _minutes(hhmm):
    try:
        h, m = str(hhmm).split(':')[:2]
        return int(h) * 60 + int(m)
    except (ValueError, TypeError):
        return None


def _weekdays(start_iso, end_iso):
    d, end, n = date.fromisoformat(start_iso), date.fromisoformat(end_iso), 0
    while d <= end:
        if d.weekday() < 5:
            n += 1
        d += timedelta(days=1)
    return n


def _parse_ts(value):
    for fmt in ('%Y-%m-%d %H:%M:%S', '%Y-%m-%dT%H:%M:%S', '%Y-%m-%d %H:%M:%S.%f'):
        try:
            return datetime.strptime(str(value), fmt)
        except ValueError:
            continue
    return None


# --------------------------------------------------------------------------- datasets
def _room_bookings(conn, start, end):
    return conn.execute("""
        SELECT cr.id AS room_id, cr.room_name, cr.capacity, r.start_time, r.end_time
        FROM conference_bookings cb
        JOIN requests r ON r.id = cb.request_id
        JOIN conference_rooms cr ON cr.id = cb.conference_room_id
        WHERE r.request_date BETWEEN ? AND ? AND r.status IN (%s)""" % _IN(COUNTED),
        (start, end, *COUNTED)).fetchall()


def peak_hours(bookings):
    """[{hour, label, bookings}] for every hour of the working day, plus any other hour that has bookings."""
    counts = {h: 0 for h in range(DAY_START_HOUR, DAY_END_HOUR)}
    for b in bookings:
        s, e = _minutes(b['start_time']), _minutes(b['end_time'])
        if s is None or e is None or e <= s:
            continue
        for hour in range(s // 60, (e - 1) // 60 + 1):      # every clock hour the booking touches
            if 0 <= hour <= 23:
                counts[hour] = counts.get(hour, 0) + 1
    return [{'hour': h, 'label': '%02d:00' % h, 'bookings': counts[h]} for h in sorted(counts)]


def room_utilisation(conn, bookings, start, end):
    bookable_hours = _weekdays(start, end) * BOOKABLE_HOURS_PER_DAY
    rooms = {r['id']: {'room': r['room_name'], 'capacity': r['capacity'], 'bookings': 0, 'booked_minutes': 0}
             for r in conn.execute("SELECT id, room_name, capacity FROM conference_rooms WHERE is_active = 1 ORDER BY room_name")}
    for b in bookings:
        row = rooms.get(b['room_id'])
        s, e = _minutes(b['start_time']), _minutes(b['end_time'])
        if row is None or s is None or e is None or e <= s:
            continue
        row['bookings'] += 1
        row['booked_minutes'] += e - s
    out = []
    for row in rooms.values():
        booked_hours = row['booked_minutes'] / 60.0
        pct = min(100.0, booked_hours / bookable_hours * 100) if bookable_hours else 0.0
        out.append({'room': row['room'], 'capacity': row['capacity'], 'bookings': row['bookings'],
                    'booked_hours': round(booked_hours, 1), 'bookable_hours': bookable_hours,
                    'utilisation_pct': round(pct, 1)})
    return sorted(out, key=lambda r: (-r['utilisation_pct'], r['room']))


def department_requests(conn, start, end):
    rows = conn.execute("""
        SELECT COALESCE(d.department_name, 'Unassigned') AS department,
               COUNT(*) AS total,
               SUM(CASE WHEN r.status IN (%s) THEN 1 ELSE 0 END) AS pending,
               SUM(CASE WHEN r.status IN (%s) THEN 1 ELSE 0 END) AS approved_or_done,
               SUM(CASE WHEN r.status IN (%s) THEN 1 ELSE 0 END) AS rejected_or_cancelled
        FROM requests r LEFT JOIN departments d ON d.id = r.department_id
        WHERE r.request_date BETWEEN ? AND ? AND r.status != 'DRAFT'
        GROUP BY d.id, department ORDER BY total DESC, department""" % (_IN(PENDING), _IN(APPROVED_OR_DONE), _IN(NEGATIVE)),
        (*PENDING, *APPROVED_OR_DONE, *NEGATIVE, start, end)).fetchall()
    return [{k: (row[k] or 0) if k != 'department' else row[k] for k in row.keys()} for row in rows]


APPROVAL_BUCKETS = (('Under 1 hour', 0, 1), ('1 - 4 hours', 1, 4), ('4 - 24 hours', 4, 24),
                    ('1 - 2 days', 24, 48), ('Over 2 days', 48, float('inf')))


def approval_time(conn, start, end):
    """Hours from creation to first approval, for requests created in the period."""
    rows = conn.execute("""
        SELECT r.created_at AS created_at, MIN(a.created_at) AS approved_at
        FROM requests r
        JOIN audit_logs a ON a.request_id = r.id AND a.action = 'APPROVE'
        WHERE date(r.created_at) BETWEEN ? AND ?
        GROUP BY r.id""", (start, end)).fetchall()
    hours = []
    for row in rows:
        made, approved = _parse_ts(row['created_at']), _parse_ts(row['approved_at'])
        if made and approved:
            hours.append(max(0.0, (approved - made).total_seconds() / 3600.0))
    buckets = [{'label': label, 'count': sum(1 for h in hours if lo <= h < hi)} for label, lo, hi in APPROVAL_BUCKETS]
    waiting = conn.execute("SELECT COUNT(*) FROM requests WHERE status IN (%s)" % _IN(PENDING), PENDING).fetchone()[0]
    return {'sample': len(hours),
            'avg_hours': round(sum(hours) / len(hours), 1) if hours else None,
            'median_hours': round(statistics.median(hours), 1) if hours else None,
            'buckets': buckets,
            'waiting_now': waiting}


def build(conn, date_from=None, date_to=None, today=None):
    start, end = parse_range(date_from, date_to, today)
    bookings = _room_bookings(conn, start, end)
    rooms = room_utilisation(conn, bookings, start, end)
    total_requests = conn.execute(
        "SELECT COUNT(*) FROM requests WHERE request_date BETWEEN ? AND ? AND status != 'DRAFT'", (start, end)).fetchone()[0]
    return {
        'range': {'from': start, 'to': end},
        'summary': {'total_requests': total_requests, 'room_bookings': len(bookings),
                    'avg_utilisation_pct': round(sum(r['utilisation_pct'] for r in rooms) / len(rooms), 1) if rooms else 0.0},
        'peak_hours': peak_hours(bookings),
        'room_utilisation': rooms,
        'department_requests': department_requests(conn, start, end),
        'approval_time': approval_time(conn, start, end),
    }


def request_rows(conn, start, end):
    return conn.execute("""
        SELECT r.request_number, r.request_type, r.meeting_title, u.name AS requested_by, u.employee_id AS ps_number,
               d.department_name, r.request_date, r.start_time, r.end_time, r.location, r.status, r.priority,
               cr.room_name, r.created_at
        FROM requests r
        LEFT JOIN users u ON u.id = r.created_by_id
        LEFT JOIN departments d ON d.id = r.department_id
        LEFT JOIN conference_bookings cb ON cb.request_id = r.id
        LEFT JOIN conference_rooms cr ON cr.id = cb.conference_room_id
        WHERE r.request_date BETWEEN ? AND ? AND r.status != 'DRAFT'
        ORDER BY r.request_date, r.start_time, r.id LIMIT ?""", (start, end, EXPORT_ROW_LIMIT)).fetchall()


# --------------------------------------------------------------------------- Excel
def _put(ws, row, col, value, bold=False):
    """Write one cell. Text that Excel could read as a formula is stored as plain text instead."""
    cell = ws.cell(row=row, column=col)
    cell.value = value
    if isinstance(value, str):
        cell.data_type = 's'            # a string stays a string, even when it starts with '=' (no formula injection)
    if bold:
        cell.font = Font(bold=True)
    return cell


def _table(ws, headers, rows, start_row=1):
    for c, h in enumerate(headers, 1):
        _put(ws, start_row, c, h, bold=True)
    for r, row in enumerate(rows, start_row + 1):
        for c, value in enumerate(row, 1):
            _put(ws, r, c, value)
    for c, h in enumerate(headers, 1):
        width = max([len(str(h))] + [len(str(row[c - 1])) for row in rows[:200] if row[c - 1] is not None])
        ws.column_dimensions[ws.cell(row=1, column=c).column_letter].width = min(48, max(10, width + 2))
    ws.freeze_panes = ws.cell(row=start_row + 1, column=1)


def build_workbook(data, rows, generated_by=''):
    wb = openpyxl.Workbook()

    ws = wb.active
    ws.title = 'Summary'
    rng, s, a = data['range'], data['summary'], data['approval_time']
    lines = [
        ('Admin analytics report', ''),
        ('Period', '%s to %s' % (rng['from'], rng['to'])),
        ('Generated', datetime.now().strftime('%Y-%m-%d %H:%M')),
        ('Generated by', generated_by),
        ('', ''),
        ('Requests raised (excluding drafts)', s['total_requests']),
        ('Room bookings counted', s['room_bookings']),
        ('Average room utilisation (%)', s['avg_utilisation_pct']),
        ('Average approval time (hours)', a['avg_hours'] if a['avg_hours'] is not None else 'n/a'),
        ('Median approval time (hours)', a['median_hours'] if a['median_hours'] is not None else 'n/a'),
        ('Requests approved in sample', a['sample']),
        ('Requests waiting for a decision now', a['waiting_now']),
        ('Requests listed on the Requests sheet',
         len(rows) if len(rows) < EXPORT_ROW_LIMIT
         else '%d (the limit; choose a shorter period to see the rest)' % EXPORT_ROW_LIMIT),
        ('', ''),
        ('How the numbers are worked out', ''),
        ('Counted bookings', 'Submitted, under review, approved, assigned, in progress or completed. Drafts, rejected and cancelled are excluded.'),
        ('Peak hours', 'Room bookings occupying each hour of the day.'),
        ('Room utilisation', 'Booked hours divided by bookable hours (12 hours, 08:00-20:00, per weekday Mon-Fri), capped at 100%.'),
        ('Approval time', 'Creation to first approval, for requests created in the period.'),
    ]
    for i, (k, v) in enumerate(lines, 1):
        _put(ws, i, 1, k, bold=(i == 1 or k == 'How the numbers are worked out'))
        _put(ws, i, 2, v)
    ws.column_dimensions['A'].width = 42
    ws.column_dimensions['B'].width = 90

    _table(wb.create_sheet('Peak hours'), ['Hour', 'Room bookings'], [(p['label'], p['bookings']) for p in data['peak_hours']])
    _table(wb.create_sheet('Room utilisation'),
           ['Room', 'Capacity', 'Bookings', 'Booked hours', 'Bookable hours', 'Utilisation (%)'],
           [(r['room'], r['capacity'], r['bookings'], r['booked_hours'], r['bookable_hours'], r['utilisation_pct'])
            for r in data['room_utilisation']])
    _table(wb.create_sheet('Departments'),
           ['Department', 'Requests', 'Pending', 'Approved / done', 'Rejected / cancelled'],
           [(d['department'], d['total'], d['pending'], d['approved_or_done'], d['rejected_or_cancelled'])
            for d in data['department_requests']])
    _table(wb.create_sheet('Approval time'), ['Approved within', 'Requests'], [(b['label'], b['count']) for b in a['buckets']])
    _table(wb.create_sheet('Requests'),
           ['Request no.', 'Type', 'Title', 'Requested by', 'PS number', 'Department', 'Date', 'Start', 'End',
            'Location', 'Room', 'Status', 'Priority', 'Created'],
           [(r['request_number'], r['request_type'], r['meeting_title'], r['requested_by'], r['ps_number'],
             r['department_name'], r['request_date'], r['start_time'], r['end_time'], r['location'], r['room_name'],
             r['status'], r['priority'], r['created_at']) for r in rows])

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ---------------------------------------------------------------------------------------------------------------------
# SLA: how quickly requests get a first response
# ---------------------------------------------------------------------------------------------------------------------
# A "response" is the first time an admin approves, rejects, sends back for correction or assigns the request (read from the
# audit log). A request meets the SLA when that happens within `sla_hours` of it being raised; the portal escalates a request
# that has waited that long, so the same number is used here. A request still waiting after `sla_hours` counts as breached;
# one that is new (still inside the window) is not counted yet. Drafts are ignored. With nothing to measure the values are
# None, so the screens show a dash instead of a made-up figure.
SLA_RESPONSE_ACTIONS = ('APPROVE', 'REJECT', 'RETURN_FOR_CORRECTION', 'ASSIGN')


def _parse_time(text):
    try:
        return datetime.strptime(str(text)[:19], '%Y-%m-%d %H:%M:%S')
    except (TypeError, ValueError):
        return None


def sla_metrics(conn, sla_hours=48, now=None):
    now = now or datetime.now()
    marks = ','.join('?' for _ in SLA_RESPONSE_ACTIONS)
    rows = conn.execute(f"""
        SELECT r.created_at,
               (SELECT MIN(a.created_at) FROM audit_logs a WHERE a.request_id = r.id AND a.action IN ({marks})) AS first_response
        FROM requests r
        WHERE r.status != 'DRAFT'
    """, SLA_RESPONSE_ACTIONS).fetchall()

    minutes, met, breached = [], 0, 0
    for row in rows:
        created = _parse_time(row[0])
        if created is None:
            continue
        answered = _parse_time(row[1])
        if answered is not None:
            took = max(0.0, (answered - created).total_seconds() / 60)
            minutes.append(took)
            if took <= sla_hours * 60:
                met += 1
            else:
                breached += 1
        elif (now - created).total_seconds() > sla_hours * 3600:
            breached += 1                                   # still waiting after the allowed time
    judged = met + breached
    return {
        'sla_met_pct': round(met * 100 / judged, 1) if judged else None,
        'sla_breached_pct': round(breached * 100 / judged, 1) if judged else None,
        'avg_response_mins': round(statistics.mean(minutes)) if minutes else None,
        'sla_hours': sla_hours,
        'responded': len(minutes),
    }
