"""
Local password hashing (PBKDF2-SHA256, salted).

Local passwords are only a fallback for when the domain (LDAP) servers cannot be
reached. They are stored as hashes, never in clear text, and never sent to the browser.
"""

import hashlib
import hmac
import secrets

ITERATIONS = 600_000
MIN_LENGTH = 8
MAX_LENGTH = 128
_COMMON = {'password', 'password1', 'passw0rd', 'admin123', 'welcome1', 'welcome@123',
           'qwerty123', '12345678', '123456789', 'letmein123', 'changeme', 'changeme1'}


def validate(password):
    """Return an error message, or None when the password is acceptable."""
    if not isinstance(password, str) or len(password) < MIN_LENGTH:
        return f"Password must be at least {MIN_LENGTH} characters."
    if len(password) > MAX_LENGTH:
        return "Password is too long."
    if not (any(c.islower() for c in password) and any(c.isupper() for c in password) and any(c.isdigit() for c in password)):
        return "Password must contain an uppercase letter, a lowercase letter and a digit."
    if password.lower() in _COMMON:
        return "That password is too common. Please choose another."
    return None


def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, ITERATIONS)
    return f"pbkdf2_sha256${ITERATIONS}${salt.hex()}${digest.hex()}"


_DUMMY = None


def dummy_hash():
    """A valid hash nobody knows the password of; used to keep failed lookups as slow as real ones."""
    global _DUMMY
    if _DUMMY is None:
        _DUMMY = hash_password(secrets.token_urlsafe(24))
    return _DUMMY


def verify_password(password, stored):
    """Constant-time check of a password against a stored hash."""
    try:
        scheme, iterations, salt_hex, digest_hex = str(stored or '').split('$')
        if scheme != 'pbkdf2_sha256':
            return False
        digest = hashlib.pbkdf2_hmac('sha256', str(password or '').encode('utf-8'),
                                     bytes.fromhex(salt_hex), int(iterations))
        return hmac.compare_digest(digest.hex(), digest_hex)
    except (ValueError, TypeError):
        return False
