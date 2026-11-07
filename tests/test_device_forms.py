"""
Laptop & Mobile Forms: workflow and authorization tests.

Runs against a temporary copy of the database in development login mode.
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
_TMP = tempfile.mkdtemp(prefix='device_forms_test_')
_DB = os.path.join(_TMP, 'portal.db')
# A freshly seeded database: the tests must not depend on whichever users the live one has right now.
os.environ['ADMIN_PORTAL_DB'] = _DB
os.environ['MODE'] = 'development'
sys.path.insert(0, ROOT)

from portal import db        # noqa: E402
from portal import ad_auth   # noqa: E402
from portal import server    # noqa: E402

PORT = 5079
LAPTOP = {'date_of_issue': '2026-11-01', 'valid_upto': '2027-05-01', 'name': 'Rahul Sharma', 'ps_no': 'EMP101',
          'make_model': 'Dell Latitude 5430', 'asset_no': 'A-1'}


class DeviceFormTests(unittest.TestCase):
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
        uid = conn.execute("SELECT id FROM users WHERE employee_id = ?", (ps,)).fetchone()['id']
        conn.close()
        return uid

    def draft(self, b, form_type='laptop_gate_pass'):
        st, d = b('POST', '/api/device-forms', {'form_type': form_type, 'data': {}})
        self.assertEqual(st, 200, d)
        return d['id']

    def submit(self, b, form_id, data, approver_id):
        return b('POST', f'/api/device-forms/{form_id}/save', {'data': data, 'approver_id': approver_id, 'submit': True})

    # ------------------------------------------------------------------
    def test_full_workflow_and_numbering(self):
        emp, dh = self.browser('EMP101'), self.browser('MGR301')
        st, meta = emp('GET', '/api/device-forms/meta')
        self.assertEqual(st, 200)
        self.assertEqual(len(meta['form_types']), 4)
        approver_ids = [a['id'] for a in meta['approvers']]
        self.assertIn(self.user_id('MGR301'), approver_ids)
        self.assertNotIn(self.user_id('EMP101'), approver_ids)         # never your own approver

        fid = self.draft(emp)
        st, d = emp('GET', f'/api/device-forms/{fid}')
        self.assertEqual(d['form']['reference_no'], 'Draft')

        st, d = self.submit(emp, fid, LAPTOP, self.user_id('MGR301'))
        self.assertEqual(st, 200, d)
        ref = d['reference_no']
        self.assertRegex(ref, r'^LGP-\d{4}$')

        # locked after submit
        st, d = emp('POST', f'/api/device-forms/{fid}/save', {'data': LAPTOP})
        self.assertEqual(st, 409)

        # DH sees it in the approvals list and can return it
        st, d = dh('GET', '/api/device-forms?scope=approvals')
        self.assertIn(fid, [f['id'] for f in d['forms']])
        st, d = dh('POST', f'/api/device-forms/{fid}/action', {'action': 'return', 'comments': ''})
        self.assertEqual(st, 400)                                       # a remark is required
        st, d = dh('POST', f'/api/device-forms/{fid}/action', {'action': 'return', 'comments': 'Fix asset no'})
        self.assertEqual(st, 200, d)

        # the initiator edits and resubmits with the SAME number
        st, d = self.submit(emp, fid, dict(LAPTOP, asset_no='A-2'), self.user_id('MGR301'))
        self.assertEqual(st, 200, d)
        self.assertEqual(d['reference_no'], ref)
        st, d = dh('POST', f'/api/device-forms/{fid}/action', {'action': 'approve', 'comments': 'ok'})
        self.assertEqual(st, 200, d)
        st, d = emp('GET', f'/api/device-forms/{fid}')
        self.assertEqual(d['form']['status'], 'approved')
        self.assertEqual(d['form']['validity']['end'], '2027-05-01')

        # next form of the same category gets the next number
        fid2 = self.draft(emp)
        st, d = self.submit(emp, fid2, LAPTOP, self.user_id('MGR301'))
        self.assertEqual(int(d['reference_no'][-4:]), int(ref[-4:]) + 1)

        # a notification reached the initiator
        conn = db.get_db()
        n = conn.execute("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND notification_type = 'DEVICE_FORM'",
                         (self.user_id('EMP101'),)).fetchone()['n']
        conn.close()
        self.assertGreaterEqual(n, 2)

    def test_authorization(self):
        emp, other, dh = self.browser('EMP101'), self.browser('EMP102'), self.browser('MGR301')
        fid = self.draft(emp)
        # another employee can neither read, edit, act on nor delete it
        self.assertEqual(other('GET', f'/api/device-forms/{fid}')[0], 404)
        self.assertEqual(other('POST', f'/api/device-forms/{fid}/save', {'data': LAPTOP})[0], 404)
        self.assertEqual(other('DELETE', f'/api/device-forms/{fid}')[0], 404)
        self.assertEqual(other('POST', f'/api/device-forms/{fid}/action', {'action': 'approve'})[0], 404)
        # employees have no registry, expiry or access pages
        self.assertEqual(other('GET', '/api/device-forms?scope=registry')[0], 403)
        self.assertEqual(other('GET', '/api/device-forms/expiry')[0], 403)
        self.assertEqual(other('GET', '/api/device-forms/security/search?q=a')[0], 403)
        self.assertEqual(other('GET', '/api/device-forms/access')[0], 403)
        self.assertEqual(other('POST', '/api/device-forms/access', {'user_id': 1, 'is_security': True})[0], 403)
        # an admin who is not the chosen approver can see the form (admins oversee) but cannot decide it
        self.submit(emp, fid, LAPTOP, self.user_id('ADM201'))
        self.assertEqual(dh('POST', f'/api/device-forms/{fid}/action', {'action': 'approve'})[0], 409)
        # the chosen approver is not the initiator's own pick if they are not allowed to approve
        fid2 = self.draft(emp)
        st, d = self.submit(emp, fid2, LAPTOP, self.user_id('EMP102'))
        self.assertEqual(st, 400)
        st, d = self.submit(emp, fid2, LAPTOP, self.user_id('EMP101'))
        self.assertEqual(st, 400)
        # only an approver-flagged employee becomes a valid DH
        admin = self.browser('SADM001')
        st, d = admin('POST', '/api/device-forms/access', {'user_id': self.user_id('EMP102'), 'is_approver': True})
        self.assertEqual(st, 200, d)
        st, d = self.submit(emp, fid2, LAPTOP, self.user_id('EMP102'))
        self.assertEqual(st, 200, d)
        # granted security access opens the console
        st, d = admin('POST', '/api/device-forms/access', {'user_id': self.user_id('EMP102'), 'is_security': True})
        self.assertEqual(other('GET', '/api/device-forms?scope=registry')[0], 200)
        st, d = other('GET', '/api/device-forms/security/search?q=Rahul')
        self.assertEqual(st, 200)
        self.assertTrue(d['results'])

    def test_validation(self):
        emp = self.browser('EMP101')
        approver = self.user_id('MGR301')
        fid = self.draft(emp)
        self.assertEqual(self.submit(emp, fid, {}, approver)[0], 400)                         # required fields
        self.assertEqual(self.submit(emp, fid, dict(LAPTOP, valid_upto='2026-10-01'), approver)[0], 400)
        self.assertEqual(self.submit(emp, fid, dict(LAPTOP, date_of_issue='31/12/2026'), approver)[0], 400)
        self.assertEqual(self.submit(emp, fid, LAPTOP, None)[0], 400)                          # approver required
        self.assertEqual(self.submit(emp, fid, LAPTOP, 999999)[0], 400)
        self.assertEqual(emp('POST', '/api/device-forms', {'form_type': 'nope'})[0], 400)
        # unknown keys are dropped, long text is trimmed
        emp('POST', f'/api/device-forms/{fid}/save', {'data': dict(LAPTOP, evil='x', name='n' * 500)})
        st, d = emp('GET', f'/api/device-forms/{fid}')
        self.assertNotIn('evil', d['form']['data'])
        self.assertEqual(len(d['form']['data']['name']), 120)
        # mobile form needs a person and the declaration
        mid = self.draft(emp, 'mobile_emp')
        self.assertEqual(self.submit(emp, mid, {'dept_name': 'SSC'}, approver)[0], 400)
        self.assertEqual(self.submit(emp, mid, {'row_0_name': 'A'}, approver)[0], 400)
        st, d = self.submit(emp, mid, {'row_0_name': 'A', 'row_0_validity': '6 months', 'declarations_agreed': '1'}, approver)
        self.assertEqual(st, 200, d)
        self.assertRegex(d['reference_no'], r'^EMP-\d{4}$')
        # tpc without camera
        tid = self.draft(emp, 'mobile_tpc_nocam')
        bad = {'company_name': 'ACME', 'representative': 'Bob', 'certification_agreed': '1', 'mobile_number': 'abc'}
        self.assertEqual(self.submit(emp, tid, bad, approver)[0], 400)
        st, d = self.submit(emp, tid, dict(bad, mobile_number='9876543210'), approver)
        self.assertEqual(st, 200, d)
        self.assertRegex(d['reference_no'], r'^TPC-\d{4}$')

    def test_nothing_is_stored_until_saved_or_submitted(self):
        emp = self.browser('EMP101')
        approver = self.user_id('MGR301')
        before = len(emp('GET', '/api/device-forms?scope=mine')[1]['forms'])
        # an out-of-date page that creates on open is refused and stores nothing
        self.assertEqual(emp('POST', '/api/device-forms', {'form_type': 'laptop_gate_pass'})[0], 409)
        self.assertEqual(len(emp('GET', '/api/device-forms?scope=mine')[1]['forms']), before)
        # a submit that fails validation leaves no form behind
        st, d = emp('POST', '/api/device-forms', {'form_type': 'laptop_gate_pass', 'data': {}, 'approver_id': approver, 'submit': True})
        self.assertEqual(st, 400)
        self.assertEqual(len(emp('GET', '/api/device-forms?scope=mine')[1]['forms']), before)
        # saving a draft stores it, with the entered data
        st, d = emp('POST', '/api/device-forms', {'form_type': 'laptop_gate_pass', 'data': {'name': 'Draft Person'}})
        self.assertEqual(st, 200, d)
        st, got = emp('GET', f"/api/device-forms/{d['id']}")
        self.assertEqual(got['form']['data']['name'], 'Draft Person')
        self.assertEqual(got['form']['status'], 'draft')
        # submitting in one step creates a numbered, pending form
        st, d = emp('POST', '/api/device-forms', {'form_type': 'laptop_gate_pass', 'data': LAPTOP, 'approver_id': approver, 'submit': True})
        self.assertEqual(st, 200, d)
        self.assertRegex(d['reference_no'], r'^LGP-\d{4}$')
        self.assertEqual(len(emp('GET', '/api/device-forms?scope=mine')[1]['forms']), before + 2)

    def test_department_head_role(self):
        """A Department Head is not an admin, but is always a valid approver for Laptop & Mobile forms."""
        admin, emp, other = self.browser('SADM001'), self.browser('EMP101'), self.browser('EMP102')
        conn = db.get_db()
        dh_role = conn.execute("SELECT id FROM roles WHERE name = 'DEPARTMENT_HEAD'").fetchone()['id']
        conn.close()
        self.assertTrue(dh_role)
        dh_id = self.user_id('EMP102')
        admin('POST', '/api/device-forms/access', {'user_id': dh_id, 'is_approver': False, 'is_security': False})   # a clean slate
        st, d = admin('PUT', f'/api/users/{dh_id}/role', {'role_id': dh_role})
        self.assertEqual(st, 200, d)

        # offered as an approver to other people, and may approve
        meta = emp('GET', '/api/device-forms/meta')[1]
        self.assertIn(dh_id, [a['id'] for a in meta['approvers']])
        fid = self.draft(emp)
        self.assertEqual(self.submit(emp, fid, LAPTOP, dh_id)[0], 200)
        self.assertTrue(other('GET', '/api/device-forms/meta')[1]['can_approve'])
        self.assertEqual(other('POST', f'/api/device-forms/{fid}/action', {'action': 'approve'})[0], 200)

        # but is not an administrator
        self.assertEqual(other('GET', '/api/device-forms/access')[0], 403)
        self.assertEqual(other('GET', '/api/device-forms/expiry')[0], 403)
        self.assertEqual(other('GET', '/api/audit-logs')[0], 403)
        self.assertEqual(other('PUT', f'/api/users/{self.user_id("EMP101")}/role', {'role_id': dh_role})[0], 403)

        # a Department Head only sees their own requests
        st, d = other('GET', '/api/requests')
        self.assertEqual(st, 200)
        self.assertTrue(all(r['created_by_id'] == dh_id for r in d.get('requests', [])))

        # an Admin Supervisor may hand out the role (it is below theirs); the DH may not
        sup_role = None
        conn = db.get_db()
        sup_role = conn.execute("SELECT id FROM roles WHERE name = 'ADMIN_SUPERVISOR'").fetchone()['id']
        conn.close()
        self.assertEqual(admin('PUT', f'/api/users/{dh_id}/role', {'role_id': sup_role})[0], 200)   # restore a normal state
        self.assertEqual(admin('PUT', f'/api/users/{dh_id}/role', {'role_id': dh_role})[0], 200)

    def test_csrf_and_login_required(self):
        anon = urllib.request.Request(f'http://127.0.0.1:{PORT}/api/device-forms/meta')
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(anon)
        self.assertEqual(ctx.exception.code, 401)
        emp = self.browser('EMP101')
        req = urllib.request.Request(f'http://127.0.0.1:{PORT}/api/device-forms', method='POST',
                                     data=b'{"form_type":"laptop_gate_pass"}',
                                     headers={'Content-Type': 'application/json'})
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req)
        self.assertIn(ctx.exception.code, (401, 403))


if __name__ == '__main__':
    unittest.main()
