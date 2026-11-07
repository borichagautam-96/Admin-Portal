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
# in User Management. No credentials are baked into the image: pass BOOTSTRAP_ADMIN_PS and BOOTSTRAP_ADMIN_PASSWORD
# at run time (see docker-compose.yml) to create the first Super Admin. It is created once; a restart never resets it.
ENV PORT=8000 \
    ADMIN_PORTAL_DB=/app/data/admin_portal.db \
    PYTHONUNBUFFERED=1

USER portal
EXPOSE 8000

# The database lives in a volume so it survives container recreation
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python -c "import os,urllib.request;urllib.request.urlopen('http://127.0.0.1:%s/api/auth/config' % os.environ.get('PORT','8000'), timeout=4)"

CMD ["python", "-m", "portal"]
