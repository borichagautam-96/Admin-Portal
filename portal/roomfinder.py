"""
Corporate Admin Services Portal - smart room finder.

Type what you need in plain words ("12 people, tomorrow 3 pm, projector") and get the conference rooms that are free,
or the nearest free slots when nothing fits exactly.

    GET /api/rooms/find?q=<text>[&date=YYYY-MM-DD][&attendees=N]

`date` and `attendees` are what the booking form already holds; they are used only when the sentence does not say.

What is understood (anything else is ignored, and the answer says what was understood so a wrong guess is easy to spot):
  people     "12 people", "8 pax", "for 15", "15 attendees"
  day        today, tomorrow, day after tomorrow, monday..sunday ("next friday"), "25 nov", "nov 25th", "25/11", "2026-11-25"
  time       "3 pm", "3:30pm", "15:00", "at 3", "from 2 to 4", "2-4 pm", morning / noon / lunch / afternoon / evening
  length     "for 2 hours", "90 min", "1.5 hr", "half an hour", "an hour"; defaults to one hour, or the "to" time
  equipment  projector, screen / display / tv, video call / vc / teams / zoom, whiteboard, microphone, podium / stage, camera
  floor      ground floor, 2nd floor, third floor, ...

Answer modes:
  exact     rooms free for the whole requested time, tightest fit first
  nearest   nothing free then: the closest free slots the same day, else the first day within a week that has some
  earliest  no time given: the earliest free slot of the right length on that day
  none      nothing suitable within a week
"""

import json
import re
from datetime import date, datetime, timedelta

OPEN_MIN = 8 * 60            # the timetable runs 08:00 - 20:00 in 30-minute slots (see /api/conference-rooms/availability)
CLOSE_MIN = 20 * 60
STEP = 30
DEFAULT_LENGTH = 60
MAX_LENGTH = CLOSE_MIN - OPEN_MIN
LOOK_AHEAD_DAYS = 7
MAX_RESULTS = 4
MAX_TEXT = 300

DAYPARTS = {'morning': 9 * 60, 'noon': 12 * 60, 'lunch': 13 * 60, 'afternoon': 14 * 60, 'evening': 17 * 60}
WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
ORDINALS = {'ground': 'ground', 'first': '1', '1st': '1', 'second': '2', '2nd': '2', 'third': '3', '3rd': '3',
            'fourth': '4', '4th': '4', 'fifth': '5', '5th': '5'}

# what a person may ask for -> (label shown, pattern that must match one of the room's facilities)
_SCREEN = r'projector|display|screen|\btv\b|video wall|\bled\b'      # a big display does a projector's job in a meeting room
EQUIPMENT = [
    ('projector', 'Projector or display', _SCREEN),
    ('screen', 'Screen / display', _SCREEN),
    ('video', 'Video conferencing', r'video conf|\bvc\b|polycom|webcam|camera|zoom|teams'),
    ('whiteboard', 'Whiteboard', r'whiteboard|white board|smart ?board'),
    ('mic', 'Microphone', r'\bmics?\b|microphone'),
    ('podium', 'Podium / stage', r'podium|stage'),
]
EQUIPMENT_WORDS = [
    ('projector', r'projectors?'),
    ('screen', r'screens?|displays?|tv|television|monitor|video wall'),
    ('video', r'video ?(?:call|conf\w*)|\bvc\b|teams|zoom|webex|polycom|web ?cam|camera|hybrid'),
    ('whiteboard', r'white ?boards?|smart ?boards?'),
    ('mic', r'mics?|microphones?'),
    ('podium', r'podiums?|stage|lectern'),
]


# --------------------------------------------------------------------------- helpers
def _hm(minutes):
    return f'{minutes // 60:02d}:{minutes % 60:02d}'


def _to_min(text):
    h, m = str(text).split(':')[:2]
    return int(h) * 60 + int(m)


def _round_up(minutes):
    return -(-minutes // STEP) * STEP


def _day_label(d):
    return d.strftime('%a ') + str(d.day) + d.strftime(' %b')


def _length_label(minutes):
    h, m = divmod(minutes, 60)
    if h and m:
        return f'{h} hr {m} min'
    if h:
        return f'{h} hr' if h == 1 else f'{h} hrs'
    return f'{m} min'


def _clock(h, m, ampm):
    """12/24-hour clock reading to minutes after midnight, or None when it is not a real time."""
    if ampm:
        if not 1 <= h <= 12:
            return None
        h = h % 12 + (12 if ampm == 'pm' else 0)
    if not (0 <= h <= 23 and 0 <= m <= 59):
        return None
    return h * 60 + m


# --------------------------------------------------------------------------- reading the sentence
def parse(text, today=None, default_date=None, default_people=None):
    """Turn a sentence into what was asked: people, day, time, length, equipment, floor. Never raises."""
    today = today or date.today()
    raw = ' '.join(str(text or '')[:MAX_TEXT].split())
    s = ' ' + raw.lower() + ' '
    out = {'text': raw, 'people': None, 'date': None, 'start': None, 'end': None, 'length': None,
           'equipment': [], 'floor': None, 'assumed': []}

    def take(pattern, flags=0):
        """First match of `pattern`, with it blanked out so later rules do not read the same words twice."""
        nonlocal s
        m = re.search(pattern, s, flags)
        if m:
            s = s[:m.start()] + ' ' + s[m.end():]
        return m

    # ---- length first ("for 2 hours", "90 min", "half an hour"), so its number is not taken for a head count
    m = take(r'\b(?:for\s+)?(half(?:\s+an?)?\s+hour|an\s+hour|one\s+hour|\d+(?:\.\d+)?\s*(?:hours?|hrs?|minutes?|mins?))\b')
    if m:
        txt = m.group(1)
        num = re.match(r'\d+(?:\.\d+)?', txt)
        if txt.startswith('half'):
            out['length'] = 30
        elif not num:
            out['length'] = 60
        else:
            out['length'] = int(round(float(num.group()) * (60 if txt[num.end():].strip().startswith('h') else 1)))
        out['length'] = max(STEP, min(out['length'], MAX_LENGTH))

    # ---- equipment
    for key, words in EQUIPMENT_WORDS:
        if take(r'\b(?:' + words + r')\b'):
            out['equipment'].append(key)

    # ---- floor
    m = take(r'\b(ground|first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s*floor\b') or take(r'\bfloor\s*(\d)\b')
    if m:
        out['floor'] = ORDINALS.get(m.group(1), m.group(1))

    # ---- day
    if take(r'\bday after tomorrow\b'):
        out['date'] = today + timedelta(days=2)
    elif take(r'\b(?:tomorrow|tmrw|tmr)\b'):
        out['date'] = today + timedelta(days=1)
    elif take(r'\b(?:today|tonight|now|asap)\b'):
        out['date'] = today
    m = take(r'\b(\d{4})-(\d{1,2})-(\d{1,2})\b')
    if m:
        try:
            out['date'] = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            pass
    if out['date'] is None:
        month =r'(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
        m = take(r'\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?' + month + r'\b') or take(r'\b' + month + r'\s*(\d{1,2})(?:st|nd|rd|th)?\b')
        if m:
            a, b = m.group(1), m.group(2)
            day_n, mon = (int(a), b) if a.isdigit() else (int(b), a)
            mon_n = next(i + 1 for i, name in enumerate(MONTHS) if name.startswith(mon[:3]))
            try:
                d = date(today.year, mon_n, day_n)
                out['date'] = d if d >= today else date(today.year + 1, mon_n, day_n)
            except ValueError:
                pass
    # ---- time: a range ("2 to 4 pm", "14:00-16:00") is read before a day/month like 25/11 so "2-4 pm" is not a date
    clock = r'(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?'
    for m in re.finditer(r'\b(?:from\s+)?' + clock + r'\s*(to|till|until|-|–)\s*' + clock + r'(?![\d:/])', s):
        a_h, a_m, a_ap, sep, b_h, b_m, b_ap = m.group(1), m.group(2), m.group(3), m.group(4), m.group(5), m.group(6), m.group(7)
        marked = bool(a_m or b_m or a_ap or b_ap)
        if sep in ('-', '–') and not marked:                 # "12-15 people" is a head count, not a time
            continue
        a_ap = (a_ap or '').replace('.', '') or None
        b_ap = (b_ap or '').replace('.', '') or None
        borrowed = a_ap is None and b_ap is not None         # "2 to 4 pm" means 2 pm to 4 pm
        a_ap = a_ap or b_ap
        start = _clock(int(a_h), int(a_m or 0), a_ap)
        end = _clock(int(b_h), int(b_m or 0), b_ap)
        if start is None or end is None:
            continue
        if a_ap is None and b_ap is None and start < 7 * 60:  # "2 to 4" in an office means the afternoon
            start += 12 * 60
            end += 12 * 60 if end < 12 * 60 else 0
        if borrowed and end <= start:                        # "11 to 1 pm" is 11 am to 1 pm
            start = _clock(int(a_h), int(a_m or 0), 'am' if b_ap == 'pm' else 'pm')
        if end > start:
            out['start'], out['end'] = start, end
            s = s[:m.start()] + ' ' + s[m.end():]
            break

    if out['date'] is None:
        m = take(r'\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b')
        if m:
            try:
                year = int(m.group(3)) if m.group(3) else today.year
                year += 2000 if year < 100 else 0
                d = date(year, int(m.group(2)), int(m.group(1)))
                out['date'] = d if (d >= today or m.group(3)) else date(today.year + 1, d.month, d.day)
            except ValueError:
                pass
    if out['date'] is None:
        m = take(r'\b(?:next\s+|this\s+|on\s+)?(' + '|'.join(w[:3] + r'(?:' + w[3:] + r')?' for w in WEEKDAYS) + r')\b')
        if m:
            want = next(i for i, w in enumerate(WEEKDAYS) if w.startswith(m.group(1)[:3]))
            ahead = (want - today.weekday()) % 7
            out['date'] = today + timedelta(days=ahead if ahead else 7)

    if out['start'] is None:
        m = take(r'\b(?:at|@|from|around|by)?\s*(\d{1,2}):(\d{2})\s*(am|pm|a\.m\.|p\.m\.)?') \
            or take(r'\b(?:at|@|from|around|by)?\s*(\d{1,2})\s*(am|pm|a\.m\.|p\.m\.)') \
            or take(r'\b(?:at|@)\s*(\d{1,2})\b')
        if m:
            g = m.groups()
            if len(g) == 3:
                h, mi, ap = int(g[0]), int(g[1]), (g[2] or '').replace('.', '') or None
            elif len(g) == 2:
                h, mi, ap = int(g[0]), 0, (g[1] or '').replace('.', '') or None
            else:
                h, mi, ap = int(g[0]), 0, None
            if ap is None and 1 <= h <= 7:                   # "at 3" in an office means 3 pm
                ap = 'pm'
            out['start'] = _clock(h, mi, ap)
    if out['start'] is None:
        for word, mins in DAYPARTS.items():
            if take(r'\b' + word + r'\b'):
                out['start'] = mins
                break

    # ---- people: "12 people", "for 12", "12 of us"; failing that, a lone number nothing else claimed
    m = take(r'\b(?:\d{1,3}\s*(?:-|–|to)\s*)?(\d{1,3})\s*(?:people|persons?|pax|ppl|attendees?|members?|guests?|participants?|heads|of us|seats?)\b') \
        or take(r'\bfor\s+(\d{1,3})\b(?!\s*(?:min|hour|hr))') \
        or take(r'\b(?:team|group|party)\s+of\s+(\d{1,3})\b')
    if m:
        out['people'] = int(m.group(1))
    elif re.fullmatch(r'\s*(\d{1,3})\s*', re.sub(r'[^\d\s]', ' ', s)) and not out['people']:
        out['people'] = int(re.search(r'\d+', s).group())
    if out['people'] is not None and not 1 <= out['people'] <= 500:
        out['people'] = None

    # ---- what the sentence left open comes from the form, or a sensible default
    if out['date'] is None:
        out['date'] = default_date or today
        out['assumed'].append('day')
    if out['people'] is None and default_people:
        out['people'] = int(default_people)
        out['assumed'].append('people')
    if out['start'] is not None and out['end'] is not None:
        out['length'] = out['end'] - out['start']
    elif out['length'] is None:
        out['length'] = DEFAULT_LENGTH
        if out['start'] is not None:
            out['assumed'].append('length')
    if out['start'] is not None:
        out['start'] = min(max(out['start'], OPEN_MIN), CLOSE_MIN - STEP)
        out['start'] = out['start'] // STEP * STEP
        out['end'] = min(out['start'] + _round_up(out['length']), CLOSE_MIN)
        out['length'] = out['end'] - out['start']
    return out


# --------------------------------------------------------------------------- searching the timetable
def _facilities(room):
    try:
        items = json.loads(room['facilities'] or '[]')
    except (TypeError, ValueError):
        items = []
    return [str(i) for i in items if i]


def _has(facilities, key):
    pattern = next(p for k, _label, p in EQUIPMENT if k == key)
    return bool(re.search(pattern, ' | '.join(facilities).lower()))


def _floor_matches(location, floor):
    loc = (location or '').lower()
    for word, number in ORDINALS.items():                     # "second floor" and "2nd floor" both become "2 floor"
        if word != 'ground' and word[0].isalpha():
            loc = re.sub(r'\b' + word + r'\s*floor', number + ' floor', loc)
    loc = re.sub(r'\b(\d)(?:st|nd|rd|th)\s*floor', r'\1 floor', loc)
    return 'ground floor' in loc if floor == 'ground' else bool(re.search(r'\b' + re.escape(floor) + r' floor', loc))


def _busy(conn, room_id, day_text):
    rows = conn.execute("""SELECT r.start_time, r.end_time FROM requests r JOIN conference_bookings cb ON cb.request_id = r.id
                           WHERE cb.conference_room_id = ? AND r.request_date = ? AND r.status NOT IN ('CANCELLED', 'REJECTED')""",
                        (room_id, day_text)).fetchall()
    return [(_to_min(r['start_time']), _to_min(r['end_time'])) for r in rows if r['start_time'] and r['end_time']]


def _free(busy, start, end):
    return all(end <= b0 or start >= b1 for b0, b1 in busy)


def _windows(busy, length, earliest):
    """Every start (30-minute steps, not before `earliest`) where `length` minutes are free."""
    first = max(OPEN_MIN, _round_up(earliest))
    return [s for s in range(first, CLOSE_MIN - length + 1, STEP) if _free(busy, s, s + length)]


def _earliest_today(day, now):
    return _round_up(now.hour * 60 + now.minute) if day == now.date() else OPEN_MIN


def find(conn, ask, now=None):
    """Answer a parsed request. Returns the JSON body for the client."""
    now = now or datetime.now()
    day, length, start, people = ask['date'], ask['length'], ask['start'], ask['people']
    wanted = ask['equipment']
    rooms = [dict(r) for r in conn.execute("SELECT * FROM conference_rooms WHERE is_active = 1 ORDER BY room_name")]
    for r in rooms:
        r['facility_list'] = _facilities(r)

    def candidates(strict):
        out = []
        for r in rooms:
            if people and int(r['capacity']) < people:
                continue
            if ask['floor'] and not _floor_matches(r['location'], ask['floor']):
                continue
            missing = [k for k in wanted if not _has(r['facility_list'], k)]
            if missing and strict:
                continue
            out.append((r, missing))
        return out

    pool, relaxed = candidates(True), False
    if not pool and wanted:                                  # nobody has everything: show who comes closest, and say what is missing
        pool, relaxed = candidates(False), True

    labels = {k: label for k, label, _p in EQUIPMENT}

    def row(r, missing, d, s, shift=0):
        spare = int(r['capacity']) - (people or 0)
        return {
            'room_id': r['id'], 'room_name': r['room_name'], 'location': r['location'], 'capacity': int(r['capacity']),
            'facilities': r['facility_list'][:4], 'color': r['color_code'],
            'date': d.isoformat(), 'day_label': _day_label(d), 'start_time': _hm(s), 'end_time': _hm(s + length),
            'shift_minutes': shift, 'moved_day': d != day,
            'missing': [labels[k] for k in missing],
            'fit': 'snug' if people and spare <= 2 else ('roomy' if people and spare >= max(8, people) else 'good'),
        }

    def rank(r, missing, s):
        return (len(missing), abs(s - (start if start is not None else OPEN_MIN)), int(r['capacity']), r['room_name'])

    mode, rows, note = 'none', [], ''
    for offset in range(0, LOOK_AHEAD_DAYS + 1):
        d = day + timedelta(days=offset)
        if d < now.date():
            continue
        text = d.isoformat()
        floor_min = _earliest_today(d, now)
        found = []
        for r, missing in pool:
            busy = _busy(conn, r['id'], text)
            if start is not None and offset == 0 and start >= floor_min and _free(busy, start, start + length):
                found.append((rank(r, missing, start), row(r, missing, d, start, 0)))
                continue
            ok = _windows(busy, length, floor_min)
            if not ok:
                continue
            target = start if start is not None else floor_min
            s = min(ok, key=lambda x: (abs(x - target), x))
            found.append((rank(r, missing, s), row(r, missing, d, s, s - (start if start is not None else s))))
        if found:
            found.sort(key=lambda x: x[0])
            rows = [f[1] for f in found]
            if start is None:
                mode = 'earliest'
                rows.sort(key=lambda f: (len(f['missing']), f['start_time'], f['capacity'], f['room_name']))
            elif offset == 0 and any(f['shift_minutes'] == 0 for f in rows):
                mode = 'exact'                               # free at the time asked for: show only those, tightest fit first
                rows = [f for f in rows if f['shift_minutes'] == 0]
            else:
                mode = 'nearest'
                rows.sort(key=lambda f: (len(f['missing']), abs(f['shift_minutes']), f['capacity'], f['room_name']))
            rows = rows[:MAX_RESULTS]
            break

    if mode == 'none':
        if people and not any(int(r['capacity']) >= people for r in rooms):
            biggest = max((int(r['capacity']) for r in rooms), default=0)
            note = f'No room seats {people}. The largest seats {biggest}.'
        elif not pool:
            note = 'No room matches the floor or equipment asked for.'
        else:
            note = f'Nothing free for {_length_label(length)} in the next {LOOK_AHEAD_DAYS} days.'
    return {'mode': mode, 'results': rows, 'relaxed': relaxed, 'note': note}


def understood(ask):
    """The sentence as the client shows it back, so a misreading is easy to see."""
    labels = {k: label for k, label, _p in EQUIPMENT}
    return {
        'people': ask['people'], 'date': ask['date'].isoformat(), 'day_label': _day_label(ask['date']),
        'start_time': _hm(ask['start']) if ask['start'] is not None else None,
        'end_time': _hm(ask['end']) if ask['end'] is not None else None,
        'length_minutes': ask['length'], 'length_label': _length_label(ask['length']),
        'equipment': [labels[k] for k in ask['equipment']], 'floor': ask['floor'], 'assumed': ask['assumed'],
    }


def answer(conn, text, default_date=None, default_people=None, now=None):
    now = now or datetime.now()
    ask = parse(text, today=now.date(), default_date=default_date, default_people=default_people)
    if ask['date'] < now.date():
        ask['date'] = now.date()
        ask['assumed'].append('day')
    body = find(conn, ask, now)
    body['understood'] = understood(ask)
    return body


def _clean_date(value):
    try:
        return datetime.strptime(str(value or '')[:10], '%Y-%m-%d').date()
    except ValueError:
        return None


def handle(h, method, path, query, body, conn, user):
    """Serve /api/rooms/find. Returns True when the path belongs to this module."""
    if path != '/api/rooms/find':
        return False
    if not user:
        h.send_error_json("Please log in to continue.", status=401)
    elif method != 'GET':
        h.send_error_json("Not found.", status=404)
    else:
        text = (query.get('q', [''])[0] or '').strip()
        if not text:
            h.send_error_json("Tell me what you need, for example: 12 people, tomorrow 3 pm, projector.")
            return True
        people = query.get('attendees', [''])[0]
        h.send_json(answer(conn, text, default_date=_clean_date(query.get('date', [''])[0]),
                           default_people=int(people) if people.isdigit() and 0 < int(people) <= 500 else None))
    return True
