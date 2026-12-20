import re
import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from auth_crypto import (
    generate_reset_token,
    generate_six_digit_code,
    hash_password,
    hash_reset_secret,
    sign_session_token,
    timing_safe_hex_equal,
    verify_password,
    verify_session_token,
)


class TestAuthCrypto(unittest.TestCase):
    def test_scrypt_password_hashing_and_verification(self) -> None:
        hash_a = hash_password("StrongPass!99")
        hash_b = hash_password("StrongPass!99")
        self.assertNotEqual(hash_a, hash_b)
        self.assertTrue(verify_password("StrongPass!99", hash_a))
        self.assertFalse(verify_password("WrongPass!99", hash_a))
        self.assertFalse(verify_password("StrongPass!99", "malformed"))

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
        code = generate_six_digit_code()
        self.assertRegex(code, r"^\d{6}$")

        code_hash = hash_reset_secret(code)
        self.assertTrue(timing_safe_hex_equal(code_hash, hash_reset_secret(code)))
        self.assertFalse(timing_safe_hex_equal(code_hash, hash_reset_secret("000000")))

        token_a = generate_reset_token()
        token_b = generate_reset_token()
        self.assertNotEqual(token_a, token_b)
        self.assertGreaterEqual(len(token_a), 32)


if __name__ == "__main__":
    unittest.main()
