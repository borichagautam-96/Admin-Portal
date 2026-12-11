"""
Home screen summary: the badges on the module tiles and the "your day" strip. Each person sees their own numbers;
admin roles also see what waits for review. Runs against a freshly seeded temporary database in development login mode.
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
_TMP = tempfile.mkdtemp(prefix='hub_test_')
os.environ['ADMIN_PORTAL_DB'] = os.path.join(_TMP, 'portal.db')
os.environ['MODE'] = 'development'
sys.path.insert(0, ROOT)

from portal import db        # noqa: E402
from portal import ad_auth   # noqa: E402
from portal import server    # noqa: E402

PORT = 5095
N = {'n': 0}


def day(offset):
    return (datetime.now() + timedelta(days=offset)).strftime('%Y-%m-%d')


class HubTests(unittest.TestCase):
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
        conn.execute("DELETE FROM conference_bookings WHERE request_id IN (SELECT id FROM requests WHERE request_number LIKE 'HB-%')")
        conn.execute("DELETE FROM requests WHERE request_number LIKE 'HB-%'")
        conn.execute("UPDATE requests SET status = 'CANCELLED' WHERE request_number NOT LIKE 'HB-%'")   # demo data is not under test
        conn.execute("DELETE FROM stationery_requirements")
        conn.execute("DELETE FROM device_forms")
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

    def uid(self, ps):
        conn = db.get_db()
        try:
            return conn.execute("SELECT id FROM users WHERE employee_id = ?", (ps,)).fetchone()['id']
        finally:
            conn.close()

    def make(self, ps, rtype='CONFERENCE_ROOM', status='SUBMITTED', date_offset=1, start='10:00', end='11:00', updated_days_ago=0, room=True):
        N['n'] += 1
        conn = db.get_db()
        try:
            uid = self.uid(ps)
            dept = conn.execute("SELECT department_id FROM users WHERE id = ?", (uid,)).fetchone()['department_id']
            updated = (datetime.now() - timedelta(days=updated_days_ago)).strftime('%Y-%m-%d %H:%M:%S')
            cur = conn.execute("""INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title, request_date,
                                  start_time, end_time, location, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Talegaon', ?, ?)""",
                               (f'HB-{N["n"]:04d}', rtype, uid, dept, f'Event {N["n"]}', day(date_offset), start, end, status, updated))
            rid = cur.lastrowid
            if rtype == 'CONFERENCE_ROOM' and room:
                rm = conn.execute("SELECT id FROM conference_rooms ORDER BY id LIMIT 1").fetchone()['id']
                conn.execute("INSERT INTO conference_bookings (request_id, conference_room_id, total_attendees) VALUES (?, ?, 4)", (rid, rm))
            conn.commit()
            return rid
        finally:
            conn.close()

    def summary(self, ps):
        st, d = self.browser(ps)('GET', '/api/hub/summary')
        self.assertEqual(st, 200, d)
        return d

    # ------------------------------------------------------------------ badges
    def test_nothing_waiting_means_no_badges(self):
        d = self.summary('EMP101')
        self.assertTrue(all(v is None for v in d['badges'].values()), d['badges'])
        self.assertIsNone(d['your_day']['next'])
        self.assertEqual((d['your_day']['pending_approval'], d['your_day']['attention_total']), (0, 0))

    def test_my_requests_waiting_for_approval_show_as_pending_on_their_tile(self):
        self.make('EMP101', 'CONFERENCE_ROOM', 'SUBMITTED')
        self.make('EMP101', 'CONFERENCE_ROOM', 'UNDER_REVIEW')
        self.make('EMP101', 'PANTRY', 'SUBMITTED')
        b = self.summary('EMP101')['badges']
        self.assertEqual(b['conference'], {'count': 2, 'label': 'pending', 'tone': 'blue'})
        self.assertEqual(b['pantry']['count'], 1)
        self.assertIsNone(b['flagoff'])

    def test_somebody_elses_requests_are_not_my_numbers(self):
        self.make('EMP101', 'CONFERENCE_ROOM', 'SUBMITTED')
        d = self.summary('EMP102')
        self.assertIsNone(d['badges']['conference'])
        self.assertEqual(d['your_day']['pending_approval'], 0)
        self.assertNotIn('pending_approvals', d, 'only admins get the portal-wide count')

    def test_admins_see_what_waits_for_review(self):
        self.make('EMP101', 'FLAG_OFF', 'SUBMITTED')
        self.make('EMP102', 'FLAG_OFF', 'RE_SUBMITTED')
        self.make('EMP102', 'FAT', 'UNDER_REVIEW')
        self.make('EMP102', 'FLAG_OFF', 'APPROVED')                      # already decided: not waiting
        d = self.summary('ADM201')
        self.assertEqual(d['badges']['flagoff'], {'count': 2, 'label': 'to review', 'tone': 'amber'})
        self.assertEqual(d['badges']['fat']['count'], 1)
        self.assertEqual(d['pending_approvals'], 3)

    def test_a_rejected_or_returned_request_needs_action_and_comes_first(self):
        self.make('EMP101', 'PANTRY', 'SUBMITTED')
        self.make('EMP101', 'PANTRY', 'REJECTED')
        self.make('EMP101', 'PANTRY', 'RETURNED_FOR_CORRECTION')
        d = self.summary('EMP101')
        self.assertEqual(d['badges']['pantry'], {'count': 2, 'label': 'need action', 'tone': 'red'})
        self.assertEqual(d['your_day']['attention_total'], 2)
        self.assertEqual({a['status_label'] for a in d['your_day']['attention']}, {'Rejected', 'Returned for correction'})

    def test_old_rejections_are_not_chased(self):
        self.make('EMP101', 'PANTRY', 'REJECTED', updated_days_ago=40)
        d = self.summary('EMP101')
        self.assertIsNone(d['badges']['pantry'])
        self.assertEqual(d['your_day']['attention'], [])

    def test_the_attention_list_is_short(self):
        for _ in range(6):
            self.make('EMP101', 'PANTRY', 'REJECTED')
        d = self.summary('EMP101')
        self.assertEqual(len(d['your_day']['attention']), 3)
        self.assertEqual(d['your_day']['attention_total'], 6)

    def test_stationery_and_device_forms_have_their_own_badges(self):
        me = self.uid('EMP101')
        approver = self.uid('MGR301')
        conn = db.get_db()
        conn.execute("""INSERT INTO stationery_requirements (requirement_no, request_date, created_by_id, project_debit_code, delivery_location, status)
                        VALUES ('STR-HB-1', ?, ?, 'PRJ-1', 'Talegaon', 'SUBMITTED')""", (day(0), me))
        conn.execute("""INSERT INTO device_forms (reference_no, form_type, user_id, approver_id, status) VALUES ('DF-HB-1', 'laptop_gate_pass', ?, ?, 'pending_authority')""", (me, approver))
        conn.commit()
        conn.close()
        mine = self.summary('EMP101')['badges']
        self.assertEqual(mine['stationery'], {'count': 1, 'label': 'pending', 'tone': 'blue'})
        self.assertEqual(mine['laptopMobile'], {'count': 1, 'label': 'pending', 'tone': 'blue'})
        boss = self.summary('MGR301')['badges']
        self.assertEqual(boss['laptopMobile'], {'count': 1, 'label': 'to approve', 'tone': 'amber'}, 'the department head approves it')
        self.assertEqual(boss['stationery']['label'], 'to review')

    # ------------------------------------------------------------------ your day
    def test_the_next_booking_is_the_soonest_confirmed_one(self):
        self.make('EMP101', 'CONFERENCE_ROOM', 'SUBMITTED', date_offset=1)           # not confirmed yet
        self.make('EMP101', 'CONFERENCE_ROOM', 'APPROVED', date_offset=5)
        soon = self.make('EMP101', 'CONFERENCE_ROOM', 'APPROVED', date_offset=2, start='14:00', end='15:00')
        self.make('EMP101', 'CONFERENCE_ROOM', 'APPROVED', date_offset=-3)           # in the past
        nxt = self.summary('EMP101')['your_day']['next']
        self.assertEqual(nxt['request_id'], soon)
        self.assertEqual((nxt['start_time'], nxt['end_time']), ('14:00', '15:00'))
        self.assertFalse(nxt['is_today'])
        self.assertTrue(nxt['place'], 'the room name is shown')
        self.assertEqual(nxt['service'], 'Conference room')

    def test_a_meeting_under_way_is_still_the_next_one(self):
        now = datetime.now()
        start = (now - timedelta(minutes=5)).strftime('%H:%M')
        end = (now + timedelta(minutes=50)).strftime('%H:%M')
        if end < start:                                      # too close to midnight to build a sensible window
            self.skipTest('midnight')
        rid = self.make('EMP101', 'CONFERENCE_ROOM', 'IN_PROGRESS', date_offset=0, start=start, end=end)
        nxt = self.summary('EMP101')['your_day']['next']
        self.assertEqual(nxt['request_id'], rid)
        self.assertTrue(nxt['in_progress'] and nxt['is_today'])

    def test_a_meeting_that_has_finished_is_not_next(self):
        self.make('EMP101', 'CONFERENCE_ROOM', 'APPROVED', date_offset=0, start='00:01', end='00:02')
        self.assertIsNone(self.summary('EMP101')['your_day']['next'])

    def test_todays_count_ignores_cancelled_and_rejected(self):
        self.make('EMP101', 'PANTRY', 'APPROVED', date_offset=0)
        self.make('EMP101', 'PANTRY', 'CANCELLED', date_offset=0)
        self.make('EMP101', 'PANTRY', 'REJECTED', date_offset=0)
        self.assertEqual(self.summary('EMP101')['your_day']['today_count'], 1)

    def test_anonymous_callers_are_refused(self):
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(f'http://127.0.0.1:{PORT}/api/hub/summary')
        self.assertEqual(cm.exception.code, 401)


if __name__ == '__main__':
    unittest.main()
