# PowerGrip — Project Inspection Overview

_Inspection date: 2026-11-01 · Branch: `rust-refactor`_

## What it is

PowerGrip is an internal tool for an MSP (managed service provider). It manages internal and client infrastructure in one place:

- **Inventory:** VMs, cloud resources, databases and Kubernetes clusters, with discovery from GCP.
- **Clients and contracts:** client records with SLAs.
- **Projects:** linked to clients, with a team roster stored inside each project.
- **Employees:** an org hierarchy using Postgres `ltree`.
- **Access (PAM):** employees request time-limited access to an asset, someone approves it, and every step is logged.

The stack is a Rust backend (Axum + SQLx + Postgres 17) and a React 19 + Vite + Tailwind frontend. The original spec in `prompt/instruction.md` called for NestJS microservices; the `rust-refactor` branch replaced that with a single Rust service.

## The goal

One place that answers "who can access which client asset, why, and until when", with automatic cloud discovery and a full audit trail. `prompt/rbac.txt` is the next step: Admin, Manager and Employee roles tied to Keycloak users.

## Where it stands

The backend builds cleanly (`cargo check` passes with no warnings) and the frontend type-checks. Even so, the app is closer to a working demo than a working system. The security, discovery and audit features the README describes mostly aren't real yet.

## Bugs, most serious first

### Critical: security

1. **The backend has no authentication.** No route checks a token (`backend/src/routes/mod.rs`), CORS accepts any origin, and the frontend never sends an `Authorization` header. Admin/Manager/Employee permissions only hide buttons in the UI. Anyone who can reach the API can approve their own ROOT access with `curl`.
2. **Password login lets almost anyone in** (`auth_routes.rs:211-224`). An empty password skips the password check. Any email other than the three demo accounts is accepted with any password.
3. **Google login trusts the email the browser sends** (`auth_routes.rs:64`). The Google token is never verified. Unknown emails are registered automatically as **Admin with superadmin rights**. Existing employees with no role are treated as `ADMIN`.
4. **The user's role is stored in localStorage and trusted on reload** (`AuthContext.tsx:38-57`). Changing it to `"Admin"` in DevTools gives full admin UI.
5. **Credentials are hardcoded in several places:** the demo passwords appear in the Rust code, the Keycloak realm, and one-click buttons on the login page.
6. **Cloud service-account private keys are stored as plain JSON in Postgres** (`cloud_credentials.key_blob`). Vault is in docker-compose, but nothing uses it.

### High: wrong data or misleading results

7. **Access requests can go to the wrong person or the wrong asset** (`access_routes.rs:36-89`). If the employee or inventory ID doesn't match, the code quietly uses the **first row in the table**.
8. **The audit trail records the wrong reviewer.** Approve, reject and revoke always log the first employee in the database as the person who acted, not the logged-in user.
9. **Status changes aren't checked.** You can revoke a rejected request or cancel one that is already active; only approve checks the current status.
10. **Access never expires.** Nothing moves an `ACTIVE` grant to `EXPIRED` when its `valid_until` passes. The scheduled scan setting (`auto_scan_interval`) is saved but never runs.
11. **Offboarding doesn't revoke access.** `offboard_employee` only sets the status to `TERMINATED`; every grant stays active.
12. **GCP discovery is fake** (`gcp_discovery.rs`). It always returns the same 3 made-up resources. The NestJS version called the real Compute, SQL and GKE APIs, so this was lost in the Rust port. Only the local `gcloud` sync is real, and the Docker image doesn't include `gcloud`.
13. **The frontend hides failed saves.** When a request fails, `api.ts` creates a fake local record and reports success. A failed revoke shows as REVOKED while the person keeps access. If the backend is down, the screens fill with mock data, and the GCP fallbacks show what look like real customer project IDs.

### Medium

14. **Changing an employee's manager doesn't update their position in the org tree** (`hierarchy_path`). Update endpoints keep the old value whenever a field is empty, so a field can never be cleared (e.g. removing a manager).
15. **Two different hierarchy path formats.** The seed uses `ROOT.ADMIN.MGR`; new employees get `EMP_XXXX` paths.
16. **The seed scripts disagree.** `01-init.sql` makes department `d111…` "Executive Management"; `02-hierarchy.sql` tries to make the same ID "Cloud Ops", so the 3 demo users land in the Executive department.
17. **Role names use inconsistent case** (`"ADMIN"` vs `"Admin"`). `normalizeRole` matches parts of words, so "Team Lead" is promoted to Manager.
18. **Multi-step writes aren't wrapped in transactions.** Audit/history inserts ignore errors, bulk import can stop halfway, concurrent member assignment can lose updates.
19. **The README's credentials don't match docker-compose.**

## What can be removed

| Item | Why |
|---|---|
| `backend_ts/` | Replaced by the Rust backend (port the real GCP discovery first). |
| `additional/realm-vcams.json.bak` | Old realm from before the rename. |
| Root `app.config.json` | Identical to `frontend/public/app.config.json`; only the `public` copy is loaded. |
| `frontend/src/services/mockData.ts` and mock fallbacks in `api.ts` | They hide real failures (bug 13). |
| Unused frontend code | `setMockMode`, `getIsMockMode`, `getGcpAuthStatus`, `getAllRecentHistory`, `getCloudCredential`, unused `canAccess*` flags. |
| Unused packages | `@tanstack/react-query`, `zustand`, `clsx`, `tailwind-merge`. |
| Seed section 14 of `01-init.sql` | Seeds were requested removed; it still adds demo clients, a contract and a hardcoded superadmin. |
| Unused docker-compose services | Redis, MinIO, NATS and Vault aren't used by the backend. |
| README claims | "Microsecond latency", "live GCP discovery", "continuous drift engine", "terminates SSH keys" aren't true today. |

## Suggested improvements, in order

1. **Real authentication:** verify credentials against Keycloak, issue a signed session token, enforce roles on the server. Remove the password and Google shortcuts.
2. **One `request()` helper in the frontend:** adds the token, throws on non-2xx, surfaces the backend's error message. Delete the mock fallbacks.
3. **Remove the "first row" fallbacks** (return 400/404), use the logged-in user as reviewer/revoker, validate status transitions, revoke grants on offboarding.
4. **A background task** that expires grants and runs scheduled scans.
5. **Port the real GCP discovery** to Rust; encrypt stored keys.
6. **Use transactions** for multi-step writes; allow clearing nullable fields.
7. **Split the large files** (`api.ts`, the 800–1200 line pages) and turn on `"strict": true`.
