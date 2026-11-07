# Corporate Admin Services Portal - Dockerfile
FROM python:3.11-slim

# Run as an unprivileged user
RUN useradd --system --create-home --uid 10001 portal
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=portal:portal . .
RUN mkdir -p /app/data && chown portal:portal /app/data

# Sign-in: the domain (LDAP) is asked first; people without a domain login use the local password set for them
# in User Management. BOOTSTRAP_ADMIN_* creates that Super Admin on the first start (never resets a changed
# password). Change the password after the first login, or override it with -e BOOTSTRAP_ADMIN_PASSWORD=...
ENV PORT=8000 \
    ADMIN_PORTAL_DB=/app/data/admin_portal.db \
    PYTHONUNBUFFERED=1 \
    BOOTSTRAP_ADMIN_PS=123456 \
    BOOTSTRAP_ADMIN_PASSWORD=Admin@123

USER portal
EXPOSE 8000

# The database lives in a volume so it survives container recreation
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python -c "import os,urllib.request;urllib.request.urlopen('http://127.0.0.1:%s/api/auth/config' % os.environ.get('PORT','8000'), timeout=4)"

CMD ["python", "server.py"]
