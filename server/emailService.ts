import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

export class EmailDeliveryError extends Error {
  userMessage: string;
  diagnostic: string;
  statusCode: number;

  constructor(userMessage: string, diagnostic = '', statusCode = 503) {
    super(userMessage);
    this.name = 'EmailDeliveryError';
    this.userMessage = userMessage;
    this.diagnostic = diagnostic;
    this.statusCode = statusCode;
  }
}

function cleanEnv(name: string, fallback = ''): string {
  let raw = (process.env[name] ?? fallback)
    .replace(/[\u00a0\u200b-\u200d\ufeff]/g, '')
    .trim();
  if (raw.length >= 2 && raw[0] === raw[raw.length - 1] && (raw[0] === "'" || raw[0] === '"')) {
    raw = raw.slice(1, -1).trim();
  }
  return raw;
}

function extractEmailAddr(raw: string): string {
  const trimmed = (raw || '').trim();
  const match = trimmed.match(/<([^>]+)>/);
  return (match ? match[1] : trimmed).trim();
}

function parseHostAndPort(): { host: string; port: number } {
  let rawHost = cleanEnv('SMTP_HOST');
  if (rawHost.includes('://')) {
    rawHost = rawHost.split('://', 2)[1];
  }
  rawHost = rawHost.split('/', 1)[0].replace(/[,;\s]+$/g, '').trim();

  const portRaw = cleanEnv('SMTP_PORT', '587');
  let port = /^\d+$/.test(portRaw) ? Number(portRaw) : 587;

  const colonIdx = rawHost.lastIndexOf(':');
  if (colonIdx !== -1) {
    const hostPart = rawHost.slice(0, colonIdx).trim();
    const portPart = rawHost.slice(colonIdx + 1).trim();
    if (hostPart && /^\d+$/.test(portPart)) {
      rawHost = hostPart;
      if (!cleanEnv('SMTP_PORT')) {
        port = Number(portPart);
      }
    }
  }
  return { host: rawHost, port };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSmtpConfigured(): boolean {
  const { host } = parseHostAndPort();
  return Boolean(host && extractEmailAddr(cleanEnv('SMTP_USER')) && cleanEnv('SMTP_PASS'));
}

export function isEmailDeliveryConfigured(): boolean {
  return isSmtpConfigured() || Boolean(cleanEnv('RESEND_API_KEY'));
}

function maskAddrForLog(addr: string): string {
  const clean = (addr || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx === -1) return clean ? '<not-an-email>' : '<empty>';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (local.length <= 2) return `${local[0]}*@${domain}`;
  return `${local[0]}${'*'.repeat(Math.min(local.length - 2, 4))}${local[local.length - 1]}@${domain}`;
}

export interface SmtpConfigStatus {
  configured: boolean;
  host: string | null;
  port: number;
  tlsMode: 'SSL' | 'STARTTLS';
  userMasked: string;
  fromMasked: string;
  passCompactLen: number;
  missing: string[];
  warnings: string[];
}

export function validateSmtpConfig(): SmtpConfigStatus {
  const rawHost = cleanEnv('SMTP_HOST');
  const { host, port } = parseHostAndPort();
  const user = extractEmailAddr(cleanEnv('SMTP_USER'));
  const password = cleanEnv('SMTP_PASS');
  const sender = extractEmailAddr(cleanEnv('SMTP_FROM')) || user;
  const compactLen = password.replace(/[\s-]+/g, '').length;

  const missing: string[] = [];
  if (!host) missing.push('SMTP_HOST');
  if (!user) missing.push('SMTP_USER');
  if (!password) missing.push('SMTP_PASS');

  const warnings: string[] = [];
  if (rawHost && rawHost.replace(/[,;\s]+$/g, '') !== rawHost) {
    warnings.push('SMTP_HOST contains trailing punctuation; normalized automatically.');
  }
  if (host && host.toLowerCase().includes('gmail')) {
    if (port !== 587 && port !== 465) {
      warnings.push(`Gmail SMTP typically requires port 587 (STARTTLS) or 465 (SSL), got ${port}.`);
    }
    if (user && !user.includes('@')) {
      warnings.push('SMTP_USER should be a full Gmail address.');
    }
    if (password && compactLen !== 16) {
      warnings.push(
        `SMTP_PASS compacted length is ${compactLen}; Gmail requires a 16-character Google App Password (not the regular account password).`,
      );
    }
    if (user && sender && sender.toLowerCase() !== user.toLowerCase()) {
      warnings.push(
        'SMTP_FROM differs from SMTP_USER; Gmail expects them to match unless configured as a verified alias.',
      );
    }
  }

  return {
    configured: missing.length === 0,
    host: host || null,
    port,
    tlsMode: port === 465 ? 'SSL' : 'STARTTLS',
    userMasked: maskAddrForLog(user),
    fromMasked: maskAddrForLog(sender),
    passCompactLen: password ? compactLen : 0,
    missing,
    warnings,
  };
}

export function logSmtpStartupStatus(): SmtpConfigStatus {
  const status = validateSmtpConfig();
  if (!status.configured) {
    console.warn(`[email_service] SMTP startup check: incomplete (missing ${status.missing.join(', ')}).`);
    return status;
  }
  console.log(
    `[email_service] SMTP startup check: host=${status.host} port=${status.port} tls=${status.tlsMode} user=${status.userMasked} from=${status.fromMasked} passCompactLen=${status.passCompactLen}.`,
  );
  for (const w of status.warnings) {
    console.warn(`[email_service] SMTP config warning: ${w}`);
  }
  return status;
}

function buildResetEmailBodies(code: string, username?: string | null) {
  const greetingName = (username ?? '').trim() || 'there';
  const safeGreeting = escapeHtml(greetingName);
  const safeCode = escapeHtml(code);
  const subject = 'DataPilot AI — Password Reset Verification Code';
  const textBody = [
    'DataPilot AI — Password Reset Verification Code',
    '',
    `Hi ${greetingName},`,
    '',
    'We received a request to reset the password for your DataPilot AI account.',
    `Your 6-digit verification code is: ${code}`,
    '',
    'This code can only be used once and remains valid until you use it or request a new code.',
    '',
    'Security warning: Do not share this code with anyone. DataPilot AI will never ask you for this code.',
    'If you did not request a password reset, you can safely ignore this email and no changes will be made.',
  ].join('\n');

  const htmlBody = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(subject)}</title>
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
              Hi ${safeGreeting}, we received a request to reset your DataPilot AI password. Enter the six-digit verification code below to continue.
            </p>
            <div style="background-color: #0B1120; border: 1px solid #273449; border-radius: 10px; padding: 18px 16px; text-align: center; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #818CF8;">
              ${safeCode}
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
</html>`;
  return { subject, textBody, htmlBody };
}

async function sendViaResend(
  apiKey: string,
  toEmail: string,
  subject: string,
  textBody: string,
  htmlBody: string,
): Promise<void> {
  const sender =
    extractEmailAddr(cleanEnv('RESEND_FROM')) ||
    extractEmailAddr(cleanEnv('SMTP_FROM')) ||
    'onboarding@resend.dev';

  let resp: Response;
  try {
    resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `DataPilot AI <${sender}>`,
        to: [toEmail],
        subject,
        text: textBody,
        html: htmlBody,
      }),
      signal: AbortSignal.timeout(12000),
    });
  } catch (err) {
    const errName = err instanceof Error ? err.name : 'Error';
    throw new EmailDeliveryError(
      'The verification email service timed out. Please try again in a moment.',
      `Resend network error: ${errName}`,
      503,
    );
  }

  if (!resp.ok) {
    throw new EmailDeliveryError(
      'We could not send the verification email right now. Please try again later.',
      `Resend API rejected delivery with HTTP ${resp.status}`,
      503,
    );
  }
}

function isAuthError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; responseCode?: number };
  return e.code === 'EAUTH' || e.responseCode === 535 || e.responseCode === 534;
}

function detectSmtpStage(err: unknown): string {
  if (!err || typeof err !== 'object') return 'unknown';
  const e = err as { command?: unknown; code?: unknown };
  const cmd = typeof e.command === 'string' ? e.command.toUpperCase() : '';
  if (cmd.startsWith('AUTH')) return 'auth';
  if (cmd.startsWith('STARTTLS')) return 'starttls';
  if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) return 'ehlo';
  if (cmd.startsWith('MAIL') || cmd.startsWith('RCPT') || cmd.startsWith('DATA')) {
    return 'send_message';
  }
  if (cmd === 'CONN') return 'connect';
  const code = typeof e.code === 'string' ? e.code.toUpperCase() : '';
  if (code === 'EAUTH') return 'auth';
  if (code === 'ETLS') return 'starttls';
  if (code === 'ECONNECTION' || code === 'ECONNREFUSED' || code === 'EDNS' || code === 'ETIMEDOUT') {
    return 'connect';
  }
  return 'unknown';
}

const pooledTransporters = new Map<string, Transporter>();

function getPooledTransporter(opts: {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}): { key: string; transporter: Transporter } {
  const key = crypto
    .createHash('sha256')
    .update(`${opts.host}|${opts.port}|${opts.secure ? 1 : 0}|${opts.user}|${opts.pass}`, 'utf8')
    .digest('hex');

  const existing = pooledTransporters.get(key);
  if (existing) return { key, transporter: existing };

  // Keep cache bounded (rebuilds cleanly if SMTP secrets rotate).
  if (pooledTransporters.size >= 4) {
    for (const [oldKey, oldTx] of pooledTransporters.entries()) {
      try {
        oldTx.close();
      } catch {
        // Ignore close errors during eviction.
      }
      pooledTransporters.delete(oldKey);
    }
  }

  const transporter = nodemailer.createTransport({
    host: opts.host,
    port: opts.port,
    secure: opts.secure,
    requireTLS: !opts.secure,
    pool: true,
    maxConnections: 2,
    maxMessages: 100,
    rateLimit: 5,
    auth: { user: opts.user, pass: opts.pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });
  pooledTransporters.set(key, transporter);
  return { key, transporter };
}

function evictPooledTransporter(key: string): void {
  const tx = pooledTransporters.get(key);
  if (!tx) return;
  pooledTransporters.delete(key);
  try {
    tx.close();
  } catch {
    // Ignore close errors.
  }
}

export async function sendPasswordResetCodeEmail(
  toEmail: string,
  code: string,
  username?: string | null,
): Promise<{ deliveredBy: 'email' }> {
  const { subject, textBody, htmlBody } = buildResetEmailBodies(code, username);
  const resendKey = cleanEnv('RESEND_API_KEY');

  if (resendKey && !isSmtpConfigured()) {
    await sendViaResend(resendKey, toEmail, subject, textBody, htmlBody);
    return { deliveredBy: 'email' };
  }

  if (!isSmtpConfigured()) {
    console.error('[email_service] SMTP failure stage=config: missing SMTP_HOST/SMTP_USER/SMTP_PASS.');
    throw new EmailDeliveryError(
      'Verification email delivery is temporarily unavailable. Please contact support or try again later.',
      'Email delivery not configured (missing SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY).',
      503,
    );
  }

  const { host, port } = parseHostAndPort();
  const user = extractEmailAddr(cleanEnv('SMTP_USER'));
  const password = cleanEnv('SMTP_PASS');
  const sender = extractEmailAddr(cleanEnv('SMTP_FROM')) || user;

  const attempts: Array<{ port: number; secure: boolean }> = [{ port, secure: port === 465 }];
  if (port === 587) attempts.push({ port: 465, secure: true });
  else if (port === 465) attempts.push({ port: 587, secure: false });

  // Never attempt authentication with a different SMTP_FROM account, which causes
  // redundant 535 failures and risks temporary lockouts on Gmail.
  const userCandidates = [user];
  if (host.toLowerCase().includes('gmail') && user && !user.includes('@')) {
    userCandidates.push(`${user}@gmail.com`);
  }

  const passwordCandidates = [password];
  if (host.toLowerCase().includes('gmail')) {
    const compact = password.replace(/[\s-]+/g, '');
    if (compact && compact !== password) passwordCandidates.push(compact);
  }

  let lastErr: unknown = null;
  for (const tryUser of userCandidates) {
    for (const tryPass of passwordCandidates) {
      for (const attempt of attempts) {
        const { key, transporter } = getPooledTransporter({
          host,
          port: attempt.port,
          secure: attempt.secure,
          user: tryUser,
          pass: tryPass,
        });
        try {
          await transporter.sendMail({
            from: `DataPilot AI <${sender}>`,
            to: toEmail,
            subject,
            text: textBody,
            html: htmlBody,
          });
          return { deliveredBy: 'email' };
        } catch (err) {
          lastErr = err;
          evictPooledTransporter(key);
          if (isAuthError(err)) break;
        }
      }
    }
  }

  if (resendKey) {
    await sendViaResend(resendKey, toEmail, subject, textBody, htmlBody);
    return { deliveredBy: 'email' };
  }

  const stage = detectSmtpStage(lastErr);

  if (isAuthError(lastErr)) {
    const errObj =
      lastErr && typeof lastErr === 'object'
        ? (lastErr as { responseCode?: unknown; response?: unknown })
        : {};
    const codeNum = errObj.responseCode != null ? String(errObj.responseCode) : '535';
    const respText = typeof errObj.response === 'string' ? errObj.response : '';
    const enhancedMatch = respText.match(/\b(5\.\d+\.\d+)\b/);
    const enhanced = enhancedMatch ? enhancedMatch[1] : 'unknown';
    const compactLen = password.replace(/[\s-]+/g, '').length;
    const fromMatches = sender.toLowerCase() === user.toLowerCase();
    console.error(
      `[email_service] SMTP failure stage=${stage} code=${codeNum} enhanced=${enhanced} host=${host} port=${port} user=${maskAddrForLog(user)} from=${maskAddrForLog(sender)} fromMatchesUser=${fromMatches} passCompactLen=${compactLen}. Verify SMTP_USER and SMTP_PASS (Gmail requires a matching account and active 16-character App Password).`,
    );
    throw new EmailDeliveryError(
      'We could not send the verification email right now due to an email service authentication error. Please try again later.',
      `SMTP authentication rejected at stage=${stage} (${codeNum} ${enhanced}) on ${host}:${port}`,
      503,
    );
  }

  const errCode =
    lastErr && typeof lastErr === 'object' && 'code' in lastErr
      ? String((lastErr as { code?: unknown }).code ?? '')
      : '';
  if (errCode === 'ETIMEDOUT' || errCode === 'ESOCKET') {
    console.error(
      `[email_service] SMTP failure stage=${stage}: connection timed out for host=${host} port=${port}.`,
    );
    throw new EmailDeliveryError(
      'The verification email service timed out. Please try again in a moment.',
      `SMTP timeout at stage=${stage} on ${host}:${port}`,
      503,
    );
  }

  const errName = lastErr instanceof Error ? lastErr.name : 'Error';
  console.error(
    `[email_service] SMTP failure stage=${stage} host=${host} port=${port} error=${errName}.`,
  );
  throw new EmailDeliveryError(
    'We could not send the verification email right now. Please try again later.',
    `SMTP delivery error at stage=${stage} (${errName}) on ${host}:${port}`,
    503,
  );
}
