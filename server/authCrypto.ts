import crypto from 'node:crypto';

const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

export const SESSION_TTL_SEC = 60 * 60 * 24 * 7; // 7 days
export const OTP_TTL_SECONDS = 0; // 0 = no expiration time limit (single-use + 5-attempt lockout)
export const RESEND_COOLDOWN_SECONDS = 0;
export const RESET_TOKEN_TTL_SECONDS = 300; // 5-minute window to submit new password

const UPPER_RE = /[A-Z]/;
const LOWER_RE = /[a-z]/;
const DIGIT_RE = /\d/;
const SPECIAL_RE = /[^A-Za-z0-9]/;

function getSigningKey(): Buffer {
  const envSecret = (process.env.SESSION_SECRET ?? '').trim();
  if (envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret, 'utf8').digest();
  }
  return EPHEMERAL_FALLBACK_KEY;
}

function b64urlEncode(data: Buffer | string): string {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  return buf.toString('base64url');
}

function b64urlDecode(text: string): Buffer {
  return Buffer.from(text, 'base64url');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 32 * 1024 * 1024,
  });
  return `${salt}:${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = (storedHash || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const expected = Buffer.from(expectedHex, 'hex');
    if (expected.length === 0) return false;
    const derived = crypto.scryptSync(password, salt, expected.length, {
      N: 16384,
      r: 8,
      p: 1,
      maxmem: 32 * 1024 * 1024,
    });
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function computePasswordVersion(passwordHash: string): string {
  if (!passwordHash) return '';
  return crypto
    .createHmac('sha256', getSigningKey())
    .update(passwordHash, 'utf8')
    .digest('hex')
    .slice(0, 16);
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return 'Password must be between 8 and 128 characters.';
  }
  if (!UPPER_RE.test(password)) {
    return 'Password must include at least one uppercase letter (A-Z).';
  }
  if (!LOWER_RE.test(password)) {
    return 'Password must include at least one lowercase letter (a-z).';
  }
  if (!DIGIT_RE.test(password)) {
    return 'Password must include at least one number (0-9).';
  }
  if (!SPECIAL_RE.test(password)) {
    return 'Password must include at least one special character (e.g. !@#$%).';
  }
  return null;
}

export function maskEmail(email: string): string {
  const clean = (email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx === -1) return '***';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  let maskedLocal: string;
  if (local.length <= 1) {
    maskedLocal = '*';
  } else if (local.length === 2) {
    maskedLocal = `${local[0]}*`;
  } else {
    maskedLocal = `${local[0]}${'*'.repeat(Math.min(local.length - 2, 4))}${local[local.length - 1]}`;
  }
  return `${maskedLocal}@${domain}`;
}

export function hashResetSecret(value: string): string {
  return crypto
    .createHmac('sha256', getSigningKey())
    .update(value, 'utf8')
    .digest('hex');
}

export function timingSafeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    if (ba.length === 0 || ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

export function generateSixDigitCode(): string {
  return String(100000 + crypto.randomInt(900000));
}

export function generateResetToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

export interface SessionPayload {
  uid: string;
  email: string;
  displayName: string;
  username?: string | null;
  phone?: string | null;
  pwdVer?: string;
  type: 'datapilot_session';
  iat: number;
  exp: number;
}

export function signSessionToken(user: {
  uid: string;
  email: string;
  displayName: string;
  username?: string | null;
  phone?: string | null;
  pwdVer?: string | null;
  passwordHash?: string | null;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    uid: String(user.uid),
    email: String(user.email),
    displayName: String(user.displayName),
    type: 'datapilot_session',
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SEC,
  };
  if (user.username !== undefined && user.username !== null) {
    payload.username = user.username;
  }
  if (user.phone !== undefined && user.phone !== null) {
    payload.phone = user.phone;
  }
  let pwdVer = user.pwdVer || '';
  if (!pwdVer && user.passwordHash) {
    pwdVer = computePasswordVersion(String(user.passwordHash));
  }
  if (pwdVer) {
    payload.pwdVer = pwdVer;
  }

  const headerB64 = b64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'DP' }));
  const payloadB64 = b64urlEncode(JSON.stringify(payload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigB64 = b64urlEncode(
    crypto.createHmac('sha256', getSigningKey()).update(signingInput, 'utf8').digest(),
  );
  return `${signingInput}.${sigB64}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = (token || '').split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = b64urlEncode(
    crypto.createHmac('sha256', getSigningKey()).update(signingInput, 'utf8').digest(),
  );
  const sigBuf = Buffer.from(sigB64, 'ascii');
  const expBuf = Buffer.from(expectedSig, 'ascii');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(b64urlDecode(payloadB64).toString('utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.type !== 'datapilot_session' || !parsed.uid || !parsed.exp) return null;
    if (Math.floor(Date.now() / 1000) > Number(parsed.exp)) return null;
    return parsed as unknown as SessionPayload;
  } catch {
    return null;
  }
}
