"""
The tests talk to throw-away servers over plain HTTP, so they must not pick up the HTTPS settings in the
developer's own .env (a Secure cookie is never sent back over http://). Blank values here win over .env
because env_loader never overrides a variable that is already set. The HTTPS behaviour itself is tested in
test_security.py with its own certificate.

The same goes for the mail relay: tests must never try to send real mail, so SMTP is switched off and the
mail tests use their own local sink (test_mailer.py).
"""
import os

os.environ['SSL_CERTFILE'] = ''
os.environ['SSL_KEYFILE'] = ''
os.environ['SMTP_ENABLED'] = 'false'
os.environ['SMTP_HOST'] = ''
