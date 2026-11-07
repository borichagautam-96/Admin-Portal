"""
EXPIRY MAILER
=============
Emails the "expired, by category" report without anyone opening the portal, so
it can be run from Windows Task Scheduler (or cron on Linux).

Examples
--------
    python expiry_mailer.py                      # everything expired, both modes
    python expiry_mailer.py --scope expiring     # only "expiring soon" items
    python expiry_mailer.py --scope both
    python expiry_mailer.py --mode summary       # only the per-category digest
    python expiry_mailer.py --mode holders       # only the notice to each person
    python expiry_mailer.py --dry-run            # print the messages, send nothing
    python expiry_mailer.py --excel              # also write the Excel dump next to this file

Sending only happens when NOTIFY_BACKEND=email and SMTP_* are set in .env —
otherwise the script prints exactly what it *would* have sent and exits 0.
"""
import argparse
import os
import sys
from datetime import date

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)
os.chdir(BASE)

import app as appmod                                          # noqa: E402

SCOPES = {'expired': ['expired'], 'expiring': ['expiring'], 'both': ['expired', 'expiring']}


def main():
    ap = argparse.ArgumentParser(description='Email the expiry report, by category.')
    ap.add_argument('--scope', choices=sorted(SCOPES), default='expired',
                    help='which items to report (default: expired)')
    ap.add_argument('--mode', choices=['all', 'summary', 'holders'], default='all',
                    help='who to email (default: all)')
    ap.add_argument('--dry-run', action='store_true', help='print the messages, send nothing')
    ap.add_argument('--excel', action='store_true', help='also write an .xlsx dump next to this file')
    args = ap.parse_args()

    total_sent = total_skipped = 0
    total_items = 0

    with appmod.app.app_context():
        live = appmod.EMAIL_ENABLED and not args.dry_run
        if not live:
            reason = 'dry run' if args.dry_run else 'NOTIFY_BACKEND/SMTP not configured'
            print(f'[expiry-mailer] email is OFF ({reason}) — printing instead of sending.\n')

        for scope in SCOPES[args.scope]:
            buckets = appmod.expiry_buckets(scope)
            count = sum(b['count'] for b in buckets.values())
            total_items += count
            print(f'=== {scope.upper()} — {count} item(s) in {len(buckets)} category(ies) ===')
            if not count:
                print('  (nothing to report)\n')
                continue

            if args.mode in ('all', 'summary'):
                tos = appmod.expiry_recipients()
                for ft, body in appmod._expiry_mail_summary(buckets, scope).items():
                    subject = f'[Expiry] {buckets[ft]["label"]} — {buckets[ft]["count"]} {scope}'
                    sent = False
                    for to in (tos if live else []) or ['<preview>']:
                        if live and appmod.send_email(to, subject, body):
                            sent = True
                        elif not live:
                            print(f'--- To: {tos or "no recipients configured"} | {subject} ---')
                            print(body + '\n')
                    total_sent += 1 if sent else 0
                    total_skipped += 0 if sent else 1

            if args.mode in ('all', 'holders'):
                for _uid, (body, holder) in appmod._expiry_mail_holders(buckets, scope).items():
                    subject = f'Your permission(s) are {scope} — action needed'
                    if live and holder.email:
                        if appmod.send_email(holder.email, subject, body):
                            total_sent += 1
                        else:
                            total_skipped += 1
                    else:
                        if not live:
                            print(f'--- To: {holder.email or holder.username} | {subject} ---')
                            print(body + '\n')
                        total_skipped += 1

            if args.excel:
                try:
                    from openpyxl import Workbook
                    wb = Workbook()
                    wb.remove(wb.active)
                    for ft, b in buckets.items():
                        ws = wb.create_sheet(title=(b['prefix'] or ft)[:31])
                        ws.append(appmod.EXPORT_HEADERS)
                        for it in b['items']:
                            ws.append(appmod.export_row(it['req']))
                    if not wb.sheetnames:
                        wb.create_sheet('No results').append(appmod.EXPORT_HEADERS)
                    out = os.path.join(BASE, f'{scope}-permissions-{date.today():%Y%m%d}.xlsx')
                    wb.save(out)
                    print(f'[expiry-mailer] wrote {out}')
                except Exception as exc:
                    print(f'[expiry-mailer] Excel dump failed: {exc}')

        appmod.log_audit(None, None, 'expiry_mailer',
                         f'{args.scope}/{args.mode}: {total_sent} sent, {total_skipped} skipped')

    print(f'\n[expiry-mailer] done — {total_items} item(s), {total_sent} email(s) sent, '
          f'{total_skipped} not sent.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
