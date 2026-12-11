"""
The release bundle, for real: unpack the newest dist/admin-portal-*.tar, install it with deploy.sh (Docker), and test the
running container against a fake domain controller that speaks real LDAP.

    python tests/docker_integration.py [path-to-bundle.tar]

Covers: install + health, first start from the clean database, sign-in order (domain first, then the database password:
PS 123456 / Admin@123), domain unreachable, wrong passwords, data kept / data removed, persistence across a restart, the
time zone, running as an unprivileged user, check-ldap, backup and restore, and cleanup (the data volume is deleted at the end).
Needs Docker. Exit code 1 when any check fails.
"""
import glob
import http.client
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from tests.fake_ldap import FakeLdap  # noqa: E402

PORT = 18765
CONTAINER = 'lt-admin-portal'
failures = 0


def check(name, ok, detail=''):
    global failures
    print(('PASS ' if ok else 'FAIL ') + name + (('  ' + str(detail)[:300]) if (not ok or os.environ.get('VERBOSE')) and detail != '' else ''))
    if not ok:
        failures += 1


class Browser:
    def __init__(self):
        self.cookie = None
        self.csrf = None

    def call(self, method, path, body=None):
        conn = http.client.HTTPConnection('127.0.0.1', PORT, timeout=30)
        headers = {'Accept': 'application/json'}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers['Content-Type'] = 'application/json'
        if self.cookie:
            headers['Cookie'] = self.cookie
        if self.csrf:
            headers['X-CSRF-Token'] = self.csrf
        conn.request(method, path, body=data, headers=headers)
        resp = conn.getresponse()
        raw = resp.read()
        for k, v in resp.getheaders():
            if k.lower() == 'set-cookie' and v.startswith('portal_session=') and v.split(';')[0] != 'portal_session=':
                self.cookie = v.split(';')[0]
        conn.close()
        try:
            parsed = json.loads(raw.decode())
        except ValueError:
            parsed = {}
        if isinstance(parsed, dict) and parsed.get('csrf_token'):
            self.csrf = parsed['csrf_token']
        return resp.status, parsed

    def login(self, ps, password):
        return self.call('POST', '/api/auth/login', {'employee_id': ps, 'password': password})


def run(cmd, cwd, input_text=None, timeout=300, env=None):
    # Git Bash on Windows rewrites /tmp/... arguments into Windows paths; a real Linux shell does not. Switch that off for the test.
    env = {**os.environ, 'MSYS_NO_PATHCONV': '1', 'MSYS2_ARG_CONV_EXCL': '*', **(env or {})}
    return subprocess.run(cmd, cwd=cwd, input=input_text, capture_output=True, text=True, timeout=timeout, env=env)


def bash_exe():
    """On Windows `bash` can be WSL's, which cannot run these paths; prefer Git Bash. Elsewhere plain bash."""
    for candidate in (os.environ.get('BASH_EXE'), 'C:/Program Files/Git/bin/bash.exe', 'C:/Program Files (x86)/Git/bin/bash.exe'):
        if candidate and os.path.exists(candidate):
            return candidate
    return 'bash'


def deploy(cwd, *args, input_text=None, timeout=300):
    return run([bash_exe(), 'deploy.sh', *args], cwd, input_text=input_text, timeout=timeout)


def docker(*args, input_text=None):
    return subprocess.run(['docker', *args], capture_output=True, text=True, input=input_text, timeout=120)


def wait_up(seconds=60):
    end = time.time() + seconds
    while time.time() < end:
        try:
            conn = http.client.HTTPConnection('127.0.0.1', PORT, timeout=3)
            conn.request('GET', '/api/auth/config')
            if conn.getresponse().status == 200:
                return True
        except OSError:
            pass
        time.sleep(1)
    return False


def main():
    bundle = sys.argv[1] if len(sys.argv) > 1 else max(glob.glob(os.path.join(ROOT, 'dist', 'admin-portal-*.tar')), key=os.path.getmtime)
    print('bundle:', bundle)
    work = tempfile.mkdtemp(prefix='portal-bundle-test-')
    fake = FakeLdap({'ldapuser1': {'password': 'Domain#Pass1', 'cn': 'LDAP, USER', 'mail': 'ldap.user@example.com', 'l': 'Powai'}}).start()
    try:
        # ------------------------------------------------------------------ unpack and configure like an administrator would
        with tarfile.open(bundle) as t:
            t.extractall(work)
        folder = os.path.join(work, os.listdir(work)[0])
        shutil.copy(os.path.join(folder, '.env.example'), os.path.join(folder, '.env'))
        with open(os.path.join(folder, '.env'), 'a') as f:
            f.write(f"\nPORTAL_PORT={PORT}\nPORTAL_BIND=127.0.0.1\nSMTP_ENABLED=false\n"
                    f"LDAP_URI_DIC=ldap://host.docker.internal:{fake.port}\nLDAP_URI_LTSB=ldap://host.docker.internal:{fake.port}\n"
                    "LDAP_START_TLS=false\nLDAP_ALLOW_INSECURE=true\nLDAP_CONNECT_TIMEOUT=2\n")   # a lab fake domain controller: no TLS
        check('the bundle contains the expected files', all(os.path.exists(os.path.join(folder, n)) for n in ('admin-portal-image.tar.gz', 'docker-compose.yml', '.env.example', 'deploy.sh', 'README-RHEL.md', 'SHA256SUMS', 'VERSION')))
        sums = run(['sha256sum', '-c', 'SHA256SUMS'], folder)
        check('the checksums in the bundle match its files', sums.returncode == 0, sums.stdout + sums.stderr)

        first = deploy(folder, 'install', timeout=400)
        check('deploy.sh install loads the image and starts a healthy portal', first.returncode == 0 and 'healthy' in first.stdout, first.stdout[-600:] + first.stderr[-600:])
        up = wait_up()
        check('the portal answers', up)
        if not (first.returncode == 0 and up):
            raise SystemExit('install failed: nothing else can be tested')
        check('install did not leave the placeholder LDAP address warning (they were set in .env)', 'still placeholders' not in first.stderr)

        # ------------------------------------------------------------------ production mode
        anon = Browser()
        st, cfg = anon.call('GET', '/api/auth/config')
        check('it runs in production mode (real sign-in)', cfg.get('mode') == 'ldap', cfg)
        logs = docker('logs', CONTAINER).stdout + docker('logs', CONTAINER).stderr
        check('the first start created the database from the bundled clean copy', 'First start: creating the database' in logs, logs[-300:])

        # ------------------------------------------------------------------ the example credentials: domain first, then the database
        admin = Browser()
        started = time.time()
        st, body = admin.login('123456', 'Admin@123')
        check('PS 123456 / Admin@123 signs in', st == 200, (st, body))
        check('it was accepted with the DATABASE password', 'Local password' in str(body.get('auth_source')), body.get('auth_source'))
        check('the domain controller was asked FIRST (and did not know 123456)', ('123456@ltdic.com', False) in fake.binds, fake.binds)
        check('the account is a Super Admin', (body.get('user') or {}).get('role_name') == 'SUPER_ADMIN')
        wrong = Browser().login('123456', 'Admin@124')
        check('a wrong password for 123456 is refused', wrong[0] == 401, wrong)
        check('an unknown PS number is refused', Browser().login('NOBODY1', 'Admin@123')[0] == 401)

        # ------------------------------------------------------------------ people kept, data removed
        users = {u['employee_id'] for u in admin.call('GET', '/api/users?include_inactive=true')[1].get('users', [])}
        kept = {'123456', '123456789', '1234', 'ADM202', 'MGR301'}
        check('the kept people are there', kept <= users, sorted(users))
        check('no demo person was added back', not ({'EMP101', 'EMP102', 'EMP103', 'ADM201', 'SADM001'} & users), sorted(users))
        check('all requests were removed', len(admin.call('GET', '/api/requests')[1].get('requests', [])) == 0)
        items = admin.call('GET', '/api/stationery/items')[1]
        item_list = items.get('items', items) if isinstance(items, dict) else items
        check('the stationery item master is kept', isinstance(item_list, list) and len(item_list) >= 21, len(item_list) if isinstance(item_list, list) else items)
        reqs = admin.call('GET', '/api/stationery/requirements')[1]
        req_list = reqs.get('requirements', reqs) if isinstance(reqs, dict) else reqs
        check('the stationery requirement data is kept', isinstance(req_list, list) and any(r.get('requirement_no') == 'STR-2026-0001' for r in req_list), str(reqs)[:200])
        rooms = admin.call('GET', '/api/conference-rooms')[1]
        room_list = rooms.get('rooms', rooms) if isinstance(rooms, dict) else rooms
        check('master data and rooms are kept', isinstance(room_list, list) and len(room_list) >= 3, str(rooms)[:200])

        # ------------------------------------------------------------------ a domain person (no database password at all)
        st, created = admin.call('POST', '/api/users', {'employee_id': 'LDAPUSER1', 'name': 'Ldap User', 'email': 'ldap.user@example.com', 'role_id': 1})
        check('the admin registers a domain person (no database password)', st == 200, (st, created))
        ldap_user = Browser()
        st, body = ldap_user.login('LDAPUSER1', 'Domain#Pass1')
        check('that person signs in with their DOMAIN password', st == 200 and 'Domain login' in str(body.get('auth_source')), (st, body.get('auth_source')))
        check('a wrong domain password is refused (there is no database password to fall back on)', Browser().login('LDAPUSER1', 'Wrong#Pass1')[0] == 401)
        st, body = Browser().login('LDAPUSER1', 'Admin@123')
        check("someone else's database password does not work for them", st == 401)

        # ------------------------------------------------------------------ the domain goes away
        fake.stop()
        t0 = time.time()
        st, body = Browser().login('123456', 'Admin@123')
        took = time.time() - t0
        check('domain unreachable: 123456 still signs in with the database password', st == 200 and 'Local password' in str(body.get('auth_source')), (st, body.get('auth_source')))
        check('and it is not slow (domain timeouts are short)', took < 12, f'{took:.1f}s')
        check('domain unreachable: a domain-only person is refused', Browser().login('LDAPUSER1', 'Domain#Pass1')[0] == 401)

        # ------------------------------------------------------------------ container properties
        check('the time zone is India (IST)', docker('exec', CONTAINER, 'date', '+%Z').stdout.strip() == 'IST', docker('exec', CONTAINER, 'date', '+%Z').stdout)
        check('it runs as an unprivileged user', docker('exec', CONTAINER, 'id', '-u').stdout.strip() == '10001')
        write = docker('exec', CONTAINER, 'sh', '-c', 'mkdir -p /app/data/attachments && echo x > /app/data/attachments/t && rm /app/data/attachments/t && echo ok')
        check('the data volume is writable (uploads work) on the read-only container', 'ok' in write.stdout, write.stderr)
        ro = docker('exec', CONTAINER, 'sh', '-c', 'touch /app/portal/x 2>&1; echo done')
        check('the application files themselves are read-only', 'done' in ro.stdout and ('Read-only' in ro.stdout or 'denied' in ro.stdout), ro.stdout)
        check('no secret is baked into the image (.env, other databases)', docker('exec', CONTAINER, 'sh', '-c', 'ls /app/.env /app/admin_portal.db 2>&1 | grep -c "No such file"').stdout.strip() == '2')

        # ------------------------------------------------------------------ the helper commands
        ldap_check = deploy(folder, 'check-ldap')
        check('check-ldap runs and reports the domain controller', 'host.docker.internal' in ldap_check.stdout and 'DNS: host.docker.internal' in ldap_check.stdout, ldap_check.stdout[-400:])
        status = deploy(folder, 'status')
        check('status reports healthy', 'Health  : healthy' in status.stdout, status.stdout[-300:])

        # ------------------------------------------------------------------ restart: nothing is lost, nothing is re-seeded
        again = deploy(folder, 'restart')
        check('restart succeeds', again.returncode == 0 and wait_up(), again.stdout[-300:] + again.stderr[-300:])
        logs = docker('logs', CONTAINER).stdout
        check('the second start leaves the database alone', 'Existing database found' in logs)
        after = Browser()
        after.login('123456', 'Admin@123')
        users_after = {u['employee_id'] for u in after.call('GET', '/api/users?include_inactive=true')[1].get('users', [])}
        check('the person added after the first start is still there', 'LDAPUSER1' in users_after)

        # ------------------------------------------------------------------ backup and restore
        backup = deploy(folder, 'backup')
        files = glob.glob(os.path.join(folder, 'backups', 'portal-*.tar.gz'))
        check('backup writes a file with the database inside', backup.returncode == 0 and files and 'portal.db' in tarfile.open(files[0]).getnames(), backup.stdout + backup.stderr)
        after.call('POST', '/api/users', {'employee_id': 'AFTERBK1', 'name': 'After Backup', 'email': 'after.backup@example.com', 'role_id': 1})
        restore = deploy(folder, 'restore', files[0], input_text='YES\n', timeout=200)
        check('restore succeeds', restore.returncode == 0 and wait_up(), restore.stdout[-300:] + restore.stderr[-300:])
        back = Browser()
        back.login('123456', 'Admin@123')
        users_back = {u['employee_id'] for u in back.call('GET', '/api/users?include_inactive=true')[1].get('users', [])}
        check('restore brings back the state at the time of the backup', 'LDAPUSER1' in users_back and 'AFTERBK1' not in users_back, sorted(users_back))

        # ------------------------------------------------------------------ HTTPS served by the portal itself
        cert = deploy(folder, 'make-cert', 'localhost')
        check('make-cert creates a certificate and key', cert.returncode == 0 and os.path.exists(os.path.join(folder, 'certs', 'portal.crt')) and os.path.exists(os.path.join(folder, 'certs', 'portal.key')), cert.stdout[-300:] + cert.stderr[-300:])
        with open(os.path.join(folder, '.env'), 'a') as f:
            f.write('\nSSL_CERTFILE=/app/certs/portal.crt\nSSL_KEYFILE=/app/certs/portal.key\n')
        tls = deploy(folder, 'restart')
        check('with a certificate the portal restarts healthy (the health check follows the https switch)', tls.returncode == 0, tls.stdout[-300:] + tls.stderr[-300:])
        import ssl
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        try:
            c = http.client.HTTPSConnection('127.0.0.1', PORT, timeout=10, context=ctx)
            c.request('GET', '/api/auth/config')
            r = c.getresponse()
            body = r.read().decode()
            check('the portal answers over HTTPS', r.status == 200 and 'ldap' in body, (r.status, body[:100]))
            sec = {k.lower(): v for k, v in r.getheaders()}
            check('and sends the HSTS header', 'strict-transport-security' in sec)
        except Exception as ex:
            check('the portal answers over HTTPS', False, repr(ex))

        # ------------------------------------------------------------------ the MODE=development guard
        with open(os.path.join(folder, '.env'), 'a') as f:
            f.write('\nMODE=development\n')
        guarded = deploy(folder, 'restart')
        check('deploy.sh refuses to run with MODE=development', guarded.returncode != 0 and 'MODE=development' in (guarded.stdout + guarded.stderr))
    finally:
        try:
            fake.stop()
        except Exception:
            pass
        gone = deploy(folder, 'uninstall', '--purge', input_text='DELETE\n') if 'folder' in locals() else None
        shutil.rmtree(work, ignore_errors=True)
        left = docker('volume', 'ls', '-q', '--filter', 'name=lt-admin-portal-data').stdout.strip()
        print('cleanup: data volume removed' if not left else 'cleanup: VOLUME STILL PRESENT ' + left + '\n' + ((gone.stdout + gone.stderr)[-500:] if gone else ''))
        if left:
            docker('volume', 'rm', 'lt-admin-portal-data')
    print(f'\n{failures} CHECK(S) FAILED' if failures else '\nALL DOCKER BUNDLE CHECKS PASSED')
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
