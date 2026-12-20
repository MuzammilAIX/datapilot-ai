"""Cryptographic authentication utilities for DataPilot AI.

Implements scrypt password hashing, HMAC-SHA256 reset secret hashing,
6-digit OTP generation, password strength validation, email masking,
and HS256 signed session tokens with password-version binding.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time
from typing import Any, Dict, Optional

_EPHEMERAL_FALLBACK_KEY = secrets.token_bytes(32)
SESSION_TTL_SEC = 60 * 60 * 24 * 7  # 7 days
OTP_TTL_SECONDS = 0  # 0 = no expiration time limit (single-use + 5-attempt lockout)
RESEND_COOLDOWN_SECONDS = 0
RESET_TOKEN_TTL_SECONDS = 300  # 5-minute window to submit new password after OTP verification

_UPPER_RE = re.compile(r"[A-Z]")
_LOWER_RE = re.compile(r"[a-z]")
_DIGIT_RE = re.compile(r"\d")
_SPECIAL_RE = re.compile(r"[^A-Za-z0-9]")


def _get_signing_key() -> bytes:
    env_secret = (os.getenv("SESSION_SECRET") or "").strip()
    if len(env_secret) >= 16:
        return hashlib.sha256(env_secret.encode("utf-8")).digest()
    return _EPHEMERAL_FALLBACK_KEY


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode((text + padding).encode("ascii"))


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16).hex()
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
        maxmem=32 * 1024 * 1024,
        dklen=64,
    )
    return f"{salt}:{derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    parts = (stored_hash or "").split(":")
    if len(parts) != 2:
        return False
    salt, expected_hex = parts
    if not salt or not expected_hex:
        return False
    try:
        expected = bytes.fromhex(expected_hex)
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt.encode("utf-8"),
            n=16384,
            r=8,
            p=1,
            maxmem=32 * 1024 * 1024,
            dklen=len(expected),
        )
        return hmac.compare_digest(derived, expected)
    except Exception:
        return False


def compute_password_version(password_hash: str) -> str:
    """Derive a short keyed fingerprint of the user's password hash for session invalidation."""
    if not password_hash:
        return ""
    digest = hmac.new(_get_signing_key(), password_hash.encode("utf-8"), hashlib.sha256).hexdigest()
    return digest[:16]


def validate_password_strength(password: str) -> Optional[str]:
    if not isinstance(password, str) or len(password) < 8 or len(password) > 128:
        return "Password must be between 8 and 128 characters."
    if not _UPPER_RE.search(password):
        return "Password must include at least one uppercase letter (A-Z)."
    if not _LOWER_RE.search(password):
        return "Password must include at least one lowercase letter (a-z)."
    if not _DIGIT_RE.search(password):
        return "Password must include at least one number (0-9)."
    if not _SPECIAL_RE.search(password):
        return "Password must include at least one special character (e.g. !@#$%)."
    return None


def mask_email(email: str) -> str:
    clean = (email or "").strip().lower()
    if "@" not in clean:
        return "***"
    local, domain = clean.split("@", 1)
    if len(local) <= 1:
        masked_local = "*"
    elif len(local) == 2:
        masked_local = f"{local[0]}*"
    else:
        masked_local = f"{local[0]}{'*' * min(len(local) - 2, 4)}{local[-1]}"
    return f"{masked_local}@{domain}"


def hash_reset_secret(value: str) -> str:
    return hmac.new(_get_signing_key(), value.encode("utf-8"), hashlib.sha256).hexdigest()


def timing_safe_hex_equal(a: str, b: str) -> bool:
    if not a or not b or len(a) != len(b):
        return False
    try:
        return hmac.compare_digest(bytes.fromhex(a), bytes.fromhex(b))
    except ValueError:
        return False


def generate_six_digit_code() -> str:
    return str(100000 + secrets.randbelow(900000))


def generate_reset_token() -> str:
    return secrets.token_hex(24)


def sign_session_token(user: Dict[str, Any]) -> str:
    now_sec = int(time.time())
    payload: Dict[str, Any] = {
        "uid": str(user["uid"]),
        "email": str(user["email"]),
        "displayName": str(user["displayName"]),
        "type": "datapilot_session",
        "iat": now_sec,
        "exp": now_sec + SESSION_TTL_SEC,
    }
    if user.get("username") is not None:
        payload["username"] = user["username"]
    if user.get("phone") is not None:
        payload["phone"] = user["phone"]

    pwd_ver = user.get("pwdVer")
    if not pwd_ver and user.get("passwordHash"):
        pwd_ver = compute_password_version(str(user["passwordHash"]))
    if pwd_ver:
        payload["pwdVer"] = str(pwd_ver)

    header_b64 = _b64url_encode(
        json.dumps({"alg": "HS256", "typ": "DP"}, separators=(",", ":")).encode("utf-8")
    )
    payload_b64 = _b64url_encode(
        json.dumps(payload, separators=(",", ":")).encode("utf-8")
    )
    signing_input = f"{header_b64}.{payload_b64}"
    sig_b64 = _b64url_encode(
        hmac.new(_get_signing_key(), signing_input.encode("utf-8"), hashlib.sha256).digest()
    )
    return f"{signing_input}.{sig_b64}"


def verify_session_token(token: str) -> Optional[Dict[str, Any]]:
    parts = (token or "").split(".")
    if len(parts) != 3:
        return None
    header_b64, payload_b64, sig_b64 = parts
    if not header_b64 or not payload_b64 or not sig_b64:
        return None

    signing_input = f"{header_b64}.{payload_b64}"
    expected_sig = _b64url_encode(
        hmac.new(_get_signing_key(), signing_input.encode("utf-8"), hashlib.sha256).digest()
    )
    if not hmac.compare_digest(sig_b64.encode("ascii"), expected_sig.encode("ascii")):
        return None

    try:
        parsed = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if not isinstance(parsed, dict):
            return None
        if parsed.get("type") != "datapilot_session" or not parsed.get("uid") or not parsed.get("exp"):
            return None
        if int(time.time()) > int(parsed["exp"]):
            return None
        return parsed
    except Exception:
        return None
