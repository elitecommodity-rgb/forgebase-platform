import os
import secrets
from pathlib import Path
from flask import Flask, send_from_directory
from . import control


def _get_secret_key():
    """A stable session-signing key. Multi-worker deployments (gunicorn -w N)
    run each worker as a separate process — if every process picked its own
    random key, a session cookie signed by worker A would fail to validate
    on worker B, and users would get logged out at random. Prefer an
    environment variable (set this in your hosting platform's dashboard,
    e.g. Render's "generate value" env var option) so it's stable across
    both workers and redeploys; otherwise persist one to disk so at least
    all workers in the current deployment agree."""
    env_key = os.environ.get("SECRET_KEY")
    if env_key:
        return env_key
    key_path = control.DATA_DIR / "secret_key.txt"
    if key_path.exists():
        return key_path.read_text().strip()
    key = secrets.token_hex(32)
    key_path.write_text(key)
    return key


def create_app():
    app = Flask(__name__, static_folder="static", template_folder="templates")
    app.config["SECRET_KEY"] = _get_secret_key()
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    app.config["JSON_SORT_KEYS"] = False

    control.init_control_db()

    from .auth import bp as auth_bp
    from .projects import bp as projects_bp
    from .console import bp as console_bp
    from .api import bp as api_bp

    app.register_blueprint(auth_bp)
    app.register_blueprint(projects_bp)
    app.register_blueprint(console_bp)
    app.register_blueprint(api_bp)

    @app.get("/")
    def index():
        return send_from_directory(app.template_folder, "index.html")

    @app.get("/health")
    def health():
        return {"ok": True}

    @app.get("/favicon.ico")
    def favicon():
        return ("", 204)

    return app
