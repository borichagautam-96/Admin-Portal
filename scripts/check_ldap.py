"""
Check the domain (LDAP) connection from where the portal runs, without any password.

    ./deploy.sh check-ldap                                          (or: docker compose exec admin-portal python scripts/check_ldap.py)

For each configured domain controller it reports, step by step: DNS lookup, TCP connection, and the encrypted
channel (StartTLS on ldap://, or the TLS handshake on ldaps://) including whether the server certificate is trusted.
It also shows how sign-in will behave (domain first, then the database password). It never sends a credential.

Exit code 0 when at least one domain controller is fully usable, 1 otherwise.
"""
import os
import socket
import ssl
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from portal import ad_auth  # noqa: E402


def check(domain):
    name, uri = domain['name'], domain['uri']
    parsed = urllib.parse.urlparse(uri)
    host = parsed.hostname or ''
    use_ssl = (parsed.scheme or '').lower() == 'ldaps'
    port = parsed.port or (636 if use_ssl else 389)
    print(f"\n[{name}]  {uri}")
    if not host or host.endswith('example.com'):
        print("  !   This is still the placeholder address. Set LDAP_URI_%s in your .env file." % ('DIC' if name == 'ltdic' else 'LTSB'))
        return False

    try:
        addrs = sorted({info[4][0] for info in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)})
        print(f"  ok  DNS: {host} -> {', '.join(addrs)}")
    except OSError as ex:
        print(f"  X   DNS lookup failed ({ex}). The container cannot resolve {host}.")
        print("      Fix: use the server's IP address in the URI, or give the container your DNS server (docker-compose.override.yml, see .env.example).")
        return False

    try:
        with socket.create_connection((host, port), timeout=ad_auth.LDAP_CONNECT_TIMEOUT + 2):
            print(f"  ok  TCP: port {port} is open")
    except OSError as ex:
        print(f"  X   Cannot connect to {host}:{port} ({ex}).")
        print("      Fix: allow this VM to reach the domain controller on that port (389 for ldap://, 636 for ldaps://).")
        return False

    try:
        from ldap3 import Server, Connection, Tls, NONE
        tls = Tls(validate=ssl.CERT_REQUIRED if ad_auth.LDAP_VALIDATE_CERT else ssl.CERT_NONE, ca_certs_file=ad_auth.LDAP_CA_CERTS_FILE)
        server = Server(uri, get_info=NONE, connect_timeout=ad_auth.LDAP_CONNECT_TIMEOUT, use_ssl=use_ssl, tls=tls)
        conn = Connection(server, auto_bind=False, receive_timeout=ad_auth.LDAP_RECEIVE_TIMEOUT)
        conn.open()
        if use_ssl:
            print("  ok  TLS: ldaps:// handshake succeeded and the certificate is trusted")
        elif ad_auth.LDAP_START_TLS:
            if conn.start_tls():
                print("  ok  TLS: StartTLS succeeded and the certificate is trusted")
            else:
                print(f"  X   StartTLS was refused by the server: {conn.result}")
                return False
        else:
            print("  !   LDAP_START_TLS is off: passwords would travel unencrypted (only acceptable in a lab).")
        conn.unbind()
        return True
    except Exception as ex:
        text = str(ex)
        print(f"  X   Encrypted connection failed: {ex.__class__.__name__}: {text[:200]}")
        if 'certificate' in text.lower():
            print("      The server certificate is not trusted. Put your corporate CA certificate (PEM) in ./certs/ and set")
            print("      LDAP_CA_CERTS_FILE=/app/certs/<file>.pem in .env, then restart. (Lab only: LDAP_VALIDATE_CERT=false.)")
        else:
            print("      Check the URI scheme: ldap:// needs StartTLS support on the server, or use ldaps://.")
        return False


def main():
    print("Domain sign-in configuration")
    print(f"  mode ................... {ad_auth.auth_mode()}" + ("   <-- NEVER use development mode in production" if ad_auth.DEV_MODE else ""))
    print(f"  database fallback ...... {'on' if ad_auth.LOCAL_FALLBACK else 'OFF'}")
    if ad_auth.LOCAL_FALLBACK:
        when = "when the domain does not accept the login OR cannot be reached" if ad_auth.LOCAL_AFTER_DOMAIN_REJECT else "only when the domain cannot be reached"
        print(f"  database password used . {when}")
    encrypted = ad_auth.LDAP_START_TLS or any(d['uri'].lower().startswith('ldaps') for d in ad_auth.LDAP_DOMAINS)
    print(f"  encryption ............. {'StartTLS / ldaps' if encrypted else 'NONE'}"
          f"{'  (CA file: ' + ad_auth.LDAP_CA_CERTS_FILE + ')' if ad_auth.LDAP_CA_CERTS_FILE else ''}")

    results = [check(d) for d in ad_auth.LDAP_DOMAINS]
    print()
    if any(results):
        print("RESULT: at least one domain controller is reachable and encrypted. Domain sign-in will work.")
        print("        Try a real sign-in with:  ./deploy.sh test-login")
        return 0
    print("RESULT: no domain controller is usable yet. Until that is fixed, people sign in with the password stored for them in the")
    print("        database (the fallback), so the portal still works, but nobody can use their domain password.")
    return 1


if __name__ == '__main__':
    sys.exit(main())
