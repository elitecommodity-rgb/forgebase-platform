"""Execution engine for running SQL against a tenant's isolated database file."""
import sqlite3
import time
from . import control

MAX_ROWS = 500          # cap rows returned to any single query result
STATEMENT_TIMEOUT_S = 5  # busy timeout so a lock can't hang a request forever


def get_tenant_conn(project_id: str) -> sqlite3.Connection:
    path = control.project_db_path(project_id)
    conn = sqlite3.connect(path, timeout=STATEMENT_TIMEOUT_S)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def _split_statements(sql: str):
    """Split a block of SQL text into individual statements on top-level
    semicolons, respecting '...' and "..." string literals and -- / * *\/
    comments so semicolons inside them don't split the statement."""
    stmts = []
    buf = []
    i, n = 0, len(sql)
    in_squote = in_dquote = in_line_comment = in_block_comment = False
    while i < n:
        c = sql[i]
        nxt = sql[i + 1] if i + 1 < n else ""
        if in_line_comment:
            buf.append(c)
            if c == "\n":
                in_line_comment = False
            i += 1
            continue
        if in_block_comment:
            buf.append(c)
            if c == "*" and nxt == "/":
                buf.append(nxt)
                i += 2
                in_block_comment = False
                continue
            i += 1
            continue
        if in_squote:
            buf.append(c)
            if c == "'" and nxt == "'":
                buf.append(nxt)
                i += 2
                continue
            if c == "'":
                in_squote = False
            i += 1
            continue
        if in_dquote:
            buf.append(c)
            if c == '"':
                in_dquote = False
            i += 1
            continue
        if c == "-" and nxt == "-":
            in_line_comment = True
            buf.append(c)
            i += 1
            continue
        if c == "/" and nxt == "*":
            in_block_comment = True
            buf.append(c)
            i += 1
            continue
        if c == "'":
            in_squote = True
            buf.append(c)
            i += 1
            continue
        if c == '"':
            in_dquote = True
            buf.append(c)
            i += 1
            continue
        if c == ";":
            stmt = "".join(buf).strip()
            if stmt:
                stmts.append(stmt)
            buf = []
            i += 1
            continue
        buf.append(c)
        i += 1
    tail = "".join(buf).strip()
    if tail:
        stmts.append(tail)
    return stmts


def run_sql(project_id: str, sql_text: str):
    """Execute one or more SQL statements against a tenant DB.

    Returns a dict describing the outcome of each statement plus, for the
    last statement that produced rows, a columns/rows payload capped at
    MAX_ROWS.
    """
    statements = _split_statements(sql_text)
    if not statements:
        return {"ok": False, "error": "No SQL statements found.", "results": []}

    conn = get_tenant_conn(project_id)
    results = []
    overall_ok = True
    first_error = None
    try:
        for stmt in statements:
            entry = {"sql": stmt, "ok": True, "columns": None, "rows": None,
                      "row_count": None, "truncated": False, "error": None,
                      "duration_ms": None}
            t0 = time.perf_counter()
            try:
                cur = conn.execute(stmt)
                if cur.description:
                    cols = [d[0] for d in cur.description]
                    rows = cur.fetchmany(MAX_ROWS + 1)
                    truncated = len(rows) > MAX_ROWS
                    rows = rows[:MAX_ROWS]
                    entry["columns"] = cols
                    entry["rows"] = [list(r) for r in rows]
                    entry["row_count"] = len(rows)
                    entry["truncated"] = truncated
                else:
                    conn.commit()
                    entry["row_count"] = cur.rowcount if cur.rowcount is not None and cur.rowcount >= 0 else 0
            except sqlite3.Error as e:
                entry["ok"] = False
                entry["error"] = str(e)
                overall_ok = False
                first_error = first_error or str(e)
            entry["duration_ms"] = round((time.perf_counter() - t0) * 1000, 2)
            results.append(entry)
            if not entry["ok"]:
                # stop on first error, like most SQL consoles/psql -1 do
                break
    finally:
        conn.close()

    return {"ok": overall_ok, "error": first_error, "results": results}


def list_tables(project_id: str):
    conn = get_tenant_conn(project_id)
    try:
        cur = conn.execute(
            "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        tables = []
        for row in cur.fetchall():
            count = conn.execute(f'SELECT COUNT(*) FROM "{row["name"]}"').fetchone()[0]
            cols = conn.execute(f'PRAGMA table_info("{row["name"]}")').fetchall()
            tables.append({
                "name": row["name"],
                "create_sql": row["sql"],
                "row_count": count,
                "columns": [
                    {"name": c["name"], "type": c["type"], "notnull": bool(c["notnull"]),
                     "pk": bool(c["pk"]), "default": c["dflt_value"]}
                    for c in cols
                ],
            })
        return tables
    finally:
        conn.close()


def browse_table(project_id: str, table_name: str, limit: int = 100, offset: int = 0):
    conn = get_tenant_conn(project_id)
    try:
        # validate table exists to avoid arbitrary identifier injection
        valid = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table_name,)
        ).fetchone()
        if not valid:
            return {"ok": False, "error": f"No such table: {table_name}"}
        limit = max(1, min(limit, MAX_ROWS))
        cur = conn.execute(f'SELECT * FROM "{table_name}" LIMIT ? OFFSET ?', (limit, offset))
        cols = [d[0] for d in cur.description] if cur.description else []
        rows = [list(r) for r in cur.fetchall()]
        total = conn.execute(f'SELECT COUNT(*) FROM "{table_name}"').fetchone()[0]
        return {"ok": True, "columns": cols, "rows": rows, "total": total, "limit": limit, "offset": offset}
    finally:
        conn.close()


def db_file_size_bytes(project_id: str) -> int:
    path = control.project_db_path(project_id)
    return path.stat().st_size if path.exists() else 0
