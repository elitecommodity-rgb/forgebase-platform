"""Control-plane database: platform users, database "projects", and API keys.

This is the ONE database the platform itself owns. Every tenant's actual
hosted data lives in its own separate SQLite file under data/dbs/, keyed by
project id -- see tenant.py. Keeping the control plane and the tenant data
physically separate means a bug in someone's SQL console session can never
touch platform accounts or other tenants' data.
"""
import sqlite3
import secrets
import time
import uuid
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DB_DIR = DATA_DIR / "dbs"
CONTROL_DB = DATA_DIR / "control.db"

DATA_DIR.mkdir(exist_ok=True)
DB_DIR.mkdir(exist_ok=True)


def get_control_conn():
    # timeout + WAL: under gunicorn -w N, multiple worker processes open this
    # file concurrently. WAL lets readers proceed while a write is in
    # progress; the timeout makes a writer wait for a lock instead of
    # immediately raising "database is locked".
    conn = sqlite3.connect(CONTROL_DB, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def init_control_db():
    conn = get_control_conn()
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            plan TEXT NOT NULL DEFAULT 'free',
            created_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            region TEXT NOT NULL DEFAULT 'local-sandbox',
            created_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS api_keys (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            key TEXT UNIQUE NOT NULL,
            label TEXT NOT NULL DEFAULT 'default',
            created_at REAL NOT NULL,
            last_used_at REAL
        );

        CREATE TABLE IF NOT EXISTS query_log (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            source TEXT NOT NULL, -- 'console' | 'api'
            sql_text TEXT NOT NULL,
            ok INTEGER NOT NULL,
            error TEXT,
            duration_ms REAL,
            created_at REAL NOT NULL
        );
        """
    )
    conn.commit()
    conn.close()


def new_id(prefix=""):
    return (prefix + uuid.uuid4().hex[:20]) if prefix else uuid.uuid4().hex


def new_api_key():
    return "fb_live_" + secrets.token_urlsafe(28)


def project_db_path(project_id: str) -> Path:
    # project_id is always server-generated (uuid hex), never taken from a
    # user-supplied path fragment, so this is not traversable.
    return DB_DIR / f"{project_id}.sqlite"


def now():
    return time.time()
