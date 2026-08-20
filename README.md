# Forgebase

A working prototype of a SQL / database hosting platform — the kind of product Supabase, PlanetScale, or Neon are. You sign up, create a database, get a real browser-based SQL console, and get an instant REST API + API key so other apps can read/write that database over HTTP.

This is a genuine full-stack build, not a mockup: every account, database, table, and query in the UI is real and persists on disk while the server is running.

## What's actually real here

- **Real accounts.** Email/password signup with hashed passwords and server-side sessions.
- **Real per-tenant databases.** Every "database" you create is its own isolated SQLite file on disk. One user's queries can never reach another user's data — enforced server-side, not just hidden in the UI (see Security below).
- **Real SQL execution.** The console runs actual SQL — `CREATE TABLE`, `INSERT`, `SELECT`, `UPDATE`, `DELETE`, multi-statement scripts, the works — against your own file.
- **A real REST data API.** Every database gets an API key on creation. `POST /api/v1/query` with that key runs SQL and returns JSON, from anywhere — curl, a frontend, a backend job. This is the actual "hosting" part of the product.
- **Real table browsing.** Schema, column types, row counts, and paginated row browsing without writing SQL.

## What's a prototype simplification

- **Storage engine:** each tenant database is SQLite, not a full Postgres/MySQL cluster. Great for a prototype and for small/medium real workloads; a heavy multi-writer production platform would eventually want per-tenant Postgres with pooling.
- **Single process, single machine:** there's no clustering, replication, or backups yet.
- **No billing.** The "free plan, 10 databases" limit is enforced but there's nowhere to upgrade.
- **Dev server:** `run.py` uses Flask's built-in server, which is fine for this sandbox demo but not for real traffic (see Deploying for real, below).

## Project layout

```
forgebase/
  run.py                 entry point
  requirements.txt
  app/
    __init__.py           app factory, route registration
    control.py             control-plane DB (users, projects, api_keys, query_log)
    tenant.py               SQL execution engine against a tenant's isolated file
    auth.py                 signup / login / logout / session
    projects.py              database CRUD, API key management
    console.py               SQL console + schema/table browser endpoints
    api.py                    external REST data API (X-Api-Key auth)
    static/                    app.js, style.css (vanilla JS, no build step)
    templates/index.html        single-page app shell
  data/
    control.db              platform accounts/projects (created on first run)
    dbs/<project_id>.sqlite   one file per hosted database (created on first run)
```

## Running it locally

Requires Python 3.9+.

```bash
cd forgebase
pip install -r requirements.txt
python3 run.py
```

Then open `http://localhost:8420` in a browser. Sign up, create a database, and start running SQL.

## Security model

- Every database file lives at `data/dbs/<server-generated-uuid>.sqlite` — the id is never taken from user input, so there's no path-traversal surface.
- Every project/console endpoint checks the logged-in session owns the project before touching its file; a stranger's request to someone else's project id returns 404, not data.
- The external REST API authenticates by API key only (`X-Api-Key` header), scoped to exactly one project — a key for database A cannot query database B.
- Passwords are hashed with Werkzeug's `generate_password_hash` (salted, never stored or logged in plaintext).
- Query results are capped (500 rows) and statements run with a busy-timeout so one bad query can't hang the server indefinitely.

This was verified during QA: cross-account project access, unauthenticated API access, and a path-traversal attempt on the project id all correctly rejected.

## Deploying this for real (so other people can actually reach it)

Right now this only runs inside this sandbox session, reachable at `localhost` — nobody outside this container can open it. This repo is already deploy-ready for [Render](https://render.com):

- **`Dockerfile`** — builds the app and runs it under `gunicorn` (a real production server, not Flask's dev server), reading `$PORT` and `$WEB_CONCURRENCY` from the environment.
- **`render.yaml`** — a Render Blueprint that provisions the web service, attaches a 1GB persistent disk at `/app/data` (so `data/control.db` and every tenant's SQLite file survive restarts and redeploys), and generates a stable `SECRET_KEY` env var once and reuses it across workers and redeploys.
- **`.dockerignore`** — keeps local dev data (`data/control.db`, `data/dbs/*.sqlite`, `data/secret_key.txt`) out of the built image.

Two multi-worker production bugs were found and fixed while making this deploy-ready, in case you're adapting this pattern elsewhere: (1) the session-signing key used to be regenerated randomly per process, which silently broke logins under `gunicorn -w 2+` depending which worker handled a request — fixed in `app/__init__.py`'s `_get_secret_key()`; (2) the control-plane SQLite connection didn't use WAL mode, which risked "database is locked" errors under concurrent workers — fixed in `app/control.py`'s `get_control_conn()`. Both were verified by actually running `gunicorn -w 3` against a clean virtualenv and confirming a login session survived 12 requests spread across all 3 worker processes.

**To deploy on Render:**
1. Push this folder to a GitHub repo.
2. In the Render dashboard: New → Blueprint → point it at the repo. Render reads `render.yaml` and provisions everything automatically.
3. Once it's live, update the example snippets in `app/static/app.js`'s `wsConnect()` function (they currently reference `localhost:8420`) to your real Render URL.

**Alternative — a VPS**, if you want full control instead: install Python, clone the repo, `pip install -r requirements.txt`, run behind `gunicorn` + `nginx` with a Let's Encrypt TLS cert, keep `data/` on the VPS's persistent disk and back it up, and use systemd to keep `gunicorn` running.

## Extending it

Natural next steps, roughly in order of value:
- Add a "regenerate/copy connection string" helper and per-key usage stats.
- Swap SQLite for per-tenant Postgres schemas if you need heavier concurrent write throughput.
- Add email verification and password reset.
- Add a billing tier (Stripe) once the free-plan cap needs raising for real customers.
- Add row-level query auditing/rate-limiting per API key.
