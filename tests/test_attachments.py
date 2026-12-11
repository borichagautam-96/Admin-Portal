"""
Real file attachments on a request: upload (raw bytes), storage outside the web root, access-controlled download,
and the checks that refuse bad uploads (type, contents, size, count, missing security token).

Runs against a freshly seeded temporary database and its own HTTP server.
"""

import http.client
import json
import os
import socketserver
import sys
import tempfile
import threading
import time
import unittest
import urllib.parse

os.environ['MODE'] = 'development'
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_TMP = tempfile.mkdtemp(prefix='attachments_test_')
os.environ['ADMIN_PORTAL_DB'] = os.path.join(_TMP, 'portal.db')
os.environ['ATTACHMENTS_DIR'] = os.path.join(_TMP, 'uploads')

from portal import db        # noqa: E402
from portal import server    # noqa: E402

PORT = 8141
PDF = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'
PNG = b'\x89PNG\r\n\x1a\n' + b'\x00' * 32


class Client:
    def __init__(self):
        self.cookie = None
        self.csrf = None

    def request(self, method, path, body=None, headers=None, raw=None, csrf=True):
        conn = http.client.HTTPConnection('127.0.0.1', PORT, timeout=15)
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
        h.update(headers or {})
        conn.request(method, path, body=data, headers=h)
        resp = conn.getresponse()
        payload = resp.read()
        out_headers = {k.lower(): v for k, v in resp.getheaders()}
        for k, v in resp.getheaders():
            if k.lower() == 'set-cookie' and v.startswith('portal_session='):
                self.cookie = v.split(';')[0]
        conn.close()
        try:
            parsed = json.loads(payload.decode())
        except ValueError:
            parsed = payload
        if isinstance(parsed, dict) and parsed.get('csrf_token'):
            self.csrf = parsed['csrf_token']
        return resp.status, parsed, out_headers

    def login(self, ps):
        st, d, _ = self.request('POST', '/api/auth/login', {'employee_id': ps, 'password': 'x'})
        assert st == 200, (ps, st, d)
        return self

    def upload(self, req_id, name, data, content_type='application/octet-stream', csrf=True, extra=None):
        headers = {'Content-Type': content_type, 'X-File-Name': urllib.parse.quote(name)}
        headers.update(extra or {})
        return self.request('POST', f'/api/requests/{req_id}/attachments', raw=data, headers=headers, csrf=csrf)


class AttachmentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init_db()
        server._FAILED_LOGINS.clear()
        socketserver.ThreadingTCPServer.allow_reuse_address = True
        cls.httpd = socketserver.ThreadingTCPServer(('127.0.0.1', PORT), server.AdminPortalHandler)
        cls.httpd.daemon_threads = True
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        time.sleep(0.6)
        cls.owner = Client().login('EMP101')
        cls.other = Client().login('EMP102')
        cls.admin = Client().login('MGR301')

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def make_request(self, client=None):
        st, d, _ = (client or self.owner).request('POST', '/api/requests', {
            'request_type': 'PANTRY', 'meeting_title': 'Attachment test', 'project_code': 'ATT-1',
            'request_date': '2099-01-05', 'start_time': '10:00', 'end_time': '11:00',
            'location': 'Boardroom', 'total_attendees': 4, 'internal_attendees': 4,
        })
        self.assertEqual(st, 201, d)
        return d['request_id']

    def attachments_of(self, client, rid):
        st, d, _ = client.request('GET', f'/api/requests/{rid}')
        self.assertEqual(st, 200, d)
        return d['request']['attachments']

    # ------------------------------------------------------------------ the happy path
    def test_upload_is_stored_listed_and_downloads_byte_for_byte(self):
        rid = self.make_request()
        st, d, _ = self.owner.upload(rid, 'Seating Plan.pdf', PDF)
        self.assertEqual(st, 201, d)
        self.assertEqual(d['file_name'], 'Seating Plan.pdf')

        rows = self.attachments_of(self.owner, rid)
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertTrue(row['has_file'])
        self.assertNotIn('stored_name', row, 'the on-disk name is never sent to the browser')
        self.assertEqual(row['file_type'], 'application/pdf')

        st, body, headers = self.owner.request('GET', f"/api/attachments/{row['id']}/download")
        self.assertEqual(st, 200)
        self.assertEqual(body, PDF, 'the same bytes come back')
        self.assertEqual(headers['content-type'], 'application/octet-stream', 'always a download, never rendered')
        self.assertIn('attachment', headers['content-disposition'])
        self.assertIn('Seating Plan.pdf', urllib.parse.unquote(headers['content-disposition']))

    def test_file_is_stored_outside_the_web_root_under_a_random_name(self):
        rid = self.make_request()
        self.owner.upload(rid, 'My Secret Name.png', PNG)
        folder = server.attachments_dir()
        self.assertEqual(os.path.abspath(folder), os.path.abspath(os.environ['ATTACHMENTS_DIR']))
        self.assertFalse(os.path.abspath(folder).startswith(os.path.abspath(server.STATIC_DIR)), 'not inside static/')
        names = os.listdir(folder)
        self.assertTrue(names)
        self.assertFalse(any('Secret' in n for n in names), 'the person-chosen name is not used on disk')

    def test_an_admin_can_attach_and_download_on_someone_elses_request(self):
        rid = self.make_request()
        st, d, _ = self.admin.upload(rid, 'Approval note.txt', b'approved by facilities\n')
        self.assertEqual(st, 201, d)
        attachment_id = self.attachments_of(self.owner, rid)[0]['id']
        st, body, _ = self.owner.request('GET', f'/api/attachments/{attachment_id}/download')
        self.assertEqual((st, body), (200, b'approved by facilities\n'))

    # ------------------------------------------------------------------ access control
    def test_another_employee_cannot_upload_to_or_download_from_it(self):
        rid = self.make_request()
        self.owner.upload(rid, 'plan.pdf', PDF)
        attachment_id = self.attachments_of(self.owner, rid)[0]['id']
        st, _, _ = self.other.upload(rid, 'x.pdf', PDF)
        self.assertEqual(st, 404)
        st, _, _ = self.other.request('GET', f'/api/attachments/{attachment_id}/download')
        self.assertEqual(st, 404)
        self.assertEqual(len(self.attachments_of(self.owner, rid)), 1, 'nothing was added')

    def test_signed_out_visitors_get_nothing(self):
        rid = self.make_request()
        self.owner.upload(rid, 'plan.pdf', PDF)
        attachment_id = self.attachments_of(self.owner, rid)[0]['id']
        st, _, _ = Client().request('GET', f'/api/attachments/{attachment_id}/download')
        self.assertEqual(st, 401)
        st, _, _ = Client().upload(rid, 'plan.pdf', PDF)
        self.assertIn(st, (401, 403))

    def test_upload_needs_the_security_token(self):
        rid = self.make_request()
        st, _, _ = self.owner.upload(rid, 'plan.pdf', PDF, csrf=False)
        self.assertEqual(st, 403)
        self.assertEqual(self.attachments_of(self.owner, rid), [])

    # ------------------------------------------------------------------ what is refused
    def test_disallowed_file_types_are_refused(self):
        rid = self.make_request()
        for name in ('virus.exe', 'page.html', 'script.js', 'archive.zip', 'noextension'):
            st, d, _ = self.owner.upload(rid, name, b'hello')
            self.assertEqual(st, 400, (name, d))
        self.assertEqual(self.attachments_of(self.owner, rid), [])

    def test_contents_must_match_the_extension(self):
        rid = self.make_request()
        st, d, _ = self.owner.upload(rid, 'renamed.pdf', b'MZ\x90\x00 this is a program')
        self.assertEqual(st, 400, d)
        st, d, _ = self.owner.upload(rid, 'renamed.png', PDF)
        self.assertEqual(st, 400, d)
        st, d, _ = self.owner.upload(rid, 'binary.txt', b'abc\x00def')
        self.assertEqual(st, 400, d)
        self.assertEqual(self.attachments_of(self.owner, rid), [])

    def test_size_limit_and_empty_files(self):
        rid = self.make_request()
        st, d, _ = self.owner.upload(rid, 'big.pdf', PDF + b'0' * server.MAX_ATTACHMENT_BYTES)
        self.assertEqual(st, 413, d)
        st, d, _ = self.owner.upload(rid, 'empty.pdf', b'')
        self.assertEqual(st, 400, d)
        st, d, _ = self.owner.upload(rid, 'ok.pdf', PDF + b'0' * 100000)
        self.assertEqual(st, 201, d)

    def test_a_json_body_is_not_accepted_any_more(self):
        rid = self.make_request()
        st, d, _ = self.owner.request('POST', f'/api/requests/{rid}/attachments', {'file_name': 'fake.pdf', 'file_size': '1 MB'})
        self.assertEqual(st, 415, d)
        self.assertEqual(self.attachments_of(self.owner, rid), [], 'the old placeholder registration is gone')

    def test_a_request_holds_a_limited_number_of_files(self):
        rid = self.make_request()
        for i in range(server.MAX_ATTACHMENTS_PER_REQUEST):
            st, d, _ = self.owner.upload(rid, f'f{i}.txt', b'x')
            self.assertEqual(st, 201, (i, d))
        st, d, _ = self.owner.upload(rid, 'one-too-many.txt', b'x')
        self.assertEqual(st, 400, d)

    # ------------------------------------------------------------------ nasty file names
    def test_path_tricks_in_the_file_name_are_flattened(self):
        rid = self.make_request()
        st, d, _ = self.owner.upload(rid, '../../../etc/evil.pdf', PDF)
        self.assertEqual(st, 201, d)
        self.assertEqual(d['file_name'], 'evil.pdf')
        st, d, _ = self.owner.upload(rid, '..\\..\\windows\\evil2.pdf', PDF)
        self.assertEqual(st, 201, d)
        self.assertEqual(d['file_name'], 'evil2.pdf')

    def test_header_injection_through_the_name_is_neutralised(self):
        rid = self.make_request()
        st, d, _ = self.owner.upload(rid, 'a"b\r\nSet-Cookie: x=1.pdf', PDF)
        self.assertEqual(st, 201, d)
        attachment_id = self.attachments_of(self.owner, rid)[-1]['id']
        st, _, headers = self.owner.request('GET', f'/api/attachments/{attachment_id}/download')
        self.assertEqual(st, 200)
        self.assertNotIn('x=1', headers.get('set-cookie', ''))
        self.assertNotIn('\n', headers['content-disposition'])

    # ------------------------------------------------------------------ older placeholder rows
    def test_an_attachment_can_be_removed_and_its_file_goes_with_it(self):
        rid = self.make_request()
        self.owner.upload(rid, 'plan.pdf', PDF)
        self.owner.upload(rid, 'keep.pdf', PDF)
        rows = self.attachments_of(self.owner, rid)
        self.assertEqual(len(rows), 2)
        gone = [r for r in rows if r['file_name'] == 'plan.pdf'][0]
        before = set(os.listdir(server.attachments_dir()))

        st, d, _ = self.owner.request('DELETE', f"/api/attachments/{gone['id']}")
        self.assertEqual((st, d.get('success')), (200, True), d)
        self.assertEqual([r['file_name'] for r in self.attachments_of(self.owner, rid)], ['keep.pdf'])
        self.assertEqual(len(before) - len(os.listdir(server.attachments_dir())), 1, 'the stored copy is deleted too')
        self.assertEqual(self.owner.request('GET', f"/api/attachments/{gone['id']}/download")[0], 404)
        self.assertEqual(self.owner.request('DELETE', f"/api/attachments/{gone['id']}")[0], 404, 'a second delete finds nothing')

        conn = db.get_db()
        logged = conn.execute("SELECT COUNT(*) AS n FROM audit_logs WHERE request_id = ? AND action = 'DELETE_ATTACHMENT'", (rid,)).fetchone()['n']
        conn.close()
        self.assertEqual(logged, 1, 'the removal is in the audit trail')

    def test_only_the_owner_or_an_admin_can_remove_a_file(self):
        rid = self.make_request()
        self.owner.upload(rid, 'plan.pdf', PDF)
        att = self.attachments_of(self.owner, rid)[0]['id']
        self.assertEqual(self.other.request('DELETE', f'/api/attachments/{att}')[0], 404)            # someone else's request
        self.assertIn(Client().request('DELETE', f'/api/attachments/{att}')[0], (401, 403))          # signed out
        self.assertEqual(self.owner.request('DELETE', f'/api/attachments/{att}', csrf=False)[0], 403)  # needs the security token
        self.assertEqual(len(self.attachments_of(self.owner, rid)), 1, 'nothing was removed by those')
        self.assertEqual(self.admin.request('DELETE', f'/api/attachments/{att}')[0], 200)            # an admin may

    def test_files_on_a_finished_request_are_removed_by_an_admin_only(self):
        rid = self.make_request()
        self.owner.upload(rid, 'plan.pdf', PDF)
        att = self.attachments_of(self.owner, rid)[0]['id']
        conn = db.get_db()
        conn.execute("UPDATE requests SET status = 'COMPLETED' WHERE id = ?", (rid,))
        conn.commit()
        conn.close()
        st, d, _ = self.owner.request('DELETE', f'/api/attachments/{att}')
        self.assertEqual(st, 409, d)
        self.assertEqual(len(self.attachments_of(self.owner, rid)), 1)
        self.assertEqual(self.admin.request('DELETE', f'/api/attachments/{att}')[0], 200)

    def test_old_placeholder_rows_are_listed_but_have_no_file(self):
        conn = db.get_db()
        row = conn.execute("SELECT id, request_id FROM attachments WHERE stored_name IS NULL LIMIT 1").fetchone()
        owner_id = conn.execute("SELECT created_by_id FROM requests WHERE id = ?", (row['request_id'],)).fetchone()['created_by_id']
        conn.close()
        self.assertIsNotNone(row, 'the seed data has placeholder attachments')
        st, _, _ = self.admin.request('GET', f"/api/attachments/{row['id']}/download")
        self.assertEqual(st, 404)
        st, d, _ = self.admin.request('GET', f"/api/requests/{row['request_id']}")
        placeholder = next(a for a in d['request']['attachments'] if a['id'] == row['id'])
        self.assertFalse(placeholder['has_file'])
        self.assertTrue(owner_id)


if __name__ == '__main__':
    unittest.main()
