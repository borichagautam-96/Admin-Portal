#!/usr/bin/env bash
# Build the deployment bundle: one .tar file to copy to the Red Hat VM.
#
#     bash deploy/build_bundle.sh [version]            e.g.  bash deploy/build_bundle.sh 1.0
#
# 1. makes a CLEAN COPY of the working database (admin_portal.db is only read, never changed)
# 2. builds the Docker image for linux/amd64 with that copy inside
# 3. saves the image, and packs it with docker-compose.yml, the settings template, deploy.sh and the guide
#
# Output: dist/admin-portal-<version>.tar  (+ .sha256)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

VERSION="${1:-$(date +%Y%m%d-%H%M)}"
SOURCE_DB="${SOURCE_DB:-admin_portal.db}"
PY="${PYTHON:-python}"
NAME="admin-portal-$VERSION"
STAGE="dist/stage/$NAME"

[ -f "$SOURCE_DB" ] || { echo "Source database not found: $SOURCE_DB (set SOURCE_DB=...)"; exit 1; }

echo "== 1/4  clean database (from $SOURCE_DB, which is only read)"
mkdir -p deploy/seed
"$PY" scripts/prepare_release_db.py --source "$SOURCE_DB" --out deploy/seed/admin_portal.db

echo "== 2/4  docker image (linux/amd64)"
docker build --platform linux/amd64 -t "lt-admin-portal:$VERSION" -t lt-admin-portal:latest .

echo "== 3/4  save image + assemble the bundle"
rm -rf "$STAGE"
mkdir -p "$STAGE/certs" "$STAGE/backups"
docker save lt-admin-portal:latest "lt-admin-portal:$VERSION" | gzip -9 > "$STAGE/admin-portal-image.tar.gz"
# the image is loaded, never built, on the VM: drop the "build: ." line from the shipped compose file
grep -v '^    build: \.' docker-compose.yml > "$STAGE/docker-compose.yml"
cp deploy/bundle/env.example "$STAGE/.env.example"
# a ready-to-run .env (so that "docker load" + "docker compose up -d" is all that is needed); edit it for LDAP / e-mail
sed -e 's|^PORTAL_URL=.*|# PORTAL_URL=https://vm-name-or-ip:8000|' deploy/bundle/env.example > "$STAGE/.env"
cp deploy/bundle/deploy.sh deploy/bundle/README-RHEL.md "$STAGE/"
chmod +x "$STAGE/deploy.sh"
printf 'Put your company CA certificate (PEM) and the portal HTTPS certificate/key here. See README-RHEL.md.\n' > "$STAGE/certs/README.txt"
printf 'Backups made by ./deploy.sh backup are written here.\n' > "$STAGE/backups/README.txt"
echo "$VERSION" > "$STAGE/VERSION"
( cd "$STAGE" && sha256sum admin-portal-image.tar.gz docker-compose.yml deploy.sh .env.example README-RHEL.md > SHA256SUMS )

echo "== 4/4  pack"
mkdir -p dist
tar -cf "dist/$NAME.tar" -C dist/stage "$NAME"
( cd dist && sha256sum "$NAME.tar" > "$NAME.tar.sha256" )
ls -lh "dist/$NAME.tar"
echo "Done: dist/$NAME.tar"
