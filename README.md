# ELDERCARE — Cloud-Based Healthcare Management System

A real client–server system for an old-age home: a public HTTPS frontend
talks to a public HTTPS REST API (Node.js + Express), which is the only
thing that ever touches the central cloud MySQL database. No localStorage
database, no localhost dependency, no same-Wi-Fi requirement.

```
Caretaker phone ──┐
Doctor laptop ─────┼──► HTTPS frontend ──► HTTPS REST API ──► Cloud MySQL
Admin device ──────┘        (static)         (Node/Express)   (single source of truth)
```

No appointment module is included anywhere in this project, by design.

---

## 1. Project structure

```
eldercare/
├── frontend/
│   ├── index.html            Landing & unified sign-in / initial admin setup
│   ├── dashboard.html        Role-based workspace shell
│   ├── dashboard.js          Role views, vitals charts, SSE client & API calls
│   ├── api.js                fetch() wrapper + Auth (JWT in sessionStorage only)
│   ├── config.js             Dynamic API_BASE_URL (same-origin / LAN / ELDERCARE_API_URL)
│   ├── forgot-password.html  Password recovery request page
│   ├── reset-password.html   Zero-referrer token-scrubbed password reset page
│   ├── heart3d.js            Interactive WebGL/canvas physiological heartbeat visual
│   ├── style.css             ELDERCARE design system styles
│   ├── sw.js                 Service worker for push/background notifications
│   ├── clinical-bg.jpg       Background visual asset
│   └── heart-anatomy.jpg     Anatomical heart visual asset
├── backend/
│   ├── server.js             Express app entry point & static fallback
│   ├── package.json
│   ├── .env.example          Template environment config (never commit real .env)
│   ├── frontend/             Byte-for-byte mirror of frontend/ for single-service deploy
│   ├── database/
│   │   ├── db.js             Dual-mode DB pool (Cloud MySQL in prod; SQLite fallback in dev)
│   │   ├── sqliteDb.js       Embedded sql.js adapter (local development & test isolation)
│   │   └── mysqlMigration.js Automatic Cloud MySQL table & column migrations
│   ├── middleware/
│   │   ├── auth.js           JWT + DB token_version verification & role checks
│   │   ├── rateLimiter.js    Redis-backed (or in-memory fallback) rate limiter
│   │   └── asyncHandler.js   Express async error wrapper
│   ├── utils/
│   │   ├── alertRules.js     Abnormal-vitals threshold rules
│   │   ├── dateTime.js       Local calendar/time & medication schedule helpers
│   │   ├── jwtConfig.js      JWT_SECRET loader (fails fast if unset)
│   │   ├── mailer.js         Nodemailer SMTP password reset email sender
│   │   ├── notifier.js       SSE broadcast, medication scheduler & Twilio alerts
│   │   ├── passwordValidator.js Strong password complexity checks
│   │   └── userValidation.js Name, email, mobile & positive integer ID validators
│   ├── scripts/
│   │   ├── initAdmin.js      Interactive CLI Administrator setup
│   │   ├── setupDatabase.js  One-shot Cloud MySQL schema initializer
│   │   ├── verifySmtp.js     SMTP handshake & test email check
│   │   ├── testSuite.js, testComprehensiveAudit.js,
│   │   │   testRealtimeNotifications.js, testPasswordReset.js,
│   │   │   testMysqlIntegration.js
│   └── routes/
│       ├── auth.js, users.js, residents.js, medications.js,
│       ├── medicationLogs.js, healthReadings.js, medicalHistory.js,
│       └── emergencyAlerts.js, notifications.js
├── database/
│   └── eldercare.sql         Empty MySQL schema (no preloaded records)
├── render.yaml               Render Blueprint (eldercare-api + eldercare-frontend)
├── .gitignore
└── README.md
```

---

## 2. Database tables

`users`, `residents`, `medications`, `medication_logs`, `health_readings`,
`medical_history`, `emergency_alerts`, `notifications`,
`notification_reads` (per-user read tracking), `password_resets` (SHA-256 single-use reset tokens),
and `sse_tickets` (short-lived single-use SSE connection tickets) — all with primary
keys, foreign keys (`ON DELETE CASCADE` for a resident's clinical records and user-owned tokens/reads,
`ON DELETE SET NULL` for the staff member who logged something), and
indexes on the columns each dashboard filters by. Full definitions are in
`database/eldercare.sql` and `backend/database/mysqlMigration.js`.

`medication_logs` is **append-only**: every TAKEN/MISSED/SKIPPED click
inserts a new row and nothing is ever overwritten. "PENDING" is never
stored — it's simply the absence of a log row for today's dose, computed
by `GET /api/medication-logs/today/schedule`.

---

## 3. API endpoints

| Area | Endpoints |
|---|---|
| Auth | `GET /api/auth/setup-status`, `POST /api/auth/setup-admin`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` |
| Users (Admin only) | `GET/POST /api/users`, `PUT/DELETE /api/users/:id` |
| Residents | `GET /api/residents`, `GET /api/residents/:id`, `POST/PUT/DELETE` (write = Admin) |
| Medications | `GET /api/medications`, `POST/PUT/DELETE` (write = Doctor) |
| Medication logs | `GET /api/medication-logs`, `GET /api/medication-logs/today/schedule`, `POST` (Caretaker) |
| Health readings | `GET/POST /api/health-readings` (write = Caretaker) |
| Medical history | `GET/POST /api/medical-history` (write = Doctor/Admin) |
| Emergency alerts | `GET/POST /api/emergency-alerts` (create = Caretaker), `PUT /api/emergency-alerts/:id/resolve` (Admin/Doctor) |
| Notifications | `GET /api/notifications` (role-scoped), `GET /api/notifications/due-reminders` (Caretaker), `POST /api/notifications/stream-ticket`, `GET /api/notifications/stream` (SSE), `PUT /api/notifications/:id/read` |
| Health check | `GET /api/health` |

Every route except `/api/auth/login`, `/api/auth/setup-status`, `/api/auth/setup-admin` and `/api/health` requires
`Authorization: Bearer <JWT>`; role checks happen **on the backend**
(`middleware/auth.js`), not just by hiding buttons in the UI.

---

## 4. Role permissions

| | Administrator | Caretaker | Doctor |
|---|---|---|---|
| Manage staff accounts | ✅ | ❌ | ❌ |
| Add/edit/delete residents | ✅ | view only | view only |
| Create prescriptions | ❌ | ❌ | ✅ |
| Mark medicine Taken/Missed/Skipped | ❌ | ✅ | ❌ |
| Record health readings | ❌ | ✅ | ❌ |
| Add medical history | ✅ | ❌ | ✅ |
| Raise emergency alert | ❌ | ✅ | ❌ |
| Resolve emergency alert | ✅ | ❌ | ✅ |
| View notifications | ✅ | ✅ (medication reminders) | ✅ |
| View everything (read) | ✅ | residents/own entries | ✅ |

---

## 5. Local development vs. production database modes

- **Local Development (`NODE_ENV=development`, default):**
  If `DATABASE_URL` / `DB_URL` is blank in `backend/.env`, `backend/database/db.js` automatically uses an embedded SQLite database persisted to `backend/database/eldercare.sqlite` (via `sql.js`). This allows offline local development and isolated test suites with zero external database setup.
- **Production (`NODE_ENV=production`):**
  `backend/database/db.js` **strictly requires** Cloud MySQL (`DATABASE_URL`, `DB_URL`, or `DB_HOST` + `DB_USER` + `DB_NAME`) and refuses to fall back to SQLite, failing fast at startup if MySQL is missing or unreachable.

**Run locally:**
```bash
cd backend
npm install
npm start
```
Start the server: `npm start` → prints "ELDERCARE HEALTH MANAGEMENT SERVER"

**System Setup:**
- When starting with a fresh database (0 residents, 0 medications, 0 staff accounts), open the application in a browser: `http://localhost:10000/`.
- The application automatically presents the **Initial System Setup** screen to create the primary Administrator account (Full Name, Email, Mobile Number, Password).
- Alternatively, you can initialize the Administrator from the terminal via:
  ```bash
  npm run init:admin
  ```
- Once initialized, staff log in using their **registered Email address OR Mobile Number** and Password. The backend retrieves the account role from the database and uses it for authorization; no role is selected on the login screen.
- The Administrator creates Caretaker and Doctor accounts from the **Staff Accounts** tab in the dashboard.
- There are no preloaded accounts or resident records. Users must have an account created by the Administrator before they can sign in.
- The Overview fetches current records available to the signed-in role and shows recent details; use **View all** to open a full section, or **Refresh** to reload the current view.

---

## 6. Real cloud deployment

### Step 1 — Create the online MySQL database
1. Create an account at [Aiven Console](https://console.aiven.io/signup)
   and create a MySQL service.
2. Once it's running, open **Connection information**, create/select the
   `eldercare` database, and copy its MySQL connection URL. If the URL ends
   in `/defaultdb`, change that database segment to `/eldercare` (keep any
   query parameters). Treat the URL as a password; never commit it or put
   it in frontend code.
3. Run `database/eldercare.sql` against that database — either Aiven's
   built-in query console, or from your machine:
   ```bash
   mysql --host=<DB_HOST> --port=<DB_PORT> --user=<DB_USER> -p \
         --ssl-mode=REQUIRED < database/eldercare.sql
   ```

### Step 2 — Backend (e.g. Render Web Service)
1. Push this project to a GitHub repo (`.env` is git-ignored — never pushed).
2. On Render: **New → Web Service** → connect the repo → set **Root
   Directory** to `backend`.
3. Build command: `npm install`  ·  Start command: `npm start`
4. Add environment variables in Render → `eldercare-api` → *Environment* (never commit real values):
   - **Required for production:** `NODE_ENV=production`, `PORT=10000`, `DB_URL` (or `DATABASE_URL`), `DB_SSL=true`, `JWT_SECRET` (random 48+ byte hex), `JWT_EXPIRES_IN=12h`
   - **Required for decoupled frontend & password reset links:** `FRONTEND_URL` (exact public HTTPS origin of your frontend, comma-separated if multiple) and `APP_BASE_URL` (public base URL used in password reset emails, e.g. `https://eldercare-frontend.onrender.com`)
   - **Optional / feature-specific:** `REDIS_URL` (distributed rate limiting across instances), `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (password reset emails), `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` (emergency SMS & voice alerts)
5. Deploy. Render gives you a public URL like
   `https://eldercare-api.onrender.com`. Test it:
   `curl https://eldercare-api.onrender.com/api/health` → `{"status":"ok",...}`
6. Initialize the first Administrator using the **Initial System Setup**
   screen or run `npm run init:admin` from the backend with the real
   `.env` configured. Create additional staff accounts from the
   Administrator UI. No sample accounts or records are seeded.

### Step 3 — Frontend (Render Static Site or Unified Backend)
- **Option A — Render Blueprint (`render.yaml`, recommended for decoupled static hosting):**
  `render.yaml` deploys `eldercare-frontend` from `frontend/` and automatically reads `ELDERCARE_API_HOST` from `eldercare-api` (`fromService`) during the build to prepend `window.ELDERCARE_API_URL = "https://<api-host>/api";` to `config.js`. You do **not** need to hardcode `API_BASE_URL` in `frontend/config.js`.
- **Option B — Manual static host (without `render.yaml`):**
  Define `window.ELDERCARE_API_URL = "https://your-api-domain.example/api";` in an inline `<script>` before `<script src="config.js"></script>` (or set `localStorage.setItem('ELDERCARE_API_URL', ...)` for browser testing), keeping both `frontend/` and `backend/frontend/` synchronized.
- **Option C — Unified single service:**
  `backend/server.js` already serves the frontend statically on the same origin (`API_BASE_URL` resolves to `${window.location.origin}/api` automatically).

### Step 4 — Close the loop: `FRONTEND_URL` & `APP_BASE_URL` on Render
After `eldercare-frontend` deploys and receives its public URL (e.g. `https://eldercare-frontend.onrender.com`), go to `eldercare-api` → *Environment* in Render, set **both**:
- `FRONTEND_URL=https://eldercare-frontend.onrender.com` (for CORS)
- `APP_BASE_URL=https://eldercare-frontend.onrender.com` (for password-reset email links)
and redeploy `eldercare-api`.

(`render.yaml` at the project root sets up both services in one Blueprint deploy; you still provide your MySQL URL and set `FRONTEND_URL` / `APP_BASE_URL` in the Render dashboard.)

### Twilio emergency alerts
Create a Twilio account and obtain an Account SID, Auth Token, and Twilio
phone number capable of SMS and voice. Add them as `TWILIO_ACCOUNT_SID`,
`TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` in the Render backend
service's **Environment** settings, then redeploy. Active Administrator
and Doctor accounts receive an SMS and an automated voice call whenever
a Caretaker raises an emergency alert. Their saved mobile numbers must
use E.164 format (including `+` and country code); only those contacts are
used. Twilio trial accounts may require each recipient number to be
verified. The dashboard/database alert is still recorded if Twilio is
unconfigured or a provider request fails; check the emergency response
status and Render logs. A submitted call or SMS is not proof it was
answered or delivered, and this feature does not replace contacting local
emergency services.

---

## 7. Testing from two different devices

1. On your **phone** (mobile data, not your home Wi-Fi): open the
   frontend URL, log in as Caretaker, mark a resident's medicine
   **Taken**, and record a Blood Pressure reading.
2. On a **laptop** on a different network: open the same frontend URL,
   log in as Doctor, open that resident's **Patient History**.
3. Confirm you see: the dose marked TAKEN with the caretaker's name and
   exact time, and the BP reading you just entered (with an abnormal-value
   flag if it crossed a threshold).
4. Log in as Administrator from a third device and confirm the same
   records appear there too, plus the corresponding entry under
   **Medication Logs** / **Health Readings** / **Notifications**.

This proves the system is centralized through the cloud database, not
tied to any one browser or machine.

---

## 8. Security notes

- Passwords are bcrypt-hashed (10 rounds); plaintext passwords are never
  stored or returned by any endpoint.
- JWTs are verified on every protected route; role checks happen in
  `middleware/auth.js` on the **backend**, so a modified frontend can't
  grant itself extra permissions.
- The browser only ever holds a JWT + basic profile in `sessionStorage`
  (cleared automatically on token expiry) — never a database connection,
  never medical records at rest.
- All SQL uses parameterized queries (`mysql2` placeholders) — no string-
  concatenated SQL anywhere.
- CORS is restricted to `FRONTEND_URL`; there is no `Access-Control-Allow-Origin: *`.
- `.env` is git-ignored; only `.env.example` (empty values) is committed.

---

## 9. Known limitations (honest, not hidden)

- **Not yet deployed** — I don't have outbound internet access to actually
  create a Render service or Aiven database for you. Every file here is
  ready to deploy; Sections 6–7 above are the exact steps to do it.
- **Real-time push via SSE** — the dashboard opens an authenticated Server-Sent Events stream (`/api/notifications/stream`) using short-lived single-use stream tickets for instant medication reminders, emergency alerts, and session revocation, paired with a 20-second background sync fallback.
- **Free-tier hosting caveat** — free Render web services can "sleep"
  after inactivity, so the first request after idle time may take ~30–50
  seconds to wake up. This is a hosting-tier behavior, not a bug.
