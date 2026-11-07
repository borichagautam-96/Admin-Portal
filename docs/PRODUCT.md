# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Employees of Larsen & Toubro who raise requests and bookings (conference rooms, pantry service, stationery, and similar), and the Admin Services (SSC) team who approve, schedule, fulfil, and report on them. Admin staff work in the portal all day; employees visit it briefly to submit or check a request.

## Product Purpose
Centralized administration portal for office services: conference room bookings, pantry service requests, stationery, project flag-off ceremonies, FAT, industrial visits, tasks, audit trail, reports, master data, and user management. Success is that requests are raised quickly, scheduling conflicts are caught, admins process work with few steps, and every action is traceable.

## Operating Context
On-premise deployment (Windows or Linux server, or Docker). Python standard-library backend (`portal/server.py`) with an embedded SQLite database and Active Directory login that falls back to an internal employee register. SMTP email alerts for IT AV setup and admin notifications. Excel report export. Role-based access.

## Capabilities and Constraints
- Frontend is plain HTML, CSS and vanilla ES6 JS served from `portal/static/`, with no build step and no Node.js. The redesign works within this unless the user decides otherwise.
- Modules: dashboard, conference, pantry, stationery, flag-off, FAT, industrial visit, requests, tasks, calendar, reports, audit, master data, user management, login.
- Light and dark themes exist (`data-theme`), with a collapsible sidebar that becomes a drawer on narrow screens. Keep these working.
- Existing scope decision: full visual redesign of the whole portal, with features, data, and behaviour unchanged.

## Brand Commitments
Larsen & Toubro identity. Keep the existing logo assets in `portal/static/assets/` (`lt_logo.png`, `lt_pes_logo.png`, `lt_symbol.png`) and the "SSC Admin Portal | Larsen & Toubro" naming.

## Evidence on Hand
Real UI and code only. No testimonials, metrics, or external proof exist and none should be invented.

## Product Principles
- Admins process volume: scanability and few clicks outrank decoration.
- Status and conflicts must be unmistakable (approved, pending, rejected, clashing bookings).
- Employees should finish a request without training.
- Every consequential action leaves an audit trail the UI makes visible.
- The look is corporate and L&T-appropriate, not generic admin-template.
