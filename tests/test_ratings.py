"""
Service ratings: after a conference room or pantry service has happened, the person who raised it can rate it with one tap;
admins see the satisfaction score. Runs against a freshly seeded temporary database in development login mode.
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
import urllib.request
from datetime import datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_TMP = tempfile.mkdtemp(prefix='ratings_test_')
os.environ['ADMIN_PORTAL_DB'] = os.path.join(_TMP, 'portal.db')
os.environ['MODE'] = 'development'
sys.path.insert(0, ROOT)

from portal import db        # noqa: E402
from portal import ad_auth   # noqa: E402
from portal import ratings   # noqa: E402
from portal import server    # noqa: E402

PORT = 5094
N = 0


def day(offset):
    return (datetime.now() + timedelta(days=offset)).strftime('%Y-%m-%d')


class RatingsTests(unittest.TestCase):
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
        conn.execute("DELETE FROM service_ratings")
        conn.execute("DELETE FROM conference_bookings WHERE request_id IN (SELECT id FROM requests WHERE request_number LIKE 'RT-%')")
        conn.execute("DELETE FROM requests WHERE request_number LIKE 'RT-%'")
        conn.execute("UPDATE requests SET status = 'CANCELLED' WHERE request_number NOT LIKE 'RT-%'")   # the demo data is not under test
        conn.commit()
        conn.close()

    # ------------------------------------------------------------------ helpers
    def browser(self, ps):
        jar = http.cookiejar.CookieJar()
        op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
        csrf = {'token': None}

        def call(method, path, body=None):
            data = json.dumps(body).encode() if body is not None else None
            headers = {'Content-Type': 'application/json'}
            if csrf['token']:
                headers['X-CSRF-Token'] = csrf['token']
            req = urllib.request.Request(f'http://127.0.0.1:{PORT}' + path, data=data, method=method, headers=headers)
            try:
                with op.open(req) as r:
                    out = json.loads(r.read() or b'{}')
                    if isinstance(out, dict) and out.get('csrf_token'):
                        csrf['token'] = out['csrf_token']
                    return r.status, out
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read() or b'{}')

        st, d = call('POST', '/api/auth/login', {'employee_id': ps, 'password': 'x'})
        self.assertEqual(st, 200, d)
        call('GET', '/api/auth/current_user')
        return call

    def user_id(self, ps):
        conn = db.get_db()
        try:
            return conn.execute("SELECT id FROM users WHERE employee_id = ?", (ps,)).fetchone()['id']
        finally:
            conn.close()

    def make_request(self, ps, rtype='CONFERENCE_ROOM', status='COMPLETED', date_offset=-1, end='10:00', room_id=None):
        global N
        N += 1
        conn = db.get_db()
        try:
            uid = self.user_id(ps)
            dept = conn.execute("SELECT department_id FROM users WHERE id = ?", (uid,)).fetchone()['department_id']
            cur = conn.execute("""INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title,
                                  request_date, start_time, end_time, location, status)
                                  VALUES (?, ?, ?, ?, ?, ?, '09:00', ?, 'Talegaon', ?)""",
                               (f'RT-{N:04d}', rtype, uid, dept, f'Meeting {N}', day(date_offset), end, status))
            rid = cur.lastrowid
            if rtype == 'CONFERENCE_ROOM':
                room = room_id or conn.execute("SELECT id FROM conference_rooms ORDER BY id LIMIT 1").fetchone()['id']
                conn.execute("INSERT INTO conference_bookings (request_id, conference_room_id, total_attendees) VALUES (?, ?, 5)", (rid, room))
            conn.commit()
            return rid
        finally:
            conn.close()

    # ------------------------------------------------------------------ who is asked, and when
    def test_a_finished_service_is_waiting_for_a_rating(self):
        rid = self.make_request('EMP101')
        pend = self.browser('EMP101')('GET', '/api/ratings/pending')[1]['pending']
        self.assertEqual([p['request_id'] for p in pend], [rid])
        self.assertEqual(pend[0]['service'], 'Conference room')
        self.assertTrue(pend[0]['room'])

    def test_nobody_is_asked_about_someone_elses_request(self):
        self.make_request('EMP101')
        self.assertEqual(self.browser('EMP102')('GET', '/api/ratings/pending')[1]['pending'], [])

    def test_a_service_that_has_not_happened_yet_is_not_asked_about(self):
        self.make_request('EMP101', date_offset=3)                       # next week
        self.make_request('EMP101', status='SUBMITTED')                  # never approved
        self.make_request('EMP101', status='REJECTED')
        self.make_request('EMP101', status='CANCELLED')
        later_today = (datetime.now() + timedelta(hours=2)).strftime('%H:%M')
        if later_today > datetime.now().strftime('%H:%M'):               # still ahead of us today
            self.make_request('EMP101', date_offset=0, end=later_today)
        self.assertEqual(self.browser('EMP101')('GET', '/api/ratings/pending')[1]['pending'], [])

    def test_only_rooms_and_pantry_are_rated(self):
        self.make_request('EMP101', rtype='FLAG_OFF')
        pantry = self.make_request('EMP101', rtype='PANTRY')
        ids = [p['request_id'] for p in self.browser('EMP101')('GET', '/api/ratings/pending')[1]['pending']]
        self.assertEqual(ids, [pantry])

    def test_old_services_are_not_chased(self):
        self.make_request('EMP101', date_offset=-45)
        self.assertEqual(self.browser('EMP101')('GET', '/api/ratings/pending')[1]['pending'], [])

    def test_only_a_few_are_shown_at_a_time(self):
        for _ in range(8):
            self.make_request('EMP101')
        self.assertEqual(len(self.browser('EMP101')('GET', '/api/ratings/pending')[1]['pending']), ratings.PENDING_MAX)

    # ------------------------------------------------------------------ rating
    def test_one_tap_rates_the_service_and_it_stops_being_asked(self):
        rid = self.make_request('EMP101')
        emp = self.browser('EMP101')
        st, d = emp('POST', '/api/ratings', {'request_id': rid, 'rating': 5})
        self.assertEqual((st, d.get('rating')), (200, 5), d)
        self.assertEqual(emp('GET', '/api/ratings/pending')[1]['pending'], [])

    def test_the_comment_can_follow_the_tap_and_the_rating_can_change(self):
        rid = self.make_request('EMP101')
        emp = self.browser('EMP101')
        emp('POST', '/api/ratings', {'request_id': rid, 'rating': 2})
        emp('POST', '/api/ratings', {'request_id': rid, 'rating': 2, 'comment': 'Projector did not work'})
        emp('POST', '/api/ratings', {'request_id': rid, 'rating': 3})        # changed her mind; the comment stays
        conn = db.get_db()
        row = conn.execute("SELECT rating, comment FROM service_ratings WHERE request_id = ?", (rid,)).fetchone()
        count = conn.execute("SELECT COUNT(*) FROM service_ratings WHERE request_id = ?", (rid,)).fetchone()[0]
        conn.close()
        self.assertEqual((row['rating'], row['comment'], count), (3, 'Projector did not work', 1))

    def test_bad_input_is_refused(self):
        rid = self.make_request('EMP101')
        emp = self.browser('EMP101')
        for body in ({'request_id': rid, 'rating': 0}, {'request_id': rid, 'rating': 6}, {'request_id': rid, 'rating': 'x'},
                     {'request_id': rid}, {'rating': 4}, {'request_id': 'abc', 'rating': 4}):
            self.assertEqual(emp('POST', '/api/ratings', body)[0], 400, body)
        conn = db.get_db()
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM service_ratings").fetchone()[0], 0)
        conn.close()

    def test_nobody_can_rate_for_somebody_else_or_before_it_happened(self):
        rid = self.make_request('EMP101')
        future = self.make_request('EMP101', date_offset=5)
        self.assertEqual(self.browser('EMP102')('POST', '/api/ratings', {'request_id': rid, 'rating': 1})[0], 403)
        self.assertEqual(self.browser('EMP101')('POST', '/api/ratings', {'request_id': future, 'rating': 5})[0], 403)

    def test_the_comment_is_cleaned_and_limited(self):
        rid = self.make_request('EMP101')
        self.browser('EMP101')('POST', '/api/ratings', {'request_id': rid, 'rating': 4, 'comment': 'ok\x00\x07' + 'x' * 900})
        conn = db.get_db()
        comment = conn.execute("SELECT comment FROM service_ratings").fetchone()[0]
        conn.close()
        self.assertEqual(len(comment), ratings.COMMENT_MAX)
        self.assertNotIn('\x00', comment)

    def test_not_now_hides_it_and_counts_as_no_rating(self):
        rid = self.make_request('EMP101')
        emp = self.browser('EMP101')
        self.assertEqual(emp('POST', '/api/ratings/skip', {'request_id': rid})[0], 200)
        self.assertEqual(emp('GET', '/api/ratings/pending')[1]['pending'], [])
        admin = self.browser('ADM201')
        s = admin('GET', '/api/ratings/summary')[1]
        self.assertEqual((s['count'], s['skipped'], s['average']), (0, 1, None))

    def test_anonymous_callers_are_refused(self):
        req = urllib.request.Request(f'http://127.0.0.1:{PORT}/api/ratings/pending')
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(req)
        self.assertEqual(cm.exception.code, 401)

    # ------------------------------------------------------------------ the admin's satisfaction figures
    def test_only_admins_see_the_summary(self):
        self.assertEqual(self.browser('EMP101')('GET', '/api/ratings/summary')[0], 403)
        self.assertEqual(self.browser('ADM201')('GET', '/api/ratings/summary')[0], 200)

    def test_an_empty_summary_has_no_made_up_numbers(self):
        s = self.browser('ADM201')('GET', '/api/ratings/summary')[1]
        self.assertEqual((s['count'], s['average'], s['satisfied_pct'], s['trend']), (0, None, None, None))
        self.assertEqual(s['attention'], [])

    def test_the_summary_adds_up(self):
        emp = self.browser('EMP101')
        room_a = self.make_request('EMP101')
        room_b = self.make_request('EMP101')
        pantry = self.make_request('EMP101', rtype='PANTRY')
        pantry2 = self.make_request('EMP101', rtype='PANTRY')
        for rid, stars, comment in ((room_a, 5, None), (room_b, 1, 'Room was dirty'), (pantry, 4, None), (pantry2, 2, 'Tea was cold')):
            emp('POST', '/api/ratings', {'request_id': rid, 'rating': stars, 'comment': comment})
        s = self.browser('ADM201')('GET', '/api/ratings/summary')[1]
        self.assertEqual(s['count'], 4)
        self.assertEqual(s['average'], 3.0)
        self.assertEqual(s['satisfied_pct'], 50.0)                        # 4 and 5 stars are "satisfied"
        self.assertEqual(s['distribution'], {'1': 1, '2': 1, '3': 0, '4': 1, '5': 1})
        by_type = {t['type']: t for t in s['by_type']}
        self.assertEqual((by_type['CONFERENCE_ROOM']['average'], by_type['CONFERENCE_ROOM']['count']), (3.0, 2))
        self.assertEqual((by_type['PANTRY']['average'], by_type['PANTRY']['count']), (3.0, 2))
        self.assertEqual([a['rating'] for a in s['attention']].count(1), 1)
        self.assertEqual({a['comment'] for a in s['attention']}, {'Room was dirty', 'Tea was cold'})
        self.assertTrue(all(a['rating'] <= 2 for a in s['attention']))
        self.assertEqual(s['by_room'][0]['count'], 2)
        self.assertEqual(s['last_30_days']['count'], 4)
        self.assertIsNone(s['trend'], 'nothing earlier to compare with')

    def test_the_trend_compares_the_last_30_days_with_the_30_before(self):
        emp = self.browser('EMP101')
        old = self.make_request('EMP101')
        new = self.make_request('EMP101')
        emp('POST', '/api/ratings', {'request_id': old, 'rating': 2})
        emp('POST', '/api/ratings', {'request_id': new, 'rating': 5})
        long_ago = (datetime.now() - timedelta(days=40)).strftime('%Y-%m-%d %H:%M:%S')
        conn = db.get_db()
        conn.execute("UPDATE service_ratings SET created_at = ?, updated_at = ? WHERE request_id = ?", (long_ago, long_ago, old))
        conn.commit()
        conn.close()
        s = self.browser('ADM201')('GET', '/api/ratings/summary')[1]
        self.assertEqual(s['trend'], 3.0)


if __name__ == '__main__':
    unittest.main()
