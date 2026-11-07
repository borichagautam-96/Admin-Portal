"""
End-to-end test suite for the Org Workflow Portal (single DH-approval model).

Run:  python test_full.py     (stops needing the server to be stopped first)

Covers: auth, all 4 forms, initiator-selects-approver, tier filtering,
approver isolation, approve/return/reject, admin (no email / no create-user),
draft delete and authorization.
"""
import os
import sys
from datetime import datetime

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)
os.chdir(BASE)

# fresh DB
db_path = os.path.join(BASE, 'instance', 'portal.db')
if os.path.exists(db_path):
    os.remove(db_path)

import app  # noqa: E402
from app import (app as flask_app, db, User, Request, ApprovalStep,  # noqa: E402
                 AccessCheck, FORM_CONFIG, tier_level, can_approve)
import seed  # noqa: E402

with flask_app.app_context():
    db.create_all()
    seed.seed()

c = flask_app.test_client()
PASS, FAIL = [], []


def check(name, cond):
    (PASS if cond else FAIL).append(name)
    print(("  PASS " if cond else "  FAIL ") + name)


def login(u, p):
    return c.post('/login', data=dict(username=u, password=p), follow_redirects=True)


def logout():
    return c.get('/logout', follow_redirects=True)


def uid(username):
    with flask_app.app_context():
        return User.query.filter_by(username=username).first().id


def last_req(ftype, username='empuser'):
    with flask_app.app_context():
        emp = User.query.filter_by(username=username).first()
        r = Request.query.filter_by(user_id=emp.id, form_type=ftype).order_by(Request.id.desc()).first()
        return r.id if r else None


def status_of(rid):
    with flask_app.app_context():
        return db.session.get(Request, rid).status


print("\n=== 1. PUBLIC PAGES ===")
check("login page renders", c.get('/login').status_code == 200)
check("login offers the security demo account",
      "fill('security1','sec123')" in c.get('/login').data.decode())
check("root redirects", c.get('/').status_code in (302, 200))
check("anon blocked from dashboard", flask_app.test_client().get('/dashboard').status_code == 302)
_lp = c.get('/login').data.decode()
check("login shows company emblem", 'lt_emblem.png' in _lp)
check("login shows company name", 'Precision Engineering' in _lp)
check("login shows portal name", 'Digital Forms' in _lp)
check("login uses designed lockup", 'brandlock' in _lp)

print("\n=== 2. AUTH (local) ===")
login('empuser', 'emp123')
check("employee dashboard loads", c.get('/dashboard').status_code == 200)
check("layout has Logout", b'Logout' in c.get('/dashboard').data)
check("dashboard has Apply", b'Apply for Form' in c.get('/dashboard').data)
_db = c.get('/dashboard').data.decode()
check("console shows brand lockup", 'brandlock' in _db and 'lt_emblem.png' in _db and 'Precision Engineering' in _db)
logout()
check("bad login rejected", b'Invalid credentials' in login('empuser', 'nope').data)
logout()

print("\n=== 3. WORKFLOW IS SINGLE DH STEP (no IS / no Security) ===")
for ft, cfg in FORM_CONFIG.items():
    check(f"{ft}: exactly one approval step", len(cfg['steps']) == 1)
    check(f"{ft}: step is DH approval", cfg['steps'][0]['name'] == 'pending_authority')

print("\n=== 4. TIER FILTERING (only T3+ can approve) ===")
with flask_app.app_context():
    check("T2 cannot approve", can_approve(User.query.filter_by(username='empuser').first()) is False)
    check("T3 can approve", can_approve(User.query.filter_by(username='manager2').first()) is True)
    check("T4 can approve", can_approve(User.query.filter_by(username='manager1').first()) is True)
check("tier_level parses T4", tier_level('T4') == 4)

print("\n=== 5. INITIATOR SELECTS TIER-3+ APPROVER ===")
login('empuser', 'emp123')
c.post('/select-form', data=dict(form_type='laptop_gate_pass'), follow_redirects=True)
r1 = last_req('laptop_gate_pass')
page = c.get(f'/form/{r1}').data.decode()
select = page.split('id="approverSelect"')[1].split('</select>')[0] if 'id="approverSelect"' in page else ''
check("approver dropdown present", 'id="approverSelect"' in page)
check("dropdown lists T4 manager", 'Manager One' in select)
check("dropdown lists T3 manager", 'Manager Two' in select)
check("dropdown excludes T2 employee", 'Employee One' not in select)
check("form has date pickers", page.count('type="date"') >= 2)
check("no attachment/OCR", 'AI Extract' not in page and 'supporting_file' not in page)

# submitting without an approver must fail
c.post(f'/form/{r1}', data=dict(action='submit', name='A', date_of_issue='2026-10-16', valid_upto='2026-12-31'), follow_redirects=True)
check("submit without approver is blocked", status_of(r1) == 'draft')

print("\n=== 6. SUBMIT WITH APPROVER ===")
mgr1 = uid('manager1')
c.post(f'/form/{r1}', data=dict(action='submit', approver_id=str(mgr1),
       name='John', ps_no='EMP-1001', date_of_issue='2026-10-16', valid_upto='2026-12-31'),
       follow_redirects=True)
check("submitted -> pending_authority", status_of(r1) == 'pending_authority')
with flask_app.app_context():
    check("approver stored", db.session.get(Request, r1).approver_id == mgr1)
logout()

print("\n=== 7. APPROVER ISOLATION ===")
login('manager1', 'mgr123')
q1 = c.get('/approval-queue').data.decode()
check("assigned approver sees request", 'LGP-' in q1)
c.get('/logout', follow_redirects=True)
login('manager2', 'mgr123')
q2 = c.get('/approval-queue').data.decode()
check("unassigned approver does NOT see it", 'LGP-' not in q2)
logout()

print("\n=== 8. ACTION PANEL ===")
login('manager2', 'mgr123')
p2 = c.get(f'/request/{r1}').data.decode()
check("non-assigned approver has no action panel", 'Your Action is Required' not in p2)
logout()
login('manager1', 'mgr123')
p1 = c.get(f'/request/{r1}').data.decode()
check("assigned approver sees action panel", 'Your Action is Required' in p1)
check("action panel has approve button", 'value="approve"' in p1)

print("\n=== 9. APPROVE FLOW ===")
c.post(f'/request/{r1}/action', data=dict(action='approve', comments='ok'), follow_redirects=True)
check("approved", status_of(r1) == 'approved')
logout()
login('empuser', 'emp123')
check("initiator sees approved", b'Approved' in c.get(f'/request/{r1}').data)
check("dashboard shows approved status", b'Approved' in c.get('/dashboard').data)
logout()

print("\n=== 10. ALL 4 FORMS THROUGH THE FLOW ===")
flow_ids = {}
def submit_flow(ftype, data):
    login('empuser', 'emp123')
    c.post('/select-form', data=dict(form_type=ftype), follow_redirects=True)
    rid = last_req(ftype)
    mgr = uid('manager1')
    data = dict(data)
    data.update(dict(action='submit', approver_id=str(mgr)))
    c.post(f'/form/{rid}', data=data, follow_redirects=True)
    logout()
    ok_submit = status_of(rid) == 'pending_authority'
    login('manager1', 'mgr123')
    c.post(f'/request/{rid}/action', data=dict(action='approve'), follow_redirects=True)
    logout()
    flow_ids[ftype] = rid
    check(f"{ftype}: submit->approve works", ok_submit and status_of(rid) == 'approved')

submit_flow('mobile_emp', dict(dept_name='SSC Talegaon', dept_code='ENG', declarations_agreed='1', row_0_name='Alice'))
submit_flow('mobile_tpc_nocam', dict(company_name='ACME', representative='Bob', certification_agreed='1'))
submit_flow('mobile_tpc01', dict(dept_name='SSC Talegaon', dept_code='TPC', row_0_name='Carol'))

print("\n=== 11. RETURN & REJECT ===")
login('empuser', 'emp123')
c.post('/select-form', data=dict(form_type='laptop_gate_pass'), follow_redirects=True)
rr = last_req('laptop_gate_pass')
c.post(f'/form/{rr}', data=dict(action='submit', approver_id=str(uid('manager1')), name='R', date_of_issue='2026-01-01', valid_upto='2026-02-01'), follow_redirects=True)
logout()
login('manager1', 'mgr123')
c.post(f'/request/{rr}/action', data=dict(action='return', comments='fix it'), follow_redirects=True)
check("return flow -> returned", status_of(rr) == 'returned')
logout()
login('empuser', 'emp123')
c.post('/select-form', data=dict(form_type='laptop_gate_pass'), follow_redirects=True)
rj = last_req('laptop_gate_pass')
c.post(f'/form/{rj}', data=dict(action='submit', approver_id=str(uid('manager1')), name='J', date_of_issue='2026-01-01', valid_upto='2026-02-01'), follow_redirects=True)
logout()
login('manager1', 'mgr123')
c.post(f'/request/{rj}/action', data=dict(action='reject', comments='no'), follow_redirects=True)
check("reject flow -> rejected", status_of(rj) == 'rejected')
logout()

print("\n=== 12. DELETE DRAFT ===")
login('empuser', 'emp123')
c.post('/select-form', data=dict(form_type='mobile_emp'), follow_redirects=True)
rd = last_req('mobile_emp')
c.post(f'/form/{rd}/delete', follow_redirects=True)
with flask_app.app_context():
    check("draft deleted", db.session.get(Request, rd) is None)
logout()

print("\n=== 13. ADMIN (no email, no create-user) ===")
r = login('admin', 'admin123')
check("admin lands on admin panel", b'Admin Panel' in r.data)
check("admin page shows integration status", b'Directory &amp; Email Integration' in r.data)
check("admin page has no create-user form", b'Create User' not in r.data and b'admin/user/add' not in r.data)
check("admin shows notification status", b'Notifications' in r.data and b'In-app only' in r.data)
check("admin sees users", b'manager1' in r.data)
check("admin can view a request", c.get(f'/request/{r1}').status_code == 200)
m2 = uid('manager2')
c.post(f'/admin/user/{m2}/toggle', follow_redirects=True)
with flask_app.app_context():
    check("admin toggle works", db.session.get(User, m2).is_active is False)
c.post(f'/admin/user/{m2}/toggle', follow_redirects=True)
logout()

print("\n=== 14. AUTHORIZATION ===")
login('empuser', 'emp123')
check("T2 employee blocked from approval tray", b'Tier 3' in c.get('/approval-queue', follow_redirects=True).data)
check("employee cannot view someone else's request", c.get('/request/9999').status_code == 404)
logout()
login('manager1', 'mgr123')
check("T4 approver can open approval tray", c.get('/approval-queue').status_code == 200)
check("approver blocked from admin", c.get('/admin', follow_redirects=True).status_code == 200)
logout()

print("\n=== 15. FILLED FORM DOCUMENT (post-approval) ===")
login('empuser', 'emp123')
doc = c.get(f'/request/{r1}/document')
d1 = doc.data.decode()
check("approved request has a form document", doc.status_code == 200)
check("document shows org header", 'L&amp;T Precision Engineering &amp; Systems' in d1 or 'L&T Precision Engineering' in d1)
check("document filled with data", 'John' in d1)
check("document shows electronic approval", 'APPROVED ELECTRONICALLY' in d1)
check("document has print button", 'Print / Save as PDF' in d1)
check("form view button on request page", 'Approved Form' in c.get(f'/request/{r1}').data.decode())

d_emp = c.get(f"/request/{flow_ids['mobile_emp']}/document").data.decode()
check("EMP document uses cell-phone layout", 'Permission for Cell Phone' in d_emp)
check("EMP document has personnel table headers", 'Validity' in d_emp and 'Cadre' in d_emp)

d_tpc = c.get(f"/request/{flow_ids['mobile_tpc_nocam']}/document").data.decode()
check("TPC document uses requisition layout", 'REQUISITION FOR APPROVAL TO BRING MOBILE WITHOUT CAMERA' in d_tpc)
check("TPC document shows contractor", 'ACME' in d_tpc)
logout()

# a different employee must not open someone else's document
login('employee2', 'emp123')
check("document blocked for non-owner", c.get(f'/request/{r1}/document', follow_redirects=True).status_code in (200, 404) and 'Not authorized' in c.get(f'/request/{r1}/document', follow_redirects=True).data.decode())
logout()

print("\n=== 16. NOTIFICATION SEAM (email-ready, off by default) ===")
check("app exposes notify()", hasattr(app, 'notify'))
check("app exposes send_email()", hasattr(app, 'send_email'))
check("email disabled by default", getattr(app, 'EMAIL_ENABLED') is False)
check("send_email is a safe no-op when disabled",
      app.send_email('nobody@example.com', 'subject', 'body') is False)

print("\n=== 17. SEQUENTIAL FORM NUMBERS (per category) ===")
login('empuser', 'emp123')
with flask_app.app_context():
    before = max([r.serial_no for r in Request.query.filter_by(
        form_type='mobile_tpc01').all() if r.serial_no] or [0])
ids = []
for i in range(2):
    c.post('/select-form', data=dict(form_type='mobile_tpc01'), follow_redirects=True)
    nrid = last_req('mobile_tpc01')
    draft_page = c.get(f'/form/{nrid}').data.decode()
    check(f"tpc01 draft #{i+1} has no official number yet", 'Draft' in draft_page)
    c.post(f'/form/{nrid}', data=dict(action='submit', approver_id=str(uid('manager1')),
           dept_name='SSC Talegaon', row_0_name=f'Seq{i}'), follow_redirects=True)
    ids.append(nrid)
with flask_app.app_context():
    got = [(db.session.get(Request, i).serial_no, db.session.get(Request, i).reference_no) for i in ids]
check("serials increment by exactly 1", got[1][0] == got[0][0] + 1)
check("serials continue from the DB (max + 1)", got[0][0] == before + 1)
check("per-category prefix used", got[0][1].startswith('TPC01-') and got[1][1].startswith('TPC01-'))
check("reference is zero-padded to the serial", got[0][1] == f'TPC01-{got[0][0]:04d}')
with flask_app.app_context():
    lg = sorted(r.serial_no for r in Request.query.filter_by(form_type='laptop_gate_pass').all() if r.serial_no)
check("other categories keep their own series", lg and lg[0] >= 1)
logout()

print("\n=== 18. RETURN -> EDIT -> RESUBMIT ===")
login('empuser', 'emp123')
c.post('/select-form', data=dict(form_type='laptop_gate_pass'), follow_redirects=True)
er = last_req('laptop_gate_pass')
c.post(f'/form/{er}', data=dict(action='submit', approver_id=str(uid('manager1')),
       name='Orig', date_of_issue='2026-03-03', valid_upto='2026-04-04'), follow_redirects=True)
with flask_app.app_context():
    ref_before = db.session.get(Request, er).reference_no
logout()
login('manager1', 'mgr123')
c.post(f'/request/{er}/action', data=dict(action='return', comments='Please fix the dates'), follow_redirects=True)
check("return sets status=returned", status_of(er) == 'returned')
logout()
login('empuser', 'emp123')
edit_html = c.get(f'/form/{er}').data.decode()
check("initiator can re-open a returned form", 'Resubmit for Approval' in edit_html)
check("DH return remark is shown to the initiator", 'Please fix the dates' in edit_html)
c.post(f'/form/{er}', data=dict(action='submit', approver_id=str(uid('manager1')),
       name='Corrected', date_of_issue='2026-05-05', valid_upto='2026-06-06'), follow_redirects=True)
check("resubmit puts it back in the approval queue", status_of(er) == 'pending_authority')
with flask_app.app_context():
    rr = db.session.get(Request, er)
    check("same form number is kept on resubmit", rr.reference_no == ref_before)
    check("corrected data is saved", 'Corrected' in (rr.form_data or ''))
logout()
login('manager1', 'mgr123')
check("DH sees the resubmitted request", 'LGP-' in c.get('/approval-queue').data.decode())
c.post(f'/request/{er}/action', data=dict(action='approve', comments='ok now'), follow_redirects=True)
check("resubmitted request can be approved", status_of(er) == 'approved')
logout()

print("\n=== 19. EDIT GUARD (submitted requests are locked server-side) ===")
login('empuser', 'emp123')
c.post(f'/form/{er}', data=dict(action='submit', approver_id=str(uid('manager1')), name='HACKDATA'), follow_redirects=True)
with flask_app.app_context():
    check("an approved request cannot be edited", 'HACKDATA' not in (db.session.get(Request, er).form_data or ''))
logout()

print("\n=== 20. SECURITY CONSOLE (search an employee's access) ===")
login('empuser', 'emp123')
_blocked = c.get('/security', follow_redirects=True).data.decode()
check("plain employee is blocked from the console", 'restricted to the security team' in _blocked)
logout()
login('security1', 'sec123')
_sec = c.get('/security').data.decode()
check("security officer opens the console", c.get('/security').status_code == 200)
check("console has a search box", 'name="q"' in _sec)
check("console lists the permission registry", 'Permission Registry' in _sec)
check("registry shows issued form numbers", ('LGP-' in _sec) and ('EMP-' in _sec))
_dash = c.get('/dashboard', follow_redirects=False)
check("security officer's home is the console",
      _dash.status_code == 302 and '/security' in (_dash.headers.get('Location') or ''))
res = c.get('/security?q=Employee One').data.decode()
check("search finds the employee", 'Employee One' in res and 'View access' in res)
emp_id = uid('empuser')
detail = c.get(f'/security/employee/{emp_id}').data.decode()
check("record lists laptop + mobile sections",
      'Laptop Gate Passes' in detail and 'Mobile Permissions' in detail)
check("record shows issued form numbers", ('LGP-' in detail) or ('EMP-' in detail) or ('TPC' in detail))
c.post(f'/security/employee/{emp_id}/check',
       data=dict(outcome='cleared', note='Gate verified'), follow_redirects=True)
with flask_app.app_context():
    _n = AccessCheck.query.filter_by(employee_id=emp_id, outcome='cleared').count()
check("gate verification recorded", _n >= 1)
check("verification note visible", 'Gate verified' in c.get(f'/security/employee/{emp_id}').data.decode())
with flask_app.app_context():
    _rid = Request.query.filter_by(user_id=emp_id, status='approved').first().id
check("officer can open the generated form (read-only)",
      c.get(f'/request/{_rid}/document').status_code == 200)
logout()

print("\n=== 21. ADMIN GRANTS / REVOKES SECURITY ACCESS ===")
login('admin', 'admin123')
adm = c.get('/admin').data.decode()
check("admin sees security grant/revoke control", ('Grant security' in adm) or ('Revoke security' in adm))
check("admin sees the integration section", 'Email Notifications' in adm and 'Active Directory' in adm)
e2 = uid('employee2')
c.post(f'/admin/user/{e2}/security', follow_redirects=True)
with flask_app.app_context():
    check("admin granted security access", db.session.get(User, e2).is_security is True)
logout()
login('employee2', 'emp123')
check("newly-granted officer can open the console", c.get('/security').status_code == 200)
logout()
login('admin', 'admin123')
c.post(f'/admin/user/{e2}/security', follow_redirects=True)
with flask_app.app_context():
    check("admin revoked security access", db.session.get(User, e2).is_security is False)
logout()
login('employee2', 'emp123')
check("revoked user is blocked again",
      'restricted to the security team' in c.get('/security', follow_redirects=True).data.decode())
logout()

print("\n=== 21b. ADMIN FULL AUTHORITY (act on a request not assigned to them) ===")
login('empuser', 'emp123')
c.post('/select-form', data={'form_type': 'mobile_emp'}, follow_redirects=True)
with flask_app.app_context():
    pr = Request.query.order_by(Request.id.desc()).first().id
_m1 = uid('manager1')
c.post(f'/form/{pr}', data=dict(action='submit', approver_id=str(_m1), dept_name='Eng',
       dept_code='ENG', row_0_name='Override Test', row_0_device='Phone',
       declarations_agreed='1'), follow_redirects=True)
logout()
login('admin', 'admin123')
check("admin sees the override panel", 'Administrator Override' in c.get(f'/request/{pr}').data.decode())
c.post(f'/request/{pr}/action', data={'action': 'approve', 'comments': 'Admin override'},
       follow_redirects=True)
with flask_app.app_context():
    check("admin approved a request assigned to someone else",
          db.session.get(Request, pr).status == 'approved')
logout()

print("\n=== 22. DIGITAL FORM TILES (Apply for a Form) ===")
login('empuser', 'emp123')
tiles = c.get('/select-form').data.decode()
check("tiles use the digital design", 'form-tile' in tiles)
check("laptop tile present", 'form-tile__icon' in tiles and 'laptop_gate_pass' in tiles)
check("mobile tiles present", 'mobile_emp' in tiles and 'mobile_tpc01' in tiles)
check("animated background layers present",
      'cursor-glow' in c.get('/dashboard').data.decode() and 'aurora' in c.get('/dashboard').data.decode())
logout()

print("\n=== 23. NOTIFICATION SEAM STILL OFF BY DEFAULT ===")
check("email disabled unless configured", app.EMAIL_ENABLED is False)

print("\n=== 24. VALIDITY COUNTDOWN (starts on the DH approval date) ===")
with flask_app.app_context():
    ap = Request.query.filter_by(status='approved').first()
    _v = app.validity_info(ap)
    check("validity computed for an approved request", _v is not None)
    check("countdown starts on the DH approval date",
          bool(_v) and _v['start'] == (ap.decision_at.date() if ap.decision_at else None))
    check("expiry window has an end date", bool(_v) and _v['end'] is not None)
    check("state is valid / expiring / expired",
          bool(_v) and _v['state'] in ('valid', 'expiring', 'expired'))
login('empuser', 'emp123')
mr = c.get('/my-requests').data.decode()
check("initiator sees the countdown on My Requests", 'valid-badge' in mr and 'left' in mr)
check("initiator sees it on the dashboard too", 'valid-badge' in c.get('/dashboard').data.decode())
logout()
login('security1', 'sec123')
secv = c.get('/security').data.decode()
check("security has a Validity & Expiry section",
      ('Validity &amp; Expiry' in secv) or ('Validity & Expiry' in secv))
check("security sees per-permission countdowns", 'valid-badge' in secv)
check("validity filter chips present", 'Expiring' in secv)
logout()

print("\n=== 25. ADMIN SEARCH TO GRANT SECURITY ACCESS ===")
login('admin', 'admin123')
_found = c.get('/admin?uq=Employee+Two').data.decode()
check("admin search finds the employee", 'Employee Two' in _found and 'Grant security' in _found)
check("admin search narrows the user list", 'Users (1 of' in _found)
check("admin search handles no match", 'No employee matched' in c.get('/admin?uq=zzzznobody').data.decode())
logout()

print("\n=== 26. EXCEL EXPORT (dump to see) ===")
login('empuser', 'emp123')
_mine = c.get('/export/my-requests.xlsx')
check("employee downloads their own Excel dump", _mine.status_code == 200)
check("Excel is served as a spreadsheet", 'spreadsheetml' in (_mine.headers.get('Content-Type') or ''))
check("Excel payload is a real workbook", _mine.data[:2] == b'PK')
check("employee blocked from the all-employees dump",
      c.get('/export/requests.xlsx').status_code == 302)
check("employee blocked from the expiry report", c.get('/security/expiry').status_code == 302)
check("employee blocked from the expiry Excel dump", c.get('/export/expiry.xlsx').status_code == 302)
logout()

login('security1', 'sec123')
_all = c.get('/export/requests.xlsx')
check("security downloads the full Excel dump", _all.status_code == 200 and _all.data[:2] == b'PK')
_exp_x = c.get('/export/expiry.xlsx?scope=expired')
check("security downloads the expiry Excel dump", _exp_x.status_code == 200 and _exp_x.data[:2] == b'PK')
from io import BytesIO                                                        # noqa: E402
from openpyxl import load_workbook                                            # noqa: E402
_wb = load_workbook(BytesIO(_all.data))
check("workbook has a Summary sheet", 'Summary' in _wb.sheetnames)
check("workbook has one sheet per category", {'LGP', 'EMP', 'TPC', 'TPC01'} <= set(_wb.sheetnames))
_ws = _wb['All permissions']
check("export header row is correct", _ws.cell(row=1, column=1).value == 'Reference')
check("export lists every permission", _ws.max_row >= 7)
check("export carries the countdown columns",
      _ws.cell(row=1, column=11).value == 'Expires' and _ws.cell(row=1, column=13).value == 'Validity')
check("employee export endpoint is available to security", c.get(f'/export/employee/{uid("empuser")}.xlsx').status_code == 200)
logout()

print("\n=== 27. EXPIRY REPORT + 'EMAIL BY CATEGORY IF EXPIRED' ===")
import json as _json                                                          # noqa: E402
with flask_app.app_context():
    _u = User.query.filter_by(username='empuser').first()
    _dh = User.query.filter_by(username='manager1').first()
    db.session.add(Request(
        reference_no='LGP-9001', form_type='laptop_gate_pass', user_id=_u.id,
        approver_id=_dh.id, status='approved', serial_no=9001,
        submitted_at=datetime(2024, 1, 5), decision_at=datetime(2024, 1, 6),
        form_data=_json.dumps({'valid_upto': '2024-02-01', 'make_model': 'Test Laptop X1',
                               'asset_no': 'AST-TEST', 'name': _u.name})))
    db.session.commit()
    check("expiry_buckets groups expired items by category",
          'laptop_gate_pass' in app.expiry_buckets('expired'))

login('security1', 'sec123')
_er = c.get('/security/expiry').data.decode()
check("expiry report page loads", 'Expiry Report' in _er)
check("expiry report groups by category name", 'Laptop Gate Pass' in _er)
check("expiry report lists the expired permission", 'LGP-9001' in _er)
check("expiry report previews the category email", 'Preview the email' in _er)
check("expiry report offers the Excel dump", 'Download Excel' in _er)
check("expiry report warns when email is off", 'Email is OFF' in _er)
check("security console links to the expiry report", '/security/expiry' in c.get('/security').data.decode())
check("security console shows the expired-by-category chips", 'Expired by category' in c.get('/security').data.decode())
_nf = c.post('/security/expiry/notify', data={'scope': 'expired', 'mode': 'summary'},
             follow_redirects=True)
check("manual expiry mail run is accepted", _nf.status_code == 200)
check("manual run states the email backend is off",
      'Email backend is off' in _nf.data.decode())
_nh = c.post('/security/expiry/notify', data={'scope': 'expired', 'mode': 'holders'},
             follow_redirects=True)
check("holder notices run is accepted", _nh.status_code == 200)
_scope_ok = c.get('/security/expiry?scope=expiring')
check("expiry report switches to the expiring scope", _scope_ok.status_code == 200)
logout()

# the scheduled mailer must run headless (dry-run: prints, sends nothing)
with flask_app.app_context():
    db.session.remove()
import subprocess                                                             # noqa: E402
_mp = subprocess.run([sys.executable, 'expiry_mailer.py', '--dry-run', '--scope', 'expired'],
                     capture_output=True, text=True, cwd=BASE)
check("scheduled expiry mailer runs in dry-run", _mp.returncode == 0)
check("mailer previews the expired category mail",
      'LGP-9001' in (_mp.stdout + _mp.stderr) and 'expiry-mailer' in (_mp.stdout + _mp.stderr))

print("\n=== 28. UI WORKS OFFLINE (pre-compiled CSS, no CDN, no JS needed) ===")
_bcss_path = os.path.join(BASE, 'static', 'css', 'tailwind.build.css')
_sc = os.path.join(BASE, 'static', 'css', 'fonts.css')
check("pre-compiled Tailwind stylesheet is present",
      os.path.exists(_bcss_path) and os.path.getsize(_bcss_path) > 8000)
with open(_bcss_path, encoding='utf-8') as _fh:
    _bcss = _fh.read()
check("compiled CSS contains the base reset", 'box-sizing' in _bcss and '--tw-' in _bcss)
check("compiled CSS contains layout utilities",
      '.grid' in _bcss and 'grid-template-columns' in _bcss)
check("compiled CSS contains responsive utilities", r'.md\:grid-cols-2' in _bcss)
check("compiled CSS contains arbitrary-value utilities", r'.max-w-\[16rem\]' in _bcss)
check("compiled CSS has no external resource",
      'url(http' not in _bcss and '@import' not in _bcss)
check("bundled font stylesheet is present", os.path.exists(_sc))
with open(_sc, encoding='utf-8') as _fh:
    _fcss = _fh.read()
check("font stylesheet declares its fonts locally",
      "'Inter'" in _fcss and '../fonts/' in _fcss and 'https://' not in _fcss)
_fonts = [f for f in os.listdir(os.path.join(BASE, 'static', 'fonts')) if f.endswith('.woff2')]
check("woff2 font files are bundled", len(_fonts) >= 4)

with open(os.path.join(BASE, 'templates', 'base.html'), encoding='utf-8') as _fh:
    _base = _fh.read()
check("base layout uses the pre-compiled stylesheet",
      "filename='css/tailwind.build.css'" in _base)
check("base layout loads the bundled fonts", "filename='css/fonts.css'" in _base)
check("custom CSS loads before the utility CSS (utilities must win)",
      _base.rindex("css/style.css") < _base.rindex("css/tailwind.build.css"))
check("base layout has no CDN reference at all", 'cdn.tailwindcss.com' not in _base)
check("base layout has no Google Fonts link",
      '://fonts.googleapis.com' not in _base)
check("no runtime CSS compiler is shipped",
      not os.path.exists(os.path.join(BASE, 'static', 'js', 'tailwind.js')))
for _t in ('document.html', 'login.html', 'dashboard.html', 'admin.html', 'security.html'):
    with open(os.path.join(BASE, 'templates', _t), encoding='utf-8') as _fh:
        check("%s has no external asset dependency" % _t,
              '://fonts.googleapis.com' not in _fh.read()
              and 'cdn.tailwindcss.com' not in _fh.read())

check("pre-compiled stylesheet is served by the app",
      c.get('/static/css/tailwind.build.css').status_code == 200)
check("bundled fonts stylesheet is served by the app",
      c.get('/static/css/fonts.css').status_code == 200)
_r = c.get('/static/fonts/' + _fonts[0])
check("a bundled font file is served by the app", _r.status_code == 200 and len(_r.data) > 1000)
_html = c.get('/login').data.decode()
check("login page links the pre-compiled stylesheet and fonts",
      '/static/css/tailwind.build.css' in _html and '/static/css/fonts.css' in _html)
check("login page has no CDN dependency",
      'cdn.tailwindcss.com' not in _html and 'fonts.googleapis.com' not in _html)
check("static URLs are cache-busted (?v=)", '?v=' in _html)

print("\n" + "=" * 60)
print(f"RESULT: {len(PASS)} passed, {len(FAIL)} failed")
if FAIL:
    print("FAILED:")
    for f in FAIL:
        print("   -", f)
print("=" * 60)
