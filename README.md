# HMS: white-label clinic platform

HMS gives each clinic a **public website** and a **staff dashboard**, run from one deployment. It's built with **Node.js (Express) + MongoDB** on the server and **React (Vite)** in the browser.

- **Super Admin** (the platform owner, exactly one): its own login (`/super-admin/login`) and panel (`/super-admin/dashboard`). It can:
  - create, edit, suspend, activate and delete clinics
  - add, disable and reset Clinic Admins
  - switch modules on or off for each clinic
  - see platform-wide stats

  It never sees clinic patient data.
- **Clinic Admin**: logs in at `/login` on the clinic's address and lands on `/dashboard`. It manages one clinic: branding, settings, staff and roles, doctors, services and daily work.
- **Staff roles** (Doctor, Receptionist, Lab technician, Pharmacist, Nurse, Accountant) use the same clinic login. They get a simpler "My day" layout showing only what their role's permissions allow.

Each clinic's data is fully separate (see [How clinics are kept apart](#how-clinics-are-kept-apart)).

```
hms/
  server/src/
    models/          index.js (records), clinic.js (Clinic, ClinicSettings, Asset), settings-defaults.js
    tenancy/         resolve.js (address → clinic), scoped.js (clinic-scoped data layer: req.db)
    middleware/      sessions, roles, requireClinic / requireSuperAdmin / requireModule
    routes/          platform.js (Super Admin), settings.js, assets.js, public.js (website), portal.js (patient portal),
                     lab, billing, stock (pharmacy + inventory), ipd, radiology, ot (theatre + ER), accounts, notifications
    services/        images.js (upload checks), storage.js, theme.js, site.js, seo.js, slots, reports…
    seed.js          Super Admin + two sample clinics
    seed-modules.js  sample lab, billing, pharmacy, wards, radiology, theatre, ER and accounts data (City Care)
    reminders.js     daily appointment reminders (npm run reminders)
    migrate-multiclinic.js   one-time move from the single-clinic version
  server/test/       unit tests (tenancy, branding, slots, reports, modules) and API tests (api.test.js)
  web/src/
    site/            the public clinic website (/)
    pages/, features/  the clinic dashboard (/login, /dashboard), including Settings and Staff & roles
    platform/        the Super Admin panel (/super-admin)
    theme/           applies clinic colours, light/dark mode, favicon and currency
```

## Addresses

| Address | What it shows |
|---|---|
| `citycare.yourdomain.com/` | City Care's website |
| `citycare.yourdomain.com/login` → `/dashboard` | City Care's sign-in and dashboard |
| `www.citycare.pk/` (own domain) | the same website, on the clinic's own domain |
| `yourdomain.com/super-admin/login` → `/super-admin/dashboard` | the Super Admin panel |

The server finds the clinic from the address: a subdomain of `PLATFORM_DOMAIN`, or a clinic's own domain. All branding and settings are loaded from the database for that clinic; nothing is hard-coded. Missing settings fall back to sensible defaults (PKR, Asia/Karachi, the default colours, and so on).

## Quick start (one command)

```bash
cd hms
npm run dev
```

This installs packages on the first run and creates `server/.env` if it's missing. If MongoDB isn't running, it starts a local development database for you; the first time, it downloads MongoDB, which takes about a minute. It then adds the Super Admin and the sample clinics, and starts the API and the website together. It prints the addresses and sign-ins when it's ready, and Ctrl+C stops everything.

## Run it locally

You need **Node.js 20.6+** and **MongoDB 6+** running, either locally (`mongod`, or Docker: `docker run -d -p 27017:27017 mongo:7`) or on MongoDB Atlas.

Use two terminals: the API must be running before the web app can load anything.

```bash
# Terminal 1: API (port 4000)
cd server
cp .env.example .env
#   Fill in at least these lines in .env:
#   JWT_SECRET=<32+ random characters>   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
#   SUPER_ADMIN_PASSWORD=<12+ characters>
#   SEED_ADMIN_PASSWORD=<10+ characters>  (password for the sample clinic admins)
#   MONGODB_URI=...                       (default: mongodb://127.0.0.1:27017/hms)
npm install
npm run seed -- --reset   # Super Admin + 2 sample clinics with data
npm run dev               # keep this running; it should print "HMS API listening on http://localhost:4000"

# Terminal 2: web (port 5173)
cd web
npm install
npm run dev
```

Then open:
- http://localhost:5173/super-admin/login: the Super Admin panel (`SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`)
- http://citycare.localhost:5173/: City Care's website
- http://citycare.localhost:5173/login: City Care's dashboard (`admin@citycare.example` / your `SEED_ADMIN_PASSWORD`; staff such as kashif@, imran@, nadia@ and usman@citycare.example use `ChangeMe-2026!`)
- http://smiledental.localhost:5173/: Smile Dental's website, with `/login` for its dashboard (`admin@smiledental.example`)

`PLATFORM_DOMAIN=localhost` makes these clinic subdomains work with no DNS setup. While `ALLOW_CLINIC_OVERRIDE` is on (the development default), `?clinic=<slug>` also picks a clinic.

### Troubleshooting
| What you see | Cause and fix |
|---|---|
| Vite prints `http proxy error: /api/... ECONNREFUSED`, or the page says "The API server isn't running" | The API in terminal 1 isn't running. Start `npm run dev` in `server/` and read its output. |
| The API prints `Invalid environment configuration` and stops | A value in `.env` is wrong (the message names it): for example `JWT_SECRET` shorter than 32 characters, or a malformed email. Empty lines are fine. |
| The API prints a MongoDB connection error and stops | MongoDB isn't running or `MONGODB_URI` is wrong. |
| `npm run seed` says to set `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` | Fill them in `.env` (password 12+ characters). |
| The website at `localhost:5173` shows the HMS page instead of a clinic | That's the platform address. Open `citycare.localhost:5173`, or add `?clinic=citycare`. |

## Moving from the single-clinic version

```bash
mongodump --uri "$MONGODB_URI"     # back up first
MIGRATE_CLINIC_NAME="City Care Clinic" MIGRATE_CLINIC_SLUG=citycare npm run migrate
npm run seed -- --admin            # creates the Super Admin
```

The migration creates a clinic, stamps every existing record with it, carries booking numbers over, and swaps the old platform-wide `ref` index for one unique per clinic. Running it a second time changes nothing.

## Production

1. **DNS:** add a wildcard record `*.yourdomain.com`, plus `yourdomain.com`, pointing at the server. Each clinic that uses its own domain adds a CNAME to `<slug>.yourdomain.com`.
2. **HTTPS for every clinic:** with Caddy, on-demand TLS issues certificates automatically. It only does this for addresses the platform knows, which it checks through `/api/domain-check`:
   ```
   { on_demand_tls { ask http://localhost:4000/api/domain-check } }
   https:// { tls { on_demand } reverse_proxy localhost:4000 }
   ```
3. **App:**
   ```bash
   cd web && npm run build
   cd ../server && NODE_ENV=production WEB_DIST=../web/dist PLATFORM_DOMAIN=yourdomain.com npm start
   npm run seed -- --admin   # once: creates the Super Admin
   ```
   When `WEB_DIST` is set, the API serves the React app. Each clinic's page title, meta description, Open Graph tags, favicon and `lang` are placed into the HTML on the server, so search engines and link previews see them. Clinic dashboards are marked `noindex`.
4. **Images** are stored in MongoDB by default, so you have one less service to run. To use S3 or Cloudinary, replace `saveAsset`/`readAsset` in `services/storage.js`.

## How clinics are kept apart

- Every clinic record (users, doctors, services, patients, appointments, messages, activity, images) carries a `clinic` id.
- Clinic routes never import these models directly. They use **`req.db`**, a scoped data layer (`tenancy/scoped.js`) that adds `clinic = <signed-in clinic>`:
  - to every find, count, `distinct` and `exists`;
  - to every aggregate, as a leading `$match`;
  - to every create.
  It also removes any attempt to change a record's clinic. A request for another clinic's id finds nothing and gets a 404.
- A test (`test/tenancy.test.js`) fails if a clinic route imports a clinic model directly.
- IDs sent in request bodies are looked up through `req.db`: a doctor, patient or service from another clinic can't be booked or attached to a doctor.
- An account signs in only on its own clinic's address. A suspended clinic is signed out and its website shows "temporarily unavailable".
- **Two portals, two cookies:** `hms_platform` for the Super Admin and `hms_session` for clinic accounts.
  - Clinic accounts get 403 on every `/api/super-admin/*` route; in the browser they're sent back to `/dashboard` with a message.
  - The Super Admin has no access to clinic routes.
- **Changed IDs:** another clinic's ID in a URL gets **403** and is written to the audit log.
- **Tokens:** they carry role and clinic id, but both are checked against the database on every request.
  - A changed role ends the session.
  - So does a password change or reset (`passwordChangedAt`).
  - A temporary password must be changed before anything else works.
- **Deleting a clinic never destroys medical records.** The clinic is closed and hidden, its accounts are disabled, and its address is freed. `npm run purge-clinic -- <id> --confirm <old-slug>` removes the data after your retention period.

## Phase 2: patients, OPD and consultations

| Screen | Who | What it does |
|---|---|---|
| **Patients** | reception, doctors, nurses, admins | Register with MR number (automatic), CNIC, father/husband name, date of birth or age, blood group, emergency contact, allergies and long-term conditions. Search by name, phone, CNIC or MR number. |
| **Patient record** (`/dashboard/patients/:id`) | anyone with `patients.view` | Alerts in red, visits, consultations and prescriptions (`emr.view` only), payments (`billing.view` only), documents (PDF/photo, private), details, photo, printable **patient card with QR**, remove a duplicate (kept for audit). |
| **OPD queue** (`/dashboard/opd`) | desk, nurses, doctors | Today by doctor and status. Check in → token; walk-ins get the next token without taking a booking slot; nurses record vitals; doctors see only **My queue** and press **Call next patient**. Refreshes every 20 s. |
| **Waiting-room screen** (`/dashboard/opd/display`) | open on a TV signed in as staff | Token numbers and first names only. |
| **Consultation** (`/dashboard/consult/:appointmentId`) | doctors (`emr.create`) | Vitals with BMI, complaint, history, examination, ICD-10 diagnosis, tests advised, e-prescription with Urdu instructions filled in from the dose, allergy warnings, templates, “repeat last prescription”, follow-up date. Autosaves a draft; **Sign & complete** numbers the prescription (RX-…), completes the visit and locks the record. Print on the clinic letterhead (A4) or send on WhatsApp. |
| **Doctors → Leave** | `doctors.edit` | Days off block online bookings, desk bookings and walk-ins. |
| **Staff → doctor profile** | clinic admin | Links a Doctor login to its doctor profile. |

## Phases 3–8: departments, money and the patient portal

Each module can be switched on or off per clinic by the Super Admin. The four **optional** modules (patient portal, radiology, OT & emergency, accounts & HR) start **off**. Every screen and printout uses the clinic's own branding.

| Module (menu) | Who | What it does |
|---|---|---|
| **Laboratory** (`/lab`) | lab, doctors, reception | Test menu with reference ranges (16 standard tests in one click). Orders come from the consultation, the patient record, the ward or the desk. Collect the sample, enter results (High/Low/Abnormal flagged as you type), verify, then print the A4 report with a QR code. The QR opens a public check page that shows no results. Outpatient orders are billed at once; inpatient orders are charged to the stay. |
| **Billing** (`/billing`) | reception, accountant | One bill can combine visits, lab, imaging, pharmacy, rooms and procedures. Discounts need a reason. Part payments, receipts, panels (insurance/company with a discount %), advance deposits. Refunds and voids are for accountants and admins only. Each cashier opens a cash drawer and closes it with a count; the screen shows any shortfall. |
| **Pharmacy** / **Inventory** (`/pharmacy`, `/inventory`) | pharmacist, ward staff | Catalogue, batches and expiry dates, supplier receipts (GRN). Stock goes out first-expiry-first and can never go negative, even with two counters selling at once. Queue of signed prescriptions, counter sales, returns with refunds; issues to departments; low-stock and expiry alerts. |
| **Wards & admissions** (`/ipd`) | nurses, doctors, reception | Bed board and admitting with a deposit. Vitals chart, doctor and nursing notes, medicine orders and a dose-by-dose record (MAR), charges. Transfers add the room charge. Discharge summary printed on the letterhead, and one final bill. |
| **Radiology** (`/radiology`) | radiology/lab staff, doctors | Exam list and prices, orders, scheduling, images (private), and a report with findings and impression. Signing locks the report and tells the patient. Printed report with a QR check. |
| **Operation theatre** (`/ot`) | doctors, nurses | Weekly theatre list. Clashes (same theatre or same surgeon) are refused. Safety checklist: consent, site marked and allergies checked are required before **Start**. Operation notes; the fee is billed or charged to the stay. |
| **Emergency** (`/emergency`) | ER staff | Triage 1–5 board (most urgent first, refreshes every minute). Unknown patients can be registered later. Notes, doctor assignment, outcome (discharged, admitted, referred, LAMA, expired), fee. |
| **Accounts & HR** (`/accounts`) | accountant, admin | Expenses, staff records, daily attendance, monthly payroll (absent day = 1/30 of basic; paying freezes the month and books one Salaries expense), and a cash-based profit & loss. |
| **Department report** (`/reports/departments`) | `reports.view` | For any date range: billed by department, money received by method, lab volume, abnormal results and turnaround, pharmacy sales and stock value, bed occupancy and average stay. |
| **Messages sent** (`/notifications`) | reception, admin | Log of every WhatsApp/SMS to patients, with resend and "send tomorrow's reminders". Sign-in codes are never stored. |
| **Needs attention** (Overview) | each role sees its own | Expired or low stock, urgent lab orders, reports to verify, beds to free, unpaid bills, failed messages. |
| **Patient portal** (`/portal` on the clinic website) | patients | Sign in with mobile number + 6-digit code (one use, 10 minutes, locked after 5 wrong tries). Shows appointments, prescriptions, **verified** lab results and bills for everyone registered on that number at this clinic. Read-only. |

### WhatsApp / SMS messages

Set `NOTIFY_WEBHOOK_URL` (and optionally `NOTIFY_WEBHOOK_TOKEN`) to your gateway. HMS POSTs `{ channel, to, body, clinic }` with a Bearer token. Without it, messages are recorded as "not sent: no gateway", so nothing is lost and they can be resent later. Messages go out when a booking is confirmed, a lab or imaging report is ready, a patient is discharged, and for portal sign-in codes. Patients who did not agree to messages are skipped (sign-in codes excepted).

Appointment reminders: run `npm run reminders` once a day (for example from cron at 6 pm). It sends one reminder for each confirmed appointment tomorrow, for every active clinic. Running it twice sends nothing new.

## Roles and permissions

Permissions are `<module>.<view|create|edit|delete>` (`server/src/auth/permissions.js`).
- **Clinic Admin** always has every permission for its clinic.
- **The other roles** start from sensible defaults, which each clinic can change in **Staff & roles → Roles & permissions**.
- **Modules the Super Admin switches off** remove their permissions for everyone in that clinic.

Adding a role later is one entry in `CLINIC_ROLES`, plus its default list.

## Clinic settings (Settings page, clinic admins)

| Tab | What it holds |
|---|---|
| Profile | name, tagline, description, doctor/owner name and qualifications |
| Branding | logo and favicon (with preview); primary, secondary and accent colours, with a live preview and readability warnings; light/dark/system mode; receipt header, footer, logo and signature |
| Contact | WhatsApp (adds a floating "Chat on WhatsApp" button using wa.me), phone numbers, email, address, Google Maps (checked links only), Facebook/Instagram/TikTok/YouTube |
| Operations | opening hours, holidays (no bookings on those days), default appointment length, online booking on/off, plus Regional: currency, time zone, language |
| Website | subdomain, own domain, banner image/heading/text, show prices, SEO title and description with a search-result preview |
| Modules | read-only list of the modules the Super Admin has switched on for the clinic |

Each tab saves separately and is validated on the server. Colours apply to the website and the dashboard at the same time. Doctors' photos are added in **Doctors & services**.

**Image uploads** are checked by the file's own bytes, not its name: PNG, JPEG and WebP, plus ICO for favicons. SVG is refused because it can carry scripts. Size limits are 1 MB for a logo, 200 KB for a favicon, 3 MB for a banner, 1 MB for a doctor photo and 300 KB for a signature. Images are served with `nosniff` and a locked-down CSP.

**Modules** are switched per clinic by the Super Admin. A module that is off is hidden from menus and its API returns 403; with billing off, for example, payments can't be recorded. The later-phase modules (EMR, lab, pharmacy, IPD…) can already be switched on or off, but their screens arrive in later phases.

**Regional:** the time zone sets each clinic's "today", free booking times and reports. The currency is used for fees, the dashboard, reports and CSV exports. The language sets the page language; **Urdu translations are not included yet**.

## Super Admin API (`/api/super-admin`, super admin session only)

Sign-in: `POST /api/super-admin/auth/login`, `/logout`, `GET /me`, `POST /password`.


| | |
|---|---|
| `GET /overview` | counts across the platform |
| `GET /clinics?q&status` | clinics with patients, appointments and last sign-in |
| `POST /clinics` | create a clinic (name, slug, optional domain) and its first admin; returns a one-time temporary password |
| `GET /clinics/:id` · `PATCH /clinics/:id` | details, accounts and recent activity · edit name, subdomain and domain |
| `POST /clinics/:id/status` | `{ status: active or suspended, reason }` |
| `DELETE /clinics/:id` | `{ confirm: <slug> }`; closes the clinic (records kept) |
| `POST /clinics/:id/users/:userId/reset-password` | temporary password, shown once |
| `POST /clinics/:id/admins` · `PATCH /clinics/:id/users/:userId` | add a Clinic Admin · disable or enable an account |
| `PUT /clinics/:id/modules` | switch modules on or off for the clinic |
| `GET /activity` | platform log |

Clinic endpoints are the same as before (appointments, schedule, patients, doctors, treatments, messages, reports, activity, staff, search), now always limited to the signed-in clinic. Other new endpoints:

- `GET/PUT /api/settings/:section` and `POST/DELETE /api/settings/images/:kind`
- `POST /api/doctors/:id/photo`
- `GET /api/assets/:id`
- `GET /api/public/site`: everything the website shows
- `GET /api/domain-check`

## Security notes

- Sessions are an httpOnly cookie. Changes require the `X-HMS-Client` header (CSRF), and CORS is limited to your origins and clinic subdomains.
- Passwords use bcrypt. Login responses are the same and take the same time whether or not the email exists. Sign-in and public forms are rate-limited, and the public forms have a honeypot field.
- Platform-wide email uniqueness means one sign-in per person. There is only one Super Admin: no screen or API endpoint can create another.
- Helmet CSP only allows Google Maps frames and Google Fonts.

## Tests

```bash
cd server
npm test           # 108 tests: unit + API integration (in-memory MongoDB via mongodb-memory-server)
npm run test:api   # only the API integration tests
```

See `QA_TESTING_REPORT.md` for the full QA review, the issues found and fixed, and what's needed before production. The database design for every planned module is in `docs/schema.md`.
