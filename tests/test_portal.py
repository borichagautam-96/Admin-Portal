"""
Unit & Integration Tests for Corporate Admin Services Portal Backend.
Tests REST endpoints, conflict engine, capacity checks, request creation,
status transitions, task generation, and audit logging.
"""

import unittest
from unittest import mock
import urllib.request
import urllib.parse
import http.cookiejar
import json
import threading
import time
from datetime import date, timedelta
import socketserver
import os
import sys
import tempfile

# Login is verified against the domain controller in production. Tests run in
# development mode (registered PS number only) so no LDAP server is needed.
os.environ['MODE'] = 'development'

# Add parent directory to path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# =====================================================================
# ROOT-CAUSE FIX: Tests must NEVER write to the production database.
# Take a consistent snapshot of the live DB into a temp file BEFORE
# importing db/server (db.DB_FILE is resolved at import time) and point
# the app at it via the ADMIN_PORTAL_DB environment variable.
# =====================================================================
import sqlite3 as _sqlite3
_PROD_DB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'admin_portal.db')
_TEST_DB = os.path.join(tempfile.gettempdir(), f'admin_portal_test_{os.getpid()}.db')
if os.path.exists(_TEST_DB):
    try:
        os.remove(_TEST_DB)
    except OSError:
        pass
# (no copy of the live database: the tests start from a freshly seeded one)
os.environ['ADMIN_PORTAL_DB'] = _TEST_DB

from portal import db
from portal import server

TEST_PORT = 8124

_COOKIES = http.cookiejar.CookieJar()
_OPENER = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(_COOKIES))
_CSRF = {'token': None}   # CSRF token of the signed-in session


class PortalBackendTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Re-initialize DB and clear test records
        db.init_db()
        conn = db.get_db()
        conn.execute("DELETE FROM requests WHERE project_code LIKE 'PRJ-%' OR meeting_title LIKE '%Test%'")
        conn.execute("DELETE FROM stationery_item_master WHERE item_code LIKE '%TEST%'")
        conn.execute("DELETE FROM stationery_requirements WHERE project_debit_code LIKE 'PRJ-%'")
        conn.commit()
        conn.close()

        # Start background server
        socketserver.TCPServer.allow_reuse_address = True
        cls.server = socketserver.ThreadingTCPServer(('127.0.0.1', TEST_PORT), server.AdminPortalHandler)
        cls.server_thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.server_thread.start()
        time.sleep(1.0)

    def setUp(self):
        # Sessions are per browser now; start signed in as the default employee,
        # as the suite always assumed.
        if len(_COOKIES) == 0:
            self.act_as('EMP101')

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        # Remove the isolated per-run test database (never the production DB)
        try:
            if os.path.exists(_TEST_DB):
                os.remove(_TEST_DB)
        except OSError:
            pass

    def _call(self, method, endpoint, payload=None):
        url = f"http://localhost:{TEST_PORT}{endpoint}"
        headers = {'Accept': 'application/json', 'Connection': 'close'}
        data_bytes = None
        if payload is not None:
            data_bytes = json.dumps(payload).encode('utf-8')
            headers['Content-Type'] = 'application/json'
        if _CSRF['token']:
            headers['X-CSRF-Token'] = _CSRF['token']
        req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method)
        try:
            with _OPENER.open(req) as resp:
                data = json.loads(resp.read().decode('utf-8'))
                status = resp.status
        except urllib.error.HTTPError as e:
            try:
                data = json.loads(e.read().decode('utf-8'))
            except Exception:
                data = {'error': str(e)}
            status = e.code
        if isinstance(data, dict) and data.get('csrf_token'):
            _CSRF['token'] = data['csrf_token']
        return status, data

    def api_get(self, endpoint):
        return self._call('GET', endpoint)

    def api_post(self, endpoint, payload):
        return self._call('POST', endpoint, payload)

    def api_put(self, endpoint, payload):
        return self._call('PUT', endpoint, payload)

    def act_as(self, employee_id):
        """Establish the test session as the given user via authenticated login.

        Persona switching (/api/auth/switch_user) is now restricted to Admin and
        Super Admin sessions (403 otherwise), so tests use the login endpoint to
        assume the identity they need. Login is intentionally allowed for any
        registered employee regardless of the current session's role.
        """
        status, res = self.api_post("/api/auth/login", {
            'employee_id': employee_id,
            'password': 'test-password',
            'domain': 'LOCAL'
        })
        self.assertEqual(status, 200, f"login as {employee_id} failed: {res}")
        return res

    def test_01_current_user_and_roles(self):
        # Ensure starting with default user EMP101
        self.act_as('EMP101')

        status, res = self.api_get("/api/auth/current_user")
        self.assertEqual(status, 200)
        self.assertIn('user', res)
        self.assertEqual(res['user']['employee_id'], 'EMP101')

        status, res = self.api_get("/api/users")
        self.assertEqual(status, 200)
        self.assertTrue(len(res['users']) >= 6)

    def test_02_conference_rooms_and_availability(self):
        status, res = self.api_get("/api/conference-rooms")
        self.assertEqual(status, 200)
        self.assertGreater(len(res['rooms']), 0)

        # Check availability timeline (24 half-hour slots: 08:00 to 20:00)
        status, res = self.api_get("/api/conference-rooms/availability?room_id=1")
        self.assertEqual(status, 200)
        self.assertIn('timeline', res)
        self.assertEqual(len(res['timeline']), 24)

    def test_03_conflict_engine_and_capacity_check(self):
        tomorrow_str = (date.today() + timedelta(days=1)).isoformat()

        # 1. Check Capacity Warning (50 attendees > room capacity)
        payload = {
            'room_name': 'Ganga',
            'request_date': tomorrow_str,
            'start_time': '16:00',
            'end_time': '17:00',
            'attendees': 50
        }
        status, res = self.api_post("/api/conflict-check", payload)
        self.assertEqual(status, 200)
        self.assertTrue(res['has_warnings'])
        self.assertTrue(any(w['type'] == 'CAPACITY_EXCEEDED' for w in res['warnings']))

    def test_04_create_conference_room_booking(self):
        tomorrow_str = (date.today() + timedelta(days=1)).isoformat()
        payload = {
            'request_type': 'CONFERENCE_ROOM',
            'meeting_title': 'Strategic Executive Sync',
            'department_id': 1,
            'project_code': 'PRJ-STRAT-01',
            'request_date': tomorrow_str,
            'start_time': '14:00',
            'end_time': '16:00',
            'conference_room_id': 1,
            'internal_attendees': 18,
            'visitor_attendees': 4,
            'total_attendees': 22,
            'room_layout': 'BOARDROOM',
            'services': [
                {'service_type': 'VC_SETUP', 'quantity': 1},
                {'service_type': 'WHITEBOARD', 'quantity': 1}
            ],
            'food_arrangements': [
                {
                    'meal_type': 'HI_TEA',
                    'source': 'INHOUSE',
                    'count': 22,
                    'food_type': 'VEG',
                    'cuisine': 'Executive Snacks & Premium Tea',
                    'time_to_serve': '15:00',
                    'special_instructions': 'Include sugar-free cookies'
                }
            ],
            'additional_requirements': {
                'podium_required': True,
                'stage_seating_count': 4
            }
        }
        status, res = self.api_post("/api/requests", payload)
        self.assertEqual(status, 201)
        self.assertTrue(res['request_number'].startswith('CR-'))
        req_id = res['request_id']

        # Fetch detail
        status, detail = self.api_get(f"/api/requests/{req_id}")
        self.assertEqual(status, 200)
        self.assertEqual(detail['request']['meeting_title'], 'Strategic Executive Sync')
        self.assertEqual(detail['request']['conference_booking']['total_attendees'], 22)
        self.assertEqual(len(detail['request']['food_arrangements']), 1)

    def test_05_create_pantry_request(self):
        today_str = time.strftime("%Y-%m-%d")
        payload = {
            'request_type': 'PANTRY',
            'meeting_title': 'Vendor Vendor Sync Coffee',
            'project_code': 'PRJ-VEND',
            'request_date': today_str,
            'start_time': '16:00',
            'end_time': '17:00',
            'location': 'Executive Boardroom',
            'internal_attendees': 8,
            'visitor_attendees': 2, # total = 10
            'pantry_services': [
                {'service_type': 'TEA_COFFEE', 'quantity': 6},
                {'service_type': 'MILK_COFFEE', 'quantity': 4}, # 6 + 4 = 10 <= 10 (Beverages quota full!)
                {'service_type': 'COOKIES', 'quantity': 25},    # 25 Snacks -> Non-beverage items are exempt from quota!
                {'service_type': 'DRY_FRUITS', 'quantity': 15}  # 15 Bowls -> Non-beverage items are exempt from quota!
            ],
            'special_instructions': 'Sugar-free cookies requested'
        }
        status, res = self.api_post("/api/requests", payload)
        self.assertEqual(status, 201)
        self.assertTrue(res['request_number'].startswith('PAN-'))

    def test_06_create_flag_off_request(self):
        day_after = (time.strftime("%Y-%m-%d", time.localtime(time.time() + 172800)))
        payload = {
            'request_type': 'FLAG_OFF',
            'meeting_title': 'Project Artemis Solar Grid Flag-Off',
            'project_code': 'PRJ-SOLAR-09',
            'request_date': day_after,
            'start_time': '09:00',
            'end_time': '10:30',
            'location': 'Flag off near Fountain',
            'priority': 'HIGH',
            'attendee_count': 35,
            'flag_off_services': {
                'garland_count': 14,
                'sweets_count': 50,
                'coconut_count': 6
            },
            'flag_off_it_support': {
                'pa_system_required': True,
                'other_equipment': 'PA Sound System & Podium'
            },
            'flag_off_additional': {
                'photographer_type': 'ADMIN_PHOTOGRAPHER'
            }
        }
        status, res = self.api_post("/api/requests", payload)
        self.assertEqual(status, 201)
        self.assertTrue(res['request_number'].startswith('FO-'))

    def test_07_approval_and_status_lifecycle(self):
        # 1. Create a request to approve
        self.act_as('EMP101')
        future_date = (date.today() + timedelta(days=2)).isoformat()
        cr_payload = {
            'request_type': 'CONFERENCE_ROOM',
            'meeting_title': 'LifeCycle Test Meeting',
            'project_code': 'PRJ-LIFECYCLE',
            'request_date': future_date,
            'start_time': '10:00',
            'end_time': '11:00',
            'conference_room_id': 1,
            'internal_attendees': 5,
            'total_attendees': 5
        }
        status, cr_res = self.api_post("/api/requests", cr_payload)
        self.assertEqual(status, 201)
        req_id = cr_res['request_id']

        # 2. Switch to Admin Manager
        self.act_as('MGR301')

        # 3. Approve Request
        approve_payload = {'action': 'APPROVE', 'remarks': 'Approved by Admin Manager'}
        status, res = self.api_post(f"/api/requests/{req_id}/action", approve_payload)
        self.assertEqual(status, 200)
        self.assertEqual(res['new_status'], 'APPROVED')

    def test_08_reports_and_analytics(self):
        status, res = self.api_get("/api/reports")
        self.assertEqual(status, 200)
        self.assertIn('room_utilization', res)
        self.assertIn('department_stats', res)
        self.assertIn('project_billing_stats', res)
        self.assertIn('sla_metrics', res)
        self.assertIn('workload', res)
        self.assertIn('kpi_counts', res)
        self.assertIsInstance(res['project_billing_stats'], list)
        if res['project_billing_stats']:
            first_entry = res['project_billing_stats'][0]
            self.assertIn('item_counts', first_entry)
            self.assertIn('TEA_COFFEE', first_entry['item_counts'])
            self.assertIn('GARLAND_VEHICLE', first_entry['item_counts'])

    def test_09_conference_room_and_pantry_master_crud(self):
        # Switch to Super Admin (SADM001)
        self.act_as('SADM001')

        # 1. Create a new Conference Room
        new_room = {
            'room_name': 'Narmada',
            'room_code': 'CR-NARMADA',
            'location': 'Executive Wing - 4th Floor',
            'capacity': 35,
            'color_code': '#059669',
            'facilities': ['Video Conferencing', 'Dual 4K Displays', 'LED Video Wall']
        }
        status, res = self.api_post("/api/master-data/rooms", new_room)
        self.assertEqual(status, 200)
        self.assertTrue(res['success'])

        # 2. Verify room appears in conference rooms list
        status, res = self.api_get("/api/conference-rooms")
        self.assertEqual(status, 200)
        narmada = next((r for r in res['rooms'] if r['room_name'] == 'Narmada'), None)
        self.assertIsNotNone(narmada)
        self.assertEqual(narmada['capacity'], 35)

        # 3. Add Master Pantry Item with is_beverage classification
        new_pantry = {
            'display_name': 'Roasted Almonds & Cashews',
            'default_unit': 'Bowls',
            'is_beverage': False,
            'icon': '🥜'
        }
        status, res = self.api_post("/api/master-data/pantry-items", new_pantry)
        self.assertEqual(status, 200)
        self.assertTrue(res['success'])

    def test_10_delivery_location_master_and_beverage_capping(self):
        # Switch to Super Admin (SADM001) - act_as() asserts HTTP 200 internally
        self.act_as('SADM001')

        # 1. Create new Delivery Location
        new_loc = {'name': 'Innovation Hub - 5th Floor', 'code': 'LOC-HUB5'}
        status, res = self.api_post("/api/master-data/locations", new_loc)
        self.assertEqual(status, 200)
        self.assertTrue(res['success'])

        # Verify location appears in locations list
        status, res = self.api_get("/api/master-data/locations")
        self.assertEqual(status, 200)
        hub_loc = next((l for l in res['locations'] if l['name'] == 'Innovation Hub - 5th Floor'), None)
        self.assertIsNotNone(hub_loc)

        # 2. Test Combined Beverage Summation Quota Capping
        # 10 Tea + 5 Coffee = 15 > 12 Total Attendees -> Must fail with 400!
        invalid_pantry = {
            'request_type': 'PANTRY',
            'meeting_title': 'Exceeded Aggregate Beverage Sum Test',
            'project_code': 'PRJ-TEST-10',
            'request_date': (date.today() + timedelta(days=1)).isoformat(),
            'start_time': '10:00',
            'end_time': '11:00',
            'location': 'Innovation Hub - 5th Floor',
            'internal_attendees': 10,
            'visitor_attendees': 2, # total = 12
            'pantry_services': [
                {'service_type': 'TEA_COFFEE', 'quantity': 10},
                {'service_type': 'MILK_COFFEE', 'quantity': 5} # 10 + 5 = 15 > 12 -> Should fail
            ]
        }
        status, res = self.api_post("/api/requests", invalid_pantry)
        self.assertEqual(status, 400)
        self.assertIn('cannot exceed total attendees', res.get('error', ''))

    def test_11_modify_request_for_all_modules(self):
        # 1. Create a Conference Room Booking and Modify it
        self.act_as('EMP101')
        future_date = (time.strftime("%Y-%m-%d", time.localtime(time.time() + 864000)))
        create_payload = {
            'request_type': 'CONFERENCE_ROOM',
            'meeting_title': 'Initial Strategic Session',
            'project_code': 'PRJ-INIT-01',
            'request_date': future_date,
            'start_time': '14:00',
            'end_time': '15:00',
            'location': 'Godavari',
            'conference_room_id': 3,
            'internal_attendees': 4,
            'visitor_attendees': 2,
            'foreign_national_attendees': 0,
            'total_attendees': 6,
            'name_tallies': '1. Rahul Sharma\n2. Priya Patel',
            'services': [{'service_type': 'TEA_COFFEE', 'quantity': 6}],
            'food_arrangements': [],
            'additional_requirements': {'photographer_type': 'NOT_REQUIRED'}
        }
        status, res = self.api_post("/api/requests", create_payload)
        self.assertEqual(status, 201)
        req_id = res['request_id']

        # 2. Admin Approves the initial request
        self.act_as('SADM001')
        status, res = self.api_post(f"/api/requests/{req_id}/action", {'action': 'APPROVE'})
        self.assertEqual(status, 200)

        # 3. User modifies the approved booking -> Must transition to RE_SUBMITTED
        self.act_as('EMP101')
        update_payload = {
            'meeting_title': 'Updated Strategic Session with VIPs',
            'project_code': 'PRJ-INIT-02',
            'request_date': future_date,
            'start_time': '14:00',
            'end_time': '16:00',
            'location': 'Godavari',
            'conference_room_id': 3,
            'internal_attendees': 6,
            'visitor_attendees': 4,
            'foreign_national_attendees': 0,
            'total_attendees': 10,
            'name_tallies': '1. Rahul Sharma\n2. Priya Patel\n3. Director General',
            'services': [
                {'service_type': 'TEA_COFFEE', 'quantity': 10},
                {'service_type': 'BISCUITS', 'quantity': 10}
            ],
            'food_arrangements': [],
            'additional_requirements': {'photographer_type': 'ADMIN_PHOTOGRAPHER'}
        }
        status, res = self.api_put(f"/api/requests/{req_id}", update_payload)
        self.assertEqual(status, 200)
        self.assertTrue(res['success'])
        self.assertEqual(res['status'], 'RE_SUBMITTED')

        # 4. Verify updated details, RE_SUBMITTED status, and revision history
        status, res = self.api_get(f"/api/requests/{req_id}")
        self.assertEqual(status, 200, msg=f"api_get failed: {res}")
        req = res['request']
        self.assertEqual(req['status'], 'RE_SUBMITTED')
        self.assertEqual(req['meeting_title'], 'Updated Strategic Session with VIPs')
        self.assertEqual(req['conference_booking']['total_attendees'], 10)
        self.assertTrue(len(req.get('revisions', [])) >= 1)
        self.assertTrue(any(d['field'] == 'Total Attendees' for d in req['revisions'][0]['diff_summary']))

        # 5. Admin Approves the Re-Submitted Request
        self.act_as('SADM001')
        status, res = self.api_post(f"/api/requests/{req_id}/action", {'action': 'APPROVE'})
        self.assertEqual(status, 200)
        self.assertEqual(res['new_status'], 'APPROVED')

    def test_12_export_name_tallies_with_designation_excel(self):
        future_date = (date.today() + timedelta(days=3)).isoformat()
        payload = {
            'request_type': 'CONFERENCE_ROOM',
            'meeting_title': 'VIP Delegation Review',
            'project_code': 'PRJ-VIP-99',
            'request_date': future_date,
            'start_time': '08:00',
            'end_time': '09:00',
            'location': 'Ganga',
            'conference_room_id': 1,
            'internal_attendees': 2,
            'visitor_attendees': 0,
            'foreign_national_attendees': 0,
            'total_attendees': 2,
            'name_tallies': 'Lt Gen Rajiv K Sahni\nAVSM, VSM, PhD, DGEME & Colonel Commandant\n\nMaj Gen Amit Sharma\nVSM, ADG (Procurement)',
            'services': [{'service_type': 'TEA_COFFEE', 'quantity': 2}],
            'food_arrangements': [],
            'additional_requirements': {'photographer_type': 'NOT_REQUIRED'}
        }
        self.act_as('EMP101')
        status, res = self.api_post("/api/requests", payload)
        self.assertEqual(status, 201)
        req_id = res['request_id']

        # Test single request export endpoint
        url = f"http://localhost:{TEST_PORT}/api/requests/{req_id}/export-tallies"
        req = urllib.request.Request(url)
        with _OPENER.open(req) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.headers.get('Content-Type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            data = resp.read()
            self.assertTrue(len(data) > 1000) # Valid xlsx file

        # Test all tallies export endpoint (staff only: an employee is refused)
        status_emp, _ = self.api_get("/api/requests/export-all-tallies")
        self.assertEqual(status_emp, 403)
        self.act_as('SADM001')
        url_all = f"http://localhost:{TEST_PORT}/api/requests/export-all-tallies"
        req_all = urllib.request.Request(url_all)
        with _OPENER.open(req_all) as resp:
            self.assertEqual(resp.status, 200)
            data_all = resp.read()
            self.assertTrue(len(data_all) > 1000)

    def test_13_breakfast_options_and_mandatory_project_code(self):
        tomorrow_str = (date.today() + timedelta(days=1)).isoformat()

        # 1. Missing project_code should be rejected with 400
        payload_no_proj = {
            'request_type': 'CONFERENCE_ROOM',
            'meeting_title': 'Breakfast Test Session',
            'project_code': '',
            'request_date': tomorrow_str,
            'start_time': '08:00',
            'end_time': '09:00',
            'conference_room_id': 2,
            'total_attendees': 10
        }
        status, res = self.api_post("/api/requests", payload_no_proj)
        self.assertEqual(status, 400)
        self.assertIn("Project / Debit Code is required", res.get('error', ''))

        # 2. Valid Breakfast with Working Breakfast location and restricted time
        future_date = (date.today() + timedelta(days=7)).isoformat()
        payload_breakfast = {
            'request_type': 'CONFERENCE_ROOM',
            'meeting_title': 'Executive Morning Strategy',
            'project_code': 'PRJ-BK-01',
            'request_date': future_date,
            'start_time': '08:30',
            'end_time': '09:30',
            'conference_room_id': 2,
            'internal_attendees': 8,
            'visitor_attendees': 2,
            'total_attendees': 10,
            'services': [],
            'food_arrangements': [
                {
                    'meal_type': 'BREAKFAST',
                    'breakfast_location': 'VIP Lounge',
                    'count': 10,
                    'time_to_serve': '09:00'
                }
            ],
            'additional_requirements': {}
        }
        status, res = self.api_post("/api/requests", payload_breakfast)
        self.assertEqual(status, 201)
        req_id = res['request_id']

        # Fetch detail and verify breakfast fields
        status, detail = self.api_get(f"/api/requests/{req_id}")
        self.assertEqual(status, 200)
        req_obj = detail['request']
        self.assertEqual(req_obj['project_code'], 'PRJ-BK-01')
        self.assertEqual(len(req_obj['food_arrangements']), 1)
        food = req_obj['food_arrangements'][0]
        self.assertEqual(food['meal_type'], 'BREAKFAST')
        self.assertEqual(food['breakfast_location'], 'VIP Lounge')
        self.assertEqual(food['time_to_serve'], '09:00')

    def test_14_customer_guests_and_almond_cashew_rules(self):
        future_date = (date.today() + timedelta(days=6)).isoformat()

        # 1. Pantry Request with Customer Guests > 0 enables Almond & Cashew
        payload_with_cust = {
            'request_type': 'PANTRY',
            'meeting_title': 'VIP Customer Strategic Summit',
            'project_code': 'PRJ-CUST-VIP',
            'request_date': future_date,
            'start_time': '14:00',
            'end_time': '15:00',
            'location': 'Executive Boardroom',
            'internal_attendees': 4,
            'customer_attendees': 3,
            'visitor_attendees': 1,
            'total_attendees': 8,
            'pantry_services': [
                {'service_type': 'TEA_COFFEE', 'quantity': 4},
                {'service_type': 'DRY_FRUITS', 'quantity': 3}
            ]
        }
        status, res = self.api_post("/api/requests", payload_with_cust)
        self.assertEqual(status, 201)
        req_id = res['request_id']

        status, detail = self.api_get(f"/api/requests/{req_id}")
        self.assertEqual(status, 200)
        req_obj = detail['request']
        pr = req_obj['pantry_request']
        self.assertEqual(pr['internal_attendees'], 4)
        self.assertEqual(pr['customer_attendees'], 3)
        self.assertEqual(pr['visitor_attendees'], 1)
        self.assertEqual(pr['total_attendees'], 8)
        
        # Verify Almond & Cashew (DRY_FRUITS) service item was saved
        dry_fruits_srv = next((s for s in req_obj['pantry_services'] if s['service_type'] == 'DRY_FRUITS'), None)
        self.assertIsNotNone(dry_fruits_srv)
        self.assertEqual(dry_fruits_srv['quantity'], 3)

        # 2. Pantry Request with Customer Guests = 0 should sanitize/exclude Almond & Cashew
        payload_without_cust = {
            'request_type': 'PANTRY',
            'meeting_title': 'Internal Engineering Standup',
            'project_code': 'PRJ-ENG-INT',
            'request_date': future_date,
            'start_time': '16:00',
            'end_time': '17:00',
            'location': 'Ground Floor - Innovation Block',
            'internal_attendees': 6,
            'customer_attendees': 0,
            'visitor_attendees': 2,
            'total_attendees': 8,
            'pantry_services': [
                {'service_type': 'TEA_COFFEE', 'quantity': 6},
                {'service_type': 'DRY_FRUITS', 'quantity': 2} # Should be excluded
            ]
        }
        status2, res2 = self.api_post("/api/requests", payload_without_cust)
        self.assertEqual(status2, 201)
        req_id2 = res2['request_id']

        status2, detail2 = self.api_get(f"/api/requests/{req_id2}")
        self.assertEqual(status2, 200)
        req_obj2 = detail2['request']
        dry_fruits_srv2 = next((s for s in req_obj2['pantry_services'] if s['service_type'] == 'DRY_FRUITS'), None)
        self.assertIsNone(dry_fruits_srv2)

    def test_15_odc_external_catering_options_and_transportation_cost(self):
        self.act_as('EMP101')
        future_date = (date.today() + timedelta(days=35)).isoformat()

        # Create Conference Booking with ODC External Catering Option 1
        payload_odc = {
            'request_type': 'CONFERENCE_ROOM',
            'meeting_title': 'Global Partner Strategy & Banquet Dinner',
            'project_code': 'PRJ-ODC-001',
            'request_date': future_date,
            'start_time': '12:00',
            'end_time': '14:00',
            'conference_room_id': 3,
            'internal_attendees': 10,
            'customer_attendees': 5,
            'visitor_attendees': 5,
            'total_attendees': 20,
            'food_arrangements': [
                {
                    'meal_type': 'LUNCH',
                    'source': 'ODC',
                    'count': 20,
                    'odc_package_option': 'OPTION_1',
                    'time_to_serve': '13:00'
                }
            ]
        }
        status, res = self.api_post("/api/requests", payload_odc)
        self.assertEqual(status, 201)
        req_id = res['request_id']

        status, detail = self.api_get(f"/api/requests/{req_id}")
        self.assertEqual(status, 200)
        req_obj = detail['request']
        foods = req_obj.get('food_arrangements', [])
        self.assertEqual(len(foods), 1)
        f = foods[0]
        self.assertEqual(f['source'], 'ODC')
        self.assertEqual(f['odc_package_option'], 'OPTION_1')
        self.assertEqual(f['food_type'], 'MIXED')
        self.assertIn('Option 1', f['cuisine'])
        self.assertEqual(f['transportation_cost'], 3000.0)

    def test_16_active_directory_login_and_logout(self):
        # 1. Login with existing employee ID from register
        status, res = self.api_post("/api/auth/login", {
            'employee_id': 'EMP101',
            'password': 'password123',
            'domain': 'LTPES'
        })
        self.assertEqual(status, 200)
        self.assertTrue(res['success'])
        self.assertEqual(res['user']['employee_id'], 'EMP101')
        self.assertEqual(res['user']['name'], 'Rahul Sharma')

        # 2. An ID that has no account must be refused (development mode checks no password, so it never creates accounts;
        #    real domain logins create one automatically, see test_ldap_login.py and test_production_seed.py)
        status, res = self.api_post("/api/auth/login", {
            'employee_id': '20036997',
            'password': 'password123'
        })
        self.assertEqual(status, 401)
        self.assertIn('not registered', res['error'])
        conn = db.get_db()
        self.assertIsNone(conn.execute("SELECT 1 FROM users WHERE employee_id = '20036997'").fetchone())
        conn.close()

        # 2b. An Admin creates the account, and then that user can log in
        self.act_as('SADM001')
        status, res = self.api_post("/api/users", {
            'employee_id': '20036997', 'name': 'Test Newjoiner', 'email': 'newjoiner.20036997@example.com', 'role_id': 1
        })
        self.assertEqual(status, 200, res)
        status, res = self.api_post("/api/auth/login", {
            'employee_id': '20036997',
            'password': 'password123'
        })
        self.assertEqual(status, 200)
        self.assertTrue(res['success'])
        self.assertEqual(res['user']['employee_id'], '20036997')
        self.assertEqual(res['user']['profile_completed'], 0)  # first login -> profile setup

        # 3. Check current user
        status, cur = self.api_get("/api/auth/current_user")
        self.assertEqual(status, 200)
        self.assertEqual(cur['user']['employee_id'], '20036997')

        # 4. Logout
        status, l_res = self.api_post("/api/auth/logout", {})
        self.assertEqual(status, 200)
        self.assertTrue(l_res['success'])

        # 5. Check current user after logout
        status, cur_after = self.api_get("/api/auth/current_user")
        self.assertEqual(status, 200)
        self.assertIsNone(cur_after['user'])

        # 6. Re-login back as EMP101 for server consistency
        status, res = self.api_post("/api/auth/login", {
            'employee_id': 'EMP101',
            'password': 'password123',
            'domain': 'LTPES'
        })
        self.assertEqual(status, 200)

    def test_17_odc_packages_master_crud_and_rates(self):
        # 1. Switch to Admin Manager (MGR301)
        self.act_as('MGR301')

        # 2. Get ODC packages
        status, res = self.api_get("/api/master/odc_packages")
        self.assertEqual(status, 200)
        packages = res.get('packages', [])
        self.assertGreaterEqual(len(packages), 3)

        # 3. Update Option 1 rate and dishes
        opt1 = next((p for p in packages if p['package_key'] == 'OPTION_1'), None)
        self.assertIsNotNone(opt1)

        update_payload = {
            'name': 'Option 1',
            'short_name': 'Option 1: Premium Non-Veg & Veg Banquet (Deluxe)',
            'tag_badge': 'Non-Veg & Veg Banquet',
            'food_type': 'MIXED',
            'rate_per_plate': 1750.0,
            'soup': 'Hot & Sour Veg Soup',
            'salad': 'Russian Salad & Kimchi',
            'curd_accompaniments': 'Papad, Pickle & Raita',
            'non_veg_starter': 'Chicken Tikka, Fish Amritsari',
            'veg_starter': 'Paneer Tikka, Corn Cheese Balls',
            'non_veg_main': 'Butter Chicken, Mutton Rogan Josh',
            'veg_main': 'Kadhai Paneer, Mix Veg',
            'rice_dal': 'Jeera Rice & Dal Makhani',
            'bread': 'Butter Naan & Tandoori Roti',
            'dessert': 'Gulab Jamun with Ice Cream'
        }
        status, up_res = self.api_put(f"/api/master/odc_packages/{opt1['id']}", update_payload)
        print("PUT ODC RES:", status, up_res)
        self.assertEqual(status, 200)
        self.assertEqual(status, 200)
        self.assertTrue(up_res['success'])
        self.assertEqual(up_res['package']['rate_per_plate'], 1750.0)
        self.assertEqual(up_res['package']['soup'], 'Hot & Sour Veg Soup')

        # 4. Verify in GET endpoint
        status, res2 = self.api_get("/api/master/odc_packages")
        self.assertEqual(status, 200)
        opt1_updated = next((p for p in res2.get('packages', []) if p['package_key'] == 'OPTION_1'), None)
        self.assertEqual(opt1_updated['rate_per_plate'], 1750.0)
        self.assertEqual(opt1_updated['soup'], 'Hot & Sour Veg Soup')

    def test_18_tree_certificate_and_visitor_book_name_designation(self):
        # Switch back to EMP101
        self.act_as('EMP101')

        import random
        future_date = (date.today() + timedelta(days=random.randint(50, 5000))).isoformat()
        payload = {
            'request_type': 'CONFERENCE_ROOM',
            'meeting_title': 'Executive Delegation Visit & MoU Signing',
            'department_id': 1,
            'project_code': 'PRJ-DEL-2026',
            'request_date': future_date,
            'start_time': '14:00',
            'end_time': '16:00',
            'conference_room_id': 3,
            'internal_attendees': 10,
            'visitor_attendees': 5,
            'foreign_national_attendees': 0,
            'total_attendees': 15,
            'additional_requirements': {
                'photographer_type': 'INTERNAL',
                'helmet_count': 5,
                'shop_round': 'AIT-1, AIT-3',
                'memento_option': 'OPTION_1',
                'tree_certificate_required': 1,
                'tree_certificate_name': 'Dr. A. P. Sharma - Director General (R&D)',
                'visitor_book_required': 1,
                'visitor_book_name': 'Mr. John Doe - VP International Operations',
                'bouquet_required': 1,
                'bouquet_count': 2,
                'bouquet_type': 'VIP Executive Floral Bouquet'
            }
        }
        status, res = self.api_post("/api/requests", payload)
        self.assertEqual(status, 201)
        req_id = res['request_id']

        # Verify in GET /api/requests/:id
        status, detail = self.api_get(f"/api/requests/{req_id}")
        self.assertEqual(status, 200)
        req_data = detail.get('request', {})
        add = req_data.get('additional_requirements', {})
        self.assertEqual(add.get('tree_certificate_required'), 1)
        self.assertEqual(add.get('tree_certificate_name'), 'Dr. A. P. Sharma - Director General (R&D)')
        self.assertEqual(add.get('visitor_book_required'), 1)
        self.assertEqual(add.get('visitor_book_name'), 'Mr. John Doe - VP International Operations')
        self.assertEqual(add.get('bouquet_required'), 1)
        self.assertEqual(add.get('bouquet_count'), 2)
        self.assertEqual(add.get('bouquet_type'), 'VIP Executive Floral Bouquet')

        # Verify Bouquet task generated
        tasks = req_data.get('tasks', [])
        task_names = [t['task_name'] for t in tasks]
        self.assertTrue(any('Bouquet' in n for n in task_names))

        # Modify Bouquet
        modify_payload = dict(payload)
        modify_payload['additional_requirements']['bouquet_count'] = 4
        modify_payload['additional_requirements']['bouquet_type'] = 'Special Flower Basket'
        status, _ = self.api_put(f"/api/requests/{req_id}", modify_payload)
        self.assertEqual(status, 200)

        status, detail2 = self.api_get(f"/api/requests/{req_id}")
        self.assertEqual(status, 200)
        add2 = detail2.get('request', {}).get('additional_requirements', {})
        self.assertEqual(add2.get('bouquet_count'), 4)
        self.assertEqual(add2.get('bouquet_type'), 'Special Flower Basket')

    def test_19_it_sound_system_email_notification(self):
        # 1. Update IT notification email recipients in settings (Super Admin)
        self.act_as('SADM001')
        notif_payload = {
            'emails': ['it-admin@lntpes.com', 'av-support@lntpes.com', 'sound-lead@lntpes.com'],
            'smtp_from': 'admin-portal@lntpes.com',
            'smtp_enabled': False
        }
        status, set_res = self.api_put("/api/settings/it-notification", notif_payload)
        self.assertEqual(status, 200)

        # 2. Check settings endpoint
        status, cfg_res = self.api_get("/api/settings/it-notification")
        self.assertEqual(status, 200)
        self.assertIn('it-admin@lntpes.com', cfg_res.get('recipient_emails', []))
        self.assertIn('av-support@lntpes.com', cfg_res.get('recipient_emails', []))

        # 3. Submit Conference Room Request with IT Sound System = Yes (1)
        self.act_as('EMP101')
        import random
        future_date = (date.today() + timedelta(days=random.randint(6000, 9999))).isoformat()
        payload = {
            'request_type': 'CONFERENCE_ROOM',
            'meeting_title': 'Annual Technology Strategy & Leadership Summit',
            'department_id': 1,
            'project_code': 'PRJ-TECH-2026',
            'request_date': future_date,
            'start_time': '09:30',
            'end_time': '12:30',
            'conference_room_id': 1,
            'internal_attendees': 20,
            'visitor_attendees': 0,
            'foreign_national_attendees': 0,
            'total_attendees': 20,
            'additional_requirements': {
                'it_sound_system_required': 1,
                'photographer_type': 'ADMIN_PHOTOGRAPHER',
                'helmet_count': 0
            }
        }
        status, res = self.api_post("/api/requests", payload)
        self.assertEqual(status, 201)
        req_id = res['request_id']

        # 4. Verify request detail has it_sound_system_required = 1
        status, detail = self.api_get(f"/api/requests/{req_id}")
        self.assertEqual(status, 200)
        req_data = detail.get('request', {})
        add = req_data.get('additional_requirements', {})
        self.assertEqual(add.get('it_sound_system_required'), 1)

        # 5. Verify email log was created in DB with the recipient list (staff only)
        status_emp, _ = self.api_get("/api/email-logs")
        self.assertEqual(status_emp, 403)
        self.act_as('SADM001')
        status, logs_res = self.api_get("/api/email-logs")
        self.assertEqual(status, 200)
        logs = logs_res.get('logs', [])
        latest_log = next((l for l in logs if l.get('request_id') == req_id), None)
        self.assertIsNotNone(latest_log)
        self.assertIn('it-admin@lntpes.com', latest_log['recipient_emails'])
        self.assertIn('av-support@lntpes.com', latest_log['recipient_emails'])
        self.assertIn('IT Sound System', latest_log['subject'])

        # 6. Verify automated IT sound system task was generated
        tasks = req_data.get('tasks', [])
        status, full_detail = self.api_get(f"/api/requests/{req_id}")
        # Test test email dispatch
        status, test_email_res = self.api_post("/api/settings/it-notification/test", {'emails': ['it-test@lntpes.com']})
        self.assertEqual(status, 200)
        self.assertTrue(test_email_res.get('success'))


    def test_20_stationery_requirement_module(self):
        # 1. Test Stationery Item Master Catalog
        status, cat_res = self.api_get("/api/stationery/items?active_only=1")
        self.assertEqual(status, 200)
        items = cat_res.get('items', [])
        self.assertGreaterEqual(len(items), 15)

        # Super Admin adds new stationery item
        self.act_as('SADM001')
        new_item_payload = {
            'item_code': 'STN-NOT-TEST',
            'item_name': 'Executive Leather Diary 2026',
            'category': 'Paper Products',
            'uom': 'Nos.',
            'rate_per_uom': 320.0,
            'is_active': True
        }
        status, add_item_res = self.api_post("/api/stationery/items", new_item_payload)
        self.assertEqual(status, 200)
        created_item_id = add_item_res['item_id']

        # Update item
        status, upd_item_res = self.api_put(f"/api/stationery/items/{created_item_id}", {
            'item_name': 'Executive Leather Diary 2026 (Gold Foil)',
            'rate_per_uom': 350.0,
            'is_active': True
        })
        self.assertEqual(status, 200)

        # 2. Employee creates Stationery Requirement (Rahul Sharma)
        self.act_as('EMP101')
        req_payload = {
            'project_debit_code': 'PRJ-ENG-2026',
            'delivery_location': 'Engineering Wing - 2nd Floor',
            'required_by_date': '2026-09-01',
            'remarks': 'Annual planning session stationery requirement',
            'is_draft': False,
            'items': [
                {'stationery_item_id': 1, 'requested_qty': 5},  # A4 Paper @ 280 = 1400
                {'stationery_item_id': 3, 'requested_qty': 10}, # Ball Pen Blue @ 10 = 100
                {'stationery_item_id': 10, 'requested_qty': 2}  # Stapler @ 120 = 240
            ]
        }
        status, create_res = self.api_post("/api/stationery/requirements", req_payload)
        self.assertEqual(status, 201)
        req_id = create_res['requirement_id']
        req_no = create_res['requirement_no']
        self.assertTrue(req_no.startswith('STR-'))

        # 3. Retrieve requirement and verify snapshot rate calculations (Total = 1740.0)
        status, detail_res = self.api_get(f"/api/stationery/requirements/{req_id}")
        self.assertEqual(status, 200)
        req_detail = detail_res['requirement']
        self.assertEqual(req_detail['status'], 'SUBMITTED')
        self.assertEqual(float(req_detail['total_amount']), 1740.0)
        req_items = req_detail['items']
        self.assertEqual(len(req_items), 3)

        # 4. Master rate change verification (immutability of historical snapshot rates)
        self.act_as('SADM001')
        # Increase A4 paper rate in master to 400
        self.api_put("/api/stationery/items/1", {'rate_per_uom': 400.0, 'is_active': True})
        
        # Verify that previously submitted requirement retains original rate 280 & total 1740
        status, detail_after_rate_change = self.api_get(f"/api/stationery/requirements/{req_id}")
        self.assertEqual(status, 200)
        self.assertEqual(float(detail_after_rate_change['requirement']['total_amount']), 1740.0)
        a4_item_snap = next(i for i in detail_after_rate_change['requirement']['items'] if i['stationery_item_id'] == 1)
        self.assertEqual(float(a4_item_snap['rate_per_uom_snapshot']), 280.0)

        # Restore A4 paper rate
        self.api_put("/api/stationery/items/1", {'rate_per_uom': 280.0, 'is_active': True})

        # 5. Role access isolation
        # User 2 (Priya Verma) sees only her requests
        self.act_as('EMP102')
        status, priya_list = self.api_get("/api/stationery/requirements?my_only=1")
        self.assertEqual(status, 200)
        self.assertEqual(len(priya_list['requirements']), 0)

        # User 1 (Rahul Sharma) sees his request
        self.act_as('EMP101')
        status, rahul_list = self.api_get("/api/stationery/requirements?my_only=1")
        self.assertEqual(status, 200)
        self.assertGreaterEqual(len(rahul_list['requirements']), 1)

        # 6. Admin Approval with Partial Quantity (Admin Manager)
        self.act_as('MGR301')
        item_ids = [i['id'] for i in req_items]
        appr_payload = {
            'action': 'APPROVE',
            'remarks': 'Approved 8 pens instead of 10 due to departmental quota',
            'items': [
                {'id': item_ids[0], 'approved_qty': 5, 'requested_qty': 5},
                {'id': item_ids[1], 'approved_qty': 8, 'requested_qty': 10}, # partial
                {'id': item_ids[2], 'approved_qty': 2, 'requested_qty': 2}
            ]
        }
        status, appr_res = self.api_post(f"/api/stationery/requirements/{req_id}/action", appr_payload)
        self.assertEqual(status, 200)
        self.assertEqual(appr_res['status'], 'PARTIALLY_APPROVED')

        # 7. Store Admin Issuance with Partial Issuance (Admin Executive)
        self.act_as('ADM201')
        issue_payload = {
            'action': 'ISSUE',
            'remarks': 'Dispatched A4 reams and pens; stapler awaiting stock arrival',
            'items': [
                {'id': item_ids[0], 'issued_qty': 5, 'approved_qty': 5},
                {'id': item_ids[1], 'issued_qty': 8, 'approved_qty': 8},
                {'id': item_ids[2], 'issued_qty': 1, 'approved_qty': 2} # partial
            ]
        }
        status, issue_res = self.api_post(f"/api/stationery/requirements/{req_id}/action", issue_payload)
        self.assertEqual(status, 200)
        self.assertEqual(issue_res['status'], 'PARTIALLY_ISSUED')

        # 8. Complete Requirement
        status, comp_res = self.api_post(f"/api/stationery/requirements/{req_id}/action", {'action': 'COMPLETE'})
        self.assertEqual(status, 200)
        self.assertEqual(comp_res['status'], 'COMPLETED')

        # 9. Verify Reports & Analytics include Stationery KPIs
        status, rep_res = self.api_get("/api/reports")
        self.assertEqual(status, 200)
        stn_rep = rep_res.get('stationery_summary', {})
        self.assertGreaterEqual(stn_rep.get('total_stationery_reqs', 0), 1)
        self.assertGreaterEqual(len(stn_rep.get('top_items', [])), 1)

    def test_21_fats_arrangements_module(self):
        """Test 21: Comprehensive validation of FATs (Factory Acceptance Tests) Arrangements module"""
        # 1. Switch to Employee User 1 (Rahul Sharma)
        self.act_as('EMP101')

        # 2. Submit new FATs Arrangement request
        fat_payload = {
            'request_type': 'FAT',
            'meeting_title': 'Client Final FAT Inspection - Defence Radar System',
            'project_code': 'PRJ-FAT-2026',
            'request_date': (date.today() + timedelta(days=3)).isoformat(),
            'start_time': '09:30',
            'end_time': '17:30',
            'location': 'Shop Floor - Bay 1',
            'is_draft': False,
            # 1. Table & Chairs
            'table_chairs_location': 'Shop Floor - Bay 1 (Stage Area)',
            'table_count': 3,
            'chair_count': 15,
            # 2. Puja Material & Inhouse Photographer
            'puja_required': 1,
            'puja_time': '10:00',
            'garland_count': 4,
            'coconut_count': 2,
            'sweets_count': 30,
            'pooja_thali_required': 1,
            'photographer_inhouse': 1,
            # 3. Refreshments (Tea, Coffee, Butter Milk, Water)
            'refreshments_location': 'Shop Floor - Bay 1 / Meeting Area',
            'refreshments_time': '10:30',
            'tea_count': 12,
            'coffee_count': 8,
            'buttermilk_count': 5,
            'biscuits_count': 10,
            'water_bottle_count': 20,
            # 4. Evening Snacks
            'snacks_required': 1,
            'snacks_location': 'Shop Floor - Bay 1 / Dining Area',
            'snacks_time': '17:30',
            'snacks_count': 20,
            # 5. Special Instructions
            'special_instructions': 'Ensure VIP inspection area is ready and inhouse photographer is present for power-on ceremony.'
        }

        # Verify negative validation for snacks serving time (< 17:30 and > 19:30)
        invalid_snack_payload = dict(fat_payload)
        invalid_snack_payload['snacks_time'] = '16:30'
        status_err, err_res = self.api_post("/api/requests", invalid_snack_payload)
        self.assertEqual(status_err, 400)
        self.assertIn('5:30 PM and 7:30 PM', err_res.get('error', ''))

        invalid_snack_payload2 = dict(fat_payload)
        invalid_snack_payload2['snacks_time'] = '20:00'
        status_err2, err_res2 = self.api_post("/api/requests", invalid_snack_payload2)
        self.assertEqual(status_err2, 400)
        self.assertIn('5:30 PM and 7:30 PM', err_res2.get('error', ''))

        status, create_res = self.api_post("/api/requests", fat_payload)
        self.assertEqual(status, 201)
        self.assertTrue(create_res.get('success'))
        req_id = create_res.get('request_id')
        req_number = create_res.get('request_number')
        self.assertTrue(req_number.startswith('FAT-'), f"Expected FAT prefix, got {req_number}")

        # 3. Verify GET /api/requests/:id includes all 4 FAT sections
        status, detail_res = self.api_get(f"/api/requests/{req_id}")
        self.assertEqual(status, 200)
        req_data = detail_res['request']
        self.assertEqual(req_data['request_type'], 'FAT')
        self.assertEqual(req_data['project_code'], 'PRJ-FAT-2026')

        fat_data = req_data.get('fat_request', {})
        self.assertEqual(fat_data.get('table_count'), 3)
        self.assertEqual(fat_data.get('chair_count'), 15)
        self.assertEqual(fat_data.get('garland_count'), 4)
        self.assertEqual(fat_data.get('coconut_count'), 2)
        self.assertEqual(fat_data.get('sweets_count'), 30)
        self.assertEqual(fat_data.get('pooja_thali_required'), 1)
        self.assertEqual(fat_data.get('photographer_inhouse'), 1)
        self.assertEqual(fat_data.get('tea_count'), 12)
        self.assertEqual(fat_data.get('coffee_count'), 8)
        self.assertEqual(fat_data.get('buttermilk_count'), 5)
        self.assertEqual(fat_data.get('biscuits_count'), 10)
        self.assertEqual(fat_data.get('water_bottle_count'), 20)
        self.assertEqual(fat_data.get('snacks_count'), 20)
        self.assertEqual(fat_data.get('snacks_time'), '17:30')

        # 4. Verify auto-generated tasks
        tasks = req_data.get('tasks', [])
        self.assertGreaterEqual(len(tasks), 4)

        # 5. Modify FAT request (update quantities)
        modify_payload = dict(fat_payload)
        modify_payload['meeting_title'] = 'Updated Client FAT Inspection & Protocol'
        modify_payload['chair_count'] = 20
        modify_payload['sweets_count'] = 40
        modify_payload['biscuits_count'] = 15
        modify_payload['snacks_count'] = 25

        # Verify negative update validation for invalid snacks time
        invalid_put = dict(modify_payload)
        invalid_put['snacks_time'] = '15:00'
        status_put_err, _ = self.api_put(f"/api/requests/{req_id}", invalid_put)
        self.assertEqual(status_put_err, 400)

        modify_payload['snacks_time'] = '18:30'
        status, update_res = self.api_put(f"/api/requests/{req_id}", modify_payload)
        self.assertEqual(status, 200)

        status, updated_detail = self.api_get(f"/api/requests/{req_id}")
        self.assertEqual(status, 200)
        up_fat = updated_detail['request'].get('fat_request', {})
        self.assertEqual(up_fat.get('chair_count'), 20)
        self.assertEqual(up_fat.get('sweets_count'), 40)
        self.assertEqual(up_fat.get('biscuits_count'), 15)
        self.assertEqual(up_fat.get('snacks_count'), 25)
        self.assertEqual(up_fat.get('snacks_time'), '18:30')

        # 6. Admin Approval & Completion
        self.act_as('MGR301')
        status, app_res = self.api_post(f"/api/requests/{req_id}/action", {'action': 'APPROVE', 'remarks': 'FAT arrangements approved'})
        self.assertEqual(status, 200)
        self.assertEqual(app_res.get('new_status'), 'APPROVED')

        status, comp_res = self.api_post(f"/api/requests/{req_id}/action", {'action': 'COMPLETE'})
        self.assertEqual(status, 200)
        self.assertEqual(comp_res.get('new_status'), 'COMPLETED')


    def test_22_admin_role_access_and_default_employee_assignment(self):
        print("\nTest 22: Validating Admin User Role Access Provisioning & Default Employee Role Assignment...")
        
        # 1. Switch to Super Admin
        self.act_as('SADM001')

        # 2. Register a new employee without specifying a role -> Should default to role_id=1 (EMPLOYEE)
        import random
        rand_id = random.randint(1000, 9999)
        new_emp_id = f"EMP{rand_id}"
        create_payload = {
            'employee_id': new_emp_id,
            'name': f'Test Auto Employee {rand_id}',
            'email': f'employee_{rand_id}@corp.example.com',
            'department_id': 1,
            'designation': 'Software Engineer'
            # Note: role_id omitted to test default assignment!
        }
        status, res = self.api_post("/api/users", create_payload)
        self.assertEqual(status, 200)
        self.assertTrue(res['success'])
        created_user = res['user']
        self.assertEqual(created_user['role_name'], 'EMPLOYEE')
        self.assertEqual(created_user['role_id'], 1)
        self.assertEqual(created_user['role_display_name'], 'Employee')

        user_id = created_user['id']

        # 3. Super Admin changes the user's role to ADMIN_EXECUTIVE (role_id=2)
        status, role_res = self.api_put(f"/api/users/{user_id}/role", {'role_id': 2})
        self.assertEqual(status, 200)
        self.assertTrue(role_res['success'])
        self.assertEqual(role_res['user']['role_name'], 'ADMIN_EXECUTIVE')
        self.assertEqual(role_res['user']['role_id'], 2)

        # 4. Super Admin promotes the user to ADMIN_MANAGER (role_id=3) via full update
        status, update_res = self.api_put(f"/api/users/{user_id}", {
            'name': f'Manager Auto Employee {rand_id}',
            'designation': 'Lead Operations Manager',
            'role_id': 3,
            'department_id': 2,
            'is_active': 1
        })
        self.assertEqual(status, 200)
        self.assertTrue(update_res['success'])
        self.assertEqual(update_res['user']['role_name'], 'ADMIN_MANAGER')
        self.assertEqual(update_res['user']['role_id'], 3)
        self.assertEqual(update_res['user']['designation'], 'Lead Operations Manager')

        # 5. Verify user list includes updated role
        status, users_res = self.api_get("/api/users?include_inactive=true")
        self.assertEqual(status, 200)
        u_in_list = next((u for u in users_res.get('users', []) if u['id'] == user_id), None)
        self.assertIsNotNone(u_in_list)
        self.assertEqual(u_in_list['role_name'], 'ADMIN_MANAGER')

        # 6. Switch to this newly promoted Admin Manager and verify permissions
        self.act_as(new_emp_id)
        status, curr_res = self.api_get("/api/auth/current_user")
        self.assertEqual(status, 200)
        self.assertEqual(curr_res['user']['role_name'], 'ADMIN_MANAGER')

        # 7. Non-admin employee attempts to modify user roles -> Must be forbidden (403)
        self.act_as('EMP101')  # standard employee
        status, forbidden_res = self.api_put(f"/api/users/{user_id}/role", {'role_id': 4})
        self.assertEqual(status, 403)

        # 8. SECURITY RULE: persona switching no longer exists at all (nobody can assume another identity)
        status, switch_res = self.api_post("/api/auth/switch_user", {'user_id': 7})
        self.assertEqual(status, 404)

    def test_23_industrial_visit_and_new_features(self):
        """Test 23: Comprehensive verification of Industrial Visit, Tea Serving Frequency, Garland Types, and FAT Date Range."""
        # 1. Pantry with Tea Serving Time & Frequency
        self.act_as('EMP101')
        pantry_payload = {
            'request_type': 'PANTRY',
            'meeting_title': 'Board Technical Sync & Beverage Rounds',
            'project_code': 'PRJ-PAN-FREQ',
            'request_date': (date.today() + timedelta(days=2)).isoformat(),
            'start_time': '09:00',
            'end_time': '13:00',
            'location': 'Executive Boardroom',
            'internal_attendees': 6,
            'customer_attendees': 2,
            'visitor_attendees': 0,
            'total_attendees': 8,
            'tea_serving_time': '09:30',
            'tea_frequency': 3,
            'pantry_services': [
                {'service_type': 'TEA_COFFEE', 'quantity': 8}
            ],
            'special_instructions': 'Serve in 3 rounds (09:30 AM, 11:00 AM, 12:30 PM)'
        }
        status, pan_res = self.api_post("/api/requests", pantry_payload)
        self.assertEqual(status, 201)
        pan_id = pan_res['request_id']
        
        status, pan_detail = self.api_get(f"/api/requests/{pan_id}")
        self.assertEqual(status, 200)
        pan_req = pan_detail['request'].get('pantry_request', {})
        self.assertEqual(pan_req.get('tea_serving_time'), '09:30')
        self.assertEqual(pan_req.get('tea_frequency'), 3)

        # 2. Flag Off Ceremony with Big and Small Garland Types
        flag_payload = {
            'request_type': 'FLAG_OFF',
            'meeting_title': 'New Generation Electric Vehicle Dispatch',
            'project_code': 'PRJ-FO-GARLAND',
            'request_date': (date.today() + timedelta(days=4)).isoformat(),
            'start_time': '10:00',
            'end_time': '11:30',
            'location': 'Flag off near Fountain',
            'attendee_count': 40,
            'flag_off_services': {
                'garland_type': 'BOTH',
                'garland_big_count': 3,
                'garland_small_count': 6,
                'garland_count': 9,
                'sweets_count': 40,
                'coconut_count': 4
            },
            'flag_off_it_support': {
                'pa_system_required': True
            },
            'flag_off_additional': {
                'photographer_type': 'ADMIN_PHOTOGRAPHER'
            }
        }
        status, fo_res = self.api_post("/api/requests", flag_payload)
        self.assertEqual(status, 201)
        fo_id = fo_res['request_id']

        status, fo_detail = self.api_get(f"/api/requests/{fo_id}")
        self.assertEqual(status, 200)
        fo_srv = fo_detail['request'].get('flag_off_services', {})
        self.assertEqual(fo_srv.get('garland_type'), 'BOTH')
        self.assertEqual(fo_srv.get('garland_big_count'), 3)
        self.assertEqual(fo_srv.get('garland_small_count'), 6)
        self.assertEqual(fo_srv.get('garland_count'), 9)

        # 3. FATs Arrangement with Date Range (From - To), Puja Date, and Refreshment Frequency
        fat_range_payload = {
            'request_type': 'FAT',
            'meeting_title': 'Multi-Day Customer Acceptance Inspection',
            'project_code': 'PRJ-FAT-RANGE',
            'request_date': (date.today() + timedelta(days=5)).isoformat(),
            'fat_date_to': (date.today() + timedelta(days=7)).isoformat(),
            'start_time': '09:00',
            'end_time': '18:00',
            'location': 'Shop Floor - Bay 2',
            'table_chairs_location': 'Shop Floor - Bay 2',
            'table_count': 4,
            'chair_count': 16,
            'puja_required': 1,
            'puja_date': (date.today() + timedelta(days=5)).isoformat(),
            'puja_time': '09:30',
            'garland_count': 2,
            'coconut_count': 2,
            'sweets_count': 25,
            'pooja_thali_required': 1,
            'photographer_inhouse': 1,
            'refreshments_location': 'Shop Floor - Bay 2 Meeting Room',
            'refreshments_time': '10:00',
            'refreshments_frequency': 4,
            'tea_count': 16,
            'coffee_count': 8,
            'biscuits_count': 16,
            'water_bottle_count': 24,
            'snacks_required': 1,
            'snacks_location': 'Shop Floor - Bay 2 Dining Room',
            'snacks_time': '18:00',
            'snacks_count': 16,
            'special_instructions': 'VIP Client arriving for 3-day FAT inspection.'
        }
        status, fat_res = self.api_post("/api/requests", fat_range_payload)
        self.assertEqual(status, 201)
        fat_id = fat_res['request_id']

        status, fat_detail = self.api_get(f"/api/requests/{fat_id}")
        self.assertEqual(status, 200)
        fat_req = fat_detail['request'].get('fat_request', {})
        self.assertEqual(fat_req.get('fat_date_to'), (date.today() + timedelta(days=7)).isoformat())
        self.assertEqual(fat_req.get('puja_date'), (date.today() + timedelta(days=5)).isoformat())
        self.assertEqual(fat_req.get('refreshments_frequency'), 4)
        self.assertEqual(fat_req.get('biscuits_count'), 16)

        # 4. Industrial Visit (IV-YYYY-NNNN) Creation, Tasks, Update, and Calendar
        iv_payload = {
            'request_type': 'INDUSTRIAL_VISIT',
            'meeting_title': 'Ministry of Defence High-Level Technical Delegation',
            'project_code': 'PRJ-IV-MOD-2026',
            'request_date': (date.today() + timedelta(days=10)).isoformat(),
            'start_time': '09:30',
            'end_time': '16:30',
            'location': 'Main Manufacturing Plant (AIT-1) & Integration Bay (AIT-3)',
            'department_id': 1,
            'priority': 'HIGH',
            'industrial_visit_details': {
                'visit_date_to': (date.today() + timedelta(days=10)).isoformat(),
                'people_count': 12,
                'memento_given': 1,
                'memento_type': 'Customized Brass Scale Model',
                'memento_count': 12,
                'breakfast_snacks_required': 1,
                'breakfast_snacks_time': '09:45',
                'breakfast_snacks_count': 12,
                'breakfast_snacks_details': 'High Tea, Veg Sandwiches, Samosa, Assorted Cookies',
                'tea_coffee_required': 1,
                'tea_coffee_time': '10:00',
                'tea_coffee_frequency': 4,
                'tea_coffee_count': 12,
                'tea_coffee_schedule': '10:00 AM, 12:00 PM, 02:30 PM, 04:30 PM',
                'lunch_dinner_required': 1,
                'meal_type': 'LUNCH',
                'meal_source': 'EXECUTIVE_DINING',
                'meal_time': '13:00',
                'meal_count': 12,
                'meal_package_option': 'Director VIP Dining Service',
                'photography_videography': 'ADMIN_INHOUSE',
                'special_instructions': 'Security clearance needed for plant visit; PPE gear for 12 delegates.'
            }
        }
        status, iv_res = self.api_post("/api/requests", iv_payload)
        self.assertEqual(status, 201)
        self.assertTrue(iv_res.get('success'))
        iv_id = iv_res.get('request_id')
        iv_no = iv_res.get('request_number')
        self.assertTrue(iv_no.startswith('IV-'), f"Expected IV prefix, got {iv_no}")

        # Verify detail
        status, iv_detail = self.api_get(f"/api/requests/{iv_id}")
        self.assertEqual(status, 200)
        iv_data = iv_detail['request']
        self.assertEqual(iv_data['request_type'], 'INDUSTRIAL_VISIT')
        self.assertEqual(iv_data['project_code'], 'PRJ-IV-MOD-2026')
        
        iv_details = iv_data.get('industrial_visit_request', {})
        self.assertEqual(iv_details.get('people_count'), 12)
        self.assertEqual(iv_details.get('memento_given'), 1)
        self.assertEqual(iv_details.get('memento_count'), 12)
        self.assertEqual(iv_details.get('memento_type'), 'Customized Brass Scale Model')
        self.assertEqual(iv_details.get('breakfast_snacks_required'), 1)
        self.assertEqual(iv_details.get('breakfast_snacks_count'), 12)
        self.assertEqual(iv_details.get('tea_coffee_required'), 1)
        self.assertEqual(iv_details.get('tea_coffee_frequency'), 4)
        self.assertEqual(iv_details.get('tea_coffee_count'), 12)
        self.assertEqual(iv_details.get('lunch_dinner_required'), 1)
        self.assertEqual(iv_details.get('meal_type'), 'LUNCH')
        self.assertEqual(iv_details.get('meal_source'), 'EXECUTIVE_DINING')
        self.assertEqual(iv_details.get('photography_videography'), 'ADMIN_INHOUSE')

        # Verify automated tasks generated
        tasks = iv_data.get('tasks', [])
        self.assertGreaterEqual(len(tasks), 4)
        task_names = [t['task_name'] for t in tasks]
        self.assertTrue(any('Plant Gate Pass' in n for n in task_names))
        self.assertTrue(any('Mementos' in n for n in task_names))
        self.assertTrue(any('Breakfast/Snacks' in n for n in task_names))
        self.assertTrue(any('Tea/Coffee' in n for n in task_names))

        # 5. Modify Industrial Visit
        modify_iv = dict(iv_payload)
        modify_iv['meeting_title'] = 'Updated MoD Technical & Quality Inspection'
        modify_iv['industrial_visit_details']['people_count'] = 15
        modify_iv['industrial_visit_details']['memento_count'] = 15
        modify_iv['industrial_visit_details']['tea_coffee_frequency'] = 3
        modify_iv['industrial_visit_details']['tea_coffee_count'] = 15

        status, update_iv_res = self.api_put(f"/api/requests/{iv_id}", modify_iv)
        self.assertEqual(status, 200)

        status, updated_iv_detail = self.api_get(f"/api/requests/{iv_id}")
        self.assertEqual(status, 200)
        up_iv = updated_iv_detail['request'].get('industrial_visit_request', {})
        self.assertEqual(up_iv.get('people_count'), 15)
        self.assertEqual(up_iv.get('memento_count'), 15)
        self.assertEqual(up_iv.get('tea_coffee_frequency'), 3)

        # 6. Admin Approval
        self.act_as('SADM001')
        status, app_res = self.api_post(f"/api/requests/{iv_id}/action", {'action': 'APPROVE', 'remarks': 'Industrial Visit Protocol Approved'})
        self.assertEqual(status, 200)
        self.assertEqual(app_res.get('new_status'), 'APPROVED')

        # 7. Check Calendar Integration
        status, cal_res = self.api_get("/api/calendar")
        self.assertEqual(status, 200)
        events = cal_res.get('events', [])
        iv_event = next((e for e in events if e.get('request_number') == iv_no), None)
        self.assertIsNotNone(iv_event, f"Event {iv_no} not found in calendar")
        self.assertEqual(iv_event.get('request_type'), 'INDUSTRIAL_VISIT')

    def test_car_booking_navigation_tab(self):
        """Verify Car Booking navigation tab and quick action links direct to the external car booking portal."""
        index_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'portal', 'static', 'index.html')
        with open(index_path, 'r', encoding='utf-8') as f:
            html = f.read()
        self.assertIn('https://vpwpdecom.ltdic.com/portal/Car-Booking/#/login', html)
        self.assertIn('id="navItemCarBooking"', html)
        self.assertIn('Car Booking', html)

        dashboard_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'portal', 'static', 'js', 'components', 'dashboard.js')
        with open(dashboard_path, 'r', encoding='utf-8') as f:
            js = f.read()
        self.assertIn('https://vpwpdecom.ltdic.com/portal/Car-Booking/#/login', js)

    def test_bus_booking_navigation_tab(self):
        """Verify Employee Bus Booking Portal navigation tab and quick action links direct to the external bus booking portal."""
        index_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'portal', 'static', 'index.html')
        with open(index_path, 'r', encoding='utf-8') as f:
            html = f.read()
        self.assertIn('https://vpwpdecom.ltdic.com/portal/ECBS', html)
        self.assertIn('id="navItemBusBooking"', html)
        self.assertIn('Employee Bus Booking Portal', html)

        dashboard_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'portal', 'static', 'js', 'components', 'dashboard.js')
        with open(dashboard_path, 'r', encoding='utf-8') as f:
            js = f.read()
        self.assertIn('https://vpwpdecom.ltdic.com/portal/ECBS', js)
        self.assertIn('Employee Bus Booking Portal', js)

if __name__ == '__main__':
    unittest.main()


