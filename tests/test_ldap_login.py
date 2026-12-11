"""
Login (LDAP) and per-browser session tests.

A mock LDAP directory (ldap3 MOCK_SYNC) stands in for the domain controllers, so
no network access is needed. Covers: wrong / empty password refused, unregistered
PS numbers refused, no auto-registration, two browsers not sharing a login,
admin-created accounts, directory data returned on first login, both domains,
unreachable domain handling, and the failed-login throttle.
"""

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
import http.cookiejar

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_TMP = tempfile.mkdtemp(prefix='ldap_login_test_')
_DB = os.path.join(_TMP, 'portal.db')
# A freshly seeded database: the tests must not depend on whichever users the live one has right now.
os.environ['ADMIN_PORTAL_DB'] = _DB
os.environ.pop('MODE', None)          # production behaviour: LDAP required
sys.path.insert(0, ROOT)

from portal import db       # noqa: E402
from portal import ad_auth  # noqa: E402
from portal import server   # noqa: E402
from ldap3 import Server, Connection, MOCK_SYNC          # noqa: E402
from ldap3.core.exceptions import LDAPBindError, LDAPSocketOpenError  # noqa: E402

PORT = 5077


class LdapLoginTests(unittest.TestCase):
    def check(self, name, cond, extra=''):
        self.assertTrue(cond, f"{name} {extra}")

    def test_ldap_login_and_sessions(self):
        db.init_db()
        fake = Server('fake_dc')
        seed = Connection(fake, user='cn=seed,dc=x', password='x', client_strategy=MOCK_SYNC)

        def add(ps, pw, cn, mail, loc, dom='ltdic'):
            seed.strategy.add_entry(f'cn={ps},dc={dom},dc=com', {
                'userPassword': pw, 'sAMAccountName': ps, 'cn': cn, 'mail': mail, 'l': loc, 'objectClass': 'person'})

        add('NEW9001', 'Secret#1', 'Meera Joshi', 'meera.joshi@ltdic.com', 'Talegaon')
        add('EMP101', 'Rahul#1', 'Rahul Sharma', 'rahul.sharma@ltdic.com', 'Powai')
        add('STRANGER1', 'Pass#1', 'Not Registered', 'x@ltdic.com', 'Powai')

        calls = []

        def fake_open(uri, principal, password):
            ps, dom = principal.split('@')[0], principal.split('@')[1].split('.')[0]
            calls.append(principal)
            if uri == 'ldap://DOWN':
                raise LDAPSocketOpenError('down')
            c = Connection(fake, user=f'cn={ps.upper()},dc={dom},dc=com', password=password, client_strategy=MOCK_SYNC)
            if not c.bind():
                raise LDAPBindError('invalid credentials')
            return c

        original_open = ad_auth._open_connection
        original_uris = [d['uri'] for d in ad_auth.LDAP_DOMAINS]
        original_dev = ad_auth.DEV_MODE
        ad_auth._open_connection = fake_open
        ad_auth.DEV_MODE = False
        socketserver.ThreadingTCPServer.allow_reuse_address = True
        httpd = socketserver.ThreadingTCPServer(('127.0.0.1', PORT), server.AdminPortalHandler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()

        def browser():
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
            return call, jar

        def add_to_both(ps, pw, cn, mail, loc, dom):
            add(ps, pw, cn, mail, loc, dom)

        try:
            A, jarA = browser()
            B, jarB = browser()
            
            self.check('config reports ldap mode', A('GET', '/api/auth/config')[1].get('mode') == 'ldap')
            self.check('config says accounts are created automatically (the sign-in page shows a first-time hint)', A('GET', '/api/auth/config')[1].get('auto_create_accounts') is True)
            os.environ['AUTO_CREATE_DOMAIN_USERS'] = 'false'
            self.check('and says so when that is switched off', A('GET', '/api/auth/config')[1].get('auto_create_accounts') is False)
            os.environ.pop('AUTO_CREATE_DOMAIN_USERS', None)
            st, d = A('GET', '/api/auth/current_user'); self.check('fresh browser is NOT logged in', d.get('user') is None)
            st, d = A('GET', '/api/requests'); self.check('data API refuses anonymous', st == 401, st)
            st, d = A('GET', '/api/users'); self.check('user directory refused for anonymous', st == 401 and 'users' not in d, st)
            
            st, d = A('POST', '/api/auth/login', {'employee_id': 'EMP101', 'password': ''}); self.check('empty password refused', st == 401, d.get('error'))
            st, d = A('POST', '/api/auth/login', {'employee_id': 'EMP101', 'password': 'wrong'}); self.check('wrong password refused', st == 401 and 'Invalid' in d.get('error', ''), d.get('error'))
            os.environ['AUTO_CREATE_DOMAIN_USERS'] = 'false'
            st, d = A('POST', '/api/auth/login', {'employee_id': 'STRANGER1', 'password': 'Pass#1'}); self.check('valid LDAP but unregistered refused when automatic creation is off', st == 401 and 'not registered' in d.get('error', ''), d.get('error'))
            os.environ.pop('AUTO_CREATE_DOMAIN_USERS', None)
            st, d = A('POST', '/api/auth/login', {'employee_id': 'STRANGER1', 'password': 'Pass#1'}); self.check('valid LDAP but unregistered: the account is created and the person signs in', st == 200 and d['user']['employee_id'] == 'STRANGER1' and d['user']['role_name'] == 'EMPLOYEE' and not d['user'].get('profile_completed'), d.get('error'))
            st, d = A('POST', '/api/auth/login', {'employee_id': 'x)(uid=*', 'password': 'a'}); self.check('filter-injection style PS number refused', st == 401, d.get('error'))
            
            fixture = db.get_db(); fixture.execute("UPDATE users SET profile_completed = 1 WHERE employee_id = 'EMP101'"); fixture.commit(); fixture.close()
            st, d = A('POST', '/api/auth/login', {'employee_id': 'EMP101', 'password': 'Rahul#1'})
            self.check('registered user + right password logs in', st == 200 and d['user']['employee_id'] == 'EMP101', d.get('auth_source'))
            self.check('existing user gets no ldap prompt payload', 'ldap_profile' not in d)
            st, d = B('GET', '/api/auth/current_user'); self.check('OTHER browser still anonymous (sessions isolated)', d.get('user') is None)
            st, d = A('GET', '/api/requests'); self.check('logged-in browser can use API', st == 200)
            
            # admin (SADM001) creates NEW9001; log in from browser B
            st, d = B('POST', '/api/auth/login', {'employee_id': 'SADM001', 'password': 'whatever'}); self.check('SADM001 not in LDAP -> refused', st == 401, d.get('error'))
            add('SADM001', 'Adm#1', 'Rajesh Gupta', 'rajesh@ltdic.com', 'Powai')
            st, d = B('POST', '/api/auth/login', {'employee_id': 'SADM001', 'password': 'Adm#1'}); self.check('admin logs in', st == 200)
            st, d = B('POST', '/api/users', {'employee_id': 'NEW9001', 'name': 'Employee NEW9001', 'email': 'new9001@placeholder.com', 'role_id': 1}); self.check('admin creates account', st == 200 and d.get('success'), d.get('error'))
            B('POST', '/api/auth/logout')
            
            st, d = B('POST', '/api/auth/login', {'employee_id': 'new9001', 'password': 'Secret#1'})
            self.check('new account logs in (PS number case-insensitive)', st == 200, d.get('error'))
            lp = d.get('ldap_profile') or {}
            self.check('first login returns LDAP name/email/location', lp.get('name') == 'Meera Joshi' and lp.get('email') == 'meera.joshi@ltdic.com' and lp.get('location') == 'Talegaon', lp)
            st, d = B('GET', '/api/auth/current_user'); self.check('profile prefill survives page reload', (d.get('ldap_profile') or {}).get('name') == 'Meera Joshi')
            st, d = B('POST', '/api/auth/complete-profile', {'name': 'Meera Joshi', 'email': 'meera.joshi@ltdic.com', 'site': 'Talegaon'}); self.check('profile saved', st == 200, d.get('error'))
            B('POST', '/api/auth/logout')
            st, d = B('POST', '/api/auth/login', {'employee_id': 'NEW9001', 'password': 'Secret#1'}); self.check('second login has no setup payload', st == 200 and 'ldap_profile' not in d)
            B('POST', '/api/auth/logout')
            st, d = B('GET', '/api/auth/current_user'); self.check('logout really ends the session', d.get('user') is None)
            st, d = B('GET', '/api/requests'); self.check('API refuses after logout', st == 401)
            
            # second domain
            add('EMP102', 'Priya#1', 'Priya Verma', 'priya@ltsb.com', 'Powai', dom='ltsb')
            calls.clear()
            st, d = A('POST', '/api/auth/logout')
            st, d = A('POST', '/api/auth/login', {'employee_id': 'EMP102', 'password': 'Priya#1'}); self.check('user in 2nd domain (ltsb) logs in', st == 200, d.get('auth_source'))
            self.check('tried ltdic first then ltsb', calls[:2] == ['emp102@ltdic.com', 'emp102@ltsb.com'], calls)
            
            # unreachable
            ad_auth.LDAP_DOMAINS[0]['uri'] = 'ldap://DOWN'; ad_auth.LDAP_DOMAINS[1]['uri'] = 'ldap://DOWN'
            A('POST', '/api/auth/logout')
            st, d = A('POST', '/api/auth/login', {'employee_id': 'EMP103', 'password': 'Rahul#1'}); self.check('domain unreachable + no local password -> clear message, no login', st == 401 and 'Could not reach' in d.get('error', ''), d.get('error'))
            ad_auth.LDAP_DOMAINS[0]['uri'] = 'ldap://ok'; ad_auth.LDAP_DOMAINS[1]['uri'] = 'ldap://ok'
            
            # throttle
            C, _ = browser()
            for i in range(5): C('POST', '/api/auth/login', {'employee_id': 'EMP103', 'password': 'bad%d' % i})
            st, d = C('POST', '/api/auth/login', {'employee_id': 'EMP103', 'password': 'bad'}); self.check('6th failed attempt is throttled (429)', st == 429, st)
        finally:
            httpd.shutdown()
            httpd.server_close()
            ad_auth._open_connection = original_open
            ad_auth.DEV_MODE = original_dev
            for d, uri in zip(ad_auth.LDAP_DOMAINS, original_uris):
                d['uri'] = uri
            shutil.rmtree(_TMP, ignore_errors=True)


if __name__ == '__main__':
    unittest.main()
