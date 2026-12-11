"""
Server side of the new features: notifications on approve / reject / assign, global search,
admin analytics and its Excel export, and double-booking protection.

Runs against a freshly seeded temporary database and its own HTTP server.
"""

import http.cookiejar
import io
import json
import os
import socketserver
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import zipfile
from datetime import date, timedelta

os.environ['MODE'] = 'development'
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_TMP = tempfile.mkdtemp(prefix='new_features_test_')
os.environ['ADMIN_PORTAL_DB'] = os.path.join(_TMP, 'portal.db')

import openpyxl                  # noqa: E402
from portal import analytics     # noqa: E402
from portal import db            # noqa: E402
from portal import mailer        # noqa: E402
from portal import search        # noqa: E402
from portal import server        # noqa: E402

PORT = 8131
XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'


class Client:
    """One browser: its own cookie jar and CSRF token."""

    def __init__(self):
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.csrf = None

    def raw(self, method, path, payload=None):
        headers = {'Accept': 'application/json', 'Connection': 'close'}
        body = None
        if payload is not None:
            body = json.dumps(payload).encode()
            headers['Content-Type'] = 'application/json'
        if self.csrf:
            headers['X-CSRF-Token'] = self.csrf
        req = urllib.request.Request(f'http://localhost:{PORT}{path}', data=body, headers=headers, method=method)
        try:
            with self.opener.open(req) as resp:
                return resp.status, dict(resp.headers), resp.read()
        except urllib.error.HTTPError as err:
            return err.code, dict(err.headers), err.read()

    def call(self, method, path, payload=None):
        status, _headers, data = self.raw(method, path, payload)
        try:
            parsed = json.loads(data.decode())
        except ValueError:
            parsed = {}
        if isinstance(parsed, dict) and parsed.get('csrf_token'):
            self.csrf = parsed['csrf_token']
        return status, parsed

    def get(self, path):
        return self.call('GET', path)

    def post(self, path, payload):
        return self.call('POST', path, payload)

    def login(self, ps):
        status, res = self.post('/api/auth/login', {'employee_id': ps, 'password': 'test-password', 'domain': 'LOCAL'})
        assert status == 200, f'login as {ps} failed: {res}'
        return self


def booking(title, day, start, end, room=1, **extra):
    payload = {'request_type': 'CONFERENCE_ROOM', 'meeting_title': title, 'project_code': 'PRJ-NF-01',
               'request_date': day, 'start_time': start, 'end_time': end, 'conference_room_id': room,
               'internal_attendees': 4, 'total_attendees': 4}
    payload.update(extra)
    return payload


class NewFeatureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init_db()
        socketserver.TCPServer.allow_reuse_address = True
        cls.server = socketserver.ThreadingTCPServer(('127.0.0.1', PORT), server.AdminPortalHandler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        time.sleep(0.8)
        cls.emp = Client().login('EMP101')
        cls.emp2 = Client().login('EMP102')
        cls.mgr = Client().login('MGR301')

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def notifications(self, client):
        status, res = client.get('/api/notifications')
        self.assertEqual(status, 200)
        return res['notifications']

    def make_request(self, client, title, day_offset, start, end, room=1):
        day = (date.today() + timedelta(days=day_offset)).isoformat()
        status, res = client.post('/api/requests', booking(title, day, start, end, room))
        self.assertEqual(status, 201, res)
        return res['request_id']

    # ------------------------------------------------------------------ notifications (feature 2)
    def test_approve_reject_assign_notify_the_requester(self):
        approve_id = self.make_request(self.emp, 'Notify approve', 11, '09:00', '10:00', room=1)
        reject_id = self.make_request(self.emp, 'Notify reject', 11, '11:00', '12:00', room=1)
        assign_id = self.make_request(self.emp, 'Notify assign', 11, '13:00', '14:00', room=1)

        status, res = self.mgr.post(f'/api/requests/{approve_id}/action', {'action': 'APPROVE', 'remarks': 'ok'})
        self.assertEqual(status, 200, res)
        status, res = self.mgr.post(f'/api/requests/{reject_id}/action', {'action': 'REJECT', 'reason': 'Room needed for audit'})
        self.assertEqual(status, 200, res)
        adm = Client().login('ADM201')
        adm_id = adm.get('/api/auth/current_user')[1]['user']['id']
        status, res = self.mgr.post(f'/api/requests/{assign_id}/action', {'action': 'ASSIGN', 'assigned_to_id': adm_id})
        self.assertEqual(status, 200, res)

        mine = {(n['request_id'], n['notification_type']) for n in self.notifications(self.emp)}
        self.assertIn((approve_id, 'REQUEST_APPROVED'), mine)
        self.assertIn((reject_id, 'REQUEST_REJECTED'), mine)
        self.assertIn((assign_id, 'REQUEST_ASSIGNED'), mine, 'the requester is told about the assignment')

        theirs = {(n['request_id'], n['notification_type']) for n in self.notifications(adm)}
        self.assertIn((assign_id, 'TASK_ASSIGNED'), theirs, 'the assignee is still told as before')
        self.assertNotIn((assign_id, 'REQUEST_ASSIGNED'), theirs, 'the assignee does not get the requester notice')

        # the requester's notice names who it was assigned to, and an unread count follows
        text = next(n for n in self.notifications(self.emp) if n['notification_type'] == 'REQUEST_ASSIGNED' and n['request_id'] == assign_id)
        self.assertIn('Ananya Roy', text['message'])
        self.assertGreater(self.emp.get('/api/notifications')[1]['unread_count'], 0)

    def test_assignment_letter_is_worded_for_the_requester(self):
        keyword, heading, opening = mailer.EVENTS['REQUEST_ASSIGNED']
        self.assertEqual(mailer.EVENT_TONE['REQUEST_ASSIGNED'], 'info')
        subject, text, html = mailer.compose('REQUEST_ASSIGNED', 'Rahul', 'Request CR-1 Assigned', 'Assigned to Ananya.',
                                             [('Assigned to', 'Ananya Roy')])
        self.assertIn('Assigned', subject)
        self.assertIn('Ananya Roy', text)
        self.assertIn('Ananya Roy', html)
        self.assertIn('assigned', opening.lower())

    # ------------------------------------------------------------------ search (feature 6)
    def test_search_respects_who_may_see_what(self):
        self.make_request(self.emp, 'Zebra Quarterly Review', 12, '09:00', '10:00', room=2)

        _, own = self.emp.get('/api/search?q=Zebra')
        self.assertEqual([r['meeting_title'] for r in own['requests']], ['Zebra Quarterly Review'])
        _, other = self.emp2.get('/api/search?q=Zebra')
        self.assertEqual(other['requests'], [], "an employee never finds someone else's request")
        _, staff = self.mgr.get('/api/search?q=Zebra')
        self.assertEqual(len(staff['requests']), 1)
        _, by_person = self.mgr.get('/api/search?q=Rahul')
        self.assertTrue(any(r['meeting_title'] == 'Zebra Quarterly Review' for r in by_person['requests']),
                        'staff can search requests by the requester name')

        _, rooms = self.emp.get('/api/search?q=Ganga')
        self.assertTrue(any(r['room_name'] == 'Ganga' for r in rooms['rooms']))

        _, people_emp = self.emp.get('/api/search?q=Rahul')
        self.assertTrue(people_emp['users'])
        for u in people_emp['users']:
            self.assertEqual(set(u), {'id', 'employee_id', 'name'}, 'employees see name and PS number only')
        _, people_staff = self.mgr.get('/api/search?q=Rahul')
        self.assertIn('email', people_staff['users'][0])

    def test_search_input_is_handled_safely(self):
        _, short = self.emp.get('/api/search?q=a')
        self.assertEqual((short['requests'], short['rooms'], short['users']), ([], [], []))
        _, blank = self.emp.get('/api/search')
        self.assertEqual(blank['requests'], [])
        for hostile in ("%25%25", "_", "'%20OR%201%3D1%20--", "%22%3Cscript%3E", "x" * 500):
            status, res = self.emp.get('/api/search?q=' + hostile)
            self.assertEqual(status, 200, hostile)
            self.assertEqual(res['requests'], [], f'{hostile!r} must not match everything')
        _, long_q = self.emp.get('/api/search?q=' + 'x' * 500)
        self.assertLessEqual(len(long_q['query']), search.MAX_QUERY)

    def test_search_needs_a_signed_in_user(self):
        status, _headers, _body = Client().raw('GET', '/api/search?q=Ganga')
        self.assertEqual(status, 401)

    def test_search_wildcards_are_literal(self):
        conn = db.get_db()
        try:
            self.assertEqual(search.like_pattern('50%_off\\'), '%50\\%\\_off\\\\%')
            # 100%-style text only matches titles that really contain it
            self.make_request(self.emp, '100% focus day', 12, '11:00', '12:00', room=2)
            self.make_request(self.emp, '100 percent', 12, '13:00', '14:00', room=2)
            user = {'id': conn.execute("SELECT id FROM users WHERE employee_id='EMP101'").fetchone()['id']}
            found = search.search(conn, user, False, '100%')['requests']
            self.assertEqual([r['meeting_title'] for r in found], ['100% focus day'])
        finally:
            conn.close()

    # ------------------------------------------------------------------ analytics (feature 5)
    def seed_analytics_window(self):
        """Known rows in a quiet week (Mon 2031-03-03 .. Fri 2031-03-07)."""
        conn = db.get_db()
        try:
            conn.execute("DELETE FROM requests WHERE request_date BETWEEN '2031-03-03' AND '2031-03-07'")
            emp = conn.execute("SELECT id FROM users WHERE employee_id='EMP101'").fetchone()['id']

            def add(no, title, status, day, start, end, room, created, dept=1, approved_at=None):
                cur = conn.execute("""INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title,
                                      request_date, start_time, end_time, location, status, created_at)
                                      VALUES (?, 'CONFERENCE_ROOM', ?, ?, ?, ?, ?, ?, 'Room', ?, ?)""",
                                   (no, emp, dept, title, day, start, end, status, created))
                rid = cur.lastrowid
                if room:
                    conn.execute("INSERT INTO conference_bookings (request_id, conference_room_id, total_attendees) VALUES (?, ?, 4)", (rid, room))
                if approved_at:
                    conn.execute("INSERT INTO audit_logs (user_id, request_id, action, created_at) VALUES (?, ?, 'APPROVE', ?)", (emp, rid, approved_at))
                return rid

            add('AN-1', 'Room1 9-11', 'APPROVED', '2031-03-03', '09:00', '11:00', 1, '2031-03-03 09:00:00', 1, '2031-03-03 11:00:00')
            add('AN-2', 'Room2 10-11:30', 'COMPLETED', '2031-03-04', '10:00', '11:30', 2, '2031-03-03 09:00:00', 2, '2031-03-03 10:00:00')
            add('AN-3', 'Cancelled does not count', 'CANCELLED', '2031-03-05', '09:00', '17:00', 1, '2031-03-03 09:00:00', 2)
            add('AN-4', 'Draft does not count', 'DRAFT', '2031-03-05', '09:00', '17:00', 1, '2031-03-03 09:00:00', 2)
            add('AN-5', 'Rejected does not count', 'REJECTED', '2031-03-06', '09:00', '17:00', 1, '2031-03-03 09:00:00', 2)
            add('AN-6', '=HYPERLINK("http://evil.example","click")', 'SUBMITTED', '2031-03-07', '14:00', '15:00', None, '2031-03-07 08:00:00', 1)
            conn.commit()
        finally:
            conn.close()

    def test_analytics_numbers_match_the_data(self):
        self.seed_analytics_window()
        conn = db.get_db()
        try:
            data = analytics.build(conn, '2031-03-03', '2031-03-07')
        finally:
            conn.close()

        self.assertEqual(data['range'], {'from': '2031-03-03', 'to': '2031-03-07'})
        self.assertEqual(data['summary']['room_bookings'], 2, 'cancelled, draft and rejected bookings are not counted')
        self.assertEqual(data['summary']['total_requests'], 5, 'everything except the draft')

        hours = {p['hour']: p['bookings'] for p in data['peak_hours']}
        self.assertEqual((hours[9], hours[10], hours[11], hours[12]), (1, 2, 1, 0))
        self.assertEqual(sorted(hours)[0], 8, 'the working day is always shown')
        self.assertEqual(len([h for h in hours if 8 <= h < 20]), 12)

        rooms = {r['room']: r for r in data['room_utilisation']}
        ganga, godavari = rooms['Ganga'], rooms['Godavari']
        self.assertEqual((ganga['bookings'], ganga['booked_hours'], ganga['bookable_hours']), (1, 2.0, 60))
        self.assertAlmostEqual(ganga['utilisation_pct'], 3.3, places=1)
        self.assertEqual((godavari['bookings'], godavari['booked_hours']), (1, 1.5))
        self.assertAlmostEqual(godavari['utilisation_pct'], 2.5, places=1)

        depts = {d['department']: d for d in data['department_requests']}
        self.assertEqual(sum(d['total'] for d in depts.values()), 5)
        dept2 = next(d for d in data['department_requests'] if d['rejected_or_cancelled'] == 2)
        self.assertEqual((dept2['total'], dept2['approved_or_done'], dept2['pending']), (3, 1, 0))

        appr = data['approval_time']
        self.assertEqual(appr['sample'], 2)
        self.assertEqual((appr['avg_hours'], appr['median_hours']), (1.5, 1.5))     # 2 h and 1 h
        by_label = {b['label']: b['count'] for b in appr['buckets']}
        self.assertEqual(by_label['1 - 4 hours'], 2)
        self.assertEqual(sum(by_label.values()), 2)
        self.assertGreaterEqual(appr['waiting_now'], 1)

    def test_analytics_range_rules(self):
        today = date(2026, 6, 15)
        self.assertEqual(analytics.parse_range(None, None, today), ('2026-03-18', '2026-06-15'))
        self.assertEqual(analytics.parse_range('2026-01-01', '2026-01-31', today), ('2026-01-01', '2026-01-31'))
        self.assertEqual(analytics.parse_range('2026-01-01', None, today), ('2026-01-01', '2026-06-15'))
        for bad in [('2026-13-01', None), ('20260101', None), ('2026-1-1', None), ('nope', None), ("2026-01-01'; --", None),
                    ('2026-02-30', None), ('2026-02-01', '2026-01-01'), ('2020-01-01', '2026-01-01')]:
            with self.assertRaises(ValueError, msg=str(bad)):
                analytics.parse_range(bad[0], bad[1], today)

    def test_analytics_endpoint_permissions_and_validation(self):
        status, res = self.mgr.get('/api/reports/analytics?from=2031-03-03&to=2031-03-07')
        self.assertEqual(status, 200)
        for key in ('range', 'summary', 'peak_hours', 'room_utilisation', 'department_requests', 'approval_time'):
            self.assertIn(key, res)
        self.assertEqual(self.emp.get('/api/reports/analytics')[0], 403)
        self.assertEqual(self.emp.raw('GET', '/api/reports/analytics/export')[0], 403)
        self.assertEqual(Client().raw('GET', '/api/reports/analytics')[0], 401)
        for q in ('from=bad', 'from=2031-03-07&to=2031-03-03', 'from=2000-01-01&to=2031-01-01'):
            status, res = self.mgr.get('/api/reports/analytics?' + q)
            self.assertEqual(status, 400, q)
            self.assertIn('error', res)
        self.assertEqual(self.mgr.get('/api/reports/analytics')[0], 200, 'default period works')

    # ------------------------------------------------------------------ Excel export (feature 7)
    def test_excel_export_content_and_safety(self):
        self.seed_analytics_window()
        status, headers, body = self.mgr.raw('GET', '/api/reports/analytics/export?from=2031-03-03&to=2031-03-07')
        self.assertEqual(status, 200)
        self.assertEqual(headers['Content-Type'], XLSX)
        self.assertIn('attachment; filename="Admin_Analytics_2031-03-03_to_2031-03-07.xlsx"', headers['Content-Disposition'])
        self.assertEqual(int(headers['Content-Length']), len(body))

        wb = openpyxl.load_workbook(io.BytesIO(body))
        self.assertEqual(wb.sheetnames, ['Summary', 'Peak hours', 'Room utilisation', 'Departments', 'Approval time', 'Requests'])
        summary = {row[0].value: row[1].value for row in wb['Summary'].iter_rows(min_row=1, max_row=13)}
        self.assertEqual(summary['Requests listed on the Requests sheet'], 5)
        self.assertEqual(summary['Period'], '2031-03-03 to 2031-03-07')
        self.assertEqual(summary['Room bookings counted'], 2)
        self.assertEqual(summary['Average approval time (hours)'], 1.5)

        ws = wb['Requests']
        titles = [r[2].value for r in ws.iter_rows(min_row=2)]
        self.assertEqual(len(titles), 5, 'the draft is left out')
        self.assertIn('Room1 9-11', titles)
        self.assertNotIn('Draft does not count', titles)

        # a title that starts with '=' is stored as text, never as a formula
        evil = '=HYPERLINK("http://evil.example","click")'
        self.assertIn(evil, titles)
        cell = next(r[2] for r in ws.iter_rows(min_row=2) if r[2].value == evil)
        self.assertNotEqual(cell.data_type, 'f')
        with zipfile.ZipFile(io.BytesIO(body)) as z:
            for name in z.namelist():
                if name.startswith('xl/worksheets/'):
                    self.assertNotIn(b'<f>', z.read(name), f'{name} contains a formula')

        conn = db.get_db()
        try:
            logged = conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action='EXPORT_ANALYTICS'").fetchone()[0]
        finally:
            conn.close()
        self.assertGreaterEqual(logged, 1, 'the download is recorded in the audit log')

    # ------------------------------------------------------------------ availability (feature 1)
    def test_double_booking_is_refused_and_shown_as_taken(self):
        day = (date.today() + timedelta(days=15)).isoformat()
        status, res = self.emp.post('/api/requests', booking('First come', day, '13:00', '14:00', room=3))
        self.assertEqual(status, 201, res)

        status, res = self.emp2.post('/api/requests', booking('Second try', day, '13:30', '14:30', room=3))
        self.assertGreaterEqual(status, 400, 'an overlapping booking must be refused')
        self.assertLess(status, 500)

        status, res = self.emp2.post('/api/requests', booking('Right after', day, '14:00', '15:00', room=3))
        self.assertEqual(status, 201, 'back-to-back bookings are fine')

        _, avail = self.emp2.get(f'/api/conference-rooms/availability?date={day}')
        room = next(r for r in avail['rooms_availability'] if r['room']['id'] == 3)
        slot = {s['start_time']: s for s in room['timeline']}
        self.assertFalse(slot['13:00']['is_available'])
        self.assertFalse(slot['13:30']['is_available'])
        self.assertFalse(slot['14:00']['is_available'], 'the second employee own booking is shown as taken too')
        self.assertTrue(slot['15:00']['is_available'])
        self.assertEqual(slot['13:00']['meeting_title'], 'Reserved', "another employee's meeting details stay private")
        self.assertEqual(slot['14:00']['meeting_title'], 'Right after', 'their own booking shows its title')


if __name__ == '__main__':
    unittest.main()
