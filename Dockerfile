# Corporate Admin Services Portal - Dockerfile
FROM python:3.11-slim

LABEL org.opencontainers.image.title="Corporate Admin Services Portal" \
      org.opencontainers.image.description="Admin portal: domain (LDAP) sign-in with a database-password fallback"

# Run as an unprivileged user
RUN useradd --system --create-home --uid 10001 portal
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=portal:portal . .
# The clean database prepared for this release (see scripts/prepare_release_db.py). Copied into the data volume on the
# first start only (scripts/docker-entrypoint.sh); a later start never touches the volume's database.
COPY --chown=portal:portal deploy/seed/ /app/seed/
RUN sed -i 's/\r$//' /app/scripts/docker-entrypoint.sh && chmod 755 /app/scripts/docker-entrypoint.sh \
 && mkdir -p /app/data /app/certs && chown portal:portal /app/data

# Sign-in: the domain (LDAP) is asked first; people the domain does not know (or when it cannot be reached) use the
# password stored for them in the database (set in User Management). Nothing secret is baked into the image: LDAP
# addresses, SMTP and the like come from the .env file next to docker-compose.yml at run time.
# SEED_DEMO_DATA=false: a brand-new database would get reference data only, never demo people or requests.
ENV PORT=8000 \
    ADMIN_PORTAL_DB=/app/data/admin_portal.db \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    SEED_DEMO_DATA=false \
    TZ=Asia/Kolkata

USER portal
EXPOSE 8000

# The database and uploaded files live in a volume so they survive container recreation
VOLUME ["/app/data"]

# Healthy when the server answers at all (a redirect to https counts: it means HTTPS is on and the server is up)
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import http.client,os,sys;c=http.client.HTTPConnection('127.0.0.1',int(os.environ.get('PORT','8000')),timeout=4);c.request('GET','/api/auth/config');sys.exit(0 if c.getresponse().status<500 else 1)"

ENTRYPOINT ["/app/scripts/docker-entrypoint.sh"]
CMD ["python", "-m", "portal"]
