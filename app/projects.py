import sqlite3
from flask import Blueprint, request, jsonify
from . import control, tenant
from .auth import require_auth

bp = Blueprint("projects", __name__, url_prefix="/api/projects")


def _project_or_404(user_id, project_id):
    conn = control.get_control_conn()
    row = conn.execute(
        "SELECT * FROM projects WHERE id=? AND user_id=?", (project_id, user_id)
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def _serialize(row, include_stats=False):
    d = {"id": row["id"], "name": row["name"], "region": row["region"], "created_at": row["created_at"]}
    if include_stats:
        try:
            tables = tenant.list_tables(row["id"])
            d["table_count"] = len(tables)
            d["row_count"] = sum(t["row_count"] for t in tables)
        except Exception:
            d["table_count"] = 0
            d["row_count"] = 0
        d["size_bytes"] = tenant.db_file_size_bytes(row["id"])
    return d


@bp.get("")
def list_projects():
    user, err = require_auth()
    if err:
        return err
    conn = control.get_control_conn()
    rows = conn.execute(
        "SELECT * FROM projects WHERE user_id=? ORDER BY created_at DESC", (user["id"],)
    ).fetchall()
    conn.close()
    return jsonify({"projects": [_serialize(r, include_stats=True) for r in rows]})


@bp.post("")
def create_project():
    user, err = require_auth()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    if not name:
        return jsonify({"error": "Give your database a name."}), 400
    if len(name) > 60:
        return jsonify({"error": "Name is too long (max 60 characters)."}), 400

    conn = control.get_control_conn()
    count = conn.execute("SELECT COUNT(*) FROM projects WHERE user_id=?", (user["id"],)).fetchone()[0]
    if count >= 10:
        conn.close()
        return jsonify({"error": "Free plan is limited to 10 databases per account."}), 403

    pid = control.new_id("proj_")
    conn.execute(
        "INSERT INTO projects (id, user_id, name, region, created_at) VALUES (?,?,?,?,?)",
        (pid, user["id"], name, "local-sandbox", control.now()),
    )
    # provision the physical isolated sqlite file immediately
    tconn = tenant.get_tenant_conn(pid)
    tconn.execute("PRAGMA journal_mode=WAL")
    tconn.close()

    # issue a default API key so the project is usable via the REST API right away
    key_id = control.new_id("key_")
    key = control.new_api_key()
    conn.execute(
        "INSERT INTO api_keys (id, project_id, key, label, created_at) VALUES (?,?,?,?,?)",
        (key_id, pid, key, "default", control.now()),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
    conn.close()
    out = _serialize(row, include_stats=True)
    out["default_api_key"] = key
    return jsonify(out), 201


@bp.delete("/<project_id>")
def delete_project(project_id):
    user, err = require_auth()
    if err:
        return err
    proj = _project_or_404(user["id"], project_id)
    if not proj:
        return jsonify({"error": "Database not found."}), 404
    conn = control.get_control_conn()
    conn.execute("DELETE FROM projects WHERE id=?", (project_id,))
    conn.commit()
    conn.close()
    path = control.project_db_path(project_id)
    for suffix in ("", "-wal", "-shm"):
        p = path.with_name(path.name + suffix) if suffix else path
        if p.exists():
            p.unlink()
    return jsonify({"ok": True})


@bp.get("/<project_id>/keys")
def list_keys(project_id):
    user, err = require_auth()
    if err:
        return err
    if not _project_or_404(user["id"], project_id):
        return jsonify({"error": "Database not found."}), 404
    conn = control.get_control_conn()
    rows = conn.execute(
        "SELECT id, key, label, created_at, last_used_at FROM api_keys WHERE project_id=? ORDER BY created_at",
        (project_id,),
    ).fetchall()
    conn.close()
    return jsonify({"keys": [dict(r) for r in rows]})


@bp.post("/<project_id>/keys")
def create_key(project_id):
    user, err = require_auth()
    if err:
        return err
    if not _project_or_404(user["id"], project_id):
        return jsonify({"error": "Database not found."}), 404
    data = request.get_json(silent=True) or {}
    label = (data.get("label") or "default").strip()[:40]
    conn = control.get_control_conn()
    key_id = control.new_id("key_")
    key = control.new_api_key()
    conn.execute(
        "INSERT INTO api_keys (id, project_id, key, label, created_at) VALUES (?,?,?,?,?)",
        (key_id, project_id, key, label, control.now()),
    )
    conn.commit()
    conn.close()
    return jsonify({"id": key_id, "key": key, "label": label}), 201


@bp.delete("/<project_id>/keys/<key_id>")
def revoke_key(project_id, key_id):
    user, err = require_auth()
    if err:
        return err
    if not _project_or_404(user["id"], project_id):
        return jsonify({"error": "Database not found."}), 404
    conn = control.get_control_conn()
    conn.execute("DELETE FROM api_keys WHERE id=? AND project_id=?", (key_id, project_id))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})
