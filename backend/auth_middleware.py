"""Authentication middleware helper verifying custom Bearer and Firebase ID tokens."""

from __future__ import annotations

from typing import Any, Dict, Optional

from auth_crypto import verify_session_token
from firebase_admin import verify_firebase_id_token


class AuthError(Exception):
    def __init__(self, message: str, status_code: int = 401) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def authenticate_bearer_header(auth_header: Optional[str]) -> Dict[str, Any]:
    if not auth_header or not auth_header.startswith("Bearer "):
        raise AuthError("Unauthorized: Sign in required to access workspace records.", 401)

    token = auth_header[len("Bearer ") :].strip()
    if not token:
        raise AuthError("Unauthorized: Empty authentication token.", 401)

    custom_session = verify_session_token(token)
    if custom_session:
        return {
            "uid": custom_session["uid"],
            "email": custom_session.get("email"),
            "name": custom_session.get("displayName"),
            "username": custom_session.get("username"),
            "phone": custom_session.get("phone"),
            "pwdVer": custom_session.get("pwdVer"),
            "authType": "custom",
        }

    try:
        decoded = verify_firebase_id_token(token)
        return {
            "uid": decoded["uid"],
            "email": decoded.get("email"),
            "name": decoded.get("name"),
        }
    except Exception as exc:
        raise AuthError("Unauthorized: Invalid or expired session token.", 401) from exc
