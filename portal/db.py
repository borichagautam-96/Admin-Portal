from portal import email_service
from portal import mailer
from portal import device_forms
from portal import feedback
from portal import ratings
"""
Database initialization and data access layer for Corporate Admin Services Portal.
Uses standard library sqlite3 with foreign keys and transactional integrity.
"""

import sqlite3
import os
import json
from datetime import datetime, date, timedelta

# Allow deployments/tests to point at an isolated database file.
# (The test suite sets ADMIN_PORTAL_DB to a temp snapshot so it never
# writes to the production database.)
DB_FILE = os.environ.get('ADMIN_PORTAL_DB') or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'admin_portal.db')

# A brand-new database is seeded with reference data (roles, departments, rooms, locations, master lists, approval
# rules). SEED_DEMO_DATA (default true, so development and the tests behave as before) ALSO creates the demo people
# (EMP101, MGR301, SADM001 ...) and sample requests, comments and attachments. A real deployment sets it to false: it
# then starts with no people at all except the first Super Admin from BOOTSTRAP_ADMIN_PS / BOOTSTRAP_ADMIN_PASSWORD.
def seed_demo_data_enabled():
    return os.environ.get('SEED_DEMO_DATA', 'true').strip().lower() in ('true', '1', 'yes')


def get_db():
    conn = sqlite3.connect(DB_FILE, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn

def init_db():
    conn = get_db()
    cursor = conn.cursor()

    # 1. Roles
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        description TEXT
    )
    """)

    # 2. Departments
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS departments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        department_name TEXT UNIQUE NOT NULL,
        department_code TEXT UNIQUE NOT NULL,
        is_active INTEGER DEFAULT 1
    )
    """)

    # 3. Users
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        department_id INTEGER,
        designation TEXT,
        role_id INTEGER NOT NULL,
        avatar_url TEXT,
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (department_id) REFERENCES departments(id),
        FOREIGN KEY (role_id) REFERENCES roles(id)
    )
    """)

    # 4. Conference Rooms
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS conference_rooms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_name TEXT UNIQUE NOT NULL,
        room_code TEXT UNIQUE NOT NULL,
        location TEXT NOT NULL,
        capacity INTEGER NOT NULL,
        facilities TEXT, -- JSON array of strings
        color_code TEXT DEFAULT '#2563EB',
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    )
    """)

    # 5. Master Data Tables
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS locations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        code TEXT,
        is_active INTEGER DEFAULT 1
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS master_data (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL, -- pantry_item, conference_service, food_type, cuisine, shop_round, memento, photographer_type, it_equipment
        item_key TEXT NOT NULL,
        display_name TEXT NOT NULL,
        default_unit TEXT,
        extra_data TEXT, -- JSON string
        is_active INTEGER DEFAULT 1,
        UNIQUE(category, item_key)
    )
    """)

    # 6. Parent Requests Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_number TEXT UNIQUE NOT NULL,
        request_type TEXT NOT NULL, -- CONFERENCE_ROOM, PANTRY, FLAG_OFF
        created_by_id INTEGER NOT NULL,
        department_id INTEGER NOT NULL,
        meeting_title TEXT NOT NULL,
        project_code TEXT,
        request_date TEXT NOT NULL, -- YYYY-MM-DD
        start_time TEXT NOT NULL,   -- HH:MM
        end_time TEXT NOT NULL,     -- HH:MM
        location TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'SUBMITTED', -- DRAFT, SUBMITTED, UNDER_REVIEW, APPROVED, ASSIGNED, IN_PROGRESS, COMPLETED, REJECTED, CANCELLED, RETURNED_FOR_CORRECTION
        priority TEXT NOT NULL DEFAULT 'NORMAL',  -- NORMAL, HIGH, URGENT
        priority_reason TEXT,
        assigned_to_id INTEGER,
        admin_remarks TEXT,
        rejection_reason TEXT,
        correction_remarks TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        completed_at TEXT,
        FOREIGN KEY (created_by_id) REFERENCES users(id),
        FOREIGN KEY (department_id) REFERENCES departments(id),
        FOREIGN KEY (assigned_to_id) REFERENCES users(id)
    )
    """)

    # 7. Conference Bookings Detail Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS conference_bookings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER UNIQUE NOT NULL,
        conference_room_id INTEGER NOT NULL,
        internal_attendees INTEGER DEFAULT 0,
        customer_attendees INTEGER DEFAULT 0,
        visitor_attendees INTEGER DEFAULT 0,
        foreign_national_attendees INTEGER DEFAULT 0,
        total_attendees INTEGER NOT NULL,
        name_tallies TEXT,
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE,
        FOREIGN KEY (conference_room_id) REFERENCES conference_rooms(id)
    )
    """)

    # 8. Conference Services (Tea/Coffee, Cookies, etc.)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS conference_services (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conference_booking_id INTEGER NOT NULL,
        service_type TEXT NOT NULL,
        quantity INTEGER DEFAULT 1,
        other_description TEXT,
        FOREIGN KEY (conference_booking_id) REFERENCES conference_bookings(id) ON DELETE CASCADE
    )
    """)

    # 9. Food Arrangements
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS food_arrangements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conference_booking_id INTEGER NOT NULL,
        meal_type TEXT NOT NULL, -- BREAKFAST, LUNCH, DINNER, HI_TEA
        breakfast_location TEXT, -- Working Breakfast, VIP Lounge
        source TEXT NOT NULL,    -- INHOUSE, ODC
        count INTEGER NOT NULL,
        food_type TEXT NOT NULL, -- VEG, NON_VEG, MIXED
        cuisine TEXT,
        time_to_serve TEXT NOT NULL,
        odc_package_option TEXT, -- OPTION_1, OPTION_2, OPTION_3
        transportation_cost REAL DEFAULT 0,
        FOREIGN KEY (conference_booking_id) REFERENCES conference_bookings(id) ON DELETE CASCADE
    )
    """)

    # 10. Conference Additional Requirements
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS conference_additional_requirements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conference_booking_id INTEGER UNIQUE NOT NULL,
        photographer_type TEXT DEFAULT 'NOT_REQUIRED',
        helmet_count INTEGER DEFAULT 0,
        buggy_required INTEGER DEFAULT 0,
        buggy_count INTEGER DEFAULT 0,
        shop_round TEXT DEFAULT 'NONE',
        memento_option TEXT DEFAULT 'NONE',
        tree_certificate_required INTEGER DEFAULT 0,
        tree_certificate_name TEXT,
        visitor_book_required INTEGER DEFAULT 0,
        visitor_book_name TEXT,
        it_sound_system_required INTEGER DEFAULT 0,
        bouquet_required INTEGER DEFAULT 0,
        bouquet_count INTEGER DEFAULT 0,
        bouquet_type TEXT DEFAULT 'NONE',
        FOREIGN KEY (conference_booking_id) REFERENCES conference_bookings(id) ON DELETE CASCADE
    )
    """)

    # 11. Pantry Requests Detail Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS pantry_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER UNIQUE NOT NULL,
        location TEXT NOT NULL,
        internal_attendees INTEGER DEFAULT 0,
        customer_attendees INTEGER DEFAULT 0,
        visitor_attendees INTEGER DEFAULT 0,
        total_attendees INTEGER NOT NULL,
        special_instructions TEXT,
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE
    )
    """)

    # 12. Pantry Services Items
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS pantry_services (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pantry_request_id INTEGER NOT NULL,
        service_type TEXT NOT NULL, -- TEA_COFFEE, BISCUITS, BUTTERMILK, WATER, etc.
        quantity INTEGER NOT NULL,
        FOREIGN KEY (pantry_request_id) REFERENCES pantry_requests(id) ON DELETE CASCADE
    )
    """)

    # 13. Flag Off Requests Detail Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS flag_off_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER UNIQUE NOT NULL,
        attendee_count INTEGER NOT NULL,
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE
    )
    """)

    # 14. Flag Off Services
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS flag_off_services (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        flag_off_request_id INTEGER UNIQUE NOT NULL,
        garland_count INTEGER DEFAULT 0,
        garland_vehicle_count INTEGER DEFAULT 0,
        garland_small_count INTEGER DEFAULT 0,
        sweets_count INTEGER DEFAULT 0,
        coconut_count INTEGER DEFAULT 0,
        lamp_required INTEGER DEFAULT 0,
        FOREIGN KEY (flag_off_request_id) REFERENCES flag_off_requests(id) ON DELETE CASCADE
    )
    """)

    # 15. Flag Off IT Support
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS flag_off_it_support (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        flag_off_request_id INTEGER UNIQUE NOT NULL,
        pa_system_required INTEGER DEFAULT 1,
        laptop_count INTEGER DEFAULT 0,
        speaker_count INTEGER DEFAULT 0,
        microphone_count INTEGER DEFAULT 0,
        other_equipment TEXT,
        FOREIGN KEY (flag_off_request_id) REFERENCES flag_off_requests(id) ON DELETE CASCADE
    )
    """)

    # 16. Flag Off Additional Requirements
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS flag_off_additional (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        flag_off_request_id INTEGER UNIQUE NOT NULL,
        photographer_type TEXT DEFAULT 'ADMIN_PHOTOGRAPHER',
        FOREIGN KEY (flag_off_request_id) REFERENCES flag_off_requests(id) ON DELETE CASCADE
    )
    """)

    # 16b. FAT (Factory Acceptance Tests) Requests Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS fat_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER UNIQUE NOT NULL,
        fat_date_to TEXT,
        table_chairs_location TEXT,
        table_count INTEGER DEFAULT 0,
        chair_count INTEGER DEFAULT 0,
        puja_required INTEGER DEFAULT 0,
        puja_date TEXT,
        puja_time TEXT,
        garland_count INTEGER DEFAULT 0,
        coconut_count INTEGER DEFAULT 0,
        sweets_count INTEGER DEFAULT 0,
        pooja_thali_required INTEGER DEFAULT 0,
        photographer_inhouse INTEGER DEFAULT 0,
        refreshments_location TEXT,
        refreshments_time TEXT,
        refreshments_frequency INTEGER DEFAULT 1,
        refreshments_schedule TEXT,
        tea_count INTEGER DEFAULT 0,
        coffee_count INTEGER DEFAULT 0,
        buttermilk_count INTEGER DEFAULT 0,
        biscuits_count INTEGER DEFAULT 0,
        water_bottle_count INTEGER DEFAULT 0,
        snacks_required INTEGER DEFAULT 0,
        snacks_location TEXT,
        snacks_time TEXT,
        snacks_count INTEGER DEFAULT 0,
        special_instructions TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE
    )
    """)

    # 16c. Industrial Visit Requests Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS industrial_visit_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER UNIQUE NOT NULL,
        visit_date_to TEXT,
        people_count INTEGER NOT NULL,
        memento_given INTEGER DEFAULT 0,
        memento_type TEXT,
        memento_count INTEGER DEFAULT 0,
        breakfast_snacks_required INTEGER DEFAULT 0,
        breakfast_snacks_time TEXT,
        breakfast_snacks_count INTEGER DEFAULT 0,
        breakfast_snacks_details TEXT,
        tea_coffee_required INTEGER DEFAULT 0,
        tea_coffee_time TEXT,
        tea_coffee_frequency INTEGER DEFAULT 1,
        tea_coffee_count INTEGER DEFAULT 0,
        tea_coffee_schedule TEXT,
        lunch_dinner_required INTEGER DEFAULT 0,
        meal_type TEXT, -- LUNCH, DINNER, BOTH
        meal_source TEXT, -- INHOUSE, ODC, EXECUTIVE
        meal_time TEXT,
        meal_count INTEGER DEFAULT 0,
        meal_package_option TEXT,
        photography_videography TEXT DEFAULT 'NOT_REQUIRED', -- INHOUSE, PROFESSIONAL, VIDEO_PHOTO, DRONE, NOT_REQUIRED
        special_instructions TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE
    )
    """)

    # 17. Tasks Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER NOT NULL,
        task_name TEXT NOT NULL,
        assigned_to_id INTEGER,
        priority TEXT DEFAULT 'NORMAL',
        due_date TEXT,
        status TEXT DEFAULT 'PENDING', -- PENDING, ASSIGNED, IN_PROGRESS, COMPLETED, NOT_APPLICABLE
        remarks TEXT,
        completed_at TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE,
        FOREIGN KEY (assigned_to_id) REFERENCES users(id)
    )
    """)

    # 18. Comments & Discussion Stream
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )
    """)

    # 19. Notifications Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        request_id INTEGER,
        notification_type TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        is_read INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        read_at TEXT,
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE
    )
    """)

    # 20. Audit Logs Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        request_id INTEGER,
        action TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        remarks TEXT,
        ip_address TEXT DEFAULT '127.0.0.1',
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE SET NULL
    )
    """)

    # 21. Attachments Mock
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS attachments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER NOT NULL,
        file_name TEXT NOT NULL,
        file_size TEXT NOT NULL,
        file_type TEXT NOT NULL,
        uploaded_by_id INTEGER NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE,
        FOREIGN KEY (uploaded_by_id) REFERENCES users(id)
    )
    """)
    # real uploads: the name the file has on disk, and its size in bytes (older rows were placeholders with neither)
    for col, col_type in (('stored_name', 'TEXT'), ('size_bytes', 'INTEGER')):
        try:
            cursor.execute(f"ALTER TABLE attachments ADD COLUMN {col} {col_type}")
        except Exception:
            pass

    # 22. Request Revisions & Change Diff History
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS request_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER NOT NULL,
        revision_number INTEGER DEFAULT 1,
        changed_by_id INTEGER NOT NULL,
        previous_data TEXT,
        new_data TEXT,
        diff_summary TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE,
        FOREIGN KEY (changed_by_id) REFERENCES users(id)
    )
    """)

    # 23. Approval Rules
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS approval_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_type TEXT NOT NULL,
        rule_name TEXT NOT NULL,
        description TEXT,
        required_role TEXT NOT NULL,
        is_active INTEGER DEFAULT 1
    )
    """)

    # 24. ODC External Catering Packages Master
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS odc_packages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        package_key TEXT UNIQUE NOT NULL, -- OPTION_1, OPTION_2, OPTION_3
        name TEXT NOT NULL,
        short_name TEXT NOT NULL,
        tag_badge TEXT NOT NULL,
        food_type TEXT NOT NULL,          -- MIXED, VEG
        rate_per_plate REAL NOT NULL,
        soup TEXT,
        salad TEXT,
        curd_accompaniments TEXT,
        non_veg_starter TEXT,
        veg_starter TEXT,
        non_veg_main TEXT,
        veg_main TEXT,
        rice_dal TEXT,
        bread TEXT,
        dessert TEXT,
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    )
    """)


    # 25. Stationery Item Master
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS stationery_item_master (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_code TEXT UNIQUE NOT NULL,
        item_name TEXT NOT NULL,
        category TEXT DEFAULT 'General Office Supplies',
        uom TEXT NOT NULL,          -- Nos., Box, Packet, Ream, Set, Roll
        rate_per_uom REAL NOT NULL,
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    )
    """)

    # 26. Stationery Requirements Parent
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS stationery_requirements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        requirement_no TEXT UNIQUE NOT NULL, -- STR-2026-0001
        request_date TEXT NOT NULL,         -- YYYY-MM-DD
        created_by_id INTEGER NOT NULL,
        department_id INTEGER,
        project_debit_code TEXT NOT NULL,
        delivery_location TEXT NOT NULL,
        required_by_date TEXT,
        remarks TEXT,
        status TEXT DEFAULT 'SUBMITTED',     -- DRAFT, SUBMITTED, UNDER_REVIEW, APPROVED, PARTIALLY_APPROVED, REJECTED, ISSUED, PARTIALLY_ISSUED, COMPLETED, CANCELLED
        total_amount REAL DEFAULT 0.0,
        admin_remarks TEXT,
        rejection_reason TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (created_by_id) REFERENCES users(id),
        FOREIGN KEY (department_id) REFERENCES departments(id)
    )
    """)

    # 27. Stationery Requirement Items (with historical snapshot rates)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS stationery_requirement_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        requirement_id INTEGER NOT NULL,
        stationery_item_id INTEGER NOT NULL,
        item_name_snapshot TEXT NOT NULL,
        item_code_snapshot TEXT NOT NULL,
        uom_snapshot TEXT NOT NULL,
        rate_per_uom_snapshot REAL NOT NULL,
        requested_qty INTEGER NOT NULL,
        approved_qty INTEGER DEFAULT 0,
        issued_qty INTEGER DEFAULT 0,
        amount REAL NOT NULL,
        FOREIGN KEY (requirement_id) REFERENCES stationery_requirements(id) ON DELETE CASCADE,
        FOREIGN KEY (stationery_item_id) REFERENCES stationery_item_master(id)
    )
    """)

    # 28. Stationery Requirement History / Audit
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS stationery_requirement_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        requirement_id INTEGER NOT NULL,
        action TEXT NOT NULL,
        old_status TEXT,
        new_status TEXT,
        remarks TEXT,
        action_by_id INTEGER NOT NULL,
        action_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (requirement_id) REFERENCES stationery_requirements(id) ON DELETE CASCADE,
        FOREIGN KEY (action_by_id) REFERENCES users(id)
    )
    """)

    # Migration for breakfast_location in food_arrangements
    try:
        cursor.execute("ALTER TABLE food_arrangements ADD COLUMN breakfast_location TEXT")
    except Exception:
        pass

    # Migration for customer_attendees in conference_bookings & pantry_requests
    try:
        cursor.execute("ALTER TABLE conference_bookings ADD COLUMN customer_attendees INTEGER DEFAULT 0")
    except Exception:
        pass
    try:
        cursor.execute("ALTER TABLE pantry_requests ADD COLUMN customer_attendees INTEGER DEFAULT 0")
    except Exception:
        pass

    # Guests who are not customers ("Other than Customers"): counted in the total like every other guest category
    for table in ('conference_bookings', 'pantry_requests'):
        try:
            cursor.execute(f"ALTER TABLE {table} ADD COLUMN other_attendees INTEGER DEFAULT 0")
        except Exception:
            pass

    # Almond & Cashew is served in a fixed number of bowls PER ROOM (the number of tables each room carries). The figures are
    # written once, when the column is created; after that an administrator owns them (Master Data > Conference Rooms).
    try:
        cursor.execute("ALTER TABLE conference_rooms ADD COLUMN cashew_bowls INTEGER DEFAULT 0")
        for room_name, bowls in (('Godavari', 4), ('Yamuna', 12), ('Ganga', 10)):
            cursor.execute("UPDATE conference_rooms SET cashew_bowls = ? WHERE room_name = ?", (bowls, room_name))
    except Exception:
        pass

    # Beverages can be served more than once: every row says which serving it belongs to (1 = the main one) and when it is served
    for col, col_type in [('serving_no', 'INTEGER DEFAULT 1'), ('serve_time', 'TEXT')]:
        try:
            cursor.execute(f"ALTER TABLE conference_services ADD COLUMN {col} {col_type}")
        except Exception:
            pass

    # Migration for odc_package_option & transportation_cost in food_arrangements
    try:
        cursor.execute("ALTER TABLE food_arrangements ADD COLUMN odc_package_option TEXT")
    except Exception:
        pass
    try:
        cursor.execute("ALTER TABLE food_arrangements ADD COLUMN transportation_cost REAL DEFAULT 0")
    except Exception:
        pass

    # Ensure DRY_FRUITS display_name is Almond & Cashew
    try:
        cursor.execute("UPDATE master_data SET display_name = 'Almond & Cashew' WHERE category = 'pantry_item' AND item_key = 'DRY_FRUITS'")
    except Exception:
        pass

    # Migration for it_sound_system_required in conference_additional_requirements
    try:
        cursor.execute("ALTER TABLE conference_additional_requirements ADD COLUMN it_sound_system_required INTEGER DEFAULT 0")
    except Exception:
        pass

    # Migration for bouquet columns in conference_additional_requirements
    for col, col_type in [
        ('bouquet_required', 'INTEGER DEFAULT 0'),
        ('bouquet_count', 'INTEGER DEFAULT 0'),
        ('bouquet_type', "TEXT DEFAULT 'NONE'")
    ]:
        try:
            cursor.execute(f"ALTER TABLE conference_additional_requirements ADD COLUMN {col} {col_type}")
        except Exception:
            pass

    # Migration for first-login profile setup. Users that already exist are
    # treated as onboarded; only users created after this column is added
    # (default 0) see the "Complete your profile" screen.
    try:
        cursor.execute("ALTER TABLE users ADD COLUMN profile_completed INTEGER DEFAULT 0")
        cursor.execute("UPDATE users SET profile_completed = 1")
    except Exception:
        pass
    try:
        cursor.execute("ALTER TABLE users ADD COLUMN site TEXT")
    except Exception:
        pass

    # Migration: "Admin Supervisor" role (hierarchy: Super Admin > Admin Executive >
    # Admin Manager > Admin Supervisor > Employee).
    # (Only for databases that already have roles: on a brand-new one the first-time seed below creates them,
    # and inserting one here first would make the seed think the data exists and skip everything.)
    try:
        has_roles = cursor.execute("SELECT COUNT(*) FROM roles").fetchone()[0] > 0
        cursor.execute("SELECT 1 FROM roles WHERE name = 'ADMIN_SUPERVISOR'")
        if has_roles and cursor.fetchone() is None:
            cursor.execute(
                "INSERT INTO roles (name, display_name, description) VALUES (?, ?, ?)",
                ('ADMIN_SUPERVISOR', 'Admin Supervisor',
                 'Supervises day-to-day fulfillment and tracks request progress')
            )
    except Exception:
        pass

    # Migration: "Department Head (DH)" role. Not an admin role: DHs raise requests like employees and
    # are always offered as approvers for Laptop & Mobile forms.
    try:
        has_roles = cursor.execute("SELECT COUNT(*) FROM roles").fetchone()[0] > 0
        cursor.execute("SELECT 1 FROM roles WHERE name = 'DEPARTMENT_HEAD'")
        if has_roles and cursor.fetchone() is None:
            cursor.execute(
                "INSERT INTO roles (name, display_name, description) VALUES (?, ?, ?)",
                ('DEPARTMENT_HEAD', 'Department Head (DH)',
                 'Raises requests and approves Laptop and Mobile forms for the department')
            )
    except Exception:
        pass

    # Migration: local password hash (fallback login when the domain server is unreachable).
    try:
        cursor.execute("ALTER TABLE users ADD COLUMN password_hash TEXT")
    except Exception:
        pass

    # Migration: deleted users. A user with history cannot be removed outright
    # without losing that history, so they are flagged and hidden instead.
    try:
        cursor.execute("ALTER TABLE users ADD COLUMN is_deleted INTEGER DEFAULT 0")
    except Exception:
        pass

    # Migration for FATs enhancements (FAT date range, puja date, refreshments frequency, biscuits)
    for col, col_type in [
        ('fat_date_to', 'TEXT'),
        ('puja_date', 'TEXT'),
        ('refreshments_frequency', 'INTEGER DEFAULT 1'),
        ('refreshments_schedule', 'TEXT'),
        ('biscuits_count', 'INTEGER DEFAULT 0')
    ]:
        try:
            cursor.execute(f"ALTER TABLE fat_requests ADD COLUMN {col} {col_type}")
        except Exception:
            pass

    # Migration for Pantry enhancements (tea serving time, tea frequency)
    for col, col_type in [
        ('tea_serving_time', 'TEXT'),
        ('tea_frequency', 'INTEGER DEFAULT 1'),
        ('tea_serving_schedule', 'TEXT')
    ]:
        try:
            cursor.execute(f"ALTER TABLE pantry_requests ADD COLUMN {col} {col_type}")
        except Exception:
            pass

    # Migration for Flag Off Big/Small Garland options
    for col, col_type in [
        ('garland_type', 'TEXT'),
        ('garland_big_count', 'INTEGER DEFAULT 0'),
        ('garland_small_count', 'INTEGER DEFAULT 0')
    ]:
        try:
            cursor.execute(f"ALTER TABLE flag_off_services ADD COLUMN {col} {col_type}")
        except Exception:
            pass

    # Ensure persona roles are synchronized
    try:
        cursor.execute("UPDATE users SET role_id = (SELECT id FROM roles WHERE name = 'ADMIN_MANAGER') WHERE employee_id = 'MGR301'")
        cursor.execute("UPDATE users SET role_id = (SELECT id FROM roles WHERE name = 'ADMIN_EXECUTIVE') WHERE employee_id IN ('ADM201', 'ADM202')")
        cursor.execute("UPDATE users SET role_id = (SELECT id FROM roles WHERE name = 'SUPER_ADMIN') WHERE employee_id = 'SADM001'")
    except Exception:
        pass

    # Seed Shop Floor locations if missing
    shop_locations = [
        ('Shop Floor - Bay 1 / Meeting Area', 'SF-BAY1-MTG'),
        ('Shop Floor - Bay 1 / Dining Area', 'SF-BAY1-DINE'),
        ('Shop Floor - Bay 2 / Meeting Room', 'SF-BAY2-MTG'),
        ('Shop Floor - Bay 2 / Dining Room', 'SF-BAY2-DINE'),
    ]
    for loc_name, loc_code in shop_locations:
        try:
            cursor.execute("INSERT OR IGNORE INTO locations (name, code, is_active) VALUES (?, ?, 1)", (loc_name, loc_code))
        except Exception:
            pass

    # Initialize email tables and notification settings
    try:
        email_service.init_email_tables(conn)
    except Exception as e:
        print(f"Warning initializing email tables: {e}")
    mailer.init_tables(conn)

    # Laptop & Mobile Forms module
    device_forms.init_tables(conn)
    feedback.init_tables(conn)
    ratings.init_tables(conn)

    conn.commit()
    seed_initial_data(conn)
    seed_stationery_master(conn)
    seed_odc_packages(conn)
    conn.close()

def seed_initial_data(conn):
    cursor = conn.cursor()

    # Check if data exists
    cursor.execute("SELECT COUNT(*) FROM roles")
    if cursor.fetchone()[0] > 0:
        return

    # Seed Roles
    roles = [
        ('EMPLOYEE', 'Employee', 'Can submit requests and track personal history'),
        ('ADMIN_EXECUTIVE', 'Admin Executive', 'Handles day-to-day fulfillment, task execution, and status updates'),
        ('ADMIN_MANAGER', 'Admin Manager', 'Approves/rejects requests, reassigns workloads, and manages SLA priorities'),
        ('ADMIN_SUPERVISOR', 'Admin Supervisor', 'Supervises day-to-day fulfillment and tracks request progress'),
        ('DEPARTMENT_HEAD', 'Department Head (DH)', 'Raises requests and approves Laptop and Mobile forms for the department'),
        ('SUPER_ADMIN', 'Super Admin', 'Full system access, master data administration, roles, and audit logs')
    ]
    cursor.executemany("INSERT INTO roles (name, display_name, description) VALUES (?, ?, ?)", roles)

    # Seed Departments
    departments = [
        ('Engineering & Product', 'ENG'),
        ('Finance & Accounts', 'FIN'),
        ('Human Resources', 'HR'),
        ('Projects & Site Operations', 'PROJ'),
        ('Administration & Facilities', 'ADMIN'),
        ('Marketing & Communications', 'MKTG'),
        ('Executive Leadership', 'EXEC')
    ]
    cursor.executemany("INSERT INTO departments (department_name, department_code) VALUES (?, ?)", departments)

    demo = seed_demo_data_enabled()

    # Seed Users (Personas); roles are looked up by name, never by position
    users = [
        ('EMP101', 'Rahul Sharma', 'rahul.sharma@corp.example.com', 1, 'Senior Project Lead', 'EMPLOYEE', 'RS'),
        ('EMP102', 'Priya Verma', 'priya.verma@corp.example.com', 2, 'Financial Controller', 'EMPLOYEE', 'PV'),
        ('EMP103', 'Amit Patel', 'amit.patel@corp.example.com', 4, 'Operations Manager', 'EMPLOYEE', 'AP'),
        ('ADM201', 'Ananya Roy', 'ananya.roy@corp.example.com', 5, 'Admin Executive', 'ADMIN_EXECUTIVE', 'AR'),
        ('ADM202', 'David Wilson', 'david.wilson@corp.example.com', 5, 'Facility Coordinator', 'ADMIN_EXECUTIVE', 'DW'),
        ('MGR301', 'Vikram Malhotra', 'vikram.m@corp.example.com', 5, 'Admin Operations Manager', 'ADMIN_MANAGER', 'VM'),
        ('SADM001', 'Rajesh Gupta', 'rajesh.gupta@corp.example.com', 7, 'Head of Corporate Services', 'SUPER_ADMIN', 'RG')
    ]
    if demo:
        cursor.executemany("""
        INSERT INTO users (employee_id, name, email, department_id, designation, role_id, avatar_url)
        VALUES (?, ?, ?, ?, ?, (SELECT id FROM roles WHERE name = ?), ?)
        """, users)

    # Seed Conference Rooms
    rooms = [
        ('Ganga', 'CR-GANGA', 'Main Building - 2nd Floor', 20, 
         json.dumps(['Dual 4K Displays', 'Video Conference (Zoom/Teams)', 'Digital Whiteboard', 'Wireless Presentation', 'High-Gain Microphones']),
         '#3B82F6', 10),
        ('Godavari', 'CR-GODA', 'Executive Wing - 3rd Floor', 12, 
         json.dumps(['65" Touch Screen', 'Polycom VC Bar', 'Glass Whiteboard', 'Air Purifier']),
         '#10B981', 4),
        ('Yamuna', 'CR-YAMU', 'Ground Floor - Innovation Block', 30, 
         json.dumps(['LED Video Wall', 'Tri-Microphone Array', 'Stage Podiums', 'Acoustic Wall Panels', 'Dual Webcams']),
         '#8B5CF6', 12)
    ]
    cursor.executemany("""
    INSERT INTO conference_rooms (room_name, room_code, location, capacity, facilities, color_code, cashew_bowls)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    """, rooms)

    # Seed Locations
    locations = [
        ('Main Building - 2nd Floor', 'BLD1-2F'),
        ('Executive Wing - 3rd Floor', 'BLD1-3F'),
        ('Ground Floor - Innovation Block', 'BLD2-GF'),
        ('Central Atrium', 'ATRIUM'),
        ('Project Site Main Gate', 'SITE-GATE1'),
        ('Executive Boardroom', 'BOARD-4F'),
        ('Employee Cafeteria', 'CAFE-1F'),
        ('Shop Floor - Bay 1 / Meeting Area', 'SF-BAY1-MTG'),
        ('Shop Floor - Bay 1 / Dining Area', 'SF-BAY1-DINE'),
        ('Shop Floor - Bay 2 / Meeting Room', 'SF-BAY2-MTG'),
        ('Shop Floor - Bay 2 / Dining Room', 'SF-BAY2-DINE')
    ]
    cursor.executemany("INSERT OR IGNORE INTO locations (name, code) VALUES (?, ?)", locations)

    # Seed Master Data
    master_records = [
        # Master Pantry Items (Applicable to both Conference Room & Pantry Requests)
        ('pantry_item', 'TEA_COFFEE', 'Fresh Milk Tea', 'Cups', json.dumps({'icon': '🫖', 'is_beverage': True})),
        ('pantry_item', 'MILK_COFFEE', 'Milk Coffee', 'Cups', json.dumps({'icon': '☕', 'is_beverage': True})),
        ('pantry_item', 'GREEN_TEA', 'Green Tea & Herbal Infusions', 'Cups', json.dumps({'icon': '🍵', 'is_beverage': True})),
        ('pantry_item', 'BLACK_COFFEE', 'Black Coffee / Espresso', 'Cups', json.dumps({'icon': '☕', 'is_beverage': True})),
        ('pantry_item', 'JUICES', 'Fresh Fruit Juices', 'Glasses', json.dumps({'icon': '🧃', 'is_beverage': True})),
        ('pantry_item', 'WATER', 'Packaged Mineral Water (500ml)', 'Bottles', json.dumps({'icon': '💧', 'is_beverage': True})),
        ('pantry_item', 'COLD_BEVERAGES', 'Assorted Cold Drinks', 'Cans', json.dumps({'icon': '🥤', 'is_beverage': True})),
        ('pantry_item', 'COOKIES', 'Assorted Bakery Cookies', 'Packets', json.dumps({'icon': '🍪', 'is_beverage': False})),
        ('pantry_item', 'SNACKS_SAVORY', 'Evening Hot Savories', 'Plates', json.dumps({'icon': '🥟', 'is_beverage': False})),
        ('pantry_item', 'DRY_FRUITS', 'Almond & Cashew', 'Bowls', json.dumps({'icon': '🥜', 'is_beverage': False})),
        ('pantry_item', 'CUT_FRUITS', 'Fresh Cut Fruits Platter', 'Platters', json.dumps({'icon': '🍉', 'is_beverage': False})),
        ('pantry_item', 'CANDY', 'Executive Mints & Candies', 'Bowls', json.dumps({'icon': '🍬', 'is_beverage': False})),

        # Food Types
        ('food_type', 'VEG', 'Vegetarian', None, None),
        ('food_type', 'NON_VEG', 'Non-Vegetarian', None, None),
        ('food_type', 'MIXED', 'Veg & Non-Veg Combination', None, None),

        # Cuisines
        ('cuisine', 'NORTH_INDIAN', 'North Indian Executive Thali', None, None),
        ('cuisine', 'SOUTH_INDIAN', 'South Indian Traditional', None, None),
        ('cuisine', 'CONTINENTAL', 'Continental & Sandwiches', None, None),
        ('cuisine', 'ORIENTAL', 'Oriental Asian Platter', None, None),
        ('cuisine', 'HI_TEA_SNACKS', 'Assorted Hi-Tea Savories & Sweets', None, None),

        # Shop Rounds
        ('shop_round', 'AIT_1', 'AIT 1 - Assembly & Integration', None, None),
        ('shop_round', 'AIT_2', 'AIT 2 - Testing & Validation', None, None),
        ('shop_round', 'AIT_3', 'AIT 3 - Quality Assurance Center', None, None),
        ('shop_round', 'ELEC', 'ELEC - Electronics & Avionics Lab', None, None),
        ('shop_round', 'NONE', 'No Shop Round Required', None, None),

        # Mementos
        ('memento', 'OPTION_1', 'Option 1: Brass Corporate Emblem Plaque', None, None),
        ('memento', 'OPTION_2', 'Option 2: Handcrafted Sandalwood Pen Set', None, None),
        ('memento', 'NONE', 'None Required', None, None),

        # Photographer Types
        ('photographer_type', 'INTERNAL', 'Internal Corporate Media Team', None, None),
        ('photographer_type', 'EXTERNAL', 'External Professional Photographer', None, None),
        ('photographer_type', 'DRONE', 'Drone Aerial Coverage + Videography', None, None),
        ('photographer_type', 'NOT_REQUIRED', 'Not Required', None, None)
    ]
    cursor.executemany("""
    INSERT INTO master_data (category, item_key, display_name, default_unit, extra_data)
    VALUES (?, ?, ?, ?, ?)
    """, master_records)

    # Seed Approval Rules
    rules = [
        ('CONFERENCE_ROOM', 'Standard Room Booking Approval', 'Requires Admin Operations approval for room assignment', 'ADMIN_EXECUTIVE', 1),
        ('PANTRY', 'Pantry & Hospitality Provisioning', 'Direct fulfillment by Admin pantry team', 'ADMIN_EXECUTIVE', 1),
        ('FLAG_OFF', 'Project Flag Off Ceremony', 'Multi-department ceremonial event requiring Admin Manager sign-off', 'ADMIN_MANAGER', 1)
    ]
    cursor.executemany("""
    INSERT INTO approval_rules (request_type, rule_name, description, required_role, is_active)
    VALUES (?, ?, ?, ?, ?)
    """, rules)

    if not demo:
        # Production start: reference data only. No demo people, requests, comments, notifications or attachments.
        conn.commit()
        print("Database initialized with reference data only (SEED_DEMO_DATA=false).")
        return

    # Seed Sample Requests across all 3 modules with realistic statuses and dates
    today_str = date.today().isoformat()
    tomorrow_str = (date.today() + timedelta(days=1)).isoformat()
    day_after_str = (date.today() + timedelta(days=2)).isoformat()
    yesterday_str = (date.today() - timedelta(days=1)).isoformat()

    # Request 1: Conference Room Ganga (Approved)
    cursor.execute("""
    INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title, project_code, 
                         request_date, start_time, end_time, location, status, priority, assigned_to_id, admin_remarks)
    VALUES ('CR-2026-0001', 'CONFERENCE_ROOM', 1, 1, 'Q3 Architecture & Engineering Review', 'PRJ-NEO-2026',
            ?, '10:00', '11:30', 'Ganga', 'APPROVED', 'HIGH', 4, 'Room setup confirmed with VC test.')
    """, (today_str,))
    req1_id = cursor.lastrowid

    cursor.execute("""
    INSERT INTO conference_bookings (request_id, conference_room_id, internal_attendees, visitor_attendees, foreign_national_attendees, total_attendees, name_tallies)
    VALUES (?, 1, 12, 3, 1, 16, 'Internal: Rahul, Sneha, Alok\nVisitors: Mark Evans, Sarah Connor\nForeign Nationals: Hans Gruber (Germany)')
    """, (req1_id,))
    cb1_id = cursor.lastrowid

    cursor.execute("INSERT INTO conference_services (conference_booking_id, service_type, quantity) VALUES (?, 'TEA_COFFEE', 16)", (cb1_id,))
    cursor.execute("INSERT INTO conference_services (conference_booking_id, service_type, quantity) VALUES (?, 'COOKIES', 16)", (cb1_id,))
    cursor.execute("INSERT INTO conference_services (conference_booking_id, service_type, quantity) VALUES (?, 'DRY_FRUITS', 4)", (cb1_id,))

    cursor.execute("""
    INSERT INTO food_arrangements (conference_booking_id, meal_type, source, count, food_type, cuisine, time_to_serve)
    VALUES (?, 'LUNCH', 'INHOUSE', 16, 'VEG', 'North Indian Executive Thali', '13:00')
    """, (cb1_id,))

    cursor.execute("""
    INSERT INTO conference_additional_requirements (conference_booking_id, photographer_type, helmet_count, buggy_required, buggy_count, shop_round, memento_option, visitor_book_required, visitor_book_name)
    VALUES (?, 'INTERNAL', 5, 1, 1, 'AIT_1', 'OPTION_1', 1, 'Mark Evans & Hans Gruber')
    """, (cb1_id,))

    # Tasks for Req 1
    cursor.execute("""
    INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status, remarks)
    VALUES (?, 'Prepare Ganga VC system & microphone testing', 4, 'HIGH', ?, 'COMPLETED', 'VC tested successfully.')
    """, (req1_id, today_str))

    cursor.execute("""
    INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status, remarks)
    VALUES (?, 'Coordinate In-house Lunch for 16 attendees', 5, 'NORMAL', ?, 'IN_PROGRESS', 'Catering notified for 13:00 serving.')
    """, (req1_id, today_str))

    # Request 2: Pantry Service Request (In Progress)
    cursor.execute("""
    INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title, project_code,
                         request_date, start_time, end_time, location, status, priority, assigned_to_id, admin_remarks)
    VALUES ('PAN-2026-0001', 'PANTRY', 2, 2, 'Statutory Audit Committee Refreshments', 'FIN-AUDIT-26',
            ?, '14:00', '15:30', 'Central Atrium', 'IN_PROGRESS', 'NORMAL', 5, 'Pantry team stationed.')
    """, (today_str,))
    req2_id = cursor.lastrowid

    cursor.execute("""
    INSERT INTO pantry_requests (request_id, location, internal_attendees, visitor_attendees, total_attendees, special_instructions)
    VALUES (?, 'Central Atrium', 8, 4, 12, 'Provide decaf coffee options and extra water bottles.')
    """, (req2_id,))
    pan2_id = cursor.lastrowid

    cursor.execute("INSERT INTO pantry_services (pantry_request_id, service_type, quantity) VALUES (?, 'TEA_COFFEE', 12)", (pan2_id,))
    cursor.execute("INSERT INTO pantry_services (pantry_request_id, service_type, quantity) VALUES (?, 'BISCUITS', 12)", (pan2_id,))
    cursor.execute("INSERT INTO pantry_services (pantry_request_id, service_type, quantity) VALUES (?, 'WATER', 15)", (pan2_id,))
    cursor.execute("INSERT INTO pantry_services (pantry_request_id, service_type, quantity) VALUES (?, 'BUTTERMILK', 6)", (pan2_id,))

    # Request 3: Flag Off Ceremony Request (Under Review)
    cursor.execute("""
    INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title, project_code,
                         request_date, start_time, end_time, location, status, priority, assigned_to_id, admin_remarks)
    VALUES ('FO-2026-0001', 'FLAG_OFF', 3, 4, 'Heavy Vehicle Fleet Phase-1 Flag Off Ceremony', 'PRJ-FLEET-X',
            ?, '09:30', '11:00', 'Project Site Main Gate', 'UNDER_REVIEW', 'URGENT', 6, 'Awaiting final management itinerary.')
    """, (tomorrow_str,))
    req3_id = cursor.lastrowid

    cursor.execute("INSERT INTO flag_off_requests (request_id, attendee_count) VALUES (?, 60)", (req3_id,))
    fo3_id = cursor.lastrowid

    cursor.execute("""
    INSERT INTO flag_off_services (flag_off_request_id, garland_vehicle_count, garland_small_count, sweets_count, coconut_count, lamp_required)
    VALUES (?, 3, 10, 100, 5, 1)
    """, (fo3_id,))

    cursor.execute("""
    INSERT INTO flag_off_it_support (flag_off_request_id, laptop_count, speaker_count, microphone_count, other_equipment)
    VALUES (?, 2, 4, 4, 'Wireless handheld mic + podium lapel')
    """, (fo3_id,))

    cursor.execute("""
    INSERT INTO flag_off_additional (flag_off_request_id, photographer_type)
    VALUES (?, 'DRONE')
    """, (fo3_id,))

    # Auto-generate Flag-off tasks
    fo_tasks = [
        (req3_id, 'Arrange 3 Vehicle Garlands & 10 Small Garlands', 4, 'URGENT', tomorrow_str, 'PENDING', 'Vendor dispatched'),
        (req3_id, 'Procure 100 Pieces Fresh Sweets & 5 Coconuts', 5, 'HIGH', tomorrow_str, 'PENDING', 'Ordered from sweet shop'),
        (req3_id, 'Setup Brass Traditional Lamp with Oil & Wicks', 4, 'NORMAL', tomorrow_str, 'PENDING', 'Lamp polished'),
        (req3_id, 'Deploy IT PA Sound System (4 Speakers, 4 Microphones)', 4, 'URGENT', tomorrow_str, 'PENDING', 'PA equipment staged'),
        (req3_id, 'Coordinate Drone Aerial Coverage & Media Team', 6, 'HIGH', tomorrow_str, 'PENDING', 'Flight clearance logged')
    ]
    cursor.executemany("""
    INSERT INTO tasks (request_id, task_name, assigned_to_id, priority, due_date, status, remarks)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    """, fo_tasks)

    # Request 4: Conference Room Godavari (Completed Yesterday)
    cursor.execute("""
    INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title, project_code,
                         request_date, start_time, end_time, location, status, priority, assigned_to_id, admin_remarks, completed_at)
    VALUES ('CR-2026-000002', 'CONFERENCE_ROOM', 2, 2, 'Monthly Finance & Tax Audit Meeting', 'FIN-TAX-08',
            ?, '15:00', '16:30', 'Godavari', 'COMPLETED', 'NORMAL', 4, 'Meeting completed successfully with zero issues.', ?)
    """, (yesterday_str, yesterday_str + ' 16:35:00'))
    req4_id = cursor.lastrowid

    cursor.execute("""
    INSERT INTO conference_bookings (request_id, conference_room_id, internal_attendees, visitor_attendees, foreign_national_attendees, total_attendees, name_tallies)
    VALUES (?, 2, 8, 0, 0, 8, 'Internal: Priya Verma, Finance Team')
    """, (req4_id,))
    cb4_id = cursor.lastrowid
    cursor.execute("INSERT INTO conference_services (conference_booking_id, service_type, quantity) VALUES (?, 'TEA_COFFEE', 8)", (cb4_id,))
    cursor.execute("INSERT INTO conference_services (conference_booking_id, service_type, quantity) VALUES (?, 'COOKIES', 8)", (cb4_id,))

    # Seed Comments
    comments = [
        (req1_id, 4, 'Conference room setup and wireless presentation dongles have been placed.'),
        (req1_id, 1, 'Thank you Ananya. Please also ensure guest badges are ready at reception.'),
        (req2_id, 5, 'Pantry team is briefed. Refreshments will be placed 15 minutes before start.'),
        (req3_id, 6, 'Drone flight permits for the gate area have been authorized by Site Security.')
    ]
    cursor.executemany("INSERT INTO comments (request_id, user_id, message) VALUES (?, ?, ?)", comments)

    # Seed Notifications
    notifications = [
        (1, req1_id, 'REQUEST_APPROVED', 'Conference Room Booking Approved', 'Your booking for Ganga on ' + today_str + ' (10:00 - 11:30) has been approved by Admin.', 0),
        (2, req2_id, 'REQUEST_IN_PROGRESS', 'Pantry Service In Progress', 'Admin team is now preparing refreshments for Statutory Audit Committee.', 0),
        (3, req3_id, 'REQUEST_SUBMITTED', 'Flag Off Request Under Review', 'Your ceremony request FO-2026-000001 has been received and is being reviewed by Vikram Malhotra.', 0),
        (4, req1_id, 'TASK_ASSIGNED', 'New Admin Task Assigned', 'You have been assigned to coordinate VC and amenities for CR-2026-000001.', 1)
    ]
    cursor.executemany("""
    INSERT INTO notifications (user_id, request_id, notification_type, title, message, is_read)
    VALUES (?, ?, ?, ?, ?, ?)
    """, notifications)

    # Seed Audit Logs
    audit_entries = [
        (1, req1_id, 'CREATE_REQUEST', None, 'SUBMITTED', 'Employee created new Conference Room booking CR-2026-000001', '127.0.0.1'),
        (6, req1_id, 'APPROVE_REQUEST', 'SUBMITTED', 'APPROVED', 'Admin Manager approved booking after room availability verification', '127.0.0.1'),
        (6, req1_id, 'ASSIGN_TASK', None, 'ASSIGNED', 'Assigned preparation tasks to Ananya Roy', '127.0.0.1'),
        (2, req2_id, 'CREATE_REQUEST', None, 'SUBMITTED', 'Pantry request PAN-2026-000001 submitted', '127.0.0.1'),
        (4, req2_id, 'STATUS_UPDATE', 'SUBMITTED', 'IN_PROGRESS', 'Admin Executive started pantry preparation', '127.0.0.1'),
        (3, req3_id, 'CREATE_REQUEST', None, 'SUBMITTED', 'Flag Off ceremony request FO-2026-000001 submitted', '127.0.0.1')
    ]
    cursor.executemany("""
    INSERT INTO audit_logs (user_id, request_id, action, old_value, new_value, remarks, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    """, audit_entries)

    # Seed Sample Attachments
    attachments = [
        (req1_id, 'Q3_Architecture_Agenda.pdf', '1.4 MB', 'application/pdf', 1),
        (req3_id, 'FlagOff_Vehicle_Layout_Plan.png', '2.8 MB', 'image/png', 3)
    ]
    cursor.executemany("""
    INSERT INTO attachments (request_id, file_name, file_size, file_type, uploaded_by_id)
    VALUES (?, ?, ?, ?, ?)
    """, attachments)

    # Check and migrate existing FO-2026-000009 if present
    cursor.execute("SELECT id, status, meeting_title, location, request_date FROM requests WHERE request_number = 'FO-2026-000009'")
    fo_existing = cursor.fetchone()
    if fo_existing:
        fo_id = fo_existing['id']
        cursor.execute("SELECT COUNT(*) as cnt FROM request_revisions WHERE request_id = ?", (fo_id,))
        if cursor.fetchone()['cnt'] == 0:
            cursor.execute("UPDATE requests SET status = 'RE_SUBMITTED' WHERE id = ?", (fo_id,))
            diffs = [
                {"field": "Flag Off Location", "old": "Flag off near Fountain", "new": fo_existing['location'] or "AIT2"},
                {"field": "Ceremony Title", "old": "Flag Off Ceremony", "new": fo_existing['meeting_title'] or "444"},
                {"field": "Event Date", "old": "2026-08-21", "new": fo_existing['request_date'] or "2026-08-22"}
            ]
            cursor.execute("""
            INSERT INTO request_revisions (request_id, revision_number, changed_by_id, previous_data, new_data, diff_summary)
            VALUES (?, 1, 1, ?, ?, ?)
            """, (fo_id, json.dumps({'location': 'Flag off near Fountain'}), json.dumps({'location': fo_existing['location']}), json.dumps(diffs)))

    conn.commit()

if __name__ == '__main__':
    print(f"Initializing database at: {DB_FILE}")
    init_db()
    print("Database initialized and pre-seeded successfully.")


def seed_odc_packages(conn):
    cursor = conn.cursor()
    cursor.execute("SELECT COUNT(*) FROM odc_packages")
    if cursor.fetchone()[0] == 0:
        packages = [
            (
                'OPTION_1', 'Option 1', 'Option 1: Premium Non-Veg & Veg Banquet', 'Non-Veg & Veg Banquet', 'MIXED', 1650.0,
                'Veg Manchow Soup', 'Russian Salad & Pasta Salad', 'Papad, Pickle',
                'Chicken Tikka, Fish Finger', 'Hara Bhara Kebab, Corn Cheese Balls',
                'Butter Chicken', 'Mix Veg Jalfrezi, Paneer Butter Masala',
                'Jeera Rice & Dal Tadka', 'Chapati & Tawa Paratha', 'Brownie + Vanilla Ice Cream'
            ),
            (
                'OPTION_2', 'Option 2', 'Option 2: Executive Non-Veg & Veg Spread', 'Non-Veg & Veg Spread', 'MIXED', 1250.0,
                'Lemon Coriander Soup', 'Green Salad, Aloo Papdi', 'Curd Rice + Papad, Pickle',
                '—', '—',
                'Chicken Tikka Masala', 'Veg Kolhapuri, Paneer Tikka Masala',
                'Veg Pulao & Dal Tadka', 'Chapati & Tawa Paratha', 'Moong Dal Halwa'
            ),
            (
                'OPTION_3', 'Option 3', 'Option 3: Classic Vegetarian Feast', 'Pure Vegetarian', 'VEG', 1050.0,
                'Sweet Corn Soup', 'Tandoori Salad', 'Curd + Papad, Pickle',
                '—', '—',
                '—', 'Veg Jalfrezi, Palak Paneer',
                'Jeera Rice & Dal Tadka', 'Chapati & Tawa Paratha', 'Gulab Jamun'
            )
        ]
        cursor.executemany("""
        INSERT INTO odc_packages (
            package_key, name, short_name, tag_badge, food_type, rate_per_plate,
            soup, salad, curd_accompaniments, non_veg_starter, veg_starter,
            non_veg_main, veg_main, rice_dal, bread, dessert
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, packages)
        conn.commit()


def seed_stationery_master(conn):
    cursor = conn.cursor()
    cursor.execute("SELECT COUNT(*) FROM stationery_item_master")
    if cursor.fetchone()[0] > 0:
        return

    items = [
        ('STN-PAP-01', 'A4 Copier Paper (75 GSM)', 'Paper Products', 'Ream', 280.0),
        ('STN-PAP-02', 'A3 Copier Paper (75 GSM)', 'Paper Products', 'Ream', 550.0),
        ('STN-PEN-01', 'Ball Pen – Blue (0.7mm)', 'Writing Instruments', 'Nos.', 10.0),
        ('STN-PEN-02', 'Ball Pen – Black (0.7mm)', 'Writing Instruments', 'Nos.', 10.0),
        ('STN-PEN-03', 'Ball Pen – Red (0.7mm)', 'Writing Instruments', 'Nos.', 10.0),
        ('STN-PEN-04', 'Executive Gel Pen – Blue', 'Writing Instruments', 'Nos.', 25.0),
        ('STN-MRK-01', 'Permanent Marker – Black', 'Writing Instruments', 'Nos.', 35.0),
        ('STN-MRK-02', 'Whiteboard Marker – Blue', 'Writing Instruments', 'Nos.', 30.0),
        ('STN-MRK-03', 'Fluorescent Highlighters (Pack of 5)', 'Writing Instruments', 'Packet', 150.0),
        ('STN-DESK-01', 'Desktop Stapler (Medium 24/6)', 'Desk Accessories', 'Nos.', 120.0),
        ('STN-DESK-02', 'Stapler Pins 24/6 (Box of 1000)', 'Desk Accessories', 'Box', 25.0),
        ('STN-DESK-03', 'Paper Clips Vinyl Coated (Pack of 100)', 'Desk Accessories', 'Box', 30.0),
        ('STN-DESK-04', 'Office Scissors (8-inch Stainless)', 'Desk Accessories', 'Nos.', 60.0),
        ('STN-DESK-05', 'Glue Stick Strong (15g)', 'Desk Accessories', 'Nos.', 35.0),
        ('STN-DESK-06', 'Correction Tape / Whitener (5mm x 6m)', 'Desk Accessories', 'Nos.', 45.0),
        ('STN-NOT-01', 'Sticky Notes Pad (3x3 inch Yellow)', 'Paper Products', 'Packet', 45.0),
        ('STN-NOT-02', 'Executive Spiral Notebook (A5 Ruled)', 'Paper Products', 'Nos.', 75.0),
        ('STN-FIL-01', 'Document Folder (L-Shape Transparent)', 'Filing & Storage', 'Nos.', 15.0),
        ('STN-FIL-02', 'Lever Arch Box File (Index Spine)', 'Filing & Storage', 'Nos.', 85.0),
        ('STN-ELE-01', 'Electronic Desktop Calculator (12-Digit)', 'Office Equipment', 'Nos.', 250.0)
    ]

    cursor.executemany("""
    INSERT INTO stationery_item_master (item_code, item_name, category, uom, rate_per_uom, is_active)
    VALUES (?, ?, ?, ?, ?, 1)
    """, items)
    conn.commit()

# =========================================================================
# User & Role Access Management
# =========================================================================

# Role hierarchy, highest first. Used to order role lists and user lists.
ROLE_RANK_SQL = """CASE r.name
        WHEN 'SUPER_ADMIN' THEN 1
        WHEN 'ADMIN_EXECUTIVE' THEN 2
        WHEN 'ADMIN_MANAGER' THEN 3
        WHEN 'ADMIN_SUPERVISOR' THEN 4
        WHEN 'DEPARTMENT_HEAD' THEN 5
        ELSE 6 END"""


def get_all_users(conn, include_inactive=False):
    cursor = conn.cursor()
    where_clause = "WHERE u.is_deleted = 0" if include_inactive else "WHERE u.is_deleted = 0 AND u.is_active = 1"
    cursor.execute(f"""
    SELECT u.id, u.employee_id, u.name, u.email, u.department_id, u.designation,
           u.role_id, u.avatar_url, u.is_active, u.created_at,
           CASE WHEN u.password_hash IS NOT NULL AND u.password_hash != '' THEN 1 ELSE 0 END AS has_local_password,
           r.name as role_name, r.display_name as role_display_name, r.description as role_description,
           d.department_name, d.department_code
    FROM users u
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN departments d ON u.department_id = d.id
    {where_clause}
    ORDER BY {ROLE_RANK_SQL}, u.name ASC
    """)
    return [dict(r) for r in cursor.fetchall()]


def get_user_by_id(conn, user_id):
    cursor = conn.cursor()
    cursor.execute("""
    SELECT u.id, u.employee_id, u.name, u.email, u.department_id, u.designation,
           u.role_id, u.avatar_url, u.is_active, u.created_at,
           r.name as role_name, r.display_name as role_display_name, r.description as role_description,
           d.department_name, d.department_code
    FROM users u
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN departments d ON u.department_id = d.id
    WHERE u.id = ?
    """, (user_id,))
    row = cursor.fetchone()
    return dict(row) if row else None


def create_user_with_role(conn, employee_id, name, email, department_id=1, designation="Staff", role_id=1):
    """Creates a new user. Role defaults to 1 (EMPLOYEE) for all users."""
    cursor = conn.cursor()
    # Default to EMPLOYEE role if not given or invalid
    if not role_id:
        role_id = 1
    avatar = (employee_id[:2] if employee_id else "EM").upper()
    cursor.execute("""
    INSERT INTO users (employee_id, name, email, department_id, designation, role_id, avatar_url, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    """, (employee_id, name, email, department_id or 1, designation or "Staff", role_id, avatar))
    conn.commit()
    new_id = cursor.lastrowid
    return get_user_by_id(conn, new_id)


def ensure_bootstrap_admin(conn):
    """First-start Super Admin with a local password, for people who have no domain login.

    BOOTSTRAP_ADMIN_PS + BOOTSTRAP_ADMIN_PASSWORD (and optionally BOOTSTRAP_ADMIN_NAME). The account is created
    once; afterwards the password can be changed in User Management and is never reset by a restart.
    Returns a short message for the start-up log, or None when nothing is configured.
    """
    from portal import passwords
    ps = os.environ.get('BOOTSTRAP_ADMIN_PS', '').strip().upper()
    password = os.environ.get('BOOTSTRAP_ADMIN_PASSWORD', '')
    if not ps or not password:
        return None
    problem = passwords.validate(password)
    if problem:
        return 'Bootstrap admin %s not created: %s' % (ps, problem)
    role = conn.execute("SELECT id FROM roles WHERE name = 'SUPER_ADMIN'").fetchone()
    if not role:
        return None
    row = conn.execute("SELECT id, password_hash FROM users WHERE UPPER(employee_id) = ?", (ps,)).fetchone()
    if row is None:
        user = create_user_with_role(conn, ps, os.environ.get('BOOTSTRAP_ADMIN_NAME') or 'Super Administrator',
                                     '%s@pending.local' % ps.lower(), 1, 'Super Administrator', role['id'])
        set_user_password(conn, user['id'], password)
        return 'Bootstrap Super Admin %s created.' % ps
    if not row['password_hash']:
        set_user_password(conn, row['id'], password)
        conn.execute("UPDATE users SET role_id = ?, is_active = 1 WHERE id = ?", (role['id'], row['id']))
        conn.commit()
        return 'Bootstrap Super Admin %s: local password set.' % ps
    return None


def update_user_details(conn, user_id, name=None, department_id=None, designation=None, role_id=None, is_active=None):
    """Updates user attributes and role access."""
    user = get_user_by_id(conn, user_id)
    if not user:
        return None

    new_name = name if name is not None else user['name']
    new_dept = department_id if department_id is not None else user['department_id']
    new_desig = designation if designation is not None else user['designation']
    new_role = role_id if role_id is not None else user['role_id']
    new_active = is_active if is_active is not None else user['is_active']

    cursor = conn.cursor()
    cursor.execute("""
    UPDATE users
    SET name = ?, department_id = ?, designation = ?, role_id = ?, is_active = ?
    WHERE id = ?
    """, (new_name, new_dept, new_desig, new_role, new_active, user_id))
    conn.commit()
    return get_user_by_id(conn, user_id)


def update_user_role(conn, user_id, role_id):
    """Quick role reassignment for a user."""
    cursor = conn.cursor()
    cursor.execute("""
    UPDATE users
    SET role_id = ?
    WHERE id = ?
    """, (role_id, user_id))
    conn.commit()
    return get_user_by_id(conn, user_id)


def toggle_user_active_status(conn, user_id, is_active):
    cursor = conn.cursor()
    cursor.execute("""
    UPDATE users
    SET is_active = ?
    WHERE id = ?
    """, (1 if is_active else 0, user_id))
    conn.commit()
    return get_user_by_id(conn, user_id)


def delete_user(conn, user_id):
    """Delete a user.

    A user nothing refers to is removed outright. A user with history
    (requests, audit entries, ...) is archived instead: flagged deleted, made
    inactive, and their PS number / email are freed so the PS number can be
    registered again. Returns 'deleted' or 'archived'.
    """
    cursor = conn.cursor()
    try:
        cursor.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
        return 'deleted'
    except sqlite3.IntegrityError:
        conn.rollback()
    cursor.execute("""
    UPDATE users
    SET is_deleted = 1,
        is_active = 0,
        employee_id = employee_id || '~deleted~' || id,
        email = email || '~deleted~' || id
    WHERE id = ?
    """, (user_id,))
    conn.commit()
    return 'archived'


def set_user_password(conn, user_id, password):
    """Store a (hashed) local password for a user."""
    from portal import passwords
    conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (passwords.hash_password(password), user_id))
    conn.commit()
