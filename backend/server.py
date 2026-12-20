"""DataPilot AI Python 3.11 HTTP Server.

Hosts all /api/* routes (authentication, PostgreSQL persistence, rate limiting,
Gemini/OpenAI planning & narration, and deterministic Python analytics) on port
3000. In dev mode (--dev), spawns Vite on an internal localhost port and
proxies frontend assets; in production, serves the built static SPA from dist/.
"""

from __future__ import annotations

import atexit
import http.client
import json
import mimetypes
import os
import re
import signal
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import unquote, urlsplit

BACKEND_DIR = Path(__file__).resolve().parent
ROOT_DIR = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from ai_client import (  # noqa: E402
    AIProviderError,
    DEFAULT_GEMINI_MODEL,
    SUPPORTED_MODELS,
    call_structured_ai,
    get_gemini_api_key,
    get_model_meta,
    get_openai_api_key,
    ping_ai_model,
    resolve_model_id,
    safe_json_parse,
)
from analysis_engine import (  # noqa: E402
    APPROVED_OPERATIONS,
    build_unsupported_result,
    execute_analysis_plan,
)
from auth_crypto import (  # noqa: E402
    OTP_TTL_SECONDS,
    RESEND_COOLDOWN_SECONDS,
    RESET_TOKEN_TTL_SECONDS,
    compute_password_version,
    generate_reset_token,
    generate_six_digit_code,
    hash_password,
    hash_reset_secret,
    mask_email,
    sign_session_token,
    timing_safe_hex_equal,
    validate_password_strength,
    verify_password,
)
from auth_middleware import AuthError, authenticate_bearer_header  # noqa: E402
from email_service import (  # noqa: E402
    EmailDeliveryError,
    is_email_delivery_configured,
    log_smtp_startup_status,
    send_password_reset_code_email,
)
from pg_driver import is_sql_configured  # noqa: E402
from repository import (  # noqa: E402
    clear_history_for_user,
    consume_reset_token_and_change_password,
    create_local_user_account,
    create_password_reset_code_record,
    delete_dataset_for_user,
    delete_history_item_for_user,
    delete_report_for_user,
    find_user_by_email,
    find_user_by_uid,
    find_user_by_username,
    find_user_by_username_or_email,
    get_latest_active_reset_code_record,
    get_latest_reset_code_created_at,
    get_or_create_user,
    get_preferences_for_user,
    increment_reset_code_attempt,
    invalidate_reset_code_record,
    list_datasets_for_user,
    list_history_for_user,
    list_reports_for_user,
    mark_reset_code_verified,
    save_dataset_for_user,
    save_history_for_user,
    save_report_for_user,
    upsert_preferences_for_user,
)

MAX_JSON_BYTES = 6 * 1024 * 1024
RATE_WINDOW_SEC = 60.0
RATE_MAX_REQUESTS = 25

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,32}$")
PHONE_RE = re.compile(r"^[+]?[\d\s().-]{7,20}$")

_RATE_LOCK = threading.Lock()
_RATE_BUCKETS: Dict[str, List[float]] = {}

_RESET_COOLDOWN_LOCK = threading.Lock()
_RESET_COOLDOWN_MAP: Dict[str, datetime] = {}


def check_reset_cooldown_remaining(last_sent_at: Optional[datetime], now_utc: Optional[datetime] = None) -> int:
    if RESEND_COOLDOWN_SECONDS <= 0 or not last_sent_at:
        return 0
    now = now_utc or datetime.now(timezone.utc)
    sent_utc = last_sent_at if last_sent_at.tzinfo else last_sent_at.replace(tzinfo=timezone.utc)
    elapsed = (now - sent_utc).total_seconds()
    if elapsed >= RESEND_COOLDOWN_SECONDS:
        return 0
    return max(1, int(RESEND_COOLDOWN_SECONDS - elapsed + 0.999))


def _check_non_user_cooldown(email_hash: str, now_utc: datetime) -> int:
    with _RESET_COOLDOWN_LOCK:
        stale = [
            k
            for k, ts in _RESET_COOLDOWN_MAP.items()
            if (now_utc - ts).total_seconds() >= RESEND_COOLDOWN_SECONDS * 2
        ]
        for k in stale:
            _RESET_COOLDOWN_MAP.pop(k, None)
        return check_reset_cooldown_remaining(_RESET_COOLDOWN_MAP.get(email_hash), now_utc)


def _record_non_user_cooldown(email_hash: str, now_utc: datetime) -> None:
    with _RESET_COOLDOWN_LOCK:
        _RESET_COOLDOWN_MAP[email_hash] = now_utc


def _handle_password_reset_request(
    email: str,
    find_user_fn=find_user_by_email,
    get_last_created_fn=get_latest_reset_code_created_at,
    create_code_fn=create_password_reset_code_record,
    invalidate_code_fn=invalidate_reset_code_record,
    send_email_fn=send_password_reset_code_email,
    is_email_configured_fn=is_email_delivery_configured,
    now_fn=lambda: datetime.now(timezone.utc),
) -> Tuple[int, Dict[str, Any]]:
    clean_email = sanitize_string(email, 160).lower()
    if not EMAIL_RE.match(clean_email):
        return (400, {"error": "Please enter a valid email address."})

    if not is_email_configured_fn():
        return (
            503,
            {
                "error": "Verification email delivery is temporarily unavailable. Please try again later."
            },
        )

    now_utc = now_fn()
    email_key = hash_reset_secret(f"cooldown:{clean_email}")
    user = find_user_fn(clean_email)

    if user:
        last_sent = get_last_created_fn(str(user["email"]))
        retry_after = check_reset_cooldown_remaining(last_sent, now_utc)
        if retry_after > 0:
            return (
                429,
                {
                    "error": f"Please wait {retry_after} seconds before requesting another verification code.",
                    "retryAfterSeconds": retry_after,
                },
            )

        code = generate_six_digit_code()
        code_hash = hash_reset_secret(code)
        expires_at = (
            now_utc + timedelta(seconds=OTP_TTL_SECONDS)
            if OTP_TTL_SECONDS > 0
            else now_utc + timedelta(days=36500)
        )
        try:
            send_email_fn(
                to_email=str(user["email"]),
                code=code,
                username=user.get("username") or user.get("displayName"),
            )
        except EmailDeliveryError as exc:
            return (exc.status_code, {"error": exc.user_message})
        except Exception:
            return (
                503,
                {
                    "error": "We could not send the verification email right now. Please try again later."
                },
            )
        # Persist and activate the OTP ONLY after SMTP/API delivery succeeded.
        create_code_fn(
            user_id=int(user["id"]),
            email=str(user["email"]),
            code_hash=code_hash,
            expires_at=expires_at,
        )
    else:
        retry_after = _check_non_user_cooldown(email_key, now_utc)
        if retry_after > 0:
            return (
                429,
                {
                    "error": f"Please wait {retry_after} seconds before requesting another verification code.",
                    "retryAfterSeconds": retry_after,
                },
            )
        _record_non_user_cooldown(email_key, now_utc)
        expires_at = (
            now_utc + timedelta(seconds=OTP_TTL_SECONDS)
            if OTP_TTL_SECONDS > 0
            else now_utc + timedelta(days=36500)
        )

    return (
        200,
        {
            "ok": True,
            "message": "If an account exists for that email address, a 6-digit verification code has been sent.",
            "maskedEmail": mask_email(clean_email),
            "expiresInSeconds": OTP_TTL_SECONDS if OTP_TTL_SECONDS > 0 else None,
            "resendCooldownSeconds": RESEND_COOLDOWN_SECONDS,
            "expiresAt": expires_at.isoformat().replace("+00:00", "Z") if OTP_TTL_SECONDS > 0 else None,
        },
    )


def _handle_verify_code_logic(
    email: str,
    raw_code: str,
    get_record_fn=get_latest_active_reset_code_record,
    increment_attempt_fn=increment_reset_code_attempt,
    mark_verified_fn=mark_reset_code_verified,
    now_fn=lambda: datetime.now(timezone.utc),
) -> Tuple[int, Dict[str, Any]]:
    clean_email = sanitize_string(email, 160).lower()
    code = re.sub(r"\s+", "", sanitize_string(raw_code, 16))
    if not EMAIL_RE.match(clean_email) or not re.match(r"^\d{6}$", code):
        return (400, {"error": "Enter your email address and the 6-digit verification code."})

    record = get_record_fn(clean_email)
    if not record or not record.get("code_hash"):
        return (
            400,
            {"error": "Invalid or expired verification code. Please request a new code."},
        )

    if OTP_TTL_SECONDS > 0:
        now_utc = now_fn()
        expires_at = record["expires_at"]
        exp_utc = (
            expires_at
            if isinstance(expires_at, datetime) and expires_at.tzinfo
            else expires_at.replace(tzinfo=timezone.utc)
        )
        if now_utc > exp_utc:
            increment_attempt_fn(int(record["id"]), invalidate=True)
            return (
                410,
                {"error": "This verification code has expired. Please request a new code."},
            )

    attempts = int(record.get("attempts") or 0)
    if attempts >= 5:
        increment_attempt_fn(int(record["id"]), invalidate=True)
        return (
            429,
            {
                "error": "Too many invalid attempts. Please request a new verification code."
            },
        )

    expected_hash = hash_reset_secret(code)
    if not timing_safe_hex_equal(expected_hash, str(record["code_hash"])):
        next_attempts = attempts + 1
        increment_attempt_fn(int(record["id"]), invalidate=next_attempts >= 5)
        remaining = 5 - next_attempts
        msg = (
            "Too many invalid attempts. This code has been invalidated; please request a new one."
            if next_attempts >= 5
            else f"Incorrect verification code ({remaining} attempt{'' if remaining == 1 else 's'} remaining)."
        )
        status = 429 if next_attempts >= 5 else 400
        return (status, {"error": msg})

    reset_token = generate_reset_token()
    mark_verified_fn(int(record["id"]), hash_reset_secret(reset_token))
    return (
        200,
        {
            "ok": True,
            "resetToken": reset_token,
            "resetExpiresInSeconds": RESET_TOKEN_TTL_SECONDS,
        },
    )


def _handle_password_update_logic(
    email: str,
    reset_token: str,
    new_password: str,
    confirm_password: str,
    consume_reset_fn=consume_reset_token_and_change_password,
) -> Tuple[int, Dict[str, Any]]:
    clean_email = sanitize_string(email, 160).lower()
    clean_token = sanitize_string(reset_token, 128)
    new_pw = new_password if isinstance(new_password, str) else ""
    confirm = confirm_password if isinstance(confirm_password, str) else ""

    if not EMAIL_RE.match(clean_email) or not clean_token:
        return (400, {"error": "Invalid or expired password reset session. Please restart."})

    strength_error = validate_password_strength(new_pw)
    if strength_error:
        return (400, {"error": strength_error})
    if new_pw != confirm:
        return (400, {"error": "New password and confirm password do not match."})

    updated = consume_reset_fn(
        email=clean_email,
        reset_token_hash=hash_reset_secret(clean_token),
        new_password_hash=hash_password(new_pw),
    )
    if not updated:
        return (
            400,
            {
                "error": "Your password reset session has expired or was already used. Please request a new code."
            },
        )

    return (
        200,
        {
            "ok": True,
            "message": "Password updated successfully. You can now sign in with your new password.",
        },
    )


def load_dotenv_file() -> None:
    env_path = ROOT_DIR / ".env"
    if not env_path.is_file():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except Exception:
        pass


def get_allowed_origins() -> set[str]:
    origins = {
        o.strip().rstrip("/")
        for o in (os.getenv("ALLOWED_ORIGINS") or "").split(",")
        if o.strip()
    }
    app_url = (os.getenv("APP_URL") or "").strip().rstrip("/")
    if app_url:
        origins.add(app_url)
    return origins


def sanitize_dataset_name(raw: Any) -> str:
    s = raw if isinstance(raw, str) else "active-dataset.csv"
    base = re.split(r"[\\/]", s)[-1] or "active-dataset.csv"
    cleaned = re.sub(r'[\x00-\x1f\x7f<>:"/\\|?*]+', "_", base)
    cleaned = re.sub(r"\.{2,}", ".", cleaned).strip()[:140]
    return cleaned or "active-dataset.csv"


def sanitize_string(raw: Any, max_len: int, fallback: str = "") -> str:
    if not isinstance(raw, str):
        return fallback
    return raw.strip()[:max_len]


def normalize_column_kind(raw_kind: Optional[str], raw_type: Optional[str]) -> str:
    k = (raw_kind or "").upper()
    if k in ("NUM", "CAT", "DATE", "TEXT"):
        return k
    t = (raw_type or "").lower()
    if "float" in t or "int" in t or "num" in t:
        return "NUM"
    if "date" in t or "time" in t:
        return "DATE"
    if "cat" in t:
        return "CAT"
    return "TEXT"


def check_rate_limit(client_ip: str) -> Optional[str]:
    now = time.time()
    with _RATE_LOCK:
        active = [ts for ts in _RATE_BUCKETS.get(client_ip, []) if now - ts < RATE_WINDOW_SEC]
        if len(active) >= RATE_MAX_REQUESTS:
            return "Rate limit exceeded. Please wait a minute before running more AI requests."
        active.append(now)
        _RATE_BUCKETS[client_ip] = active
        if len(_RATE_BUCKETS) > 500:
            for k in list(_RATE_BUCKETS.keys()):
                fresh = [ts for ts in _RATE_BUCKETS[k] if now - ts < RATE_WINDOW_SEC]
                if fresh:
                    _RATE_BUCKETS[k] = fresh
                else:
                    _RATE_BUCKETS.pop(k, None)
    return None


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _json_default(obj: Any) -> Any:
    if isinstance(obj, datetime):
        dt = obj if obj.tzinfo else obj.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")


def _build_health_payload() -> Dict[str, Any]:
    py_ver = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
    default_model = resolve_model_id(os.getenv("GEMINI_MODEL"), DEFAULT_GEMINI_MODEL)
    return {
        "status": "operational",
        "httpStatus": 200,
        "geminiConfigured": bool(get_gemini_api_key()),
        "openaiConfigured": bool(get_openai_api_key()),
        "pythonConfigured": True,
        "pythonVersion": py_ver,
        "model": default_model,
        "models": SUPPORTED_MODELS,
        "runtime": f"Python {py_ver} Server + Deterministic Analytics + Gemini & OpenAI API",
        "version": "2.0.0",
        "timestamp": _iso_now(),
    }


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class ViteDevBridge:
    """Manages the Vite frontend dev server subprocess in --dev mode."""

    def __init__(self) -> None:
        self.port: Optional[int] = None
        self.proc: Optional[subprocess.Popen[bytes]] = None

    def start(self) -> int:
        port = _find_free_port()
        npx_bin = "npx.cmd" if os.name == "nt" else "npx"
        env = os.environ.copy()
        self.proc = subprocess.Popen(
            [npx_bin, "vite", "--port", str(port), "--host", "127.0.0.1", "--strictPort"],
            cwd=str(ROOT_DIR),
            env=env,
            shell=False,
        )
        self.port = port
        deadline = time.time() + 12.0
        while time.time() < deadline:
            if self.proc.poll() is not None:
                break
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.3):
                    return port
            except OSError:
                time.sleep(0.15)
        return port

    def stop(self) -> None:
        if self.proc is not None and self.proc.poll() is None:
            try:
                self.proc.terminate()
                self.proc.wait(timeout=3)
            except Exception:
                try:
                    self.proc.kill()
                except Exception:
                    pass
            self.proc = None


_VITE_BRIDGE: Optional[ViteDevBridge] = None


class DataPilotRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep server logs concise without noisy per-asset logging
        pass

    def _client_ip(self) -> str:
        forwarded = self.headers.get("X-Forwarded-For", "")
        if forwarded:
            return forwarded.split(",")[0].strip()
        return self.client_address[0] if self.client_address else "unknown"

    def _cors_headers(self) -> Dict[str, str]:
        origin = (self.headers.get("Origin") or "").strip().rstrip("/")
        host = (self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or "").strip()
        is_same_origin = bool(origin and host and origin in (f"https://{host}", f"http://{host}"))
        if origin and (is_same_origin or origin in get_allowed_origins()):
            return {
                "Access-Control-Allow-Origin": origin,
                "Vary": "Origin",
                "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
                "Access-Control-Allow-Headers": "Content-Type, Authorization",
                "Access-Control-Allow-Credentials": "true",
            }
        return {}

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, default=_json_default).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        for k, v in self._cors_headers().items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _send_empty(self, status: int) -> None:
        self.send_response(status)
        self.send_header("Content-Length", "0")
        for k, v in self._cors_headers().items():
            self.send_header(k, v)
        self.end_headers()

    def _read_json_body(self) -> Optional[Dict[str, Any]]:
        content_len_raw = self.headers.get("Content-Length", "0")
        try:
            content_len = int(content_len_raw)
        except ValueError:
            self._send_json(400, {"error": "Invalid Content-Length header."})
            return None

        if content_len > MAX_JSON_BYTES:
            self._send_json(413, {"error": "Request payload exceeds the 6 MB limit."})
            return None

        raw_bytes = self.rfile.read(content_len) if content_len > 0 else b""
        if not raw_bytes.strip():
            return {}
        try:
            parsed = json.loads(raw_bytes.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "Invalid JSON request body."})
            return None
        if not isinstance(parsed, dict):
            self._send_json(400, {"error": "JSON request body must be an object."})
            return None
        return parsed

    def _require_auth(self) -> Optional[Dict[str, Any]]:
        try:
            principal = authenticate_bearer_header(self.headers.get("Authorization"))
        except AuthError as err:
            self._send_json(err.status_code, {"error": err.message})
            return None

        if principal.get("authType") == "custom" and is_sql_configured():
            try:
                db_user = find_user_by_uid(str(principal.get("uid") or ""))
                if not db_user:
                    self._send_json(401, {"error": "Unauthorized: Account session is no longer valid."})
                    return None
                stored_hash = str(db_user.get("passwordHash") or "")
                if stored_hash:
                    current_ver = compute_password_version(stored_hash)
                    token_ver = str(principal.get("pwdVer") or "")
                    if not token_ver or not timing_safe_hex_equal(
                        hash_reset_secret(token_ver), hash_reset_secret(current_ver)
                    ):
                        self._send_json(
                            401,
                            {
                                "error": "Your session ended because your password was changed. Please sign in again."
                            },
                        )
                        return None
            except Exception as exc:
                print(f"Session verification failed: {type(exc).__name__}", file=sys.stderr)
                self._send_json(503, {"error": "Could not verify your session right now."})
                return None

        return principal

    def _ensure_sql(self) -> bool:
        if not is_sql_configured():
            self._send_json(503, {"error": "Workspace persistence is temporarily unavailable."})
            return False
        return True

    def _resolve_db_user(self, principal: Dict[str, Any]) -> Dict[str, Any]:
        uid = principal.get("uid")
        if not uid:
            raise RuntimeError("Missing authenticated user ID.")
        return get_or_create_user(
            str(uid),
            str(principal.get("email") or ""),
            str(principal.get("name") or ""),
        )

    def _enforce_rate_limit(self) -> bool:
        err = check_rate_limit(self._client_ip())
        if err:
            self._send_json(429, {"error": err})
            return False
        return True

    def do_OPTIONS(self) -> None:
        self._send_empty(204)

    def do_GET(self) -> None:
        path = urlsplit(self.path).path
        if path.startswith("/api/"):
            self._handle_api_get(path)
            return
        self._handle_frontend_request()

    def do_HEAD(self) -> None:
        path = urlsplit(self.path).path
        if path.startswith("/api/"):
            self._send_empty(404)
            return
        self._handle_frontend_request(head_only=True)

    def do_POST(self) -> None:
        path = urlsplit(self.path).path
        if path.startswith("/api/"):
            self._handle_api_post(path)
            return
        self._send_json(404, {"error": "Not found."})

    def do_PUT(self) -> None:
        path = urlsplit(self.path).path
        if path == "/api/preferences":
            self._handle_put_preferences()
            return
        self._send_json(404, {"error": "API endpoint not found."})

    def do_DELETE(self) -> None:
        path = urlsplit(self.path).path
        if path == "/api/history":
            self._handle_clear_history()
            return
        if path.startswith("/api/datasets/"):
            item_id = unquote(path[len("/api/datasets/") :])
            self._handle_delete_dataset(item_id)
            return
        if path.startswith("/api/history/"):
            item_id = unquote(path[len("/api/history/") :])
            self._handle_delete_history_item(item_id)
            return
        if path.startswith("/api/reports/"):
            item_id = unquote(path[len("/api/reports/") :])
            self._handle_delete_report(item_id)
            return
        self._send_json(404, {"error": "API endpoint not found."})

    # ------------------------------------------------------------------
    # API Handlers
    # ------------------------------------------------------------------

    def _handle_api_get(self, path: str) -> None:
        if path == "/api/health":
            self._send_json(200, _build_health_payload())
            return

        if path == "/api/me":
            principal = self._require_auth()
            if not principal or not self._ensure_sql():
                return
            try:
                db_user = self._resolve_db_user(principal)
                prefs = get_preferences_for_user(int(db_user["id"]))
                self._send_json(
                    200,
                    {
                        "user": {
                            "uid": db_user["uid"],
                            "email": db_user["email"],
                            "displayName": db_user["displayName"],
                            "username": db_user.get("username") or None,
                            "phone": db_user.get("phone") or None,
                        },
                        "preferences": prefs,
                    },
                )
            except Exception as exc:
                print(f"GET /api/me failed: {exc}", file=sys.stderr)
                self._send_json(500, {"error": "Failed to load user workspace profile."})
            return

        if path == "/api/datasets":
            principal = self._require_auth()
            if not principal or not self._ensure_sql():
                return
            try:
                db_user = self._resolve_db_user(principal)
                items = list_datasets_for_user(int(db_user["id"]))
                self._send_json(200, {"datasets": items})
            except Exception as exc:
                print(f"GET /api/datasets failed: {exc}", file=sys.stderr)
                self._send_json(500, {"error": "Failed to fetch saved datasets."})
            return

        if path == "/api/history":
            principal = self._require_auth()
            if not principal or not self._ensure_sql():
                return
            try:
                db_user = self._resolve_db_user(principal)
                items = list_history_for_user(int(db_user["id"]))
                self._send_json(200, {"history": items})
            except Exception as exc:
                print(f"GET /api/history failed: {exc}", file=sys.stderr)
                self._send_json(500, {"error": "Failed to load analysis history."})
            return

        if path == "/api/reports":
            principal = self._require_auth()
            if not principal or not self._ensure_sql():
                return
            try:
                db_user = self._resolve_db_user(principal)
                items = list_reports_for_user(int(db_user["id"]))
                self._send_json(200, {"reports": items})
            except Exception as exc:
                print(f"GET /api/reports failed: {exc}", file=sys.stderr)
                self._send_json(500, {"error": "Failed to load reports."})
            return

        self._send_json(404, {"error": "API endpoint not found."})

    def _handle_api_post(self, path: str) -> None:
        if path in ("/api/ai/verify", "/api/gemini/verify"):
            if not self._enforce_rate_limit():
                return
            body = self._read_json_body()
            if body is None:
                return
            target_model = resolve_model_id(
                body.get("model") if isinstance(body.get("model"), str) else None,
                os.getenv("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL,
            )
            meta = get_model_meta(target_model)
            started = time.time()
            try:
                res = ping_ai_model(target_model)
                res["checkedAt"] = _iso_now()
                self._send_json(200, res)
            except AIProviderError as err:
                self._send_json(
                    err.status,
                    {
                        "ok": False,
                        "provider": meta["provider"],
                        "model": target_model,
                        "latencyMs": int((time.time() - started) * 1000),
                        "error": err.message,
                    },
                )
            return

        if path == "/api/auth/signup":
            self._handle_signup()
            return
        if path == "/api/auth/login":
            self._handle_login()
            return
        if path == "/api/auth/forgot-password":
            self._handle_forgot_password()
            return
        if path == "/api/auth/verify-reset-code":
            self._handle_verify_reset_code()
            return
        if path == "/api/auth/reset-password":
            self._handle_reset_password()
            return
        if path == "/api/datasets":
            self._handle_save_dataset()
            return
        if path == "/api/history":
            self._handle_save_history()
            return
        if path == "/api/reports":
            self._handle_save_report()
            return
        if path == "/api/analyze":
            self._handle_analyze()
            return
        if path == "/api/reports/generate":
            self._handle_generate_report()
            return

        self._send_json(404, {"error": "API endpoint not found."})

    def _handle_signup(self) -> None:
        if not self._enforce_rate_limit() or not self._ensure_sql():
            return
        body = self._read_json_body()
        if body is None:
            return
        try:
            username = sanitize_string(body.get("username"), 40)
            email = sanitize_string(body.get("email"), 160).lower()
            phone = sanitize_string(body.get("phone"), 32)
            password = body.get("password") if isinstance(body.get("password"), str) else ""
            confirm = (
                body.get("confirmPassword")
                if isinstance(body.get("confirmPassword"), str)
                else ""
            )

            if not USERNAME_RE.match(username):
                self._send_json(
                    400,
                    {
                        "error": "Username must be 3–32 characters and use only letters, numbers, dots, underscores, or hyphens."
                    },
                )
                return
            if not EMAIL_RE.match(email):
                self._send_json(400, {"error": "Please enter a valid email address."})
                return
            digit_count = len(re.sub(r"\D", "", phone))
            if not PHONE_RE.match(phone) or digit_count < 7:
                self._send_json(
                    400, {"error": "Please enter a valid phone number (at least 7 digits)."}
                )
                return
            if len(password) < 8 or len(password) > 128:
                self._send_json(
                    400, {"error": "Password must be between 8 and 128 characters."}
                )
                return
            if password != confirm:
                self._send_json(400, {"error": "Password and confirm password do not match."})
                return

            if find_user_by_username(username):
                self._send_json(
                    409, {"error": "That username is already registered. Please choose another."}
                )
                return
            if find_user_by_email(email):
                self._send_json(
                    409,
                    {"error": "An account with that email already exists. Please sign in instead."},
                )
                return

            created = create_local_user_account(
                username=username,
                email=email,
                phone=phone,
                password_hash=hash_password(password),
            )
            self._send_json(
                201,
                {
                    "ok": True,
                    "user": {
                        "uid": created["uid"],
                        "username": created.get("username") or username,
                        "email": created["email"],
                        "phone": created.get("phone") or phone,
                        "displayName": created.get("displayName") or username,
                    },
                },
            )
        except Exception as exc:
            print(f"POST /api/auth/signup failed: {exc}", file=sys.stderr)
            self._send_json(
                500, {"error": "Could not create your account right now. Please try again."}
            )

    def _handle_login(self) -> None:
        if not self._enforce_rate_limit() or not self._ensure_sql():
            return
        body = self._read_json_body()
        if body is None:
            return
        try:
            raw_id = body.get("identifier") or body.get("username") or body.get("email")
            identifier = sanitize_string(raw_id, 160)
            password = body.get("password") if isinstance(body.get("password"), str) else ""

            if not identifier or not password:
                self._send_json(
                    400, {"error": "Enter both your username or email and your password."}
                )
                return

            user = find_user_by_username_or_email(identifier)
            if not user:
                self._send_json(401, {"error": "Invalid username/email or password."})
                return
            if not user.get("passwordHash"):
                self._send_json(
                    401,
                    {
                        "error": 'This account was created with Google Sign-In. Use "Sign in with Google" or reset your password first.'
                    },
                )
                return
            if not verify_password(password, str(user["passwordHash"])):
                self._send_json(401, {"error": "Invalid username/email or password."})
                return

            display_name = (
                user.get("displayName")
                or user.get("username")
                or str(user["email"]).split("@")[0]
            )
            token = sign_session_token(
                {
                    "uid": user["uid"],
                    "email": user["email"],
                    "displayName": display_name,
                    "username": user.get("username"),
                    "phone": user.get("phone"),
                    "passwordHash": user.get("passwordHash"),
                }
            )
            self._send_json(
                200,
                {
                    "ok": True,
                    "token": token,
                    "user": {
                        "uid": user["uid"],
                        "email": user["email"],
                        "displayName": display_name,
                        "username": user.get("username") or None,
                        "phone": user.get("phone") or None,
                    },
                },
            )
        except Exception as exc:
            print(f"POST /api/auth/login failed: {exc}", file=sys.stderr)
            self._send_json(
                500, {"error": "Could not complete sign in right now. Please try again."}
            )

    def _handle_forgot_password(self) -> None:
        if not self._enforce_rate_limit() or not self._ensure_sql():
            return
        body = self._read_json_body()
        if body is None:
            return
        try:
            status_code, payload = _handle_password_reset_request(
                email=str(body.get("email") or ""),
            )
            self._send_json(status_code, payload)
        except Exception as exc:
            print(f"POST /api/auth/forgot-password failed: {type(exc).__name__}", file=sys.stderr)
            self._send_json(
                500,
                {"error": "Unable to process your password reset request right now. Please try again."},
            )

    def _handle_verify_reset_code(self) -> None:
        if not self._enforce_rate_limit() or not self._ensure_sql():
            return
        body = self._read_json_body()
        if body is None:
            return
        try:
            status_code, payload = _handle_verify_code_logic(
                email=str(body.get("email") or ""),
                raw_code=str(body.get("code") or ""),
            )
            self._send_json(status_code, payload)
        except Exception as exc:
            print(f"POST /api/auth/verify-reset-code failed: {type(exc).__name__}", file=sys.stderr)
            self._send_json(
                500,
                {"error": "Could not verify the reset code right now. Please try again."},
            )

    def _handle_reset_password(self) -> None:
        if not self._enforce_rate_limit() or not self._ensure_sql():
            return
        body = self._read_json_body()
        if body is None:
            return
        try:
            status_code, payload = _handle_password_update_logic(
                email=str(body.get("email") or ""),
                reset_token=str(body.get("resetToken") or ""),
                new_password=body.get("newPassword") if isinstance(body.get("newPassword"), str) else "",
                confirm_password=(
                    body.get("confirmPassword")
                    if isinstance(body.get("confirmPassword"), str)
                    else ""
                ),
            )
            self._send_json(status_code, payload)
        except Exception as exc:
            print(f"POST /api/auth/reset-password failed: {type(exc).__name__}", file=sys.stderr)
            self._send_json(
                500,
                {"error": "Unable to update your password right now. Please try again."},
            )

    def _handle_put_preferences(self) -> None:
        principal = self._require_auth()
        if not principal or not self._ensure_sql():
            return
        body = self._read_json_body()
        if body is None:
            return
        try:
            db_user = self._resolve_db_user(principal)
            prefs = upsert_preferences_for_user(int(db_user["id"]), body)
            self._send_json(200, {"preferences": prefs})
        except Exception as exc:
            print(f"PUT /api/preferences failed: {exc}", file=sys.stderr)
            self._send_json(500, {"error": "Failed to update preferences."})

    def _handle_save_dataset(self) -> None:
        principal = self._require_auth()
        if not principal or not self._ensure_sql():
            return
        body = self._read_json_body()
        if body is None:
            return
        try:
            db_user = self._resolve_db_user(principal)
            rows = body.get("rows")[:2000] if isinstance(body.get("rows"), list) else []
            columns = (
                body.get("columns")[:80] if isinstance(body.get("columns"), list) else []
            )
            if not rows or not columns:
                self._send_json(
                    400, {"error": "Dataset must include at least one column and one row."}
                )
                return

            raw_bytes = body.get("fileSizeBytes")
            raw_disp = body.get("displayRowCount")
            raw_dups = body.get("duplicateRows")
            raw_miss = body.get("missingCells")

            saved = save_dataset_for_user(
                int(db_user["id"]),
                {
                    "externalId": sanitize_string(body.get("id"), 100)
                    or f"ds-{int(time.time() * 1000)}",
                    "name": sanitize_dataset_name(body.get("name")),
                    "format": sanitize_string(body.get("format"), 60, "CSV (UTF-8)"),
                    "uploadedAt": sanitize_string(
                        body.get("uploadedAt"),
                        60,
                        datetime.now().strftime("%-m/%-d/%Y"),
                    ),
                    "fileSizeBytes": max(0, int(raw_bytes))
                    if isinstance(raw_bytes, (int, float))
                    else 0,
                    "fileSizeLabel": sanitize_string(body.get("fileSizeLabel"), 40, "0 B"),
                    "displayRowCount": max(len(rows), int(raw_disp))
                    if isinstance(raw_disp, (int, float))
                    else len(rows),
                    "duplicateRows": max(0, int(raw_dups))
                    if isinstance(raw_dups, (int, float))
                    else 0,
                    "missingCells": max(0, int(raw_miss))
                    if isinstance(raw_miss, (int, float))
                    else 0,
                    "columns": columns,
                    "rows": rows,
                    "isSample": bool(body.get("isSample")),
                },
            )
            self._send_json(201, {"dataset": saved})
        except Exception as exc:
            print(f"POST /api/datasets failed: {exc}", file=sys.stderr)
            self._send_json(500, {"error": "Failed to save dataset."})

    def _handle_delete_dataset(self, raw_id: str) -> None:
        principal = self._require_auth()
        if not principal or not self._ensure_sql():
            return
        external_id = sanitize_string(raw_id, 100)
        if not external_id:
            self._send_json(400, {"error": "Invalid dataset identifier."})
            return
        try:
            db_user = self._resolve_db_user(principal)
            deleted = delete_dataset_for_user(int(db_user["id"]), external_id)
            if not deleted:
                self._send_json(404, {"error": "Dataset not found."})
                return
            self._send_json(200, {"deletedId": deleted["id"]})
        except Exception as exc:
            print(f"DELETE /api/datasets/:id failed: {exc}", file=sys.stderr)
            self._send_json(500, {"error": "Failed to delete dataset."})

    def _handle_save_history(self) -> None:
        principal = self._require_auth()
        if not principal or not self._ensure_sql():
            return
        body = self._read_json_body()
        if body is None:
            return
        try:
            db_user = self._resolve_db_user(principal)
            question = sanitize_string(body.get("question"), 2000)
            if not question:
                self._send_json(400, {"error": "Question is required for history entry."})
                return
            cat_raw = sanitize_string(body.get("category"), 20, "bar")
            category = cat_raw if cat_raw in ("bar", "trend", "users", "margin") else "bar"
            saved = save_history_for_user(
                int(db_user["id"]),
                {
                    "externalId": sanitize_string(body.get("id"), 100)
                    or f"hist-{int(time.time() * 1000)}",
                    "datasetExternalId": body.get("datasetId")[:100]
                    if isinstance(body.get("datasetId"), str)
                    else None,
                    "question": question,
                    "datasetName": sanitize_dataset_name(body.get("datasetName")),
                    "dateLabel": sanitize_string(body.get("dateLabel"), 60),
                    "dateIso": sanitize_string(body.get("dateIso"), 40)
                    or datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                    "status": "Cached" if body.get("status") == "Cached" else "Completed",
                    "category": category,
                    "summary": sanitize_string(body.get("summary"), 1500),
                    "messages": body.get("messages")[:30]
                    if isinstance(body.get("messages"), list)
                    else [],
                    "verification": body.get("verification")
                    if isinstance(body.get("verification"), dict)
                    else None,
                },
            )
            self._send_json(201, {"item": saved})
        except Exception as exc:
            print(f"POST /api/history failed: {exc}", file=sys.stderr)
            self._send_json(500, {"error": "Failed to save analysis history."})

    def _handle_delete_history_item(self, raw_id: str) -> None:
        principal = self._require_auth()
        if not principal or not self._ensure_sql():
            return
        external_id = sanitize_string(raw_id, 100)
        if not external_id:
            self._send_json(400, {"error": "Invalid history identifier."})
            return
        try:
            db_user = self._resolve_db_user(principal)
            deleted = delete_history_item_for_user(int(db_user["id"]), external_id)
            if not deleted:
                self._send_json(404, {"error": "History item not found."})
                return
            self._send_json(200, {"deletedId": deleted["id"]})
        except Exception as exc:
            print(f"DELETE /api/history/:id failed: {exc}", file=sys.stderr)
            self._send_json(500, {"error": "Failed to delete history item."})

    def _handle_clear_history(self) -> None:
        principal = self._require_auth()
        if not principal or not self._ensure_sql():
            return
        try:
            db_user = self._resolve_db_user(principal)
            clear_history_for_user(int(db_user["id"]))
            self._send_json(200, {"cleared": True})
        except Exception as exc:
            print(f"DELETE /api/history failed: {exc}", file=sys.stderr)
            self._send_json(500, {"error": "Failed to clear analysis history."})

    def _handle_save_report(self) -> None:
        principal = self._require_auth()
        if not principal or not self._ensure_sql():
            return
        body = self._read_json_body()
        if body is None:
            return
        try:
            db_user = self._resolve_db_user(principal)
            title = sanitize_string(body.get("title"), 180)
            if not title:
                self._send_json(400, {"error": "Report title is required."})
                return
            saved = save_report_for_user(
                int(db_user["id"]),
                {
                    "externalId": sanitize_string(body.get("id"), 100)
                    or f"rep-{int(time.time() * 1000)}",
                    "title": title,
                    "datasetName": sanitize_dataset_name(body.get("datasetName")),
                    "status": "Archived" if body.get("status") == "Archived" else "Ready",
                    "description": sanitize_string(body.get("description"), 500),
                    "generatedLabel": sanitize_string(body.get("generatedLabel"), 60),
                    "generatedIso": sanitize_string(body.get("generatedIso"), 40)
                    or datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                    "fileSizeLabel": sanitize_string(body.get("fileSizeLabel"), 40, "180 KB"),
                    "accent": "secondary" if body.get("accent") == "secondary" else "primary",
                    "executiveSummary": sanitize_string(body.get("executiveSummary"), 3000),
                    "highlights": body.get("highlights")[:10]
                    if isinstance(body.get("highlights"), list)
                    else [],
                    "keyFindings": body.get("keyFindings")[:15]
                    if isinstance(body.get("keyFindings"), list)
                    else [],
                    "recommendations": body.get("recommendations")[:15]
                    if isinstance(body.get("recommendations"), list)
                    else [],
                    "methodology": sanitize_string(body.get("methodology"), 1000),
                },
            )
            self._send_json(201, {"report": saved})
        except Exception as exc:
            print(f"POST /api/reports failed: {exc}", file=sys.stderr)
            self._send_json(500, {"error": "Failed to save report."})

    def _handle_delete_report(self, raw_id: str) -> None:
        principal = self._require_auth()
        if not principal or not self._ensure_sql():
            return
        external_id = sanitize_string(raw_id, 100)
        if not external_id:
            self._send_json(400, {"error": "Invalid report identifier."})
            return
        try:
            db_user = self._resolve_db_user(principal)
            deleted = delete_report_for_user(int(db_user["id"]), external_id)
            if not deleted:
                self._send_json(404, {"error": "Report not found."})
                return
            self._send_json(200, {"deletedId": deleted["id"]})
        except Exception as exc:
            print(f"DELETE /api/reports/:id failed: {exc}", file=sys.stderr)
            self._send_json(500, {"error": "Failed to delete report."})

    def _handle_analyze(self) -> None:
        if not self._enforce_rate_limit():
            return
        body = self._read_json_body()
        if body is None:
            return

        question = sanitize_string(body.get("question"), 2000)
        if not question:
            self._send_json(400, {"error": "Please provide an analytical question."})
            return

        active_model = resolve_model_id(
            body.get("model") if isinstance(body.get("model"), str) else None,
            os.getenv("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL,
        )
        active_meta = get_model_meta(active_model)
        if active_meta["provider"] == "openai" and not get_openai_api_key():
            self._send_json(
                503,
                {
                    "error": "OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to run analysis with OpenAI."
                },
            )
            return
        if active_meta["provider"] == "gemini" and not get_gemini_api_key():
            self._send_json(
                503,
                {
                    "error": "GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to run analysis with Gemini."
                },
            )
            return

        try:
            started_ms = time.time() * 1000.0
            trace: List[Dict[str, Any]] = []
            dataset_name = sanitize_dataset_name(body.get("datasetName"))

            profiler_start = time.time() * 1000.0
            raw_cols = body.get("columns") if isinstance(body.get("columns"), list) else []
            columns: List[Dict[str, Any]] = []
            for c in raw_cols[:60]:
                if isinstance(c, dict) and isinstance(c.get("name"), str) and c["name"].strip():
                    col_type = c.get("type") if isinstance(c.get("type"), str) else "string"
                    col_kind = c.get("kind") if isinstance(c.get("kind"), str) else None
                    columns.append(
                        {
                            "name": c["name"].strip(),
                            "dtype": col_type,
                            "kind": normalize_column_kind(col_kind, col_type),
                            "missing": c["missing"] if isinstance(c.get("missing"), (int, float)) else 0,
                            "uniqueCount": c["uniqueCount"]
                            if isinstance(c.get("uniqueCount"), (int, float))
                            else 0,
                        }
                    )
            rows = body.get("rows")[:2000] if isinstance(body.get("rows"), list) else []

            trace.append(
                {
                    "step": "Data Profiler",
                    "status": "completed" if rows and columns else "warning",
                    "durationMs": max(1, int(time.time() * 1000.0 - profiler_start)),
                    "summary": f"Validated {len(rows):,} rows across {len(columns)} schema columns for {dataset_name}.",
                    "output": ", ".join(f"{c['name']} ({c['kind']})" for c in columns[:8]),
                }
            )

            recent_history = ""
            if isinstance(body.get("history"), list):
                recent_history = "\n".join(
                    f"{h.get('role', 'user')}: {str(h.get('text') or '')[:250]}"
                    for h in body["history"][-4:]
                    if isinstance(h, dict)
                )

            planner_start = time.time() * 1000.0
            row_count_hint = len(rows) or (
                int(body["rowCount"]) if isinstance(body.get("rowCount"), (int, float)) else 0
            )
            planner_input = "\n\n".join(
                part
                for part in [
                    f"Dataset: {dataset_name} ({row_count_hint} rows)",
                    f"Schema: {json.dumps([{'name': c['name'], 'kind': c['kind']} for c in columns])}",
                    f"Recent Context:\n{recent_history}" if recent_history else "",
                    f"Question: {question}",
                ]
                if part
            )
            plan_text = call_structured_ai(
                model_id=active_model,
                system_instruction=" ".join(
                    [
                        "You are the query planner for DataPilot AI, a deterministic business intelligence engine.",
                        "Map the user question to ONE approved operation using ONLY exact column names from the provided schema.",
                        f"Approved operations: {', '.join(APPROVED_OPERATIONS)}.",
                        "Set supported=false if the question cannot be answered from the dataset columns or asks for external facts, predictions, or arbitrary code.",
                        "Never invent column names. Return null for unused optional fields.",
                        "Never sum ID-like numeric columns (such as id, *_id, index, code, zip, or serial) to count matches, wins, orders, or records; use group_count instead.",
                    ]
                ),
                prompt_input=planner_input,
                schema={
                    "type": "object",
                    "properties": {
                        "supported": {"type": "boolean"},
                        "operation": {"type": "string", "enum": APPROVED_OPERATIONS},
                        "title": {"type": "string"},
                        "groupByColumn": {"type": "string"},
                        "metricColumn": {"type": "string"},
                        "secondaryMetricColumn": {"type": "string"},
                        "limit": {"type": "number"},
                        "chartType": {
                            "type": "string",
                            "enum": [
                                "bar",
                                "horizontal-bar",
                                "line",
                                "donut",
                                "scatter",
                                "histogram",
                            ],
                        },
                        "explanationFocus": {"type": "string"},
                        "unsupportedReason": {"type": "string"},
                    },
                    "required": ["supported", "operation", "title"],
                },
                schema_hint='{ supported: boolean, operation: string, title: string, groupByColumn?: string|null, metricColumn?: string|null, secondaryMetricColumn?: string|null, limit?: number|null, chartType?: "bar"|"horizontal-bar"|"line"|"donut"|"scatter"|"histogram"|null, explanationFocus?: string|null, unsupportedReason?: string|null }',
            )
            plan = safe_json_parse(plan_text)
            planner_ms = max(1, int(time.time() * 1000.0 - planner_start))
            if not plan:
                self._send_json(
                    502,
                    {
                        "error": "Unable to plan a verified calculation for that question. Please rephrase and retry."
                    },
                )
                return

            used_cols = [
                c
                for c in (
                    plan.get("groupByColumn"),
                    plan.get("metricColumn"),
                    plan.get("secondaryMetricColumn"),
                )
                if c
            ]
            trace.append(
                {
                    "step": "Planner",
                    "status": "completed" if plan.get("supported") else "blocked",
                    "durationMs": planner_ms,
                    "summary": (
                        f"Mapped question to allow-listed operation \"{plan.get('operation')}\" using {', '.join(used_cols) or 'dataset schema'}."
                        if plan.get("supported")
                        else str(
                            plan.get("unsupportedReason")
                            or "Blocked request because required columns or facts are absent from schema."
                        )
                    ),
                    "output": json.dumps(
                        {
                            "supported": plan.get("supported"),
                            "operation": plan.get("operation"),
                            "groupByColumn": plan.get("groupByColumn"),
                            "metricColumn": plan.get("metricColumn"),
                            "secondaryMetricColumn": plan.get("secondaryMetricColumn"),
                        }
                    ),
                }
            )

            py_ver = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
            engine_label = f"Python {py_ver} (backend/analysis_engine.py)"

            if rows and columns:
                exec_start = time.time() * 1000.0
                execution = execute_analysis_plan(rows, columns, plan)
                exec_ms = max(1, int(time.time() * 1000.0 - exec_start))
                verification = execution["verification"]

                if verification["status"] == "Unsupported":
                    trace.append(
                        {
                            "step": "Analysis Tool",
                            "status": "blocked",
                            "durationMs": exec_ms,
                            "summary": verification.get("notes") or execution["result"]["summary"],
                            "output": f"{engine_label} · columnsChecked=[{', '.join(verification.get('columnsChecked') or [])}]",
                        }
                    )
                    trace.append(
                        {
                            "step": "Verifier",
                            "status": "blocked",
                            "durationMs": 1,
                            "summary": "Refused calculation without fabricating metrics or executing unverified code.",
                        }
                    )
                    execution["result"]["verification"]["executionTrace"] = trace
                    execution["result"]["verification"]["responseTimeMs"] = int(
                        time.time() * 1000.0 - started_ms
                    )
                    self._send_json(
                        200,
                        {
                            "result": execution["result"],
                            "model": active_model,
                            "generatedAt": _iso_now(),
                        },
                    )
                    return

                trace.append(
                    {
                        "step": "Analysis Tool",
                        "status": "completed",
                        "durationMs": exec_ms,
                        "summary": f"Executed {verification['operation']} across {verification['rowsEvaluated']:,} rows in {engine_label} with zero arbitrary code execution.",
                        "output": " | ".join(
                            f"{k['label']}: {k['value']}" for k in execution["result"]["kpis"]
                        ),
                    }
                )
                primary_chart = execution["result"]["primaryChart"]
                trace.append(
                    {
                        "step": "Chart Tool",
                        "status": "completed",
                        "durationMs": 1,
                        "summary": execution["result"].get("chartRationale")
                        or f"Built {primary_chart['type']} chart ({len(primary_chart['data'])} data points).",
                        "output": f"{primary_chart['type']} ({len(primary_chart['data'])} pts)",
                    }
                )
                trace.append(
                    {
                        "step": "Verifier",
                        "status": "completed"
                        if verification["status"] == "Verified"
                        else "warning",
                        "durationMs": 1,
                        "summary": verification.get("notes")
                        or "Schema columns and numeric totals reconciled cleanly.",
                        "output": f"Status={verification['status']}, Reconciled={'Yes' if verification.get('reconciled') else 'No'}",
                    }
                )

                narr_start = time.time() * 1000.0
                try:
                    narrative_text = call_structured_ai(
                        model_id=active_model,
                        system_instruction=(
                            "You are DataPilot AI. Write a concise executive summary and 2-4 crisp bullet insights grounded strictly in the provided verified calculation JSON. "
                            "Do not invent or change any numeric value. Never call a percentage-change figure or row count a \"market share\", and only cite share percentages when explicitly provided in the JSON."
                        ),
                        prompt_input="\n\n".join(
                            [
                                f"User Question: {question}",
                                f"Dataset: {dataset_name}",
                                f"Focus: {plan.get('explanationFocus') or 'Key drivers and actionable takeaways.'}",
                                f"Verified Results: {json.dumps(execution['computedContext'])}",
                            ]
                        ),
                        schema={
                            "type": "object",
                            "properties": {
                                "summary": {"type": "string"},
                                "insights": {"type": "array", "items": {"type": "string"}},
                            },
                            "required": ["summary", "insights"],
                        },
                        schema_hint="{ summary: string, insights: string[] }",
                    )
                    narrative = safe_json_parse(narrative_text)
                    if narrative and isinstance(narrative.get("summary"), str):
                        execution["result"]["summary"] = narrative["summary"][:1000]
                    if narrative and isinstance(narrative.get("insights"), list):
                        clean_insights = [
                            i for i in narrative["insights"] if isinstance(i, str) and i.strip()
                        ][:5]
                        if clean_insights:
                            execution["result"]["insights"] = clean_insights
                    trace.append(
                        {
                            "step": "Narrator",
                            "status": "completed",
                            "durationMs": max(1, int(time.time() * 1000.0 - narr_start)),
                            "summary": f"Generated grounded narrative summary with {len(execution['result']['insights'])} verified insights.",
                        }
                    )
                except Exception as narr_exc:
                    print(f"Narrative polish skipped: {narr_exc}", file=sys.stderr)
                    trace.append(
                        {
                            "step": "Narrator",
                            "status": "warning",
                            "durationMs": max(1, int(time.time() * 1000.0 - narr_start)),
                            "summary": "Used deterministic Python summary fallback after LLM narration timeout or error.",
                        }
                    )

                execution["result"]["verification"]["executionTrace"] = trace
                execution["result"]["verification"]["responseTimeMs"] = int(
                    time.time() * 1000.0 - started_ms
                )
                self._send_json(
                    200,
                    {
                        "result": execution["result"],
                        "model": active_model,
                        "generatedAt": _iso_now(),
                    },
                )
                return

            fallback = build_unsupported_result(
                str(plan.get("title") or "Dataset Rows Required"),
                "Full dataset rows were not included with this request, so a verified server-side calculation could not be executed.",
                [c["name"] for c in columns],
                int(body.get("rowCount") or 0)
                if isinstance(body.get("rowCount"), (int, float))
                else 0,
            )
            trace.append(
                {
                    "step": "Analysis Tool",
                    "status": "blocked",
                    "summary": "Dataset rows were not included in the API request.",
                }
            )
            fallback["result"]["verification"]["executionTrace"] = trace
            fallback["result"]["verification"]["responseTimeMs"] = int(
                time.time() * 1000.0 - started_ms
            )
            self._send_json(
                200,
                {
                    "result": fallback["result"],
                    "model": active_model,
                    "generatedAt": _iso_now(),
                },
            )
        except AIProviderError as err:
            self._send_json(err.status, {"error": err.message})
        except Exception as exc:
            print(f"POST /api/analyze failed: {exc}", file=sys.stderr)
            self._send_json(
                500, {"error": "Unable to complete AI request right now. Please try again."}
            )

    def _handle_generate_report(self) -> None:
        if not self._enforce_rate_limit():
            return
        body = self._read_json_body()
        if body is None:
            return

        active_model = resolve_model_id(
            body.get("model") if isinstance(body.get("model"), str) else None,
            os.getenv("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL,
        )
        active_meta = get_model_meta(active_model)
        if active_meta["provider"] == "openai" and not get_openai_api_key():
            self._send_json(
                503,
                {
                    "error": "OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to generate reports with OpenAI."
                },
            )
            return
        if active_meta["provider"] == "gemini" and not get_gemini_api_key():
            self._send_json(
                503,
                {
                    "error": "GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to generate reports with Gemini."
                },
            )
            return

        try:
            dataset_name = sanitize_dataset_name(body.get("datasetName"))
            row_count = (
                int(body["rowCount"])
                if isinstance(body.get("rowCount"), (int, float))
                else 0
            )
            title = sanitize_string(body.get("title"), 120, "Executive Performance Report")
            focus = sanitize_string(
                body.get("focus"),
                400,
                "Revenue growth, top categories, profitability, and operational recommendations.",
            )
            columns = (
                body.get("columns")[:30] if isinstance(body.get("columns"), list) else []
            )
            summary_stats = (
                body.get("summaryStats")
                if isinstance(body.get("summaryStats"), dict)
                else {}
            )
            recent_analyses = (
                body.get("recentAnalyses")[:6]
                if isinstance(body.get("recentAnalyses"), list)
                else []
            )

            report_text = call_structured_ai(
                model_id=active_model,
                system_instruction="You are an executive business intelligence writer producing boardroom-ready analytical reports grounded strictly in the provided dataset metrics.",
                prompt_input="\n\n".join(
                    [
                        f"Report Title: {title}",
                        f"Focus Area: {focus}",
                        f"Dataset: {dataset_name} ({row_count:,} rows)",
                        f"Columns: {json.dumps(columns)}",
                        f"Aggregates: {json.dumps(summary_stats)}",
                        f"Recent Analyses: {json.dumps(recent_analyses)}",
                    ]
                ),
                schema={
                    "type": "object",
                    "properties": {
                        "title": {"type": "string"},
                        "description": {"type": "string"},
                        "executiveSummary": {"type": "string"},
                        "highlights": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "label": {"type": "string"},
                                    "value": {"type": "string"},
                                    "context": {"type": "string"},
                                },
                                "required": ["label", "value"],
                            },
                        },
                        "keyFindings": {"type": "array", "items": {"type": "string"}},
                        "recommendations": {"type": "array", "items": {"type": "string"}},
                        "methodology": {"type": "string"},
                    },
                    "required": [
                        "title",
                        "description",
                        "executiveSummary",
                        "highlights",
                        "keyFindings",
                        "recommendations",
                        "methodology",
                    ],
                },
                schema_hint="{ title: string, description: string, executiveSummary: string, highlights: Array<{ label: string, value: string, context?: string }>, keyFindings: string[], recommendations: string[], methodology: string }",
            )
            parsed = safe_json_parse(report_text)
            if not parsed:
                self._send_json(
                    502,
                    {"error": "AI provider returned an unexpected report format. Please try again."},
                )
                return

            self._send_json(
                200,
                {
                    "report": parsed,
                    "model": active_model,
                    "generatedAt": _iso_now(),
                },
            )
        except AIProviderError as err:
            self._send_json(err.status, {"error": err.message})
        except Exception as exc:
            print(f"POST /api/reports/generate failed: {exc}", file=sys.stderr)
            self._send_json(
                500, {"error": "Unable to generate report right now. Please try again."}
            )

    # ------------------------------------------------------------------
    # Frontend SPA Serving (Vite proxy in dev, dist/ static in prod)
    # ------------------------------------------------------------------

    def _handle_frontend_request(self, head_only: bool = False) -> None:
        if _VITE_BRIDGE is not None and _VITE_BRIDGE.port is not None:
            self._proxy_to_vite(_VITE_BRIDGE.port, head_only=head_only)
            return
        self._serve_static_dist(head_only=head_only)

    def _proxy_to_vite(self, vite_port: int, head_only: bool = False) -> None:
        conn: Optional[http.client.HTTPConnection] = None
        try:
            fwd_headers = {
                k: v
                for k, v in self.headers.items()
                if k.lower() not in ("host", "connection", "accept-encoding")
            }
            fwd_headers["Host"] = f"127.0.0.1:{vite_port}"
            conn = http.client.HTTPConnection("127.0.0.1", vite_port, timeout=30)
            conn.request("HEAD" if head_only else "GET", self.path, headers=fwd_headers)
            resp = conn.getresponse()
            body = b"" if head_only else resp.read()
            self.send_response(resp.status)
            for k, v in resp.getheaders():
                lk = k.lower()
                if lk in ("transfer-encoding", "connection", "content-length"):
                    continue
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if not head_only and body:
                self.wfile.write(body)
        except Exception as exc:
            msg = f"Vite dev server unavailable: {exc}".encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            if not head_only:
                self.wfile.write(msg)
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass

    def _serve_static_dist(self, head_only: bool = False) -> None:
        dist_dir = (ROOT_DIR / "dist").resolve()
        if not dist_dir.is_dir():
            msg = b"Frontend build not found in dist/. Run `npm run build` first."
            self.send_response(503)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            if not head_only:
                self.wfile.write(msg)
            return

        req_path = unquote(urlsplit(self.path).path).lstrip("/")
        candidate = (dist_dir / (req_path or "index.html")).resolve()
        # Confine static path strictly inside dist_dir
        if not candidate.is_relative_to(dist_dir) or not candidate.is_file():
            candidate = dist_dir / "index.html"

        mime, _ = mimetypes.guess_type(str(candidate))
        data = candidate.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if not head_only:
            self.wfile.write(data)


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main() -> None:
    global _VITE_BRIDGE
    load_dotenv_file()
    log_smtp_startup_status()

    dev_flag = "--dev" in sys.argv and (os.getenv("NODE_ENV") or "").lower() != "production"
    port_raw = (os.getenv("PORT") or "3000").strip()
    port = int(port_raw) if port_raw.isdigit() else 3000

    if dev_flag:
        bridge = ViteDevBridge()
        bridge.start()
        _VITE_BRIDGE = bridge
        atexit.register(bridge.stop)

    server = ReusableThreadingHTTPServer(("0.0.0.0", port), DataPilotRequestHandler)

    def _shutdown_handler(signum: int, _frame: Any) -> None:
        if _VITE_BRIDGE is not None:
            _VITE_BRIDGE.stop()
        sys.exit(0)

    signal.signal(signal.SIGTERM, _shutdown_handler)
    signal.signal(signal.SIGINT, _shutdown_handler)

    print(
        f"DataPilot AI Python {sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro} server running on http://0.0.0.0:{port}",
        flush=True,
    )
    try:
        server.serve_forever()
    finally:
        if _VITE_BRIDGE is not None:
            _VITE_BRIDGE.stop()
        server.server_close()


if __name__ == "__main__":
    main()
