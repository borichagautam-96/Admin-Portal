"""
Try a sign-in exactly as the portal would, and say which source accepted it.

    ./deploy.sh test-login 123456            (or: docker compose exec -it admin-portal python scripts/test_login.py 123456)

The password is asked for here (not on the command line, so it stays out of the shell history) and is never printed or stored.
The portal asks the domain (LDAP) first, then the password stored in the database; the result shows which one answered.
"""
import getpass
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from portal import ad_auth  # noqa: E402
from portal import db       # noqa: E402


def main():
    ps = (sys.argv[1] if len(sys.argv) > 1 else input("PS number: ")).strip()
    password = getpass.getpass(f"Password for {ps} (not shown): ")
    conn = db.get_db()
    try:
        ok, result, source = ad_auth.authenticate_user(ps, password, conn=conn)
    finally:
        conn.close()
    if ok:
        print(f"\nSIGN-IN OK   {result['employee_id']}  {result['name']}  ({result.get('role_name')})")
        print(f"Accepted by: {source}")
        return 0
    print(f"\nSIGN-IN REFUSED   {result}")
    print(f"Last source asked: {source}")
    return 1


if __name__ == '__main__':
    sys.exit(main())
