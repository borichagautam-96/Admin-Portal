# Admin Portal: deployment on a Red Hat VM with Docker

This folder is a complete, ready-to-run deployment. The portal image is inside (`admin-portal-image.tar.gz`), so the VM
does **not** need internet access to build anything.

## How sign-in works

1. Someone enters their **PS number** and password.
2. The portal asks the **domain (LDAP)** first (the `ltdic` domain, then `ltsb`). If the domain accepts the password, that is the login.
3. If the domain **does not know the PS number**, refuses the password, or **cannot be reached**, the portal checks the
   **password stored in its own database** for that PS number (example: PS `123456`).
4. A PS number that exists in neither place, or a wrong password in both, is refused.

A person only gets a database password if an admin sets one in **User Management** (8+ characters with upper case, lower
case and a digit). A person without one can sign in only through the domain. Nobody is created automatically at login:
an admin must add each PS number in User Management first.

## 1. Install Docker (once)

On RHEL 8 or 9 (x86_64), as a user with sudo:

```bash
sudo dnf -y install dnf-plugins-core
sudo dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
sudo dnf -y install docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo systemctl enable --now docker
docker --version && docker compose version
```

If this VM cannot reach download.docker.com, ask IT for the internal Docker mirror, or install the same packages from
your internal repository.

## 2. Unpack and configure

```bash
tar -xf admin-portal-<version>.tar
cd admin-portal-<version>
sudo ./deploy.sh install        # first run only creates .env and stops, so you can edit it
vi .env                         # set LDAP_URI_DIC, LDAP_URI_LTSB and PORTAL_URL (see the comments in the file)
```

If `./deploy.sh` is not executable: `chmod +x deploy.sh`.

## 3. Start

```bash
sudo ./deploy.sh install
sudo ./deploy.sh status
```

Open the address it prints. The first start copies the bundled database into Docker's data volume. **Later starts never
touch it.**

## 4. Check the domain connection and the fallback

```bash
sudo ./deploy.sh check-ldap          # DNS, port, StartTLS and certificate of each domain controller (no password)
sudo ./deploy.sh test-login 123456   # asks for the password; tells you whether the DOMAIN or the DATABASE accepted it
```

* `check-ldap` says "certificate is not trusted": put your company CA certificate (PEM) in `./certs/` and set
  `LDAP_CA_CERTS_FILE=/app/certs/<file>.pem` in `.env`, then `sudo ./deploy.sh restart`.
* `check-ldap` says "DNS lookup failed": use the domain controller's IP address in `.env`, or create `docker-compose.override.yml` with `services: { admin-portal: { dns: [10.1.1.10] } }` (see the end of `.env.example`).
* `check-ldap` says "Cannot connect": the network or firewall between this VM and the domain controller blocks port 389 (or 636 for ldaps://).

While the domain cannot be used, people with a database password (for example `123456`) still sign in.

## 5. Firewall and HTTPS

```bash
sudo ./deploy.sh open-firewall                 # opens the portal port in firewalld
sudo ./deploy.sh make-cert <vm-name-or-ip>     # self-signed certificate for testing
```

Then add to `.env` and run `sudo ./deploy.sh restart`:

```
SSL_CERTFILE=/app/certs/portal.crt
SSL_KEYFILE=/app/certs/portal.key
```

Without HTTPS, passwords travel unencrypted between the browser and the portal. For production ask IT for a certificate
issued by the company CA (put it in `./certs/` the same way), or bind to `127.0.0.1` (`PORTAL_BIND`) and put an HTTPS reverse proxy in front.

## 6. What is in the database

The database in this bundle was cleaned for release:

* **Kept:** users, roles, departments, conference rooms, locations, master data (pantry items, services, cuisines, notification settings), approval rules, ODC packages, and the whole **Stationery Requirement** area.
* **Removed:** all requests and their details, comments, attachments, notifications, tasks, audit log, e-mail log, device forms and feedback.

Review the people in **User Management** after the first login and delete or deactivate any that should not have access
(for example test or demo accounts). Change the password of user `123456` after the first login.

## 7. Daily operation

```bash
sudo ./deploy.sh logs               # follow the log
sudo ./deploy.sh restart            # after editing .env
sudo ./deploy.sh backup             # -> ./backups/portal-<date>.tar.gz   (database + uploaded files)
sudo ./deploy.sh restore backups/portal-<date>.tar.gz
sudo ./deploy.sh stop | start
```

Schedule the backup, for example nightly, and copy the files off this VM:

```
0 2 * * *  cd /opt/admin-portal && ./deploy.sh backup >> backups/backup.log 2>&1
```

## 8. Updating to a newer version

Unpack the new tar **over a new folder**, copy your `.env` and `certs/` into it, and run `sudo ./deploy.sh update`. The
data volume (database and uploads) is not touched, so nothing is lost.

## 9. Troubleshooting

| Symptom | What to do |
| --- | --- |
| `Cannot talk to Docker` | `sudo systemctl start docker`, or run the script with `sudo`. |
| Port already in use | Change `PORTAL_PORT` in `.env`, then `sudo ./deploy.sh restart`. |
| Browser cannot connect | `sudo ./deploy.sh open-firewall`, and check the VM's network rules. |
| `permission denied` on `./certs` | SELinux: the folder is mounted with the `:z` label, so it works by default. If you moved the folder, run `sudo chcon -Rt container_file_t certs`. |
| Everyone is refused | `sudo ./deploy.sh test-login <PS>` shows the exact reason and which source answered. |
| Dates/times off by hours | Set `TZ` in `.env` (default `Asia/Kolkata`) and restart. |
| E-mails not sent | Check `SMTP_*` in `.env`; the relay must allow this VM. |

## Security notes

* Never set `MODE=development` (it skips the password check). `deploy.sh` refuses to start with it.
* The `.env` file holds your settings. Keep it readable only by administrators: `chmod 600 .env`.
* The container runs as an unprivileged user with a read-only file system, no extra capabilities and `no-new-privileges`.
* Failed sign-ins are rate-limited per PS number and per computer.
