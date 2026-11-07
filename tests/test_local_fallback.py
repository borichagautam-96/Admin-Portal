"""
Local-password fallback tests.

When no domain (LDAP) server can be reached, a registered user may log in with the
local password stored for their account. A mock directory stands in for the domain.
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
_TMP = tempfile.mkdtemp(prefix='local_fallback_test_')
_DB = os.path.join(_TMP, 'portal.db')
# A fresh, freshly seeded database: the tests must not depend on whichever users the live one has right now.
os.environ['ADMIN_PORTAL_DB'] = _DB
os.environ.pop('MODE', None)
sys.path.insert(0, ROOT)

from portal import db        # noqa: E402
from portal import ad_auth   # noqa: E402
from portal import server    # noqa: E402
from ldap3 import Server, Connection, MOCK_SYNC                       # noqa: E402
from ldap3.core.exceptions import LDAPBindError, LDAPSocketOpenError   # noqa: E402

PORT = 5079


class LocalFallbackTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init_db()
        cls.fake = Server('fake_dc')
        seed = Connection(cls.fake, user='cn=seed,dc=x', password='x', client_strategy=MOCK_SYNC)
        for ps, pw in (('EMP101', 'Domain#101'), ('EMP102', 'Domain#102'), ('ADM201', 'Domain#201')):
            seed.strategy.add_entry(f'cn={ps},dc=ltdic,dc=com', {
                'userPassword': pw, 'sAMAccountName': ps, 'cn': ps.title(), 'mail': f'{ps}@ltdic.com',
                'l': 'Powai', 'objectClass': 'person'})
        cls.seed = seed
        cls.down = False
        cls.original = (ad_auth._open_connection, ad_auth.DEV_MODE, ad_auth.LOCAL_FALLBACK, ad_auth.CACHE_DOMAIN_PASSWORD)

        def fake_open(uri, principal, password):
            if cls.down:
                raise LDAPSocketOpenError('down')
            ps, dom = principal.split('@')[0], principal.split('@')[1].split('.')[0]
            c = Connection(cls.fake, user=f'cn={ps.upper()},dc={dom},dc=com', password=password, client_strategy=MOCK_SYNC)
            if not c.bind():
                raise LDAPBindError('invalid credentials')
            return c

        ad_auth._open_connection = fake_open
        ad_auth.DEV_MODE = False
        socketserver.ThreadingTCPServer.allow_reuse_address = True
        cls.httpd = socketserver.ThreadingTCPServer(('127.0.0.1', PORT), server.AdminPortalHandler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        (ad_auth._open_connection, ad_auth.DEV_MODE, ad_auth.LOCAL_FALLBACK, ad_auth.CACHE_DOMAIN_PASSWORD) = cls.original
        shutil.rmtree(_TMP, ignore_errors=True)

    def setUp(self):
        type(self).down = False
        ad_auth.LOCAL_FALLBACK = True
        ad_auth.CACHE_DOMAIN_PASSWORD = True
        server._FAILED_LOGINS.clear()
        conn = db.get_db()
        conn.execute("UPDATE users SET password_hash = NULL, is_active = 1")
        conn.commit(); conn.close()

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
        return call

    def login(self, ps, pw):
        return self.browser()('POST', '/api/auth/login', {'employee_id': ps, 'password': pw})

    def set_local(self, ps, pw):
        conn = db.get_db()
        uid = conn.execute("SELECT id FROM users WHERE employee_id = ?", (ps,)).fetchone()['id']
        db.set_user_password(conn, uid, pw)
        conn.close()

    # ------------------------------------------------------------------
    def test_local_password_works_only_when_domain_is_unreachable(self):
        self.set_local('EMP101', 'Local#12345')
        type(self).down = True
        st, d = self.login('EMP101', 'Local#12345')
        self.assertEqual(st, 200, d)
        self.assertTrue(d['auth_source'].startswith('Local password'))
        self.assertNotIn('password_hash', json.dumps(d), "hash must never reach the browser")

    def test_wrong_or_missing_local_password_is_refused(self):
        self.set_local('EMP101', 'Local#12345')
        type(self).down = True
        self.assertEqual(self.login('EMP101', 'wrong-password')[0], 401)
        self.assertEqual(self.login('EMP102', 'anything-at-all')[0], 401)   # no local password set
        self.assertEqual(self.login('NOBODY1', 'whatever1')[0], 401)        # not registered

    def test_local_password_is_used_when_the_domain_does_not_accept_the_login(self):
        self.set_local('EMP101', 'Local#12345')
        st, d = self.login('EMP101', 'Local#12345')      # domain reachable, but it has no such login
        self.assertEqual(st, 200, d)
        self.assertTrue(d['auth_source'].startswith('Local password'))
        st, d = self.login('EMP101', 'Wrong#12345')      # neither domain nor local accept this
        self.assertEqual(st, 401)
        self.assertIn('Invalid', d['error'])
        self.assertEqual(self.login('EMP102', 'Anything#1')[0], 401)   # no local password set

    def test_domain_password_still_wins_and_local_after_reject_can_be_switched_off(self):
        self.set_local('EMP101', 'Local#12345')
        self.assertEqual(self.login('EMP101', 'Domain#101')[0], 200)   # domain asked first
        original = ad_auth.LOCAL_AFTER_DOMAIN_REJECT
        ad_auth.LOCAL_AFTER_DOMAIN_REJECT = False
        try:
            self.assertEqual(self.login('EMP101', 'Local#12345')[0], 401)
        finally:
            ad_auth.LOCAL_AFTER_DOMAIN_REJECT = original

    def test_bootstrap_super_admin_is_created_once_and_can_log_in(self):
        from unittest import mock
        conn = db.get_db()
        conn.execute("DELETE FROM users WHERE employee_id = '123456'")
        conn.commit()
        env = {'BOOTSTRAP_ADMIN_PS': '123456', 'BOOTSTRAP_ADMIN_PASSWORD': 'Admin@123'}
        with mock.patch.dict(os.environ, env):
            self.assertIn('created', db.ensure_bootstrap_admin(conn))
            self.assertIsNone(db.ensure_bootstrap_admin(conn))       # a restart does nothing
            role = conn.execute("SELECT r.name FROM users u JOIN roles r ON r.id = u.role_id "
                                "WHERE u.employee_id = '123456'").fetchone()['name']
            self.assertEqual(role, 'SUPER_ADMIN')
            st, d = self.login('123456', 'Admin@123')
            self.assertEqual(st, 200, d)
            self.assertEqual(d['user']['role_name'], 'SUPER_ADMIN')
            self.assertEqual(self.login('123456', 'Admin@124')[0], 401)
            # a password changed later is not reset by the next start
            uid = conn.execute("SELECT id FROM users WHERE employee_id = '123456'").fetchone()['id']
            db.set_user_password(conn, uid, 'Changed#2026')
            self.assertIsNone(db.ensure_bootstrap_admin(conn))
            self.assertEqual(self.login('123456', 'Admin@123')[0], 401)
            self.assertEqual(self.login('123456', 'Changed#2026')[0], 200)
        with mock.patch.dict(os.environ, {'BOOTSTRAP_ADMIN_PS': '654321', 'BOOTSTRAP_ADMIN_PASSWORD': 'weak'}):
            self.assertIn('not created', db.ensure_bootstrap_admin(conn))
        conn.close()

    def test_successful_domain_login_saves_hash_for_later_offline_use(self):
        st, d = self.login('ADM201', 'Domain#201')
        self.assertEqual(st, 200, d)
        self.assertTrue(d['auth_source'].startswith('Domain login'))
        type(self).down = True
        st, d = self.login('ADM201', 'Domain#201')
        self.assertEqual(st, 200, d)
        self.assertTrue(d['auth_source'].startswith('Local password'))

    def test_hash_follows_a_changed_domain_password(self):
        # uses its own user so the shared mock directory stays intact for other tests
        self.seed.strategy.add_entry('cn=CHG001,dc=ltdic,dc=com', {
            'userPassword': 'Domain#OLD1', 'sAMAccountName': 'CHG001', 'cn': 'Chg001',
            'mail': 'chg001@ltdic.com', 'l': 'Powai', 'objectClass': 'person'})
        conn = db.get_db()
        db.create_user_with_role(conn, 'CHG001', 'Changer', 'chg001@example.com', 1, 'Staff', 1)
        conn.close()
        self.assertEqual(self.login('CHG001', 'Domain#OLD1')[0], 200)

        # the user changes their domain password
        self.seed.strategy.remove_entry('cn=CHG001,dc=ltdic,dc=com')
        self.seed.strategy.add_entry('cn=CHG001,dc=ltdic,dc=com', {
            'userPassword': 'Domain#NEW1', 'sAMAccountName': 'CHG001', 'cn': 'Chg001',
            'mail': 'chg001@ltdic.com', 'l': 'Powai', 'objectClass': 'person'})
        self.assertEqual(self.login('CHG001', 'Domain#NEW1')[0], 200)

        type(self).down = True
        self.assertEqual(self.login('CHG001', 'Domain#NEW1')[0], 200)
        self.assertEqual(self.login('CHG001', 'Domain#OLD1')[0], 401)       # old one no longer works offline

    def test_fallback_can_be_switched_off(self):
        self.set_local('EMP101', 'Local#12345')
        ad_auth.LOCAL_FALLBACK = False
        type(self).down = True
        self.assertEqual(self.login('EMP101', 'Local#12345')[0], 401)

    def test_inactive_user_cannot_use_fallback(self):
        self.set_local('EMP101', 'Local#12345')
        conn = db.get_db(); conn.execute("UPDATE users SET is_active = 0 WHERE employee_id = 'EMP101'"); conn.commit(); conn.close()
        type(self).down = True
        self.assertEqual(self.login('EMP101', 'Local#12345')[0], 401)

    def test_admin_can_set_local_password_when_creating_and_editing(self):
        type(self).down = False
        ad_auth.DEV_MODE = True                            # to sign in as an admin without the mock directory
        try:
            admin = self.browser()
            self.assertEqual(admin('POST', '/api/auth/login', {'employee_id': 'SADM001', 'password': 'x'})[0], 200)
            st, d = admin('POST', '/api/users', {'employee_id': 'LP001', 'name': 'Local Pw', 'email': 'lp001@example.com',
                                                  'role_id': 1, 'local_password': 'short'})
            self.assertEqual(st, 400)                      # too short
            st, d = admin('POST', '/api/users', {'employee_id': 'LP001', 'name': 'Local Pw', 'email': 'lp001@example.com',
                                                  'role_id': 1, 'local_password': 'LongEnough#1'})
            self.assertEqual(st, 200, d)
            uid = d['user']['id']
            self.assertNotIn('password_hash', json.dumps(d))
            st, d = admin('GET', '/api/users?include_inactive=true')
            row = next(u for u in d['users'] if u['employee_id'] == 'LP001')
            self.assertEqual(row['has_local_password'], 1)
            self.assertNotIn('password_hash', row)
            st, d = admin('PUT', f'/api/users/{uid}', {'name': 'Local Pw', 'local_password': 'AnotherOne#2'})
            self.assertEqual(st, 200, d)
        finally:
            ad_auth.DEV_MODE = False
        type(self).down = True
        self.assertEqual(self.login('LP001', 'LongEnough#1')[0], 401)    # replaced
        self.assertEqual(self.login('LP001', 'AnotherOne#2')[0], 200)


if __name__ == '__main__':
    unittest.main()
