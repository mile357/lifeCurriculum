"""LifeCurriculum HTTP server (Python 3 stdlib ThreadingHTTPServer)."""

from __future__ import annotations

import io
import json
import mimetypes
import os
import shutil
import signal
import sqlite3
import sys
import tempfile
import threading
import traceback
import urllib.error
import urllib.parse
import zipfile
from datetime import datetime, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from lc_engine.auth import (
    SESSION_COOKIE_NAME,
    SESSION_TTL_DAYS,
    AppError,
    AuthError,
    ForbiddenError,
    NotFoundError,
    RateLimitError,
    UnsupportedMediaTypeError,
    ValidationError,
    bootstrap_admin,
    create_user,
    delete_user,
    get_bootstrap_status,
    get_session_user,
    login_user,
    logout_session,
    restore_user,
    update_user,
    update_user_preferences,
    verify_user_pin,
)
from lc_engine.db import DB_LOCK, get_connection, init_db
from lc_engine.graph import get_quiz_schema_version
from lc_engine.ledger import (
    acknowledge_celebrations,
    build_learner_state,
    commit_rollback,
    get_active_skill_ids,
    get_audit_log,
    get_latest_placement_submission,
    grant_endorsement,
    list_admin_users_with_stats,
    list_pending_placements,
    preview_rollback,
    review_placement_submission,
    set_user_tree_visibility,
    submit_placement_quiz,
    toggle_active_skill,
    undo_rollback,
)
from lc_engine.packs import create_custom_skill, get_packs_dir, load_catalog, save_override, set_pack_disabled
from lc_engine.sync import (
    apply_github_sync,
    check_all_github_syncs,
    check_github_sync,
    inspect_github_repo,
    install_packs_from_session,
    list_pack_sources,
    remove_pack,
    save_pack_source,
)

ROOT_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT_DIR / "public"
THEMES_DIR = PUBLIC_DIR / "themes"

CSP_HEADER = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "font-src 'self' data:; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "frame-ancestors 'self'"
)

MAX_JSON_BODY_BYTES = 2 * 1024 * 1024

MIME_OVERRIDES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
}


def discover_themes(themes_dir: Path = THEMES_DIR) -> List[Dict[str, Any]]:
    """Auto-discover public/themes/*/theme.json matching HeyJournal contract."""
    if not themes_dir.is_dir():
        return []
    themes: List[Dict[str, Any]] = []
    for entry in sorted(themes_dir.iterdir(), key=lambda p: p.name.lower()):
        if not entry.is_dir():
            continue
        manifest = entry / "theme.json"
        if not manifest.is_file():
            continue
        try:
            with manifest.open("r", encoding="utf-8") as fh:
                data = json.load(fh)
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(data, dict):
            continue
        theme_id = str(data.get("id") or entry.name).strip()
        stylesheet = str(data.get("stylesheet") or "theme.css").strip().lstrip("/")
        item = dict(data)
        item["id"] = theme_id
        item.setdefault("name", theme_id.title())
        item["stylesheetUrl"] = f"/themes/{entry.name}/{stylesheet}"
        themes.append(item)

    themes.sort(key=lambda t: (int(t.get("order", 999)), str(t.get("name", "")).lower()))
    return themes


def compute_default_view(user: Dict[str, Any], active_skill_count: int) -> str:
    if user.get("role") == "admin":
        return "admin"
    return "home" if active_skill_count > 0 else "tree"


def _parse_int_param(value: Any, name: str) -> int:
    try:
        return int(value)
    except (TypeError, ValueError) as exc:
        raise ValidationError(f"Invalid integer for {name}.") from exc


def _parse_optional_int(value: Optional[str], name: str) -> Optional[int]:
    if value is None or str(value).strip() == "":
        return None
    return _parse_int_param(value, name)


class LifeCurriculumServer(ThreadingHTTPServer):
    """Threaded HTTP server carrying shared SQLite connection and public directory."""

    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: Tuple[str, int],
        RequestHandlerClass: Any,
        conn: Optional[sqlite3.Connection] = None,
        public_dir: Path = PUBLIC_DIR,
        packs_dir: Optional[Path] = None,
    ) -> None:
        self.conn = conn if conn is not None else init_db(get_connection())
        self.public_dir = Path(public_dir)
        self.packs_dir = Path(packs_dir) if packs_dir is not None else None
        super().__init__(server_address, RequestHandlerClass)


class LifeCurriculumHandler(BaseHTTPRequestHandler):
    """REST API + CSP-safe static file handler."""

    server: LifeCurriculumServer
    timeout = 30

    def _conn(self) -> sqlite3.Connection:
        return self.server.conn

    def _public_dir(self) -> Path:
        return self.server.public_dir

    def _packs_dir(self) -> Optional[Path]:
        return self.server.packs_dir

    def _read_cookie_token(self) -> Optional[str]:
        raw = self.headers.get("Cookie")
        if not raw:
            return None
        cookie = SimpleCookie()
        try:
            cookie.load(raw)
        except Exception:
            return None
        morsel = cookie.get(SESSION_COOKIE_NAME)
        return morsel.value if morsel is not None else None

    def _current_user(self) -> Optional[Dict[str, Any]]:
        return get_session_user(self._conn(), self._read_cookie_token())

    def _require_auth(self) -> Dict[str, Any]:
        user = self._current_user()
        if user is None:
            raise AuthError("Authentication required.")
        return user

    def _require_admin(self) -> Dict[str, Any]:
        user = self._require_auth()
        if user["role"] != "admin":
            raise ForbiddenError("Admin role required.")
        return user

    def _verify_same_origin(self) -> None:
        """Reject cross-origin browser mutations when an Origin header is supplied."""
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return
        host = (self.headers.get("Host") or "").strip().lower()
        if not host:
            return
        parsed = urllib.parse.urlparse(origin)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ForbiddenError("Invalid request Origin.")
        if parsed.netloc.lower() != host:
            raise ForbiddenError("Cross-origin requests are not allowed.")

    def _read_json_body(self) -> Dict[str, Any]:
        raw_len = self.headers.get("Content-Length")
        if raw_len is None or raw_len.strip() == "" or raw_len.strip() == "0":
            return {}
        try:
            length = int(raw_len)
        except ValueError as exc:
            raise ValidationError("Invalid Content-Length.") from exc
        if length < 0 or length > MAX_JSON_BODY_BYTES:
            raise ValidationError("Request payload too large.")
        if length > 0:
            ctype = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            if ctype != "application/json":
                raise UnsupportedMediaTypeError("Content-Type must be application/json.")
        raw = self.rfile.read(length)
        if not raw.strip():
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValidationError("Invalid JSON request body.") from exc
        if not isinstance(data, dict):
            raise ValidationError("JSON body must be an object.")
        return data

    def _send_json(
        self,
        status: int,
        payload: Any,
        extra_headers: Optional[List[Tuple[str, str]]] = None,
    ) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "same-origin")
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _send_binary(
        self,
        status: int,
        data: bytes,
        content_type: str,
        extra_headers: Optional[List[Tuple[str, str]]] = None,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "same-origin")
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _build_admin_backup_zip(self) -> Tuple[bytes, str]:
        """Create a consistent SQLite backup + optional packs/local-custom/ zip archive."""
        conn = self._conn()
        packs_root = get_packs_dir(self._packs_dir())
        tmp_dir = Path(tempfile.mkdtemp(prefix="lc_backup_"))
        try:
            backup_db_path = tmp_dir / "lifecurriculum.db"
            with DB_LOCK:
                dest_conn = sqlite3.connect(str(backup_db_path))
                try:
                    conn.backup(dest_conn)
                finally:
                    dest_conn.close()

            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.write(backup_db_path, arcname="lifecurriculum.db")
                local_custom = packs_root / "local-custom"
                if local_custom.is_dir():
                    local_custom_resolved = local_custom.resolve()
                    for item in sorted(local_custom.rglob("*")):
                        if not item.is_file() or item.is_symlink():
                            continue
                        try:
                            rel = item.resolve().relative_to(local_custom_resolved)
                        except ValueError:
                            continue
                        zf.write(item, arcname=f"packs/local-custom/{rel.as_posix()}")

            stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
            filename = f"lifecurriculum-backup-{stamp}.zip"
            return buf.getvalue(), filename
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def _use_secure_cookie(self) -> bool:
        if os.environ.get("LC_SECURE_COOKIES", "").strip().lower() in ("1", "true", "yes"):
            return True
        forwarded_proto = (self.headers.get("X-Forwarded-Proto") or "").split(",")[0].strip().lower()
        return forwarded_proto == "https"

    def _session_cookie_header(self, token: str) -> Tuple[str, str]:
        max_age = SESSION_TTL_DAYS * 86400
        secure_attr = "; Secure" if self._use_secure_cookie() else ""
        return (
            "Set-Cookie",
            f"{SESSION_COOKIE_NAME}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={max_age}{secure_attr}",
        )

    def _clear_cookie_header(self) -> Tuple[str, str]:
        secure_attr = "; Secure" if self._use_secure_cookie() else ""
        return (
            "Set-Cookie",
            f"{SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0{secure_attr}",
        )

    def _handle_exception(self, exc: Exception) -> None:
        if isinstance(exc, RateLimitError):
            self._send_json(
                exc.status_code,
                {"error": str(exc), "retry_after": exc.retry_after},
                extra_headers=[("Retry-After", str(exc.retry_after))],
            )
        elif isinstance(exc, AppError):
            self._send_json(exc.status_code, {"error": str(exc)})
        elif isinstance(exc, ValueError):
            self._send_json(400, {"error": str(exc)})
        elif isinstance(exc, LookupError):
            self._send_json(404, {"error": str(exc)})
        elif isinstance(exc, urllib.error.URLError):
            self._send_json(502, {"error": f"Upstream network error: {exc.reason}"})
        else:
            traceback.print_exc(file=sys.stderr)
            self._send_json(500, {"error": "Internal server error."})

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/"):
            try:
                self._dispatch_api("GET", path, parsed.query)
            except Exception as exc:
                self._handle_exception(exc)
            return
        self._serve_static(path)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if not parsed.path.startswith("/api/"):
            self._send_json(404, {"error": "Endpoint not found."})
            return
        try:
            self._verify_same_origin()
            self._dispatch_api("POST", parsed.path, parsed.query)
        except Exception as exc:
            self._handle_exception(exc)

    def do_PUT(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if not parsed.path.startswith("/api/"):
            self._send_json(404, {"error": "Endpoint not found."})
            return
        try:
            self._verify_same_origin()
            self._dispatch_api("PUT", parsed.path, parsed.query)
        except Exception as exc:
            self._handle_exception(exc)

    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if not parsed.path.startswith("/api/"):
            self._send_json(404, {"error": "Endpoint not found."})
            return
        try:
            self._verify_same_origin()
            self._dispatch_api("DELETE", parsed.path, parsed.query)
        except Exception as exc:
            self._handle_exception(exc)

    def _serve_static(self, url_path: str) -> None:
        pub_root = self._public_dir().resolve()
        decoded_path = urllib.parse.unquote(url_path)
        if "\x00" in decoded_path:
            self._send_json(403, {"error": "Forbidden path."})
            return
        rel = decoded_path.lstrip("/")
        if not rel or decoded_path.endswith("/"):
            rel = "index.html" if not rel else f"{rel}index.html"
        target = (pub_root / rel).resolve()
        try:
            target.relative_to(pub_root)
        except ValueError:
            self._send_json(403, {"error": "Forbidden path."})
            return

        if not target.is_file():
            self._send_json(404, {"error": "File not found."})
            return

        ext = target.suffix.lower()
        mime = MIME_OVERRIDES.get(ext) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        data = target.read_bytes()

        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "same-origin")
        if ext == ".html":
            self.send_header("Content-Security-Policy", CSP_HEADER)
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Cache-Control", "public, max-age=3600")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _dispatch_api(self, method: str, path: str, query_str: str) -> None:
        conn = self._conn()
        packs_dir = self._packs_dir()
        qs = urllib.parse.parse_qs(query_str, keep_blank_values=False)

        # --- Health, Auth & Themes ---
        if method == "GET" and path == "/api/health":
            with DB_LOCK:
                conn.execute("SELECT 1").fetchone()
            self._send_json(200, {"ok": True})
            return

        if method == "GET" and path == "/api/themes":
            themes = discover_themes(self._public_dir() / "themes")
            self._send_json(200, {"themes": themes})
            return

        if method == "GET" and path == "/api/auth/bootstrap-status":
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            self._send_json(200, get_bootstrap_status(conn, catalog=catalog))
            return

        if method == "POST" and path == "/api/auth/bootstrap":
            body = self._read_json_body()
            user, token = bootstrap_admin(conn, body.get("name"), body.get("pin"))
            self._send_json(
                201,
                {"user": user, "active_skill_count": 0, "default_view": "admin"},
                extra_headers=[self._session_cookie_header(token)],
            )
            return

        if method == "POST" and path == "/api/auth/login":
            body = self._read_json_body()
            user, token = login_user(
                conn,
                user_id=body.get("user_id"),
                name=body.get("name"),
                pin=body.get("pin", ""),
            )
            active_count = len(get_active_skill_ids(conn, user["id"]))
            self._send_json(
                200,
                {
                    "user": user,
                    "active_skill_count": active_count,
                    "default_view": compute_default_view(user, active_count),
                },
                extra_headers=[self._session_cookie_header(token)],
            )
            return

        if method == "POST" and path == "/api/auth/logout":
            logout_session(conn, self._read_cookie_token())
            self._send_json(200, {"ok": True}, extra_headers=[self._clear_cookie_header()])
            return

        if method == "GET" and path == "/api/auth/me":
            user = self._require_auth()
            active_count = len(get_active_skill_ids(conn, user["id"]))
            self._send_json(
                200,
                {
                    "user": user,
                    "preferences": {
                        "themeId": user["themeId"],
                        "theme": user["theme"],
                        "accentColor": user["accentColor"],
                    },
                    "active_skill_count": active_count,
                    "default_view": compute_default_view(user, active_count),
                },
            )
            return

        if method == "PUT" and path == "/api/me/preferences":
            user = self._require_auth()
            body = self._read_json_body()
            theme_id = body.get("themeId", body.get("theme_id"))
            theme_mode = body.get("theme", body.get("theme_mode"))
            accent_color = body.get("accentColor", body.get("accent_color"))
            updated = update_user_preferences(
                conn, user["id"], theme_id=theme_id, theme_mode=theme_mode, accent_color=accent_color
            )
            self._send_json(
                200,
                {
                    "user": updated,
                    "preferences": {
                        "themeId": updated["themeId"],
                        "theme": updated["theme"],
                        "accentColor": updated["accentColor"],
                    },
                },
            )
            return

        # --- Learner State, Active Skills & Endorsements ---
        if method == "GET" and path == "/api/state":
            user = self._require_auth()
            req_learner = _parse_optional_int(qs.get("learner_id", [None])[0], "learner_id")
            if req_learner is not None and req_learner != user["id"]:
                if user["role"] != "admin":
                    raise ForbiddenError("Only admins can inspect another learner's state.")
                target_id = req_learner
            else:
                target_id = user["id"]
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            state = build_learner_state(
                conn,
                target_id,
                catalog,
                include_approvers=True,
                viewer_is_self=(target_id == user["id"]),
            )
            self._send_json(200, state)
            return

        if method == "POST" and path == "/api/me/celebrations/ack":
            user = self._require_auth()
            body = self._read_json_body()
            scope = str(body.get("scope") or "both").strip().lower()
            source_ids = body.get("source_skill_ids")
            if source_ids is not None and not isinstance(source_ids, list):
                raise ValidationError("source_skill_ids must be a list of skill IDs.")
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            celebrations = acknowledge_celebrations(
                conn,
                user["id"],
                catalog,
                scope=scope,
                source_skill_ids=source_ids,
            )
            self._send_json(200, {"celebrations": celebrations})
            return

        if method == "POST" and path == "/api/active-skills/toggle":
            user = self._require_auth()
            body = self._read_json_body()
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            active_ids, is_active = toggle_active_skill(
                conn, user["id"], body.get("skill_id", ""), catalog=catalog
            )
            self._send_json(200, {"active_skill_ids": active_ids, "is_active": is_active})
            return

        if method == "PUT" and path == "/api/me/trees":
            user = self._require_auth()
            body = self._read_json_body()
            req_learner = _parse_optional_int(body.get("learner_id"), "learner_id")
            if req_learner is not None and req_learner != user["id"]:
                if user["role"] != "admin":
                    raise ForbiddenError("Only admins can update another learner's skill trees.")
                target_id = req_learner
            else:
                target_id = user["id"]
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            result = set_user_tree_visibility(
                conn,
                target_id,
                body.get("tree_id", ""),
                body.get("visible"),
                catalog=catalog,
            )
            self._send_json(200, result)
            return

        if method == "POST" and path == "/api/endorsements":
            user = self._require_auth()
            body = self._read_json_body()
            target_learner_id = _parse_int_param(
                body.get("learner_id", user["id"]), "learner_id"
            )
            skill_id = body.get("skill_id", "")
            level = body.get("level")
            approver_id_raw = body.get("approver_id")
            approver_pin = body.get("approver_pin")

            if approver_pin is not None and str(approver_pin) != "":
                if approver_id_raw is None:
                    raise ValidationError("approver_id is required when approver_pin is provided.")
                approver = verify_user_pin(conn, _parse_int_param(approver_id_raw, "approver_id"), str(approver_pin))
                approver_id = approver["id"]
            elif user["role"] == "admin" and (
                approver_id_raw is None or _parse_int_param(approver_id_raw, "approver_id") == user["id"]
            ):
                approver_id = user["id"]
            else:
                raise AuthError("Approver PIN is required for inline sign-off.")

            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            endorsement = grant_endorsement(
                conn, target_learner_id, skill_id, level, approver_id, catalog
            )
            state = build_learner_state(conn, target_learner_id, catalog, include_approvers=True)
            updated_skill = next((s for s in state["skills"] if s["id"] == skill_id), None)
            self._send_json(
                201,
                {
                    "endorsement": endorsement,
                    "skill": updated_skill,
                    "rpg": state["rpg"],
                    "eligible_approvers_by_skill": state["eligible_approvers_by_skill"],
                },
            )
            return

        # --- Placement Quizzes ---
        parts = [p for p in path.split("/") if p]
        # /api/domains/<domain_id>/quiz
        if method == "GET" and len(parts) == 4 and parts[0] == "api" and parts[1] == "domains" and parts[3] == "quiz":
            user = self._require_auth()
            domain_id = urllib.parse.unquote(parts[2])
            req_learner = _parse_optional_int(qs.get("learner_id", [None])[0], "learner_id")
            if req_learner is not None and req_learner != user["id"]:
                if user["role"] != "admin":
                    raise ForbiddenError("Only admins can inspect another learner's quiz.")
                target_id = req_learner
            else:
                target_id = user["id"]
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            if domain_id not in catalog.get("domains", {}):
                raise NotFoundError(f"Domain '{domain_id}' not found.")
            quiz = catalog.get("quizzes", {}).get(domain_id)
            if quiz is None:
                raise NotFoundError(f"No placement quiz found for domain '{domain_id}'.")
            payload = dict(quiz)
            payload["schema_version"] = get_quiz_schema_version(quiz)
            payload["max_level"] = 2.0
            payload["latest_submission"] = get_latest_placement_submission(conn, target_id, domain_id)
            self._send_json(200, payload)
            return

        # /api/domains/<domain_id>/quiz/submit
        if (
            method == "POST"
            and len(parts) == 5
            and parts[0] == "api"
            and parts[1] == "domains"
            and parts[3] == "quiz"
            and parts[4] == "submit"
        ):
            user = self._require_auth()
            domain_id = urllib.parse.unquote(parts[2])
            body = self._read_json_body()

            req_learner = body.get("learner_id")
            if req_learner is not None:
                parsed_lid = _parse_int_param(req_learner, "learner_id")
                if parsed_lid != user["id"] and user["role"] != "admin":
                    raise ForbiddenError("Only admins can submit placement quizzes for another learner.")
                target_learner_id = parsed_lid
            else:
                target_learner_id = user["id"]

            approver_id_raw = body.get("approver_id")
            approver_pin = body.get("approver_pin")
            confirm_immediately = bool(body.get("confirm_immediately", False))

            confirmed_by_admin_id: Optional[int] = None
            if approver_pin is not None and str(approver_pin) != "":
                if approver_id_raw is None:
                    raise ValidationError("approver_id is required when approver_pin is provided.")
                # PBKDF2 PIN check runs strictly outside DB_LOCK
                approver = verify_user_pin(
                    conn, _parse_int_param(approver_id_raw, "approver_id"), str(approver_pin)
                )
                if approver["role"] != "admin":
                    raise ForbiddenError("Only an Admin Guide can immediately confirm placement quizzes.")
                confirmed_by_admin_id = approver["id"]
            elif confirm_immediately:
                if user["role"] != "admin":
                    raise ForbiddenError("Admin session or Guide PIN is required for immediate confirmation.")
                if approver_id_raw is not None and _parse_int_param(approver_id_raw, "approver_id") != user["id"]:
                    raise AuthError("Approver PIN is required to confirm as another Guide.")
                confirmed_by_admin_id = user["id"]
            elif approver_id_raw is not None:
                raise AuthError("Approver PIN is required for inline Guide confirmation.")

            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            sub = submit_placement_quiz(
                conn,
                target_learner_id,
                domain_id,
                body.get("proposals"),
                catalog,
                confirmed_by_admin_id=confirmed_by_admin_id,
            )
            if confirmed_by_admin_id is not None:
                endorsed_count = sum(
                    1 for p in sub["proposals"] if float(p.get("proposed_level", 0.0)) > 0.0
                )
                state = build_learner_state(conn, target_learner_id, catalog, include_approvers=False)
                self._send_json(
                    201,
                    {
                        "submission": sub,
                        "confirmed": True,
                        "endorsed_count": endorsed_count,
                        "rpg": state["rpg"],
                    },
                )
            else:
                self._send_json(201, {"submission": sub, "confirmed": False})
            return

        # /api/admin/placements
        if method == "GET" and path == "/api/admin/placements":
            self._require_admin()
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            self._send_json(200, {"placements": list_pending_placements(conn, catalog)})
            return

        # /api/admin/placements/<id>/review
        if (
            method == "POST"
            and len(parts) == 5
            and parts[0] == "api"
            and parts[1] == "admin"
            and parts[2] == "placements"
            and parts[4] == "review"
        ):
            admin = self._require_admin()
            sub_id = _parse_int_param(parts[3], "submission_id")
            body = self._read_json_body()
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            res = review_placement_submission(conn, sub_id, admin["id"], body.get("decisions"), catalog)
            self._send_json(200, res)
            return

        # --- Admin: Backup ---
        if method == "GET" and path == "/api/admin/backup":
            self._require_admin()
            zip_bytes, filename = self._build_admin_backup_zip()
            self._send_binary(
                200,
                zip_bytes,
                "application/zip",
                extra_headers=[
                    ("Content-Disposition", f'attachment; filename="{filename}"'),
                ],
            )
            return

        # --- Admin: Users ---
        if method == "GET" and path == "/api/admin/users":
            self._require_admin()
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            self._send_json(200, {"users": list_admin_users_with_stats(conn, catalog)})
            return

        if method == "POST" and path == "/api/admin/users":
            self._require_admin()
            body = self._read_json_body()
            created = create_user(conn, body.get("name"), body.get("role"), body.get("pin"))
            self._send_json(201, {"user": created})
            return

        if len(parts) == 4 and parts[0] == "api" and parts[1] == "admin" and parts[2] == "users":
            admin = self._require_admin()
            target_id = _parse_int_param(parts[3], "user_id")
            if method == "PUT":
                body = self._read_json_body()
                updated = update_user(
                    conn,
                    target_id,
                    name=body.get("name"),
                    role=body.get("role"),
                    pin=body.get("pin"),
                )
                self._send_json(200, {"user": updated})
                return
            if method == "DELETE":
                archived = delete_user(conn, target_id, admin["id"])
                self._send_json(200, {"ok": True, "archived": True, "user": archived})
                return

        if (
            method == "POST"
            and len(parts) == 5
            and parts[0] == "api"
            and parts[1] == "admin"
            and parts[2] == "users"
            and parts[4] == "restore"
        ):
            self._require_admin()
            target_id = _parse_int_param(parts[3], "user_id")
            restored = restore_user(conn, target_id)
            self._send_json(200, {"ok": True, "user": restored})
            return

        # --- Admin: Audit & Rollbacks ---
        if method == "GET" and path == "/api/admin/audit":
            self._require_admin()
            approver_id = _parse_optional_int(qs.get("approver_id", [None])[0], "approver_id")
            learner_id = _parse_optional_int(qs.get("learner_id", [None])[0], "learner_id")
            skill_id = qs.get("skill_id", [None])[0]
            inc_raw = qs.get("include_revoked", ["1"])[0]
            include_revoked = str(inc_raw).lower() not in ("0", "false", "no")
            audit = get_audit_log(
                conn,
                approver_id=approver_id,
                learner_id=learner_id,
                skill_id=skill_id,
                include_revoked=include_revoked,
            )
            self._send_json(200, audit)
            return

        if method == "POST" and path == "/api/admin/rollbacks/preview":
            self._require_admin()
            body = self._read_json_body()
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=False)
            preview = preview_rollback(
                conn,
                mode=body.get("mode", ""),
                target_approver_a=body.get("target_approver_a"),
                target_approver_b=body.get("target_approver_b"),
                skill_id=body.get("skill_id"),
                since_ts=body.get("since_ts"),
                until_ts=body.get("until_ts"),
                catalog=catalog,
            )
            self._send_json(200, preview)
            return

        if method == "POST" and path == "/api/admin/rollbacks":
            admin = self._require_admin()
            body = self._read_json_body()
            res = commit_rollback(
                conn,
                admin_id=admin["id"],
                mode=body.get("mode", ""),
                target_approver_a=body.get("target_approver_a"),
                target_approver_b=body.get("target_approver_b"),
                skill_id=body.get("skill_id"),
                since_ts=body.get("since_ts"),
                until_ts=body.get("until_ts"),
                reason=body.get("reason", ""),
                endorsement_ids=body.get("endorsement_ids"),
            )
            self._send_json(201, res)
            return

        if (
            method == "POST"
            and len(parts) == 5
            and parts[0] == "api"
            and parts[1] == "admin"
            and parts[2] == "rollbacks"
            and parts[4] == "undo"
        ):
            admin = self._require_admin()
            batch_id = _parse_int_param(parts[3], "batch_id")
            res = undo_rollback(conn, batch_id, admin["id"])
            self._send_json(200, res)
            return

        # --- Admin: Curriculum Customization & GitHub Sync ---
        if method == "GET" and path == "/api/admin/curriculum":
            self._require_admin()
            catalog = load_catalog(conn, packs_dir=packs_dir, include_disabled=True)
            self._send_json(200, catalog)
            return

        if method == "PUT" and path == "/api/admin/curriculum/override":
            self._require_admin()
            body = self._read_json_body()
            override_data = (
                {}
                if ("override_data" in body and body["override_data"] is None)
                else body.get("override_data")
            )
            extra_kwargs: Dict[str, Any] = {"packs_dir": packs_dir} if packs_dir is not None else {}
            saved = save_override(
                conn,
                entity_type=body.get("entity_type", ""),
                entity_id=body.get("entity_id", ""),
                pack_id=body.get("pack_id", ""),
                disabled=body.get("disabled"),
                override_data=override_data,
                base_hash=body.get("base_hash"),
                **extra_kwargs,
            )
            self._send_json(200, {"override": saved})
            return

        if method == "POST" and path == "/api/admin/curriculum/custom-skill":
            self._require_admin()
            body = self._read_json_body()
            created = create_custom_skill(
                conn,
                domain_id=body.get("domain_id", ""),
                name=body.get("name", ""),
                summary=body.get("summary", ""),
                unlock_rules=body.get("unlock_rules"),
                scale=body.get("scale"),
                packs_dir=packs_dir,
                skill_type=body.get("skill_type"),
                resources=body.get("resources"),
            )
            self._send_json(201, {"skill": created})
            return

        if method == "GET" and path == "/api/admin/sync/sources":
            self._require_admin()
            self._send_json(200, {"sources": list_pack_sources(conn)})
            return

        if method == "POST" and path == "/api/admin/sync/sources":
            self._require_admin()
            body = self._read_json_body()
            saved = save_pack_source(
                conn,
                pack_id=body.get("pack_id", ""),
                repo_url=body.get("repo_url", ""),
                branch=body.get("branch", "main"),
                subpath=body.get("subpath", ""),
            )
            self._send_json(200, {"source": saved})
            return

        if method == "POST" and path == "/api/admin/sync/check-all":
            self._require_admin()
            report = check_all_github_syncs(conn, packs_dir=packs_dir)
            self._send_json(200, report)
            return

        if method == "POST" and path == "/api/admin/sync/check":
            self._require_admin()
            body = self._read_json_body()
            report = check_github_sync(
                conn,
                pack_id=body.get("pack_id"),
                repo_url=body.get("repo_url"),
                branch=body.get("branch", "main"),
                subpath=body.get("subpath", ""),
                packs_dir=packs_dir,
            )
            self._send_json(200, report)
            return

        if method == "POST" and path == "/api/admin/sync/apply":
            self._require_admin()
            body = self._read_json_body()
            raw_resolutions = body.get("resolutions")
            if raw_resolutions is None:
                resolutions: Dict[str, str] = {}
            elif isinstance(raw_resolutions, dict):
                resolutions = raw_resolutions
            else:
                raise ValidationError("resolutions must be an object.")
            res = apply_github_sync(
                conn,
                sync_token=body.get("sync_token", ""),
                resolutions=resolutions,
                packs_dir=packs_dir,
            )
            self._send_json(200, res)
            return

        if method == "POST" and path == "/api/admin/packs/toggle":
            self._require_admin()
            body = self._read_json_body()
            res = set_pack_disabled(
                conn,
                pack_id=body.get("pack_id", ""),
                disabled=bool(body.get("disabled", False)),
                cascade=bool(body.get("cascade", False)),
                packs_dir=packs_dir,
            )
            self._send_json(200, res)
            return

        if method == "POST" and path == "/api/admin/packs/remove":
            self._require_admin()
            body = self._read_json_body()
            res = remove_pack(
                conn,
                pack_id=body.get("pack_id", ""),
                cascade=bool(body.get("cascade", False)),
                packs_dir=packs_dir,
            )
            self._send_json(200, res)
            return

        if method == "POST" and path == "/api/admin/sync/inspect-repo":
            self._require_admin()
            body = self._read_json_body()
            res = inspect_github_repo(
                conn,
                repo_url=body.get("repo_url", ""),
                branch=body.get("branch", "main"),
                subpath=body.get("subpath", ""),
                packs_dir=packs_dir,
            )
            self._send_json(200, res)
            return

        if method == "POST" and path == "/api/admin/sync/install-packs":
            self._require_admin()
            body = self._read_json_body()
            res = install_packs_from_session(
                conn,
                session_token=body.get("session_token", ""),
                pack_ids=body.get("pack_ids") or [],
                packs_dir=packs_dir,
            )
            self._send_json(201, res)
            return

        self._send_json(404, {"error": f"Unknown API route: {method} {path}"})


def run_server(
    host: Optional[str] = None,
    port: Optional[int] = None,
    db_path: Optional[Path] = None,
    public_dir: Path = PUBLIC_DIR,
    packs_dir: Optional[Path] = None,
) -> None:
    bind_host = host or os.environ.get("HOST", "0.0.0.0")
    bind_port = port if port is not None else int(os.environ.get("PORT", "8080"))
    conn = init_db(get_connection(db_path))
    httpd = LifeCurriculumServer(
        (bind_host, bind_port),
        LifeCurriculumHandler,
        conn=conn,
        public_dir=public_dir,
        packs_dir=packs_dir,
    )
    def _handle_sigterm(_signum: int, _frame: Any) -> None:
        # Run shutdown() on a daemon thread so serve_forever() exits cleanly under Docker SIGTERM.
        threading.Thread(target=httpd.shutdown, daemon=True).start()

    prev_sigterm = None
    if threading.current_thread() is threading.main_thread() and hasattr(signal, "SIGTERM"):
        prev_sigterm = signal.signal(signal.SIGTERM, _handle_sigterm)

    print(f"LifeCurriculum listening on http://{bind_host}:{bind_port}", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if prev_sigterm is not None:
            signal.signal(signal.SIGTERM, prev_sigterm)
        httpd.server_close()
        with DB_LOCK:
            try:
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
            except sqlite3.Error:
                pass
            conn.close()


if __name__ == "__main__":
    run_server()
