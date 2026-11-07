# L&T PES — Digital Forms & Approvals Portal

Digital replacement for 4 hard-copy organization forms, with a clean electronic
approval flow and an animated, organization-standard UI.

Branding: a **designed lockup** — the clean L&T emblem plus the typeset name
**L&T Precision Engineering & Systems** (in the app's own font) with the portal name
**“Digital Forms & Approvals Portal”** underneath — appears on the sign-in card, the
left console of every page, and every generated form. No cropped bitmaps.

- No paper, no wet signatures.
- The person filling the form **chooses their DH (approver)** — any Tier-3+ person.
- If the DH **returns** the form, the initiator can **edit and resubmit** it (same form number).
- When approval completes, the request **becomes the official form** (same layout as the
  paper form) filled with all the data, ready to print or save as PDF.
- **Sequential form numbers** per category (`LGP-0001`, `EMP-0001`, `TPC-0001`, `TPC01-0001`),
  derived from the database so each category starts at 0001.
- A **Security Console** for the security team: search an employee and see every laptop
  gate pass and mobile permission they hold, then record the gate check. Admins grant access
  and can **search for any employee** to grant / revoke it.
- A **validity / expiry countdown** on every approved form — the clock starts on the DH
  approval date and is visible to **both the initiator and security**.
- **Excel export** (real `.xlsx` dumps, one sheet per category) and **expiry emails by
  category** — including a scheduler-friendly `expiry_mailer.py`.
- **Lively, cursor-reactive UI**: the background aurora drifts with the pointer, particles
  follow the cursor, and the form tiles are animated "digital" cards with laptop / phone art.
- Fully responsive: small laptops, big workstations and small displays.
- Portable: copy the whole folder to any Windows PC / server and it runs.

## Forms digitized
1. **Laptop Gate Pass** — L&T SSC Employees (Circular 12, 02 Apr 16)
2. **EMP Mobile Permission** — SSC Talegaon (MOBREQ/EMP/2019, R1)
3. **TPC Mobile Without Camera** — Vendor/Contractor (MOBREQ/TPC/2019, R1)
4. **TPC-01 Mobile Permission** — TPC/Contractor (MOBREQ/TPC/2019, R1)

## Approval workflow
```
Employee fills the form  →  selects their DH (any Tier-3+)  →  DH Approves  →  Approved
                                                    │
                                                    └─ Return ─→ initiator edits ─→ resubmit
```
- **Only one approval step** (DH). There is no IS step and no separate Security step.
- The **initiator** picks the approver; only people at **Tier 3 and above** are listed.
- The chosen DH sees the request in their **Approval Tray** and can **Approve / Return / Reject** with comments.
- **Return ≠ Reject.** When the DH **returns** a form the initiator regains edit access:
  a banner shows the DH's remark, the form opens with **Edit & Resubmit**, and it goes back
  into the same DH's tray as *pending*. **The form number is kept** (it is the same form).
- A **rejected** form is final; a **submitted** (pending/approved) form is locked — the server
  refuses edits even if someone crafts a POST by hand.
- Every action is recorded in the request's audit trail.

## Form numbering
- Each category has its **own series starting at 0001**:
  `LGP-0001`, `EMP-0001`, `TPC-0001`, `TPC01-0001`, then `0002`, `0003`…
- The next number is always `MAX(serial for that category) + 1` from the database, so it
  follows the database and never repeats within a category.
- A **draft** shows *Draft* (no number); the official number is allocated once, at **submit**,
  and reused on every resubmit.

## Approved form (auto-generated)
Once a request is **approved**, it is converted into the official form:
- Same layout as the original paper form (Laptop Gate Pass, Cell-Phone Permission,
  or TPC requisition), filled with all submitted data.
- Header carries the **L&T PES logo** and organization name; the DH approval is stamped
  ("✔ APPROVED ELECTRONICALLY") with approver, tier and date.
- Open it from **My Requests → Form**, the request page (**⤓ Approved Form**), or the green
  banner after approval. Use **Print / Save as PDF** in the browser to produce a PDF (A4).
- See ready examples in the `samples/` folder.

## Roles & tiers
There are two roles, a security flag, and tier-based approval rights:

| Concept | Meaning |
|---------|---------|
| `employee` | Can submit forms. |
| `admin` | Admin panel: directory/email status, users, all requests, activation, **granting Security access**. Has **full authority** — can open any request, view any generated form, and **Approve / Return / Reject** any pending request (even one assigned to another DH, shown as an *Administrator Override*). |
| **Security Officer** | Employee flag (`is_security`) that unlocks the **Security Console** (search an employee's access). Admins and security officers both get the console. |
| **Tier 3+** | Any employee at Tier 3/4/5 also gets an **Approval Tray** and can be selected as a DH. |

Admins are set with `ADMIN_USERS`; **security officers are set with `SECURITY_USERS`** (or
granted from the Admin Panel → Users → *Grant security*). Both are re-applied on each login.

## Security Console
The security team signs in with **their own session** (no shared account) and lands
directly on the **Security Console**:

- **Permission Registry** — every laptop gate pass and mobile permission on record, for
  **all employees**, filterable by status (All / Approved / Pending / Returned / Rejected /
  Draft). Columns show the form number, employee, type, device/asset, validity, status and a
  link to the generated form. No search needed to see the data.
- **Search** an employee by name, employee ID, department or username.
- Results show how many **laptop gate passes** and **mobile permissions** they hold.
- Open a person to see the full record — laptop passes (pass no, asset no, serial, make/model,
  validity) and mobile permissions (type, person, device, make/model, number, validity),
  each with a **status** badge and a link to the generated form.
- **Record a gate check** (*Cleared* / *Flagged* with a note). Every lookup and check is
  logged with who checked whom and when — a traceable security session.
- **Validity & Expiry** — a dedicated section listing every permission with a **live
  countdown** ("92 days left", "expiring in 12 days", "expired"), filterable by
  All / Active / Expiring (≤30 days) / Expired. The same countdown is shown to the
  **initiator** (My Requests, request view and the generated form).
- Security officers are **read-only**: they cannot approve, edit or delete anything.

### How the validity countdown works
The clock **starts on the DH approval date** (`decision_at`) and ends at:
- the **Valid Upto** date entered on the form, when the form has one; otherwise
- the **duration** chosen on the form (e.g. *6 months*, *3 months*, *1 year*) added to the
  start date; a bare year such as `2027` is treated as 31-Dec-2027.

States: **valid** (>30 days left) · **expiring** (≤30 days, pulsing badge) · **expired**.

Granting access: **Admin Panel → Users → Grant / Revoke security**. The admin has a
**search box** on the Users card (by name, username, employee ID, department or email) so
he can find an employee instantly and grant or revoke Security Console access. Alternatively
list the usernames in `SECURITY_USERS` in `.env` (handy when the Admin Panel is switched off
with `ENABLE_ADMIN_PANEL=0`).

## Excel export & expiry emails

### Excel dump (to see everything)
Every list has a **Download Excel** button. The files are real `.xlsx` workbooks
(open in Excel), with a styled header row, frozen top row and auto-fitted columns:

| Button | Where | What you get |
|---|---|---|
| **Download Excel** | My Requests / Dashboard | Your own permissions (Summary + list) |
| **Excel** | Security Console → Validity & Expiry | The list you are currently filtering (all / active / expiring / expired) |
| **Excel** | Security Console → Employee record | That one employee's full laptop + mobile record |
| **Excel** | Admin Panel → All Requests | Every permission |
| **Download Excel (by category)** | Expiry Report | Only the expired (or expiring) items, **one sheet per category** |

The columns are: Reference · Category · Employee · Emp. ID · Department · Status ·
Approver · Submitted · Approved on · Valid from · Expires · Days left · Validity ·
Device / Asset. The summary sheets count valid / expiring / expired per category.

### Email the expired items, by category
**Security Console → Expiry Report** (or Admin Panel → Expiry Report) shows
expired and expiring permissions grouped into the four form categories, each with a
**preview of the exact email** that would be sent. Two buttons:

- **Email expired list, per category** — one digest per category, sent to the
  security team, the administrators and any `EXPIRY_ALERT_TO` addresses.
- **Email each holder** — one message per person, listing everything of theirs that
  has expired.

Email is **off by default**: with `NOTIFY_BACKEND=none` the buttons prepare the
messages, show them in the previews and say so — nothing is sent. Turn it on with
`NOTIFY_BACKEND=email` plus the `SMTP_*` settings in `.env`.

### Run it on a schedule (no clicking)
`expiry_mailer.py` does the same thing head-less, so Windows Task Scheduler (or cron)
can email the report automatically:

```
python expiry_mailer.py                      # everything expired, both kinds of mail
python expiry_mailer.py --scope expiring     # only the "expiring soon" items
python expiry_mailer.py --mode summary       # only the per-category digest
python expiry_mailer.py --dry-run            # print the messages, send nothing
python expiry_mailer.py --excel              # also write the .xlsx dump
```

Every lookup, manual send and scheduled run is written to the audit log.

## Authentication (pluggable)
Set `AUTH_MODE` in `.env`:

| Mode | How it works |
|------|--------------|
| `local` | Username/password stored in the local DB (demo / offline). |
| `ldap` | Users sign in with their **company Active Directory** credentials. Accounts are created/updated automatically on first login. |
| `sso` | The app trusts the **Windows identity** (`REMOTE_USER`) from IIS / a reverse proxy — true single sign-on. |

### Active Directory example (`.env`)
```
AUTH_MODE=ldap
LDAP_SERVER=ldaps://ad.company.com
LDAP_DOMAIN=COMPANY
LDAP_USER_FORMAT={username}@company.com
LDAP_BASE_DN=DC=company,DC=com
LDAP_FILTER=(sAMAccountName={username})
LDAP_TIER_ATTR=extensionAttribute1      # AD attribute that holds T3/T4/T5
ADMIN_USERS=itadmin,portaladmin
SECURITY_USERS=guarddesk,sec001         # security team -> Security Console
ENABLE_ADMIN_PANEL=1                    # set 0 in production if you don't need the panel
```

### Windows SSO example (`.env`)
```
AUTH_MODE=sso
```
Host behind IIS (or nginx) with Windows Authentication; the portal reads `REMOTE_USER`
and signs the user in automatically.

> There is **no manual user creation** — the directory is the single source of users.
> Approvers are notified through their in-app tray. In local mode the Admin Panel can
> activate/deactivate users and grant Security Console access; set `ENABLE_ADMIN_PANEL=0`
> to hide the panel in production and designate security staff through `SECURITY_USERS`.

## Notifications (email-ready, OFF by default)
The portal notifies people **in-app** today (Approval Tray badge and status banners).
Email is wired in as a **pluggable backend** and stays silent unless you switch it on:

```
NOTIFY_BACKEND=none          # none (default, in-app only) | email
PORTAL_URL=http://portal.company.local:5000

# used only when NOTIFY_BACKEND=email
SMTP_HOST=mail.company.com
SMTP_PORT=587
SMTP_USER=portal@company.com
SMTP_PASSWORD=********
SMTP_FROM=portal@company.com
SMTP_USE_TLS=1               # 1 = STARTTLS (port 587), 0 = plain / internal relay
```

Events emitted: **submitted**, **resubmitted**, **approved**, **returned**, **rejected**.
A mail failure never breaks a request (errors are logged and the workflow continues).

> Nothing is ever sent until `NOTIFY_BACKEND=email` **and** `SMTP_HOST` are set — with the
> defaults the portal behaves exactly as before (in-app only).

## How to develop this further
The two integration points are deliberately isolated so they can be completed without
touching the workflow:

| Area | Where | To finish it |
|------|-------|--------------|
| **Active Directory login** | `AUTH_MODE` + `LDAP_*` in `.env`, `authenticate_user()` / `provision_user()` in `app.py` | Point `LDAP_SERVER` / `LDAP_BASE_DN` at your AD, set `LDAP_TIER_ATTR` to the attribute holding T3/T4/T5, list `ADMIN_USERS`. Accounts auto-provision on first login. |
| **Windows SSO** | `AUTH_MODE=sso` | Host behind IIS/nginx with Windows Authentication; the app trusts `REMOTE_USER`. |
| **Email notifications** | `NOTIFY_BACKEND` + `SMTP_*`, `notify()` / `send_email()` in `app.py` | Set the SMTP values and switch the backend to `email`. To add Teams/Graph later, add a branch in `notify()`. |
| **Employee email addresses** | `User.email` | Populated from AD (`mail` attribute) or the admin panel; used as the recipient for notifications. |
| **Security team access** | `SECURITY_USERS` in `.env`, `is_security` on `User`, `security_required` in `app.py` | List the security usernames (or grant from the Admin Panel). They get a read-only console to search employee access. |
| **Admin Panel visibility** | `ENABLE_ADMIN_PANEL` in `.env` | Set `ENABLE_ADMIN_PANEL=0` in production; use `SECURITY_USERS` to designate the security team. |

## Quick start

### Windows (one click)
Double-click **`start_windows.bat`**. It finds Python, installs the dependencies,
creates `.env`, seeds demo users (first run) and starts the server.

**Works offline — including the look.** The bundle ships a `wheels\` folder with every
required Python package, and the launcher installs from it first
(`pip install --no-index --find-links wheels`), so no internet connection is needed. If a
wheel is missing it falls back to PyPI, then to a per-user install. A virtual environment
is used when Python supports it and skipped automatically when it does not (e.g. a Python
installed without the `venv` module) — the app runs either way.

The styling is offline too, and it needs **no JavaScript at all**: the Tailwind classes
are **pre-compiled** into `static/css/tailwind.build.css` (about 14 KB) and the fonts
(Inter, JetBrains Mono, Caveat, Dancing Script) are **bundled** in `static/fonts/`, loaded
through `static/css/fonts.css`. Nothing is fetched from a CDN, and no browser-side CSS
compiler runs, so the portal looks exactly as designed on a PC with no internet and on
locked-down corporate browsers. (Keep the `static/` folder complete when you copy the
portal — if `static/css/tailwind.build.css` is missing the pages would load unstyled.)

### Manual
```
python -m venv .venv
.venv\Scripts\activate            # Windows   (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
copy .env.example .env            # then edit if you want AD login
python seed.py                    # demo users (skip when using AD/SSO)
python app.py
```
Offline / locked-down machine? Point pip at the bundled wheels instead:
```
pip install --no-index --find-links wheels -r requirements.txt
```
Open **http://127.0.0.1:5000**

### Default demo users (local mode)

| Username | Password | Tier | Can approve |
|----------|----------|------|-------------|
| empuser | emp123 | T2 | No |
| manager1 | mgr123 | T4 | Yes |
| manager2 | mgr123 | T3 | Yes |
| manager3 | mgr123 | T4 | Yes |
| employee2 | emp123 | T1 | No |
| security1 | sec123 | T2 | Security Console |
| admin | admin123 | T5 | Admin |

### Optional: sample requests (to see it working)
`seed.py` creates the users only. To also fill the portal with realistic sample
requests (including one **expired** and one **expiring** permission, so the countdown
and the Expiry Report have something to show):
```
python seed_demo.py            # adds the samples (refuses if data already exists)
python seed_demo.py --force    # add them anyway
```
For a clean production start, skip `seed_demo.py` and delete `instance/portal.db`
before first use.

## Porting to another PC / server

### What to copy
Take the **entire `org_workflow_portal` folder** — the code is fully portable. You can skip
these machine-local items (they are re-created automatically):

| Skip this | Because |
|-----------|---------|
| `instance/` (the `portal.db`) | Created/seeded on first run. Copy it only if you want to move existing data. |
| `.env` | Machine-specific secrets (AD server, `SECRET_KEY`, SMTP). It is re-created from `.env.example`. |
| `__pycache__/` | Python bytecode cache. |
| `.venv/` | Virtual environment — rebuild it on the new machine. |

Everything else is required: `app.py`, `seed.py`, `seed_demo.py`, `expiry_mailer.py`,
`requirements.txt`, `README.md`, `start_windows.bat` / `start.sh`, `diagnose.bat`,
`.env.example`, `.gitignore`, `templates/`, `samples/`, **`wheels/`** (the bundled offline
packages) and the whole **`static/`** folder — `static/` now also carries the UI: the
pre-compiled Tailwind utilities (`static/css/tailwind.build.css`) and the fonts
(`static/fonts/`). Without them the pages load but appear unstyled.

### Where to keep it on the new PC
Any folder works because there are **no hard-coded paths**. Two sensible choices:

- **Simple (single user / testing):** your user folder, e.g. `C:\Users\<you>\org_workflow_portal`.
  Double-click `start_windows.bat`.
- **Shared server (recommended for the department):** a fixed, non-user path such as
  `C:\Apps\org_workflow_portal` (create it, then copy the files in). Run it there so the
  database and `.env` live outside any personal profile.

Avoid keeping it inside `Downloads` or `Desktop` for a real deployment — those get cleaned up.

### Steps
1. Copy the folder to the new machine (see table above).
2. Install **Python 3.9+** (tick *Add Python to PATH* on the installer).
3. Run **`start_windows.bat`** — it creates the virtual environment, installs the
   dependencies, makes `.env`, seeds demo users and starts the server. (Or do the manual
   steps above.)
4. Open `http://127.0.0.1:5000` (or `http://<this-pc-ip>:5000` for others on the LAN).
5. Edit `.env` there with that machine's settings (AD server, `SECRET_KEY`, SMTP).
   Change `SECRET_KEY` to a new random string on any real deployment.

Notes:
- The database lives in `instance/portal.db`. **Delete it to start empty**, or keep it to move data.
- No hard-coded paths anywhere, so it runs from any drive or directory.
- The dev server is fine for a handful of users on a LAN. For a heavier or always-on
  deployment run it behind a production WSGI server, e.g. `pip install waitress` then
  `waitress-serve --host 0.0.0.0 --port 5000 app:app`.

### Scheduling the expiry email (Windows)
The portal also emails expired permissions on its own, if you want that instead of
(or as well as) the buttons on the Expiry Report page. **Task Scheduler → Create Task**:

- *Trigger:* Daily (or Weekly), a time that suits you.
- *Action:* Start a program →
  - Program: `C:\Apps\org_workflow_portal\.venv\Scripts\python.exe`
  - Arguments: `expiry_mailer.py`
  - Start in: `C:\Apps\org_workflow_portal`

Add `--scope expiring` to warn *before* things run out, and `--excel` to drop a
spreadsheet next to the app each run. Test it first by hand with `--dry-run`.

## Testing
```
python test_full.py
```
Expected: **156 passed, 0 failed**. (Stop the server first so the test can recreate the database.)

## Troubleshooting

**Browser says "This site can't be reached / ERR_CONNECTION_REFUSED"**
Nothing is listening on port 5000 — in practice this means the server window was closed
or interrupted. Double-click **`diagnose.bat`** for a 10-second check: it reports whether
Python is present, whether port 5000 is listening, whether the portal actually answers,
and which addresses to try. Then:

- **Step 3 OK but the browser still fails** → the browser is sending `127.0.0.1` through
  the company proxy. Try `http://localhost:5000` first; if that also fails, add
  `127.0.0.1;localhost` to the proxy bypass list (Internet Options → Connections →
  LAN settings → Advanced → Exceptions).
- **Step 3 FAIL and step 2 empty** → the server is not running. Start
  `start_windows.bat` and **leave that window open**.
- **Step 3 FAIL and step 2 shows** → an AV/firewall is blocking `python.exe`.

**`Terminate batch job (Y/N)?` and then the portal stops**
Somebody pressed **Ctrl+C** in the server window. That prompt is Windows asking whether to
abort the `.bat`, and answering **Y** also kills the server. To stop the portal, just
**close the window** (or press Ctrl+C and answer **N** to keep it running). Never press
Ctrl+C and answer Y while people are using the portal.

**"Port 5000 is ALREADY IN USE"**
Another copy (or another program) already uses the port. If it is this portal, just open
`http://localhost:5000`. To run a second copy on a different port:
```
set PORT=5001
start_windows.bat
```

**The page loads but is completely unstyled (plain black-on-white HTML)**
The browser could not load the styling. The bundle is offline-first, so this means
`static/css/tailwind.build.css` (or `static/css/style.css`) is missing — nearly always
because the `static/` folder was not copied completely. Copy the whole `static/` folder
(it contains `css/tailwind.build.css`, `css/fonts.css`, `js/app.js` and `fonts/*.woff2`)
next to `app.py`, then press **Ctrl+F5**. The portal does not use any CDN, so an unstyled
page is always a missing-file problem, never a blocked site.

**Adding a new Tailwind class to a template has no effect**
The utilities are pre-compiled into `static/css/tailwind.build.css`, so classes that were
never used before are not in that file. Either reuse an existing utility or add the rule
to `static/css/style.css`. (Bump `ASSET_VERSION` in `app.py` after a CSS change so
browsers fetch the new file instead of a cached copy.)

**`pip` cannot reach pypi.org (`ConnectTimeoutError ... timed out`)**
The PC has no direct internet access. Use the bundled offline packages:
```
pip install --no-index --find-links wheels -r requirements.txt
```
`start_windows.bat` already tries this first. If the `wheels\` folder is missing or
does not match your Python version, either ask IT for the web proxy:
```
set HTTP_PROXY=http://proxy.company.com:8080
set HTTPS_PROXY=http://proxy.company.com:8080
```
or point pip at your company's package mirror:
```
set PIP_INDEX_URL=https://pypi.company.com/simple
```
The bundled wheels cover **Python 3.9 – 3.13 on Windows x64**. On any other
combination, install online once on a machine that has internet.

**`python -m venv` fails with "No module named venv"**
That Python was installed without the `venv`/`ensurepip` modules. Nothing to fix —
`start_windows.bat` detects this and installs into the normal Python instead.

**The page loads but styling/animations look stale**
Press **Ctrl+F5** to bypass the browser cache.

## Folder structure
```
org_workflow_portal/
├── app.py              # Flask backend + workflow + pluggable auth (local/ldap/sso)
├── seed.py             # Demo users for local mode
├── seed_demo.py        # Optional: sample requests (incl. an expired + expiring one)
├── test_full.py        # End-to-end test suite (156 checks)
├── expiry_mailer.py    # Head-less expiry report emailer (for Task Scheduler / cron)
├── requirements.txt
├── .env.example        # Configuration template
├── start_windows.bat   # One-click start (Windows) - works offline
├── start.sh            # Start (Linux/macOS)
├── diagnose.bat        # Connection checker: is the server up and reachable?
├── README.md
├── instance/portal.db  # SQLite database (auto-created)
├── wheels/             # Bundled offline packages (Windows x64, Python 3.9-3.13)
├── samples/            # Example approved forms (open in a browser)
├── static/css/style.css   # Animations (cursor-reactive aurora, digital tiles) + responsive UI
├── static/css/tailwind.build.css  # Pre-compiled Tailwind utilities - NO CDN, NO JavaScript
├── static/css/fonts.css   # @font-face rules for the bundled fonts (offline)
├── static/js/app.js       # Cursor-reactive particles, tile tilt, toasts, counters, sidebar
├── static/fonts/*.woff2   # Inter, JetBrains Mono, Caveat, Dancing Script (bundled)
├── static/img/lt_emblem.png   # Clean L&T emblem (login, console, forms)
├── templates/_brand.html  # Reusable logo + name + portal-name lockup
└── templates/          # base, layout, login, dashboard, forms, document, approval, security,
                        # expiry_report (expired/expiring by category), admin
```
