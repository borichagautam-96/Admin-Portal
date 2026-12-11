"""
Prepare the database that ships inside the deployment bundle: a CLEAN COPY of a working database.

    python scripts/prepare_release_db.py --source admin_portal.db --out dist/seed/admin_portal.db

The source database is only read. In the copy:

  KEPT   people (users), roles, departments, conference rooms, locations, master data (pantry items, services, cuisines,
         notification settings ...), approval rules, ODC packages, and the whole Stationery Requirement area (item master,
         requirements, their items and history).
  EMPTIED every request and everything that hangs off one (conference / pantry / flag-off / FAT / industrial-visit details),
         comments, attachments, notifications, tasks, audit log, e-mail logs and queue, device forms, feedback.
  TIDIED  people who were already deleted in the app (shown as "ID~deleted~N") are removed, unless data that is kept (a
         stationery requirement) still points at them.

Every table must be listed below as KEEP or EMPTY. A table nobody has decided about stops the script, so a new table can
never be shipped full of old data (or emptied by accident) without someone choosing.

The sign-in user for the first login can be checked / created with --ps and --password (a local, hashed password used when the
domain server does not accept the login). An existing user's password is never overwritten.
"""
import argparse
import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from portal import passwords  # noqa: E402

KEEP = {
    'users', 'roles', 'departments', 'conference_rooms', 'locations', 'master_data', 'approval_rules', 'odc_packages',
    'stationery_item_master', 'stationery_requirements', 'stationery_requirement_items', 'stationery_requirement_history',
}
EMPTY = {
    'requests', 'request_revisions', 'comments', 'attachments', 'notifications', 'tasks', 'audit_logs',
    'conference_bookings', 'conference_services', 'conference_additional_requirements', 'food_arrangements',
    'pantry_requests', 'pantry_services',
    'flag_off_requests', 'flag_off_services', 'flag_off_additional', 'flag_off_it_support',
    'fat_requests', 'industrial_visit_requests',
    'email_logs', 'mail_outbox', 'mail_marks',
    'device_forms', 'device_access', 'device_form_audit', 'device_security_checks',
    'feedback', 'service_ratings',
}


def tables(conn):
    return [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]


def counts(conn):
    return {t: conn.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0] for t in tables(conn)}


def copy_database(source, out):
    if os.path.abspath(source) == os.path.abspath(out):
        raise SystemExit('The output must be a different file: the source database is never modified.')
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    if os.path.exists(out):
        os.remove(out)
    src = sqlite3.connect(f'file:{os.path.abspath(source)}?mode=ro', uri=True)       # read-only: cannot change the original
    dst = sqlite3.connect(out)
    with dst:
        src.backup(dst)                                                                # a consistent copy, even if the app is running
    src.close()
    return dst


def removed_user_shells(conn):
    """Users already deleted in the app ("ID~deleted~N") that nothing we keep refers to."""
    shells = [r[0] for r in conn.execute("SELECT id FROM users WHERE employee_id LIKE '%~deleted~%'")]
    referenced = set()
    for t in KEEP - {'users'}:
        for fk in conn.execute(f'PRAGMA foreign_key_list("{t}")'):
            if fk[2] == 'users':
                referenced |= {r[0] for r in conn.execute(f'SELECT DISTINCT "{fk[3]}" FROM "{t}" WHERE "{fk[3]}" IS NOT NULL')}
    return [i for i in shells if i not in referenced], [i for i in shells if i in referenced]


def ensure_sign_in_user(conn, ps, password):
    """Make sure PS `ps` can sign in with a local password. Never replaces a password that already exists."""
    problem = passwords.validate(password)
    if problem:
        raise SystemExit(f'--password is not acceptable: {problem}')
    row = conn.execute("SELECT id, name, is_active, password_hash, (SELECT name FROM roles WHERE id = role_id) AS role FROM users WHERE UPPER(employee_id) = ?", (ps.upper(),)).fetchone()
    if row is None:
        role = conn.execute("SELECT id FROM roles WHERE name = 'SUPER_ADMIN'").fetchone()[0]
        cur = conn.execute("INSERT INTO users (employee_id, name, email, department_id, designation, role_id, is_active, profile_completed) VALUES (?, 'Super Administrator', ?, 1, 'Super Administrator', ?, 1, 0)",
                           (ps.upper(), f'{ps.lower()}@pending.local', role))
        conn.execute('UPDATE users SET password_hash = ? WHERE id = ?', (passwords.hash_password(password), cur.lastrowid))
        return f'created {ps} as SUPER_ADMIN with the given local password'
    if not row[3]:
        conn.execute('UPDATE users SET password_hash = ?, is_active = 1 WHERE id = ?', (passwords.hash_password(password), row[0]))
        return f'{ps} ({row[1]}, {row[4]}) had no local password: set it'
    if not row[2]:
        return f'WARNING: {ps} exists but is INACTIVE; activate it in User Management'
    if passwords.verify_password(password, row[3]):
        return f'{ps} ({row[1]}, {row[4]}) already signs in with the given password'
    return f'NOTE: {ps} ({row[1]}, {row[4]}) already has a DIFFERENT local password; left unchanged'


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--source', required=True, help='the working database (only read)')
    ap.add_argument('--out', required=True, help='where to write the clean copy')
    ap.add_argument('--ps', help='PS number that must be able to sign in with a local password')
    ap.add_argument('--password', help='its local password')
    args = ap.parse_args()

    conn = copy_database(args.source, args.out)
    all_tables = tables(conn)
    undecided = [t for t in all_tables if t not in KEEP and t not in EMPTY]
    if undecided:
        conn.close()
        os.remove(args.out)
        raise SystemExit('These tables are not classified in prepare_release_db.py (add each to KEEP or EMPTY): ' + ', '.join(undecided))

    before = counts(conn)
    conn.execute('PRAGMA foreign_keys = OFF')
    with conn:
        for t in sorted(EMPTY & set(all_tables)):
            conn.execute(f'DELETE FROM "{t}"')
            conn.execute('DELETE FROM sqlite_sequence WHERE name = ?', (t,)) if 'sqlite_sequence' in [r[0] for r in conn.execute("SELECT name FROM sqlite_master")] else None
        shells, kept_shells = removed_user_shells(conn)
        conn.executemany('DELETE FROM users WHERE id = ?', [(i,) for i in shells])
        note = ensure_sign_in_user(conn, args.ps, args.password) if args.ps and args.password else None
    conn.execute('PRAGMA foreign_keys = ON')

    problems = conn.execute('PRAGMA foreign_key_check').fetchall()
    integrity = conn.execute('PRAGMA integrity_check').fetchone()[0]
    conn.execute('VACUUM')
    after = counts(conn)
    conn.close()

    width = max(len(t) for t in all_tables)
    print(f'{"table":<{width}}  {"before":>7}  {"after":>6}   action')
    for t in all_tables:
        print(f'{t:<{width}}  {before[t]:>7}  {after[t]:>6}   {"kept" if t in KEEP else "emptied"}')
    print(f'\nremoved-user shells deleted: {len(shells)}   kept because kept data points at them: {len(kept_shells)}')
    if note:
        print('sign-in user:', note)
    print(f'integrity_check: {integrity}   foreign_key_check problems: {len(problems)}')
    print(f'written: {args.out}  ({os.path.getsize(args.out) // 1024} KB)')
    return 0 if integrity == 'ok' and not problems else 1


if __name__ == '__main__':
    sys.exit(main())
