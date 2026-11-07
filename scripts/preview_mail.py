"""
Write sample portal mails as web pages, framed like an Outlook reading pane, so they can be looked at (and shown
to others) without sending anything.

    python scripts/preview_mail.py            # writes samples/mail/*.html
    python scripts/preview_mail.py --png      # also writes a picture of each one (needs playwright + Edge)

Open the files in a browser. The body is the exact HTML the portal sends. Desktop Outlook draws mail with the Word
engine instead of a browser, so the portal's mail uses table layouts and inline styles that both render alike.
"""
import argparse
import base64
import html
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from portal import env_loader  # noqa: F401,E402
from portal import mailer      # noqa: E402

DASH = mailer.DASH

SAMPLES = {
    'approved': ('REQUEST_APPROVED', 'Rahul Sharma', 'x', '', [
        ('Reference', 'CR-2026-0142'), ('Venue', 'Conference Room A'), ('When', '20 August 2026, 10:00 %s 15:00 (5 hours)' % DASH),
        ('Attendees', '12'), ('Purpose', 'Quarterly Review Meeting'), ('Approved by', 'Admin Manager')],
        dict(subject='Approved: Conference Room A %s 20 August, 10:00 %s 15:00' % (DASH, DASH),
             intro='Your booking has been approved.',
             outro='Should you need to change or cancel it, please do so from the portal before the booking starts.',
             button='View Request')),
    'approval_required': ('NEW_INCOMING_REQUEST', 'Vikram Malhotra', 'x', '', [
        ('Reference', 'CR-2026-0142'), ('Requested by', 'Rahul Sharma (PS EMP101), Engineering & Product'),
        ('Venue', 'Conference Room A'), ('Date and time', '20 August 2026, 10:00 %s 15:00 (5 hours)' % DASH),
        ('Purpose', 'Quarterly Review Meeting')],
        dict(subject='Action Required: Approval of Conference Room Request %s CR-2026-0142' % DASH,
             intro='A conference room request has been submitted and is awaiting your approval.',
             outro='Kindly review the request using the link below. This request will be escalated to the next level '
                   'if no action is taken within 48 hours.',
             button='Review Request')),
    'rejected': ('REQUEST_REJECTED', 'Rahul Sharma', 'x', 'Reason: The room is reserved for a scheduled management review.', [
        ('Reference', 'CR-2026-0142'), ('Date and time', '20 August 2026, 10:00 %s 15:00 (5 hours)' % DASH)],
        dict(subject='Update on Your Conference Room Request %s CR-2026-0142' % DASH,
             intro='We regret to inform you that your request for Conference Room A on 20 August 2026 could not be approved.',
             outro='The following alternatives are available for the same time: Conference Room B and Conference Room C. '
                   'We apologise for the inconvenience.',
             button='Book an Alternative')),
    'gate_pass': ('DEVICE_FORM', 'Rahul Sharma', 'x', '', [
        ('Reference', 'LGP-0231'), ('Form', 'Laptop Gate Pass %s SSC Employees' % DASH),
        ('Device', 'Dell Latitude 5440, Serial No. 7XK29Q3'), ('Valid from %s to' % DASH, '5 November 2026 %s 5 February 2027' % DASH),
        ('Decided by', 'Mr. Sharma, Department Head')],
        dict(subject='Laptop Gate Pass %s SSC Employees Issued %s Reference LGP-0231' % (DASH, DASH),
             intro='Your Laptop Gate Pass %s SSC Employees has been approved by Mr. Sharma (Department Head).' % DASH,
             outro='Please carry a printed copy or show the digital pass at the gate. The device must be returned on or '
                   'before the expiry date.',
             button='View Form')),
}

FRAME = """<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>%(subject)s</title>
<style>
  body { margin:0; background:#E9EBEE; font-family:'Segoe UI',Arial,sans-serif; color:#242424; }
  .bar { background:#0F6CBD; color:#fff; padding:10px 18px; font-size:14px; font-weight:600; }
  .pane { max-width:900px; margin:18px auto; background:#fff; border:1px solid #D1D1D1; }
  .head { padding:18px 22px 12px; border-bottom:1px solid #E1E1E1; }
  .subject { font-size:20px; font-weight:600; margin:0 0 12px; }
  .row { display:flex; gap:12px; align-items:center; font-size:13px; }
  .avatar { width:40px; height:40px; border-radius:50%%; background:#0B2545; color:#fff; display:flex; align-items:center;
            justify-content:center; font-weight:600; flex:none; }
  .meta small { color:#616161; display:block; }
  iframe { width:100%%; height:%(height)spx; border:0; display:block; }
</style></head><body>
<div class="bar">Outlook preview (what the recipient sees; not sent)</div>
<div class="pane">
  <div class="head">
    <h1 class="subject">%(subject)s</h1>
    <div class="row"><div class="avatar">SA</div>
      <div class="meta"><strong>%(sender)s</strong> &lt;%(from)s&gt;<small>To: %(to)s</small></div></div>
  </div>
  <iframe srcdoc="%(body)s" title="Mail body"></iframe>
</div></body></html>"""


def build(key, height=860):
    event, name, title, message, rows, extra = SAMPLES[key]
    subject, _text, body = mailer.compose(event, name, title, message, rows, **extra)
    logo = mailer.logo_bytes()
    if logo:   # in a real mail the logo is an attached picture (cid:); a web page needs it inline
        body = body.replace('cid:' + mailer.LOGO_CID, 'data:image/png;base64,' + base64.b64encode(logo).decode())
    return FRAME % {'subject': html.escape(subject), 'sender': html.escape(mailer.SENDER_NAME),
                    'from': html.escape(mailer.email_service.DEFAULT_SMTP_FROM), 'to': html.escape(name),
                    'body': html.escape(body, quote=True), 'height': height}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--png', action='store_true', help='also save a picture of each sample')
    args = parser.parse_args()
    out = os.path.join(ROOT, 'samples', 'mail')
    os.makedirs(out, exist_ok=True)
    paths = []
    for key in SAMPLES:
        path = os.path.join(out, key + '.html')
        with open(path, 'w', encoding='utf-8') as handle:
            handle.write(build(key))
        paths.append(path)
        print('wrote', path)
    if args.png:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            browser = p.chromium.launch(channel='msedge')
            page = browser.new_page(viewport={'width': 960, 'height': 1000})
            for path in paths:
                page.goto('file:///' + path.replace('\\', '/'))
                page.wait_for_timeout(400)
                page.screenshot(path=path[:-5] + '.png', full_page=True)
                print('wrote', path[:-5] + '.png')
            browser.close()


if __name__ == '__main__':
    main()
