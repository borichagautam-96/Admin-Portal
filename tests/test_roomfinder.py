"""
Smart room finder: a sentence like "12 people, tomorrow 3 pm, projector" in, the free rooms that fit (or the nearest free
slots) out. The sentence reading is tested on its own with a fixed "today"; the search runs against a freshly seeded
temporary database (rooms Ganga 20 seats, Godavari 12, Yamuna 30) with the clock fixed where time of day matters.
"""

import http.cookiejar
import json
import os
import shutil
import socketserver
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_TMP = tempfile.mkdtemp(prefix='roomfinder_test_')
os.environ['ADMIN_PORTAL_DB'] = os.path.join(_TMP, 'portal.db')
os.environ['MODE'] = 'development'
sys.path.insert(0, ROOT)

from portal import db          # noqa: E402
from portal import ad_auth     # noqa: E402
from portal import server      # noqa: E402
from portal import roomfinder  # noqa: E402

PORT = 5096
TUESDAY = date(2026, 11, 24)
NOW = datetime(2026, 11, 24, 9, 10)          # a Tuesday, ten past nine in the morning
N = {'n': 0}


def hm(minutes):
    return f'{minutes // 60:02d}:{minutes % 60:02d}'


class ReadingTests(unittest.TestCase):
    """The sentence, as understood. `today` is a Tuesday so the weekday sums are easy to check."""

    def read(self, text, **kw):
        return roomfinder.parse(text, today=TUESDAY, **kw)

    def times(self, a):
        return (hm(a['start']) if a['start'] is not None else None, hm(a['end']) if a['end'] is not None else None)

    def test_the_example_from_the_brief(self):
        a = self.read('12 people, tomorrow 3 pm, projector')
        self.assertEqual((a['people'], a['date'], self.times(a), a['equipment']),
                         (12, date(2026, 11, 25), ('15:00', '16:00'), ['projector']))
        self.assertIn('length', a['assumed'], 'one hour is a guess, and the answer says so')

    def test_length_in_hours_and_minutes(self):
        self.assertEqual(self.times(self.read('8 pax tomorrow 10am for 2 hours')), ('10:00', '12:00'))
        self.assertEqual(self.times(self.read('4 people 14:00 for 90 min')), ('14:00', '15:30'))
        self.assertEqual(self.times(self.read('half an hour at 4:30 pm')), ('16:30', '17:00'))
        self.assertEqual(self.times(self.read('1.5 hrs at 11 am')), ('11:00', '12:30'))

    def test_a_range_gives_both_ends(self):
        self.assertEqual(self.times(self.read('20 people friday 2-4 pm')), ('14:00', '16:00'))
        self.assertEqual(self.times(self.read('3 pm to 5 pm')), ('15:00', '17:00'))
        self.assertEqual(self.times(self.read('monday 11 to 1 pm')), ('11:00', '13:00'))
        self.assertEqual(self.times(self.read('from 2 to 4')), ('14:00', '16:00'), 'an office meeting at "2" is the afternoon')

    def test_a_head_count_range_is_not_a_time(self):
        a = self.read('12-15 people tomorrow 10 am')
        self.assertEqual((a['people'], self.times(a)), (15, ('10:00', '11:00')), 'rooms are sized for the upper figure')

    def test_days(self):
        self.assertEqual(self.read('today')['date'], TUESDAY)
        self.assertEqual(self.read('tomorrow')['date'], date(2026, 11, 25))
        self.assertEqual(self.read('day after tomorrow')['date'], date(2026, 11, 26))
        self.assertEqual(self.read('friday')['date'], date(2026, 11, 27))
        self.assertEqual(self.read('next monday')['date'], date(2026, 11, 30))
        self.assertEqual(self.read('tuesday')['date'], date(2026, 12, 1), 'the same weekday means next week')
        self.assertEqual(self.read('25 nov')['date'], date(2026, 11, 25))
        self.assertEqual(self.read('dec 3rd')['date'], date(2026, 12, 3))
        self.assertEqual(self.read('2026-12-03')['date'], date(2026, 12, 3))
        self.assertEqual(self.read('25/11')['date'], date(2026, 11, 25))
        self.assertEqual(self.read('3 jan')['date'], date(2027, 1, 3), 'a date that has passed means next year')

    def test_parts_of_the_day(self):
        self.assertEqual(self.times(self.read('tomorrow morning')), ('09:00', '10:00'))
        self.assertEqual(self.times(self.read('tomorrow afternoon')), ('14:00', '15:00'))

    def test_equipment_and_floor(self):
        a = self.read('10 people video call whiteboard microphone 2nd floor')
        self.assertEqual(set(a['equipment']), {'video', 'whiteboard', 'mic'})
        self.assertEqual(a['floor'], '2')
        self.assertEqual(self.read('ground floor')['floor'], 'ground')
        self.assertEqual(self.read('third floor')['floor'], '3')
        self.assertEqual(self.read('a dynamic discussion for 5')['equipment'], [], '"dynamic" contains "mic" but is not a microphone')

    def test_what_the_sentence_leaves_out_comes_from_the_form(self):
        a = self.read('projector', default_date=date(2026, 12, 1), default_people=7)
        self.assertEqual((a['date'], a['people']), (date(2026, 12, 1), 7))
        self.assertEqual(set(a['assumed']), {'day', 'people'})
        a = self.read('3 people tomorrow', default_people=7)
        self.assertEqual(a['people'], 3, 'what is typed beats the form')

    def test_a_lone_number_is_a_head_count(self):
        self.assertEqual(self.read('12')['people'], 12)

    def test_nonsense_never_breaks(self):
        for text in ('', '   ', 'asdf qwerty', '99999 people', '0 people', '25:99', '31/02', 'x' * 5000, '<script>alert(1)</script>', None):
            a = self.read(text)
            self.assertIsNone(a['people'] if text in ('', None) else None)
            self.assertIsInstance(a['date'], date)

    def test_times_stay_inside_the_working_day(self):
        a = self.read('tomorrow 7 am')
        self.assertGreaterEqual(a['start'], roomfinder.OPEN_MIN)
        a = self.read('tomorrow 11 pm for 3 hours')
        self.assertLessEqual(a['end'], roomfinder.CLOSE_MIN)


class FinderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        ad_auth.DEV_MODE = True
        db.init_db()
        socketserver.ThreadingTCPServer.allow_reuse_address = True
        cls.httpd = socketserver.ThreadingTCPServer(('127.0.0.1', PORT), server.AdminPortalHandler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        shutil.rmtree(_TMP, ignore_errors=True)

    def setUp(self):
        conn = db.get_db()
        conn.execute("DELETE FROM conference_bookings")
        conn.execute("DELETE FROM requests")
        conn.commit()
        conn.close()

    # ------------------------------------------------------------------ helpers
    def book(self, room, day, start, end, status='APPROVED'):
        N['n'] += 1
        conn = db.get_db()
        try:
            uid = conn.execute("SELECT id, department_id FROM users WHERE employee_id = 'EMP101'").fetchone()
            rid = conn.execute("SELECT id FROM conference_rooms WHERE room_name = ?", (room,)).fetchone()['id']
            cur = conn.execute("""INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title, request_date,
                                  start_time, end_time, location, status) VALUES (?, 'CONFERENCE_ROOM', ?, ?, 'x', ?, ?, ?, 'Talegaon', ?)""",
                               (f'RF-{N["n"]:04d}', uid['id'], uid['department_id'], day.isoformat(), start, end, status))
            conn.execute("INSERT INTO conference_bookings (request_id, conference_room_id, total_attendees) VALUES (?, ?, 4)", (cur.lastrowid, rid))
            conn.commit()
        finally:
            conn.close()

    def ask(self, text, now=NOW, **kw):
        conn = db.get_db()
        try:
            return roomfinder.answer(conn, text, now=now, **kw)
        finally:
            conn.close()

    def names(self, body):
        return [r['room_name'] for r in body['results']]

    def browser(self, ps='EMP101'):
        jar = http.cookiejar.CookieJar()
        op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

        def call(path):
            req = urllib.request.Request(f'http://127.0.0.1:{PORT}' + path, headers={'Content-Type': 'application/json'})
            try:
                with op.open(req) as r:
                    return r.status, json.loads(r.read() or b'{}')
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read() or b'{}')

        login = urllib.request.Request(f'http://127.0.0.1:{PORT}/api/auth/login', method='POST', headers={'Content-Type': 'application/json'},
                                       data=json.dumps({'employee_id': ps, 'password': 'x'}).encode())
        with op.open(login) as r:
            self.assertEqual(r.status, 200)
        return call

    # ------------------------------------------------------------------ the answer
    def test_free_rooms_that_fit_come_tightest_first(self):
        b = self.ask('12 people, tomorrow 3 pm, projector')
        self.assertEqual(b['mode'], 'exact')
        self.assertEqual(self.names(b), ['Godavari', 'Ganga', 'Yamuna'], 'the 12-seat room before the 20 and the 30')
        first = b['results'][0]
        self.assertEqual((first['date'], first['start_time'], first['end_time'], first['shift_minutes']), ('2026-11-25', '15:00', '16:00', 0))
        self.assertEqual(first['fit'], 'snug')
        self.assertEqual(b['results'][2]['fit'], 'roomy')
        self.assertEqual(b['understood']['day_label'], 'Wed 25 Nov')

    def test_rooms_too_small_are_left_out(self):
        self.assertEqual(self.names(self.ask('15 people tomorrow 3 pm')), ['Ganga', 'Yamuna'])
        self.assertEqual(self.names(self.ask('25 people tomorrow 3 pm')), ['Yamuna'])

    def test_a_booked_room_is_left_out_but_a_neighbouring_booking_is_not_a_clash(self):
        tomorrow = TUESDAY + timedelta(days=1)
        self.book('Godavari', tomorrow, '14:30', '15:30')
        self.book('Ganga', tomorrow, '14:00', '15:00')              # ends exactly when ours starts
        self.assertEqual(self.names(self.ask('10 people tomorrow 3 pm')), ['Ganga', 'Yamuna'])

    def test_cancelled_and_rejected_bookings_do_not_block(self):
        tomorrow = TUESDAY + timedelta(days=1)
        self.book('Godavari', tomorrow, '14:30', '15:30', status='CANCELLED')
        self.book('Godavari', tomorrow, '15:00', '16:00', status='REJECTED')
        self.assertEqual(self.names(self.ask('12 people tomorrow 3 pm'))[0], 'Godavari')

    def test_when_nothing_is_free_the_nearest_slots_are_offered(self):
        tomorrow = TUESDAY + timedelta(days=1)
        for room in ('Ganga', 'Godavari', 'Yamuna'):
            self.book(room, tomorrow, '14:30', '16:30')
        b = self.ask('10 people tomorrow 3 pm')
        self.assertEqual(b['mode'], 'nearest')
        self.assertTrue(b['results'])
        for r in b['results']:
            self.assertEqual(r['date'], '2026-11-25')
            self.assertNotEqual(r['shift_minutes'], 0)
            self.assertTrue(r['end_time'] <= '14:30' or r['start_time'] >= '16:30', r)
        self.assertEqual([abs(r['shift_minutes']) for r in b['results']], sorted(abs(r['shift_minutes']) for r in b['results']),
                         'closest to the wanted time first')

    def test_a_fully_booked_day_moves_to_the_next_day(self):
        tomorrow = TUESDAY + timedelta(days=1)
        for room in ('Ganga', 'Godavari', 'Yamuna'):
            self.book(room, tomorrow, '08:00', '20:00')
        b = self.ask('10 people tomorrow 3 pm')
        self.assertEqual(b['mode'], 'nearest')
        self.assertTrue(all(r['date'] == '2026-11-26' and r['moved_day'] and r['start_time'] == '15:00' for r in b['results']), b['results'])

    def test_no_time_given_means_the_earliest_free_slot(self):
        b = self.ask('10 people tomorrow')
        self.assertEqual(b['mode'], 'earliest')
        self.assertTrue(all(r['start_time'] == '08:00' for r in b['results']))
        self.book('Ganga', TUESDAY + timedelta(days=1), '08:00', '09:00')
        b = self.ask('10 people tomorrow')
        self.assertEqual({r['room_name']: r['start_time'] for r in b['results']}['Ganga'], '09:00')

    def test_today_never_offers_a_time_that_has_passed(self):
        b = self.ask('10 people today')                              # it is 09:10
        self.assertEqual(b['mode'], 'earliest')
        self.assertTrue(all(r['start_time'] >= '09:30' for r in b['results']), b['results'])
        b = self.ask('10 people today at 9 am')
        self.assertEqual(b['mode'], 'nearest', 'nine o\'clock has gone')
        self.assertTrue(all(r['start_time'] >= '09:30' for r in b['results']))

    def test_a_date_in_the_past_means_today(self):
        b = self.ask('10 people 2026-11-01 3 pm')
        self.assertEqual(b['understood']['date'], '2026-11-24')

    def test_nobody_big_enough(self):
        b = self.ask('45 people tomorrow 3 pm')
        self.assertEqual((b['mode'], b['results']), ('none', []))
        self.assertIn('largest seats 30', b['note'])

    def test_equipment_filters_rooms_by_their_facilities(self):
        self.assertEqual(sorted(self.names(self.ask('10 people tomorrow 3 pm whiteboard'))), ['Ganga', 'Godavari'])
        self.assertEqual(sorted(self.names(self.ask('10 people tomorrow 3 pm microphone'))), ['Ganga', 'Yamuna'])
        self.assertEqual(sorted(self.names(self.ask('10 people tomorrow 3 pm video call'))), ['Ganga', 'Godavari', 'Yamuna'])

    def test_when_no_room_has_everything_the_closest_are_shown_with_what_is_missing(self):
        b = self.ask('10 people tomorrow 3 pm podium whiteboard')
        self.assertTrue(b['relaxed'])
        self.assertTrue(b['results'])
        self.assertTrue(all(r['missing'] for r in b['results']), 'each room says what it lacks')

    def test_floor(self):
        self.assertEqual(self.names(self.ask('ground floor tomorrow 10 am')), ['Yamuna'])
        self.assertEqual(self.names(self.ask('2nd floor tomorrow 10 am')), ['Ganga'])
        self.assertEqual(self.names(self.ask('third floor tomorrow 10 am')), ['Godavari'])

    def test_the_form_fills_in_what_the_sentence_leaves_out(self):
        b = self.ask('tomorrow 3 pm', default_people=25)
        self.assertEqual(self.names(b), ['Yamuna'])
        self.assertIn('people', b['understood']['assumed'])
        b = self.ask('10 people 3 pm', default_date=date(2026, 12, 2))
        self.assertEqual(b['results'][0]['date'], '2026-12-02')

    def test_answers_reveal_nothing_about_who_booked(self):
        self.book('Ganga', TUESDAY + timedelta(days=1), '15:00', '16:00')
        text = json.dumps(self.ask('10 people tomorrow 3 pm'))
        for secret in ('Rahul', 'EMP101', 'RF-0'):
            self.assertNotIn(secret, text)

    # ------------------------------------------------------------------ over HTTP
    def test_anonymous_callers_are_refused(self):
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(f'http://127.0.0.1:{PORT}/api/rooms/find?q=12+people')
        self.assertEqual(cm.exception.code, 401)

    def test_an_empty_question_gets_a_helpful_message(self):
        st, d = self.browser()('/api/rooms/find?q=')
        self.assertEqual(st, 400)
        self.assertIn('12 people', d['error'] if 'error' in d else json.dumps(d))

    def test_the_endpoint_answers_for_a_signed_in_person(self):
        q = urllib.parse.quote('12 people, tomorrow 3 pm, projector')
        st, d = self.browser()(f'/api/rooms/find?q={q}&attendees=5')
        self.assertEqual(st, 200, d)
        self.assertEqual(d['mode'], 'exact')
        self.assertEqual(d['understood']['people'], 12, 'what is typed beats the form')
        self.assertEqual(d['results'][0]['room_name'], 'Godavari')
        tomorrow = (date.today() + timedelta(days=1)).isoformat()
        self.assertEqual(d['understood']['date'], tomorrow)

    def test_the_form_values_are_passed_through(self):
        st, d = self.browser()('/api/rooms/find?q=3+pm&attendees=25&date=' + (date.today() + timedelta(days=3)).isoformat())
        self.assertEqual(st, 200, d)
        self.assertEqual(d['understood']['people'], 25)
        self.assertEqual([r['room_name'] for r in d['results']], ['Yamuna'])

    def test_a_long_or_hostile_sentence_is_handled(self):
        q = urllib.parse.quote('<script>alert(1)</script>' + 'x' * 5000)
        st, d = self.browser()(f'/api/rooms/find?q={q}')
        self.assertEqual(st, 200, d)
        self.assertLessEqual(len(d['understood'].get('floor') or ''), 8)


if __name__ == '__main__':
    unittest.main()
