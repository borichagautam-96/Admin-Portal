"""
A real deployment starts on an empty database: reference data only (roles, departments, rooms, locations, master lists,
approval rules) and NO demo people or requests, plus the first Super Admin from BOOTSTRAP_ADMIN_PS / BOOTSTRAP_ADMIN_PASSWORD.
Signing in asks the domain (LDAP) first and uses the password stored in the database only when the domain does not accept it.
"""

import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_TMP = tempfile.mkdtemp(prefix='production_seed_test_')
os.environ['ADMIN_PORTAL_DB'] = os.path.join(_TMP, 'first.db')
os.environ.pop('MODE', None)                                  # production: the password is really checked

from portal import ad_auth   # noqa: E402
from portal import db        # noqa: E402


def count(conn, table):
    return conn.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0]


class ProductionSeedTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.env = mock.patch.dict(os.environ, {'SEED_DEMO_DATA': 'false', 'BOOTSTRAP_ADMIN_PS': '123456',
                                               'BOOTSTRAP_ADMIN_PASSWORD': 'Admin@123', 'LOCAL_FALLBACK': 'true'})
        cls.env.start()
        db.DB_FILE = os.path.join(_TMP, 'prod.db')
        db.init_db()
        conn = db.get_db()
        cls.bootstrap_message = db.ensure_bootstrap_admin(conn)
        conn.close()

    @classmethod
    def tearDownClass(cls):
        cls.env.stop()

    def conn(self):
        return db.get_db()

    # ------------------------------------------------------------------ what a new deployment starts with
    def test_reference_data_is_there_and_demo_data_is_not(self):
        c = self.conn()
        try:
            self.assertEqual(count(c, 'roles'), 6)
            self.assertGreater(count(c, 'departments'), 0)
            self.assertGreater(count(c, 'conference_rooms'), 0)
            self.assertGreater(count(c, 'locations'), 0)
            self.assertGreater(count(c, 'approval_rules'), 0)
            self.assertGreater(count(c, 'odc_packages'), 0)
            for table in ('requests', 'comments', 'notifications', 'attachments', 'conference_bookings', 'pantry_requests'):
                self.assertEqual(count(c, table), 0, f'{table} must start empty')
            people = [r['employee_id'] for r in c.execute('SELECT employee_id FROM users')]
            self.assertIn('123456', people, 'the bootstrap admin exists')
            demo = {'EMP101', 'EMP102', 'EMP103', 'ADM201', 'ADM202', 'MGR301', 'SADM001'}
            self.assertFalse(demo & set(people), 'no demo person exists')
        finally:
            c.close()

    def test_the_bootstrap_admin_is_a_super_admin_with_a_local_password(self):
        self.assertIn('123456', self.bootstrap_message)
        c = self.conn()
        try:
            row = c.execute("SELECT u.is_active, u.password_hash, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.employee_id = '123456'").fetchone()
            self.assertEqual(row['role'], 'SUPER_ADMIN')
            self.assertEqual(row['is_active'], 1)
            self.assertTrue(row['password_hash'])
            self.assertNotIn('Admin@123', row['password_hash'], 'only a hash is stored')
            self.assertIsNone(db.ensure_bootstrap_admin(c), 'a second start does not touch it')
        finally:
            c.close()

    def test_demo_seed_is_still_the_default_for_development_and_the_tests(self):
        with mock.patch.dict(os.environ, {'SEED_DEMO_DATA': 'true'}), mock.patch.object(db, 'DB_FILE', os.path.join(_TMP, 'demo.db')):
            db.init_db()
            c = db.get_db()
            try:
                ids = {r['employee_id'] for r in c.execute('SELECT employee_id FROM users')}
                self.assertTrue({'EMP101', 'MGR301', 'SADM001'} <= ids)
                self.assertGreater(count(c, 'requests'), 0)
            finally:
                c.close()
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop('SEED_DEMO_DATA', None)
            self.assertTrue(db.seed_demo_data_enabled(), 'unset means demo data (unchanged behaviour)')

    # ------------------------------------------------------------------ sign-in order: domain first, then the database
    def sign_in(self, ps, password, domain_status, profile=None):
        """Sign in with the domain answering `domain_status` ('ok' | 'bad_credentials' | 'unreachable')."""
        calls = []

        def fake(username, pw, domain):
            calls.append(domain['name'])
            return domain_status, profile

        c = self.conn()
        try:
            with mock.patch.object(ad_auth, '_ldap_lookup', side_effect=fake):
                ok, result, source = ad_auth.authenticate_user(ps, password, conn=c)
        finally:
            c.close()
        return ok, result, source, calls

    def test_the_domain_is_always_asked_first(self):
        ok, _, source, calls = self.sign_in('123456', 'Admin@123', 'bad_credentials')
        self.assertTrue(calls, 'the domain was asked before the database password was tried')
        self.assertTrue(ok)
        self.assertIn('Local password', source)

    def test_a_ps_number_the_domain_does_not_know_signs_in_with_the_database_password(self):
        ok, user, source, _ = self.sign_in('123456', 'Admin@123', 'bad_credentials')   # an unknown account is a refused bind
        self.assertTrue(ok)
        self.assertEqual(user['employee_id'], '123456')
        self.assertNotIn('password_hash', user)

    def test_the_wrong_password_fails_in_both_places(self):
        for status in ('bad_credentials', 'unreachable'):
            ok, message, _, _ = self.sign_in('123456', 'Admin@124', status)
            self.assertFalse(ok, status)
            self.assertIsInstance(message, str)

    def test_when_the_domain_is_unreachable_the_database_password_signs_in(self):
        ok, user, source, _ = self.sign_in('123456', 'Admin@123', 'unreachable')
        self.assertTrue(ok)
        self.assertIn('Local password', source)

    def test_a_domain_login_wins_and_needs_no_database_password(self):
        c = self.conn()
        try:
            c.execute("INSERT OR IGNORE INTO users (employee_id, name, email, department_id, designation, role_id) VALUES ('DOM777', 'Domain Person', 'dom777@example.com', 1, 'Staff', (SELECT id FROM roles WHERE name = 'EMPLOYEE'))")
            c.commit()
        finally:
            c.close()
        profile = {'name': 'Domain Person', 'email': 'dom777@example.com', 'location': 'Powai', 'domain': 'ltdic'}
        ok, user, source, _ = self.sign_in('DOM777', 'whatever-the-domain-accepts', 'ok', profile)
        self.assertTrue(ok)
        self.assertIn('Domain login', source)

    def test_a_person_without_a_database_password_cannot_use_the_fallback(self):
        c = self.conn()
        try:
            c.execute("INSERT OR IGNORE INTO users (employee_id, name, email, department_id, designation, role_id) VALUES ('DOM778', 'Domain Only', 'dom778@example.com', 1, 'Staff', (SELECT id FROM roles WHERE name = 'EMPLOYEE'))")
            c.commit()
        finally:
            c.close()
        ok, _, _, _ = self.sign_in('DOM778', 'anything', 'bad_credentials')
        self.assertFalse(ok)

    def test_a_ps_number_that_is_nowhere_is_refused(self):
        for status in ('bad_credentials', 'unreachable'):
            ok, _, _, _ = self.sign_in('NOBODY1', 'Admin@123', status)
            self.assertFalse(ok, status)

    # ------------------------------------------------------------------ first domain login creates the account
    def test_a_person_the_domain_accepts_gets_an_account_without_an_admin(self):
        profile = {'name': 'SHARMA, ANITA', 'email': 'anita.sharma@larsentoubro.com', 'location': 'Talegaon', 'domain': 'ltdic'}
        ok, user, source, _ = self.sign_in('NEWDOM1', 'whatever-the-domain-accepts', 'ok', profile)
        self.assertTrue(ok, user)
        self.assertEqual(user['employee_id'], 'NEWDOM1')
        self.assertEqual(user['role_name'], 'EMPLOYEE')
        self.assertEqual(user['name'], 'Anita Sharma')
        self.assertEqual(user['email'], 'anita.sharma@larsentoubro.com')
        self.assertFalse(user['profile_completed'], 'the first-login profile step still follows')
        self.assertIn('Domain login', source)
        ok2, user2, _, _ = self.sign_in('NEWDOM1', 'whatever-the-domain-accepts', 'ok', profile)
        self.assertTrue(ok2)
        self.assertEqual(user2['id'], user['id'], 'the second login finds the same account')

    def test_a_wrong_domain_password_creates_nothing(self):
        ok, _, _, _ = self.sign_in('NEWDOM2', 'bad', 'bad_credentials')
        self.assertFalse(ok)
        c = self.conn()
        try:
            self.assertIsNone(c.execute("SELECT 1 FROM users WHERE employee_id = 'NEWDOM2'").fetchone())
        finally:
            c.close()

    def test_automatic_creation_can_be_switched_off(self):
        with mock.patch.dict(os.environ, {'AUTO_CREATE_DOMAIN_USERS': 'false'}):
            ok, message, _, _ = self.sign_in('NEWDOM3', 'x', 'ok', {'name': 'Some One', 'email': 'some.one@larsentoubro.com', 'domain': 'ltdic'})
        self.assertFalse(ok)
        self.assertIn('not registered', message)

    def test_a_person_an_admin_deactivated_is_not_re_created(self):
        c = self.conn()
        try:
            c.execute("INSERT OR IGNORE INTO users (employee_id, name, email, department_id, designation, role_id, is_active) VALUES ('OFF001', 'Left Company', 'off001@example.com', 1, 'Staff', (SELECT id FROM roles WHERE name = 'EMPLOYEE'), 0)")
            c.commit()
        finally:
            c.close()
        ok, _, _, _ = self.sign_in('OFF001', 'x', 'ok', {'name': 'Left Company', 'email': 'off001@example.com', 'domain': 'ltdic'})
        self.assertFalse(ok)

    def test_an_email_already_in_use_does_not_block_the_new_account(self):
        profile = {'name': 'Dup Mail', 'email': 'prod.admin.dup@larsentoubro.com', 'domain': 'ltdic'}
        self.assertTrue(self.sign_in('DUPA1', 'x', 'ok', profile)[0])
        ok, user, _, _ = self.sign_in('DUPB1', 'x', 'ok', profile)
        self.assertTrue(ok)
        self.assertEqual(user['email'], 'dupb1@larsentoubro.com')

    def test_demo_people_do_not_exist_in_a_production_database(self):
        for ps in ('EMP101', 'SADM001', 'MGR301'):
            ok, _, _, _ = self.sign_in(ps, 'x', 'bad_credentials')
            self.assertFalse(ok, ps)


if __name__ == '__main__':
    unittest.main()
