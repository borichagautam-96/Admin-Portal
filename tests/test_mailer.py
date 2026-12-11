"""
E-mail notifications: queueing, formal wording, delivery, retry and scheduled letters.

Runs against a temporary copy of the database and a local stand-in SMTP server, so no real mail is ever sent.
"""

import email
import email.header
import os
import shutil
import socket
import socketserver
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_TMP = tempfile.mkdtemp(prefix='mailer_test_')
_DB = os.path.join(_TMP, 'portal.db')
# A freshly seeded database: the tests must not depend on whichever users the live one has right now.
os.environ['ADMIN_PORTAL_DB'] = _DB
os.environ['MODE'] = 'development'
sys.path.insert(0, ROOT)

from portal import db        # noqa: E402
from portal import mailer    # noqa: E402
from portal import server    # noqa: E402

RECEIVED = []        # (recipient, raw message) for everything the stand-in relay accepted


class Relay(socketserver.StreamRequestHandler):
    """A minimal SMTP server: accepts every message and remembers it."""

    def handle(self):
        def say(text):
            self.wfile.write((text + '\r\n').encode())
        say('220 relay ready')
        rcpt, body, in_data = None, [], False
        for raw in self.rfile:
            line = raw.decode('utf-8', 'replace').rstrip('\r\n')
            if in_data:
                if line == '.':
                    RECEIVED.append((rcpt, '\n'.join(body)))
                    in_data, body = False, []
                    say('250 queued')
                else:
                    body.append(line[1:] if line.startswith('..') else line)
                continue
            word = line.upper()
            if word.startswith('RCPT TO'):
                rcpt = line.split('<', 1)[1].split('>', 1)[0]
                say('250 ok')
            elif word.startswith('DATA'):
                in_data = True
                say('354 go ahead')
            elif word.startswith('QUIT'):
                say('221 bye')
                return
            else:
                say('250 ok')


def _text(raw):
    """Decoded plain-text and html parts of a received message."""
    msg = email.message_from_string(raw)
    parts = {p.get_content_type(): p.get_payload(decode=True).decode('utf-8') for p in msg.walk()
             if not p.is_multipart() and p.get_content_maintype() == 'text'}
    return msg, parts.get('text/plain', ''), parts.get('text/html', '')


class MailerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init_db()
        socketserver.ThreadingTCPServer.allow_reuse_address = True
        cls.relay = socketserver.ThreadingTCPServer(('127.0.0.1', 0), Relay)
        cls.relay_port = cls.relay.server_address[1]
        threading.Thread(target=cls.relay.serve_forever, daemon=True).start()
        conn = db.get_db()
        cls.user = conn.execute("""SELECT id, name, email FROM users WHERE is_active = 1 AND email LIKE '%@%.%'
                                   ORDER BY id LIMIT 1""").fetchone()
        conn.close()

    @classmethod
    def tearDownClass(cls):
        cls.relay.shutdown()
        cls.relay.server_close()
        shutil.rmtree(_TMP, ignore_errors=True)

    def setUp(self):
        RECEIVED.clear()
        patcher = mock.patch.dict(os.environ, {'SMTP_ENABLED': 'true', 'SMTP_HOST': '127.0.0.1',
                                               'SMTP_PORT': str(self.relay_port), 'SMTP_USE_TLS': 'false',
                                               'SMTP_FROM': 'admin-portal@lntpes.com', 'MAIL_REDIRECT_TO': ''})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.conn = db.get_db()
        self.conn.execute("DELETE FROM mail_outbox")
        self.conn.execute("DELETE FROM mail_marks")
        self.conn.commit()
        self.addCleanup(self.conn.close)

    def queued(self):
        return self.conn.execute("SELECT * FROM mail_outbox ORDER BY id").fetchall()

    def test_notification_is_queued_as_a_formal_letter(self):
        server.create_notification(self.conn, self.user['id'], None, 'REQUEST_APPROVED',
                                   'Request CR-1 Approved', 'Your booking has been approved. Admin remarks: None')
        rows = self.queued()
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row['to_addr'], self.user['email'])
        self.assertTrue(row['subject'].startswith('Approved: Request CR-1 Approved'), row['subject'])
        self.assertIn('Dear ' + self.user['name'], row['body_text'])
        self.assertIn('Regards,', row['body_text'])
        self.assertIn('Administration Services, SSC', row['body_text'])
        self.assertIn('system-generated', row['body_html'])
        self.assertEqual(row['status'], 'PENDING')

    def test_request_details_are_included(self):
        req = self.conn.execute("SELECT id, request_number, meeting_title FROM requests ORDER BY id LIMIT 1").fetchone()
        if not req:
            self.skipTest('no request in the database')
        server.create_notification(self.conn, self.user['id'], req['id'], 'REQUEST_SUBMITTED', 'Submitted', 'ok')
        text = self.queued()[0]['body_text']
        self.assertIn(req['request_number'], text)
        self.assertIn('Status', text)

    def booking(self):
        row = self.conn.execute("""SELECT r.id FROM requests r JOIN conference_bookings cb ON cb.request_id = r.id
                                   ORDER BY r.id LIMIT 1""").fetchone()
        if not row:
            self.skipTest('no conference booking in the database')
        return row['id']

    def test_approved_letter_follows_the_formal_sample(self):
        rid = self.booking()
        server.create_notification(self.conn, self.user['id'], rid, 'REQUEST_APPROVED', 'x', 'y',
                                   mail={'approved_by': 'Admin Manager'})
        row = self.queued()[0]
        self.assertTrue(row['subject'].startswith('Approved: '), row['subject'])
        for needle in ('Your booking has been approved.', 'Venue', 'When', 'Purpose', 'Approved by', 'Admin Manager',
                       'View Request', 'Regards,'):
            self.assertIn(needle, row['body_text'])
        self.assertRegex(row['body_text'], r'\(\d+ hours?')

    def test_approval_required_letter_names_the_requester_and_the_deadline(self):
        rid = self.booking()
        server.create_notification(self.conn, self.user['id'], rid, 'NEW_INCOMING_REQUEST', 'x', 'y')
        row = self.queued()[0]
        self.assertTrue(row['subject'].startswith('Action Required: Approval of '), row['subject'])
        for needle in ('Requested by', '(PS ', 'Date and time', 'escalated to the next level', '48 hours', 'Review Request'):
            self.assertIn(needle, row['body_text'])

    def test_rejection_letter_gives_the_reason_and_apologises(self):
        rid = self.booking()
        server.create_notification(self.conn, self.user['id'], rid, 'REQUEST_REJECTED', 'x', 'y',
                                   mail={'reason': 'Reserved for a management review.'})
        row = self.queued()[0]
        self.assertTrue(row['subject'].startswith('Update on Your '), row['subject'])
        for needle in ('We regret to inform you', 'Reason: Reserved for a management review.',
                       'We apologise for the inconvenience.', 'Book an Alternative'):
            self.assertIn(needle, row['body_text'])

    def test_laptop_gate_pass_letter(self):
        from portal import device_forms
        form = {'form_type': 'laptop_gate_pass'}
        if 'laptop_gate_pass' not in device_forms.FORM_TYPES:
            form = {'form_type': next(k for k, v in device_forms.FORM_TYPES.items() if v['kind'] == 'laptop')}
        data = {'make_model': 'Dell Latitude 5440', 'serial_no': 'SN123', 'date_of_issue': '2026-11-05',
                'valid_upto': '2027-02-05'}
        detail = device_forms._decision_mail(form, data, 'LGP-0231', {'name': 'Mr. Sharma', 'role_name': 'DEPARTMENT_HEAD'},
                                             'approve', '')
        self.assertIn('Issued', detail['subject'])
        self.assertIn('LGP-0231', detail['subject'])
        self.assertIn('approved by Mr. Sharma (Department Head)', detail['intro'])
        self.assertIn('returned on or before the expiry date', detail['outro'])
        labels = dict(detail['rows'])
        self.assertEqual(labels['Device'], 'Dell Latitude 5440, Serial No. SN123')
        self.assertIn('5 November 2026', labels['Valid from – to'])
        self.assertTrue(mailer.queue_mail(self.conn, self.user['id'], 'DEVICE_FORM', None, 'Form LGP-0231 approved', 'ok',
                                          detail=detail))
        self.assertIn('Department Head', self.queued()[0]['body_text'])

    def test_user_typed_text_cannot_inject_markup_or_headers(self):
        server.create_notification(self.conn, self.user['id'], None, 'REQUEST_REJECTED',
                                  'Bad\r\nBcc: attacker@evil.test <script>x</script>',
                                  'Reason: <img src=x onerror=alert(1)>')
        row = self.queued()[0]
        self.assertNotIn('\n', row['subject'])
        self.assertNotIn('\r', row['subject'])
        self.assertNotIn('<script>', row['body_html'])
        self.assertNotIn('<img src=x', row['body_html'])          # the only picture is the portal's own logo
        self.assertIn('&lt;img', row['body_html'])

    def test_nothing_queued_when_mail_is_off_or_event_muted(self):
        with mock.patch.dict(os.environ, {'SMTP_ENABLED': 'false'}):
            server.create_notification(self.conn, self.user['id'], None, 'REQUEST_APPROVED', 't', 'm')
        with mock.patch.dict(os.environ, {'MAIL_DISABLED_EVENTS': 'STATUS_UPDATE, DEVICE_FORM'}):
            server.create_notification(self.conn, self.user['id'], None, 'STATUS_UPDATE', 't', 'm')
        self.assertEqual(self.queued(), [])

    def test_redirect_sends_everything_to_one_test_address(self):
        with mock.patch.dict(os.environ, {'MAIL_REDIRECT_TO': 'tester@lntpes.com'}):
            server.create_notification(self.conn, self.user['id'], None, 'REQUEST_APPROVED', 't', 'm')
        self.assertEqual(self.queued()[0]['to_addr'], 'tester@lntpes.com')

    def test_users_without_a_usable_address_are_skipped(self):
        self.assertFalse(mailer.queue_mail(self.conn, 999999, 'REQUEST_APPROVED', None, 't', 'm'))
        self.assertEqual(self.queued(), [])

    def test_delivery_through_the_relay(self):
        server.create_notification(self.conn, self.user['id'], None, 'NEW_INCOMING_REQUEST',
                                   'New Request: CR-9', 'Rahul submitted a request – please review.')
        self.assertEqual(mailer.deliver_pending(self.conn), 1)
        self.assertEqual(self.queued()[0]['status'], 'SENT')
        self.assertEqual(len(RECEIVED), 1)
        rcpt, raw = RECEIVED[0]
        self.assertEqual(rcpt, self.user['email'])
        msg, text, html = _text(raw)
        self.assertEqual(str(email.header.make_header(email.header.decode_header(msg['Subject']))),
                         'Action Required: New Request: CR-9')
        self.assertIn('admin-portal@lntpes.com', msg['From'])
        self.assertEqual(msg['Auto-Submitted'], 'auto-generated')
        self.assertIn('please review', text)
        self.assertIn('Open in Portal', html)
        self.assertIn('cid:ltlogo', html)
        self.assertIn('image/png', [part.get_content_type() for part in msg.walk()])      # the logo travels with the mail

    def test_unreachable_relay_retries_then_gives_up(self):
        probe = socket.socket()
        probe.bind(('127.0.0.1', 0))
        closed_port = probe.getsockname()[1]
        probe.close()
        with mock.patch.dict(os.environ, {'SMTP_PORT': str(closed_port)}):
            server.create_notification(self.conn, self.user['id'], None, 'REQUEST_APPROVED', 't', 'm')
            self.assertEqual(mailer.deliver_pending(self.conn), 0)
            row = self.queued()[0]
            self.assertEqual((row['status'], row['attempts']), ('PENDING', 1))
            self.assertTrue(row['error'])
            # not due yet: the next pass leaves it alone
            mailer.deliver_pending(self.conn)
            self.assertEqual(self.queued()[0]['attempts'], 1)
            for _ in range(mailer.MAX_ATTEMPTS):
                self.conn.execute("UPDATE mail_outbox SET next_try = datetime('now', 'localtime', '-1 minute')")
                self.conn.commit()
                mailer.deliver_pending(self.conn)
        self.assertEqual(self.queued()[0]['status'], 'FAILED')
        # the relay comes back: a failed mail is not resent, new ones flow again
        server.create_notification(self.conn, self.user['id'], None, 'REQUEST_APPROVED', 't2', 'm')
        self.assertEqual(mailer.deliver_pending(self.conn), 1)

    def test_overdue_requests_are_escalated_once(self):
        req = self.conn.execute("SELECT id FROM requests ORDER BY id LIMIT 1").fetchone()
        if not req:
            self.skipTest('no request in the database')
        self.conn.execute("UPDATE requests SET status = 'SUBMITTED', updated_at = datetime('now', 'localtime', '-3 days'), "
                          "request_date = date('now', 'localtime', '+5 days') WHERE id = ?", (req['id'],))
        self.conn.commit()
        mailer.schedule_scan(self.conn)
        first = [r for r in self.queued() if r['event'] == 'PENDING_ESCALATION']
        self.assertTrue(first, 'no manager received the escalation')
        mailer.schedule_scan(self.conn)
        again = [r for r in self.queued() if r['event'] == 'PENDING_ESCALATION']
        self.assertEqual(len(again), len(first))

    # ------------------------------------------------------------------ the Admin team letter (To / Cc)
    ADMIN_TO = ['Talegaon.admin@larsentoubro.com', 'PRATHMESH.PATIL2@larsentoubro.com', 'Ashish.Kekare@LARSENTOUBRO.COM']
    ADMIN_CC = ['SIDDHARTH.RAJPUT@larsentoubro.com', 'Atul.Khedekar@larsentoubro.com']

    def set_admin_lists(self, to, cc, notify=True):
        from portal import email_service
        cfg = email_service._stored_notification_config(self.conn)
        email_service.update_it_notification_config(self.conn, dict(cfg, admin_to=to, admin_cc=cc, admin_notify=notify))

    def test_admin_alerts_are_one_letter_to_the_admin_team(self):
        self.set_admin_lists(self.ADMIN_TO, self.ADMIN_CC)
        server.notify_admin_team(self.conn, None, 'NEW_STATIONERY_REQUEST', 'New Stationery Requirement: ST-1', 'A submitted ST-1.')
        rows = self.queued()
        self.assertEqual(len(rows), 1, 'one letter for the whole team, and no second one to the Admin Manager')
        self.assertEqual([a.strip() for a in rows[0]['to_addr'].split(',')], self.ADMIN_TO)
        self.assertEqual([a.strip() for a in rows[0]['cc_addr'].split(',')], self.ADMIN_CC)
        self.assertIn('Dear Administration Team', rows[0]['body_text'])
        bell = self.conn.execute("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND notification_type = 'NEW_STATIONERY_REQUEST'",
                                 (server.ADMIN_ALERT_USER_ID,)).fetchone()['n']
        self.assertGreaterEqual(bell, 1, 'the Admin Manager still sees it in the bell')

        self.assertEqual(mailer.deliver_pending(self.conn), 1)
        msg, _, _ = _text(RECEIVED[-1][1])
        self.assertEqual([a.strip() for a in msg['To'].split(',')], self.ADMIN_TO)
        self.assertEqual([a.strip() for a in msg['Cc'].split(',')], self.ADMIN_CC)
        self.assertEqual(self.queued()[0]['status'], 'SENT')

    def test_without_admin_addresses_the_admin_manager_is_mailed_personally(self):
        self.set_admin_lists([], [])
        manager = self.conn.execute("SELECT email FROM users WHERE id = ?", (server.ADMIN_ALERT_USER_ID,)).fetchone()
        if not manager or not manager['email']:
            self.skipTest('the Admin Manager has no e-mail address')
        server.notify_admin_team(self.conn, None, 'NEW_STATIONERY_REQUEST', 'New Stationery Requirement: ST-2', 'x')
        rows = self.queued()
        self.assertEqual([r['to_addr'] for r in rows], [manager['email']])
        self.assertIsNone(rows[0]['cc_addr'])

    def test_admin_team_mail_can_be_switched_off_and_is_redirected_while_testing(self):
        self.set_admin_lists(self.ADMIN_TO, self.ADMIN_CC, notify=False)
        server.notify_admin_team(self.conn, None, 'NEW_STATIONERY_REQUEST', 't', 'm')
        self.assertTrue(all(r['cc_addr'] is None for r in self.queued()), 'switched off: nothing to the team')
        self.conn.execute("DELETE FROM mail_outbox")
        self.conn.commit()
        self.set_admin_lists(self.ADMIN_TO, self.ADMIN_CC)
        with mock.patch.dict(os.environ, {'MAIL_REDIRECT_TO': 'tester@example.com'}):
            server.notify_admin_team(self.conn, None, 'NEW_STATIONERY_REQUEST', 't', 'm')
        rows = self.queued()
        self.assertEqual((rows[0]['to_addr'], rows[0]['cc_addr']), ('tester@example.com', None))

    def test_a_person_in_both_to_and_cc_gets_one_copy(self):
        self.set_admin_lists(['a@larsentoubro.com', 'b@larsentoubro.com'], ['B@larsentoubro.com', 'c@larsentoubro.com'])
        server.notify_admin_team(self.conn, None, 'NEW_STATIONERY_REQUEST', 't', 'm')
        row = self.queued()[0]
        self.assertEqual(row['to_addr'], 'a@larsentoubro.com, b@larsentoubro.com')
        self.assertEqual(row['cc_addr'], 'c@larsentoubro.com')

    def test_mails_about_a_request_copy_every_admin(self):
        self.set_admin_lists(self.ADMIN_TO, self.ADMIN_CC)
        for event in ('REQUEST_APPROVED', 'REQUEST_REJECTED', 'BOOKING_REMINDER', 'STATIONERY_ISSUED'):
            server.create_notification(self.conn, self.user['id'], None, event, 't', 'm')
        rows = self.queued()
        self.assertEqual(len(rows), 4)
        for row in rows:
            self.assertEqual(row['to_addr'], self.user['email'])
            self.assertEqual(row['cc_addr'].split(', '), self.ADMIN_TO + self.ADMIN_CC, row['event'])
        self.assertEqual(mailer.deliver_pending(self.conn), 4)
        msg, _, _ = _text(RECEIVED[-1][1])
        self.assertEqual([a.strip() for a in msg['Cc'].split(',')], self.ADMIN_TO + self.ADMIN_CC)

    def test_device_forms_and_task_mails_do_not_copy_the_admins(self):
        self.set_admin_lists(self.ADMIN_TO, self.ADMIN_CC)
        for event in ('DEVICE_FORM', 'TASK_ASSIGNED'):
            server.create_notification(self.conn, self.user['id'], None, event, 't', 'm')
        self.assertEqual([r['cc_addr'] for r in self.queued()], [None, None])

    def test_no_admin_copy_when_switched_off_or_redirected(self):
        self.set_admin_lists(self.ADMIN_TO, self.ADMIN_CC, notify=False)
        server.create_notification(self.conn, self.user['id'], None, 'REQUEST_APPROVED', 't', 'm')
        self.set_admin_lists(self.ADMIN_TO, self.ADMIN_CC)
        with mock.patch.dict(os.environ, {'MAIL_REDIRECT_TO': 'tester@example.com'}):
            server.create_notification(self.conn, self.user['id'], None, 'REQUEST_APPROVED', 't', 'm')
        self.assertEqual([r['cc_addr'] for r in self.queued()], [None, None])

    def test_admin_outbox_endpoint_is_admin_only(self):
        # structural check: the route exists and is guarded like the other admin settings routes
        with open(os.path.join(ROOT, 'portal', 'server.py'), encoding='utf-8') as handle:
            src = handle.read()
        block = src.split("path == '/api/mail/outbox'", 1)[1][:200]
        self.assertIn('_is_admin', block)


if __name__ == '__main__':
    unittest.main()
