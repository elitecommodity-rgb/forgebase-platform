"""Public data API: external applications authenticate with a per-project
API key (not the platform session) and query their hosted database over
plain HTTP. This is the part that makes it a *hosting* platform rather than
just an admin UI -- someone's app server can talk to their database from
anywhere without ever seeing the SQL console."""
import time
from flask import Blueprint, request, jsonify
from . import control, tenant
from .console import _log

bp = Blueprint("api", __name__, url_prefix="/api/v1")


def _authenticate():
    key = request.headers.get("X-Api-Key") or request.args.get("api_key")
    if not key:
        return None, (jsonify({"error": "Missing API key. Pass it as the X-Api-Key header."}), 401)
    conn = control.get_control_conn()
    row = conn.execute("SELECT * FROM api_keys WHERE key=?", (key,)).fetchone()
    if not row:
        conn.close()
        return None, (jsonify({"error": "Invalid API key."}), 401)
    conn.execute("UPDATE api_keys SET last_used_at=? WHERE id=?", (control.now(), row["id"]))
    conn.commit()
    conn.close()
    return dict(row), None


@bp.post("/query")
def query():
    key_row, err = _authenticate()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    sql_text = data.get("sql") or ""
    if not sql_text.strip():
        return jsonify({"error": "Body must include a 'sql' field."}), 400

    project_id = key_row["project_id"]
    t0 = time.perf_counter()
    outcome = tenant.run_sql(project_id, sql_text)
    duration_ms = round((time.perf_counter() - t0) * 1000, 2)
    _log(project_id, "api", sql_text, outcome["ok"], outcome.get("error"), duration_ms)
    outcome["duration_ms"] = duration_ms
    status = 200 if outcome["ok"] else 400
    return jsonify(outcome), status


@bp.get("/tables")
def api_tables():
    key_row, err = _authenticate()
    if err:
        return err
    return jsonify({"tables": tenant.list_tables(key_row["project_id"])})


@bp.get("/tables/<table_name>/rows")
def api_table_rows(table_name):
    key_row, err = _authenticate()
    if err:
        return err
    limit = request.args.get("limit", default=100, type=int)
    offset = request.args.get("offset", default=0, type=int)
    result = tenant.browse_table(key_row["project_id"], table_name, limit=limit, offset=offset)
    status = 200 if result["ok"] else 404
    return jsonify(result), status
