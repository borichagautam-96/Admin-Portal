"""
Check the mail relay from this computer by sending one formal sample letter.

    python scripts/send_test_mail.py first.last@company.com
    python scripts/send_test_mail.py first.last@company.com --event REQUEST_APPROVED

It uses the same settings as the portal (.env: SMTP_HOST, SMTP_PORT, SMTP_FROM ...), so when this works the
portal's own mails will work too. Nothing is written to the database.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from portal import env_loader  # noqa: F401,E402  (loads .env)
from portal import db  # noqa: E402
from portal import email_service  # noqa: E402
from portal import mailer  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('to', help='address that receives the sample mail')
    parser.add_argument('--event', default='REQUEST_APPROVED', choices=sorted(mailer.EVENTS))
    args = parser.parse_args()
    if not email_service._EMAIL.match(args.to):
        sys.exit('"%s" is not a valid e-mail address.' % args.to)

    conn = db.get_db()
    cfg = mailer.settings(conn)
    conn.close()
    if not cfg['host']:
        sys.exit('SMTP_HOST is not set. Add it to .env first.')
    print('Relay : %s:%s   From: %s   TLS: %s   Login: %s' % (
        cfg['host'], cfg['port'], cfg['from'], 'yes' if cfg['tls'] else 'no', 'yes' if cfg['user'] else 'no'))

    rows = [('Reference', 'CR-2026-0001'), ('Type', 'Conference Room'), ('Subject', 'Quarterly Review Meeting'),
            ('Venue', 'Conference Room A'), ('Date', '20 August 2026'), ('Time', '10:00 – 15:00'),
            ('Status', 'Approved')]
    subject, text, html = mailer.compose(args.event, 'Colleague', 'Sample letter from the Admin Portal',
                                         'This is a test message to confirm that the mail relay accepts mail from the portal.', rows)
    try:
        mailer.send_now(cfg, args.to, subject, text, html)
    except Exception as exc:
        sys.exit('NOT SENT: %s\nCheck that this computer can reach %s:%s (VPN / firewall) and that the relay allows its address.'
                 % (exc, cfg['host'], cfg['port']))
    print('Sent to %s. Ask the recipient to check the inbox (and junk folder).' % args.to)


if __name__ == '__main__':
    main()
