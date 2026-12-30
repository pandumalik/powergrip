# PowerGrip

PowerGrip is an internal tool for a managed service provider (MSP) that runs infrastructure for itself and for its clients. It keeps one record of:

- **Clients and contracts:** client accounts, contracts and SLA levels.
- **Projects:** engagements linked to a client, with a team roster.
- **Inventory:** VMs, databases, Kubernetes clusters, buckets and other assets, internal or client-owned, across providers.
- **Employees:** the directory and reporting hierarchy (Postgres `ltree`).
- **Access:** just-in-time access requests to an asset, approved by someone else, time-limited, and fully audited.
- **Timesheets:** daily work logs from the web page or the TimeBot Telegram bot (see [context/timebot.md](context/timebot.md)).
- **Monitoring:** whether deployed services are up (PulseOps).
- **Telegram:** an Admin adds bots in Settings > Telegram and picks one for timesheets and one for monitoring (or the same); each user then enables their own private messages there.
- **Personal settings:** menu order and brand color are saved per user in `user_preferences`. The theme is kept per browser and follows the system until someone picks one.
- **Company details:** the application name, tagline, company name and default color are shared by everyone. An Admin changes them in Settings (`tenant_config` table), on top of the defaults in `frontend/public/app.config.json`.

The question it answers: *who can access which asset, why, and until when?*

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

- **Password sign-in:** the backend checks the email and password against the Keycloak realm, then issues its own signed session token (HS256, 8 h by default). The user's Keycloak realm role (`Admin`, `Manager`, `Employee`) is copied to their employee record at each sign-in.
- **Google sign-in (optional):** the backend verifies the Google token with Google. Existing employees can sign in. Unknown users are registered as `Employee` only if their email domain is in `GOOGLE_ALLOWED_DOMAINS`, or as `Admin` if listed in `BOOTSTRAP_ADMIN_EMAILS`.
- Every `/api/v1` route except `/health`, `/tenant-config` (read only), `/auth/config`, `/auth/login` and `/auth/google` requires `Authorization: Bearer <token>`. The caller is reloaded from the database on every request, so offboarded employees lose access immediately.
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
| Request access | for anyone | for anyone | for self |
| See all requests and the audit log | ✓ | ✓ | own only |
| Approve READ_ONLY / OPERATOR / READ_WRITE | ✓ | ✓ | |
| Approve ADMIN / ROOT_SUPERADMIN | ✓ | | |
| Revoke grants | any | any | own |
| Edit / delete grant records | ✓ | | |
| Create, edit, offboard employees | ✓ | | |
| View company details | ✓ | ✓ | ✓ |
| Edit company details, import the config file | ✓ | | |
| View monitoring | ✓ | ✓ | ✓ |
| Add / edit monitored servers and services, settings, check now | ✓ | ✓ | |
| Delete monitored servers and services | ✓ | | |

Nobody can approve their own request.

## Access lifecycle

1. **Request:** asset, access level, duration (1–720 h) or permanent, and a justification. Status `PENDING`.
2. **Review:** an approver (not the requester) approves (`ACTIVE`, valid from now for the requested duration) or rejects (`REJECTED`). The requester can cancel while it is pending (`CANCELLED`).
3. **End:** an active grant is revoked manually (`REVOKED`) or expires automatically (`EXPIRED`). A background job checks every minute.
4. **Offboarding** an employee revokes all their active grants and cancels their open requests in the same transaction.

Every transition is written to `access_audit_logs` with the acting user.

## Cloud discovery

- **Service-account keys:** upload a GCP service-account JSON key. The backend calls the Compute Engine, Cloud SQL and GKE APIs and shows the resources found, flagging ones already in the inventory. Keys are encrypted at rest with AES-256-GCM (`CREDENTIALS_ENCRYPTION_KEY`) and never returned to the browser.
- **Scheduled scans:** each credential has a scan interval (15 min–24 h, or off). A scan updates matching assets whose specs or IP changed, records the change in `inventory_history`, and reports assets that have disappeared from the project. It does not delete them.
- **Local gcloud sync (development):** if the backend host has an authenticated `gcloud` CLI, it can sync VMs, buckets and GKE clusters from the projects that account can see. The Docker image does not include `gcloud`.
- Only GCP is supported for live discovery. Other providers can be added to the inventory manually.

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

## Getting started

Prerequisites: Docker, Rust (stable), Node.js 20+.

**One command:** `./dev.sh` starts Postgres and Keycloak in Docker, then the backend and the frontend, creates the `.env` files with generated secrets on first run, and waits until everything is healthy. Ctrl+C stops the backend and frontend. Other commands: `./dev.sh stop [--down]`, `restart`, `status`, `logs [backend|frontend]`. Logs are in `.run/`.

The manual steps, if you prefer them:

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

Or run the backend in Docker: `docker compose -f additional/docker-compose.yml up -d --build backend`.

### Demo accounts (local Keycloak only)

| Role | Email | Password |
|---|---|---|
| Admin | admin@powergrip.internal | AdminPass2026! |
| Manager | manager@powergrip.internal | ManagerPass2026! |
| Employee | employee@powergrip.internal | EmployeePass2026! |

They are defined in [realm-powergrip.json](additional/keycloak/realm-powergrip.json) and seeded as employees by [02-hierarchy.sql](additional/init-db/02-hierarchy.sql). They are for local development only. Keycloak imports the realm only on its first start.

A new employee created in the directory can sign in with a password only after a Keycloak user with the same email is created (Keycloak admin console: `http://localhost:8080`, `admin` / `admin_secure_password_2026`).

## Database

- `additional/init-db/01-init.sql`: base schema. Runs once when the Postgres volume is created, and adds no demo business data.
- `additional/init-db/02-hierarchy.sql`: the three demo users above.
- `backend/migrations/`: incremental changes, applied by the backend at startup (`sqlx migrate`). Put schema changes here, not in the init scripts, so existing databases receive them.

## Configuration

| Variable | Required | Default | Purpose |
|---|:-:|---|---|
| `DATABASE_URL` | | local compose DB | PostgreSQL connection |
| `JWT_SECRET` | ✓ | | Signs session tokens (≥ 32 chars) |
| `CREDENTIALS_ENCRYPTION_KEY` | ✓ | | Base64 32-byte key for stored cloud keys; changing it makes them unreadable |
| `SESSION_TTL_HOURS` | | `8` | Session lifetime |
| `CORS_ORIGINS` | | `http://localhost:5173` | Allowed browser origins |
| `KEYCLOAK_URL` / `KEYCLOAK_REALM` / `KEYCLOAK_CLIENT_ID` | | `http://localhost:8080` / `powergrip-realm` / `powergrip-frontend` | Password sign-in |
| `GOOGLE_CLIENT_ID` | | | Enables Google sign-in |
| `GOOGLE_ALLOWED_DOMAINS` | | | Domains auto-registered as Employee |
| `BOOTSTRAP_ADMIN_EMAILS` | | | Emails registered as Admin on first Google sign-in |

## Repository layout

```text
additional/   docker-compose (Postgres, Keycloak, backend), DB init scripts, Keycloak realm
backend/      Rust API: src/routes (HTTP handlers), src/services (GCP discovery, background jobs),
              src/auth.rs (sessions, roles), migrations/
frontend/     React app: src/pages, src/components, src/services/api (one module per resource)
prompt/       Design notes and the project review (cloude-overview.md)
```

## Not built yet

These were in the original design but are not implemented. The README used to describe them as working:

- Vault-issued SSH certificates and session recording. Approving a grant records the decision; it does not provision credentials on the target.
- Discovery for AWS, Azure, Alibaba Cloud and DigitalOcean.
- Creating Keycloak users from the PowerGrip directory.
