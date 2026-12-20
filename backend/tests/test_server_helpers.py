import os
import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from auth_crypto import sign_session_token
from auth_middleware import AuthError, authenticate_bearer_header
from email_service import send_password_reset_code_email
from server import _build_health_payload, sanitize_dataset_name, sanitize_string


class TestServerHelpers(unittest.TestCase):
    def test_health_payload_reports_python_runtime(self) -> None:
        health = _build_health_payload()
        self.assertEqual(health["status"], "operational")
        self.assertTrue(health["pythonConfigured"])
        self.assertIn("Python", health["runtime"])

    def test_sanitizers_protect_filenames_and_strings(self) -> None:
        self.assertEqual(sanitize_dataset_name("../../etc/passwd"), "passwd")
        self.assertEqual(sanitize_dataset_name("Q4:Sales<Report>?.csv"), "Q4_Sales_Report_.csv")
        self.assertEqual(sanitize_string("  hello world  ", 5), "hello")

    def test_auth_middleware_accepts_signed_bearer_and_rejects_missing(self) -> None:
        with self.assertRaises(AuthError):
            authenticate_bearer_header(None)

        token = sign_session_token(
            {"uid": "local-1", "email": "u@example.com", "displayName": "tester"}
        )
        principal = authenticate_bearer_header(f"Bearer {token}")
        self.assertEqual(principal["uid"], "local-1")

    def test_email_preview_in_non_production(self) -> None:
        prev = os.environ.get("SMTP_HOST")
        os.environ.pop("SMTP_HOST", None)
        try:
            res = send_password_reset_code_email("user@example.com", "123456", "tester")
            self.assertEqual(res["deliveredBy"], "preview")
        finally:
            if prev is not None:
                os.environ["SMTP_HOST"] = prev


if __name__ == "__main__":
    unittest.main()
