import crypto from 'crypto';

// Session/HMAC signing key: reads process.env.SESSION_SECRET with an in-memory random fallback
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

function getSigningKey(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return EPHEMERAL_FALLBACK_KEY;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashResetSecret(value: string): string {
  return crypto.createHmac('sha256', getSigningKey()).update(value).digest('hex');
}

export function timingSafeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function generateSixDigitCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateResetToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

export interface CustomSessionPayload {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
  phone?: string;
  type: 'datapilot_session';
  iat: number;
  exp: number;
}

const SESSION_TTL_SEC = 60 * 60 * 24 * 7; // 7 days

export function signSessionToken(user: {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
  phone?: string;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: CustomSessionPayload = {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    username: user.username,
    phone: user.phone,
    type: 'datapilot_session',
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SEC,
  };
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'DP' })).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigB64 = crypto.createHmac('sha256', getSigningKey()).update(signingInput).digest('base64url');
  return `${signingInput}.${sigB64}`;
}

export function verifySessionToken(token: string): CustomSessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(signingInput).digest('base64url');
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as CustomSessionPayload;
    if (parsed.type !== 'datapilot_session' || !parsed.uid || !parsed.exp) return null;
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}
