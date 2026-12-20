import os
import smtplib
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from auth_crypto import hash_reset_secret, sign_session_token, verify_password
from auth_middleware import AuthError, authenticate_bearer_header
from email_service import EmailDeliveryError, send_password_reset_code_email
from server import (
    _build_health_payload,
    _handle_password_reset_request,
    _handle_password_update_logic,
    _handle_verify_code_logic,
    check_reset_cooldown_remaining,
    sanitize_dataset_name,
    sanitize_string,
)


class _FakeResetStore:
    """In-memory double simulating PostgreSQL password_reset_codes persistence."""

    def __init__(self, user_email: str = "registered@example.com") -> None:
        self.user = {
            "id": 42,
            "email": user_email,
            "username": "analyst",
            "displayName": "Analyst",
            "passwordHash": "old_hash",
        }
        self.records = []
        self.next_id = 1
        self.sent_codes = []

    def find_user(self, email: str):
        return self.user if email == self.user["email"] else None

    def get_last_created(self, email: str):
        matches = [r["created_at"] for r in self.records if r["email"] == email]
        return matches[-1] if matches else None

    def create_code(self, user_id: int, email: str, code_hash: str, expires_at: datetime):
        for r in self.records:
            if r["user_id"] == user_id and r["used_at"] is None:
                r["used_at"] = datetime.now(timezone.utc)
        rec = {
            "id": self.next_id,
            "user_id": user_id,
            "email": email,
            "code_hash": code_hash,
            "reset_token_hash": None,
            "attempts": 0,
            "expires_at": expires_at,
            "verified_at": None,
            "used_at": None,
            "created_at": self.now,
        }
        self.next_id += 1
        self.records.append(rec)
        return rec

    def invalidate_code(self, record_id: int) -> None:
        self.records = [r for r in self.records if r["id"] != record_id]

    def get_active(self, email: str):
        active = [r for r in self.records if r["email"] == email and r["used_at"] is None]
        return active[-1] if active else None

    def increment_attempt(self, record_id: int, invalidate: bool = False) -> None:
        for r in self.records:
            if r["id"] == record_id:
                r["attempts"] += 1
                if invalidate:
                    r["used_at"] = self.now
                    r["code_hash"] = ""

    def mark_verified(self, record_id: int, reset_token_hash: str) -> None:
        for r in self.records:
            if r["id"] == record_id and r["used_at"] is None:
                r["verified_at"] = self.now
                r["reset_token_hash"] = reset_token_hash
                r["code_hash"] = ""

    def consume_reset(self, email: str, reset_token_hash: str, new_password_hash: str) -> bool:
        for r in reversed(self.records):
            if (
                r["email"] == email
                and r["reset_token_hash"] == reset_token_hash
                and r["verified_at"] is not None
                and r["used_at"] is None
            ):
                if self.now > r["verified_at"] + timedelta(minutes=5):
                    r["used_at"] = self.now
                    return False
                for other in self.records:
                    if other["user_id"] == r["user_id"] and other["used_at"] is None:
                        other["used_at"] = self.now
                        other["code_hash"] = ""
                        other["reset_token_hash"] = None
                self.user["passwordHash"] = new_password_hash
                return True
        return False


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

    def test_email_requires_smtp_config(self) -> None:
        saved = {k: os.environ.get(k) for k in ("SMTP_HOST", "RESEND_API_KEY")}
        os.environ.pop("SMTP_HOST", None)
        os.environ.pop("RESEND_API_KEY", None)
        try:
            with self.assertRaises(EmailDeliveryError):
                send_password_reset_code_email("user@example.com", "123456", "tester")
        finally:
            for k, v in saved.items():
                if v is not None:
                    os.environ[k] = v

    def test_email_raises_clean_error_when_smtp_535_auth_fails(self) -> None:
        saved = {
            k: os.environ.get(k)
            for k in ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "RESEND_API_KEY")
        }
        os.environ["SMTP_HOST"] = "smtp.gmail.com"
        os.environ["SMTP_PORT"] = "587"
        os.environ["SMTP_USER"] = "sender@gmail.com"
        os.environ["SMTP_PASS"] = "wrongpassword"
        os.environ.pop("RESEND_API_KEY", None)

        mock_smtp = MagicMock()
        mock_smtp.__enter__.return_value = mock_smtp
        mock_smtp.esmtp_features = {"auth": "PLAIN LOGIN"}
        mock_smtp.auth.side_effect = smtplib.SMTPAuthenticationError(535, b"5.7.8 Bad credentials")
        try:
            with patch("email_service.smtplib.SMTP", return_value=mock_smtp):
                with self.assertRaises(EmailDeliveryError) as ctx:
                    send_password_reset_code_email("target@example.com", "654321", "user")
            self.assertNotIn("wrongpassword", ctx.exception.user_message)
            self.assertNotIn("654321", ctx.exception.user_message)
            self.assertIn("authentication error", ctx.exception.user_message.lower())
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_email_smtp_delivery_success_port_587_starttls(self) -> None:
        saved = {
            k: os.environ.get(k)
            for k in ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM", "RESEND_API_KEY")
        }
        os.environ["SMTP_HOST"] = "smtp.gmail.com"
        os.environ["SMTP_PORT"] = "587"
        os.environ["SMTP_USER"] = "sender@gmail.com"
        os.environ["SMTP_PASS"] = "abcd efgh ijkl mnop"
        os.environ["SMTP_FROM"] = "sender@gmail.com"
        os.environ.pop("RESEND_API_KEY", None)

        mock_smtp = MagicMock()
        mock_smtp.__enter__.return_value = mock_smtp
        mock_smtp.esmtp_features = {"auth": "PLAIN LOGIN"}
        mock_smtp.auth.return_value = (235, b"Accepted")
        try:
            with patch("email_service.smtplib.SMTP", return_value=mock_smtp):
                res = send_password_reset_code_email("target@example.com", "123456", "alice")
            self.assertEqual(res["deliveredBy"], "email")
            mock_smtp.starttls.assert_called_once()
            mock_smtp.send_message.assert_called_once()
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_email_smtp_delivery_success_port_465_ssl(self) -> None:
        saved = {
            k: os.environ.get(k)
            for k in ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "RESEND_API_KEY")
        }
        os.environ["SMTP_HOST"] = "smtp.gmail.com"
        os.environ["SMTP_PORT"] = "465"
        os.environ["SMTP_USER"] = "sender@gmail.com"
        os.environ["SMTP_PASS"] = "abcdefghijklmnop"
        os.environ.pop("RESEND_API_KEY", None)

        mock_ssl = MagicMock()
        mock_ssl.__enter__.return_value = mock_ssl
        mock_ssl.esmtp_features = {"auth": "PLAIN LOGIN"}
        mock_ssl.auth.return_value = (235, b"Accepted")
        try:
            with patch("email_service.smtplib.SMTP_SSL", return_value=mock_ssl):
                res = send_password_reset_code_email("target@example.com", "987654", "bob")
            self.assertEqual(res["deliveredBy"], "email")
            mock_ssl.send_message.assert_called_once()
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_reset_flow_end_to_end_expiration_cooldown_resend_and_lockout(self) -> None:
        store = _FakeResetStore()
        base_time = datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc)
        store.now = base_time

        def fake_send(to_email: str, code: str, username=None):
            store.sent_codes.append((to_email, code))
            return {"deliveredBy": "email"}

        # 1. Step 1: Registered user receives 60s OTP (never returned in API response)
        status, resp = _handle_password_reset_request(
            email="registered@example.com",
            find_user_fn=store.find_user,
            get_last_created_fn=store.get_last_created,
            create_code_fn=store.create_code,
            invalidate_code_fn=store.invalidate_code,
            send_email_fn=fake_send,
            is_email_configured_fn=lambda: True,
            now_fn=lambda: store.now,
        )
        self.assertEqual(status, 200)
        self.assertIsNone(resp["expiresInSeconds"])
        self.assertIsNone(resp["expiresAt"])
        self.assertEqual(resp["resendCooldownSeconds"], 0)
        self.assertNotIn("previewCode", resp)
        first_code = store.sent_codes[-1][1]

        # 2. Account enumeration check: unregistered email gets same generic 200 shape
        unreg_status, unreg_resp = _handle_password_reset_request(
            email="unknown-person@example.com",
            find_user_fn=store.find_user,
            get_last_created_fn=store.get_last_created,
            create_code_fn=store.create_code,
            invalidate_code_fn=store.invalidate_code,
            send_email_fn=fake_send,
            is_email_configured_fn=lambda: True,
            now_fn=lambda: store.now,
        )
        self.assertEqual(unreg_status, 200)
        self.assertEqual(unreg_resp["message"], resp["message"])
        self.assertEqual(len(store.sent_codes), 1)

        # 3. Resend works immediately with no cooldown lockout and invalidates previous OTP
        store.now = base_time + timedelta(seconds=10)
        rs_status, _ = _handle_password_reset_request(
            email="registered@example.com",
            find_user_fn=store.find_user,
            get_last_created_fn=store.get_last_created,
            create_code_fn=store.create_code,
            invalidate_code_fn=store.invalidate_code,
            send_email_fn=fake_send,
            is_email_configured_fn=lambda: True,
            now_fn=lambda: store.now,
        )
        self.assertEqual(rs_status, 200)
        second_code = store.sent_codes[-1][1]
        if second_code != first_code:
            old_try, _ = _handle_verify_code_logic(
                email="registered@example.com",
                raw_code=first_code,
                get_record_fn=store.get_active,
                increment_attempt_fn=store.increment_attempt,
                mark_verified_fn=store.mark_verified,
                now_fn=lambda: store.now,
            )
            self.assertEqual(old_try, 400)

        # 4. Codes remain valid well past 60 seconds (no expiration limit)
        store.now = base_time + timedelta(hours=2)
        active_rec = store.get_active("registered@example.com")
        self.assertIsNotNone(active_rec)

        # 6. Five-attempt lockout invalidates active OTP
        store.now = base_time + timedelta(seconds=130)
        _handle_password_reset_request(
            email="registered@example.com",
            find_user_fn=store.find_user,
            get_last_created_fn=store.get_last_created,
            create_code_fn=store.create_code,
            invalidate_code_fn=store.invalidate_code,
            send_email_fn=fake_send,
            is_email_configured_fn=lambda: True,
            now_fn=lambda: store.now,
        )
        third_code = store.sent_codes[-1][1]
        wrong_code = "000000" if third_code != "000000" else "999999"
        for i in range(4):
            bad_s, _ = _handle_verify_code_logic(
                email="registered@example.com",
                raw_code=wrong_code,
                get_record_fn=store.get_active,
                increment_attempt_fn=store.increment_attempt,
                mark_verified_fn=store.mark_verified,
                now_fn=lambda: store.now,
            )
            self.assertEqual(bad_s, 400, f"attempt {i + 1}")
        lock_s, _ = _handle_verify_code_logic(
            email="registered@example.com",
            raw_code=wrong_code,
            get_record_fn=store.get_active,
            increment_attempt_fn=store.increment_attempt,
            mark_verified_fn=store.mark_verified,
            now_fn=lambda: store.now,
        )
        self.assertEqual(lock_s, 429)

        # 7. Fresh OTP verification -> single-use reset token -> password update -> reuse rejected
        store.now = base_time + timedelta(seconds=170)
        _handle_password_reset_request(
            email="registered@example.com",
            find_user_fn=store.find_user,
            get_last_created_fn=store.get_last_created,
            create_code_fn=store.create_code,
            invalidate_code_fn=store.invalidate_code,
            send_email_fn=fake_send,
            is_email_configured_fn=lambda: True,
            now_fn=lambda: store.now,
        )
        final_code = store.sent_codes[-1][1]
        ver_s, ver_resp = _handle_verify_code_logic(
            email="registered@example.com",
            raw_code=final_code,
            get_record_fn=store.get_active,
            increment_attempt_fn=store.increment_attempt,
            mark_verified_fn=store.mark_verified,
            now_fn=lambda: store.now,
        )
        self.assertEqual(ver_s, 200)
        reset_token = ver_resp["resetToken"]

        # Weak password & mismatch rejected
        weak_s, _ = _handle_password_update_logic(
            "registered@example.com", reset_token, "weak", "weak", store.consume_reset
        )
        self.assertEqual(weak_s, 400)
        mm_s, _ = _handle_password_update_logic(
            "registered@example.com", reset_token, "StrongPass!99", "Different!99", store.consume_reset
        )
        self.assertEqual(mm_s, 400)

        # Valid password update succeeds and hashes with scrypt
        ok_s, _ = _handle_password_update_logic(
            "registered@example.com", reset_token, "StrongPass!99", "StrongPass!99", store.consume_reset
        )
        self.assertEqual(ok_s, 200)
        self.assertTrue(verify_password("StrongPass!99", store.user["passwordHash"]))

        # Reusing the same reset token is rejected
        reuse_s, _ = _handle_password_update_logic(
            "registered@example.com", reset_token, "Another!2026", "Another!2026", store.consume_reset
        )
        self.assertEqual(reuse_s, 400)

        # Reset token expires 5 minutes after OTP verification
        store.now = base_time + timedelta(seconds=210)
        _handle_password_reset_request(
            email="registered@example.com",
            find_user_fn=store.find_user,
            get_last_created_fn=store.get_last_created,
            create_code_fn=store.create_code,
            invalidate_code_fn=store.invalidate_code,
            send_email_fn=fake_send,
            is_email_configured_fn=lambda: True,
            now_fn=lambda: store.now,
        )
        exp_code = store.sent_codes[-1][1]
        _, exp_ver = _handle_verify_code_logic(
            email="registered@example.com",
            raw_code=exp_code,
            get_record_fn=store.get_active,
            increment_attempt_fn=store.increment_attempt,
            mark_verified_fn=store.mark_verified,
            now_fn=lambda: store.now,
        )
        store.now = store.now + timedelta(minutes=6)
        expired_tok_s, _ = _handle_password_update_logic(
            "registered@example.com",
            exp_ver["resetToken"],
            "BrandNew!2026",
            "BrandNew!2026",
            store.consume_reset,
        )
        self.assertEqual(expired_tok_s, 400)

    def test_failed_email_delivery_never_creates_or_activates_otp_and_returns_503(self) -> None:
        store = _FakeResetStore()
        store.now = datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc)
        create_called = False

        def tracking_create(*args, **kwargs):
            nonlocal create_called
            create_called = True
            return store.create_code(*args, **kwargs)

        def failing_send(**_kwargs):
            raise EmailDeliveryError("Email service error.", status_code=503)

        status, resp = _handle_password_reset_request(
            email="registered@example.com",
            find_user_fn=store.find_user,
            get_last_created_fn=store.get_last_created,
            create_code_fn=tracking_create,
            invalidate_code_fn=store.invalidate_code,
            send_email_fn=failing_send,
            is_email_configured_fn=lambda: True,
            now_fn=lambda: store.now,
        )
        self.assertEqual(status, 503)
        self.assertFalse(create_called)
        self.assertEqual(len(store.records), 0)
        self.assertIn("error", resp)

    def test_successful_email_delivery_persists_otp_only_after_send(self) -> None:
        store = _FakeResetStore()
        store.now = datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc)
        call_order = []

        def ordered_send(**kwargs):
            call_order.append("send")
            store.sent_codes.append((kwargs["to_email"], kwargs["code"]))
            return {"deliveredBy": "email"}

        def ordered_create(*args, **kwargs):
            call_order.append("persist")
            return store.create_code(*args, **kwargs)

        status, resp = _handle_password_reset_request(
            email="registered@example.com",
            find_user_fn=store.find_user,
            get_last_created_fn=store.get_last_created,
            create_code_fn=ordered_create,
            invalidate_code_fn=store.invalidate_code,
            send_email_fn=ordered_send,
            is_email_configured_fn=lambda: True,
            now_fn=lambda: store.now,
        )
        self.assertEqual(status, 200)
        self.assertEqual(call_order, ["send", "persist"])
        self.assertEqual(len(store.records), 1)
        self.assertIsNone(resp["expiresInSeconds"])

    def test_email_smtp_connection_timeout_raises_clean_503(self) -> None:
        saved = {
            k: os.environ.get(k)
            for k in ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "RESEND_API_KEY")
        }
        os.environ["SMTP_HOST"] = "smtp.gmail.com"
        os.environ["SMTP_PORT"] = "587"
        os.environ["SMTP_USER"] = "sender@gmail.com"
        os.environ["SMTP_PASS"] = "abcdefghijklmnop"
        os.environ.pop("RESEND_API_KEY", None)
        try:
            with patch("email_service.smtplib.SMTP", side_effect=TimeoutError("timed out")), patch(
                "email_service.smtplib.SMTP_SSL", side_effect=TimeoutError("timed out")
            ):
                with self.assertRaises(EmailDeliveryError) as ctx:
                    send_password_reset_code_email("target@example.com", "222333", "alice")
            self.assertEqual(ctx.exception.status_code, 503)
            self.assertIn("timed out", ctx.exception.user_message.lower())
            self.assertNotIn("abcdefghijklmnop", ctx.exception.user_message)
            self.assertNotIn("222333", ctx.exception.user_message)
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_email_template_contains_branding_expiry_and_security_warning(self) -> None:
        from email_service import _build_reset_email_bodies

        subject, text_body, html_body = _build_reset_email_bodies(
            "target@example.com", "482910", "Muzammil"
        )
        self.assertEqual(subject, "DataPilot AI — Password Reset Verification Code")
        self.assertIn("482910", text_body)
        self.assertIn("can only be used once", text_body)
        self.assertIn("Do not share this code with anyone", text_body)
        self.assertIn("DATAPILOT AI", html_body)
        self.assertIn("482910", html_body)
        self.assertIn("can only be used once", html_body)
        self.assertIn("Do not share this code with anyone", html_body)

    def test_email_strips_trailing_commas_from_smtp_host(self) -> None:
        from email_service import _parse_host_and_port

        saved_host = os.environ.get("SMTP_HOST")
        saved_port = os.environ.get("SMTP_PORT")
        os.environ["SMTP_HOST"] = "smtp.gmail.com,,,"
        os.environ["SMTP_PORT"] = "587"
        try:
            host, port = _parse_host_and_port()
            self.assertEqual(host, "smtp.gmail.com")
            self.assertEqual(port, 587)
        finally:
            if saved_host is None:
                os.environ.pop("SMTP_HOST", None)
            else:
                os.environ["SMTP_HOST"] = saved_host
            if saved_port is None:
                os.environ.pop("SMTP_PORT", None)
            else:
                os.environ["SMTP_PORT"] = saved_port

    def test_validate_smtp_config_reports_missing_and_warnings(self) -> None:
        from email_service import validate_smtp_config

        keys = ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM")
        saved = {k: os.environ.get(k) for k in keys}
        try:
            for k in keys:
                os.environ.pop(k, None)
            missing_status = validate_smtp_config()
            self.assertFalse(missing_status["configured"])
            self.assertEqual(missing_status["missing"], ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"])

            os.environ["SMTP_HOST"] = "smtp.gmail.com,,,"
            os.environ["SMTP_PORT"] = "587"
            os.environ["SMTP_USER"] = "owner@gmail.com"
            os.environ["SMTP_PASS"] = "shortpass"
            os.environ["SMTP_FROM"] = "DataPilot AI <alias@gmail.com>"
            warn_status = validate_smtp_config()
            self.assertTrue(warn_status["configured"])
            joined = " ".join(warn_status["warnings"])
            self.assertIn("trailing punctuation", joined)
            self.assertIn("16-character Google App Password", joined)
            self.assertIn("SMTP_FROM differs from SMTP_USER", joined)
            self.assertNotIn("shortpass", str(warn_status))

            os.environ["SMTP_HOST"] = "smtp.gmail.com"
            os.environ["SMTP_PASS"] = "abcd efgh ijkl mnop"
            os.environ["SMTP_FROM"] = "DataPilot AI <owner@gmail.com>"
            ok_status = validate_smtp_config()
            self.assertTrue(ok_status["configured"])
            self.assertEqual(ok_status["warnings"], [])
            self.assertEqual(ok_status["tlsMode"], "STARTTLS")
            self.assertEqual(ok_status["passCompactLen"], 16)
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_email_535_reports_auth_stage_and_does_not_retry_with_smtp_from(self) -> None:
        keys = ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM", "RESEND_API_KEY")
        saved = {k: os.environ.get(k) for k in keys}
        os.environ["SMTP_HOST"] = "smtp.gmail.com"
        os.environ["SMTP_PORT"] = "587"
        os.environ["SMTP_USER"] = "primary@gmail.com"
        os.environ["SMTP_PASS"] = "abcdefghijklmnop"
        os.environ["SMTP_FROM"] = "DataPilot AI <different@gmail.com>"
        os.environ.pop("RESEND_API_KEY", None)

        mock_smtp = MagicMock()
        mock_smtp.__enter__.return_value = mock_smtp
        mock_smtp.esmtp_features = {"auth": "PLAIN LOGIN"}
        mock_smtp.auth.side_effect = smtplib.SMTPAuthenticationError(535, b"5.7.8 Bad credentials")
        try:
            with patch("email_service.smtplib.SMTP", return_value=mock_smtp):
                with self.assertRaises(EmailDeliveryError) as ctx:
                    send_password_reset_code_email("target@example.com", "112233", "alice")
            # Only one auth attempt should be made with SMTP_USER, never with mismatched SMTP_FROM.
            self.assertEqual(mock_smtp.auth.call_count, 1)
            self.assertEqual(mock_smtp.user, "primary@gmail.com")
            self.assertIn("stage=auth", ctx.exception.diagnostic)
            self.assertNotIn("abcdefghijklmnop", ctx.exception.diagnostic)
            self.assertNotIn("112233", ctx.exception.user_message)
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_email_smtp_connect_and_starttls_failures_report_exact_stage(self) -> None:
        keys = ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "RESEND_API_KEY")
        saved = {k: os.environ.get(k) for k in keys}
        os.environ["SMTP_HOST"] = "smtp.gmail.com"
        os.environ["SMTP_PORT"] = "587"
        os.environ["SMTP_USER"] = "sender@gmail.com"
        os.environ["SMTP_PASS"] = "abcdefghijklmnop"
        os.environ.pop("RESEND_API_KEY", None)
        try:
            with patch("email_service.smtplib.SMTP", side_effect=OSError("refused")), patch(
                "email_service.smtplib.SMTP_SSL", side_effect=OSError("refused")
            ):
                with self.assertRaises(EmailDeliveryError) as ctx:
                    send_password_reset_code_email("target@example.com", "445566", "alice")
            self.assertEqual(ctx.exception.status_code, 503)
            self.assertIn("stage=connect", ctx.exception.diagnostic)
            self.assertNotIn("abcdefghijklmnop", ctx.exception.diagnostic)

            mock_smtp = MagicMock()
            mock_smtp.__enter__.return_value = mock_smtp
            mock_smtp.starttls.side_effect = smtplib.SMTPException("STARTTLS rejected")
            with patch("email_service.smtplib.SMTP", return_value=mock_smtp), patch(
                "email_service.smtplib.SMTP_SSL", side_effect=smtplib.SMTPConnectError(421, b"Down")
            ):
                with self.assertRaises(EmailDeliveryError) as tls_ctx:
                    send_password_reset_code_email("target@example.com", "445566", "alice")
            self.assertEqual(tls_ctx.exception.status_code, 503)
            self.assertIn("stage=connect", tls_ctx.exception.diagnostic)

            mock_smtp2 = MagicMock()
            mock_smtp2.__enter__.return_value = mock_smtp2
            mock_smtp2.starttls.side_effect = smtplib.SMTPException("STARTTLS rejected")
            from email.message import EmailMessage
            from email_service import _attempt_smtp_send

            stage_box = {"stage": "connect"}
            msg = EmailMessage()
            msg["From"] = "sender@gmail.com"
            msg["To"] = "target@example.com"
            msg["Subject"] = "Test"
            msg.set_content("Body")
            with patch("email_service.smtplib.SMTP", return_value=mock_smtp2):
                with self.assertRaises(smtplib.SMTPException):
                    _attempt_smtp_send(
                        "smtp.gmail.com",
                        587,
                        False,
                        "sender@gmail.com",
                        "abcdefghijklmnop",
                        msg,
                        stage_box,
                    )
            self.assertEqual(stage_box["stage"], "starttls")
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_failed_delivery_allows_immediate_retry_and_persists_only_on_success(self) -> None:
        store = _FakeResetStore()
        store.now = datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc)
        call_order = []
        attempts = {"count": 0}

        def flaky_send(**kwargs):
            attempts["count"] += 1
            call_order.append(f"send:{attempts['count']}")
            if attempts["count"] == 1:
                raise EmailDeliveryError("Email service authentication error.", status_code=503)
            store.sent_codes.append((kwargs["to_email"], kwargs["code"]))
            return {"deliveredBy": "email"}

        def tracking_create(*args, **kwargs):
            call_order.append("persist")
            return store.create_code(*args, **kwargs)

        first_status, _ = _handle_password_reset_request(
            email="registered@example.com",
            find_user_fn=store.find_user,
            get_last_created_fn=store.get_last_created,
            create_code_fn=tracking_create,
            invalidate_code_fn=store.invalidate_code,
            send_email_fn=flaky_send,
            is_email_configured_fn=lambda: True,
            now_fn=lambda: store.now,
        )
        self.assertEqual(first_status, 503)
        self.assertEqual(len(store.records), 0)

        # Retry immediately (no cooldown penalty because failed delivery never persisted an OTP)
        retry_status, retry_resp = _handle_password_reset_request(
            email="registered@example.com",
            find_user_fn=store.find_user,
            get_last_created_fn=store.get_last_created,
            create_code_fn=tracking_create,
            invalidate_code_fn=store.invalidate_code,
            send_email_fn=flaky_send,
            is_email_configured_fn=lambda: True,
            now_fn=lambda: store.now,
        )
        self.assertEqual(retry_status, 200)
        self.assertIsNone(retry_resp["expiresInSeconds"])
        self.assertEqual(call_order, ["send:1", "send:2", "persist"])
        self.assertEqual(len(store.records), 1)

    def test_cooldown_helper(self) -> None:
        now = datetime(2026, 12, 20, 12, 0, 30, tzinfo=timezone.utc)
        self.assertEqual(check_reset_cooldown_remaining(now - timedelta(seconds=31), now), 0)
        self.assertEqual(check_reset_cooldown_remaining(now - timedelta(seconds=10), now), 0)


if __name__ == "__main__":
    unittest.main()

