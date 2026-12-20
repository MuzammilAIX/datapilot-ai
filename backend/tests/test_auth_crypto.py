import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from auth_crypto import (
    OTP_TTL_SECONDS,
    RESEND_COOLDOWN_SECONDS,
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
    verify_session_token,
)


class TestAuthCrypto(unittest.TestCase):
    def test_otp_and_cooldown_constants(self) -> None:
        self.assertEqual(OTP_TTL_SECONDS, 0)
        self.assertEqual(RESEND_COOLDOWN_SECONDS, 0)

    def test_scrypt_password_hashing_and_verification(self) -> None:
        hash_a = hash_password("StrongPass!99")
        hash_b = hash_password("StrongPass!99")
        self.assertNotEqual(hash_a, hash_b)
        self.assertTrue(verify_password("StrongPass!99", hash_a))
        self.assertFalse(verify_password("WrongPass!99", hash_a))
        self.assertFalse(verify_password("StrongPass!99", "malformed"))

    def test_password_strength_validator(self) -> None:
        self.assertIsNotNone(validate_password_strength("short"))
        self.assertIsNotNone(validate_password_strength("alllowercase1!"))
        self.assertIsNotNone(validate_password_strength("ALLUPPERCASE1!"))
        self.assertIsNotNone(validate_password_strength("NoDigitsHere!"))
        self.assertIsNotNone(validate_password_strength("NoSpecial123"))
        self.assertIsNone(validate_password_strength("ValidPass!2026"))

    def test_password_version_fingerprint_changes_on_reset(self) -> None:
        old_hash = hash_password("OldPass!123")
        new_hash = hash_password("NewPass!456")
        old_ver = compute_password_version(old_hash)
        new_ver = compute_password_version(new_hash)
        self.assertEqual(len(old_ver), 16)
        self.assertNotEqual(old_ver, new_ver)

        token = sign_session_token(
            {
                "uid": "local-99",
                "email": "user@example.com",
                "displayName": "user",
                "passwordHash": old_hash,
            }
        )
        decoded = verify_session_token(token)
        assert decoded is not None
        self.assertEqual(decoded["pwdVer"], old_ver)
        self.assertNotEqual(decoded["pwdVer"], new_ver)

    def test_mask_email(self) -> None:
        self.assertEqual(mask_email("nmuzammil690@gmail.com"), "n****0@gmail.com")
        self.assertEqual(mask_email("ab@example.com"), "a*@example.com")
        self.assertEqual(mask_email("a@example.com"), "*@example.com")

    def test_sign_and_verify_session_tokens_and_reject_tampering(self) -> None:
        token = sign_session_token(
            {
                "uid": "local-123",
                "email": "analyst@example.com",
                "displayName": "analyst_bi",
                "username": "analyst_bi",
                "phone": "+923001234567",
            }
        )
        verified = verify_session_token(token)
        self.assertIsNotNone(verified)
        assert verified is not None
        self.assertEqual(verified["uid"], "local-123")
        self.assertEqual(verified["username"], "analyst_bi")

        tampered = token[:-4] + "AAAA"
        self.assertIsNone(verify_session_token(tampered))

    def test_six_digit_codes_reset_tokens_and_hmac(self) -> None:
        codes = {generate_six_digit_code() for _ in range(25)}
        for code in codes:
            self.assertRegex(code, r"^\d{6}$")
        self.assertGreater(len(codes), 15)

        sample_code = next(iter(codes))
        code_hash = hash_reset_secret(sample_code)
        self.assertNotEqual(code_hash, sample_code)
        self.assertTrue(timing_safe_hex_equal(code_hash, hash_reset_secret(sample_code)))
        self.assertFalse(timing_safe_hex_equal(code_hash, hash_reset_secret("000000")))

        token_a = generate_reset_token()
        token_b = generate_reset_token()
        self.assertNotEqual(token_a, token_b)
        self.assertGreaterEqual(len(token_a), 32)


if __name__ == "__main__":
    unittest.main()
