import re
import time
from flask import Blueprint, request, jsonify, session
from werkzeug.security import generate_password_hash, check_password_hash
from . import control

bp = Blueprint("auth", __name__, url_prefix="/api/auth")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def current_user():
    uid = session.get("user_id")
    if not uid:
        return None
    conn = control.get_control_conn()
    row = conn.execute("SELECT id, email, plan, created_at FROM users WHERE id=?", (uid,)).fetchone()
    conn.close()
    return dict(row) if row else None


def require_auth():
    user = current_user()
    if not user:
        return None, (jsonify({"error": "Not authenticated"}), 401)
    return user, None


@bp.post("/signup")
def signup():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    if not EMAIL_RE.match(email):
        return jsonify({"error": "Enter a valid email address."}), 400
    if len(password) < 8:
        return jsonify({"error": "Password must be at least 8 characters."}), 400

    conn = control.get_control_conn()
    existing = conn.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
    if existing:
        conn.close()
        return jsonify({"error": "An account with that email already exists."}), 409

    uid = control.new_id()
    conn.execute(
        "INSERT INTO users (id, email, password_hash, plan, created_at) VALUES (?,?,?,?,?)",
        (uid, email, generate_password_hash(password), "free", control.now()),
    )
    conn.commit()
    conn.close()
    session["user_id"] = uid
    return jsonify({"id": uid, "email": email, "plan": "free"}), 201


@bp.post("/login")
def login():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    conn = control.get_control_conn()
    row = conn.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    conn.close()
    if not row or not check_password_hash(row["password_hash"], password):
        return jsonify({"error": "Invalid email or password."}), 401
    session["user_id"] = row["id"]
    return jsonify({"id": row["id"], "email": row["email"], "plan": row["plan"]})


@bp.post("/logout")
def logout():
    session.clear()
    return jsonify({"ok": True})


@bp.get("/me")
def me():
    user = current_user()
    if not user:
        return jsonify({"user": None})
    return jsonify({"user": user})
