"""Email delivery service (SMTP & optional Resend API) for DataPilot AI reset codes.

Supports Gmail SMTP (`smtp.gmail.com` on port 587 STARTTLS or port 465 SSL) and
optional HTTPS delivery via `RESEND_API_KEY`. Never exposes credentials, raw
SMTP transcripts, or OTP values to clients or logs.
"""

from __future__ import annotations

import html
import json
import os
import smtplib
import ssl
import sys
import urllib.error
import urllib.request
from email.message import EmailMessage
from email.utils import parseaddr
from typing import Dict, List, Optional, Tuple


class EmailDeliveryError(RuntimeError):
    """Structured error separating user-safe messages from server diagnostics."""

    def __init__(self, user_message: str, diagnostic: str = "", status_code: int = 503) -> None:
        super().__init__(user_message)
        self.user_message = user_message
        self.diagnostic = diagnostic
        self.status_code = status_code


def _clean_env(name: str, default: str = "") -> str:
    raw = os.getenv(name) or default
    for ch in ("\xa0", "\u200b", "\u200c", "\u200d", "\ufeff"):
        raw = raw.replace(ch, "")
    raw = raw.strip()
    if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in ("'", '"'):
        raw = raw[1:-1].strip()
    return raw


def _extract_email_addr(raw: str) -> str:
    _, parsed = parseaddr(raw)
    return (parsed or raw).strip()


def _parse_host_and_port() -> Tuple[str, int]:
    raw_host = _clean_env("SMTP_HOST")
    if "://" in raw_host:
        raw_host = raw_host.split("://", 1)[1]
    raw_host = raw_host.split("/", 1)[0].rstrip(",; \t").strip()

    port_raw = _clean_env("SMTP_PORT", "587")
    port = int(port_raw) if port_raw.isdigit() else 587

    if ":" in raw_host:
        host_part, port_part = raw_host.rsplit(":", 1)
        if host_part.strip() and port_part.strip().isdigit():
            raw_host = host_part.strip()
            if not _clean_env("SMTP_PORT"):
                port = int(port_part.strip())

    return raw_host, port


def is_smtp_configured() -> bool:
    host, _ = _parse_host_and_port()
    return bool(host and _extract_email_addr(_clean_env("SMTP_USER")) and _clean_env("SMTP_PASS"))


def is_email_delivery_configured() -> bool:
    return is_smtp_configured() or bool(_clean_env("RESEND_API_KEY"))


def _mask_addr_for_log(addr: str) -> str:
    clean = (addr or "").strip().lower()
    if "@" not in clean:
        return "<not-an-email>" if clean else "<empty>"
    local, domain = clean.split("@", 1)
    if len(local) <= 2:
        return f"{local[0]}*@{domain}"
    return f"{local[0]}{'*' * min(len(local) - 2, 4)}{local[-1]}@{domain}"


def validate_smtp_config() -> Dict[str, object]:
    """Validate SMTP configuration without exposing secrets."""
    raw_host = _clean_env("SMTP_HOST")
    host, port = _parse_host_and_port()
    user = _extract_email_addr(_clean_env("SMTP_USER"))
    password = _clean_env("SMTP_PASS")
    sender = _extract_email_addr(_clean_env("SMTP_FROM")) or user
    compact_len = len("".join(password.split()).replace("-", ""))

    missing: List[str] = []
    if not host:
        missing.append("SMTP_HOST")
    if not user:
        missing.append("SMTP_USER")
    if not password:
        missing.append("SMTP_PASS")

    warnings: List[str] = []
    if raw_host and raw_host.strip().rstrip(",; \t") != raw_host.strip():
        warnings.append("SMTP_HOST contains trailing punctuation; normalized automatically.")
    if host and "gmail" in host.lower():
        if port not in (587, 465):
            warnings.append(f"Gmail SMTP typically requires port 587 (STARTTLS) or 465 (SSL), got {port}.")
        if user and "@" not in user:
            warnings.append("SMTP_USER should be a full Gmail address.")
        if password and compact_len != 16:
            warnings.append(
                f"SMTP_PASS compacted length is {compact_len}; Gmail requires a 16-character Google App Password (not the regular account password)."
            )
        if user and sender and sender.lower() != user.lower():
            warnings.append(
                "SMTP_FROM differs from SMTP_USER; Gmail expects them to match unless configured as a verified alias."
            )

    return {
        "configured": len(missing) == 0,
        "host": host or None,
        "port": port,
        "tlsMode": "SSL" if port == 465 else "STARTTLS",
        "userMasked": _mask_addr_for_log(user),
        "fromMasked": _mask_addr_for_log(sender),
        "passCompactLen": compact_len if password else 0,
        "missing": missing,
        "warnings": warnings,
    }


def log_smtp_startup_status() -> Dict[str, object]:
    """Emit a concise, secret-free startup diagnostic log for SMTP configuration."""
    status = validate_smtp_config()
    if not status["configured"]:
        missing_str = ", ".join(status["missing"])  # type: ignore[arg-type]
        print(
            f"[email_service] SMTP startup check: incomplete (missing {missing_str}).",
            file=sys.stderr,
            flush=True,
        )
        return status

    print(
        f"[email_service] SMTP startup check: host={status['host']} port={status['port']} "
        f"tls={status['tlsMode']} user={status['userMasked']} from={status['fromMasked']} "
        f"passCompactLen={status['passCompactLen']}.",
        flush=True,
    )
    for w in status["warnings"]:  # type: ignore[union-attr]
        print(f"[email_service] SMTP config warning: {w}", file=sys.stderr, flush=True)
    return status


def _build_reset_email_bodies(
    to_email: str,
    code: str,
    username: Optional[str] = None,
) -> Tuple[str, str, str]:
    greeting_name = (username or "").strip() or "there"
    safe_greeting = html.escape(greeting_name)
    safe_code = html.escape(code)
    subject = "DataPilot AI — Password Reset Verification Code"
    text_body = "\n".join(
        [
            "DataPilot AI — Password Reset Verification Code",
            "",
            f"Hi {greeting_name},",
            "",
            "We received a request to reset the password for your DataPilot AI account.",
            f"Your 6-digit verification code is: {code}",
            "",
            "This code can only be used once and remains valid until you use it or request a new code.",
            "",
            "Security warning: Do not share this code with anyone. DataPilot AI will never ask you for this code.",
            "If you did not request a password reset, you can safely ignore this email and no changes will be made.",
        ]
    )
    html_body = f"""<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>{html.escape(subject)}</title>
  </head>
  <body style="margin: 0; padding: 24px 12px; background-color: #0B1120; font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; color: #F1F5F9;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width: 500px; margin: 0 auto;">
      <tr>
        <td style="background-color: #151F30; border: 1px solid #273449; border-radius: 14px; overflow: hidden;">
          <div style="height: 4px; background: #6366F1;"></div>
          <div style="padding: 28px 24px;">
            <div style="font-size: 13px; font-weight: 700; color: #818CF8; letter-spacing: 0.08em; margin-bottom: 12px;">
              DATAPILOT AI
            </div>
            <h1 style="margin: 0 0 10px; font-size: 20px; line-height: 1.3; font-weight: 600; color: #F1F5F9;">
              Password reset verification code
            </h1>
            <p style="margin: 0 0 18px; font-size: 14px; line-height: 1.6; color: #94A3B8;">
              Hi {safe_greeting}, we received a request to reset your DataPilot AI password. Enter the six-digit verification code below to continue.
            </p>
            <div style="background-color: #0B1120; border: 1px solid #273449; border-radius: 10px; padding: 18px 16px; text-align: center; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #818CF8;">
              {safe_code}
            </div>
            <p style="margin: 16px 0 18px; font-size: 13px; line-height: 1.5; color: #94A3B8; text-align: center;">
              This code can only be used once and remains valid until you use it or request a new code.
            </p>
            <div style="background-color: #1B2638; border: 1px solid #334155; border-left: 3px solid #F59E0B; border-radius: 8px; padding: 12px 14px; font-size: 12px; line-height: 1.5; color: #E2E8F0;">
              <strong>Security warning:</strong> Do not share this code with anyone. DataPilot AI will never ask you for this code.
            </div>
            <p style="margin: 18px 0 0; font-size: 12px; line-height: 1.5; color: #64748B;">
              If you did not request a password reset, you can safely ignore this email. No changes have been made to your account.
            </p>
          </div>
        </td>
      </tr>
    </table>
  </body>
</html>"""
    return subject, text_body, html_body


def _send_via_resend(
    api_key: str,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str,
) -> None:
    sender = (
        _extract_email_addr(_clean_env("RESEND_FROM"))
        or _extract_email_addr(_clean_env("SMTP_FROM"))
        or "onboarding@resend.dev"
    )
    payload = json.dumps(
        {
            "from": f"DataPilot AI <{sender}>",
            "to": [to_email],
            "subject": subject,
            "text": text_body,
            "html": html_body,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=payload,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            if resp.status >= 400:
                raise EmailDeliveryError(
                    "We could not send the verification email right now. Please try again later.",
                    diagnostic=f"Resend API returned HTTP {resp.status}",
                    status_code=503,
                )
    except urllib.error.HTTPError as exc:
        raise EmailDeliveryError(
            "We could not send the verification email right now. Please try again later.",
            diagnostic=f"Resend API rejected delivery with HTTP {exc.code}",
            status_code=503,
        ) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise EmailDeliveryError(
            "The verification email service timed out. Please try again in a moment.",
            diagnostic=f"Resend network error: {type(exc).__name__}",
            status_code=503,
        ) from exc


def _authenticate_smtp(server: smtplib.SMTP, user: str, password: str) -> None:
    auth_line = str(server.esmtp_features.get("auth") or "").upper()
    if "PLAIN" in auth_line.split():
        # Single PLAIN exchange prevents smtplib from retrying AUTH LOGIN on a socket
        # that Gmail closes immediately after returning 535.
        server.user = user
        server.password = password
        server.auth("PLAIN", server.auth_plain, initial_response_ok=True)
        return
    server.login(user, password)


def _attempt_smtp_send(
    host: str,
    port: int,
    use_ssl: bool,
    user: str,
    password: str,
    msg: EmailMessage,
    stage_box: Optional[Dict[str, str]] = None,
) -> None:
    def _set_stage(stage: str) -> None:
        if stage_box is not None:
            stage_box["stage"] = stage

    context = ssl.create_default_context()
    if use_ssl:
        _set_stage("connect")
        with smtplib.SMTP_SSL(
            host,
            port,
            local_hostname="datapilot.local",
            timeout=12,
            context=context,
        ) as server:
            _set_stage("ehlo")
            server.ehlo()
            _set_stage("auth")
            _authenticate_smtp(server, user, password)
            _set_stage("send_message")
            server.send_message(msg)
    else:
        _set_stage("connect")
        with smtplib.SMTP(
            host,
            port,
            local_hostname="datapilot.local",
            timeout=12,
        ) as server:
            _set_stage("ehlo")
            server.ehlo()
            _set_stage("starttls")
            server.starttls(context=context)
            _set_stage("ehlo_after_tls")
            server.ehlo()
            _set_stage("auth")
            _authenticate_smtp(server, user, password)
            _set_stage("send_message")
            server.send_message(msg)


def send_password_reset_code_email(
    to_email: str,
    code: str,
    username: Optional[str] = None,
) -> Dict[str, str]:
    subject, text_body, html_body = _build_reset_email_bodies(to_email, code, username)

    resend_key = _clean_env("RESEND_API_KEY")
    if resend_key and not is_smtp_configured():
        _send_via_resend(resend_key, to_email, subject, text_body, html_body)
        return {"deliveredBy": "email"}

    if not is_smtp_configured():
        print(
            "[email_service] SMTP failure stage=config: missing SMTP_HOST/SMTP_USER/SMTP_PASS.",
            file=sys.stderr,
            flush=True,
        )
        raise EmailDeliveryError(
            "Verification email delivery is temporarily unavailable. Please contact support or try again later.",
            diagnostic="Email delivery not configured (missing SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY).",
            status_code=503,
        )

    host, port = _parse_host_and_port()
    user = _extract_email_addr(_clean_env("SMTP_USER"))
    password = _clean_env("SMTP_PASS")
    sender = _extract_email_addr(_clean_env("SMTP_FROM")) or user

    msg = EmailMessage()
    msg["From"] = f"DataPilot AI <{sender}>"
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")

    attempts: List[Tuple[int, bool]] = [(port, port == 465)]
    if port == 587:
        attempts.append((465, True))
    elif port == 465:
        attempts.append((587, False))

    # Never attempt authentication with a different SMTP_FROM account, which causes
    # redundant 535 failures and risks temporary lockouts on Gmail.
    user_candidates = [user]
    if "gmail" in host.lower() and "@" not in user and user:
        user_candidates.append(f"{user}@gmail.com")

    password_candidates = [password]
    if "gmail" in host.lower():
        compact = "".join(password.split()).replace("-", "")
        if compact and compact != password:
            password_candidates.append(compact)

    last_exc: Optional[Exception] = None
    last_stage = "connect"
    for try_user in user_candidates:
        for try_password in password_candidates:
            for try_port, use_ssl in attempts:
                stage_box: Dict[str, str] = {"stage": "connect"}
                try:
                    _attempt_smtp_send(host, try_port, use_ssl, try_user, try_password, msg, stage_box)
                    return {"deliveredBy": "email"}
                except smtplib.SMTPAuthenticationError as auth_exc:
                    last_exc = auth_exc
                    last_stage = stage_box["stage"]
                    break
                except (smtplib.SMTPException, OSError, ssl.SSLError, TimeoutError) as exc:
                    last_exc = exc
                    last_stage = stage_box["stage"]

    if resend_key:
        _send_via_resend(resend_key, to_email, subject, text_body, html_body)
        return {"deliveredBy": "email"}

    if isinstance(last_exc, smtplib.SMTPAuthenticationError):
        raw_err = (
            last_exc.smtp_error.decode("utf-8", errors="replace")
            if isinstance(last_exc.smtp_error, (bytes, bytearray))
            else str(last_exc.smtp_error or "")
        )
        import re as _re

        enh_match = _re.search(r"\b(5\.\d+\.\d+)\b", raw_err)
        enhanced = enh_match.group(1) if enh_match else "unknown"
        compact_len = len("".join(password.split()).replace("-", ""))
        from_matches = sender.lower() == user.lower()
        print(
            f"[email_service] SMTP failure stage={last_stage} code={last_exc.smtp_code} "
            f"enhanced={enhanced} host={host} port={port} user={_mask_addr_for_log(user)} "
            f"from={_mask_addr_for_log(sender)} fromMatchesUser={from_matches} "
            f"passCompactLen={compact_len}. Verify SMTP_USER and SMTP_PASS (Gmail requires a matching account and active 16-character App Password).",
            file=sys.stderr,
            flush=True,
        )
        raise EmailDeliveryError(
            "We could not send the verification email right now due to an email service authentication error. Please try again later.",
            diagnostic=f"SMTP authentication rejected at stage={last_stage} ({last_exc.smtp_code} {enhanced}) on {host}:{port}",
            status_code=503,
        )

    if isinstance(last_exc, TimeoutError):
        print(
            f"[email_service] SMTP failure stage={last_stage}: connection timed out for host={host} port={port}.",
            file=sys.stderr,
            flush=True,
        )
        raise EmailDeliveryError(
            "The verification email service timed out. Please try again in a moment.",
            diagnostic=f"SMTP timeout at stage={last_stage} on {host}:{port}",
            status_code=503,
        )

    print(
        f"[email_service] SMTP failure stage={last_stage} host={host} port={port} error={type(last_exc).__name__}.",
        file=sys.stderr,
        flush=True,
    )
    raise EmailDeliveryError(
        "We could not send the verification email right now. Please try again later.",
        diagnostic=f"SMTP delivery error at stage={last_stage} ({type(last_exc).__name__}) on {host}:{port}",
        status_code=503,
    )

