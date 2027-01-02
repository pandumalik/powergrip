<div align="center">

# PowerGrip

**Who can access which asset, why, and until when?**

PowerGrip is one home for a managed service provider's clients, projects, infrastructure and people,<br>
with time-limited access requests, live service monitoring and timesheets you can log from Telegram.

[![CI](https://github.com/pandumalik/powergrip/actions/workflows/ci.yml/badge.svg)](https://github.com/pandumalik/powergrip/actions/workflows/ci.yml)
![Rust](https://img.shields.io/badge/Rust-Axum%200.7-b7410e?logo=rust&logoColor=white)
![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169e1?logo=postgresql&logoColor=white)
![Keycloak](https://img.shields.io/badge/Keycloak-26-4d4d4d?logo=keycloak&logoColor=white)

[Tour](#tour) · [Get started](#getting-started) · [Roles](#authentication-and-roles) · [Architecture](#architecture) · [Configuration](#configuration)

<img src="docs/screenshots/overview.webp" alt="Overview page with totals, access requests waiting for approval and recent assets" width="100%">

</div>

## Why PowerGrip

- **Access that ends by itself.** People ask for access to one asset, with a reason and a duration. Someone else approves it, and it expires on time.
- **Every decision on record.** Each request, approval, rejection and revocation is saved with the person who made it.
- **One list of everything you run.** Internal and client assets across Google Cloud, AWS, Azure, Alibaba Cloud, DigitalOcean and on-premise.
- **You hear about problems.** Services are checked every 30 seconds, and alerts arrive in Telegram.
- **Timesheets without the chore.** Reply to a Telegram message, and the day's work is logged.

## Tour

### Time-limited access, approved by a second person

Request, review, expire. Nobody can approve their own request, only Admins can approve admin-level access, and offboarding someone revokes everything they hold in one step.

<img src="docs/screenshots/access.webp" alt="Access management page listing active grants with the time left on each" width="100%">

### Your whole infrastructure in one inventory

Virtual machines, databases, Kubernetes clusters, buckets and VPNs, each linked to its client and project. Import from Google Cloud with a service-account key, then let scheduled scans record what changed.

<img src="docs/screenshots/inventory.webp" alt="Inventory page with assets from several cloud providers" width="100%">

### Know what is down before your client does

PulseOps checks ports, health endpoints and certificate expiry. A service that fails twice in a row is announced on Telegram, and so is its recovery.

<img src="docs/screenshots/monitoring.webp" alt="Monitoring page showing one service down and one certificate about to expire" width="100%">

### Timesheets from a chat message

The bot sends a private reminder every weekday. People reply with what they did, in one message:

```text
Client: Northwind Bank
Activity: Upgrade GKE node pool to 1.33
Duration: 2h 30m
Status: Done
```

Managers see who is still missing, and get the day as an Excel file.

<img src="docs/screenshots/timesheets.webp" alt="Timesheets page with today's entries, hours and missing people" width="100%">

### Made to feel like yours

Pick a brand color and the order of the menu; both follow your account. Light or dark follows your device until you choose, even before you sign in.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/appearance.webp" alt="Appearance settings with theme and brand color"></td>
    <td width="50%"><img src="docs/screenshots/sign-in.webp" alt="Animation: after signing in the rocket takes off, the brand color fills the screen, then the app appears"></td>
  </tr>
  <tr>
    <td align="center"><sub>Theme and brand color</sub></td>
    <td align="center"><sub>Signing in</sub></td>
  </tr>
</table>

### On your phone too

<img src="docs/screenshots/mobile.webp" alt="Sign-in, overview, access and timesheets on a phone" width="100%">

<details>
<summary><b>More screens:</b> clients, projects, employees and Telegram settings</summary>
<br>
<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/clients.webp" alt="Clients page"></td>
    <td width="50%"><img src="docs/screenshots/projects.webp" alt="Projects page"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/employees.webp" alt="Employees page"></td>
    <td width="50%"><img src="docs/screenshots/telegram.webp" alt="Telegram settings"></td>
  </tr>
</table>
</details>

<sub>The people, companies and servers in these screenshots are made up.</sub>

## What is inside

| Area | What it does |
|---|---|
| **Overview** | Totals, requests waiting for a decision, and recent assets |
| **Clients** | Client accounts with industry, contacts and contracts |
| **Projects** | Work for a client, with a timeline and a team roster |
| **Inventory** | Assets, Google Cloud import, scheduled scans and change history |
| **Access** | Requests, approvals, active grants and the audit log |
| **Employees** | Directory, reporting lines and offboarding |
| **Timesheets** | Entries from the web or Telegram, reminders and Excel export |
| **Monitoring** | Servers and services with their latest check |
| **Settings** | Appearance, menu order, Telegram, and company details shared by everyone |

## Getting started

Prerequisites: Docker, Rust (stable), Node.js 22.18+.

```bash
git clone https://github.com/pandumalik/powergrip.git
cd powergrip
./dev.sh
```

Then open <http://localhost:5173> and sign in with a [demo account](#demo-accounts-local-keycloak-only).

`./dev.sh` starts Postgres and Keycloak in Docker, then the backend and the frontend, creates the `.env` files with generated secrets on first run, and waits until everything is healthy. Ctrl+C stops the backend and frontend. Other commands: `./dev.sh stop [--down]`, `restart`, `status`, `logs [backend|frontend]`. Logs are in `.run/`.

<details>
<summary>Manual steps</summary>


```bash
# 1. Secrets for the local stack
cp additional/.env.example additional/.env   # then fill JWT_SECRET and CREDENTIALS_ENCRYPTION_KEY
cp backend/.env.example backend/.env         # same two values

# 2. Database and Keycloak
docker compose -f additional/docker-compose.yml up -d postgres keycloak

# 3. Backend (runs migrations on start)
cd backend && cargo run          # http://localhost:4000/api/v1/health

# 4. Frontend
cd frontend && npm install && npm run dev   # http://localhost:5173
```

</details>

Or run everything in Docker, once `additional/.env` is filled in (step 1): `docker compose -f additional/docker-compose.yml up -d --build`, then open <http://localhost:3000>.

For production, add [docker-compose.prod.yml](additional/docker-compose.prod.yml): it requires your own secrets, hides the database and Keycloak ports, and does not import the demo Keycloak realm, so you create your own. It also needs `KC_HOSTNAME`, `CORS_ORIGINS` and `VITE_API_URL` set to your public addresses. The three demo employees below are still added to a new database: delete them in PowerGrip. To give that realm the PowerGrip sign-in page, choose the `powergrip` login theme under *Realm settings > Themes*.

### Demo accounts (local Keycloak only)

| Role | Email | Password |
|---|---|---|
| Admin | admin@powergrip.internal | AdminPass2026! |
| Manager | manager@powergrip.internal | ManagerPass2026! |
| Employee | employee@powergrip.internal | EmployeePass2026! |

They are defined in [realm-powergrip.json](additional/keycloak/realm-powergrip.json) and seeded as employees by [02-hierarchy.sql](additional/init-db/02-hierarchy.sql). They are for local development only. Keycloak imports the realm only on its first start.

A new employee created in the directory can sign in with a password only after a Keycloak user with the same email is created (Keycloak admin console: `http://localhost:8080`, `admin` / `admin_secure_password_2026`).

## Architecture

```text
React 19 + Vite + Tailwind  ──REST/JSON + Bearer token──▶  Rust backend (Axum 0.7, SQLx 0.8)
        (frontend/)                                           (backend/)
                                                                  │
                                    ┌─────────────────────────────┼──────────────────────┐
                                    ▼                             ▼                      ▼
                             PostgreSQL 17                   Keycloak 26           Google Cloud APIs
                       (schema: additional/init-db,     (password sign-in)     (asset discovery, optional
                        migrations: backend/migrations)                          Google sign-in)
```

## Authentication and roles

- **Password sign-in:** the backend checks the email and password against the Keycloak realm, then issues its own signed session token (HS256, 8 h by default). The user's Keycloak realm role (`Admin`, `Manager`, `Employee`) is copied to their employee record at each sign-in. Someone with none of these becomes an `Employee`, unless they are in `BOOTSTRAP_ADMIN_EMAILS`.
- **Single sign-on (optional):** with `KEYCLOAK_PUBLIC_URL` set, the login page also offers Keycloak's own sign-in page. Use it when Keycloak asks for a second factor, which the password form cannot do. Add the PowerGrip address to the client's valid redirect URIs. Outside localhost it needs https. That page uses the theme in [keycloak-theme/](additional/keycloak-theme/); its name, texts and blue are fixed there and do not follow PowerGrip's Settings.
- **Google sign-in (optional):** the backend verifies the Google token with Google. Existing employees can sign in. Unknown users are registered as `Employee` only if their email domain is in `GOOGLE_ALLOWED_DOMAINS`, or as `Admin` if listed in `BOOTSTRAP_ADMIN_EMAILS`.
- Every `/api/v1` route except `/health`, `/tenant-config` (read only), `/auth/config`, `/auth/login`, `/auth/keycloak` and `/auth/google` requires `Authorization: Bearer <token>`. The caller is reloaded from the database on every request, so offboarded employees lose access immediately. `/accesses/:id/terminal` is a WebSocket, which cannot carry that header, so it takes the token in its first message.
- Roles are enforced on the server. The frontend's [permissions.ts](frontend/src/utils/permissions.ts) only decides what to show.

| Action | Admin | Manager | Employee |
|---|:-:|:-:|:-:|
| View clients, projects, inventory, directory | ✓ | ✓ | ✓ |
| Create / delete clients | ✓ | | |
| Edit clients, add contracts | ✓ | ✓ | |
| Create / edit projects, manage rosters | ✓ | ✓ | |
| Delete projects | ✓ | | |
| Create / edit inventory, cloud discovery and scans | ✓ | ✓ | |
| Delete inventory or cloud credentials | ✓ | | |
| Manage a server's SSH accounts | ✓ | | |
| Request access | for anyone | for anyone | for self |
| See all requests and the audit log | ✓ | ✓ | own only |
| Approve READ_ONLY / OPERATOR / READ_WRITE | ✓ | ✓ | |
| Approve ADMIN / ROOT_SUPERADMIN | ✓ | | |
| Revoke grants | any | any | own |
| Edit / delete grant records | ✓ | | |
| Create, edit, offboard, delete employees | ✓ | | |
| Log work, export own timesheets | ✓ | ✓ | ✓ |
| See everyone's timesheets, send reminders and recaps | ✓ | ✓ | |
| Add Telegram bots and choose what they do | ✓ | | |
| View company details | ✓ | ✓ | ✓ |
| Edit company details, import the config file | ✓ | | |
| View monitoring | ✓ | ✓ | ✓ |
| Add / edit monitored servers and services, settings, check now | ✓ | ✓ | |
| Delete monitored servers and services | ✓ | | |

Nobody can approve their own request, or change the level or duration of access they already hold.

## Access lifecycle

1. **Request:** asset, access level, duration (1–720 h) or permanent, and a justification. Status `PENDING`.
2. **Review:** an approver (not the requester) approves (`ACTIVE`, valid from now for the requested duration) or rejects (`REJECTED`). The requester can cancel while it is pending (`CANCELLED`).
3. **End:** an active grant is revoked manually (`REVOKED`) or expires automatically (`EXPIRED`). A background job checks every minute.
4. **Offboarding** an employee revokes all their active grants and cancels their open requests in the same transaction. Terminated and resigned people are listed under **Employees > Archived**, which is loaded only when opened.
5. **Deleting** an employee does the same, then moves their record, access grants and project roles to the `deleted_employees` table. The app never shows that table; it is there for audits. Direct reports are left without a manager. Someone who is still enabled in Keycloak must be disabled there first, or the next sync would add them back.

Every transition is written to `access_audit_logs` with the acting user.

### Terminal in the browser

An Admin opens an asset and adds an SSH account (host, port, username, password or private key) for each access level that may sign in. That account must be root or have passwordless sudo. Someone with an active grant at exactly that level then gets a **Terminal** button on **Access**.

- The password or key is stored encrypted and never leaves the backend.
- People never work as the stored account. PowerGrip creates an account named after their email (`ana.lee@example.com` becomes `ana.lee`) the first time, and signs them in as that. An account with the same name that PowerGrip did not create for that person is refused.
- Virtual machines have two levels: **Normal user** (`OPERATOR`) and **Root** (`ROOT_SUPERADMIN`, which an Admin must approve). Each needs its SSH account saved; the same one can be used for both.
- **Root** opens a root shell, and the server's system log records who opened it. The person's own account gets no lasting root rights.
- At other levels people are normal users in one group: `powergrip-read-only`, `powergrip-operator`, `powergrip-read-write` or `powergrip-admin`. Give the groups extra rights in sudoers on the server if needed.
- The terminal opens on the page, in a new tab or in a new window. Each one is its own session.
- Only the person holding the grant can open it. It closes when the time is up, and within about 5 seconds after the grant is revoked or changed, or the person is offboarded.
- The server's host key is remembered at the first connection. If it changes, the terminal is refused until an Admin saves the account again.
- The start and end of each session are in the audit log. What is typed is not recorded.
- The backend must be able to reach the server, and a reverse proxy in front of it must allow WebSockets.

**Google Cloud VMs** found by cloud discovery need no password or key. Choose **Google account** in the SSH account form. Opening the terminal then shows **Authorize with Google**, and PowerGrip connects through Google's IAP tunnel as the Google account the person picks. The VM needs no external IP. For each session PowerGrip adds a new key, valid for 5 minutes, for the user `powergrip` to the VM's metadata.

- **Set up once:** create an OAuth client of type *Web application* in a Google Cloud project that has the Compute Engine API on, add PowerGrip's address under *Authorized JavaScript origins*, and set its ID as `GOOGLE_CLIENT_ID`. This also turns on Google sign-in on the login page.
- **Each person** needs a Google account that may connect to the VM: *IAP-secured Tunnel User*, `compute.instances.get` and `compute.instances.setMetadata`, and *Service Account User* on the service account the VM runs as. Such a person can also connect from Google's console, outside PowerGrip and its time limit.
- The Google sign-in gives the backend access to everything that account may do in Google Cloud, for about an hour. PowerGrip uses it only to open the terminal and never stores it.
- A firewall rule must allow `35.235.240.0/20` on port 22.
- VMs that use OS Login or have no Google guest agent are not supported.

## Cloud discovery

- **Service-account keys:** upload a GCP service-account JSON key. The backend calls the Compute Engine, Cloud SQL and GKE APIs and shows the resources found, flagging ones already in the inventory. Keys are encrypted at rest with AES-256-GCM (`CREDENTIALS_ENCRYPTION_KEY`) and never returned to the browser.
- **Scheduled scans:** each credential has a scan interval (15 min–24 h, or off). A scan updates matching assets whose specs or IP changed, records the change in `inventory_history`, and reports assets that have disappeared from the project. It does not delete them.
- **Local gcloud sync (development):** if the backend host has an authenticated `gcloud` CLI, it can sync VMs, buckets and GKE clusters from the projects that account can see. The Docker image does not include `gcloud`.
- Only GCP is supported for live discovery. Other providers can be added to the inventory manually.

## Employees from Keycloak (LDAP/AD)

PowerGrip can import employees, departments and reporting lines from Keycloak, every hour and with **Sync now** on the Employees page. It never connects to LDAP or Active Directory itself: connect those to Keycloak under *User federation*.

1. In your realm, create a client with *Client authentication* and *Service accounts roles* on and every other flow off.
2. Under its *Service accounts roles*, assign the `realm-management` role `view-users`.
3. Set `KEYCLOAK_SYNC_CLIENT_ID` and `KEYCLOAK_SYNC_CLIENT_SECRET`, then restart the backend.
4. Provide these user attributes. All are optional:

| Keycloak attribute | Usual AD/LDAP field | Value |
|---|---|---|
| `manager` | `manager` | The manager's LDAP DN, email or username |
| `jobTitle` | `title` | |
| `department` | `department` | Created in PowerGrip if new |
| `employeeNumber` | `employeeNumber` or `employeeID` | Must be unique |

With LDAP, add one *user-attribute-ldap-mapper* per row. For Active Directory, map `givenName` to `firstName`, and keep the *MSAD account controls* mapper so that disabled accounts are seen as disabled. Without LDAP, first allow the attributes in *Realm settings > General > Unmanaged attributes*, then fill them in per user.

- **Every enabled user with an email in the realm becomes an employee** who can sign in with the `Employee` role. Limit who that is with the LDAP filter in Keycloak.
- An empty, unknown or circular manager never stops the sync. The person keeps their current manager, an Admin can set one by hand, and the Employees page lists what needs attention.
- Fields that Keycloak provides are read-only in PowerGrip.
- A disabled account is offboarded and its access grants are closed. An account that is missing from Keycloak is only reported.

[simulation/RESULTS.md](simulation/RESULTS.md) shows this working against a real Keycloak and LDAP server, with and without managers.

## Monitoring (PulseOps)

Register a server by IP address or hostname, then add its services by port. The backend checks them on a fixed interval (default every 30 seconds, 5 second timeout), so the servers must be reachable from the backend host.

| Service | Check | Healthy when |
|---|---|---|
| No health path | Opens a TCP connection | The port accepts it |
| Health path, e.g. `/health` | HTTP GET | 2xx or 3xx (redirects are not followed) |
| HTTPS | HTTPS GET | Same, and the certificate has not expired |

- A service is checked before it is saved, so start it first. Renaming a service that is down still works.
- Certificates are flagged 14 days before they expire. Their name and issuer are not verified, because internal certificates are often self-signed.
- Only the latest result is kept; there is no history.
- **Alerts** go privately to the Admins and Managers who enabled them in Settings > Telegram, plus `TIMEBOT_ADMIN_CHAT_IDS`. They are off until enabled in Monitoring > Settings, which sends a test message. A service is announced after 2 failed checks in a row and again when it recovers. After a backend restart, services that are still down are announced again.

## Timesheets and Telegram

- An Admin adds one or more bots in Settings > Telegram and chooses which one handles timesheets and which one sends monitoring alerts. It can be the same bot. Tokens are encrypted and never shown again.
- Each person turns on their own messages there. A one-time link connects their Telegram account to their employee record.
- On weekdays the bot reminds people at 11:30 and 16:30 and sends Admins and Managers an Excel recap at 18:00 (Asia/Jakarta by default).
- One message can hold several entries, separated by an empty line. The labels (`Client:` and so on) are optional if the order stays the same. `/today` lists the day, `/delete <id>` removes an entry and `/template` shows the format.
- Run only one backend per bot, because Telegram allows a single reader per token.

More detail: [context/timebot.md](context/timebot.md).

## Database

- `backend/migrations/`: the whole schema, applied by the backend at startup (`sqlx migrate`), so `DATABASE_URL` may point to an empty database. Put schema changes here in a new file.
- `additional/init-db/`: runs once when the local Postgres volume is created. Adds the schema for Keycloak and the three demo users above.

### One database per company

One Postgres can serve several companies. Each gets its own database, its own database user and its own backend, so no query can reach another company's data.

1. `./additional/create-company-db.sh acme` creates the database and prints its `DATABASE_URL`.
2. Start a backend with that `DATABASE_URL`, its own `JWT_SECRET` and `CREDENTIALS_ENCRYPTION_KEY`, its own `KEYCLOAK_REALM`, and a lower `DB_MAX_CONNECTIONS`. The database starts without employees: [import them from Keycloak](#employees-from-keycloak-ldapad), or register the first Admin with `BOOTSTRAP_ADMIN_EMAILS` and Google sign-in.
3. Give each company a subdomain, with a reverse proxy that sends its `/api` to its backend. Build the frontend with `VITE_API_URL=/api/v1`.
4. Set `"companyUrl": "https://{company}.example.com"` in [app.config.json](frontend/public/app.config.json). The sign-in page then shows the company and lets people switch to another one. Leave it empty for a single company.

To try this on your own computer, `./dev.sh` does steps 2 to 4 for you: every `backend/.env.<company>` file (a complete copy of `backend/.env.example` with its own `PORT`, database, secrets and realm) starts another backend, served at `http://<company>.localhost:5173`. Put `COMPANY_CODE=<company>` in `backend/.env` to name the main one, and optionally `LANDING_DIR=<folder>` and `LANDING_PORT=<port>` to start your own home page with `npm start` and show it on plain `localhost:5173`. Each realm's client needs its company's address as a redirect URI for single sign-on.

## Configuration

| Variable | Required | Default | Purpose |
|---|:-:|---|---|
| `DATABASE_URL` | | local compose DB | PostgreSQL connection |
| `DB_MAX_CONNECTIONS` | | `25` | Connections the backend may open (at least 2); lower it when several backends share one Postgres |
| `JWT_SECRET` | ✓ | | Signs session tokens (≥ 32 chars) |
| `CREDENTIALS_ENCRYPTION_KEY` | ✓ | | Base64 32-byte key for stored cloud keys; changing it makes them unreadable |
| `SESSION_TTL_HOURS` | | `8` | Session lifetime |
| `CORS_ORIGINS` | | `http://localhost:5173` | Allowed browser origins |
| `KEYCLOAK_URL` / `KEYCLOAK_REALM` / `KEYCLOAK_CLIENT_ID` | | `http://localhost:8080` / `powergrip-realm` / `powergrip-frontend` | Password sign-in |
| `KEYCLOAK_PUBLIC_URL` | | | Keycloak address for browsers; enables single sign-on |
| `KEYCLOAK_SYNC_CLIENT_ID` / `KEYCLOAK_SYNC_CLIENT_SECRET` | | | Enables the [employee import](#employees-from-keycloak-ldapad) |
| `GOOGLE_CLIENT_ID` | | | Enables Google sign-in and the [terminal on Google Cloud VMs](#terminal-in-the-browser) |
| `GOOGLE_ALLOWED_DOMAINS` | | | Domains auto-registered as Employee |
| `BOOTSTRAP_ADMIN_EMAILS` | | | Emails registered as Admin on first Google sign-in; they also stay Admin when Keycloak gives them no role |
| `VITE_API_URL` | | `http://localhost:4000/api/v1` | API address the browser uses; read when the frontend is built |
| `TIMEBOT_TELEGRAM_TOKEN` | | | Bot used when none is chosen in Settings > Telegram |
| `TIMEBOT_ADMIN_CHAT_IDS` | | | Extra Telegram user IDs that act as bot admins and get recaps and alerts |
| `TIMEBOT_RECAP_CHAT_ID` | | | Send the daily recap to this chat instead |
| `TIMEBOT_TIMEZONE` | | `Asia/Jakarta` | Time zone for reminders and for what counts as "today" |
| `TIMEBOT_MORNING_CRON` / `TIMEBOT_AFTERNOON_CRON` / `TIMEBOT_EOD_RECAP_CRON` | | 11:30 / 16:30 / 18:00, Mon–Fri | Reminder and recap times |
| `TIMEBOT_EXPORT_DIR` | | `exports` | Where recap files are written |

The application name, tagline, company name, logo and default color are not environment variables. An Admin changes them in Settings, on top of the defaults in [app.config.json](frontend/public/app.config.json).

## Development

```bash
cd backend && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
cd frontend && npm run typecheck && npm test && npm run build
```

`cargo test` needs a Postgres in `DATABASE_URL` and creates a temporary database there for each API test. [CLAUDE.md](CLAUDE.md) shows how to start one.

[GitHub Actions](.github/workflows/ci.yml) runs these on every pull request, builds both container images, and scans for leaked secrets, unsafe configuration and vulnerable dependencies. The design rules are in [MASTER.md](design-system/powergrip/MASTER.md).

## Repository layout

```text
additional/     docker-compose (Postgres, Keycloak, backend, frontend), DB init scripts, Keycloak realm and login theme
backend/        Rust API: src/routes (HTTP handlers), src/services (GCP discovery, monitoring,
                Telegram bots, background jobs),
                src/auth.rs (sessions, roles), migrations/, tests/ (API tests against a real database)
frontend/       React app: src/pages, src/components, src/services/api (one module per resource)
context/        Notes on the Telegram timesheet bot
simulation/     Tests the Keycloak import against real containers, with its latest results; perf.mjs compares the speed of two builds (results in PERFORMANCE.md)
design-system/  Colors, typography and component rules
docs/           Screenshots used in this file
```

## Not built yet

- Vault-issued SSH certificates and session recording. Approving a grant records the decision; it does not provision credentials on the target.
- Discovery for AWS, Azure, Alibaba Cloud and DigitalOcean.
- Screens for adding an employee or a contract. The API supports both.
- Creating Keycloak users from the PowerGrip directory.
