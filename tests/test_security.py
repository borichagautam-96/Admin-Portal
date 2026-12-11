"""
Security regression tests.

Each test attacks the running server the way a penetration tester would and
asserts the attack fails: broken access control (vertical and horizontal),
privilege escalation through user management, CSRF, missing security headers,
path traversal, unauthenticated data, input abuse, information leaks, login
throttling and session handling. Output encoding (XSS) is covered by
tests/test_output_encoding.js.
"""

import http.client
import json
import os
import shutil
import socketserver
import sys
import tempfile
import threading
import unittest
import urllib.parse
from datetime import date, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_TMP = tempfile.mkdtemp(prefix='sec_test_')
_DB = os.path.join(_TMP, 'portal.db')
# A freshly seeded database: the tests must not depend on whichever users the live one has right now.
os.environ['ADMIN_PORTAL_DB'] = _DB
os.environ['MODE'] = 'development'          # PS number only; no domain controller needed
sys.path.insert(0, ROOT)

from portal import db        # noqa: E402
from portal import server    # noqa: E402
from portal import passwords  # noqa: E402
from portal import email_service  # noqa: E402

PORT = 5093


class Client:
    """A browser: keeps cookies and the CSRF token, but lets tests break the rules on purpose."""

    def __init__(self):
        self.cookie = None
        self.csrf = None

    def request(self, method, path, body=None, headers=None, raw=None, csrf=True, origin=None):
        conn = http.client.HTTPConnection('127.0.0.1', PORT, timeout=10)
        h = {'Accept': 'application/json'}
        data = None
        if raw is not None:
            data = raw
        elif body is not None:
            data = json.dumps(body).encode()
            h['Content-Type'] = 'application/json'
        if self.cookie:
            h['Cookie'] = self.cookie
        if csrf and self.csrf:
            h['X-CSRF-Token'] = self.csrf
        if origin:
            h['Origin'] = origin
        h.update(headers or {})
        conn.request(method, path, body=data, headers=h)
        resp = conn.getresponse()
        payload = resp.read()
        for k, v in resp.getheaders():
            if k.lower() == 'set-cookie' and v.startswith('portal_session='):
                self.cookie = v.split(';')[0] if v.split(';')[0] != 'portal_session=' else None
        try:
            parsed = json.loads(payload.decode()) if payload else {}
        except ValueError:
            parsed = payload
        if isinstance(parsed, dict) and parsed.get('csrf_token'):
            self.csrf = parsed['csrf_token']
        headers_out = {k.lower(): v for k, v in resp.getheaders()}
        conn.close()
        return resp.status, parsed, headers_out

    def login(self, ps):
        st, d, _ = self.request('POST', '/api/auth/login', {'employee_id': ps, 'password': 'x'})
        assert st == 200, (ps, st, d)
        return d

    def get(self, path, **kw):
        return self.request('GET', path, **kw)

    def post(self, path, body=None, **kw):
        return self.request('POST', path, body if body is not None else {}, **kw)

    def put(self, path, body=None, **kw):
        return self.request('PUT', path, body if body is not None else {}, **kw)

    def delete(self, path, **kw):
        return self.request('DELETE', path, **kw)


def as_user(ps):
    c = Client()
    c.login(ps)
    return c


class SecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init_db()
        server._FAILED_LOGINS.clear()
        socketserver.ThreadingTCPServer.allow_reuse_address = True
        cls.httpd = socketserver.ThreadingTCPServer(('127.0.0.1', PORT), server.AdminPortalHandler)
        cls.httpd.daemon_threads = True
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        shutil.rmtree(_TMP, ignore_errors=True)

    def setUp(self):
        server._FAILED_LOGINS.clear()
        server._RATE.clear()

    # ------------------------------------------------------------------ helpers
    def tomorrow(self, n=1):
        return (date.today() + timedelta(days=n)).isoformat()

    def make_pantry(self, client, title='Sec test pantry'):
        st, d, _ = client.post('/api/requests', {
            'request_type': 'PANTRY', 'meeting_title': title, 'project_code': 'SEC-PRJ',
            'request_date': self.tomorrow(3), 'start_time': '10:00', 'end_time': '11:00',
            'location': 'Boardroom', 'total_attendees': 4, 'internal_attendees': 4,
        })
        self.assertEqual(st, 201, d)
        return d['request_id']

    def role_id(self, name):
        conn = db.get_db()
        rid = conn.execute("SELECT id FROM roles WHERE name = ?", (name,)).fetchone()['id']
        conn.close()
        return rid

    # ------------------------------------------------------------------ transport hardening
    def test_security_headers_on_every_response(self):
        c = Client()
        for path in ('/', '/index.html', '/js/api.js', '/api/auth/config', '/api/auth/current_user'):
            st, _, h = c.get(path)
            self.assertIn(st, (200,), path)
            self.assertEqual(h.get('x-content-type-options'), 'nosniff', path)
            self.assertEqual(h.get('x-frame-options'), 'DENY', path)
            self.assertIn("frame-ancestors 'none'", h.get('content-security-policy', ''), path)
            self.assertIn("default-src 'self'", h.get('content-security-policy', ''), path)
            self.assertEqual(h.get('referrer-policy'), 'no-referrer', path)
            self.assertIn('no-store', h.get('cache-control', ''), path)
            self.assertNotIn('access-control-allow-origin', h, path)
            self.assertNotIn('python', h.get('server', '').lower(), path)

    def test_no_cors_and_unusual_methods_refused(self):
        c = Client()
        st, _, h = c.request('OPTIONS', '/api/requests', origin='http://evil.example')
        self.assertEqual(st, 405)
        self.assertNotIn('access-control-allow-origin', h)
        for method in ('PATCH', 'TRACE'):
            st, _, _ = c.request(method, '/api/requests')
            self.assertEqual(st, 405, method)

    def test_session_cookie_flags_and_logout(self):
        conn = http.client.HTTPConnection('127.0.0.1', PORT)
        conn.request('POST', '/api/auth/login', json.dumps({'employee_id': 'EMP101', 'password': 'x'}),
                     {'Content-Type': 'application/json'})
        resp = conn.getresponse(); resp.read()
        cookie = resp.getheader('Set-Cookie')
        conn.close()
        self.assertIn('HttpOnly', cookie)
        self.assertIn('SameSite=Strict', cookie)

        c = Client(); c.login('EMP101')
        old_cookie, old_csrf = c.cookie, c.csrf
        st, _, _ = c.post('/api/auth/logout')
        self.assertEqual(st, 200)
        replay = Client(); replay.cookie, replay.csrf = old_cookie, old_csrf
        st, _, _ = replay.get('/api/requests')
        self.assertEqual(st, 401, "a logged-out session token must be dead")

    def test_new_session_on_every_login(self):
        a = Client(); a.login('EMP101')
        b = Client(); b.cookie = a.cookie            # attacker plants a known cookie value
        b.login('EMP101')
        self.assertNotEqual(a.cookie, b.cookie, "login must issue a fresh session (no fixation)")

    # ------------------------------------------------------------------ static files
    def test_static_directory_listing_and_traversal_blocked(self):
        c = Client()
        for path in ('/assets/', '/js/', '/css/', '/js/components/', '/assets', '/js'):
            st, body, _ = c.get(path)
            self.assertNotEqual(st, 200, path)
        for path in ('/../server.py', '/..%2fserver.py', '/%2e%2e/server.py', '/%2e%2e%2fadmin_portal.db',
                     '/static/../server.py', '/..\\server.py', '/.env', '/js/../../server.py', '/%00', '/js/%2e%2e/%2e%2e/db.py'):
            st, body, _ = c.get(path)
            self.assertNotEqual(st, 200, path)
            if isinstance(body, bytes):
                self.assertNotIn(b'import sqlite3', body, path)
                self.assertNotIn(b'SQLite format', body, path)

    # ------------------------------------------------------------------ nothing public except login
    def test_anonymous_cannot_read_anything(self):
        c = Client()
        for path in ('/api/users', '/api/departments', '/api/conference-rooms', '/api/locations',
                     '/api/master/odc_packages', '/api/master-data', '/api/roles', '/api/sites', '/api/requests',
                     '/api/calendar', '/api/notifications', '/api/audit-logs', '/api/reports', '/api/email-logs',
                     '/api/settings/it-notification', '/api/stationery/items', '/api/stationery/requirements',
                     '/api/requests/export-all-tallies', '/api/conference-rooms/availability'):
            st, d, _ = c.get(path)
            self.assertEqual(st, 401, path)
        self.assertEqual(c.get('/api/auth/config')[0], 200)
        st, d, _ = c.get('/api/auth/current_user')
        self.assertEqual(st, 200)
        self.assertIsNone(d['user'])

    # ------------------------------------------------------------------ CSRF
    def test_csrf_token_and_origin_are_enforced(self):
        c = as_user('EMP101')
        body = {'request_type': 'PANTRY', 'meeting_title': 'csrf', 'project_code': 'SEC-PRJ',
                'request_date': self.tomorrow(4), 'start_time': '10:00', 'end_time': '11:00'}
        st, d, _ = c.post('/api/requests', body, csrf=False)
        self.assertEqual(st, 403, "missing CSRF token")
        st, d, _ = c.post('/api/requests', body, headers={'X-CSRF-Token': 'wrong'})
        self.assertEqual(st, 403, "wrong CSRF token")
        st, d, _ = c.post('/api/requests', body, origin='http://evil.example')
        self.assertEqual(st, 403, "cross-site Origin")
        st, d, _ = c.post('/api/requests', body, headers={'Referer': 'http://evil.example/x'})
        self.assertEqual(st, 403, "cross-site Referer")
        st, d, _ = c.put('/api/requests/1', {'meeting_title': 'x'}, csrf=False)
        self.assertEqual(st, 403)
        st, d, _ = c.delete('/api/users/1', csrf=False)
        self.assertEqual(st, 403)
        st, d, _ = c.post('/api/auth/logout', csrf=False)
        self.assertEqual(st, 403)
        st, d, _ = c.post('/api/requests', body)
        self.assertEqual(st, 201, "the real page still works")

    def test_login_refuses_cross_site_and_form_posts(self):
        c = Client()
        st, d, _ = c.request('POST', '/api/auth/login', {'employee_id': 'EMP101', 'password': 'x'}, origin='http://evil.example')
        self.assertEqual(st, 403)
        st, d, _ = c.request('POST', '/api/auth/login', raw=b'employee_id=EMP101&password=x',
                             headers={'Content-Type': 'application/x-www-form-urlencoded'})
        self.assertIn(st, (403, 415))

    # ------------------------------------------------------------------ horizontal access control
    def test_employee_cannot_touch_another_employees_request(self):
        owner = as_user('EMP101'); other = as_user('EMP102')
        rid = self.make_pantry(owner)
        for st_expected, resp in (
            (404, other.get(f'/api/requests/{rid}')),
            (404, other.put(f'/api/requests/{rid}', {'meeting_title': 'hijacked'})),
            (404, other.post(f'/api/requests/{rid}/action', {'action': 'CANCEL'})),
            (404, other.post(f'/api/requests/{rid}/comments', {'message': 'hi'})),
            (404, other.post(f'/api/requests/{rid}/attachments', {'file_name': 'a.pdf'})),
            (404, other.get(f'/api/requests/{rid}/export-tallies')),
        ):
            self.assertEqual(resp[0], st_expected, resp[1])
        st, d, _ = other.get('/api/requests')
        self.assertNotIn(rid, [r['id'] for r in d['requests']], "the list only shows my own requests")
        st, d, _ = owner.get(f'/api/requests/{rid}')
        self.assertEqual(st, 200)
        self.assertEqual(d['request']['meeting_title'], 'Sec test pantry', "request was not modified")

    def test_owner_can_cancel_own_request_but_not_approve_it(self):
        owner = as_user('EMP101')
        rid = self.make_pantry(owner)
        for action in ('APPROVE', 'REJECT', 'COMPLETE', 'IN_PROGRESS', 'RETURN_FOR_CORRECTION', 'ASSIGN', 'SET_PRIORITY'):
            st, d, _ = owner.post(f'/api/requests/{rid}/action', {'action': action, 'reason': 'x', 'assigned_to_id': 4})
            self.assertEqual(st, 403, action)
        st, d, _ = owner.post(f'/api/requests/{rid}/action', {'action': 'NUKE'})
        self.assertEqual(st, 400)
        st, d, _ = owner.post(f'/api/requests/{rid}/action', {'action': 'CANCEL'})
        self.assertEqual(st, 200, d)
        st, d, _ = owner.put(f'/api/requests/{rid}', {'meeting_title': 'late edit'})
        self.assertEqual(st, 403, "a cancelled request cannot be edited by its owner")

    def test_calendar_hides_other_peoples_meeting_details(self):
        owner = as_user('EMP101'); other = as_user('EMP102')
        rid = self.make_pantry(owner, title='Secret merger discussion')
        day = self.tomorrow(3)
        st, d, _ = other.get(f'/api/calendar?start={day}&end={day}')
        self.assertEqual(st, 200)
        self.assertNotIn('Secret merger', json.dumps(d))
        mine = as_user('EMP101').get(f'/api/calendar?start={day}&end={day}')[1]
        self.assertIn('Secret merger', json.dumps(mine))

    def test_room_timetable_masks_other_peoples_bookings_for_employees(self):
        owner = as_user('EMP101'); other = as_user('EMP102'); staff = as_user('ADM201')
        day = self.tomorrow(11)
        conn = db.get_db()
        room = conn.execute("SELECT id, room_name FROM conference_rooms WHERE is_active = 1 LIMIT 1").fetchone()
        conn.close()
        st, d, _ = owner.post('/api/requests', {
            'request_type': 'CONFERENCE_ROOM', 'meeting_title': 'Board secrets', 'project_code': 'SEC-PRJ', 'request_date': day,
            'start_time': '09:00', 'end_time': '10:00', 'location': room['room_name'], 'conference_room_id': room['id'],
            'internal_attendees': 2, 'total_attendees': 2})
        self.assertEqual(st, 201, d)
        seen_by_other = json.dumps(other.get(f'/api/conference-rooms/availability?date={day}')[1])
        self.assertNotIn('Board secrets', seen_by_other)
        self.assertNotIn('Rahul Sharma', seen_by_other)
        self.assertNotIn('EMP101', seen_by_other)
        self.assertIn('"is_available": false', seen_by_other, "the slot still shows as taken")
        seen_by_owner = json.dumps(owner.get(f'/api/conference-rooms/availability?date={day}')[1])
        self.assertIn('Board secrets', seen_by_owner)
        self.assertIn('Board secrets', json.dumps(staff.get(f'/api/conference-rooms/availability?date={day}')[1]))

    def test_notifications_can_only_be_marked_by_their_owner(self):
        conn = db.get_db()
        conn.execute("INSERT INTO notifications (user_id, notification_type, title, message, is_read) VALUES (2, 'T', 't', 'm', 0)")
        conn.commit()
        nid = conn.execute("SELECT MAX(id) FROM notifications").fetchone()[0]
        conn.close()
        as_user('EMP101').post(f'/api/notifications/{nid}/read')      # not theirs
        conn = db.get_db()
        self.assertEqual(conn.execute("SELECT is_read FROM notifications WHERE id = ?", (nid,)).fetchone()[0], 0)
        conn.close()
        as_user('EMP102').post(f'/api/notifications/{nid}/read')
        conn = db.get_db()
        self.assertEqual(conn.execute("SELECT is_read FROM notifications WHERE id = ?", (nid,)).fetchone()[0], 1)
        conn.close()

    # ------------------------------------------------------------------ vertical access control
    def test_staff_only_endpoints_refuse_employees(self):
        emp = as_user('EMP101')
        for method, path, body in (
            ('GET', '/api/audit-logs', None), ('GET', '/api/reports', None), ('GET', '/api/email-logs', None),
            ('GET', '/api/settings/it-notification', None), ('PUT', '/api/settings/it-notification', {'smtp_host': 'evil'}),
            ('POST', '/api/settings/it-notification/test', {'emails': 'x@y.com'}),
            ('GET', '/api/requests/export-all-tallies', None),
            ('POST', '/api/users', {'employee_id': 'ZZ1', 'name': 'x y', 'email': 'zz1@x.com', 'role_id': 1}),
            ('PUT', '/api/users/2/role', {'role_id': 1}), ('PUT', '/api/users/2/toggle-active', {'is_active': False}),
            ('PUT', '/api/users/2', {'name': 'x'}), ('DELETE', '/api/users/2', None),
            ('POST', '/api/master-data/rooms', {'room_name': 'x', 'capacity': 4}),
            ('POST', '/api/master-data/pantry-items', {'display_name': 'x'}),
            ('POST', '/api/master-data/locations', {'name': 'x'}),
            ('POST', '/api/master-data/items', {'item_name': 'x'}),
            ('POST', '/api/stationery/items', {'item_name': 'x', 'rate_per_uom': 1}),
            ('PUT', '/api/tasks/1', {'status': 'COMPLETED'}),
            ('POST', '/api/requests/1/tasks', {'task_name': 'x'}),
        ):
            st, d, _ = emp.request(method, path, body)
            self.assertIn(st, (403, 404), f'{method} {path} -> {st}')
        self.assertNotEqual(emp.request('GET', '/api/requests/export-all-tallies')[0], 200)

    def test_employee_user_directory_is_minimal(self):
        st, d, _ = as_user('EMP101').get('/api/users')
        self.assertEqual(st, 200)
        self.assertTrue(d['users'])
        for u in d['users']:
            self.assertEqual(set(u), {'id', 'employee_id', 'name'}, "no emails, roles or hashes for employees")
        self.assertNotIn('password', json.dumps(d).lower())

    def test_persona_switching_is_gone(self):
        for ps in ('SADM001', 'MGR301', 'ADM201'):
            c = as_user(ps)
            st, d, _ = c.post('/api/auth/switch_user', {'user_id': 7, 'employee_id': 'SADM001'})
            self.assertEqual(st, 404, ps)
            st, d, _ = c.get('/api/auth/current_user')
            self.assertEqual(d['user']['employee_id'], ps, "identity unchanged")

    def test_stationery_workflow_rights(self):
        owner = as_user('EMP101'); other = as_user('EMP102'); staff = as_user('ADM201')
        st, items, _ = owner.get('/api/stationery/items')
        item = items['items'][0]
        st, d, _ = owner.post('/api/stationery/requirements', {
            'project_debit_code': 'SEC-STN', 'delivery_location': 'Powai',
            'items': [{'stationery_item_id': item['id'], 'requested_qty': 2}]})
        self.assertEqual(st, 201, d)
        rid = d['requirement_id']
        self.assertEqual(other.get(f'/api/stationery/requirements/{rid}')[0], 404, "someone else's requirement")
        for action in ('APPROVE', 'ISSUE', 'COMPLETE', 'REJECT'):
            st, d, _ = owner.post(f'/api/stationery/requirements/{rid}/action', {'action': action, 'reason': 'x', 'items': []})
            self.assertEqual(st, 403, f"owner must not {action} their own requirement")
        self.assertEqual(other.post(f'/api/stationery/requirements/{rid}/action', {'action': 'CANCEL'})[0], 404)
        # staff cannot approve more than was asked for
        st, d, _ = staff.get(f'/api/stationery/requirements/{rid}')
        line = d['requirement']['items'][0]
        st, d, _ = staff.post(f'/api/stationery/requirements/{rid}/action',
                              {'action': 'APPROVE', 'items': [{'id': line['id'], 'approved_qty': 999}]})
        self.assertEqual(st, 400)
        st, d, _ = staff.post(f'/api/stationery/requirements/{rid}/action',
                              {'action': 'APPROVE', 'items': [{'id': line['id'], 'approved_qty': 2}]})
        self.assertEqual(st, 200, d)

    def test_stationery_steps_only_go_forward(self):
        """A requirement is approved once, then issued, then closed; a step that is behind it (or not yet reached) is refused."""
        owner = as_user('EMP101'); staff = as_user('ADM201')
        st, items, _ = owner.get('/api/stationery/items')
        st, d, _ = owner.post('/api/stationery/requirements', {
            'project_debit_code': 'SEC-STN', 'delivery_location': 'Powai',
            'items': [{'stationery_item_id': items['items'][0]['id'], 'requested_qty': 4}]})
        rid = d['requirement_id']
        url = f'/api/stationery/requirements/{rid}/action'
        line = staff.get(f'/api/stationery/requirements/{rid}')[1]['requirement']['items'][0]
        approve = {'action': 'APPROVE', 'items': [{'id': line['id'], 'approved_qty': 3}]}
        issue = {'action': 'ISSUE', 'items': [{'id': line['id'], 'issued_qty': 3}]}

        self.assertEqual(staff.post(url, issue)[0], 409, "nothing to issue before it is approved")
        self.assertEqual(staff.post(url, {'action': 'COMPLETE'})[0], 409, "cannot close what was never issued")
        self.assertEqual(staff.post(url, approve)[0], 200)
        st, d, _ = staff.post(url, approve)
        self.assertEqual(st, 409, "an approved requirement cannot be approved again")
        self.assertIn('already partially approved', d['error'])
        self.assertEqual(staff.post(url, issue)[0], 200)
        for again in (approve, {'action': 'REJECT', 'reason': 'x'}):
            self.assertEqual(staff.post(url, again)[0], 409, f"{again['action']} after issuing")
        self.assertEqual(staff.post(url, {'action': 'COMPLETE'})[0], 200)
        for late in (approve, issue, {'action': 'REJECT', 'reason': 'x'}, {'action': 'COMPLETE'}):
            self.assertEqual(staff.post(url, late)[0], 409, f"{late['action']} on a closed requirement")
        st, d, _ = staff.get(f'/api/stationery/requirements/{rid}')
        self.assertEqual(d['requirement']['status'], 'COMPLETED', "the status never moves backwards")

    def test_double_booking_override_is_staff_only(self):
        owner = as_user('EMP101'); other = as_user('EMP102')
        day = self.tomorrow(9)
        conn = db.get_db()
        room = conn.execute("SELECT id, room_name FROM conference_rooms WHERE is_active = 1 LIMIT 1").fetchone()
        conn.close()
        body = {'request_type': 'CONFERENCE_ROOM', 'meeting_title': 'room', 'project_code': 'SEC-PRJ', 'request_date': day,
                'start_time': '15:00', 'end_time': '16:00', 'location': room['room_name'], 'conference_room_id': room['id'],
                'internal_attendees': 2, 'total_attendees': 2}
        self.assertEqual(owner.post('/api/requests', body)[0], 201)
        st, d, _ = other.post('/api/requests', dict(body, admin_override=True))
        self.assertEqual(st, 409, "an employee cannot force a double booking")

    def test_invalid_values_are_rejected(self):
        c = as_user('EMP101')
        base = {'request_type': 'PANTRY', 'meeting_title': 't', 'project_code': 'SEC-PRJ', 'request_date': self.tomorrow(5),
                'start_time': '10:00', 'end_time': '11:00', 'total_attendees': 2}
        self.assertEqual(c.post('/api/requests', dict(base, priority='GOD_MODE'))[0], 400)
        self.assertEqual(c.post('/api/requests', dict(base, department_id=99999))[0], 400)
        self.assertEqual(c.post('/api/requests', dict(base, total_attendees=-5))[0], 400)
        self.assertEqual(c.post('/api/requests', dict(base, services=[{'service_type': 'TEA_COFFEE', 'quantity': -3}]))[0], 400)
        self.assertEqual(c.post('/api/requests', dict(base, services=[{'service_type': 'TEA_COFFEE', 'quantity': 10 ** 12}]))[0], 400)

    def test_beverage_quota_and_limits_are_enforced_by_the_server(self):
        """The screens cap beverages at the attendee count; a tampered request must hit the same wall."""
        c = as_user('EMP101')
        base = {'request_type': 'CONFERENCE_ROOM', 'meeting_title': 'Quota', 'project_code': 'SEC-PRJ', 'department_id': 1,
                'request_date': self.tomorrow(30), 'start_time': '12:30', 'end_time': '13:30', 'conference_room_id': 2,
                'internal_attendees': 20, 'customer_attendees': 0, 'visitor_attendees': 0, 'total_attendees': 20}

        def tea(qty, extra=None):
            return dict(base, services=[{'service_type': 'TEA_COFFEE', 'quantity': qty}] + (extra or []))

        st, d, _ = c.post('/api/requests', tea(9999))                      # the Burp Suite tampering
        self.assertEqual(st, 400, d)
        self.assertIn('beverages', d['error'])
        self.assertEqual(c.post('/api/requests', tea(21))[0], 400)         # one over the quota
        self.assertEqual(c.post('/api/requests', tea(10, [{'service_type': 'WATER', 'quantity': 11}]))[0], 400)   # combined
        self.assertEqual(c.post('/api/requests', tea(-1))[0], 400)
        self.assertEqual(c.post('/api/requests', tea(10 ** 6))[0], 400)    # above the per-item cap
        st, d, _ = c.post('/api/requests', tea(20, [{'service_type': 'BISCUITS', 'quantity': 500}]))
        self.assertEqual(st, 201, d)                                       # exactly the quota; snacks are not limited
        rid = d['request_id']

        # editing cannot raise it either, even by sending a bigger "total"
        st, d, _ = c.put(f'/api/requests/{rid}', dict(tea(9999), total_attendees=50000))
        self.assertEqual(st, 400, d)
        st, d, _ = c.put(f'/api/requests/{rid}', tea(9999))
        self.assertEqual(st, 400, d)
        st, d, _ = c.put(f'/api/requests/{rid}', tea(15))
        self.assertEqual(st, 200, d)

        # pantry requests: create and edit
        pbase = {'request_type': 'PANTRY', 'meeting_title': 'Quota pantry', 'project_code': 'SEC-PRJ', 'department_id': 1,
                 'request_date': self.tomorrow(31), 'start_time': '10:00', 'end_time': '11:00', 'location': 'Boardroom',
                 'internal_attendees': 4, 'total_attendees': 4}
        self.assertEqual(c.post('/api/requests', dict(pbase, pantry_services=[{'service_type': 'TEA_COFFEE', 'quantity': 9999}]))[0], 400)
        st, d, _ = c.post('/api/requests', dict(pbase, pantry_services=[{'service_type': 'TEA_COFFEE', 'quantity': 4}]))
        self.assertEqual(st, 201, d)
        pid = d['request_id']
        self.assertEqual(c.put(f'/api/requests/{pid}', dict(pbase, pantry_services=[{'service_type': 'TEA_COFFEE', 'quantity': 5}]))[0], 400)
        self.assertEqual(c.put(f'/api/requests/{pid}', dict(pbase, pantry_services=[{'service_type': 'TEA_COFFEE', 'quantity': 3}]))[0], 200)

        # other counts keep the limits their screens show
        self.assertEqual(c.post('/api/requests', dict(pbase, internal_attendees=10 ** 5, total_attendees=10 ** 5))[0], 400)

    # ------------------------------------------------------------------ HTTPS: Secure cookie and HSTS
    def _login_headers(self, conn_cls, port, extra=None, **kw):
        conn = conn_cls('127.0.0.1', port, timeout=10, **kw)
        h = {'Content-Type': 'application/json'}
        h.update(extra or {})
        conn.request('POST', '/api/auth/login', body=json.dumps({'employee_id': 'EMP101', 'password': 'x'}), headers=h)
        resp = conn.getresponse()
        resp.read()
        out = [(k.lower(), v) for k, v in resp.getheaders()]
        conn.close()
        return resp.status, out

    def test_https_behind_a_proxy_marks_the_cookie_secure_and_sends_hsts(self):
        st, hdrs = self._login_headers(http.client.HTTPConnection, PORT, {'X-Forwarded-Proto': 'https'})
        self.assertEqual(st, 200)
        cookie = [v for k, v in hdrs if k == 'set-cookie' and v.startswith('portal_session=')][0]
        self.assertIn('Secure', cookie)
        self.assertIn('HttpOnly', cookie)
        self.assertIn('SameSite=Strict', cookie)
        hsts = dict(hdrs).get('strict-transport-security', '')
        self.assertIn('max-age=31536000', hsts)
        self.assertIn('includeSubDomains', hsts)

    def test_direct_tls_serves_secure_cookie_hsts_and_redirects_plain_http(self):
        import ssl
        sys.path.insert(0, os.path.join(ROOT, 'scripts'))
        import make_cert
        cert, key = os.path.join(_TMP, 'tls.crt'), os.path.join(_TMP, 'tls.key')
        make_cert.generate(cert, key)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(cert, key)
        tls_port = 5094
        httpd = server.PortalServer(('127.0.0.1', tls_port), server.AdminPortalHandler)
        httpd.tls_context = ctx
        was = server.TLS_ENABLED
        server.TLS_ENABLED = True
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            client_ctx = ssl.create_default_context(cafile=cert)
            st, hdrs = self._login_headers(http.client.HTTPSConnection, tls_port, context=client_ctx)
            self.assertEqual(st, 200)
            cookie = [v for k, v in hdrs if k == 'set-cookie' and v.startswith('portal_session=')][0]
            self.assertIn('Secure', cookie)
            self.assertIn('max-age=31536000', dict(hdrs).get('strict-transport-security', ''))

            # http:// on the same port is sent to https://
            conn = http.client.HTTPConnection('127.0.0.1', tls_port, timeout=5)
            conn.request('GET', '/index.html?x=1', headers={'Host': 'portal.example:%d' % tls_port})
            resp = conn.getresponse()
            resp.read()
            self.assertEqual(resp.status, 301)
            self.assertEqual(resp.getheader('Location'), 'https://portal.example:%d/index.html?x=1' % tls_port)
            conn.close()
            # a forged Host header cannot make it redirect somewhere odd
            conn = http.client.HTTPConnection('127.0.0.1', tls_port, timeout=5)
            conn.request('GET', '/', headers={'Host': 'evil.example/path'})
            resp = conn.getresponse()
            self.assertEqual(resp.status, 400)
            conn.close()
        finally:
            server.TLS_ENABLED = was
            httpd.shutdown()
            httpd.server_close()

    def test_a_flood_from_one_address_does_not_lock_out_signed_in_users(self):
        """Counting per session (not only per address) keeps a scanner or a noisy neighbour from blocking real users."""
        user = as_user('EMP101')
        was = (server.RATE_LIMIT, server.RATE_LIMIT_ANON)
        server.RATE_LIMIT, server.RATE_LIMIT_ANON = 50, 20
        try:
            server._RATE.clear()
            anon = Client()
            codes = [anon.get('/api/auth/config')[0] for _ in range(30)]
            self.assertIn(429, codes, "anonymous flooding is still cut off")
            st, d, h = anon.get('/api/auth/config')
            self.assertEqual(st, 429)
            self.assertTrue(h.get('retry-after', '').isdigit() and int(h['retry-after']) >= 1)
            self.assertEqual(d.get('retry_after'), int(h['retry-after']))
            # the same address, signed in, is a different bucket and keeps working
            self.assertEqual(user.get('/api/auth/current_user')[0], 200)
            # and one session cannot exceed its own limit
            codes = [user.get('/api/device-forms/meta')[0] for _ in range(60)]
            self.assertIn(429, codes)
        finally:
            server.RATE_LIMIT, server.RATE_LIMIT_ANON = was
            server._RATE.clear()

    # ------------------------------------------------------------------ privilege escalation via user management
    def test_user_management_respects_the_role_hierarchy(self):
        sup = as_user('SADM001')
        # a throw-away Admin Manager, Admin Supervisor and Employee
        def mk(ps, role):
            st, d, _ = sup.post('/api/users', {'employee_id': ps, 'name': f'Person {ps}', 'email': f'{ps.lower()}@example.com',
                                               'role_id': self.role_id(role)})
            self.assertEqual(st, 200, d)
            return d['user']['id']
        mgr_id = mk('SECMGR1', 'ADMIN_MANAGER'); mk('SECSUP1', 'ADMIN_SUPERVISOR'); emp_id = mk('SECEMP1', 'EMPLOYEE')
        super_id = 7

        mgr = as_user('SECMGR1')
        st, d, _ = mgr.post('/api/users', {'employee_id': 'EVIL1', 'name': 'Evil One', 'email': 'evil1@example.com',
                                           'role_id': self.role_id('SUPER_ADMIN')})
        self.assertEqual(st, 403, "a manager cannot mint a Super Admin")
        st, d, _ = mgr.put(f'/api/users/{mgr_id}/role', {'role_id': self.role_id('SUPER_ADMIN')})
        self.assertEqual(st, 403, "a manager cannot promote themself")
        st, d, _ = mgr.put(f'/api/users/{emp_id}/role', {'role_id': self.role_id('SUPER_ADMIN')})
        self.assertEqual(st, 403, "a manager cannot grant a role above their own")
        st, d, _ = mgr.put(f'/api/users/{emp_id}/role', {'role_id': self.role_id('ADMIN_EXECUTIVE')})
        self.assertEqual(st, 403, "a manager cannot grant a role above their own (executive)")
        for method, path, body in (
            ('PUT', f'/api/users/{super_id}/role', {'role_id': 1}),
            ('PUT', f'/api/users/{super_id}/toggle-active', {'is_active': False}),
            ('PUT', f'/api/users/{super_id}', {'name': 'Pwned', 'local_password': 'Hacked#123'}),
            ('DELETE', f'/api/users/{super_id}', None),
            ('DELETE', '/api/users/4', None),                           # an Admin Executive outranks a Manager
            ('PUT', '/api/users/4/toggle-active', {'is_active': False}),
        ):
            st, d, _ = mgr.request(method, path, body)
            self.assertEqual(st, 403, f'{method} {path}')
        st, d, _ = mgr.put(f'/api/users/{mgr_id}', {'name': 'Renamed Mgr', 'role_id': self.role_id('SUPER_ADMIN')})
        self.assertEqual(st, 403, "no self-promotion through the profile form either")
        st, d, _ = mgr.put(f'/api/users/{mgr_id}', {'name': 'Renamed Mgr'})
        self.assertEqual(st, 200, d)
        # what they ARE allowed to do still works
        st, d, _ = mgr.put(f'/api/users/{emp_id}/role', {'role_id': self.role_id('ADMIN_SUPERVISOR')})
        self.assertEqual(st, 200, d)
        st, d, _ = mgr.delete(f'/api/users/{emp_id}')
        self.assertEqual(st, 200, d)

        conn = db.get_db()
        self.assertEqual(conn.execute("SELECT r.name FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = ?", (super_id,)).fetchone()[0], 'SUPER_ADMIN')
        self.assertIsNone(conn.execute("SELECT 1 FROM users WHERE employee_id = 'EVIL1'").fetchone())
        conn.close()

        # supervisors / executives do not manage users at all
        for ps in ('SECSUP1', 'ADM201'):
            c = as_user(ps)
            st, d, _ = c.post('/api/users', {'employee_id': 'EVIL2', 'name': 'Evil Two', 'email': 'evil2@example.com', 'role_id': 1})
            self.assertEqual(st, 403, ps)

    def test_super_admin_can_still_manage_everyone(self):
        sup = as_user('SADM001')
        st, d, _ = sup.post('/api/users', {'employee_id': 'SECSA2', 'name': 'Second Super', 'email': 'secsa2@example.com',
                                           'role_id': self.role_id('SUPER_ADMIN')})
        self.assertEqual(st, 200, d)
        st, d, _ = sup.delete(f"/api/users/{d['user']['id']}")
        self.assertEqual(st, 200, d)
        st, d, _ = sup.put(f"/api/users/{7}/role", {'role_id': 1})
        self.assertEqual(st, 403, "nobody changes their own role")

    def test_user_input_validation(self):
        sup = as_user('SADM001')
        for body in ({'employee_id': 'a b', 'name': 'Ok Name', 'email': 'a@b.com'},
                     {'employee_id': 'OK1', 'name': 'Ok Name', 'email': 'not-an-email'},
                     {'employee_id': 'OK1', 'name': 'x' * 500, 'email': 'a@b.com'},
                     {'employee_id': 'OK1', 'name': 'Ok Name', 'email': 'a@b.com', 'role_id': 9999},
                     {'employee_id': 'OK1', 'name': 'Ok Name', 'email': 'a@b.com', 'role_id': 'abc'},
                     {'employee_id': 'OK1', 'name': 'Ok Name', 'email': 'a@b.com', 'local_password': 'short'},
                     {'employee_id': 'OK1', 'name': 'Ok Name', 'email': 'a@b.com', 'local_password': 'alllowercase'}):
            st, d, _ = sup.post('/api/users', body)
            self.assertEqual(st, 400, body)

    # ------------------------------------------------------------------ request parsing and error handling
    def test_malformed_and_oversized_bodies(self):
        c = as_user('EMP101')
        self.assertEqual(c.request('POST', '/api/requests', raw=b'{not json', headers={'Content-Type': 'application/json'})[0], 400)
        self.assertEqual(c.request('POST', '/api/requests', raw=b'[1,2,3]', headers={'Content-Type': 'application/json'})[0], 400)
        self.assertEqual(c.request('POST', '/api/requests', raw=b'"str"', headers={'Content-Type': 'application/json'})[0], 400)
        self.assertEqual(c.request('POST', '/api/requests', raw=b'{}', headers={'Content-Type': 'text/plain'})[0], 415)
        big = json.dumps({'meeting_title': 'x' * (server.MAX_BODY_BYTES + 10)}).encode()
        try:
            status = c.request('POST', '/api/requests', raw=big, headers={'Content-Type': 'application/json'})[0]
            self.assertEqual(status, 413)
        except (ConnectionError, http.client.HTTPException):
            pass   # the server hung up on the oversized upload before it finished sending: also a refusal
        deep = '{"a":' * 30 + '1' + '}' * 30
        self.assertEqual(c.request('POST', '/api/requests', raw=deep.encode(), headers={'Content-Type': 'application/json'})[0], 400)
        self.assertEqual(c.request('POST', '/api/requests', raw=b'{}', headers={'Content-Type': 'application/json', 'Content-Length': '-5'})[0], 400)

    def test_errors_never_leak_internals(self):
        c = as_user('EMP101'); sup = as_user('SADM001')
        probes = [
            c.post('/api/requests', {'request_type': 'PANTRY', 'meeting_title': {'a': 1}, 'project_code': ['x']}),
            c.post('/api/requests', {'request_type': 'CONFERENCE_ROOM', 'project_code': 'P', 'internal_attendees': 'many',
                                     'conference_room_id': "1' OR '1'='1"}),
            sup.get("/api/audit-logs?limit=abc"),
            sup.get("/api/requests?" + urllib.parse.urlencode({'status': "' OR 1=1 --", 'type': '1;DROP TABLE users'})),
            c.get("/api/requests/" + urllib.parse.quote("1' OR '1'='1")),
            c.put('/api/requests/abc', {'meeting_title': 'x'}),
            sup.put('/api/users/abc/role', {'role_id': 1}),
            c.get('/api/nope/at/all'),
        ]
        for st, d, _ in probes:
            text = json.dumps(d) if not isinstance(d, bytes) else d.decode(errors='replace')
            self.assertLess(st, 500, (st, text[:200]))
            for needle in ('Traceback', 'sqlite', 'OperationalError', '.py', 'line ', 'No such table', 'File "'):
                self.assertNotIn(needle, text, (needle, text[:200]))
        conn = db.get_db()
        self.assertTrue(conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] > 0, "injection attempts changed nothing")
        conn.close()

    def test_sql_injection_in_filters_returns_no_extra_data(self):
        a = as_user('EMP101'); b = as_user('EMP102')
        rid = self.make_pantry(a, title='Private injection target')
        for q in ("' OR '1'='1", "%' OR 1=1 --", "x' UNION SELECT * FROM users --"):
            st, d, _ = b.get('/api/requests?search=' + urllib.parse.quote(q))
            self.assertEqual(st, 200)
            self.assertNotIn(rid, [r['id'] for r in d['requests']], q)

    # ------------------------------------------------------------------ login
    def test_login_throttling(self):
        c = Client()
        codes = []
        for _ in range(7):
            st, d, _ = c.request('POST', '/api/auth/login', {'employee_id': 'NOSUCH99', 'password': 'x'})
            codes.append(st)
        self.assertEqual(codes[:5], [401] * 5)
        self.assertEqual(codes[5:], [429, 429], "blocked after repeated failures")
        # another account from the same address is still reachable until the per-address ceiling
        st, d, _ = Client().request('POST', '/api/auth/login', {'employee_id': 'EMP101', 'password': 'x'})
        self.assertEqual(st, 200)

    def test_password_spraying_across_accounts_is_throttled(self):
        for i in range(server._FAIL_LIMIT_CLIENT):
            Client().request('POST', '/api/auth/login', {'employee_id': f'SPRAY{i}', 'password': 'x'})
        st, d, _ = Client().request('POST', '/api/auth/login', {'employee_id': 'SPRAY_NEW', 'password': 'x'})
        self.assertEqual(st, 429)

    def test_failed_logins_are_audited(self):
        Client().request('POST', '/api/auth/login', {'employee_id': 'AUDITME', 'password': 'x'})
        conn = db.get_db()
        row = conn.execute("SELECT * FROM audit_logs WHERE action = 'LOGIN_FAILED' AND new_value = 'AUDITME'").fetchone()
        conn.close()
        self.assertIsNotNone(row)
        self.assertEqual(row['ip_address'], '127.0.0.1')

    def test_login_type_confusion(self):
        for body in ({'employee_id': ['EMP101'], 'password': 'x'}, {'employee_id': {'$ne': 1}, 'password': 'x'},
                     {'employee_id': 'EMP101', 'password': {'a': 1}}, {'employee_id': 12345, 'password': 'x'}, {}):
            st, d, _ = Client().request('POST', '/api/auth/login', body)
            self.assertLess(st, 500, body)

    # ------------------------------------------------------------------ passwords
    def test_password_policy_and_hashing(self):
        self.assertIsNotNone(passwords.validate('short1A'))
        self.assertIsNotNone(passwords.validate('alllowercase1'))
        self.assertIsNotNone(passwords.validate('ALLUPPER123'))
        self.assertIsNotNone(passwords.validate('NoDigitsHere'))
        self.assertIsNotNone(passwords.validate('Password1'))
        self.assertIsNone(passwords.validate('Tr1cky-Passphrase'))
        h = passwords.hash_password('Tr1cky-Passphrase')
        self.assertTrue(h.startswith('pbkdf2_sha256$600000$'))
        self.assertTrue(passwords.verify_password('Tr1cky-Passphrase', h))
        self.assertFalse(passwords.verify_password('tr1cky-passphrase', h))

    def test_ldap_refuses_to_send_the_password_unencrypted(self):
        from portal import ad_auth
        from ldap3.core.exceptions import LDAPStartTLSError
        saved = (ad_auth.LDAP_START_TLS, ad_auth.LDAP_ALLOW_INSECURE)
        try:
            ad_auth.LDAP_START_TLS, ad_auth.LDAP_ALLOW_INSECURE = False, False
            with self.assertRaises(LDAPStartTLSError):
                ad_auth._open_connection('ldap://127.0.0.1:1', 'u@ltdic.com', 'secret')
        finally:
            ad_auth.LDAP_START_TLS, ad_auth.LDAP_ALLOW_INSECURE = saved
        self.assertTrue(ad_auth.LDAP_START_TLS, "StartTLS is on by default")
        self.assertTrue(ad_auth.LDAP_VALIDATE_CERT, "the server certificate is validated by default")
        self.assertFalse(ad_auth.CACHE_DOMAIN_PASSWORD, "domain passwords are not cached by default")

    def test_local_fallback_costs_the_same_for_unknown_and_known_users(self):
        import time as _time
        from portal import ad_auth
        conn = db.get_db()
        ad_auth._local_fallback('EMP101', 'WrongPass1', conn)      # warm-up: the dummy hash is created on first use
        t0 = _time.perf_counter(); ad_auth._local_fallback('EMP101', 'WrongPass1', conn); known = _time.perf_counter() - t0
        t0 = _time.perf_counter(); ad_auth._local_fallback('NOSUCHUSER', 'WrongPass1', conn); unknown = _time.perf_counter() - t0
        conn.close()
        self.assertGreater(unknown, known * 0.5, "an unknown PS number must not answer noticeably faster")

    # ------------------------------------------------------------------ e-mail
    def test_email_recipients_cannot_inject_headers(self):
        for bad in ('a@b.com\r\nBcc: evil@x.com', 'x@y.com\nBcc: evil@x.com', 'no-at-sign', '<script>@x.com', 'a@b.com;' + ';'.join(['c%d@d.com' % i for i in range(20)])):
            with self.assertRaises(email_service.EmailConfigError):
                email_service.clean_recipients(bad)

    def test_email_body_escapes_user_text_and_subject_is_one_line(self):
        subject, text, html_body = email_service.build_it_sound_email_content(
            {'request_number': 'CR-1', 'meeting_title': '<img src=x onerror=alert(1)>\r\nBcc: evil@x.com', 'request_date': '2026-01-01',
             'start_time': '10:00', 'end_time': '11:00', 'project_code': '<b>x</b>', 'priority': 'NORMAL', 'total_attendees': 3},
            {'room_name': '<script>alert(1)</script>', 'room_location': 'L', 'room_capacity': 10},
            {'name': '"><svg onload=alert(1)>', 'employee_id': 'E', 'department_name': 'D', 'email': 'a@b.com'})
        self.assertNotIn('<img', html_body)
        self.assertNotIn('<script>alert', html_body)
        self.assertNotIn('<svg', html_body)
        self.assertNotIn('\n', subject)
        self.assertNotIn('\r', subject)

    def test_mail_settings_never_return_the_smtp_password_and_reject_junk(self):
        sup = as_user('SADM001')
        st, d, _ = sup.put('/api/settings/it-notification', {'smtp_host': 'smtp.example.com', 'smtp_port': 587,
                                                              'smtp_user': 'mailer', 'smtp_password': 'TopSecret#1',
                                                              'emails': 'it@example.com', 'smtp_from': 'portal@example.com',
                                                              'evil_key': 'x', 'smtp_enabled': False})
        self.assertEqual(st, 200, d)
        self.assertNotIn('TopSecret', json.dumps(d))
        st, d, _ = sup.get('/api/settings/it-notification')
        self.assertNotIn('TopSecret', json.dumps(d))
        self.assertTrue(d['config']['smtp_password_set'])
        self.assertNotIn('evil_key', d['config'])
        for bad in ({'smtp_host': 'a b;rm -rf'}, {'smtp_port': 99999}, {'smtp_port': 'x'}, {'emails': 'x@y.com\r\nBcc: z@z.com'},
                    {'smtp_from': 'not an address'}):
            st, d, _ = sup.put('/api/settings/it-notification', bad)
            self.assertEqual(st, 400, bad)
        st, d, _ = sup.post('/api/settings/it-notification/test', {'emails': 'a@b.com\r\nBcc: evil@x.com'})
        self.assertEqual(st, 400)

    # ------------------------------------------------------------------ development mode is local-only
    def test_dev_mode_binds_to_loopback(self):
        from portal import ad_auth
        self.assertEqual(ad_auth.auth_mode(), 'development')
        src = open(os.path.join(ROOT, 'portal', 'server.py'), encoding='utf-8').read()
        self.assertIn("bind_host = '127.0.0.1' if dev_mode else HOST", src)


if __name__ == '__main__':
    unittest.main()
