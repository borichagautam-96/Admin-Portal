"""
DEMO DATA (optional)
====================
Fills the portal with realistic sample requests so you can see the workflow,
the Security Console, the validity countdowns and the Expiry Report on a fresh
install.

    python seed_demo.py            # add the samples (skips if data exists)
    python seed_demo.py --force    # add them even if requests already exist

Run seed.py first (it creates the users). Nothing here is needed for real use —
delete the database (instance/portal.db) and run seed.py alone for a clean start.
"""
import argparse
import os
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)
os.chdir(BASE)

import app as appmod                                                        # noqa: E402
from app import app, db, User, Request                                      # noqa: E402

LAPTOP = {
    'date_of_issue': '2026-10-19', 'valid_upto': '2027-10-18',
    'pass_no': 'LGP-1042', 'name': 'Rajesh Kumar', 'ps_no': 'EMP-1001',
    'dept_code': 'ENG', 'asset_no': 'AST-5521', 'serial_no': 'SN-99887',
    'make_model': 'Dell Latitude 5430',
    'accessory_power': 'Yes', 'accessory_mouse': 'Yes', 'accessory_other': 'Carry Bag',
}
EMP = {
    'dept_name': 'SSC Talegaon', 'dept_code': 'ENG',
    'row_0_name': 'Rajesh Kumar', 'row_0_ps_no': 'EMP-1001', 'row_0_cadre': 'E2',
    'row_0_dh': 'Manager One (DH)', 'row_0_landline': '2201', 'row_0_device': 'Smartphone',
    'row_0_make': 'Samsung', 'row_0_model': 'Galaxy A54', 'row_0_validity': '6 months',
    'declarations_agreed': '1',
}
TPC_NOCAM = {
    'company_name': 'ACME Industrial Services', 'representative': 'Vikas Rao',
    'vendor_code': 'VND-4471', 'mobile_number': '9876543210',
    'make_model': 'Nokia 105 (no camera)', 'certification_agreed': '1',
    'row_0_validity': '3 months',
}
TPC01 = {
    'dept_name': 'SSC Talegaon', 'dept_code': 'TPC',
    'row_0_name': 'Vikas Rao', 'row_0_ps_no': 'TPC-2001', 'row_0_cadre': 'C1',
    'row_0_dh': 'Manager One (DH)', 'row_0_landline': '3310', 'row_0_device': 'Feature Phone',
    'row_0_make': 'Nokia', 'row_0_model': '105', 'row_0_validity': '3 months',
    'declarations_agreed': '1',
}
# already expired — nothing to count down
LAPTOP_EXPIRED = dict(LAPTOP, valid_upto='2025-06-30', pass_no='LGP-0998',
                      make_model='HP ProBook 450', asset_no='AST-4410', serial_no='SN-77120')
# expires in a couple of weeks — shows the "expiring soon" warning
EMP_EXPIRING = dict(EMP, row_0_make='Apple', row_0_model='iPhone 12',
                    valid_upto='2026-10-30')

client = app.test_client()


def login(username, password):
    client.get('/logout')
    client.post('/login', data={'username': username, 'password': password}, follow_redirects=True)


def submit(ftype, data, username='empuser', password='emp123', approver='manager1'):
    login(username, password)
    client.post('/select-form', data={'form_type': ftype}, follow_redirects=True)
    with app.app_context():
        rid = Request.query.order_by(Request.id.desc()).first().id
        aid = User.query.filter_by(username=approver).first().id
    payload = dict(data)
    payload.update(action='submit', approver_id=str(aid))
    client.post(f'/form/{rid}', data=payload, follow_redirects=True)
    return rid


def act(rid, username, password, action, comment):
    login(username, password)
    client.post(f'/request/{rid}/action', data={'action': action, 'comments': comment},
                follow_redirects=True)


def main():
    ap = argparse.ArgumentParser(description='Add sample requests to the portal.')
    ap.add_argument('--force', action='store_true',
                    help='add the samples even if requests already exist')
    args = ap.parse_args()

    with app.app_context():
        db.create_all()
        if not User.query.filter_by(username='empuser').first():
            print('No demo users found - run "python seed.py" first.')
            return 1
        existing = Request.query.count()
        if existing and not args.force:
            print(f'{existing} request(s) already exist - nothing added. '
                  'Use --force to add the samples anyway.')
            return 0

    for ftype, data in [('laptop_gate_pass', LAPTOP), ('mobile_emp', EMP),
                        ('mobile_tpc_nocam', TPC_NOCAM), ('mobile_tpc01', TPC01)]:
        act(submit(ftype, data), 'manager1', 'mgr123', 'approve', 'Approved')

    ret = submit('laptop_gate_pass', dict(LAPTOP, name='Sample Returned', pass_no='LGP-1043'))
    act(ret, 'manager1', 'mgr123', 'return',
        'Please attach the correct asset number and resubmit.')

    act(submit('laptop_gate_pass', LAPTOP_EXPIRED), 'manager1', 'mgr123', 'approve', 'Approved')
    act(submit('mobile_emp', EMP_EXPIRING), 'manager1', 'mgr123', 'approve', 'Approved')

    # employee2 submits to a different DH (manager2)
    login('employee2', 'emp123')
    client.post('/select-form', data={'form_type': 'mobile_emp'}, follow_redirects=True)
    with app.app_context():
        rid = Request.query.order_by(Request.id.desc()).first().id
        aid = User.query.filter_by(username='manager2').first().id
    client.post(f'/form/{rid}', data=dict(
        action='submit', approver_id=str(aid), dept_name='Stores', dept_code='STR',
        row_0_name='Employee Two', row_0_ps_no='EMP-1002', row_0_device='Smartphone',
        row_0_make='Redmi', row_0_model='Note 13', row_0_validity='6 months',
        declarations_agreed='1'), follow_redirects=True)
    act(rid, 'manager2', 'mgr123', 'approve', 'OK')

    client.get('/logout')

    with app.app_context():
        print('%-4s %-11s %-18s %-16s %s' % ('ID', 'REF', 'FORM', 'STATUS', 'VALIDITY'))
        for r in Request.query.order_by(Request.id).all():
            v = appmod.validity_info(r)
            extra = ('%s .. %s  %s' % (v['start'], v['end'], v['label'])) if v else 'no term'
            print('%-4s %-11s %-18s %-16s %s'
                  % (r.id, r.reference_no, r.form_type, r.status, extra))
        print()
        for scope in ('expired', 'expiring'):
            buckets = appmod.expiry_buckets(scope)
            total = sum(b['count'] for b in buckets.values())
            print('%-9s %d item(s): %s' % (
                scope, total,
                ', '.join('%s=%d' % (b['prefix'], b['count']) for b in buckets.values()) or 'none'))
    print('\nDemo data ready. Sign in as empuser / emp123, or security1 / sec123.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
