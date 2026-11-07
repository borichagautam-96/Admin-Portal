#!/usr/bin/env bash
# ================================================================
# Larsen & Toubro - Corporate Admin Services Portal
# Linux Server Startup Script
# ================================================================

set -e

# Detect python3
if command -v python3 &>/dev/null; then
    PY_CMD=python3
elif command -v python &>/dev/null; then
    PY_CMD=python
else
    echo "[ERROR] Python 3.10+ is required but not found in PATH."
    exit 1
fi

echo "================================================================"
echo "  LARSEN & TOUBRO - CORPORATE ADMIN SERVICES PORTAL"
echo "================================================================"
echo "[INFO] Using Python: $($PY_CMD --version)"

# Install requirements
if [ -f "requirements.txt" ]; then
    echo "[INFO] Checking dependencies..."
    $PY_CMD -m pip install -r requirements.txt --quiet
fi

# Set default port if not already set
export PORT=${PORT:-8000}

echo "================================================================"
echo "  Starting server on port ${PORT}..."
echo "  Local Access:   http://localhost:${PORT}"
echo "================================================================"

exec $PY_CMD -m portal
