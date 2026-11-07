#!/usr/bin/env bash
# ============================================================
#  Org Workflow Portal - start (Linux / macOS)
#  Note: the bundled "wheels" folder is for Windows x64. On
#  Linux/macOS this script installs from the internet (or your
#  own package mirror) instead.
# ============================================================
cd "$(dirname "$0")" || exit 1

PY="python3"
command -v "$PY" >/dev/null 2>&1 || PY="python"
if ! command -v "$PY" >/dev/null 2>&1; then
  echo "*** Python 3.9+ was not found on PATH. ***"
  exit 1
fi

PYRUN="$PY"
if [ ! -x ".venv/bin/python" ]; then
  echo "Creating virtual environment..."
  "$PY" -m venv .venv 2>/dev/null || true
fi
if [ -x ".venv/bin/python" ]; then
  PYRUN=".venv/bin/python"
else
  echo "[note] virtual environment not available - using the system Python."
fi

echo "Installing dependencies..."
if [ -d "wheels" ]; then
  "$PYRUN" -m pip install --no-index --find-links wheels -r requirements.txt \
    || "$PYRUN" -m pip install -r requirements.txt \
    || "$PYRUN" -m pip install --user -r requirements.txt
else
  "$PYRUN" -m pip install -r requirements.txt \
    || "$PYRUN" -m pip install --user -r requirements.txt
fi

if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "Created .env (edit it to switch to Active Directory login)."
fi

if [ ! -f "instance/portal.db" ]; then
  echo "Seeding demo users..."
  "$PYRUN" seed.py
fi

echo "Login page: http://127.0.0.1:5000"
echo "Demo logins: admin/admin123  manager1/mgr123  empuser/emp123  security1/sec123"
echo "Press CTRL+C to stop the server."
"$PYRUN" app.py
