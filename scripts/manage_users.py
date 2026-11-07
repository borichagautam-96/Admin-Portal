"""
Create or promote a portal user from the command line.

Login uses the PS number and domain password, and only users that already have
an account can log in. Admins create accounts in the portal (User Management),
but the very first admin has to be created here.

Examples
--------
  python scripts/manage_users.py add 12345 --role SUPER_ADMIN
  python scripts/manage_users.py add 12345 --role SUPER_ADMIN --name "Asha Rao" --email asha.rao@ltdic.com
  python scripts/manage_users.py set-password 12345            (asks for the password)
  python scripts/manage_users.py list

Roles: EMPLOYEE, ADMIN_EXECUTIVE, ADMIN_MANAGER, SUPER_ADMIN

The name and email are replaced with the values from the domain directory the
first time the user logs in, so they can be left out.
"""

import argparse
import getpass
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from portal import env_loader  # noqa: F401,E402
from portal import db  # noqa: E402
from portal import passwords  # noqa: E402


def _role_id(conn, name):
    row = conn.execute("SELECT id FROM roles WHERE name = ?", (name.upper(),)).fetchone()
    return row['id'] if row else None


def cmd_add(args):
    conn = db.get_db()
    db.init_db()
    ps = args.ps_number.strip().upper()
    role_id = _role_id(conn, args.role)
    if role_id is None:
        names = [r['name'] for r in conn.execute("SELECT name FROM roles ORDER BY id")]
        print(f"Unknown role '{args.role}'. Choose one of: {', '.join(names)}")
        return 1

    existing = conn.execute("SELECT id FROM users WHERE UPPER(employee_id) = ?", (ps,)).fetchone()
    if existing:
        conn.execute("UPDATE users SET role_id = ?, is_active = 1 WHERE id = ?", (role_id, existing['id']))
        conn.commit()
        print(f"{ps} already existed: role set to {args.role.upper()} and account activated.")
        return 0

    name = args.name or f"Employee {ps}"
    email = args.email or f"{ps.lower()}@pending.local"
    db.create_user_with_role(conn, ps, name, email, 1, "Staff", role_id)
    print(f"Created {ps} as {args.role.upper()}. They can now log in with their PS number and domain password.")
    return 0


def cmd_set_password(args):
    """Set the local (fallback) password used when the domain server is unreachable."""
    conn = db.get_db()
    db.init_db()
    ps = args.ps_number.strip().upper()
    row = conn.execute("SELECT id FROM users WHERE UPPER(employee_id) = ? AND is_deleted = 0", (ps,)).fetchone()
    if not row:
        print(f"No user with PS number {ps}.")
        return 1
    password = args.password
    if password is None:
        password = getpass.getpass("New local password: ")
        if getpass.getpass("Repeat it: ") != password:
            print("The two entries do not match.")
            return 1
    error = passwords.validate(password)
    if error:
        print(error)
        return 1
    db.set_user_password(conn, row['id'], password)
    print(f"Local password set for {ps}.")
    return 0


def cmd_list(_args):
    conn = db.get_db()
    rows = conn.execute("""
        SELECT u.employee_id, u.name, r.name AS role, u.is_active, u.profile_completed,
               (u.password_hash IS NOT NULL AND u.password_hash != '') AS local_pw
        FROM users u JOIN roles r ON u.role_id = r.id WHERE u.is_deleted = 0 ORDER BY u.id
    """).fetchall()
    print(f"{'PS number':<14}{'Name':<28}{'Role':<18}{'Active':<8}{'Profile':<9}Local pw")
    for r in rows:
        print(f"{r['employee_id']:<14}{(r['name'] or '')[:26]:<28}{r['role']:<18}{'yes' if r['is_active'] else 'no':<8}{'yes' if r['profile_completed'] else 'no':<9}{'yes' if r['local_pw'] else 'no'}")
    return 0


def main():
    parser = argparse.ArgumentParser(description="Manage portal users.")
    sub = parser.add_subparsers(dest='command', required=True)

    add = sub.add_parser('add', help="Create a user, or change the role of an existing one")
    add.add_argument('ps_number')
    add.add_argument('--role', default='SUPER_ADMIN')
    add.add_argument('--name')
    add.add_argument('--email')
    add.set_defaults(func=cmd_add)

    sp = sub.add_parser('set-password', help="Set the local fallback password for a user")
    sp.add_argument('ps_number')
    sp.add_argument('--password', help="Omit to be asked (safer: not kept in shell history)")
    sp.set_defaults(func=cmd_set_password)

    lst = sub.add_parser('list', help="List all users")
    lst.set_defaults(func=cmd_list)

    args = parser.parse_args()
    sys.exit(args.func(args))


if __name__ == '__main__':
    main()
