"""
Seed demo users for LOCAL auth mode (AUTH_MODE=local).

In AD (ldap) / SSO mode users are created automatically on first sign-in,
so you normally do not need to run this at all.

Run:  python seed.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app import app, db, User  # noqa: E402

# username, password, role, employee_id, department, tier, display_name, is_security
USERS = [
    ('admin',    'admin123', 'admin',    'ADM-001', 'Administration',      'T5', 'Administrator', False),
    ('empuser',  'emp123',   'employee', 'EMP-1001', 'Engineering',         'T2', 'Employee One', False),
    ('manager1', 'mgr123',   'employee', 'MGR-3001', 'Operations',         'T4', 'Manager One (DH)', False),
    ('manager2', 'mgr123',   'employee', 'MGR-3002', 'Engineering',        'T3', 'Manager Two (DH)', False),
    ('manager3', 'mgr123',   'employee', 'MGR-3003', 'Maintenance',        'T4', 'Manager Three (DH)', False),
    ('employee2', 'emp123',  'employee', 'EMP-1002', 'Stores',             'T1', 'Employee Two', False),
    ('security1', 'sec123',  'employee', 'SEC-5001', 'Security',           'T2', 'Sunil Deshmukh', True),
]


def seed():
    for username, pwd, role, eid, dept, tier, name, is_sec in USERS:
        u = User.query.filter_by(username=username).first()
        if not u:
            u = User(username=username, email=f'{username}@org.local',
                     role=role, employee_id=eid, department=dept,
                     tier=tier, display_name=name, is_security=is_sec)
            u.set_password(pwd)
            db.session.add(u)
        elif is_sec and not u.is_security:
            u.is_security = True      # keep an existing user in sync with the seed
    db.session.commit()
    print('Seeded users:')
    for u in User.query.order_by(User.username).all():
        flag = '  [security]' if u.is_security else ''
        print(f'  {u.username:10s} / {u.role_label:16s} / {u.tier} / {u.department}{flag}')


if __name__ == '__main__':
    with app.app_context():
        db.create_all()
        seed()
