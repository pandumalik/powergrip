# PowerGrip

Dashboard for managed service providers: clients, projects, servers, access requests, monitoring and timesheets. Rust (Axum, SQLx) API, React frontend, Postgres, Keycloak sign-in.

## Commands

```bash
./dev.sh                 # start everything locally; ./dev.sh help for the rest
cd backend && cargo fmt --check && cargo clippy --all-targets -- -D warnings
cd backend && cargo test # needs DATABASE_URL, see Tests
cd frontend && npm run typecheck && npm test && npm run build
node simulation/perf.mjs result.json before=<binary> after=<binary>  # compare the speed of two release builds
```

## Layout

- `backend/src/routes/`: one file per resource, with its HTTP handlers and SQL.
- `backend/src/services/`: background work (Keycloak sync, cloud discovery, monitoring, Telegram bots) and shared logic.
- `backend/src/models/`: database rows and request bodies. JSON is camelCase.
- `backend/migrations/`: run automatically when the backend starts.
- `frontend/src/services/api/`: one module per resource. `components/ui/` holds the shared controls; use them instead of native ones.

## Rules

- **Never edit a migration that has run.** SQLx compares checksums, so the backend would refuse to start. Add a new file.
- **Lists send only what a list shows.** In `routes/`, `*_COLUMNS` is for lists and details, and `*_DETAILS` only for one item. Load history and similar data when someone opens it.
- **Never put user input into SQL with `format!`.** Use `$1` and `.bind()`.
- **Check the role in every handler that changes data:** `user.require(ADMIN)?` or `user.require(ADMIN_MANAGER)?`. Employees see only their own access requests and timesheets.
- **Write an audit entry in the same transaction** as a change to an access grant, and a history entry with a change to a server.
- Access status, level and type are enums in `models/access.rs`. They must match the Postgres enums.
- Code has no comments. Use clear names.

## Tests

- Private functions: a `tests` module at the bottom of the same file.
- The API from outside: `backend/tests/`. `#[sqlx::test]` gives every test its own database with all migrations, and deletes it when the test passes.

```bash
docker run -d --rm --name powergrip-test-db -p 127.0.0.1:55434:5432 -e POSTGRES_PASSWORD=test postgres:17-alpine
DATABASE_URL=postgres://postgres:test@127.0.0.1:55434/postgres cargo test
```

Without `DATABASE_URL`, the tests use the one in `backend/.env` and create their temporary databases on that server.
