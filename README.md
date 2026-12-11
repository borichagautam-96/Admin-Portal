# Corporate Admin Services Portal

An on-premise web portal where Larsen & Toubro employees raise office-service requests and the Admin Services (SSC) team approves, schedules, fulfils and reports on them.

Python standard-library backend, vanilla JavaScript frontend (no build step, no Node.js), embedded SQLite database.

## Table of contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Authentication and roles](#authentication-and-roles)
- [Managing users](#managing-users)
- [Running with Docker](#running-with-docker)
- [Testing](#testing)
- [Documentation](#documentation)
- [Security](#security)
- [License](#license)

## Features

- **Requests:** conference room booking (visual timetable with click or drag time selection and clash detection), pantry service, stationery, project flag-off, FAT, industrial visits.
- **Device forms:** laptop and mobile device forms; only a Department Head can approve one (the initiator picks the DH, and can hand a waiting form to another DH; admins see forms stuck on an unavailable DH under "Needs an approver"), and the Security Console shows the approved passes.
- **Workflow:** approvals, tasks, notifications, comments and attachments (the request's owner or an admin can remove a file; once a request is finished only an admin can).
- **Insight:** dashboard, calendar, reports with Excel export, and a full audit trail.
- **Home screen:** a time-of-day greeting, a count badge on each module tile that needs attention (pending, rejected or returned, to review), a "your day" strip (next booking, waiting for approval, needs your action), a one-tap rating bar, and a "Pending approvals" shortcut for admins.
- **Smart room finder:** in the conference room booking, type what you need in plain words ("12 people, tomorrow 3 pm, projector") and get the free rooms that fit, tightest fit first, or the nearest free slots (same day, then the next week) when nothing is free; "Use this room" fills in the booking. Read-only, shows free/busy only and never who booked.
- **Service ratings:** after a conference room or pantry service the requester rates it with one tap (1-5 stars, optional comment); admins see the satisfaction score, trend, split by service and room, and the low ratings on their dashboard.
- **Administration:** master data, user management, feedback.
- **E-mail alerts** through a company SMTP relay.
- **Role-based access:** Employee, Admin Executive, Admin Manager, Super Admin.
- Light and dark themes, responsive layout.

## Tech stack

| Layer | Technology |
| --- | --- |
| Backend | Python 3.10+, standard-library multi-threaded HTTP server, REST API |
| Database | SQLite (`sqlite3`) |
| Frontend | HTML, CSS, vanilla ES6 JavaScript (`portal/static/`) |
| Login | Active Directory over LDAP (`ldap3`) with a local-password fallback |
| Reports | `openpyxl` |

## Project structure

```text
Admin-Portal/
├── portal/              # The application (Python package)
│   ├── __main__.py      #   entry point: python -m portal
│   ├── server.py        #   HTTP server and REST API
│   ├── db.py            #   schema, migrations, data access
│   ├── ad_auth.py       #   LDAP login and local-password fallback
│   ├── passwords.py     #   local password hashing and rules
│   ├── mailer.py        #   e-mail templates and outbox
│   ├── email_service.py #   SMTP client
│   ├── device_forms.py  #   laptop / mobile device forms
│   ├── feedback.py      #   feedback module
│   ├── env_loader.py    #   .env loader
│   └── static/          #   frontend: index.html, css/, js/, assets/
├── scripts/             # Admin tools (manage_users, make_cert, send_test_mail, ...)
├── tests/               # Regression tests
├── docs/                # Deployment guide, security notes, product notes
├── samples/             # Sample files and e-mail previews
├── apps/                # Separate application (org_workflow_portal), not part of this image
├── .env.example         # Reference configuration
├── requirements.txt
├── start.bat / start.sh # Startup scripts
└── Dockerfile / docker-compose.yml
```

## Getting started

Requirements: Python 3.10 or newer.

```bash
git clone <repository-url>
cd Admin-Portal

python -m venv .venv
.venv\Scripts\activate          # Windows
# source .venv/bin/activate     # Linux / macOS

pip install -r requirements.txt
cp .env.example .env            # then edit .env

python -m portal
```

Open <http://localhost:8000>. `start.bat` (Windows) and `start.sh` (Linux) do the install and start steps for you.

The database file `admin_portal.db` is created on the first start in the project folder. Set `ADMIN_PORTAL_DB` to put it elsewhere.

On a fresh database, create the first administrator:

```bash
python scripts/manage_users.py add 12345 --role SUPER_ADMIN
python scripts/manage_users.py set-password 12345
```

## Configuration

Settings come from `.env` (copy `.env.example`) or from real environment variables, which take priority. Common ones:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | Port to listen on |
| `HOST` | all interfaces | Network interface |
| `ADMIN_PORTAL_DB` | `admin_portal.db` | Database file path |
| `LDAP_URI_DIC`, `LDAP_URI_LTSB` | company defaults | Domain controllers |
| `LOCAL_FALLBACK` | `true` | Allow local-password login when the domain server is unreachable |
| `CACHE_DOMAIN_PASSWORD` | `false` | Keep a hash of each successful domain password for offline login |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` | | E-mail relay |
| `PORTAL_URL` | `https://localhost:8000` | Address used in e-mail links |
| `SSL_CERTFILE`, `SSL_KEYFILE` | unset | Serve HTTPS directly |

The full list, with explanations, is in [.env.example](.env.example) and [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md).

> **Never set `MODE=development` in production.** It skips the password check.

## Authentication and roles

Users sign in with their PS number and domain password. A person the domain accepts who has no account yet gets an Employee account automatically (set `AUTO_CREATE_DOMAIN_USERS=false` to require an Admin to add people first); a deactivated account is never re-created.

- The domain server is asked first (encrypted with StartTLS or `ldaps://`).
- If no domain server can be reached, the account's **local password** is accepted instead. An Admin sets it in User Management, or you set it with `scripts/manage_users.py set-password`.
- A wrong password from the domain is never overridden by the local one, unless `LOCAL_AFTER_DOMAIN_REJECT` allows it for accounts that exist only in the portal.

Roles, from most to least privileged: `SUPER_ADMIN`, `ADMIN_MANAGER`, `ADMIN_EXECUTIVE`, `EMPLOYEE`. Nobody can manage their own or a higher role.

## Managing users

```bash
python scripts/manage_users.py list
python scripts/manage_users.py add <PS> --role ADMIN_MANAGER --name "Asha Rao"
python scripts/manage_users.py set-password <PS>      # asks for the password
```

Prefer the prompt over `--password`, which stays in shell history.

## Running with Docker

```bash
docker compose up -d --build
```

The portal is published on `127.0.0.1:8000`; put an HTTPS reverse proxy in front of it (see section 6 of the deployment guide) or set `SSL_CERTFILE` and `SSL_KEYFILE`. The database lives in `./data`.

No credentials are baked into the image. To create the first Super Admin, set `BOOTSTRAP_ADMIN_PS` and `BOOTSTRAP_ADMIN_PASSWORD` (in your shell or a `.env` file next to `docker-compose.yml`) before the first start. Otherwise run:

```bash
docker compose exec admin-portal python scripts/manage_users.py add <PS> --role SUPER_ADMIN
```

## Testing

```bash
python tests/run_all.py                       # everything
python -m unittest tests.test_portal          # one suite (about 4 minutes)
```

The tests use their own temporary database and never touch `admin_portal.db`. Do not run two test runs at once; they share a test port. One security test needs the optional `cryptography` package (`pip install cryptography`) and fails without it.

## Documentation

- [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md): hosting options (Windows service, systemd, Docker), reverse proxy, configuration, hardening checklist
- [docs/SECURITY.md](docs/SECURITY.md): security controls and known limitations
- [docs/PRODUCT.md](docs/PRODUCT.md): product purpose, users and design constraints

## Security

Passwords are stored as salted PBKDF2-SHA256 hashes, sessions use `HttpOnly` `SameSite=Strict` cookies with CSRF tokens, and a strict Content-Security-Policy is sent. Details and limitations are in [docs/SECURITY.md](docs/SECURITY.md). Report vulnerabilities privately to the maintainers rather than in a public issue.

## License

No license file is included yet. Until one is added, all rights are reserved by the repository owner.
