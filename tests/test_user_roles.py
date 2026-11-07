"""
Role hierarchy and user deletion tests.

Hierarchy: Super Admin > Admin Executive > Admin Manager > Admin Supervisor > Employee.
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
_TMP = tempfile.mkdtemp(prefix='user_roles_test_')
_DB = os.path.join(_TMP, 'portal.db')
# A freshly seeded database: the tests must not depend on whichever users the live one has right now.
os.environ['ADMIN_PORTAL_DB'] = _DB
os.environ['MODE'] = 'development'
sys.path.insert(0, ROOT)

from portal import db        # noqa: E402
from portal import ad_auth   # noqa: E402
from portal import server    # noqa: E402

PORT = 5078


class UserRoleTests(unittest.TestCase):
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

    def browser(self):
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

        def login(ps):
            st, d = call('POST', '/api/auth/login', {'employee_id': ps, 'password': 'x'})
            self.assertEqual(st, 200, d)
        call.login = login
        return call

    def role_id(self, name):
        conn = db.get_db()
        rid = conn.execute("SELECT id FROM roles WHERE name = ?", (name,)).fetchone()['id']
        conn.close()
        return rid

    def test_role_hierarchy_order(self):
        b = self.browser(); b.login('SADM001')
        st, d = b('GET', '/api/roles')
        names = [r['name'] for r in d['roles']]
        self.assertEqual(names, ['SUPER_ADMIN', 'ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR', 'DEPARTMENT_HEAD', 'EMPLOYEE'])
        st, d = b('GET', '/api/users?include_inactive=true')
        ranks = [u['role_name'] for u in d['users']]
        order = {n: i for i, n in enumerate(names)}
        self.assertEqual(ranks, sorted(ranks, key=lambda n: order[n]), "user list follows the hierarchy")

    def test_delete_user_without_history_removes_the_row(self):
        b = self.browser(); b.login('SADM001')
        st, d = b('POST', '/api/users', {'employee_id': 'DEL001', 'name': 'Temp Person', 'email': 'del001@example.com', 'role_id': 1})
        self.assertEqual(st, 200, d)
        uid = d['user']['id']
        st, d = b('DELETE', f'/api/users/{uid}')
        self.assertEqual(st, 200, d)
        self.assertEqual(d['outcome'], 'deleted')
        conn = db.get_db()
        self.assertIsNone(conn.execute("SELECT 1 FROM users WHERE id = ?", (uid,)).fetchone())
        conn.close()

    def test_delete_user_with_history_is_archived_and_ps_can_be_reused(self):
        b = self.browser(); b.login('SADM001')
        st, d = b('POST', '/api/users', {'employee_id': 'ARC001', 'name': 'Has History', 'email': 'arc001@example.com', 'role_id': 1})
        uid = d['user']['id']
        conn = db.get_db()
        conn.execute("INSERT INTO audit_logs (user_id, action, remarks) VALUES (?, 'TEST', 'history')", (uid,))
        conn.commit(); conn.close()

        st, d = b('DELETE', f'/api/users/{uid}')
        self.assertEqual(st, 200, d)
        self.assertEqual(d['outcome'], 'archived')

        st, d = b('GET', '/api/users?include_inactive=true')
        self.assertNotIn('ARC001', [u['employee_id'] for u in d['users']], "deleted user is hidden from the list")

        # cannot log in any more
        other = self.browser()
        st, res = other('POST', '/api/auth/login', {'employee_id': 'ARC001', 'password': 'x'})
        self.assertEqual(st, 401)

        # the PS number can be registered again
        st, d = b('POST', '/api/users', {'employee_id': 'ARC001', 'name': 'Re-hired', 'email': 'arc001@example.com', 'role_id': 1})
        self.assertEqual(st, 200, d)

    def test_delete_safety_rules(self):
        sadm = self.browser(); sadm.login('SADM001')
        # cannot delete yourself
        st, me = sadm('GET', '/api/auth/current_user')
        st, d = sadm('DELETE', f"/api/users/{me['user']['id']}")
        self.assertEqual(st, 400)
        # an employee cannot delete anyone
        emp = self.browser(); emp.login('EMP101')
        st, users = sadm('GET', '/api/users')
        victim = next(u for u in users['users'] if u['employee_id'] == 'EMP102')
        st, d = emp('DELETE', f"/api/users/{victim['id']}")
        self.assertEqual(st, 403)
        # a manager cannot delete a Super Admin
        mgr = self.browser(); mgr.login('MGR301')
        st, d = mgr('DELETE', f"/api/users/{me['user']['id']}")
        self.assertEqual(st, 403)

    def test_admin_supervisor_role(self):
        sadm = self.browser(); sadm.login('SADM001')
        st, d = sadm('POST', '/api/users', {'employee_id': 'SUP001', 'name': 'Sam Supervisor', 'email': 'sup001@example.com',
                                            'role_id': self.role_id('ADMIN_SUPERVISOR')})
        self.assertEqual(st, 200, d)
        self.assertEqual(d['user']['role_display_name'], 'Admin Supervisor')

        sup = self.browser(); sup.login('SUP001')
        st, d = sup('GET', '/api/requests')
        self.assertEqual(st, 200)                       # works the admin screens
        st, d = sup('DELETE', '/api/users/1')
        self.assertEqual(st, 403)                       # but is not a manager
        st, d = sup('POST', '/api/users', {'employee_id': 'X1', 'name': 'X', 'email': 'x1@example.com', 'role_id': 1})
        self.assertEqual(st, 403)


if __name__ == '__main__':
    unittest.main()
