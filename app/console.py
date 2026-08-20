import time
from flask import Blueprint, request, jsonify
from . import control, tenant
from .auth import require_auth
from .projects import _project_or_404

bp = Blueprint("console", __name__, url_prefix="/api/projects/<project_id>")


def _log(project_id, source, sql_text, ok, error, duration_ms):
    conn = control.get_control_conn()
    conn.execute(
        "INSERT INTO query_log (id, project_id, source, sql_text, ok, error, duration_ms, created_at) "
        "VALUES (?,?,?,?,?,?,?,?)",
        (control.new_id("log_"), project_id, source, sql_text[:2000], 1 if ok else 0, error,
         duration_ms, control.now()),
    )
    conn.commit()
    conn.close()


@bp.post("/query")
def run_query(project_id):
    user, err = require_auth()
    if err:
        return err
    if not _project_or_404(user["id"], project_id):
        return jsonify({"error": "Database not found."}), 404
    data = request.get_json(silent=True) or {}
    sql_text = data.get("sql") or ""
    if not sql_text.strip():
        return jsonify({"error": "Enter a SQL statement to run."}), 400

    t0 = time.perf_counter()
    outcome = tenant.run_sql(project_id, sql_text)
    duration_ms = round((time.perf_counter() - t0) * 1000, 2)
    _log(project_id, "console", sql_text, outcome["ok"], outcome.get("error"), duration_ms)
    outcome["duration_ms"] = duration_ms
    return jsonify(outcome)


@bp.get("/tables")
def get_tables(project_id):
    user, err = require_auth()
    if err:
        return err
    if not _project_or_404(user["id"], project_id):
        return jsonify({"error": "Database not found."}), 404
    return jsonify({"tables": tenant.list_tables(project_id)})


@bp.get("/tables/<table_name>/rows")
def get_table_rows(project_id, table_name):
    user, err = require_auth()
    if err:
        return err
    if not _project_or_404(user["id"], project_id):
        return jsonify({"error": "Database not found."}), 404
    limit = request.args.get("limit", default=100, type=int)
    offset = request.args.get("offset", default=0, type=int)
    result = tenant.browse_table(project_id, table_name, limit=limit, offset=offset)
    if not result["ok"]:
        return jsonify(result), 404
    return jsonify(result)


@bp.get("/log")
def get_log(project_id):
    user, err = require_auth()
    if err:
        return err
    if not _project_or_404(user["id"], project_id):
        return jsonify({"error": "Database not found."}), 404
    conn = control.get_control_conn()
    rows = conn.execute(
        "SELECT source, sql_text, ok, error, duration_ms, created_at FROM query_log "
        "WHERE project_id=? ORDER BY created_at DESC LIMIT 50",
        (project_id,),
    ).fetchall()
    conn.close()
    return jsonify({"log": [dict(r) for r in rows]})
