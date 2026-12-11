"""
Booking rules asked for by the business, tested through the real server:

  * a guest category "Other than Customers" that counts in the total
  * Almond & Cashew: customers only, and the number of bowls is fixed by the room (Godavari 4, Yamuna 12, Ganga 10)
  * beverages served more than once: every serving has its own time, and its own quota
  * an e-mail to the shop round team (To / Cc from the settings) when a booking asks for a shop round
  * stationery: the "required by" date is the day of the request + 10 days; the requirements can be downloaded
  * feedback sent from My Requests is linked to that request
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
from datetime import date, timedelta
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_TMP = tempfile.mkdtemp(prefix='rules_test_')
os.environ['ADMIN_PORTAL_DB'] = os.path.join(_TMP, 'portal.db')
os.environ['MODE'] = 'development'
sys.path.insert(0, ROOT)

from portal import db        # noqa: E402
from portal import server    # noqa: E402

PORT = 5097


class Client:
    def __init__(self):
        self.cookie = None
        self.csrf = None

    def request(self, method, path, body=None):
        conn = http.client.HTTPConnection('127.0.0.1', PORT, timeout=15)
        h = {'Accept': 'application/json'}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            h['Content-Type'] = 'application/json'
        if self.cookie:
            h['Cookie'] = self.cookie
        if self.csrf:
            h['X-CSRF-Token'] = self.csrf
        conn.request(method, path, body=data, headers=h)
        resp = conn.getresponse()
        payload = resp.read()
        headers = {k.lower(): v for k, v in resp.getheaders()}
        for k, v in resp.getheaders():
            if k.lower() == 'set-cookie' and v.startswith('portal_session='):
                self.cookie = v.split(';')[0]
        conn.close()
        try:
            parsed = json.loads(payload.decode()) if payload else {}
        except ValueError:
            parsed = payload
        if isinstance(parsed, dict) and parsed.get('csrf_token'):
            self.csrf = parsed['csrf_token']
        return resp.status, parsed, headers

    def get(self, path):
        return self.request('GET', path)

    def post(self, path, body=None):
        return self.request('POST', path, body if body is not None else {})

    def put(self, path, body=None):
        return self.request('PUT', path, body if body is not None else {})


def as_user(ps):
    c = Client()
    st, d, _ = c.request('POST', '/api/auth/login', {'employee_id': ps, 'password': 'x'})
    assert st == 200, (ps, st, d)
    return c


class BookingRuleTests(unittest.TestCase):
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
        self.slot = getattr(BookingRuleTests, '_slot', 0)
        BookingRuleTests._slot = self.slot + 1

    # ------------------------------------------------------------------ helpers
    def rooms(self):
        conn = db.get_db()
        rows = {r['room_name']: dict(r) for r in conn.execute("SELECT * FROM conference_rooms").fetchall()}
        conn.close()
        return rows

    def booking(self, room='Ganga', day=None, hour=None, **extra):
        """A conference booking body; every test gets its own day so the rooms never clash."""
        day = day or (date.today() + timedelta(days=10 + self.slot)).isoformat()
        hour = 9 if hour is None else hour
        body = {
            'request_type': 'CONFERENCE_ROOM', 'meeting_title': 'Rules test', 'project_code': 'RULES-1',
            'request_date': day, 'start_time': f'{hour:02d}:00', 'end_time': f'{hour + 2:02d}:00',
            'location': room, 'conference_room_id': self.rooms()[room]['id'],
            'internal_attendees': 4, 'customer_attendees': 0, 'visitor_attendees': 0, 'foreign_national_attendees': 0,
            'services': [], 'food_arrangements': [], 'additional_requirements': {},
        }
        body.update(extra)
        return body

    def create(self, client, body):
        st, d, _ = client.post('/api/requests', body)
        return st, d

    def detail(self, client, request_id):
        st, d, _ = client.get(f'/api/requests/{request_id}')
        self.assertEqual(st, 200, d)
        return d['request']

    # ------------------------------------------------------------------ who a request mail goes to
    def test_submitting_and_approving_a_request_mails_the_admins_and_the_requester(self):
        def outbox(request_id):
            conn = db.get_db()
            rows = [dict(r) for r in conn.execute("SELECT * FROM mail_outbox WHERE request_id = ? ORDER BY id", (request_id,))]
            conn.close()
            return rows

        conn = db.get_db()
        requester = conn.execute("SELECT email FROM users WHERE employee_id = 'EMP101'").fetchone()['email']
        conn.close()
        admins_to = server.email_service.DEFAULT_ADMIN_TO
        admins_cc = server.email_service.DEFAULT_ADMIN_CC
        # port 9 on this machine: nothing is sent, the letters only wait in the outbox
        with mock.patch.dict(os.environ, {'SMTP_ENABLED': 'true', 'SMTP_HOST': '127.0.0.1', 'SMTP_PORT': '9',
                                          'MAIL_REDIRECT_TO': ''}):
            client = as_user('EMP101')
            st, d = self.create(client, self.booking())
            self.assertEqual(st, 201, d)
            request_id = d['request_id']
            submitted = outbox(request_id)
            self.assertEqual(len(submitted), 1, 'one letter, not an acknowledgement and an alert')
            self.assertEqual(submitted[0]['to_addr'].split(', '), list(admins_to))
            self.assertEqual(submitted[0]['cc_addr'].split(', '), [requester] + list(admins_cc))

            st, d, _ = as_user('MGR301').post(f'/api/requests/{request_id}/action', {'action': 'APPROVE'})
            self.assertEqual(st, 200, d)
            approved = outbox(request_id)[-1]
            self.assertEqual(approved['to_addr'], requester)
            self.assertEqual(approved['cc_addr'].split(', '), list(admins_to) + list(admins_cc))

    # ------------------------------------------------------------------ Other than Customers
    def test_other_than_customers_counts_in_the_total(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.booking(internal_attendees=4, customer_attendees=1, visitor_attendees=2, other_attendees=3))
        self.assertEqual(st, 201, d)
        booking = self.detail(c, d['request_id'])['conference_booking']
        self.assertEqual(booking['other_attendees'], 3)
        self.assertEqual(booking['total_attendees'], 10, "4 + 1 + 2 + 3")

    def test_pantry_request_keeps_the_other_guests_too(self):
        c = as_user('EMP101')
        st, d = self.create(c, {
            'request_type': 'PANTRY', 'meeting_title': 'Pantry rules', 'project_code': 'RULES-2',
            'request_date': (date.today() + timedelta(days=30 + self.slot)).isoformat(), 'start_time': '10:00', 'end_time': '11:00',
            'location': 'Boardroom', 'internal_attendees': 3, 'customer_attendees': 0, 'visitor_attendees': 1, 'other_attendees': 2,
            'pantry_services': [{'service_type': 'COOKIES', 'quantity': 3}]})
        self.assertEqual(st, 201, d)
        pantry = self.detail(c, d['request_id'])['pantry_request']
        self.assertEqual((pantry['other_attendees'], pantry['total_attendees']), (2, 6))

    # ------------------------------------------------------------------ Pantry service hours 08:30-17:30
    def pantry(self, start, end, **extra):
        body = {
            'request_type': 'PANTRY', 'meeting_title': 'Pantry hours', 'project_code': 'RULES-3',
            'request_date': (date.today() + timedelta(days=30 + self.slot)).isoformat(),
            'start_time': start, 'end_time': end, 'location': 'Boardroom', 'internal_attendees': 3,
            'pantry_services': [{'service_type': 'COOKIES', 'quantity': 3}]}
        body.update(extra)
        return body

    def test_pantry_is_open_from_half_past_eight_to_half_past_five(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.pantry('08:30', '17:30', tea_serving_time='17:30'))
        self.assertEqual(st, 201, d)
        for start, end, tea in (('08:00', '10:00', None), ('16:00', '18:00', None), ('22:00', '23:30', None),
                                ('00:15', '02:00', None), ('10:00', '11:00', '07:45'), ('10:00', '11:00', '19:00')):
            extra = {'tea_serving_time': tea} if tea else {}
            st, d = self.create(c, self.pantry(start, end, **extra))
            self.assertEqual(st, 400, (start, end, tea, d))
            self.assertIn('8:30 AM and 5:30 PM', d.get('error', '') + d.get('message', ''), d)

    def test_editing_a_pantry_request_keeps_the_service_hours(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.pantry('10:00', '11:00'))
        self.assertEqual(st, 201, d)
        st, d2, _ = c.put(f"/api/requests/{d['request_id']}", self.pantry('17:00', '19:00'))
        self.assertEqual(st, 400, d2)
        st, d2, _ = c.put(f"/api/requests/{d['request_id']}", self.pantry('09:00', '17:00'))
        self.assertEqual(st, 200, d2)
        self.assertEqual(self.detail(c, d['request_id'])['end_time'], '17:00')

    # ------------------------------------------------------------------ Almond & Cashew by room
    def test_cashew_bowls_are_fixed_by_the_room(self):
        rooms = self.rooms()
        self.assertEqual({n: rooms[n]['cashew_bowls'] for n in ('Godavari', 'Yamuna', 'Ganga')},
                         {'Godavari': 4, 'Yamuna': 12, 'Ganga': 10})
        c = as_user('EMP101')
        for name, bowls in (('Godavari', 4), ('Yamuna', 12), ('Ganga', 10)):
            st, d = self.create(c, self.booking(room=name, customer_attendees=2,
                                                services=[{'service_type': 'DRY_FRUITS', 'quantity': 99}]))
            self.assertEqual(st, 201, d)
            services = self.detail(c, d['request_id'])['conference_services']
            self.assertEqual([(s['service_type'], s['quantity']) for s in services], [('DRY_FRUITS', bowls)], name)

    def test_cashew_needs_customers(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.booking(room='Yamuna', customer_attendees=0, visitor_attendees=2,
                                            services=[{'service_type': 'DRY_FRUITS', 'quantity': 12}]))
        self.assertEqual(st, 201, d)
        self.assertEqual(self.detail(c, d['request_id'])['conference_services'], [])

    def test_changing_the_room_changes_the_bowls(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.booking(room='Ganga', customer_attendees=2, services=[{'service_type': 'DRY_FRUITS', 'quantity': 10}]))
        self.assertEqual(st, 201, d)
        rid = d['request_id']
        edit = self.booking(room='Godavari', day=self.detail(c, rid)['request_date'], hour=13, customer_attendees=2,
                            services=[{'service_type': 'DRY_FRUITS', 'quantity': 10}])
        st, d, _ = c.put(f'/api/requests/{rid}', edit)
        self.assertEqual(st, 200, d)
        self.assertEqual([s['quantity'] for s in self.detail(c, rid)['conference_services']], [4])

    # ------------------------------------------------------------------ beverage servings
    def test_beverages_can_be_served_more_than_once(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.booking(internal_attendees=6, services=[
            {'service_type': 'TEA_COFFEE', 'quantity': 6, 'serving_no': 1, 'serve_time': '09:30'},
            {'service_type': 'TEA_COFFEE', 'quantity': 4, 'serving_no': 2, 'serve_time': '10:45'},
            {'service_type': 'MILK_COFFEE', 'quantity': 2, 'serving_no': 2, 'serve_time': '10:45'},
            {'service_type': 'COOKIES', 'quantity': 6}]))
        self.assertEqual(st, 201, d)
        rows = {(s['service_type'], s['serving_no']): s for s in self.detail(c, d['request_id'])['conference_services']}
        self.assertEqual(rows[('TEA_COFFEE', 1)]['serve_time'], '09:30')
        self.assertEqual((rows[('TEA_COFFEE', 2)]['quantity'], rows[('TEA_COFFEE', 2)]['serve_time']), (4, '10:45'))
        self.assertEqual(rows[('MILK_COFFEE', 2)]['quantity'], 2)
        self.assertIsNone(rows[('COOKIES', 1)]['serve_time'], "snacks are not tied to a serving")

    def test_each_serving_has_its_own_quota(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.booking(internal_attendees=5, services=[
            {'service_type': 'TEA_COFFEE', 'quantity': 3, 'serving_no': 1, 'serve_time': '09:30'},
            {'service_type': 'MILK_COFFEE', 'quantity': 3, 'serving_no': 1, 'serve_time': '09:30'}]))
        self.assertEqual(st, 400, "6 beverages for 5 people in ONE serving")
        self.assertIn('cannot exceed', d['error'])
        st, d = self.create(c, self.booking(internal_attendees=5, services=[
            {'service_type': 'TEA_COFFEE', 'quantity': 5, 'serving_no': 1, 'serve_time': '09:30'},
            {'service_type': 'TEA_COFFEE', 'quantity': 5, 'serving_no': 2, 'serve_time': '10:30'}]))
        self.assertEqual(st, 201, "5 + 5 over two servings is fine: the limit is per serving")

    def test_an_additional_serving_needs_a_time_and_a_valid_number(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.booking(services=[{'service_type': 'TEA_COFFEE', 'quantity': 2, 'serving_no': 2}]))
        self.assertEqual(st, 400)
        self.assertIn('time', d['error'].lower())
        st, d = self.create(c, self.booking(services=[{'service_type': 'TEA_COFFEE', 'quantity': 2, 'serving_no': 2, 'serve_time': '25:99'}]))
        self.assertEqual(st, 400)
        st, d = self.create(c, self.booking(services=[{'service_type': 'TEA_COFFEE', 'quantity': 2, 'serving_no': 9, 'serve_time': '10:00'}]))
        self.assertEqual(st, 400)

    def test_the_main_serving_defaults_to_the_meeting_start(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.booking(hour=11, services=[{'service_type': 'TEA_COFFEE', 'quantity': 2}]))
        self.assertEqual(st, 201, d)
        self.assertEqual(self.detail(c, d['request_id'])['conference_services'][0]['serve_time'], '11:00')

    # ------------------------------------------------------------------ shop round e-mail
    def shop_mails(self):
        conn = db.get_db()
        rows = [dict(r) for r in conn.execute("SELECT * FROM email_logs WHERE subject LIKE '[Shop Round]%' ORDER BY id").fetchall()]
        conn.close()
        return rows

    def test_shop_round_mail_goes_to_the_configured_people(self):
        as_user('MGR301').put('/api/settings/it-notification', {'shop_round_to': [], 'shop_round_cc': []})     # start unconfigured
        c = as_user('EMP101')
        before = len(self.shop_mails())
        st, d = self.create(c, self.booking(additional_requirements={'shop_round': ['AIT-1']}))
        self.assertEqual(st, 201, d)
        self.assertEqual(len(self.shop_mails()), before, "nothing is sent until To addresses are configured")

        admin = as_user('MGR301')
        st, d, _ = admin.put('/api/settings/it-notification', {
            'shop_round_to': ['shop.head@example.com'], 'shop_round_cc': 'security@example.com; admin.head@example.com'})
        self.assertEqual(st, 200, d)
        self.assertEqual(d['config']['shop_round_cc'], ['security@example.com', 'admin.head@example.com'])

        st, d = self.create(c, self.booking(hour=12, additional_requirements={'shop_round': ['AIT-1', 'Electronics Shop']}))
        self.assertEqual(st, 201, d)
        mails = self.shop_mails()
        self.assertEqual(len(mails), before + 1)
        self.assertIn('shop.head@example.com', mails[-1]['recipient_emails'])
        self.assertIn('Cc: security@example.com, admin.head@example.com', mails[-1]['recipient_emails'])
        self.assertIn('AIT-1, Electronics Shop', mails[-1]['body_text'])

        st, d = self.create(c, self.booking(hour=14, additional_requirements={'shop_round': 'None'}))
        self.assertEqual(st, 201, d)
        st, d = self.create(c, self.booking(hour=16, is_draft=True, additional_requirements={'shop_round': ['AIT-1']}))
        self.assertEqual(len(self.shop_mails()), before + 1, "no mail without a shop round, and none for a draft")

    def test_adding_a_shop_round_when_editing_sends_the_mail(self):
        admin = as_user('MGR301')
        admin.put('/api/settings/it-notification', {'shop_round_to': ['shop.head@example.com'], 'shop_round_cc': []})
        c = as_user('EMP101')
        st, d = self.create(c, self.booking(hour=10, additional_requirements={'shop_round': 'None'}))
        self.assertEqual(st, 201, d)
        rid = d['request_id']
        before = len(self.shop_mails())
        edit = self.booking(day=self.detail(c, rid)['request_date'], hour=10, additional_requirements={'shop_round': ['AIT-3']})
        st, d, _ = c.put(f'/api/requests/{rid}', edit)
        self.assertEqual(st, 200, d)
        self.assertEqual(len(self.shop_mails()), before + 1)
        st, d, _ = c.put(f'/api/requests/{rid}', edit)
        self.assertEqual(len(self.shop_mails()), before + 1, "saving again with the same shop round does not mail again")

    # ------------------------------------------------------------------ IT support mail (sound system / PA audio)
    IT_PEOPLE = ('G.udaykiran@larsentoubro.com', 'Talegaon.helpdesk@larsentoubro.com')

    def it_mails(self, request_id=None):
        conn = db.get_db()
        sql = "SELECT * FROM email_logs WHERE subject LIKE '[IT Sound System%'"
        rows = conn.execute(sql + (" AND request_id = ?" if request_id else "") + " ORDER BY id",
                            (request_id,) if request_id else ()).fetchall()
        conn.close()
        return [dict(r) for r in rows]

    def flag_off(self, hour=9, pa=True, **extra):
        body = {'request_type': 'FLAG_OFF', 'meeting_title': 'Dispatch flag off', 'project_code': 'RULES-FO',
                'request_date': (date.today() + timedelta(days=40 + self.slot)).isoformat(),
                'start_time': f'{hour:02d}:00', 'end_time': f'{hour + 1:02d}:00', 'location': 'Flag off near Fountain',
                'attendee_count': 30, 'flag_off_services': {'garland_count': 2},
                'flag_off_it_support': {'pa_system_required': pa, 'speaker_count': 4 if pa else 0,
                                        'microphone_count': 2 if pa else 0, 'other_equipment': 'PA Sound System & Podium' if pa else 'None'}}
        body.update(extra)
        return body

    def test_it_mails_go_to_uday_and_the_talegaon_helpdesk(self):
        from portal import email_service
        conn = db.get_db()
        self.assertEqual(email_service.get_recipient_emails(conn), list(self.IT_PEOPLE))
        conn.close()
        c = as_user('EMP101')
        st, d = self.create(c, self.booking(additional_requirements={'it_sound_system_required': True}))
        self.assertEqual(st, 201, d)
        mails = self.it_mails(d['request_id'])
        self.assertEqual(len(mails), 1)
        self.assertTrue(mails[0]['subject'].startswith('[IT Sound System Action Required]'), mails[0]['subject'])
        for addr in self.IT_PEOPLE:
            self.assertIn(addr, mails[0]['recipient_emails'])
        self.assertNotIn('Cc:', mails[0]['recipient_emails'])

    def test_only_requests_needing_it_reach_the_it_team(self):
        c = as_user('EMP101')
        before = len(self.it_mails())
        for body in (self.booking(hour=9),                                                              # no IT
                     self.booking(hour=12, is_draft=True, additional_requirements={'it_sound_system_required': True}),
                     self.flag_off(pa=False),
                     {'request_type': 'PANTRY', 'meeting_title': 'Tea', 'project_code': 'P', 'start_time': '10:00',
                      'end_time': '11:00', 'request_date': (date.today() + timedelta(days=50)).isoformat(),
                      'location': 'Boardroom', 'internal_attendees': 2}):
            st, d = self.create(c, body)
            self.assertEqual(st, 201, d)
        self.assertEqual(len(self.it_mails()), before, "no IT mail without an IT requirement, and none for a draft")

    def test_a_flag_off_with_pa_system_mails_the_it_team(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.flag_off())
        self.assertEqual(st, 201, d)
        mails = self.it_mails(d['request_id'])
        self.assertEqual(len(mails), 1)
        self.assertIn('A flag-off ceremony has been submitted', mails[0]['body_text'])
        self.assertIn('4 speakers, 2 microphones', mails[0]['body_text'])
        self.assertIn('Flag off near Fountain', mails[0]['subject'])

    def test_it_is_told_when_the_booking_changes_or_is_cancelled(self):
        c = as_user('EMP101')
        body = self.booking(hour=9, additional_requirements={'it_sound_system_required': True})
        st, d = self.create(c, body)
        self.assertEqual(st, 201, d)
        rid = d['request_id']
        self.assertEqual(len(self.it_mails(rid)), 1)
        # an edit that changes nothing for IT sends nothing
        st, d2, _ = c.put(f'/api/requests/{rid}', dict(body, meeting_title='Same time, new title'))
        self.assertEqual(st, 200, d2)
        self.assertEqual(len(self.it_mails(rid)), 1)
        # a new time: IT gets the changed details
        st, d2, _ = c.put(f'/api/requests/{rid}', dict(body, start_time='13:00', end_time='15:00'))
        self.assertEqual(st, 200, d2)
        mails = self.it_mails(rid)
        self.assertEqual(len(mails), 2)
        self.assertTrue(mails[-1]['subject'].startswith('[IT Sound System - Booking Changed]'), mails[-1]['subject'])
        self.assertIn('13:00', mails[-1]['subject'])
        # cancelled: IT is told no setup is needed
        st, d2, _ = c.post(f'/api/requests/{rid}/action', {'action': 'CANCEL', 'reason': 'Not needed'})
        self.assertEqual(st, 200, d2)
        mails = self.it_mails(rid)
        self.assertEqual(len(mails), 3)
        self.assertTrue(mails[-1]['subject'].startswith('[IT Sound System - Not Needed Any More]'), mails[-1]['subject'])

    def test_turning_the_sound_system_on_or_off_when_editing(self):
        c = as_user('EMP101')
        body = self.booking(hour=11)
        st, d = self.create(c, body)
        self.assertEqual(st, 201, d)
        rid = d['request_id']
        self.assertEqual(self.it_mails(rid), [])
        on = dict(body, additional_requirements={'it_sound_system_required': True})
        st, d2, _ = c.put(f'/api/requests/{rid}', on)
        self.assertEqual(st, 200, d2)
        self.assertTrue(self.it_mails(rid)[-1]['subject'].startswith('[IT Sound System Action Required]'))
        st, d2, _ = c.put(f'/api/requests/{rid}', dict(body, additional_requirements={'it_sound_system_required': False}))
        self.assertEqual(st, 200, d2)
        mails = self.it_mails(rid)
        self.assertEqual(len(mails), 2)
        self.assertTrue(mails[-1]['subject'].startswith('[IT Sound System - Not Needed Any More]'))

    def test_a_rejected_flag_off_tells_it_too(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.flag_off(hour=14))
        self.assertEqual(st, 201, d)
        rid = d['request_id']
        st, d2, _ = as_user('MGR301').post(f'/api/requests/{rid}/action', {'action': 'REJECT', 'reason': 'Date clash'})
        self.assertEqual(st, 200, d2)
        mails = self.it_mails(rid)
        self.assertEqual(len(mails), 2)
        self.assertIn('cancelled, or no longer needs it', mails[-1]['body_text'])

    def test_the_old_sample_it_addresses_are_replaced_but_an_admins_list_is_kept(self):
        from portal import email_service
        conn = db.get_db()
        try:
            cfg = email_service._stored_notification_config(conn)
            email_service.update_it_notification_config(conn, dict(cfg, emails=['it-admin@lntpes.com', 'sound-lead@lntpes.com']))
            email_service.init_email_tables(conn)
            self.assertEqual(email_service.get_recipient_emails(conn), list(self.IT_PEOPLE))
            email_service.update_it_notification_config(conn, dict(cfg, emails=['someone.else@larsentoubro.com']))
            email_service.init_email_tables(conn)
            self.assertEqual(email_service.get_recipient_emails(conn), ['someone.else@larsentoubro.com'])
        finally:
            email_service.update_it_notification_config(conn, dict(cfg, emails=list(self.IT_PEOPLE)))
            conn.close()

    # ------------------------------------------------------------------ stationery
    def stationery_request(self, client, **extra):
        st, items, _ = client.get('/api/stationery/items')
        body = {'project_debit_code': 'RULES-STN', 'delivery_location': 'Powai',
                'items': [{'stationery_item_id': items['items'][0]['id'], 'requested_qty': 2}]}
        body.update(extra)
        st, d, _ = client.post('/api/stationery/requirements', body)
        self.assertEqual(st, 201, d)
        return d['requirement_id']

    def test_stationery_is_needed_ten_days_after_the_request(self):
        c = as_user('EMP101')
        rid = self.stationery_request(c, required_by_date='2031-01-01')       # whatever the screen sends is ignored
        st, d, _ = c.get(f'/api/stationery/requirements/{rid}')
        req = d['requirement']
        self.assertEqual(req['required_by_date'], (date.today() + timedelta(days=10)).isoformat())
        st, d, _ = c.get('/api/stationery/requirements?my_only=1')
        self.assertTrue(all(r['required_by_date'] for r in d['requirements']))

    def test_older_requirements_without_the_date_get_it_worked_out(self):
        conn = db.get_db()
        conn.execute("UPDATE stationery_requirements SET required_by_date = NULL")
        conn.commit()
        conn.close()
        c = as_user('EMP101')
        rid = self.stationery_request(c)
        conn = db.get_db()
        conn.execute("UPDATE stationery_requirements SET required_by_date = NULL, request_date = '2026-01-05' WHERE id = ?", (rid,))
        conn.commit()
        conn.close()
        st, d, _ = c.get(f'/api/stationery/requirements/{rid}')
        self.assertEqual(d['requirement']['required_by_date'], '2026-01-15')

    def test_stationery_download_is_for_administrators(self):
        c = as_user('EMP101')
        self.stationery_request(c)
        st, d, _ = c.get('/api/stationery/export')
        self.assertEqual(st, 403)
        admin = as_user('ADM201')
        st, payload, headers = admin.get('/api/stationery/export?status=ALL&search=RULES-STN')
        self.assertEqual(st, 200)
        self.assertIn('spreadsheetml', headers['content-type'])
        self.assertIn('attachment', headers['content-disposition'])
        self.assertTrue(payload.startswith(b'PK'), "an .xlsx file")
        import io
        import openpyxl
        wb = openpyxl.load_workbook(io.BytesIO(payload))
        self.assertEqual(wb.sheetnames, ['Items', 'Requirements'])
        header = [cell.value for cell in wb['Items'][1]]
        for column in ('Requirement No', 'Item', 'Requested Qty', 'Approved Qty', 'Issued Qty', 'Project / Debit Code', 'Required By'):
            self.assertIn(column, header)
        self.assertGreaterEqual(wb['Items'].max_row, 2)
        self.assertEqual(wb['Items'].cell(row=2, column=header.index('Project / Debit Code') + 1).value, 'RULES-STN')

    # ------------------------------------------------------------------ feedback linked to a request
    def test_feedback_is_linked_to_the_request(self):
        owner = as_user('EMP101')
        other = as_user('EMP102')
        st, d = self.create(owner, self.booking(hour=15))
        self.assertEqual(st, 201, d)
        rid = d['request_id']
        self.assertIsNone(self.detail(owner, rid)['my_feedback'])

        st, d, _ = other.post('/api/feedback', {'request_id': rid, 'rating': 4, 'category': 'praise', 'subject': 's',
                                                'message': 'Not my request at all'})
        self.assertEqual(st, 404, "feedback can only be given on your own request")

        st, d, _ = owner.post('/api/feedback', {'request_id': rid, 'rating': 5, 'category': 'praise',
                                                'subject': 'Feedback on it', 'message': 'The room was ready on time.'})
        self.assertEqual(st, 200, d)
        mine = self.detail(owner, rid)['my_feedback']
        self.assertEqual((mine['rating'], mine['message']), (5, 'The room was ready on time.'))
        self.assertEqual(mine['reference_no'], d['reference_no'])

        st, d, _ = owner.post('/api/feedback', {'request_id': rid, 'rating': 1, 'category': 'problem',
                                                'subject': 'Again', 'message': 'Sending a second one for it.'})
        self.assertEqual(st, 409, "one message per request")

        self.assertNotIn('my_feedback', self.detail(as_user('MGR301'), rid), "the admin view of a request is not the owner's")

        inbox = as_user('MGR301').get('/api/feedback')[1]['feedback']
        linked = [f for f in inbox if f.get('request_id') == rid]
        self.assertEqual(len(linked), 1)
        self.assertTrue(linked[0]['request_number'])
        self.assertEqual(linked[0]['area'], 'conference', "the area follows the request type")
        found = as_user('MGR301').get('/api/feedback?q=' + linked[0]['request_number'])[1]['feedback']
        self.assertEqual([f['id'] for f in found], [linked[0]['id']], "the inbox can be searched by request number")

    def test_a_draft_cannot_be_given_feedback(self):
        c = as_user('EMP101')
        st, d = self.create(c, self.booking(hour=17, is_draft=True))
        self.assertEqual(st, 201, d)
        st, d, _ = c.post('/api/feedback', {'request_id': d['request_id'], 'rating': 3, 'category': 'other',
                                            'subject': 's', 'message': 'It is only a draft so far.'})
        self.assertEqual(st, 400)


if __name__ == '__main__':
    unittest.main()
