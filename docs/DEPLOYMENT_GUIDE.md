# Corporate Admin Services Portal - IT Hosting & Deployment Guide

This guide provides complete instructions for IT System Administrators and Infrastructure teams to host, configure, and maintain the **Corporate Admin Services Portal** on an on-premise Windows or Linux office server, virtual machine, or container.

---

## 1. System Architecture Overview

| Component | Technology | Description |
| :--- | :--- | :--- |
| **Backend Runtime** | Python 3.10+ (Standard Library) | Multi-threaded HTTP server (`portal/server.py`), REST API, RBAC simulation, scheduling conflict engine, and audit logging. |
| **Frontend UI** | HTML5 / CSS3 / Vanilla ES6 JS | Zero build-step architecture. No Node.js, npm, or webpack required. Static assets are served directly from `/static`. |
| **Database** | Embedded SQLite (`admin_portal.db`) | Self-contained, zero-configuration database with foreign key enforcement and transactional integrity. |
| **Authentication** | Domain login (`ad_auth.py`) | PS number + domain password verified over LDAP (domains `ltdic` and `ltsb`). The PS number must already have an account in the portal. Sessions are per browser (HttpOnly cookie). |
| **Notifications** | SMTP Relay (`email_service.py`) | Configurable corporate SMTP client for IT AV setup and admin alerts. |
| **Dependencies** | Python packages (`requirements.txt`) | Minimal external dependencies: `openpyxl` (Excel reports) and optional `ldap3` (Active Directory). |

---

## 2. Directory Structure & Files Included

```text
Admin-Portal/
├── portal/                  # The application (Python package, run with: python -m portal)
│   ├── __main__.py          # Entry point
│   ├── server.py            # Web server & REST API
│   ├── db.py                # Database schema, migrations & data access layer
│   ├── ad_auth.py           # Active Directory (LDAP) login + local-password fallback
│   ├── passwords.py         # Local password hashing & rules
│   ├── email_service.py     # SMTP client
│   ├── mailer.py            # E-mail templates & outbox
│   ├── device_forms.py      # Laptop / mobile device forms
│   ├── feedback.py          # Feedback module
│   ├── env_loader.py        # .env loader
│   └── static/              # Frontend (index.html, css/, js/, assets/)
├── scripts/                 # Admin tools: manage_users.py, make_cert.py, send_test_mail.py, preview_mail.py, output_encoding.py
├── tests/                   # Regression tests (python tests/run_all.py)
├── docs/                    # DEPLOYMENT_GUIDE.md, SECURITY.md, PRODUCT.md
├── samples/                 # sample_tally.xlsx, mail/ (e-mail previews)
├── apps/                    # Separate application (org_workflow_portal) - not part of this image
├── admin_portal.db          # SQLite database (created on first start; ADMIN_PORTAL_DB overrides the path)
├── .env.example             # Reference environment variables (copy to .env)
├── requirements.txt
├── start.bat / start.sh     # Startup scripts
└── Dockerfile / docker-compose.yml
```

---

## 3. Server Prerequisites

1. **Operating System**: Windows Server 2016/2019/2022 **or** Linux (RHEL, Ubuntu, CentOS, Rocky Linux).
2. **Python**: Python 3.10 or higher.
3. **Network**: Inbound access on desired TCP port (Default: `8000`, or standard `80`/`443` if using reverse proxy).

---

## 4. Hosting Options

### Option A: Windows Server (Recommended for Windows Environments)

#### Step 1: Install Python
- Download Python 3.10+ from [python.org](https://www.python.org/).
- During installation, check **"Add Python to PATH"**.

#### Step 2: Place Application Files
- Copy the application folder to your server (e.g., `C:\Apps\AdminPortal`).

#### Step 3: Install Required Dependencies
Open Command Prompt or PowerShell as Administrator and run:
```cmd
cd C:\Apps\AdminPortal
pip install -r requirements.txt
```

#### Step 4: Run as a Persistent Windows Service (Auto-Start on Boot)
To ensure the portal automatically starts when the Windows server boots up and restarts on crash, use **NSSM** (Non-Sucking Service Manager):

1. Download NSSM from [nssm.cc](https://nssm.cc/download) and place `nssm.exe` in `C:\Windows\System32`.
2. Open Administrator Command Prompt and install the service:
   ```cmd
   nssm install AdminPortal "python.exe" "-m portal"
   nssm set AdminPortal AppDirectory "C:\Apps\AdminPortal"
   nssm set AdminPortal Description "Corporate Admin Services Portal Web Server"
   nssm set AdminPortal Start SERVICE_AUTO_START
   nssm start AdminPortal
   ```
3. To view status:
   ```cmd
   nssm status AdminPortal
   ```

#### Step 5: Configure Windows Firewall
Allow inbound traffic on port 8000:
```cmd
netsh advfirewall firewall add rule name="Admin Portal (Port 8000)" dir=in action=allow protocol=TCP localport=8000
```

---

### Option B: Linux Server (systemd Service)

#### Step 1: Place Files and Install Dependencies
```bash
sudo mkdir -p /opt/admin-portal
sudo cp -r . /opt/admin-portal
cd /opt/admin-portal
python3 -m venv venv
./venv/bin/pip install -r requirements.txt
```

#### Step 2: Create a systemd Service
Create `/etc/systemd/system/admin-portal.service`:
```ini
[Unit]
Description=Corporate Admin Services Portal
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/opt/admin-portal
Environment="PORT=8000"
ExecStart=/opt/admin-portal/venv/bin/python -m portal
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Enable and start the service:
```bash
sudo systemctl daemon-reload
sudo systemctl enable admin-portal
sudo systemctl start admin-portal
sudo systemctl status admin-portal
```

---

### Option C: Docker Container Deployment (Red Hat / Linux VM) - recommended for the Linux VM

A ready-to-run bundle is built with one command on a machine that has Docker and the project:

```bash
bash deploy/build_bundle.sh            # -> dist/admin-portal-<version>.tar  (+ .sha256)
```

It first makes a **clean copy** of the working database (requests, comments, attachments, notifications, tasks, audit log, e-mail log
and feedback are emptied; people, master data, stationery and reference data are kept; the working `admin_portal.db` is only read),
builds the image for `linux/amd64`, and packs the image with `docker-compose.yml`, a settings template, `deploy.sh` and a guide.

On the Red Hat VM (Docker and the compose plugin installed; no internet needed for the portal itself):

```bash
tar -xf admin-portal-<version>.tar && cd admin-portal-<version>
sudo ./deploy.sh install      # first run creates .env: edit LDAP_URI_DIC / LDAP_URI_LTSB / PORTAL_URL, then run it again
sudo ./deploy.sh check-ldap   # domain controllers: DNS, port, StartTLS, certificate (no password)
sudo ./deploy.sh test-login 123456   # which source accepts a sign-in: the DOMAIN or the DATABASE
```

`README-RHEL.md` inside the bundle covers Docker installation, firewalld, HTTPS, SELinux, backup/restore and updates.

**Sign-in order in this deployment:** the domain (LDAP) is asked first. If it does not know the PS number, refuses the password, or
cannot be reached, the portal tries the password stored (hashed) in the database for that PS number (for example PS `123456`).
`LOCAL_AFTER_DOMAIN_REJECT=false` limits the fallback to "domain unreachable" only. Nobody is created automatically at login.

**Data:** the database and uploaded files live in the Docker volume `lt-admin-portal-data`. The clean database is copied in on the
very first start only; later starts and updates never touch it. `SEED_DEMO_DATA=false` is fixed in the image, so an empty database
never receives demo people or requests.

**Verification:** `python tests/docker_integration.py` unpacks the newest bundle, installs it with `deploy.sh`, and tests the running
container against a fake domain controller (LDAP-first sign-in, the database fallback, domain down, restart, backup/restore, HTTPS).

---

## 5. Configuration & Environment Variables

Create a `.env` file in the project folder (next to `portal/`) (copy `.env.example`) or define system environment variables. Real environment variables override the file:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `8000` | Port for web server to listen on. The server refuses to start if the port is already in use (it never shares a port). |
| `MODE` | *(unset)* | Leave unset in production: users log in with PS number + domain password, verified over LDAP. `development` skips the password check (registered PS number only) and shows the demo shortcuts. **Never use `development` in production.** |
| `LDAP_URI_DIC` | `ldap://dc1.example.com` | Domain controller for the `ltdic` domain. |
| `LDAP_URI_LTSB` | `ldap://dc2.example.com` | Domain controller for the `ltsb` domain. |
| `LDAP_CONNECT_TIMEOUT` | `3` | Seconds to wait when connecting to a domain controller. |
| `LDAP_RECEIVE_TIMEOUT` | `10` | Seconds to wait for a domain controller's reply. |
| `LDAP_START_TLS` | `true` | The domain password is only sent over an encrypted channel: StartTLS on `ldap://`, or use an `ldaps://` URI. If the domain controller cannot do TLS, login fails closed and the local-password fallback applies. |
| `LDAP_CA_CERTS_FILE` | *(system store)* | PEM bundle of your corporate CA, when the domain controllers' certificate is not publicly trusted. |
| `LDAP_ALLOW_INSECURE` / `LDAP_VALIDATE_CERT` | `false` / `true` | Lab-only escape hatches. Do not use in production. |
| `CACHE_DOMAIN_PASSWORD` | `false` | Keep a hash of each domain password for the offline fallback. Off unless policy asks for it. |
| `SESSION_IDLE_MINUTES` / `SESSION_MAX_HOURS` | `60` / `12` | Idle timeout and absolute session lifetime. |
| `SSL_CERTFILE` / `SSL_KEYFILE` | *(unset)* | Serve HTTPS directly (TLS 1.2+); relative paths are taken from the application folder. This turns on the `Secure` cookie flag and the HSTS header, and sends `http://` requests on the same port to `https://`. Create a test certificate with `python scripts/make_cert.py --host <name or IP>`; use a company-CA certificate in production. Without them, terminate TLS at a reverse proxy (section 6). |
| `ALLOWED_ORIGINS` | *(unset)* | Public origin(s) when a proxy rewrites the `Host` header, e.g. `https://portal.example.com`. |
| `HOST` | *(all interfaces)* | Network interface to listen on. Development mode is always loopback-only. |
| `API_RATE_LIMIT_PER_MIN` | `1200` | Requests per client address per minute before HTTP 429. |
| `SMTP_HOST` | `localhost` | Corporate SMTP server for dispatching IT setup notifications. |
| `SMTP_PORT` | `587` | Corporate SMTP port. |
| `SMTP_FROM` | `admin-portal@lntpes.com` | Sender email address for automated notifications. |
| `SMTP_USE_TLS` | `true` | STARTTLS for SMTP. Credentials are never sent without it. |


### Logging in and creating accounts

* Users log in with their **PS number** and **domain password**. A person the domain accepts who has no portal account yet gets one automatically (role Employee; name and e-mail from the directory) and confirms their details on the first-login screen. Set `AUTO_CREATE_DOMAIN_USERS=false` to require an Admin to add people first. A person an Admin deactivated is never re-created.
* An Admin creates each account in **User Management**. On that user's first login the portal reads their name, email and location from the directory and shows a "Complete your profile" screen.
* The very first admin has to be created from the command line:

```bash
python scripts/manage_users.py add 12345 --role SUPER_ADMIN
python scripts/manage_users.py list
```

* Failed logins are throttled three ways: 5 per PS number per computer (5 min), 10 per PS number from anywhere (15 min) and 30 per computer (5 min, stops password spraying). Failures and blocks are written to the audit log with the client address.
* Sessions end after 60 minutes without activity, 12 hours at most, on logout, or when the server restarts.
* Role hierarchy: Super Admin > Admin Executive > Admin Manager > Admin Supervisor > Employee. Super Admins manage everyone; Admin Managers can only create, edit, promote, deactivate or delete users **below** their own role, and nobody can change their own role.
* Local (fallback) passwords need 8+ characters with upper case, lower case and a digit.
* **Sign-in order:** the domain (LDAP) is always asked first. If it does not accept the login, or cannot be reached, the portal tries the **local password** an admin set for that person in User Management. This is how people without a domain login sign in. Set `LOCAL_AFTER_DOMAIN_REJECT=false` to use local passwords only while the domain server is unreachable.
* **First Super Admin in Docker:** the image creates one on its first start only if you pass `BOOTSTRAP_ADMIN_PS` and `BOOTSTRAP_ADMIN_PASSWORD` (8+ characters, upper case, lower case and a digit) as environment variables; `docker-compose.yml` reads them from your shell or a `.env` file next to it. Nothing is baked into the image. It is created once and a restart never resets a changed password. Without them, create the first admin with `docker compose exec admin-portal python scripts/manage_users.py add <PS> --role SUPER_ADMIN`.

---

## 5a. E-mail notifications (SMTP)

The portal e-mails the person concerned whenever something happens to their request: received, approval required,
approved, rejected, returned for correction, assigned, completed, cancelled, stationery updates and Laptop & Mobile
form approvals. It also sends a reminder the morning before an approved booking and an escalation to the Admin
Manager / Executive when a request has had no decision for 48 hours.

1. Set `SMTP_ENABLED`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USE_TLS`, `SMTP_FROM` and `PORTAL_URL` in `.env`
   (the company relay is `smtp.example.com`, port `25`, no login, no TLS).
2. The server that runs the portal must be allowed to reach the relay, and the relay must accept the `SMTP_FROM`
   address. Check it from that server: `python scripts/send_test_mail.py first.last@company.com`.
3. While testing, set `MAIL_REDIRECT_TO` so every mail goes to one address; remove it for go-live.
4. Mails are queued in the `mail_outbox` table and sent by a background thread, retried 6 times
   (1, 5, 15, 60, 180 minutes) before being marked FAILED. Admins can review them at `GET /api/mail/outbox`.

## 6. Optional: IIS Reverse Proxy Setup (for Standard Port 80 / 443 with SSL)

If the server hosts other applications or requires standard port `80` (HTTP) or `443` (HTTPS with corporate SSL certificate):

1. Install **IIS (Internet Information Services)** with **URL Rewrite** and **Application Request Routing (ARR)** modules.
2. In IIS Manager, enable ARR Proxy:
   - Click Server Name > **Application Request Routing Cache** > **Server Proxy Settings** > check **"Enable proxy"**.
3. Create a website pointing to an empty directory, and add this `web.config`:
```xml
<?xml version="1.0" encoding="UTF-8"?>
<configuration>
    <system.webServer>
        <rewrite>
            <rules>
                <rule name="ReverseProxyToAdminPortal" stopProcessing="true">
                    <match url="(.*)" />
                    <serverVariables>
                        <set name="HTTP_X_FORWARDED_PROTO" value="https" />
                    </serverVariables>
                    <action type="Rewrite" url="http://127.0.0.1:8000/{R:1}" />
                </rule>
            </rules>
        </rewrite>
    </system.webServer>
</configuration>
```

---

## 7. Database Backup & Maintenance

- **Location**: `admin_portal.db` in the application root directory.
- **Backup Procedure**: 
  - Standard file copy / scheduled task backup of `admin_portal.db` to a backup location.
  - SQLite uses WAL (Write-Ahead Logging); hot backups can be taken safely anytime while the server is running.
- **Automated Backup Command (PowerShell)**:
  ```powershell
  Copy-Item C:\Apps\AdminPortal\admin_portal.db "D:\Backups\admin_portal_$(Get-Date -Format 'yyyyMMdd_HHmmss').db"
  ```

---

## 8. Post-Deployment Verification

1. Verify website loads:
   - Navigate to `http://<server-ip>:8000` in Google Chrome or Microsoft Edge.
2. Run backend regression test suite to confirm operational readiness:
   ```cmd
   python tests/run_all.py
   ```
   *Expected Result: every test passes (`OK`). The suite includes `tests/test_security.py` (access control, CSRF, headers, injection, login throttling) and `tests/test_output_encoding.py` (cross-site scripting gate).*

---

## 9. Security Hardening Checklist (before a penetration test or go-live)

Built into the application (nothing to configure): per-session CSRF token on every state-changing request plus Origin checking; `HttpOnly` + `SameSite=Strict` session cookie (`Secure` over HTTPS); fresh session on every login; idle and absolute session timeouts; no CORS; security headers on every response (CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP, HSTS over HTTPS); parameterised SQL everywhere; HTML output encoding of all user-supplied data in the UI; request size, depth and type limits; generic error messages (details only in the server log); no directory listing; fonts are self-hosted (no third-party requests); role-based and ownership-based authorisation on every endpoint; role hierarchy for user management; failed-login throttling and audit.

To do on the server:

1. **HTTPS.** Set `SSL_CERTFILE` / `SSL_KEYFILE`, or put the IIS/nginx reverse proxy from section 6 in front. Do not expose plain HTTP beyond a trusted network.
2. **Never set `MODE=development`** outside a developer's own computer.
3. **Domain controllers must support StartTLS or LDAPS.** Set `LDAP_CA_CERTS_FILE` if they use a private CA.
4. **Use a strong password for the first Super Admin** (set through `BOOTSTRAP_ADMIN_PASSWORD` or `scripts/manage_users.py set-password`) and replace it with named administrators.
5. **Ship a clean database.** Do not hand over a database that contains test or demo users and requests. Start from an empty `admin_portal.db` and create the first Super Admin with `scripts/manage_users.py`.
6. **Keep `.env`, the database and logs out of packages and source control** (`.gitignore` / `.dockerignore` already do this). Restrict file permissions on `admin_portal.db` and `.env` to the service account.
7. **Run the service as an unprivileged account** (the Docker image already does), and keep the firewall rule limited to the intranet.
8. **Patch regularly:** `pip install -r requirements.txt --upgrade` after reviewing release notes; dependency versions are pinned.
9. **Known, accepted trade-off:** the Content-Security-Policy allows inline scripts (`'unsafe-inline'`) because the interface uses inline event handlers. Cross-site scripting is prevented by output encoding (enforced by `tests/test_output_encoding.py`), not by the CSP alone.

---
*For support or architecture queries, refer to the documentation or repository root.*
