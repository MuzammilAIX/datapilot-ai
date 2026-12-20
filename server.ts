import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import {
  AIProviderError,
  DEFAULT_GEMINI_MODEL,
  SUPPORTED_MODELS,
  callStructuredAi,
  getGeminiApiKey,
  getModelMeta,
  getOpenAiApiKey,
  pingAiModel,
  resolveModelId,
  safeJsonParse,
} from './server/aiClient.ts';
import {
  APPROVED_OPERATIONS,
  buildUnsupportedResult,
  executeAnalysisPlan,
} from './server/analysisEngine.ts';
import type { EngineColumn } from './server/analysisEngine.ts';
import {
  OTP_TTL_SECONDS,
  RESEND_COOLDOWN_SECONDS,
  RESET_TOKEN_TTL_SECONDS,
  computePasswordVersion,
  generateResetToken,
  generateSixDigitCode,
  hashPassword,
  hashResetSecret,
  maskEmail,
  signSessionToken,
  timingSafeHexEqual,
  validatePasswordStrength,
  verifyPassword,
  verifySessionToken,
} from './server/authCrypto.ts';
import {
  clearHistoryForUser,
  consumeResetTokenAndChangePassword,
  createLocalUserAccount,
  createPasswordResetCodeRecord,
  deleteDatasetForUser,
  deleteHistoryItemForUser,
  deleteReportForUser,
  findUserByEmail,
  findUserByUid,
  findUserByUsername,
  findUserByUsernameOrEmail,
  getLatestActiveResetCodeRecord,
  getLatestResetCodeCreatedAt,
  getOrCreateUser,
  getPreferencesForUser,
  incrementResetCodeAttempt,
  isSqlConfigured,
  listDatasetsForUser,
  listHistoryForUser,
  listReportsForUser,
  markResetCodeVerified,
  saveDatasetForUser,
  saveHistoryForUser,
  saveReportForUser,
  upsertPreferencesForUser,
} from './server/db.ts';
import type { DbUser } from './server/db.ts';
import {
  EmailDeliveryError,
  isEmailDeliveryConfigured,
  logSmtpStartupStatus,
  sendPasswordResetCodeEmail,
} from './server/emailService.ts';
import { verifyFirebaseIdToken } from './server/firebaseAuth.ts';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(CURRENT_DIR, 'dist');

const MAX_JSON_BYTES = '6mb';
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 25;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
const PHONE_RE = /^[+]?[\d\s().-]{7,20}$/;

const rateBuckets = new Map<string, number[]>();
const resetCooldownMap = new Map<string, Date>();

interface Principal {
  uid: string;
  email?: string;
  name?: string;
  username?: string | null;
  phone?: string | null;
  pwdVer?: string;
  authType?: 'custom' | 'firebase';
}

function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const rawList = process.env.ALLOWED_ORIGINS ?? '';
  for (const item of rawList.split(',')) {
    const clean = item.trim().replace(/\/+$/, '');
    if (clean) origins.add(clean);
  }
  const appUrl = (process.env.APP_URL ?? '').trim().replace(/\/+$/, '');
  if (appUrl) origins.add(appUrl);
  return origins;
}

function sanitizeString(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.trim().slice(0, maxLen);
}

function sanitizeDatasetName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw : 'active-dataset.csv';
  const base = s.split(/[\\/]/).pop() || 'active-dataset.csv';
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim()
    .slice(0, 140);
  return cleaned || 'active-dataset.csv';
}

function normalizeColumnKind(rawKind?: unknown, rawType?: unknown): string {
  const k = typeof rawKind === 'string' ? rawKind.toUpperCase() : '';
  if (k === 'NUM' || k === 'CAT' || k === 'DATE' || k === 'TEXT') return k;
  const t = typeof rawType === 'string' ? rawType.toLowerCase() : '';
  if (t.includes('float') || t.includes('int') || t.includes('num')) return 'NUM';
  if (t.includes('date') || t.includes('time')) return 'DATE';
  if (t.includes('cat')) return 'CAT';
  return 'TEXT';
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function enforceRateLimit(req: Request, res: Response): boolean {
  const ip = getClientIp(req);
  const now = Date.now();
  const active = (rateBuckets.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (active.length >= RATE_MAX_REQUESTS) {
    res.status(429).json({
      error: 'Rate limit exceeded. Please wait a minute before running more AI requests.',
    });
    return false;
  }
  active.push(now);
  rateBuckets.set(ip, active);
  if (rateBuckets.size > 500) {
    for (const [k, list] of rateBuckets.entries()) {
      const fresh = list.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (fresh.length > 0) rateBuckets.set(k, fresh);
      else rateBuckets.delete(k);
    }
  }
  return true;
}

function checkResetCooldownRemaining(lastSentAt: Date | null | undefined, now = new Date()): number {
  if (RESEND_COOLDOWN_SECONDS <= 0 || !lastSentAt) return 0;
  const elapsedSec = (now.getTime() - lastSentAt.getTime()) / 1000;
  if (elapsedSec >= RESEND_COOLDOWN_SECONDS) return 0;
  return Math.max(1, Math.ceil(RESEND_COOLDOWN_SECONDS - elapsedSec));
}

function checkNonUserCooldown(emailKey: string, now: Date): number {
  for (const [k, ts] of resetCooldownMap.entries()) {
    if ((now.getTime() - ts.getTime()) / 1000 >= RESEND_COOLDOWN_SECONDS * 2) {
      resetCooldownMap.delete(k);
    }
  }
  return checkResetCooldownRemaining(resetCooldownMap.get(emailKey), now);
}

function ensureSql(res: Response): boolean {
  if (!isSqlConfigured()) {
    res.status(503).json({ error: 'Workspace persistence is temporarily unavailable.' });
    return false;
  }
  return true;
}

async function requireAuth(req: Request, res: Response): Promise<Principal | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Sign in required to access workspace records.' });
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty authentication token.' });
    return null;
  }

  const customSession = verifySessionToken(token);
  if (customSession) {
    if (isSqlConfigured()) {
      try {
        const dbUser = await findUserByUid(customSession.uid);
        if (!dbUser) {
          res.status(401).json({ error: 'Unauthorized: Account session is no longer valid.' });
          return null;
        }
        if (dbUser.passwordHash) {
          const currentVer = computePasswordVersion(dbUser.passwordHash);
          const tokenVer = String(customSession.pwdVer ?? '');
          if (
            !tokenVer ||
            !timingSafeHexEqual(hashResetSecret(tokenVer), hashResetSecret(currentVer))
          ) {
            res.status(401).json({
              error: 'Your session ended because your password was changed. Please sign in again.',
            });
            return null;
          }
        }
      } catch (err) {
        const name = err instanceof Error ? err.name : 'Error';
        console.error(`Session verification failed: ${name}`);
        res.status(503).json({ error: 'Could not verify your session right now.' });
        return null;
      }
    }
    return {
      uid: customSession.uid,
      email: customSession.email,
      name: customSession.displayName,
      username: customSession.username,
      phone: customSession.phone,
      pwdVer: customSession.pwdVer,
      authType: 'custom',
    };
  }

  try {
    const decoded = await verifyFirebaseIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name,
      authType: 'firebase',
    };
  } catch {
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
    return null;
  }
}

async function resolveDbUser(principal: Principal): Promise<DbUser> {
  if (!principal.uid) {
    throw new Error('Missing authenticated user ID.');
  }
  return getOrCreateUser(principal.uid, principal.email ?? '', principal.name ?? '');
}

function getObjectBody(req: Request): Record<string, unknown> {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    return req.body as Record<string, unknown>;
  }
  return {};
}

function buildHealthPayload() {
  const defaultModel = resolveModelId(process.env.GEMINI_MODEL, DEFAULT_GEMINI_MODEL);
  return {
    status: 'operational',
    httpStatus: 200,
    geminiConfigured: Boolean(getGeminiApiKey()),
    openaiConfigured: Boolean(getOpenAiApiKey()),
    pythonConfigured: false,
    model: defaultModel,
    models: SUPPORTED_MODELS,
    runtime: `Node.js ${process.version} Express + Deterministic Analytics + Gemini & OpenAI API`,
    version: '2.0.0',
    timestamp: new Date().toISOString(),
  };
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Strict same-origin + allowlisted CORS (never wildcard on authenticated routes)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const originHeader = req.headers.origin;
    const origin = typeof originHeader === 'string' ? originHeader.trim().replace(/\/+$/, '') : '';
    const forwardedHost = req.headers['x-forwarded-host'];
    const hostHeader = typeof forwardedHost === 'string' ? forwardedHost : req.headers.host;
    const host = (hostHeader ?? '').trim();
    const isSameOrigin = Boolean(
      origin && host && (origin === `https://${host}` || origin === `http://${host}`),
    );
    if (origin && (isSameOrigin || getAllowedOrigins().has(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: MAX_JSON_BYTES }));

  // Malformed JSON or payload-too-large handler
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object') {
      const e = err as { type?: string; status?: number };
      if (e.type === 'entity.too.large' || e.status === 413) {
        res.status(413).json({ error: 'Request payload exceeds the 6 MB limit.' });
        return;
      }
      if (e.type === 'entity.parse.failed' || e.status === 400) {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }
    }
    next(err);
  });

  // ------------------------------------------------------------------
  // Health & AI Model Verification
  // ------------------------------------------------------------------
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json(buildHealthPayload());
  });

  const handleAiVerify = async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res)) return;
    const body = getObjectBody(req);
    const targetModel = resolveModelId(
      typeof body.model === 'string' ? body.model : null,
      process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL,
    );
    const meta = getModelMeta(targetModel);
    const started = Date.now();
    try {
      const result = await pingAiModel(targetModel);
      res.json({ ...result, checkedAt: new Date().toISOString() });
    } catch (err) {
      if (err instanceof AIProviderError) {
        res.status(err.status).json({
          ok: false,
          provider: meta.provider,
          model: targetModel,
          latencyMs: Date.now() - started,
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        provider: meta.provider,
        model: targetModel,
        latencyMs: Date.now() - started,
        error: 'Unable to verify AI model connectivity.',
      });
    }
  };
  app.post('/api/ai/verify', handleAiVerify);
  app.post('/api/gemini/verify', handleAiVerify);

  // ------------------------------------------------------------------
  // Authentication & Password Reset
  // ------------------------------------------------------------------
  app.post('/api/auth/signup', async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res) || !ensureSql(res)) return;
    const body = getObjectBody(req);
    try {
      const username = sanitizeString(body.username, 40);
      const email = sanitizeString(body.email, 160).toLowerCase();
      const phone = sanitizeString(body.phone, 32);
      const password = typeof body.password === 'string' ? body.password : '';
      const confirm = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

      if (!USERNAME_RE.test(username)) {
        res.status(400).json({
          error:
            'Username must be 3–32 characters and use only letters, numbers, dots, underscores, or hyphens.',
        });
        return;
      }
      if (!EMAIL_RE.test(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (!PHONE_RE.test(phone) || phone.replace(/\D/g, '').length < 7) {
        res.status(400).json({ error: 'Please enter a valid phone number (at least 7 digits).' });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
        return;
      }
      if (password !== confirm) {
        res.status(400).json({ error: 'Password and confirm password do not match.' });
        return;
      }
      if (await findUserByUsername(username)) {
        res.status(409).json({
          error: 'That username is already registered. Please choose another.',
        });
        return;
      }
      if (await findUserByEmail(email)) {
        res.status(409).json({
          error: 'An account with that email already exists. Please sign in instead.',
        });
        return;
      }

      const created = await createLocalUserAccount({
        username,
        email,
        phone,
        passwordHash: hashPassword(password),
      });
      res.status(201).json({
        ok: true,
        user: {
          uid: created.uid,
          username: created.username || username,
          email: created.email,
          phone: created.phone || phone,
          displayName: created.displayName || username,
        },
      });
    } catch (err) {
      console.error('POST /api/auth/signup failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({
        error: 'Could not create your account right now. Please try again.',
      });
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res) || !ensureSql(res)) return;
    const body = getObjectBody(req);
    try {
      const identifier = sanitizeString(body.identifier ?? body.username ?? body.email, 160);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!identifier || !password) {
        res.status(400).json({ error: 'Enter both your username or email and your password.' });
        return;
      }

      const user = await findUserByUsernameOrEmail(identifier);
      if (!user) {
        res.status(401).json({ error: 'Invalid username/email or password.' });
        return;
      }
      if (!user.passwordHash) {
        res.status(401).json({
          error:
            'This account was created with Google Sign-In. Use "Sign in with Google" or reset your password first.',
        });
        return;
      }
      if (!verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'Invalid username/email or password.' });
        return;
      }

      const displayName = user.displayName || user.username || user.email.split('@')[0];
      const token = signSessionToken({
        uid: user.uid,
        email: user.email,
        displayName,
        username: user.username,
        phone: user.phone,
        passwordHash: user.passwordHash,
      });
      res.json({
        ok: true,
        token,
        user: {
          uid: user.uid,
          email: user.email,
          displayName,
          username: user.username || null,
          phone: user.phone || null,
        },
      });
    } catch (err) {
      console.error('POST /api/auth/login failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({
        error: 'Could not complete sign in right now. Please try again.',
      });
    }
  });

  app.post('/api/auth/forgot-password', async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res) || !ensureSql(res)) return;
    const body = getObjectBody(req);
    try {
      const cleanEmail = sanitizeString(body.email, 160).toLowerCase();
      if (!EMAIL_RE.test(cleanEmail)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (!isEmailDeliveryConfigured()) {
        res.status(503).json({
          error: 'Verification email delivery is temporarily unavailable. Please try again later.',
        });
        return;
      }

      const now = new Date();
      const emailKey = hashResetSecret(`cooldown:${cleanEmail}`);
      const user = await findUserByEmail(cleanEmail);
      let expiresAt: Date;

      if (user) {
        const lastSent = await getLatestResetCodeCreatedAt(user.email);
        const retryAfter = checkResetCooldownRemaining(lastSent, now);
        if (retryAfter > 0) {
          res.status(429).json({
            error: `Please wait ${retryAfter} seconds before requesting another verification code.`,
            retryAfterSeconds: retryAfter,
          });
          return;
        }
        const code = generateSixDigitCode();
        const codeHash = hashResetSecret(code);
        expiresAt =
          OTP_TTL_SECONDS > 0
            ? new Date(now.getTime() + OTP_TTL_SECONDS * 1000)
            : new Date(now.getTime() + 100 * 365 * 24 * 60 * 60 * 1000);
        try {
          await sendPasswordResetCodeEmail(user.email, code, user.username || user.displayName);
        } catch (err) {
          if (err instanceof EmailDeliveryError) {
            res.status(err.statusCode).json({ error: err.userMessage });
            return;
          }
          res.status(503).json({
            error: 'We could not send the verification email right now. Please try again later.',
          });
          return;
        }
        // Persist and activate the OTP ONLY after SMTP/API delivery succeeded.
        await createPasswordResetCodeRecord({
          userId: user.id,
          email: user.email,
          codeHash,
          expiresAt,
        });
      } else {
        const retryAfter = checkNonUserCooldown(emailKey, now);
        if (retryAfter > 0) {
          res.status(429).json({
            error: `Please wait ${retryAfter} seconds before requesting another verification code.`,
            retryAfterSeconds: retryAfter,
          });
          return;
        }
        resetCooldownMap.set(emailKey, now);
        expiresAt =
          OTP_TTL_SECONDS > 0
            ? new Date(now.getTime() + OTP_TTL_SECONDS * 1000)
            : new Date(now.getTime() + 100 * 365 * 24 * 60 * 60 * 1000);
      }

      res.json({
        ok: true,
        message:
          'If an account exists for that email address, a 6-digit verification code has been sent.',
        maskedEmail: maskEmail(cleanEmail),
        expiresInSeconds: OTP_TTL_SECONDS > 0 ? OTP_TTL_SECONDS : null,
        resendCooldownSeconds: RESEND_COOLDOWN_SECONDS,
        expiresAt: OTP_TTL_SECONDS > 0 ? expiresAt.toISOString() : null,
      });
    } catch (err) {
      console.error(
        'POST /api/auth/forgot-password failed:',
        err instanceof Error ? err.name : 'Error',
      );
      res.status(500).json({
        error: 'Unable to process your password reset request right now. Please try again.',
      });
    }
  });

  app.post('/api/auth/verify-reset-code', async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res) || !ensureSql(res)) return;
    const body = getObjectBody(req);
    try {
      const cleanEmail = sanitizeString(body.email, 160).toLowerCase();
      const code = sanitizeString(body.code, 16).replace(/\s+/g, '');
      if (!EMAIL_RE.test(cleanEmail) || !/^\d{6}$/.test(code)) {
        res.status(400).json({ error: 'Enter your email address and the 6-digit verification code.' });
        return;
      }

      const record = await getLatestActiveResetCodeRecord(cleanEmail);
      if (!record || !record.code_hash) {
        res.status(400).json({
          error: 'Invalid or expired verification code. Please request a new code.',
        });
        return;
      }

      if (OTP_TTL_SECONDS > 0 && Date.now() > record.expires_at.getTime()) {
        await incrementResetCodeAttempt(record.id, true);
        res.status(410).json({
          error: 'This verification code has expired. Please request a new code.',
        });
        return;
      }

      if (record.attempts >= 5) {
        await incrementResetCodeAttempt(record.id, true);
        res.status(429).json({
          error: 'Too many invalid attempts. Please request a new verification code.',
        });
        return;
      }

      const expectedHash = hashResetSecret(code);
      if (!timingSafeHexEqual(expectedHash, record.code_hash)) {
        const nextAttempts = record.attempts + 1;
        await incrementResetCodeAttempt(record.id, nextAttempts >= 5);
        const remaining = 5 - nextAttempts;
        const msg =
          nextAttempts >= 5
            ? 'Too many invalid attempts. This code has been invalidated; please request a new one.'
            : `Incorrect verification code (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`;
        res.status(nextAttempts >= 5 ? 429 : 400).json({ error: msg });
        return;
      }

      const resetToken = generateResetToken();
      await markResetCodeVerified(record.id, hashResetSecret(resetToken));
      res.json({
        ok: true,
        resetToken,
        resetExpiresInSeconds: RESET_TOKEN_TTL_SECONDS,
      });
    } catch (err) {
      console.error(
        'POST /api/auth/verify-reset-code failed:',
        err instanceof Error ? err.name : 'Error',
      );
      res.status(500).json({
        error: 'Could not verify the reset code right now. Please try again.',
      });
    }
  });

  app.post('/api/auth/reset-password', async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res) || !ensureSql(res)) return;
    const body = getObjectBody(req);
    try {
      const cleanEmail = sanitizeString(body.email, 160).toLowerCase();
      const cleanToken = sanitizeString(body.resetToken, 128);
      const newPw = typeof body.newPassword === 'string' ? body.newPassword : '';
      const confirm = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

      if (!EMAIL_RE.test(cleanEmail) || !cleanToken) {
        res.status(400).json({
          error: 'Invalid or expired password reset session. Please restart.',
        });
        return;
      }
      const strengthError = validatePasswordStrength(newPw);
      if (strengthError) {
        res.status(400).json({ error: strengthError });
        return;
      }
      if (newPw !== confirm) {
        res.status(400).json({ error: 'New password and confirm password do not match.' });
        return;
      }

      const updated = await consumeResetTokenAndChangePassword({
        email: cleanEmail,
        resetTokenHash: hashResetSecret(cleanToken),
        newPasswordHash: hashPassword(newPw),
      });
      if (!updated) {
        res.status(400).json({
          error:
            'Your password reset session has expired or was already used. Please request a new code.',
        });
        return;
      }
      res.json({
        ok: true,
        message: 'Password updated successfully. You can now sign in with your new password.',
      });
    } catch (err) {
      console.error(
        'POST /api/auth/reset-password failed:',
        err instanceof Error ? err.name : 'Error',
      );
      res.status(500).json({
        error: 'Unable to update your password right now. Please try again.',
      });
    }
  });

  // ------------------------------------------------------------------
  // User Profile & Preferences
  // ------------------------------------------------------------------
  app.get('/api/me', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    try {
      const dbUser = await resolveDbUser(principal);
      const preferences = await getPreferencesForUser(dbUser.id);
      res.json({
        user: {
          uid: dbUser.uid,
          email: dbUser.email,
          displayName: dbUser.displayName,
          username: dbUser.username || null,
          phone: dbUser.phone || null,
        },
        preferences,
      });
    } catch (err) {
      console.error('GET /api/me failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to load user workspace profile.' });
    }
  });

  app.put('/api/preferences', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    const body = getObjectBody(req);
    try {
      const dbUser = await resolveDbUser(principal);
      const preferences = await upsertPreferencesForUser(dbUser.id, body);
      res.json({ preferences });
    } catch (err) {
      console.error('PUT /api/preferences failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to update preferences.' });
    }
  });

  // ------------------------------------------------------------------
  // Datasets CRUD
  // ------------------------------------------------------------------
  app.get('/api/datasets', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    try {
      const dbUser = await resolveDbUser(principal);
      const datasets = await listDatasetsForUser(dbUser.id);
      res.json({ datasets });
    } catch (err) {
      console.error('GET /api/datasets failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to fetch saved datasets.' });
    }
  });

  app.post('/api/datasets', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    const body = getObjectBody(req);
    try {
      const dbUser = await resolveDbUser(principal);
      const rows = Array.isArray(body.rows) ? body.rows.slice(0, 2000) : [];
      const columns = Array.isArray(body.columns) ? body.columns.slice(0, 80) : [];
      if (rows.length === 0 || columns.length === 0) {
        res.status(400).json({
          error: 'Dataset must include at least one column and one row.',
        });
        return;
      }
      const saved = await saveDatasetForUser(dbUser.id, {
        externalId: sanitizeString(body.id, 100) || `ds-${Date.now()}`,
        name: sanitizeDatasetName(body.name),
        format: sanitizeString(body.format, 60, 'CSV (UTF-8)'),
        uploadedAt: sanitizeString(body.uploadedAt, 60, new Date().toLocaleDateString('en-US')),
        fileSizeBytes:
          typeof body.fileSizeBytes === 'number' ? Math.max(0, Math.trunc(body.fileSizeBytes)) : 0,
        fileSizeLabel: sanitizeString(body.fileSizeLabel, 40, '0 B'),
        displayRowCount:
          typeof body.displayRowCount === 'number'
            ? Math.max(rows.length, Math.trunc(body.displayRowCount))
            : rows.length,
        duplicateRows:
          typeof body.duplicateRows === 'number' ? Math.max(0, Math.trunc(body.duplicateRows)) : 0,
        missingCells:
          typeof body.missingCells === 'number' ? Math.max(0, Math.trunc(body.missingCells)) : 0,
        columns,
        rows,
        isSample: Boolean(body.isSample),
      });
      res.status(201).json({ dataset: saved });
    } catch (err) {
      console.error('POST /api/datasets failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to save dataset.' });
    }
  });

  app.delete('/api/datasets/:id', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    const externalId = sanitizeString(req.params.id, 100);
    if (!externalId) {
      res.status(400).json({ error: 'Invalid dataset identifier.' });
      return;
    }
    try {
      const dbUser = await resolveDbUser(principal);
      const deleted = await deleteDatasetForUser(dbUser.id, externalId);
      if (!deleted) {
        res.status(404).json({ error: 'Dataset not found.' });
        return;
      }
      res.json({ deletedId: deleted.id });
    } catch (err) {
      console.error('DELETE /api/datasets/:id failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to delete dataset.' });
    }
  });

  // ------------------------------------------------------------------
  // History CRUD
  // ------------------------------------------------------------------
  app.get('/api/history', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    try {
      const dbUser = await resolveDbUser(principal);
      const history = await listHistoryForUser(dbUser.id);
      res.json({ history });
    } catch (err) {
      console.error('GET /api/history failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to load analysis history.' });
    }
  });

  app.post('/api/history', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    const body = getObjectBody(req);
    try {
      const dbUser = await resolveDbUser(principal);
      const question = sanitizeString(body.question, 2000);
      if (!question) {
        res.status(400).json({ error: 'Question is required for history entry.' });
        return;
      }
      const catRaw = sanitizeString(body.category, 20, 'bar');
      const category = ['bar', 'trend', 'users', 'margin'].includes(catRaw) ? catRaw : 'bar';
      const item = await saveHistoryForUser(dbUser.id, {
        externalId: sanitizeString(body.id, 100) || `hist-${Date.now()}`,
        datasetExternalId: typeof body.datasetId === 'string' ? body.datasetId.slice(0, 100) : null,
        question,
        datasetName: sanitizeDatasetName(body.datasetName),
        dateLabel: sanitizeString(body.dateLabel, 60),
        dateIso: sanitizeString(body.dateIso, 40) || new Date().toISOString().slice(0, 10),
        status: body.status === 'Cached' ? 'Cached' : 'Completed',
        category,
        summary: sanitizeString(body.summary, 1500),
        messages: Array.isArray(body.messages) ? body.messages.slice(0, 30) : [],
        verification:
          body.verification && typeof body.verification === 'object' && !Array.isArray(body.verification)
            ? (body.verification as Record<string, unknown>)
            : null,
      });
      res.status(201).json({ item });
    } catch (err) {
      console.error('POST /api/history failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to save analysis history.' });
    }
  });

  app.delete('/api/history/:id', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    const externalId = sanitizeString(req.params.id, 100);
    if (!externalId) {
      res.status(400).json({ error: 'Invalid history identifier.' });
      return;
    }
    try {
      const dbUser = await resolveDbUser(principal);
      const deleted = await deleteHistoryItemForUser(dbUser.id, externalId);
      if (!deleted) {
        res.status(404).json({ error: 'History item not found.' });
        return;
      }
      res.json({ deletedId: deleted.id });
    } catch (err) {
      console.error('DELETE /api/history/:id failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to delete history item.' });
    }
  });

  app.delete('/api/history', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    try {
      const dbUser = await resolveDbUser(principal);
      await clearHistoryForUser(dbUser.id);
      res.json({ cleared: true });
    } catch (err) {
      console.error('DELETE /api/history failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to clear analysis history.' });
    }
  });

  // ------------------------------------------------------------------
  // Reports CRUD & AI Report Generation
  // ------------------------------------------------------------------
  app.get('/api/reports', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    try {
      const dbUser = await resolveDbUser(principal);
      const reports = await listReportsForUser(dbUser.id);
      res.json({ reports });
    } catch (err) {
      console.error('GET /api/reports failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to load reports.' });
    }
  });

  app.post('/api/reports', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    const body = getObjectBody(req);
    try {
      const dbUser = await resolveDbUser(principal);
      const title = sanitizeString(body.title, 180);
      if (!title) {
        res.status(400).json({ error: 'Report title is required.' });
        return;
      }
      const saved = await saveReportForUser(dbUser.id, {
        externalId: sanitizeString(body.id, 100) || `rep-${Date.now()}`,
        title,
        datasetName: sanitizeDatasetName(body.datasetName),
        status: body.status === 'Archived' ? 'Archived' : 'Ready',
        description: sanitizeString(body.description, 500),
        generatedLabel: sanitizeString(body.generatedLabel, 60),
        generatedIso: sanitizeString(body.generatedIso, 40) || new Date().toISOString().slice(0, 10),
        fileSizeLabel: sanitizeString(body.fileSizeLabel, 40, '180 KB'),
        accent: body.accent === 'secondary' ? 'secondary' : 'primary',
        executiveSummary: sanitizeString(body.executiveSummary, 3000),
        highlights: Array.isArray(body.highlights) ? body.highlights.slice(0, 10) : [],
        keyFindings: Array.isArray(body.keyFindings) ? body.keyFindings.slice(0, 15) : [],
        recommendations: Array.isArray(body.recommendations)
          ? body.recommendations.slice(0, 15)
          : [],
        methodology: sanitizeString(body.methodology, 1000),
      });
      res.status(201).json({ report: saved });
    } catch (err) {
      console.error('POST /api/reports failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to save report.' });
    }
  });

  app.delete('/api/reports/:id', async (req: Request, res: Response) => {
    const principal = await requireAuth(req, res);
    if (!principal || !ensureSql(res)) return;
    const externalId = sanitizeString(req.params.id, 100);
    if (!externalId) {
      res.status(400).json({ error: 'Invalid report identifier.' });
      return;
    }
    try {
      const dbUser = await resolveDbUser(principal);
      const deleted = await deleteReportForUser(dbUser.id, externalId);
      if (!deleted) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      res.json({ deletedId: deleted.id });
    } catch (err) {
      console.error('DELETE /api/reports/:id failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Failed to delete report.' });
    }
  });

  // ------------------------------------------------------------------
  // Deterministic AI Analysis Pipeline
  // ------------------------------------------------------------------
  app.post('/api/analyze', async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res)) return;
    const body = getObjectBody(req);
    const question = sanitizeString(body.question, 2000);
    if (!question) {
      res.status(400).json({ error: 'Please provide an analytical question.' });
      return;
    }

    const activeModel = resolveModelId(
      typeof body.model === 'string' ? body.model : null,
      process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL,
    );
    const activeMeta = getModelMeta(activeModel);
    if (activeMeta.provider === 'openai' && !getOpenAiApiKey()) {
      res.status(503).json({
        error:
          'OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to run analysis with OpenAI.',
      });
      return;
    }
    if (activeMeta.provider === 'gemini' && !getGeminiApiKey()) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to run analysis with Gemini.',
      });
      return;
    }

    try {
      const startedMs = Date.now();
      const trace: Array<Record<string, unknown>> = [];
      const datasetName = sanitizeDatasetName(body.datasetName);

      const profilerStart = Date.now();
      const rawCols = Array.isArray(body.columns) ? body.columns : [];
      const columns: EngineColumn[] = [];
      for (const c of rawCols.slice(0, 60)) {
        if (c && typeof c === 'object' && typeof (c as { name?: unknown }).name === 'string') {
          const obj = c as {
            name: string;
            type?: unknown;
            kind?: unknown;
            missing?: unknown;
            uniqueCount?: unknown;
          };
          const cleanName = obj.name.trim();
          if (!cleanName) continue;
          const colType = typeof obj.type === 'string' ? obj.type : 'string';
          columns.push({
            name: cleanName,
            dtype: colType,
            kind: normalizeColumnKind(obj.kind, colType),
            missing: typeof obj.missing === 'number' ? obj.missing : 0,
            uniqueCount: typeof obj.uniqueCount === 'number' ? obj.uniqueCount : 0,
          });
        }
      }
      const rows = Array.isArray(body.rows)
        ? (body.rows.slice(0, 2000) as Array<Record<string, unknown>>)
        : [];

      trace.push({
        step: 'Data Profiler',
        status: rows.length > 0 && columns.length > 0 ? 'completed' : 'warning',
        durationMs: Math.max(1, Date.now() - profilerStart),
        summary: `Validated ${rows.length.toLocaleString('en-US')} rows across ${columns.length} schema columns for ${datasetName}.`,
        output: columns
          .slice(0, 8)
          .map((c) => `${c.name} (${c.kind})`)
          .join(', '),
      });

      const recentHistory = Array.isArray(body.history)
        ? body.history
            .slice(-4)
            .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
            .map((h) => `${String(h.role ?? 'user')}: ${String(h.text ?? '').slice(0, 250)}`)
            .join('\n')
        : '';

      const plannerStart = Date.now();
      const rowCountHint = rows.length || (typeof body.rowCount === 'number' ? Math.trunc(body.rowCount) : 0);
      const plannerInput = [
        `Dataset: ${datasetName} (${rowCountHint} rows)`,
        `Schema: ${JSON.stringify(columns.map((c) => ({ name: c.name, kind: c.kind })))}`,
        recentHistory ? `Recent Context:\n${recentHistory}` : '',
        `Question: ${question}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const inferFallbackPlan = (
        qText: string,
        cols: EngineColumn[],
      ): Record<string, unknown> | null => {
        const lower = qText.toLowerCase();
        const findMentioned = (filterFn?: (c: EngineColumn) => boolean): EngineColumn[] => {
          const matched: Array<{ col: EngineColumn; idx: number }> = [];
          for (const c of cols) {
            if (filterFn && !filterFn(c)) continue;
            const cLower = c.name.toLowerCase();
            const spaced = cLower.replace(/_/g, ' ');
            const idx = lower.indexOf(cLower) !== -1 ? lower.indexOf(cLower) : lower.indexOf(spaced);
            if (idx !== -1) matched.push({ col: c, idx });
          }
          matched.sort((a, b) => a.idx - b.idx);
          return matched.map((m) => m.col);
        };

        // 1. Compare X vs Y across two numeric columns
        if (/\b(compare|vs\.?|versus|against|correlat)\b/.test(lower)) {
          const numMentions = findMentioned((c) => c.kind === 'NUM');
          if (numMentions.length >= 2) {
            return {
              supported: true,
              operation: 'compare_columns',
              title: `Compare ${numMentions[0].name} vs ${numMentions[1].name}`,
              metricColumn: numMentions[0].name,
              secondaryMetricColumn: numMentions[1].name,
              chartType: 'horizontal-bar',
              explanationFocus: `Compare ${numMentions[0].name} and ${numMentions[1].name} averages, ranges, win counts, and correlation.`,
            };
          }
        }

        // 2. Full dataset summary / overview / explain features / summary report
        if (
          /\b(summary|summarize|overview|explain|describe|features?|columns?|profile|all info|everything|about this data|about this dataset|report|insights?)\b/.test(
            lower,
          )
        ) {
          return {
            supported: true,
            operation: 'dataset_summary',
            title: `${datasetName} Complete Summary`,
            chartType: 'horizontal-bar',
            explanationFocus:
              'Explain every major column, key averages, ranges, top categories, and overall data quality.',
          };
        }

        return null;
      };

      const explicitLimitMatch = question.match(/\b(top|bottom|first|last|best|worst|highest|lowest)\s+(\d{1,2})\b/i);
      const hasExplicitLimit = Boolean(explicitLimitMatch);

      const planText = await callStructuredAi({
        modelId: activeModel,
        systemInstruction: [
          'You are the query planner for DataPilot AI, a deterministic business intelligence engine.',
          'Map the user question to ONE approved operation using ONLY exact column names from the provided schema.',
          `Approved operations: ${APPROVED_OPERATIONS.join(', ')}.`,
          'Use "dataset_summary" for summary reports, overviews, explaining main features/columns, describing the dataset, or showing all available information.',
          'Use "compare_columns" when comparing two numeric columns head-to-head (e.g., "Compare X vs Y"). Set metricColumn and secondaryMetricColumn.',
          'For group_count, group_sum, and group_avg, leave limit null so all groups are returned (only set limit when the user explicitly asks for top N or bottom N).',
          'Set supported=false ONLY if the question asks for external world facts not in the dataset, future predictions, arbitrary code, or columns absent from the schema.',
          'Never invent column names. Return null for unused optional fields.',
          'Never sum ID-like numeric columns (such as id, *_id, index, code, zip, or serial) to count matches, wins, orders, or records; use group_count instead.',
        ].join(' '),
        promptInput: plannerInput,
        schema: {
          type: 'object',
          properties: {
            supported: { type: 'boolean' },
            operation: { type: 'string', enum: APPROVED_OPERATIONS },
            title: { type: 'string' },
            groupByColumn: { type: 'string' },
            metricColumn: { type: 'string' },
            secondaryMetricColumn: { type: 'string' },
            limit: { type: 'number' },
            chartType: {
              type: 'string',
              enum: ['bar', 'horizontal-bar', 'line', 'donut', 'scatter', 'histogram'],
            },
            explanationFocus: { type: 'string' },
            unsupportedReason: { type: 'string' },
          },
          required: ['supported', 'operation', 'title'],
        },
        schemaHint:
          '{ supported: boolean, operation: string, title: string, groupByColumn?: string|null, metricColumn?: string|null, secondaryMetricColumn?: string|null, limit?: number|null, chartType?: "bar"|"horizontal-bar"|"line"|"donut"|"scatter"|"histogram"|null, explanationFocus?: string|null, unsupportedReason?: string|null }',
      });
      let plan = safeJsonParse(planText);
      const plannerMs = Math.max(1, Date.now() - plannerStart);
      if (!plan) {
        plan = inferFallbackPlan(question, columns);
      } else if (!plan.supported) {
        const recovered = inferFallbackPlan(question, columns);
        if (recovered) plan = recovered;
      }
      if (!plan) {
        res.status(502).json({
          error: 'Unable to plan a verified calculation for that question. Please rephrase and retry.',
        });
        return;
      }

      // Only respect a small planner limit when the user explicitly asked for top/bottom N.
      if (hasExplicitLimit && explicitLimitMatch) {
        plan.limit = Number(explicitLimitMatch[2]);
        plan.explicitLimit = true;
      } else if (plan.operation !== 'top_n' && plan.operation !== 'bottom_n') {
        plan.explicitLimit = false;
        delete plan.limit;
      }

      const usedCols = [plan.groupByColumn, plan.metricColumn, plan.secondaryMetricColumn]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
      trace.push({
        step: 'Planner',
        status: plan.supported ? 'completed' : 'blocked',
        durationMs: plannerMs,
        summary: plan.supported
          ? `Mapped question to allow-listed operation "${String(plan.operation)}" using ${usedCols.join(', ') || 'dataset schema'}.`
          : String(
              plan.unsupportedReason ||
                'Blocked request because required columns or facts are absent from schema.',
            ),
        output: JSON.stringify({
          supported: plan.supported,
          operation: plan.operation,
          groupByColumn: plan.groupByColumn,
          metricColumn: plan.metricColumn,
          secondaryMetricColumn: plan.secondaryMetricColumn,
        }),
      });

      const engineLabel = `Node.js ${process.version} (server/analysisEngine.ts)`;

      if (rows.length > 0 && columns.length > 0) {
        const execStart = Date.now();
        const execution = executeAnalysisPlan(rows, columns, plan);
        const execMs = Math.max(1, Date.now() - execStart);
        const verification = execution.verification;

        if (verification.status === 'Unsupported') {
          trace.push({
            step: 'Analysis Tool',
            status: 'blocked',
            durationMs: execMs,
            summary: verification.notes || execution.result.summary,
            output: `${engineLabel} · columnsChecked=[${verification.columnsChecked.join(', ')}]`,
          });
          trace.push({
            step: 'Verifier',
            status: 'blocked',
            durationMs: 1,
            summary: 'Refused calculation without fabricating metrics or executing unverified code.',
          });
          execution.result.verification.executionTrace = trace;
          execution.result.verification.responseTimeMs = Date.now() - startedMs;
          res.json({
            result: execution.result,
            model: activeModel,
            generatedAt: new Date().toISOString(),
          });
          return;
        }

        trace.push({
          step: 'Analysis Tool',
          status: 'completed',
          durationMs: execMs,
          summary: `Executed ${verification.operation} across ${verification.rowsEvaluated.toLocaleString('en-US')} rows in ${engineLabel} with zero arbitrary code execution.`,
          output: execution.result.kpis.map((k) => `${k.label}: ${k.value}`).join(' | '),
        });
        const primaryChart = execution.result.primaryChart;
        trace.push({
          step: 'Chart Tool',
          status: 'completed',
          durationMs: 1,
          summary:
            execution.result.chartRationale ||
            `Built ${primaryChart.type} chart (${primaryChart.data.length} data points).`,
          output: `${primaryChart.type} (${primaryChart.data.length} pts)`,
        });
        trace.push({
          step: 'Verifier',
          status: verification.status === 'Verified' ? 'completed' : 'warning',
          durationMs: 1,
          summary: verification.notes || 'Schema columns and numeric totals reconciled cleanly.',
          output: `Status=${verification.status}, Reconciled=${verification.reconciled ? 'Yes' : 'No'}`,
        });

        const narrStart = Date.now();
        try {
          const narrativeText = await callStructuredAi({
            modelId: activeModel,
            systemInstruction:
              'You are DataPilot AI. Write a thorough, clear executive summary (3-5 sentences) and 4-7 crisp bullet insights grounded strictly in the provided verified calculation JSON. Explain all major groups, metrics, columns, comparisons, and patterns present in the JSON so the user understands everything in the dataset alongside the charts. Do not invent or change any numeric value. Only cite share percentages when explicitly provided in the JSON.',
            promptInput: [
              `User Question: ${question}`,
              `Dataset: ${datasetName}`,
              `Focus: ${String(plan.explanationFocus || 'Key drivers, complete breakdown, and actionable takeaways.')}`,
              `Verified Results: ${JSON.stringify(execution.computedContext)}`,
            ].join('\n\n'),
            schema: {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                insights: { type: 'array', items: { type: 'string' } },
              },
              required: ['summary', 'insights'],
            },
            schemaHint: '{ summary: string, insights: string[] }',
          });
          const narrative = safeJsonParse(narrativeText);
          if (narrative && typeof narrative.summary === 'string' && narrative.summary.trim()) {
            execution.result.summary = narrative.summary.trim().slice(0, 2000);
          }
          if (narrative && Array.isArray(narrative.insights)) {
            const cleanInsights = narrative.insights
              .filter((i): i is string => typeof i === 'string' && i.trim().length > 0)
              .slice(0, 8);
            if (cleanInsights.length > 0) execution.result.insights = cleanInsights;
          }
          trace.push({
            step: 'Narrator',
            status: 'completed',
            durationMs: Math.max(1, Date.now() - narrStart),
            summary: `Generated grounded narrative summary with ${execution.result.insights.length} verified insights.`,
          });
        } catch (err) {
          console.error('Narrative polish skipped:', err instanceof Error ? err.message : 'Error');
          trace.push({
            step: 'Narrator',
            status: 'warning',
            durationMs: Math.max(1, Date.now() - narrStart),
            summary: 'Used deterministic summary fallback after LLM narration timeout or error.',
          });
        }

        execution.result.verification.executionTrace = trace;
        execution.result.verification.responseTimeMs = Date.now() - startedMs;
        res.json({
          result: execution.result,
          model: activeModel,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const fallback = buildUnsupportedResult(
        String(plan.title || 'Dataset Rows Required'),
        'Full dataset rows were not included with this request, so a verified server-side calculation could not be executed.',
        columns.map((c) => c.name),
        typeof body.rowCount === 'number' ? Math.trunc(body.rowCount) : 0,
      );
      trace.push({
        step: 'Analysis Tool',
        status: 'blocked',
        summary: 'Dataset rows were not included in the API request.',
      });
      fallback.result.verification.executionTrace = trace;
      fallback.result.verification.responseTimeMs = Date.now() - startedMs;
      res.json({
        result: fallback.result,
        model: activeModel,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof AIProviderError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error('POST /api/analyze failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Unable to complete AI request right now. Please try again.' });
    }
  });

  app.post('/api/reports/generate', async (req: Request, res: Response) => {
    if (!enforceRateLimit(req, res)) return;
    const body = getObjectBody(req);
    const activeModel = resolveModelId(
      typeof body.model === 'string' ? body.model : null,
      process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL,
    );
    const activeMeta = getModelMeta(activeModel);
    if (activeMeta.provider === 'openai' && !getOpenAiApiKey()) {
      res.status(503).json({
        error:
          'OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to generate reports with OpenAI.',
      });
      return;
    }
    if (activeMeta.provider === 'gemini' && !getGeminiApiKey()) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to generate reports with Gemini.',
      });
      return;
    }

    try {
      const datasetName = sanitizeDatasetName(body.datasetName);
      const rowCount = typeof body.rowCount === 'number' ? Math.trunc(body.rowCount) : 0;
      const title = sanitizeString(body.title, 120, 'Executive Performance Report');
      const focus = sanitizeString(
        body.focus,
        400,
        'Revenue growth, top categories, profitability, and operational recommendations.',
      );
      const columns = Array.isArray(body.columns) ? body.columns.slice(0, 30) : [];
      const summaryStats =
        body.summaryStats && typeof body.summaryStats === 'object' && !Array.isArray(body.summaryStats)
          ? body.summaryStats
          : {};
      const recentAnalyses = Array.isArray(body.recentAnalyses)
        ? body.recentAnalyses.slice(0, 6)
        : [];

      const reportText = await callStructuredAi({
        modelId: activeModel,
        systemInstruction:
          'You are an executive business intelligence writer producing boardroom-ready analytical reports grounded strictly in the provided dataset metrics.',
        promptInput: [
          `Report Title: ${title}`,
          `Focus Area: ${focus}`,
          `Dataset: ${datasetName} (${rowCount.toLocaleString('en-US')} rows)`,
          `Columns: ${JSON.stringify(columns)}`,
          `Aggregates: ${JSON.stringify(summaryStats)}`,
          `Recent Analyses: ${JSON.stringify(recentAnalyses)}`,
        ].join('\n\n'),
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            executiveSummary: { type: 'string' },
            highlights: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  value: { type: 'string' },
                  context: { type: 'string' },
                },
                required: ['label', 'value'],
              },
            },
            keyFindings: { type: 'array', items: { type: 'string' } },
            recommendations: { type: 'array', items: { type: 'string' } },
            methodology: { type: 'string' },
          },
          required: [
            'title',
            'description',
            'executiveSummary',
            'highlights',
            'keyFindings',
            'recommendations',
            'methodology',
          ],
        },
        schemaHint:
          '{ title: string, description: string, executiveSummary: string, highlights: Array<{ label: string, value: string, context?: string }>, keyFindings: string[], recommendations: string[], methodology: string }',
      });
      const parsed = safeJsonParse(reportText);
      if (!parsed) {
        res.status(502).json({
          error: 'AI provider returned an unexpected report format. Please try again.',
        });
        return;
      }
      res.json({
        report: parsed,
        model: activeModel,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof AIProviderError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error('POST /api/reports/generate failed:', err instanceof Error ? err.message : 'Error');
      res.status(500).json({ error: 'Unable to generate report right now. Please try again.' });
    }
  });

  // Never serve SPA index.html for unknown /api/* routes
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // ------------------------------------------------------------------
  // Frontend SPA Serving (Vite middleware in dev, dist/ static in prod)
  // ------------------------------------------------------------------
  const isProd = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    if (fs.existsSync(DIST_DIR)) {
      app.use(express.static(DIST_DIR, { index: false }));
      app.get('*', (req: Request, res: Response) => {
        const rel = req.path.replace(/^\/+/, '');
        const candidate = path.resolve(DIST_DIR, rel || 'index.html');
        if (
          (candidate === DIST_DIR || candidate.startsWith(DIST_DIR + path.sep)) &&
          fs.existsSync(candidate) &&
          fs.statSync(candidate).isFile()
        ) {
          res.sendFile(candidate);
          return;
        }
        res.sendFile(path.join(DIST_DIR, 'index.html'));
      });
    } else {
      app.get('*', (_req: Request, res: Response) => {
        res.status(503).send('Frontend build not found in dist/. Run `npm run build` first.');
      });
    }
  }

  return app;
}

async function start() {
  logSmtpStartupStatus();
  const portRaw = (process.env.PORT ?? '3000').trim();
  const port = /^\d+$/.test(portRaw) ? Number(portRaw) : 3000;
  const app = await createApp();
  app.listen(port, '0.0.0.0', () => {
    console.log(`DataPilot AI Node.js ${process.version} server running on http://0.0.0.0:${port}`);
  });
}

start().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
