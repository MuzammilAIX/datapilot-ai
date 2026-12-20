"""Firebase ID token verification in Python using Google public x509 certificates."""

from __future__ import annotations

import base64
import json
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

_CERTS_URL = (
    "https://www.googleapis.com/robot/v1/metadata/x509/"
    "securetoken@system.gserviceaccount.com"
)
_CERT_LOCK = threading.Lock()
_CACHED_CERTS: Dict[str, str] = {}
_CERT_EXPIRES_AT = 0.0
_PROJECT_ID_CACHE: Optional[str] = None


def get_firebase_project_id() -> str:
    global _PROJECT_ID_CACHE
    if _PROJECT_ID_CACHE:
        return _PROJECT_ID_CACHE

    env_id = (os.getenv("FIREBASE_PROJECT_ID") or "").strip()
    if env_id:
        _PROJECT_ID_CACHE = env_id
        return env_id

    config_path = Path(__file__).resolve().parent.parent / "firebase-applet-config.json"
    if config_path.exists():
        data = json.loads(config_path.read_text(encoding="utf-8"))
        project_id = str(data.get("projectId") or "").strip()
        if project_id:
            _PROJECT_ID_CACHE = project_id
            return project_id

    raise RuntimeError("Firebase projectId is not configured.")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode((segment + padding).encode("ascii"))


def _fetch_google_certs(force_refresh: bool = False) -> Dict[str, str]:
    global _CACHED_CERTS, _CERT_EXPIRES_AT
    now = time.time()
    with _CERT_LOCK:
        if not force_refresh and _CACHED_CERTS and now < _CERT_EXPIRES_AT:
            return _CACHED_CERTS

        req = urllib.request.Request(_CERTS_URL, headers={"User-Agent": "datapilot-ai/2.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            certs = json.loads(raw)
            cache_control = resp.headers.get("Cache-Control", "")
            max_age_match = re.search(r"max-age=(\d+)", cache_control)
            ttl = int(max_age_match.group(1)) if max_age_match else 3600
            _CACHED_CERTS = certs
            _CERT_EXPIRES_AT = now + max(60, ttl)
            return _CACHED_CERTS


def _verify_rs256_with_openssl(cert_pem: str, signing_input: bytes, signature: bytes) -> bool:
    with tempfile.NamedTemporaryFile("w", suffix=".pem", delete=True) as cert_file:
        cert_file.write(cert_pem)
        cert_file.flush()

        pub_proc = subprocess.run(
            ["openssl", "x509", "-pubkey", "-noout", "-in", cert_file.name],
            capture_output=True,
            timeout=5,
            check=False,
        )
        if pub_proc.returncode != 0 or not pub_proc.stdout:
            return False

        with (
            tempfile.NamedTemporaryFile("wb", suffix=".pub", delete=True) as pub_file,
            tempfile.NamedTemporaryFile("wb", suffix=".sig", delete=True) as sig_file,
        ):
            pub_file.write(pub_proc.stdout)
            pub_file.flush()
            sig_file.write(signature)
            sig_file.flush()

            verify_proc = subprocess.run(
                [
                    "openssl",
                    "dgst",
                    "-sha256",
                    "-verify",
                    pub_file.name,
                    "-signature",
                    sig_file.name,
                ],
                input=signing_input,
                capture_output=True,
                timeout=5,
                check=False,
            )
            return verify_proc.returncode == 0


def verify_firebase_id_token(token: str) -> Dict[str, Any]:
    parts = (token or "").split(".")
    if len(parts) != 3:
        raise ValueError("Invalid Firebase ID token structure.")

    header_b64, payload_b64, sig_b64 = parts
    header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
    payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    signature = _b64url_decode(sig_b64)

    if header.get("alg") != "RS256":
        raise ValueError("Unsupported Firebase JWT algorithm.")
    kid = header.get("kid")
    if not isinstance(kid, str) or not kid:
        raise ValueError("Missing Firebase key ID (kid).")

    project_id = get_firebase_project_id()
    now = int(time.time())

    if payload.get("aud") != project_id:
        raise ValueError("Firebase token audience mismatch.")
    if payload.get("iss") != f"https://securetoken.google.com/{project_id}":
        raise ValueError("Firebase token issuer mismatch.")
    sub = payload.get("sub")
    if not isinstance(sub, str) or not sub.strip() or len(sub) > 128:
        raise ValueError("Firebase token subject (sub) is invalid.")
    exp = int(payload.get("exp") or 0)
    iat = int(payload.get("iat") or 0)
    auth_time = int(payload.get("auth_time") or iat)
    if exp <= now - 30:
        raise ValueError("Firebase ID token has expired.")
    if iat > now + 300 or auth_time > now + 300:
        raise ValueError("Firebase ID token timestamp is in the future.")

    certs = _fetch_google_certs(force_refresh=False)
    cert_pem = certs.get(kid)
    if not cert_pem:
        certs = _fetch_google_certs(force_refresh=True)
        cert_pem = certs.get(kid)
    if not cert_pem:
        raise ValueError("Matching Google signing certificate not found.")

    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    if not _verify_rs256_with_openssl(cert_pem, signing_input, signature):
        raise ValueError("Firebase ID token signature verification failed.")

    return {
        "uid": sub,
        "email": payload.get("email"),
        "name": payload.get("name"),
    }
