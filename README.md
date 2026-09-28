   b b # ELDERCARE — Cloud-Based Healthcare Management System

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
│   ├── index.html        Login page
│   ├── dashboard.html    Dashboard shell
│   ├── dashboard.js       All role-based views & API calls
│   ├── api.js             fetch() wrapper + Auth (JWT in sessionStorage only)
│   ├── config.js          API_BASE_URL — the ONE line you edit per deploy
│   └── style.css          ELDERCARE teal/white theme
├── backend/
│   ├── server.js           Express app entry point
│   ├── package.json
│   ├── .env.example        Copy to .env and fill in — never commit .env
│   ├── database/db.js      MySQL connection pool (only file with DB creds)
│   ├── middleware/auth.js  JWT verification + role-based authorization
│   ├── utils/alertRules.js Abnormal-vitals threshold rules
│   ├── scripts/seedUsers.js  One-time demo account creator (real bcrypt hashes)
│   └── routes/
│       ├── auth.js, users.js, residents.js, medications.js,
│       ├── medicationLogs.js, healthReadings.js, medicalHistory.js,
│       └── emergencyAlerts.js, notifications.js
├── database/
│   └── eldercare.sql       Full schema + demo residents (no credentials)
├── render.yaml              Optional one-click Render blueprint
├── .gitignore
└── README.md
```

---

## 2. Database tables

`users`, `residents`, `medications`, `medication_logs`, `health_readings`,
`medical_history`, `emergency_alerts`, `notifications` — all with primary
keys, foreign keys (`ON DELETE CASCADE` for a resident's clinical records,
`ON DELETE SET NULL` for the staff member who logged something), and
indexes on the columns each dashboard filters by. Full definitions are in
`database/eldercare.sql`.

`medication_logs` is **append-only**: every TAKEN/MISSED/SKIPPED click
inserts a new row and nothing is ever overwritten. "PENDING" is never
stored — it's simply the absence of a log row for today's dose, computed
by `GET /api/medication-logs/today/schedule`.

---

## 3. API endpoints

| Area | Endpoints |
|---|---|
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
| Notifications | `GET /api/notifications` (Admin/Doctor), `PUT /api/notifications/:id/read` |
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
| View notifications | ✅ | ❌ | ✅ |
| View everything (read) | ✅ | residents/own entries | ✅ |

---

## 5. Local testing (before deploying anywhere)

**Backend:**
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
- Once initialized, staff log in using their **registered Email address OR Mobile Number** and Password. Roles are never selected on the login screen; roles are securely retrieved from the database.
- The Administrator creates Caretaker and Doctor accounts from the **Staff Accounts** tab in the dashboard.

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
4. Add environment variables (Render → your service → *Environment*):
   `DB_URL` (the private MySQL connection URL from Aiven), `DB_SSL=true`,
   `JWT_SECRET` (paste a generated random
   string), `JWT_EXPIRES_IN=12h`, `FRONTEND_URL` (fill this in *after*
   Step 3, once you have the frontend's real URL), `NODE_ENV=production`.
5. Deploy. Render gives you a public URL like
   `https://eldercare-api.onrender.com`. Test it:
   `curl https://eldercare-api.onrender.com/api/health` → `{"status":"ok",...}`
6. From your own machine (with the real `.env` filled in), run
   `npm run seed:users` once against the cloud database to create the
   three demo logins — or add real staff via the Administrator UI once
   you've manually promoted one account.

### Step 3 — Frontend (e.g. Render Static Site)
1. Edit **`frontend/config.js`** — this is the one line you must change:
   ```js
   const API_BASE_URL = "https://eldercare-api.onrender.com/api";
   ```
   (use your *actual* backend URL from Step 2.5). Commit this change.
2. On Render: **New → Static Site** → same repo → **Root Directory**:
   `frontend` → **Publish directory**: `.` (no build step needed).
3. Deploy. Render gives you a public URL like
   `https://eldercare-frontend.onrender.com`.

### Step 4 — Close the loop: CORS
Go back to the **backend** service's environment variables and set
`FRONTEND_URL` to your real frontend URL from Step 3, then redeploy the
backend (or it will reject the frontend's requests). Multiple origins can
be comma-separated if you ever need more than one.

(`render.yaml` at the project root can set up both web services in one
"Blueprint" deploy. You still create the MySQL database through Aiven and
paste its private connection URL into Render's dashboard.)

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
- **No real-time push (Socket.IO)** — the frontend fetches fresh data from
  the API on every view switch, which reliably shows the latest state
  from any device, but a dashboard left open won't update itself without
  a refresh/switch. Real-time push can be added as a follow-up if wanted.
- **Free-tier hosting caveat** — free Render web services can "sleep"
  after inactivity, so the first request after idle time may take ~30–50
  seconds to wake up. This is a hosting-tier behavior, not a bug.
- The demo `seed:users` accounts use one shared password — change or
  remove them before any real use.
