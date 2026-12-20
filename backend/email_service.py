"""SMTP email delivery service for DataPilot AI password reset codes."""

from __future__ import annotations

import html
import os
import smtplib
import ssl
from email.message import EmailMessage
from typing import Dict, Optional


def is_smtp_configured() -> bool:
    return bool(
        (os.getenv("SMTP_HOST") or "").strip()
        and (os.getenv("SMTP_USER") or "").strip()
        and (os.getenv("SMTP_PASS") or "").strip()
    )


def send_password_reset_code_email(
    to_email: str,
    code: str,
    username: Optional[str] = None,
) -> Dict[str, str]:
    if not is_smtp_configured():
        env_mode = (os.getenv("NODE_ENV") or os.getenv("APP_ENV") or "").strip().lower()
        if env_mode == "production":
            raise RuntimeError(
                "Email delivery is not configured on the server (SMTP_HOST/SMTP_USER/SMTP_PASS)."
            )
        return {"deliveredBy": "preview"}

    host = (os.getenv("SMTP_HOST") or "").strip()
    port_raw = (os.getenv("SMTP_PORT") or "587").strip()
    port = int(port_raw) if port_raw.isdigit() else 587
    user = (os.getenv("SMTP_USER") or "").strip()
    password = (os.getenv("SMTP_PASS") or "").strip()
    sender = (os.getenv("SMTP_FROM") or "").strip() or user

    greeting_name = (username or "").strip() or "there"
    safe_greeting = html.escape(greeting_name)
    safe_code = html.escape(code)

    msg = EmailMessage()
    msg["From"] = f"DataPilot AI <{sender}>"
    msg["To"] = to_email
    msg["Subject"] = "DataPilot AI Password Reset Code (Expires in 2 Minutes)"
    msg.set_content(
        "\n".join(
            [
                f"Hi {greeting_name},",
                "",
                f"Your DataPilot AI password reset verification code is: {code}",
                "",
                "This code expires in 2 minutes. If you did not request a password reset, you can safely ignore this email.",
            ]
        )
    )
    msg.add_alternative(
        f"""
        <div style="font-family: Inter, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
          <h2 style="margin: 0 0 8px; color: #0f172a; font-size: 18px;">DataPilot AI Password Reset</h2>
          <p style="margin: 0 0 16px; color: #475569; font-size: 14px;">Hi {safe_greeting}, use the verification code below within <strong>2 minutes</strong> to reset your password:</p>
          <div style="background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px 18px; text-align: center; font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #4f46e5;">
            {safe_code}
          </div>
          <p style="margin: 16px 0 0; color: #64748b; font-size: 12px;">If you did not request this reset, no changes have been made to your account.</p>
        </div>
        """,
        subtype="html",
    )

    context = ssl.create_default_context()
    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=15, context=context) as server:
            server.login(user, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=15) as server:
            server.ehlo()
            server.starttls(context=context)
            server.ehlo()
            server.login(user, password)
            server.send_message(msg)

    return {"deliveredBy": "email"}
