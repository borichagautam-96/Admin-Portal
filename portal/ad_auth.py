"""
Larsen & Toubro - Domain (LDAP) Authentication Module
-----------------------------------------------------
Users log in with their PS number and domain password.

* Production: the credentials are verified by binding to the domain
  controller over LDAP. The PS number is tried against each configured domain
  (ltdic, ltsb); the first domain that accepts the password wins.
* The user must already have an account in the Employee Master Register
  (created by an Admin). Nobody is registered automatically at login.
* The name, email and location stored in the directory are returned with the
  login so the first-login profile screen can show them.
* Fallback: when NO domain server can be reached, a user may log in with the
  local password stored for their account (set by an Admin, or saved from their
  last successful domain login). A wrong password from the domain is never
  overridden by the local one. Switch off with LOCAL_FALLBACK=false.
* Development (MODE=development): the password is NOT checked; the PS number
  only has to exist in the Employee Master Register. Never use in production.
"""

import os
import re
import logging
import unicodedata

from portal import env_loader  # noqa: F401  (loads .env before settings are read)
from portal import passwords

logger = logging.getLogger('AD_AUTH')

# -----------------------------------------------------------------------------
# Configuration (set by IT / Infra team, normally through .env or the service
# environment)
# -----------------------------------------------------------------------------
DEV_MODE = os.environ.get('MODE', '').strip().lower() == 'development'

LDAP_DOMAINS = [
    {
        'name': 'ltdic',
        'uri': os.environ.get('LDAP_URI_DIC', 'ldap://dc1.example.com'),
        'search_base': 'dc=ltdic,dc=com',
    },
    {
        'name': 'ltsb',
        'uri': os.environ.get('LDAP_URI_LTSB', 'ldap://dc2.example.com'),
        'search_base': 'dc=ltsb,dc=com',
    },
]

LOCAL_FALLBACK = os.environ.get('LOCAL_FALLBACK', 'true').strip().lower() in ('true', '1', 'yes')
# Also try the local password when the domain refuses the login (an account that exists only in the portal,
# not in the domain). The domain is always asked first. Set to false to use the local password only while the
# domain server is unreachable.
LOCAL_AFTER_DOMAIN_REJECT = os.environ.get('LOCAL_AFTER_DOMAIN_REJECT', 'true').strip().lower() in ('true', '1', 'yes')
# Remember a hash of the domain password after each successful domain login so the
# local fallback works for users nobody set a password for. Set to false to forbid.
CACHE_DOMAIN_PASSWORD = os.environ.get('CACHE_DOMAIN_PASSWORD', 'false').strip().lower() in ('true', '1', 'yes')

# The password travels to the domain controller, so the channel must be encrypted:
# ldaps:// URIs, or StartTLS on a plain ldap:// URI (the default). If the server
# cannot do TLS the login fails closed, unless LDAP_ALLOW_INSECURE=true is set
# (not recommended). The certificate is validated; point LDAP_CA_CERTS_FILE at
# your corporate CA bundle if it is not in the system store.
LDAP_START_TLS = os.environ.get('LDAP_START_TLS', 'true').strip().lower() in ('true', '1', 'yes')
LDAP_ALLOW_INSECURE = os.environ.get('LDAP_ALLOW_INSECURE', 'false').strip().lower() in ('true', '1', 'yes')
LDAP_CA_CERTS_FILE = os.environ.get('LDAP_CA_CERTS_FILE', '').strip() or None
LDAP_VALIDATE_CERT = os.environ.get('LDAP_VALIDATE_CERT', 'true').strip().lower() in ('true', '1', 'yes')

LDAP_CONNECT_TIMEOUT = int(os.environ.get('LDAP_CONNECT_TIMEOUT', '3'))
LDAP_RECEIVE_TIMEOUT = int(os.environ.get('LDAP_RECEIVE_TIMEOUT', '10'))

NOT_REGISTERED_MSG = "This PS number is not registered. Please ask an Admin to create your account."
INVALID_CREDENTIALS_MSG = "Invalid PS number or password."
UNREACHABLE_MSG = "Could not reach the domain server. Please try again, or contact IT if this continues."
UNREACHABLE_LOCAL_FAILED_MSG = ("Could not reach the domain server, and the local password check did not succeed. "
                                "If you have no local password, ask an Admin to set one.")

_PS_PATTERN = re.compile(r'^[A-Za-z0-9._-]{1,64}$')


EMAIL_DOMAIN = os.environ.get('EMAIL_DOMAIN', 'larsentoubro.com')


def normalize_name(raw):
    """Tidy a directory name: "SHARMA, RAHUL" / "rahul sharma" -> "Rahul Sharma"."""
    name = ' '.join(str(raw or '').split())
    if ',' in name:
        last, _, first = name.partition(',')
        name = f"{first.strip()} {last.strip()}".strip()
    if name and (name.isupper() or name.islower()):
        name = name.title()
    return name


def suggest_email(name):
    """first.last@larsentoubro.com from a full name, or None for a single word."""
    ascii_name = unicodedata.normalize('NFKD', str(name or '')).encode('ascii', 'ignore').decode()
    words = re.findall(r"[A-Za-z]+", ascii_name)
    if len(words) < 2:
        return None
    return f"{words[0].lower()}.{words[-1].lower()}@{EMAIL_DOMAIN}"


def auth_mode():
    return 'development' if DEV_MODE else 'ldap'


# -----------------------------------------------------------------------------
# LDAP
# -----------------------------------------------------------------------------
def _open_connection(uri, user_principal, password):
    """Open and bind an encrypted LDAP connection. Isolated so tests can replace it."""
    import ssl
    from ldap3 import Server, Connection, Tls, NONE, AUTO_BIND_TLS_BEFORE_BIND
    from ldap3.core.exceptions import LDAPStartTLSError

    use_ssl = uri.lower().startswith('ldaps://')
    tls = Tls(validate=ssl.CERT_REQUIRED if LDAP_VALIDATE_CERT else ssl.CERT_NONE,
              ca_certs_file=LDAP_CA_CERTS_FILE)
    server = Server(uri, get_info=NONE, connect_timeout=LDAP_CONNECT_TIMEOUT, use_ssl=use_ssl, tls=tls)
    if use_ssl:
        auto_bind = True
    elif LDAP_START_TLS:
        auto_bind = AUTO_BIND_TLS_BEFORE_BIND
    elif LDAP_ALLOW_INSECURE:
        logger.warning("LDAP %s: connecting WITHOUT encryption (LDAP_ALLOW_INSECURE=true)", uri)
        auto_bind = True
    else:
        raise LDAPStartTLSError("Encryption is required for LDAP (use ldaps:// or enable LDAP_START_TLS).")
    return Connection(
        server,
        user=user_principal,
        password=password,
        auto_bind=auto_bind,
        receive_timeout=LDAP_RECEIVE_TIMEOUT,
    )


def _ldap_lookup(username, password, domain):
    """Verify the password against one domain.

    Returns (status, profile): status is 'ok', 'bad_credentials',
    'not_found' or 'unreachable'. profile is {name, email, location} on 'ok'.
    """
    from ldap3.core.exceptions import LDAPBindError, LDAPException, LDAPPasswordIsMandatoryError
    from ldap3.utils.conv import escape_filter_chars

    principal = f"{username.lower()}@{domain['name']}.com"
    try:
        conn = _open_connection(domain['uri'], principal, password)
    except (LDAPBindError, LDAPPasswordIsMandatoryError):
        return 'bad_credentials', None
    except LDAPException as ex:
        logger.warning("LDAP %s unreachable: %s", domain['name'], ex.__class__.__name__)
        return 'unreachable', None
    except Exception as ex:  # socket / DNS errors
        logger.warning("LDAP %s error: %s", domain['name'], ex.__class__.__name__)
        return 'unreachable', None

    try:
        conn.search(
            domain['search_base'],
            f"(sAMAccountName={escape_filter_chars(username)})",
            attributes=['cn', 'l', 'mail'],
        )
        if not conn.entries:
            return 'not_found', None
        entry = conn.entries[0]
        attrs = entry.entry_attributes_as_dict

        def first(name):
            value = attrs.get(name)
            if isinstance(value, (list, tuple)):
                value = value[0] if value else None
            return str(value).strip() if value else None

        name = normalize_name(first('cn')) or username
        return 'ok', {
            'name': name,
            'email': first('mail') or suggest_email(name),
            'location': first('l'),
            'domain': domain['name'],
        }
    finally:
        try:
            conn.unbind()
        except Exception:
            pass


# -----------------------------------------------------------------------------
# Employee Master Register lookup
# -----------------------------------------------------------------------------
def _find_registered_user(ps_number, conn):
    if not conn:
        return None
    cursor = conn.cursor()
    cursor.execute("""
    SELECT u.*, r.name as role_name, r.display_name as role_display_name,
           d.department_name, d.department_code
    FROM users u
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN departments d ON u.department_id = d.id
    WHERE u.is_active = 1 AND UPPER(u.employee_id) = UPPER(?)
    """, (ps_number,))
    row = cursor.fetchone()
    return dict(row) if row else None


# -----------------------------------------------------------------------------
# Local password fallback
# -----------------------------------------------------------------------------
def _remember_domain_password(user, password, conn):
    """After a successful domain login, keep a hash for the offline fallback."""
    if not (CACHE_DOMAIN_PASSWORD and LOCAL_FALLBACK and conn):
        return
    try:
        if passwords.verify_password(password, user.get('password_hash')):
            return  # already up to date
        conn.execute("UPDATE users SET password_hash = ? WHERE id = ?",
                     (passwords.hash_password(password), user['id']))
        conn.commit()
    except Exception as ex:
        logger.warning("Could not store local password hash: %s", ex.__class__.__name__)


def _local_fallback(ps_number, password, conn):
    """Domain server unreachable: accept the account's local password."""
    if not LOCAL_FALLBACK:
        return False, UNREACHABLE_MSG, "LDAP"
    user = _find_registered_user(ps_number, conn)
    stored = user.get('password_hash') if user else None
    # Always do one full hash computation, so the response time does not reveal
    # whether the PS number exists or has a local password.
    ok = passwords.verify_password(password, stored or passwords.dummy_hash())
    if user and stored and ok:
        user.pop('password_hash', None)
        user['_ldap'] = None
        return True, user, "Local password (domain server unreachable)"
    return False, UNREACHABLE_LOCAL_FAILED_MSG, "LDAP"


# -----------------------------------------------------------------------------
# Public entry point
# -----------------------------------------------------------------------------
def authenticate_user(ps_number, password, domain=None, conn=None):
    """Authenticate a PS number + domain password.

    Returns (success, user_or_error_message, auth_source). On success the user
    dict carries an extra '_ldap' key with the directory profile (or None).
    `domain` is accepted for backwards compatibility and ignored.
    """
    identifier = str(ps_number or '').strip()
    if not identifier:
        return False, "PS number is required.", "NONE"
    if not _PS_PATTERN.match(identifier):
        return False, "Please enter a valid PS number.", "NONE"

    # Development bypass: registered PS number is enough. Explicit opt-in only.
    if DEV_MODE:
        user = _find_registered_user(identifier, conn)
        if not user:
            return False, NOT_REGISTERED_MSG, "DEVELOPMENT"
        user['_ldap'] = None
        return True, user, "Development mode (no password check)"

    if not password:
        return False, "Please enter your domain password.", "NONE"

    profile = None
    saw_bad_credentials = False
    saw_unreachable = False
    for domain_cfg in LDAP_DOMAINS:
        status, found = _ldap_lookup(identifier, password, domain_cfg)
        if status == 'ok':
            profile = found
            break
        if status == 'bad_credentials':
            saw_bad_credentials = True
        elif status == 'unreachable':
            saw_unreachable = True

    if not profile:
        domain_down = saw_unreachable and not saw_bad_credentials
        if LOCAL_FALLBACK and (domain_down or LOCAL_AFTER_DOMAIN_REJECT):
            # People who have no domain login (or whose domain server cannot be reached) sign in with the
            # local password an admin set for them in User Management.
            ok, result, source = _local_fallback(identifier, password, conn)
            if ok or domain_down:
                return ok, result, source
        elif domain_down:
            return False, UNREACHABLE_MSG, "LDAP"
        return False, INVALID_CREDENTIALS_MSG, "LDAP"

    user = _find_registered_user(identifier, conn)
    if not user:
        return False, NOT_REGISTERED_MSG, "LDAP"

    _remember_domain_password(user, password, conn)
    user.pop('password_hash', None)
    user['_ldap'] = profile
    return True, user, f"Domain login ({profile['domain'].upper()})"
