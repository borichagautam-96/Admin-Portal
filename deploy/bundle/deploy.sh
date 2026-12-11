#!/usr/bin/env bash
# ==========================================================================================================
# Corporate Admin Services Portal - control script for the Docker deployment (Red Hat / any Linux with Docker)
#
#   ./deploy.sh install        load the image, check the settings, start the portal
#   ./deploy.sh status         is it running and healthy?
#   ./deploy.sh check-ldap     test the connection to the domain controllers (no password needed)
#   ./deploy.sh test-login     try a sign-in and see whether the DOMAIN or the DATABASE password accepted it
#   ./deploy.sh logs           follow the log          (Ctrl+C to stop following)
#   ./deploy.sh restart | stop | start
#   ./deploy.sh backup         database + uploaded files -> ./backups/portal-<date>.tar.gz
#   ./deploy.sh restore FILE   put a backup back
#   ./deploy.sh update         after unpacking a NEWER bundle over this folder: load its image and restart (data is kept)
#   ./deploy.sh make-cert HOST create a self-signed HTTPS certificate in ./certs (for testing)
#   ./deploy.sh open-firewall  open the portal port in firewalld
#   ./deploy.sh uninstall      remove the container (the data volume is kept; add --purge to delete the data too)
#
# If Docker needs root on this VM, run it with sudo.
# ==========================================================================================================
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

IMAGE_TAR="admin-portal-image.tar.gz"
IMAGE="lt-admin-portal:latest"
CONTAINER="lt-admin-portal"
VOLUME="lt-admin-portal-data"

say()  { printf '%s\n' "$*"; }
warn() { printf '\n[WARNING] %s\n' "$*" >&2; }
die()  { printf '\n[ERROR] %s\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------- helpers
find_compose() {
  if docker compose version >/dev/null 2>&1; then DC=(docker compose)
  elif command -v docker-compose >/dev/null 2>&1; then DC=(docker-compose)
  else die "Docker Compose is not installed. Install the 'docker-compose-plugin' package (see README-RHEL.md)."
  fi
}

need_docker() {
  command -v docker >/dev/null 2>&1 || die "Docker is not installed. See README-RHEL.md, step 1."
  docker info >/dev/null 2>&1 || die "Cannot talk to Docker. Is the service running (sudo systemctl start docker)? If it is, run this script with sudo."
  find_compose
}

envval() {  # envval KEY  -> the last value of KEY in .env (empty if absent)
  [ -f .env ] || return 0
  grep -E "^[[:space:]]*$1=" .env | tail -n 1 | cut -d= -f2- | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/" || true
}

port()  { local p; p="$(envval PORTAL_PORT)"; echo "${p:-8000}"; }
scheme() { if [ -n "$(envval SSL_CERTFILE)" ]; then echo https; else echo http; fi; }

check_settings() {
  if [ ! -f .env ]; then
    cp .env.example .env
    say ""
    say "Created .env from .env.example."
    say "Open it now and set at least the two LDAP_URI_* lines (your domain controllers) and PORTAL_URL:"
    say "    vi .env"
    say "then run   ./deploy.sh install   again."
    exit 0
  fi
  if [ "$(envval MODE)" = "development" ]; then
    die "MODE=development is set in .env. That skips the password check. Remove it for a real deployment."
  fi
  # the LAST value of a setting wins (that is what Docker uses), so judge the effective values, not every line
  if printf '%s
%s' "$(envval LDAP_URI_DIC)" "$(envval LDAP_URI_LTSB)" | grep -q 'CHANGE-ME'; then
    warn "The LDAP addresses in .env are still placeholders (CHANGE-ME). Domain sign-in cannot work until you set them;
         until then people sign in with the password stored in the database (for example 123456)."
  fi
  if printf '%s' "$(envval PORTAL_URL)" | grep -q 'CHANGE-ME'; then
    warn "PORTAL_URL in .env is still a placeholder; links in e-mails will be wrong."
  fi
  if [ -z "$(envval SSL_CERTFILE)" ] && [ "$(envval PORTAL_BIND)" != "127.0.0.1" ]; then
    warn "HTTPS is not configured: passwords would cross the network unencrypted between the browser and the portal.
         Set SSL_CERTFILE / SSL_KEYFILE in .env (./deploy.sh make-cert <host> creates a test certificate),
         or bind to 127.0.0.1 and put an HTTPS reverse proxy in front."
  fi
}

load_image() {
  if [ -f "$IMAGE_TAR" ]; then
    say "Loading the image from $IMAGE_TAR ..."
    gunzip -c "$IMAGE_TAR" | docker load
  elif docker image inspect "$IMAGE" >/dev/null 2>&1; then
    say "Using the image already loaded on this VM ($IMAGE)."
  else
    die "No image: $IMAGE_TAR is missing next to this script and $IMAGE is not loaded."
  fi
}

wait_healthy() {
  say "Waiting for the portal to become healthy ..."
  local i state
  for i in $(seq 1 45); do
    state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$CONTAINER" 2>/dev/null || echo missing)"
    case "$state" in
      healthy) say "Portal is healthy."; return 0 ;;
      unhealthy|exited|dead|missing) break ;;
    esac
    sleep 2
  done
  warn "The portal did not become healthy (state: ${state:-unknown}). Last log lines:"
  docker logs --tail 40 "$CONTAINER" 2>&1 || true
  return 1
}

url() {
  local host
  host="$(envval PORTAL_URL)"
  if [ -n "$host" ] && ! printf '%s' "$host" | grep -q CHANGE-ME; then echo "$host"; else echo "$(scheme)://$(hostname -f 2>/dev/null || hostname):$(port)"; fi
}

# ---------------------------------------------------------------- commands
cmd_install() {
  need_docker
  check_settings
  mkdir -p certs backups
  load_image
  "${DC[@]}" up -d
  wait_healthy || exit 1
  say ""
  say "Portal address : $(url)"
  say "First sign-in   : PS number 123456 (the local database password you were given). Change that password in"
  say "                   User Management after the first login."
  say "Next steps      : ./deploy.sh check-ldap      (test the domain controllers)"
  say "                  ./deploy.sh test-login      (see whether the DOMAIN or the DATABASE accepts a sign-in)"
  if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    if ! firewall-cmd --query-port="$(port)/tcp" >/dev/null 2>&1; then
      say "Firewall       : firewalld is on and port $(port) is closed. Open it with:  sudo ./deploy.sh open-firewall"
    fi
  fi
}

cmd_status() {
  need_docker
  "${DC[@]}" ps
  local state
  state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$CONTAINER" 2>/dev/null || echo 'not created')"
  say ""
  say "Health  : $state"
  say "Address : $(url)"
  say "Data    : docker volume $VOLUME"
  if command -v curl >/dev/null 2>&1; then
    say "Answers : HTTP $(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 "$(scheme)://127.0.0.1:$(port)/api/auth/config" || echo 'no response')"
  fi
}

cmd_check_ldap() { need_docker; docker exec "$CONTAINER" python scripts/check_ldap.py; }

cmd_test_login() {
  need_docker
  if [ -t 0 ]; then docker exec -it "$CONTAINER" python scripts/test_login.py "$@"
  else die "test-login asks for a password, so it needs a terminal."; fi
}

cmd_logs()    { need_docker; "${DC[@]}" logs -f --tail 100; }
cmd_start()   { need_docker; "${DC[@]}" start; wait_healthy; }
cmd_stop()    { need_docker; "${DC[@]}" stop; }
cmd_restart() { need_docker; check_settings; "${DC[@]}" up -d --force-recreate; wait_healthy; }

cmd_update() {
  need_docker
  check_settings
  load_image
  "${DC[@]}" up -d --force-recreate
  wait_healthy || exit 1
  say "Updated. The database and uploaded files in the data volume were not touched."
}

cmd_backup() {
  need_docker
  mkdir -p backups
  local out="backups/portal-$(date +%Y%m%d-%H%M%S).tar.gz"
  docker exec -i "$CONTAINER" python - <<'PY'
import os, sqlite3, tarfile
db = os.environ.get('ADMIN_PORTAL_DB', '/app/data/admin_portal.db')
src = sqlite3.connect('file:%s?mode=ro' % db, uri=True)
dst = sqlite3.connect('/tmp/portal.db')
src.backup(dst); dst.close(); src.close()                      # a consistent copy while the portal is running
with tarfile.open('/tmp/backup.tar.gz', 'w:gz') as t:
    t.add('/tmp/portal.db', arcname='portal.db')
    att = os.path.join(os.path.dirname(db), 'attachments')
    if os.path.isdir(att):
        t.add(att, arcname='attachments')
os.remove('/tmp/portal.db')
PY
  # streamed out with "cat": docker cp cannot read from the container's in-memory /tmp
  docker exec "$CONTAINER" cat /tmp/backup.tar.gz > "$out"
  docker exec "$CONTAINER" rm -f /tmp/backup.tar.gz
  say "Backup written: $out  ($(du -h "$out" | cut -f1))"
  say "Copy it off this VM too (a backup on the same disk does not survive a disk failure)."
}

cmd_restore() {
  need_docker
  local file="${1:-}"
  [ -n "$file" ] && [ -f "$file" ] || die "Usage: ./deploy.sh restore backups/portal-YYYYMMDD-HHMMSS.tar.gz"
  say "This REPLACES the portal's database and uploaded files with the ones in $file."
  read -r -p "Type YES to continue: " answer
  answer="${answer%$'\r'}"                       # tolerate a carriage return (text pasted from Windows)
  [ "$answer" = "YES" ] || die "Cancelled."
  gunzip -t "$file" 2>/dev/null || die "$file is not a valid backup (it must be a .tar.gz made by ./deploy.sh backup)."
  "${DC[@]}" stop || true
  # The backup is streamed into a throw-away container that has the data volume mounted: no host folders are shared, so
  # there is nothing for SELinux to block and no path to get wrong.
  gunzip -c "$file" | docker run --rm -i --user 10001:10001 --entrypoint sh -v "$VOLUME":/app/data "$IMAGE" -c '
    set -e
    mkdir /tmp/restore && tar -x -C /tmp/restore
    [ -f /tmp/restore/portal.db ] || { echo "That backup has no portal.db inside." >&2; exit 1; }
    cp /tmp/restore/portal.db /app/data/admin_portal.db
    rm -f /app/data/admin_portal.db-wal /app/data/admin_portal.db-shm
    rm -rf /app/data/attachments
    if [ -d /tmp/restore/attachments ]; then cp -r /tmp/restore/attachments /app/data/attachments; fi
  ' || { "${DC[@]}" start || true; die "Restore failed; the portal was started again with its previous data."; }
  "${DC[@]}" start
  wait_healthy
  say "Restored from $file."
}

cmd_make_cert() {
  command -v openssl >/dev/null 2>&1 || die "openssl is not installed."
  local host="${1:-}"
  [ -n "$host" ] || die "Usage: ./deploy.sh make-cert <vm-name-or-ip>"
  mkdir -p certs
  local san="DNS:$host,DNS:localhost,IP:127.0.0.1"
  if printf '%s' "$host" | grep -Eq '^[0-9.]+$'; then san="IP:$host,DNS:localhost,IP:127.0.0.1"; fi
  openssl req -x509 -newkey rsa:2048 -nodes -days 397 -keyout certs/portal.key -out certs/portal.crt \
    -subj "/CN=$host" -addext "subjectAltName=$san" >/dev/null 2>&1
  chmod 644 certs/portal.crt
  chmod 640 certs/portal.key
  if [ "$(id -u)" = "0" ]; then chown 10001:10001 certs/portal.key certs/portal.crt; else chmod 644 certs/portal.key; fi
  say "Created certs/portal.crt and certs/portal.key (self-signed, valid 397 days, for: $host)."
  say "Now add to .env:"
  say "    SSL_CERTFILE=/app/certs/portal.crt"
  say "    SSL_KEYFILE=/app/certs/portal.key"
  say "and run ./deploy.sh restart. Browsers show a warning for a self-signed certificate; for production ask IT for a"
  say "certificate issued by the company CA."
}

cmd_open_firewall() {
  command -v firewall-cmd >/dev/null 2>&1 || die "firewalld is not installed on this VM; open port $(port)/tcp in whatever firewall you use."
  firewall-cmd --permanent --add-port="$(port)/tcp"
  firewall-cmd --reload
  say "Port $(port)/tcp is open."
}

cmd_uninstall() {
  need_docker
  "${DC[@]}" down
  if [ "${1:-}" = "--purge" ]; then
    read -r -p "This DELETES the database and uploaded files (volume $VOLUME). Type DELETE to continue: " answer
    answer="${answer%$'\r'}"
    [ "$answer" = "DELETE" ] && docker volume rm "$VOLUME" && say "Data volume deleted." || say "Data volume kept."
  else
    say "Container removed. The data volume ($VOLUME) is kept; ./deploy.sh install starts it again with the same data."
  fi
}

cmd_help() { sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

case "${1:-help}" in
  install)        shift; cmd_install "$@" ;;
  status)         shift; cmd_status "$@" ;;
  check-ldap)     shift; cmd_check_ldap "$@" ;;
  test-login)     shift; cmd_test_login "$@" ;;
  logs)           shift; cmd_logs "$@" ;;
  start)          shift; cmd_start "$@" ;;
  stop)           shift; cmd_stop "$@" ;;
  restart)        shift; cmd_restart "$@" ;;
  update)         shift; cmd_update "$@" ;;
  backup)         shift; cmd_backup "$@" ;;
  restore)        shift; cmd_restore "$@" ;;
  make-cert)      shift; cmd_make_cert "$@" ;;
  open-firewall)  shift; cmd_open_firewall "$@" ;;
  uninstall)      shift; cmd_uninstall "$@" ;;
  help|-h|--help) cmd_help ;;
  *) cmd_help; exit 1 ;;
esac
