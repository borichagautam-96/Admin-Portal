# Security Notes (for reviewers and penetration testers)

Application: Corporate Admin Services Portal (Python standard-library HTTP server, SQLite, vanilla JS).
This document lists the security controls, where each one lives, and how it is tested.
Run the whole security suite with `python tests/run_all.py`.

## Authentication and sessions

| Control | Where | Test |
| :--- | :--- | :--- |
| PS number + domain password verified by LDAP bind; a domain-verified person gets an Employee account automatically (switch off with `AUTO_CREATE_DOMAIN_USERS=false`); deactivated accounts stay blocked | `ad_auth.py` | `test_ldap_login.py` |
| LDAP password only over an encrypted channel (StartTLS or `ldaps://`), certificate validated, fails closed | `ad_auth._open_connection` | `test_security.py::test_ldap_refuses_to_send_the_password_unencrypted` |
| Development mode (no password check) is loopback-only | `server.run_server` | `test_security.py::test_dev_mode_binds_to_loopback` |
| Failed-login throttling: per PS+address, per PS, and per address (spraying) with audit trail | `server._login_throttled` | `test_login_throttling`, `test_password_spraying_across_accounts_is_throttled`, `test_failed_logins_are_audited` |
| Local fallback password: PBKDF2-SHA256, 600 000 iterations, salted, constant-time compare; policy (8+, upper/lower/digit, common list); equal cost for unknown users | `passwords.py`, `ad_auth._local_fallback` | `test_password_policy_and_hashing`, `test_local_fallback_costs_the_same_for_unknown_and_known_users` |
| Server-side sessions, 256-bit random token, `HttpOnly`, `SameSite=Strict`, `Secure` over HTTPS, idle (60 min) and absolute (12 h) expiry, new session on every login, destroyed on logout | `server._begin_request` / `_start_login_session` | `test_session_cookie_flags_and_logout`, `test_new_session_on_every_login` |
| No persona switching / impersonation endpoint | removed | `test_persona_switching_is_gone` |

## Authorisation

| Control | Test |
| :--- | :--- |
| Nothing is readable without a session except `/api/auth/*` | `test_anonymous_cannot_read_anything` |
| Employees see and change only their own requests / stationery requirements (IDOR) | `test_employee_cannot_touch_another_employees_request`, `test_stationery_workflow_rights` |
| Approve / reject / assign / complete / priority are staff-only; the owner may only cancel | `test_owner_can_cancel_own_request_but_not_approve_it` |
| Reports, audit log, mail settings and logs, tally exports, master data, tasks are staff-only | `test_staff_only_endpoints_refuse_employees` |
| Calendar and room timetable hide other people's meeting details from employees | `test_calendar_hides_other_peoples_meeting_details`, `test_room_timetable_masks_other_peoples_bookings_for_employees` |
| Employees get a minimal user directory (no email / role / hash) | `test_employee_user_directory_is_minimal` |
| Notifications can only be read by their owner | `test_notifications_can_only_be_marked_by_their_owner` |
| Only staff may override a room double-booking | `test_double_booking_override_is_staff_only` |
| Role hierarchy in user management: nobody manages their own or a higher role; no self-promotion; managers cannot mint or edit Super Admins | `test_user_management_respects_the_role_hierarchy`, `test_super_admin_can_still_manage_everyone` |

## Injection and input handling

* **SQL injection:** every query is parameterised; the few `f"""` SQL strings only interpolate constants. `test_sql_injection_in_filters_returns_no_extra_data`.
* **Cross-site scripting:** every data interpolation in HTML templates goes through `esc()`; values placed in event handlers go through `jsArg()` (`portal/static/js/security.js`). Toasts use `textContent`. `scripts/output_encoding.py --check` (run by `tests/test_output_encoding.py`) fails the build if a new unescaped interpolation is added. The UI was also run with attack payloads stored in titles, project codes, remarks, room names, departments and designations: the old UI executed them, the current UI does not.
* **CSP:** `script-src 'self'` (no `unsafe-inline`, no `unsafe-eval`), no third-party hosts, `frame-ancestors 'none'`, `object-src 'none'`. Inline event handlers were replaced by `data-on*` attributes run by `portal/static/js/handlers.js`, a small parser with an allow-list (no `eval`). `style-src` still allows inline styles (the UI uses them heavily); this only affects CSS and is the one directive that is not fully strict.
* **CSRF:** per-session token required on every POST/PUT/DELETE, plus Origin/Referer check; login requires a same-site JSON request. `test_csrf_token_and_origin_are_enforced`, `test_login_refuses_cross_site_and_form_posts`.
* **Request limits:** 1 MB body, JSON depth/size/string limits, control characters stripped, numeric fields range-checked, content type enforced, socket timeout against slow clients, per-address rate limit. `test_malformed_and_oversized_bodies`, `test_invalid_values_are_rejected`.
* **E-mail:** recipients validated (no header injection), HTML body escaped, SMTP password never returned and only sent after STARTTLS. `test_email_*`, `test_mail_settings_*`.
* **CSV export:** cells starting with `= + - @` are neutralised (formula injection).

## Transport, headers and information disclosure

* Every response carries `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, COOP/CORP and `Cache-Control: no-store`; HSTS over HTTPS. No CORS headers; `OPTIONS`/`PATCH`/`TRACE` refused. `test_security_headers_on_every_response`, `test_no_cors_and_unusual_methods_refused`.
* Built-in TLS 1.2+ (`SSL_CERTFILE`/`SSL_KEYFILE`) or run behind an HTTPS reverse proxy (see `DEPLOYMENT_GUIDE.md`).
* Static files: no directory listing, no dotfiles, no traversal, Windows device names blocked. `test_static_directory_listing_and_traversal_blocked`.
* Errors are generic; stack traces and SQL errors stay in the server log. `test_errors_never_leak_internals`.
* Fonts are self-hosted; the page makes no third-party requests.
* Server banner does not reveal the Python version.
* Removing an attachment (`DELETE /api/attachments/<id>`) needs a login and the security token, is limited to the request's owner or an admin (an admin only, once the request is finished), deletes the stored file as well as the record, and is written to the audit trail. `tests/test_attachments.py`.
* Laptop & Mobile Forms (`device_forms.py`, `/api/device-forms`) follow the same rules as the rest of the API: login, CSRF and rate limiting come first; only the initiator can read or edit their own form (drafts and returned forms only); only a Department Head can approve, and only the one the initiator chose can decide a pending form (administrators and Super Admins cannot, and approving cannot be granted); a waiting form can be handed to another Department Head by its initiator, or by an administrator once the chosen one is deactivated or no longer a Department Head, and every hand-over is written to the form's history and notified; the registry, expiry report and Security Console need an admin role or an explicit grant; every field is whitelisted, trimmed and type-checked on the server. `tests/test_device_forms.py`.

## Residual items to know about

1. **Transport encryption is deployment-dependent.** With `SSL_CERTFILE` / `SSL_KEYFILE` set (or a proxy sending `X-Forwarded-Proto: https`) the session cookie is `Secure` and every response carries `Strict-Transport-Security`; a plain `http://` request on the HTTPS port is redirected to `https://`. Without TLS the portal serves plain HTTP, and then neither can apply (a browser ignores HSTS over HTTP and refuses a `Secure` cookie). `scripts/make_cert.py` makes a self-signed certificate for testing; production needs a certificate from the company CA. `tests/test_security.py`.
2. **`style-src 'unsafe-inline'`.** Inline `style=""` attributes remain. CSS injection is a much weaker primitive than script injection and output encoding prevents injecting markup in the first place.
3. **First-login account.** No default credentials ship with the source or the image. The first Super Admin is created from `BOOTSTRAP_ADMIN_PS` / `BOOTSTRAP_ADMIN_PASSWORD` that the operator supplies, or with `scripts/manage_users.py`.
4. **Local-password fallback** exists by design for when the domain controllers are unreachable. Passwords are hashed and policy-checked, and the fallback never overrides a domain rejection.
5. **SQLite** is a single file: protect it with file-system permissions and backups; it is not encrypted at rest.
6. **Session store is in memory:** sessions end when the process restarts (by design) and the portal is a single process.
