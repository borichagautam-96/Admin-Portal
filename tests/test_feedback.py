"""
Feedback: everyone can send it, only admins can read and manage it.

Runs against a freshly seeded temporary database in development login mode.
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

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_TMP = tempfile.mkdtemp(prefix='feedback_test_')
os.environ['ADMIN_PORTAL_DB'] = os.path.join(_TMP, 'portal.db')
os.environ['MODE'] = 'development'
sys.path.insert(0, ROOT)

from portal import db        # noqa: E402
from portal import ad_auth   # noqa: E402
from portal import server    # noqa: E402

PORT = 5083
GOOD = {'category': 'problem', 'area': 'conference', 'rating': 2, 'subject': 'Time picker is slow',
        'message': 'The time picker takes a long time to open on the conference screen.'}


class FeedbackTests(unittest.TestCase):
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
        conn.execute("DELETE FROM feedback")
        conn.commit()
        conn.close()

    def browser(self, ps=None):
        jar = http.cookiejar.CookieJar()
        op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
        csrf = {'token': None}

        def call(method, path, body=None, with_csrf=True):
            data = json.dumps(body).encode() if body is not None else None
            headers = {'Content-Type': 'application/json'}
            if csrf['token'] and with_csrf:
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

        if ps:
            st, d = call('POST', '/api/auth/login', {'employee_id': ps, 'password': 'x'})
            self.assertEqual(st, 200, d)
            call('GET', '/api/auth/current_user')
        return call

    def test_anyone_signed_in_can_send_feedback(self):
        emp = self.browser('EMP101')
        st, d = emp('POST', '/api/feedback', GOOD)
        self.assertEqual(st, 200, d)
        self.assertRegex(d['reference_no'], r'^FB-\d{4}-\d{4}$')
        meta = emp('GET', '/api/feedback/meta')[1]
        self.assertFalse(meta['is_admin'])
        self.assertIn('conference', [a['key'] for a in meta['areas']])

    def test_input_is_validated_on_the_server(self):
        emp = self.browser('EMP101')
        for change in ({'rating': 0}, {'rating': 6}, {'rating': 'x'}, {'rating': None}, {'category': 'nope'},
                       {'area': 'nope'}, {'subject': '   '}, {'message': 'short'}, {'category': None}):
            st, d = emp('POST', '/api/feedback', dict(GOOD, **change))
            self.assertEqual(st, 400, (change, d))
        conn = db.get_db()
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM feedback").fetchone()[0], 0)
        conn.close()

    def test_only_admins_can_read_feedback(self):
        emp = self.browser('EMP101')
        emp('POST', '/api/feedback', GOOD)
        self.assertEqual(emp('GET', '/api/feedback')[0], 403)
        self.assertEqual(self.browser()('GET', '/api/feedback')[0], 401)       # not signed in
        for ps in ('ADM201', 'MGR301', 'SADM001'):
            st, d = self.browser(ps)('GET', '/api/feedback')
            self.assertEqual(st, 200, (ps, d))
            self.assertEqual(len(d['feedback']), 1)
        # an employee cannot guess the detail either
        self.assertIn(emp('GET', '/api/feedback/1')[0], (404, 403))

    def test_admin_sees_who_sent_it(self):
        emp = self.browser('EMP101')
        emp('POST', '/api/feedback', dict(GOOD, subject='Named feedback'))
        # a leftover "anonymous" flag from an old page is ignored: the sender is always recorded
        emp('POST', '/api/feedback', dict(GOOD, subject='Flag ignored', anonymous=True))
        rows = {r['subject']: r for r in self.browser('MGR301')('GET', '/api/feedback')[1]['feedback']}
        for subject in ('Named feedback', 'Flag ignored'):
            self.assertEqual(rows[subject]['user_ps'], 'EMP101')
            self.assertEqual(rows[subject]['user_name'], 'Rahul Sharma')

    def test_admin_can_set_status_and_note_but_employees_cannot(self):
        emp = self.browser('EMP101')
        emp('POST', '/api/feedback', GOOD)
        admin = self.browser('MGR301')
        fid = admin('GET', '/api/feedback')[1]['feedback'][0]['id']
        self.assertEqual(emp('POST', f'/api/feedback/{fid}/status', {'status': 'resolved'})[0], 403)
        self.assertEqual(admin('POST', f'/api/feedback/{fid}/status', {'status': 'bogus'})[0], 400)
        self.assertEqual(admin('POST', '/api/feedback/99999/status', {'status': 'resolved'})[0], 404)
        st, d = admin('POST', f'/api/feedback/{fid}/status', {'status': 'in_review', 'admin_note': 'Looking into it'})
        self.assertEqual(st, 200, d)
        row = admin('GET', '/api/feedback')[1]['feedback'][0]
        self.assertEqual((row['status'], row['admin_note'], row['handled_by_name']), ('in_review', 'Looking into it', 'Vikram Malhotra'))

    def test_summary_filters_and_search(self):
        emp = self.browser('EMP101')
        emp('POST', '/api/feedback', dict(GOOD, rating=5, category='praise', area='pantry', subject='Great pantry ordering'))
        emp('POST', '/api/feedback', dict(GOOD, rating=1, subject='Calendar jumbled up'))
        emp('POST', '/api/feedback', dict(GOOD, rating=3, category='suggestion', subject='Add dark mode'))
        admin = self.browser('SADM001')
        d = admin('GET', '/api/feedback')[1]
        self.assertEqual((d['summary']['total'], d['summary']['new']), (3, 3))
        self.assertEqual(d['summary']['average_rating'], 3.0)
        self.assertEqual(d['summary']['by_rating'], {'5': 1, '1': 1, '3': 1})
        self.assertEqual(len(admin('GET', '/api/feedback?category=praise')[1]['feedback']), 1)
        self.assertEqual(len(admin('GET', '/api/feedback?rating=1')[1]['feedback']), 1)
        self.assertEqual(len(admin('GET', '/api/feedback?q=dark')[1]['feedback']), 1)
        self.assertEqual(len(admin('GET', '/api/feedback?q=EMP101')[1]['feedback']), 3)
        self.assertEqual(len(admin('GET', '/api/feedback?q=%25')[1]['feedback']), 0)      # a literal %, not a wildcard
        self.assertEqual(admin('GET', '/api/feedback?status=bogus')[0], 400)
        self.assertEqual(admin('GET', '/api/feedback?rating=9')[0], 400)

    def test_markup_is_stored_as_plain_text_and_control_characters_are_removed(self):
        emp = self.browser('EMP101')
        st, _ = emp('POST', '/api/feedback', dict(GOOD, subject='<img src=x onerror=alert(1)>\x00 hi\nthere',
                                                  message='Line one\r\nLine two <script>x</script> with enough text'))
        self.assertEqual(st, 200)
        row = self.browser('ADM201')('GET', '/api/feedback')[1]['feedback'][0]
        self.assertNotIn('\x00', row['subject'])
        self.assertNotIn('\n', row['subject'])
        self.assertEqual(row['message'].split('\n')[0], 'Line one')
        self.assertIn('<script>', row['message'])    # stored as text; the page escapes it when drawing

    def test_state_changing_calls_need_the_csrf_token(self):
        emp = self.browser('EMP101')
        self.assertEqual(emp('POST', '/api/feedback', GOOD, with_csrf=False)[0], 403)

    def test_daily_limit_applies_to_named_feedback(self):
        emp = self.browser('EMP102')
        for _ in range(10):
            self.assertEqual(emp('POST', '/api/feedback', GOOD)[0], 200)
        self.assertEqual(emp('POST', '/api/feedback', GOOD)[0], 429)
        self.assertEqual(self.browser('EMP103')('POST', '/api/feedback', GOOD)[0], 200)   # others are not affected


if __name__ == '__main__':
    unittest.main()
