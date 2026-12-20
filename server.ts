import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  APPROVED_OPERATIONS,
  buildUnsupportedResult,
  executeAnalysisPlan,
  type AnalysisPlan,
  type DeterministicExecutionResult,
} from './src/lib/analysisEngine.ts';
import { isSqlConfigured } from './src/db/index.ts';
import {
  clearHistoryForUser,
  consumeResetTokenAndChangePassword,
  createLocalUserAccount,
  createPasswordResetCodeRecord,
  deleteDatasetForUser,
  deleteHistoryItemForUser,
  deleteReportForUser,
  findUserByEmail,
  findUserByUsername,
  findUserByUsernameOrEmail,
  getLatestActiveResetCodeRecord,
  getOrCreateUser,
  getPreferencesForUser,
  incrementResetCodeAttempt,
  listDatasetsForUser,
  listHistoryForUser,
  listReportsForUser,
  markResetCodeVerified,
  saveDatasetForUser,
  saveHistoryForUser,
  saveReportForUser,
  upsertPreferencesForUser,
} from './src/db/repository.ts';
import {
  generateResetToken,
  generateSixDigitCode,
  hashPassword,
  hashResetSecret,
  signSessionToken,
  timingSafeHexEqual,
  verifyPassword,
} from './src/lib/authCrypto.ts';
import { sendPasswordResetCodeEmail } from './src/lib/emailService.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODELS,
  getGeminiModelOption,
  resolveGeminiModel,
} from './src/lib/geminiModels.ts';
import type { AgentStepTrace, ColumnInfo, DataRow } from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PY_ANALYTICS_SCRIPT = path.resolve(__dirname, 'backend', 'py_analytics.py');

function detectPythonRuntime(): { available: boolean; version: string | null } {
  if (!fs.existsSync(PY_ANALYTICS_SCRIPT)) {
    return { available: false, version: null };
  }
  try {
    const check = spawnSync('python3', ['--version'], {
      encoding: 'utf8',
      shell: false,
      timeout: 2000,
    });
    if (check.status !== 0) {
      return { available: false, version: null };
    }
    const raw = (check.stdout || check.stderr || '').trim();
    const match = raw.match(/Python\s+([0-9]+(?:\.[0-9]+)*)/i);
    return { available: true, version: match?.[1] ?? '3' };
  } catch {
    return { available: false, version: null };
  }
}

const PYTHON_RUNTIME = detectPythonRuntime();

async function executeAnalysisPlanViaPython(
  rows: DataRow[],
  columns: ColumnInfo[],
  plan: AnalysisPlan,
): Promise<{
  execution: DeterministicExecutionResult;
  engine: 'python' | 'typescript';
  pythonVersion: string | null;
}> {
  if (!PYTHON_RUNTIME.available) {
    return {
      execution: executeAnalysisPlan(rows, columns, plan),
      engine: 'typescript',
      pythonVersion: null,
    };
  }

  return new Promise((resolve) => {
    let settled = false;
    const finishFallback = (reason: string) => {
      if (settled) return;
      settled = true;
      console.warn(`Python analytics fallback to TypeScript: ${reason}`);
      resolve({
        execution: executeAnalysisPlan(rows, columns, plan),
        engine: 'typescript',
        pythonVersion: PYTHON_RUNTIME.version,
      });
    };

    try {
      const child = spawn('python3', [PY_ANALYTICS_SCRIPT], {
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];

      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore kill error
        }
        finishFallback('execution timed out');
      }, 8000);

      child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

      child.on('error', (err) => {
        clearTimeout(timer);
        finishFallback(err.message);
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        if (settled) return;
        const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();
        if (code !== 0) {
          finishFallback(stderrText || `exit code ${code}`);
          return;
        }
        try {
          const parsed = JSON.parse(
            Buffer.concat(stdoutChunks).toString('utf8'),
          ) as DeterministicExecutionResult;
          if (!parsed?.result || !parsed?.verification || !parsed?.computedContext) {
            finishFallback('incomplete JSON payload from Python engine');
            return;
          }
          settled = true;
          resolve({
            execution: parsed,
            engine: 'python',
            pythonVersion: PYTHON_RUNTIME.version,
          });
        } catch (parseErr) {
          finishFallback(
            parseErr instanceof Error ? parseErr.message : 'invalid JSON output',
          );
        }
      });

      child.stdin.on('error', () => {
        // handled via child error/close
      });
      child.stdin.end(JSON.stringify({ action: 'analyze', rows, columns, plan }));
    } catch (err) {
      finishFallback(err instanceof Error ? err.message : 'spawn failed');
    }
  });
}

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = resolveGeminiModel(process.env.GEMINI_MODEL, DEFAULT_GEMINI_MODEL);

const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean),
);
if (process.env.APP_URL?.trim()) {
  ALLOWED_ORIGINS.add(process.env.APP_URL.trim().replace(/\/+$/, ''));
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getOpenAIApiKey(): string | null {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  return apiKey || null;
}

class OpenAIApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function callOpenAIJson(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
}): Promise<string> {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      model: params.model,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    let message = 'OpenAI API request failed.';
    if (response.status === 401 || response.status === 403) {
      message = 'The OpenAI API key appears invalid or lacks permission. Please verify OPENAI_API_KEY in Settings > Secrets.';
    } else if (response.status === 404) {
      message = `OpenAI model "${params.model}" is unavailable for this API key. Try selecting GPT-4.1 Mini or GPT-4o Mini.`;
    } else if (response.status === 429) {
      message = 'OpenAI rate limit or quota reached. Please check your OpenAI billing balance and try again.';
    }
    throw new OpenAIApiError(response.status, message);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content ?? '';
}

function extractAIError(err: unknown): { status: number; message: string } {
  if (err instanceof OpenAIApiError) {
    return { status: err.status, message: err.message };
  }
  return extractGeminiError(err);
}

async function callStructuredAI(params: {
  model: string;
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
  schemaHint: string;
}): Promise<string> {
  const meta = getGeminiModelOption(params.model);
  if (meta.provider === 'openai') {
    const apiKey = getOpenAIApiKey();
    if (!apiKey) {
      throw new OpenAIApiError(
        503,
        'OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to use OpenAI models.',
      );
    }
    return withBoundedRetry(() =>
      callOpenAIJson({
        apiKey,
        model: meta.id,
        systemInstruction: `${params.systemInstruction} Respond strictly with a valid JSON object matching this shape: ${params.schemaHint}`,
        userPrompt: params.input,
      }),
    );
  }

  const ai = getGeminiClient();
  if (!ai) {
    throw new OpenAIApiError(
      503,
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to use Gemini models.',
    );
  }
  const interaction = await withBoundedRetry(() =>
    ai.interactions.create({
      model: meta.id,
      system_instruction: params.systemInstruction,
      input: params.input,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: params.schema,
      },
    }),
  );
  return interaction.output_text ?? '';
}

function safeJsonParse<T>(raw: string | undefined): T | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function extractGeminiError(err: unknown): { status: number; message: string } {
  const errorObj = err as { status?: number; message?: string; error?: { message?: string; status?: string } };
  const status =
    typeof errorObj?.status === 'number' && errorObj.status >= 400 && errorObj.status < 600
      ? errorObj.status
      : 500;
  const rawMessage = errorObj?.error?.message || errorObj?.message || 'Unexpected Gemini API error.';

  if (status === 403 || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'The Gemini API key appears invalid or lacks permission. Please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (status === 404 || rawMessage.includes('NOT_FOUND')) {
    return {
      status: 404,
      message: 'The selected Gemini model was not found or is unavailable for this API key. Try selecting Gemini Helium.',
    };
  }
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Gemini API rate limit reached. Please wait a moment and try again.',
    };
  }
  return { status, message: 'Unable to complete AI request right now. Please try again.' };
}

function isRetryableGeminiError(err: unknown): boolean {
  const e = err as { status?: number; message?: string };
  const status = e?.status;
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  const msg = String(e?.message ?? '');
  return msg.includes('UNAVAILABLE') || msg.includes('DEADLINE_EXCEEDED');
}

async function withBoundedRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= maxRetries || !isRetryableGeminiError(err)) {
        throw err;
      }
      const delayMs = 400 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      attempt += 1;
    }
  }
}

// Lightweight per-IP sliding-window rate limiter for AI endpoints
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 25;
const rateBuckets = new Map<string, number[]>();

function aiRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const forwarded = req.headers['x-forwarded-for'];
  const rawIp = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : req.ip || 'unknown';
  const now = Date.now();
  const prev = rateBuckets.get(rawIp) ?? [];
  const active = prev.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (active.length >= RATE_MAX_REQUESTS) {
    res.status(429).json({ error: 'Rate limit exceeded. Please wait a minute before running more AI requests.' });
    return;
  }
  active.push(now);
  rateBuckets.set(rawIp, active);
  if (rateBuckets.size > 500) {
    for (const [k, list] of rateBuckets.entries()) {
      const fresh = list.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
  }
  next();
}

function sanitizeDatasetName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw : 'active-dataset.csv';
  const base = s.split(/[\\/]/).pop() ?? 'active-dataset.csv';
  return base.replace(/[\u0000-\u001F\u007F<>:"/\\|?*]+/g, '_').replace(/\.{2,}/g, '.').trim().slice(0, 140) || 'active-dataset.csv';
}

function sanitizeString(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.trim().slice(0, maxLen);
}

async function resolveDbUser(req: AuthRequest) {
  const decoded = req.user;
  if (!decoded?.uid) {
    throw new Error('Missing authenticated user ID.');
  }
  return getOrCreateUser(decoded.uid, decoded.email ?? '', decoded.name ?? '');
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '6mb' }));
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  const bodyErr = err as { type?: string; status?: number };
  if (bodyErr?.type === 'entity.parse.failed' || (err instanceof SyntaxError && bodyErr?.status === 400)) {
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }
  if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
    res.status(413).json({ error: 'Request payload exceeds the 6 MB limit.' });
    return;
  }
  next(err);
});

// Origin-checked CORS (never wildcard '*' on authenticated API routes)
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
  const host = req.headers.host ?? '';
  const isSameOrigin = origin !== '' && (origin === `https://${host}` || origin === `http://${host}`);

  if (origin && (isSameOrigin || ALLOWED_ORIGINS.has(origin))) {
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

app.get('/api/health', (_req: Request, res: Response) => {
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const openaiConfigured = Boolean(process.env.OPENAI_API_KEY?.trim());
  res.json({
    status: 'operational',
    httpStatus: 200,
    geminiConfigured,
    openaiConfigured,
    pythonConfigured: PYTHON_RUNTIME.available,
    pythonVersion: PYTHON_RUNTIME.version,
    model: MODEL_NAME,
    models: GEMINI_MODELS,
    runtime: PYTHON_RUNTIME.available
      ? `Express + Python ${PYTHON_RUNTIME.version ?? '3'} Analytics + Gemini & OpenAI API`
      : 'Express + Gemini & OpenAI Server API',
    version: '2.0.0',
    timestamp: new Date().toISOString(),
  });
});

async function handleVerifyModel(req: Request, res: Response) {
  const body = (req.body || {}) as { model?: string };
  const targetModel = resolveGeminiModel(body.model, MODEL_NAME);
  const modelMeta = getGeminiModelOption(targetModel);
  const startedAt = Date.now();

  if (modelMeta.provider === 'openai') {
    const apiKey = getOpenAIApiKey();
    if (!apiKey) {
      res.status(503).json({
        ok: false,
        provider: 'openai',
        model: targetModel,
        error: 'OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to connect OpenAI models.',
      });
      return;
    }
    try {
      const reply = await callOpenAIJson({
        apiKey,
        model: targetModel,
        systemInstruction: 'Reply with a JSON object: {"status":"OK"}',
        userPrompt: 'Ping',
      });
      res.json({
        ok: true,
        provider: 'openai',
        model: targetModel,
        label: modelMeta.label,
        tier: modelMeta.tier,
        latencyMs: Date.now() - startedAt,
        reply: reply.trim().slice(0, 60) || 'OK',
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      const info = extractAIError(err);
      res.status(info.status).json({
        ok: false,
        provider: 'openai',
        model: targetModel,
        latencyMs: Date.now() - startedAt,
        error: info.message,
      });
    }
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      ok: false,
      provider: 'gemini',
      model: targetModel,
      error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to connect Gemini models.',
    });
    return;
  }

  try {
    const interaction = await ai.interactions.create({
      model: targetModel,
      input: 'Reply with exactly: OK',
      generation_config: { thinking_level: modelMeta.pingThinkingLevel ?? 'minimal' },
      store: false,
    });
    res.json({
      ok: true,
      provider: 'gemini',
      model: targetModel,
      label: modelMeta.label,
      tier: modelMeta.tier,
      latencyMs: Date.now() - startedAt,
      reply: (interaction.output_text || 'OK').trim().slice(0, 60),
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    const info = extractAIError(err);
    res.status(info.status).json({
      ok: false,
      provider: 'gemini',
      model: targetModel,
      latencyMs: Date.now() - startedAt,
      error: info.message,
    });
  }
}

app.post('/api/ai/verify', aiRateLimiter, handleVerifyModel);
app.post('/api/gemini/verify', aiRateLimiter, handleVerifyModel);

// ---------------------------------------------------------------------------
// Authenticated PostgreSQL Workspace Routes
// ---------------------------------------------------------------------------

function ensureSql(res: Response): boolean {
  if (!isSqlConfigured()) {
    res.status(503).json({ error: 'Workspace persistence is temporarily unavailable.' });
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Username/Email + Password Authentication & 2-Minute Email Reset Code Routes
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
const PHONE_RE = /^[+]?[\d\s().-]{7,20}$/;

app.post('/api/auth/signup', aiRateLimiter, async (req: Request, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const username = sanitizeString(body.username, 40);
    const email = sanitizeString(body.email, 160).toLowerCase();
    const phone = sanitizeString(body.phone, 32);
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (!USERNAME_RE.test(username)) {
      res.status(400).json({
        error: 'Username must be 3–32 characters and use only letters, numbers, dots, underscores, or hyphens.',
      });
      return;
    }
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    const digitCount = phone.replace(/\D/g, '').length;
    if (!PHONE_RE.test(phone) || digitCount < 7) {
      res.status(400).json({ error: 'Please enter a valid phone number (at least 7 digits).' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Password and confirm password do not match.' });
      return;
    }

    const [existingUsername, existingEmail] = await Promise.all([
      findUserByUsername(username),
      findUserByEmail(email),
    ]);
    if (existingUsername) {
      res.status(409).json({ error: 'That username is already registered. Please choose another.' });
      return;
    }
    if (existingEmail) {
      res.status(409).json({ error: 'An account with that email already exists. Please sign in instead.' });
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
        username: created.username ?? username,
        email: created.email,
        phone: created.phone ?? phone,
        displayName: created.displayName || username,
      },
    });
  } catch (err) {
    console.error('POST /api/auth/signup failed:', err);
    res.status(500).json({ error: 'Could not create your account right now. Please try again.' });
  }
});

app.post('/api/auth/login', aiRateLimiter, async (req: Request, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const body = (req.body || {}) as Record<string, unknown>;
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
        error: 'This account was created with Google Sign-In. Use "Sign in with Google" or reset your password first.',
      });
      return;
    }
    if (!verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid username/email or password.' });
      return;
    }

    const token = signSessionToken({
      uid: user.uid,
      email: user.email,
      displayName: user.displayName || user.username || user.email.split('@')[0],
      username: user.username ?? undefined,
      phone: user.phone ?? undefined,
    });

    res.json({
      ok: true,
      token,
      user: {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || user.username || user.email.split('@')[0],
        username: user.username ?? undefined,
        phone: user.phone ?? undefined,
      },
    });
  } catch (err) {
    console.error('POST /api/auth/login failed:', err);
    res.status(500).json({ error: 'Could not complete sign in right now. Please try again.' });
  }
});

app.post('/api/auth/forgot-password', aiRateLimiter, async (req: Request, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const email = sanitizeString(body.email, 160).toLowerCase();
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Please enter a valid registered email address.' });
      return;
    }

    const user = await findUserByEmail(email);
    if (!user) {
      res.status(404).json({ error: 'No account found with that email address. Please verify or sign up.' });
      return;
    }

    const code = generateSixDigitCode();
    const expiresAt = new Date(Date.now() + 2 * 60 * 1000); // Strictly 2 minutes
    await createPasswordResetCodeRecord({
      userId: user.id,
      email: user.email,
      codeHash: hashResetSecret(code),
      expiresAt,
    });

    const delivery = await sendPasswordResetCodeEmail({
      to: user.email,
      code,
      username: user.username || user.displayName,
    });

    res.json({
      ok: true,
      delivery: delivery.deliveredBy,
      expiresInSeconds: 120,
      expiresAt: expiresAt.toISOString(),
      ...(delivery.deliveredBy === 'preview' ? { previewCode: code } : {}),
    });
  } catch (err) {
    console.error('POST /api/auth/forgot-password failed:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to send password reset code right now.',
    });
  }
});

app.post('/api/auth/verify-reset-code', aiRateLimiter, async (req: Request, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const email = sanitizeString(body.email, 160).toLowerCase();
    const code = sanitizeString(body.code, 16).replace(/\s+/g, '');

    if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Enter your email and the 6-digit verification code.' });
      return;
    }

    const record = await getLatestActiveResetCodeRecord(email);
    if (!record) {
      res.status(400).json({ error: 'No active reset code found for this email. Request a new code.' });
      return;
    }

    if (new Date() > record.expiresAt) {
      await incrementResetCodeAttempt(record.id, true);
      res.status(410).json({
        error: 'Verification code has expired (2-minute limit exceeded). Please request a new code.',
      });
      return;
    }

    if (record.attempts >= 5) {
      await incrementResetCodeAttempt(record.id, true);
      res.status(429).json({
        error: 'Too many invalid attempts. Please request a fresh verification code.',
      });
      return;
    }

    const expectedHash = hashResetSecret(code);
    if (!timingSafeHexEqual(expectedHash, record.codeHash)) {
      const nextAttempts = record.attempts + 1;
      await incrementResetCodeAttempt(record.id, nextAttempts >= 5);
      res.status(400).json({
        error:
          nextAttempts >= 5
            ? 'Invalid code. Maximum attempts reached; please request a new code.'
            : `Incorrect verification code (${5 - nextAttempts} attempt${5 - nextAttempts === 1 ? '' : 's'} remaining).`,
      });
      return;
    }

    const resetToken = generateResetToken();
    await markResetCodeVerified(record.id, hashResetSecret(resetToken));

    res.json({
      ok: true,
      resetToken,
    });
  } catch (err) {
    console.error('POST /api/auth/verify-reset-code failed:', err);
    res.status(500).json({ error: 'Could not verify the reset code right now.' });
  }
});

app.post('/api/auth/reset-password', aiRateLimiter, async (req: Request, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const email = sanitizeString(body.email, 160).toLowerCase();
    const resetToken = sanitizeString(body.resetToken, 128);
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (!EMAIL_RE.test(email) || !resetToken) {
      res.status(400).json({ error: 'Missing password reset verification session.' });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      res.status(400).json({ error: 'New password and confirm password do not match.' });
      return;
    }

    const updated = await consumeResetTokenAndChangePassword({
      email,
      resetTokenHash: hashResetSecret(resetToken),
      newPasswordHash: hashPassword(newPassword),
    });

    if (!updated) {
      res.status(400).json({
        error: 'Your password reset session expired or was already used. Please request a new code.',
      });
      return;
    }

    res.json({
      ok: true,
      message: 'Password updated successfully. Sign in with your new password.',
    });
  } catch (err) {
    console.error('POST /api/auth/reset-password failed:', err);
    res.status(500).json({ error: 'Unable to update password right now. Please try again.' });
  }
});

app.get('/api/me', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const preferences = await getPreferencesForUser(dbUser.id);
    res.json({
      user: {
        uid: dbUser.uid,
        email: dbUser.email,
        displayName: dbUser.displayName,
        username: dbUser.username ?? undefined,
        phone: dbUser.phone ?? undefined,
      },
      preferences,
    });
  } catch (err) {
    console.error('GET /api/me failed:', err);
    res.status(500).json({ error: 'Failed to load user workspace profile.' });
  }
});

app.put('/api/preferences', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const body = (req.body || {}) as { theme?: string; completionAlerts?: boolean };
    const preferences = await upsertPreferencesForUser(dbUser.id, {
      theme: body.theme,
      completionAlerts: body.completionAlerts,
    });
    res.json({ preferences });
  } catch (err) {
    console.error('PUT /api/preferences failed:', err);
    res.status(500).json({ error: 'Failed to update preferences.' });
  }
});

app.get('/api/datasets', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const items = await listDatasetsForUser(dbUser.id);
    res.json({ datasets: items });
  } catch (err) {
    console.error('GET /api/datasets failed:', err);
    res.status(500).json({ error: 'Failed to fetch saved datasets.' });
  }
});

app.post('/api/datasets', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const body = (req.body || {}) as {
      id?: string;
      name?: string;
      format?: string;
      uploadedAt?: string;
      fileSizeBytes?: number;
      fileSizeLabel?: string;
      displayRowCount?: number;
      duplicateRows?: number;
      missingCells?: number;
      columns?: unknown[];
      rows?: unknown[];
      isSample?: boolean;
    };

    const externalId = sanitizeString(body.id, 100) || `ds-${Date.now()}`;
    const name = sanitizeDatasetName(body.name);
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 2000) : [];
    const columns = Array.isArray(body.columns) ? body.columns.slice(0, 80) : [];

    if (rows.length === 0 || columns.length === 0) {
      res.status(400).json({ error: 'Dataset must include at least one column and one row.' });
      return;
    }

    const saved = await saveDatasetForUser(dbUser.id, {
      externalId,
      name,
      format: sanitizeString(body.format, 60, 'CSV (UTF-8)'),
      uploadedAt: sanitizeString(body.uploadedAt, 60, new Date().toLocaleDateString('en-US')),
      fileSizeBytes: Number.isFinite(body.fileSizeBytes) ? Math.max(0, Math.floor(body.fileSizeBytes!)) : 0,
      fileSizeLabel: sanitizeString(body.fileSizeLabel, 40, '0 B'),
      displayRowCount: Number.isFinite(body.displayRowCount) ? Math.max(rows.length, Math.floor(body.displayRowCount!)) : rows.length,
      duplicateRows: Number.isFinite(body.duplicateRows) ? Math.max(0, Math.floor(body.duplicateRows!)) : 0,
      missingCells: Number.isFinite(body.missingCells) ? Math.max(0, Math.floor(body.missingCells!)) : 0,
      columns,
      rows,
      isSample: Boolean(body.isSample),
    });

    res.status(201).json({ dataset: saved });
  } catch (err) {
    console.error('POST /api/datasets failed:', err);
    res.status(500).json({ error: 'Failed to save dataset.' });
  }
});

app.delete('/api/datasets/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const externalId = sanitizeString(req.params.id, 100);
    if (!externalId) {
      res.status(400).json({ error: 'Invalid dataset identifier.' });
      return;
    }
    const deleted = await deleteDatasetForUser(dbUser.id, externalId);
    if (!deleted) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    res.json({ deletedId: deleted.id });
  } catch (err) {
    console.error('DELETE /api/datasets/:id failed:', err);
    res.status(500).json({ error: 'Failed to delete dataset.' });
  }
});

app.get('/api/history', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const items = await listHistoryForUser(dbUser.id);
    res.json({ history: items });
  } catch (err) {
    console.error('GET /api/history failed:', err);
    res.status(500).json({ error: 'Failed to load analysis history.' });
  }
});

app.post('/api/history', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const question = sanitizeString(body.question, 2000);
    if (!question) {
      res.status(400).json({ error: 'Question is required for history entry.' });
      return;
    }
    const categoryRaw = sanitizeString(body.category, 20, 'bar');
    const category = ['bar', 'trend', 'users', 'margin'].includes(categoryRaw) ? categoryRaw : 'bar';
    const saved = await saveHistoryForUser(dbUser.id, {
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
      verification: body.verification && typeof body.verification === 'object' ? body.verification : null,
    });
    res.status(201).json({ item: saved });
  } catch (err) {
    console.error('POST /api/history failed:', err);
    res.status(500).json({ error: 'Failed to save analysis history.' });
  }
});

app.delete('/api/history/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const externalId = sanitizeString(req.params.id, 100);
    if (!externalId) {
      res.status(400).json({ error: 'Invalid history identifier.' });
      return;
    }
    const deleted = await deleteHistoryItemForUser(dbUser.id, externalId);
    if (!deleted) {
      res.status(404).json({ error: 'History item not found.' });
      return;
    }
    res.json({ deletedId: deleted.id });
  } catch (err) {
    console.error('DELETE /api/history/:id failed:', err);
    res.status(500).json({ error: 'Failed to delete history item.' });
  }
});

app.delete('/api/history', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    await clearHistoryForUser(dbUser.id);
    res.json({ cleared: true });
  } catch (err) {
    console.error('DELETE /api/history failed:', err);
    res.status(500).json({ error: 'Failed to clear analysis history.' });
  }
});

app.get('/api/reports', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const items = await listReportsForUser(dbUser.id);
    res.json({ reports: items });
  } catch (err) {
    console.error('GET /api/reports failed:', err);
    res.status(500).json({ error: 'Failed to load reports.' });
  }
});

app.post('/api/reports', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const body = (req.body || {}) as Record<string, unknown>;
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
      recommendations: Array.isArray(body.recommendations) ? body.recommendations.slice(0, 15) : [],
      methodology: sanitizeString(body.methodology, 1000),
    });
    res.status(201).json({ report: saved });
  } catch (err) {
    console.error('POST /api/reports failed:', err);
    res.status(500).json({ error: 'Failed to save report.' });
  }
});

app.delete('/api/reports/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!ensureSql(res)) return;
  try {
    const dbUser = await resolveDbUser(req);
    const externalId = sanitizeString(req.params.id, 100);
    if (!externalId) {
      res.status(400).json({ error: 'Invalid report identifier.' });
      return;
    }
    const deleted = await deleteReportForUser(dbUser.id, externalId);
    if (!deleted) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    res.json({ deletedId: deleted.id });
  } catch (err) {
    console.error('DELETE /api/reports/:id failed:', err);
    res.status(500).json({ error: 'Failed to delete report.' });
  }
});

// ---------------------------------------------------------------------------
// Two-Step Deterministic AI Analysis Route
// Step A: Gemini plans an approved structured operation
// Step B: executeAnalysisPlan computes exact values & verifies reconciliation
// Step C: Gemini narrates concise executive summary strictly from verified JSON
// ---------------------------------------------------------------------------

interface AnalyzeRequestBody {
  question?: string;
  model?: string;
  datasetName?: string;
  rowCount?: number;
  columns?: Array<{ name: string; type?: string; kind?: string; missing?: number; uniqueCount?: number }>;
  rows?: DataRow[];
  summaryStats?: Record<string, unknown>;
  sampleRows?: Array<Record<string, unknown>>;
  history?: Array<{ role: string; text: string }>;
}

function normalizeColumnKind(rawKind?: string, rawType?: string): ColumnInfo['kind'] {
  const k = (rawKind ?? '').toUpperCase();
  if (k === 'NUM' || k === 'CAT' || k === 'DATE' || k === 'TEXT') return k;
  const t = (rawType ?? '').toLowerCase();
  if (t.includes('float') || t.includes('int') || t.includes('num')) return 'NUM';
  if (t.includes('date') || t.includes('time')) return 'DATE';
  if (t.includes('cat')) return 'CAT';
  return 'TEXT';
}

app.post('/api/analyze', aiRateLimiter, async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as AnalyzeRequestBody;
    const question = sanitizeString(body.question, 2000);

    if (!question) {
      res.status(400).json({ error: 'Please provide an analytical question.' });
      return;
    }

    const activeModel = resolveGeminiModel(body.model, MODEL_NAME);
    const activeMeta = getGeminiModelOption(activeModel);
    if (activeMeta.provider === 'openai' && !getOpenAIApiKey()) {
      res.status(503).json({
        error: 'OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to run analysis with OpenAI.',
      });
      return;
    }
    if (activeMeta.provider === 'gemini' && !getGeminiClient()) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to run analysis with Gemini.',
      });
      return;
    }

    const requestStartMs = Date.now();
    const trace: AgentStepTrace[] = [];

    const datasetName = sanitizeDatasetName(body.datasetName);
    const profilerStart = Date.now();
    const columns: ColumnInfo[] = (Array.isArray(body.columns) ? body.columns.slice(0, 60) : [])
      .filter((c) => c && typeof c.name === 'string' && c.name.trim())
      .map((c) => ({
        name: c.name.trim(),
        dtype: typeof c.type === 'string' ? c.type : 'string',
        kind: normalizeColumnKind(c.kind, c.type),
        missing: typeof c.missing === 'number' ? c.missing : 0,
        uniqueCount: typeof c.uniqueCount === 'number' ? c.uniqueCount : 0,
      }));
    const rows: DataRow[] = Array.isArray(body.rows) ? body.rows.slice(0, 2000) : [];
    trace.push({
      step: 'Data Profiler',
      status: rows.length > 0 && columns.length > 0 ? 'completed' : 'warning',
      durationMs: Math.max(1, Date.now() - profilerStart),
      summary: `Validated ${rows.length.toLocaleString()} rows across ${columns.length} schema columns for ${datasetName}.`,
      output: columns
        .slice(0, 8)
        .map((c) => `${c.name} (${c.kind})`)
        .join(', '),
    });

    const recentHistory = Array.isArray(body.history)
      ? body.history.slice(-4).map((h) => `${h.role}: ${String(h.text || '').slice(0, 250)}`).join('\n')
      : '';

    // Step A: Plan structured operation strictly from approved operations list
    const plannerStart = Date.now();
    const planText = await callStructuredAI({
      model: activeModel,
      systemInstruction: [
        'You are the query planner for DataPilot AI, a deterministic business intelligence engine.',
        'Map the user question to ONE approved operation using ONLY exact column names from the provided schema.',
        `Approved operations: ${APPROVED_OPERATIONS.join(', ')}.`,
        'Set supported=false if the question cannot be answered from the dataset columns or asks for external facts, predictions, or arbitrary code.',
        'Never invent column names. Return null for unused optional fields.',
        'Never sum ID-like numeric columns (such as id, *_id, index, code, zip, or serial) to count matches, wins, orders, or records; use group_count instead.',
      ].join(' '),
      input: [
        `Dataset: ${datasetName} (${rows.length || Number(body.rowCount) || 0} rows)`,
        `Schema: ${JSON.stringify(columns.map((c) => ({ name: c.name, kind: c.kind })))}`,
        recentHistory ? `Recent Context:\n${recentHistory}` : '',
        `Question: ${question}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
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

    const plan = safeJsonParse<AnalysisPlan>(planText);
    const plannerMs = Math.max(1, Date.now() - plannerStart);
    if (!plan) {
      res.status(502).json({ error: 'Unable to plan a verified calculation for that question. Please rephrase and retry.' });
      return;
    }

    trace.push({
      step: 'Planner',
      status: plan.supported ? 'completed' : 'blocked',
      durationMs: plannerMs,
      summary: plan.supported
        ? `Mapped question to allow-listed operation "${plan.operation}" using ${[plan.groupByColumn, plan.metricColumn, plan.secondaryMetricColumn].filter(Boolean).join(', ') || 'dataset schema'}.`
        : plan.unsupportedReason || 'Blocked request because required columns or facts are absent from schema.',
      output: JSON.stringify({
        supported: plan.supported,
        operation: plan.operation,
        groupByColumn: plan.groupByColumn ?? null,
        metricColumn: plan.metricColumn ?? null,
        secondaryMetricColumn: plan.secondaryMetricColumn ?? null,
      }),
    });

    // Step B: Run deterministic Python 3 executor & verifier when rows are supplied
    if (rows.length > 0 && columns.length > 0) {
      const execStart = Date.now();
      const { execution, engine, pythonVersion } = await executeAnalysisPlanViaPython(
        rows,
        columns,
        plan,
      );
      const execMs = Math.max(1, Date.now() - execStart);
      const engineLabel =
        engine === 'python'
          ? `Python ${pythonVersion ?? '3'} (backend/py_analytics.py)`
          : 'TypeScript fallback engine';

      if (execution.verification.status === 'Unsupported') {
        trace.push({
          step: 'Analysis Tool',
          status: 'blocked',
          durationMs: execMs,
          summary: execution.verification.notes || execution.result.summary,
          output: `${engineLabel} · columnsChecked=[${execution.verification.columnsChecked.join(', ')}]`,
        });
        trace.push({
          step: 'Verifier',
          status: 'blocked',
          durationMs: 1,
          summary: 'Refused calculation without fabricating metrics or executing unverified code.',
        });
        if (execution.result.verification) {
          execution.result.verification.executionTrace = trace;
          execution.result.verification.responseTimeMs = Date.now() - requestStartMs;
        }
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
        summary: `Executed ${execution.verification.operation} across ${execution.verification.rowsEvaluated.toLocaleString()} rows in ${engineLabel} with zero arbitrary code execution.`,
        output: execution.result.kpis.map((k) => `${k.label}: ${k.value}`).join(' | '),
      });

      trace.push({
        step: 'Chart Tool',
        status: 'completed',
        durationMs: 1,
        summary:
          execution.result.chartRationale ||
          `Built ${execution.result.primaryChart.type} chart (${execution.result.primaryChart.data.length} data points).`,
        output: `${execution.result.primaryChart.type} (${execution.result.primaryChart.data.length} pts)`,
      });

      trace.push({
        step: 'Verifier',
        status: execution.verification.status === 'Verified' ? 'completed' : 'warning',
        durationMs: 1,
        summary: execution.verification.notes || 'Schema columns and numeric totals reconciled cleanly.',
        output: `Status=${execution.verification.status}, Reconciled=${execution.verification.reconciled ? 'Yes' : 'No'}`,
      });

      // Step C: Grounded executive narrative (never alters computed numbers or chart arrays)
      const narratorStart = Date.now();
      try {
        const narrativeText = await callStructuredAI({
          model: activeModel,
          systemInstruction:
            'You are DataPilot AI. Write a concise executive summary and 2-4 crisp bullet insights grounded strictly in the provided verified calculation JSON. Do not invent or change any numeric value. Never call a percentage-change figure or row count a "market share", and only cite share percentages when explicitly provided in the JSON.',
          input: [
            `User Question: ${question}`,
            `Dataset: ${datasetName}`,
            `Focus: ${plan.explanationFocus ?? 'Key drivers and actionable takeaways.'}`,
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
        const narrative = safeJsonParse<{ summary?: string; insights?: string[] }>(narrativeText);
        if (narrative?.summary) {
          execution.result.summary = narrative.summary.slice(0, 1000);
        }
        if (Array.isArray(narrative?.insights) && narrative.insights.length > 0) {
          execution.result.insights = narrative.insights
            .filter((i) => typeof i === 'string' && i.trim())
            .slice(0, 5);
        }
        trace.push({
          step: 'Narrator',
          status: 'completed',
          durationMs: Math.max(1, Date.now() - narratorStart),
          summary: `Generated grounded narrative summary with ${execution.result.insights.length} verified insights.`,
        });
      } catch (narrativeErr) {
        // Non-fatal: deterministic summary & insights remain intact
        console.warn('Narrative polish skipped:', narrativeErr);
        trace.push({
          step: 'Narrator',
          status: 'warning',
          durationMs: Math.max(1, Date.now() - narratorStart),
          summary: 'Used deterministic summary fallback after LLM narration timeout or error.',
        });
      }

      if (execution.result.verification) {
        execution.result.verification.executionTrace = trace;
        execution.result.verification.responseTimeMs = Date.now() - requestStartMs;
      }

      res.json({
        result: execution.result,
        model: activeModel,
        generatedAt: new Date().toISOString(),
      });
      return;
    }

    // Fallback when caller does not supply rows (e.g., thin external client)
    const fallbackUnsupported = buildUnsupportedResult(
      plan.title || 'Dataset Rows Required',
      'Full dataset rows were not included with this request, so a verified server-side calculation could not be executed.',
      columns.map((c) => c.name),
      Number(body.rowCount) || 0,
    );
    trace.push({
      step: 'Analysis Tool',
      status: 'blocked',
      summary: 'Dataset rows were not included in the API request.',
    });
    if (fallbackUnsupported.result.verification) {
      fallbackUnsupported.result.verification.executionTrace = trace;
      fallbackUnsupported.result.verification.responseTimeMs = Date.now() - requestStartMs;
    }
    res.json({
      result: fallbackUnsupported.result,
      model: activeModel,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    const info = extractAIError(err);
    res.status(info.status).json({ error: info.message });
  }
});

interface ReportRequestBody {
  title?: string;
  focus?: string;
  model?: string;
  datasetName?: string;
  rowCount?: number;
  columns?: Array<{ name: string; type?: string; missing?: number }>;
  summaryStats?: Record<string, unknown>;
  recentAnalyses?: Array<{ question: string; summary: string }>;
}

app.post('/api/reports/generate', aiRateLimiter, async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as ReportRequestBody;
    const activeModel = resolveGeminiModel(body.model, MODEL_NAME);
    const activeMeta = getGeminiModelOption(activeModel);
    if (activeMeta.provider === 'openai' && !getOpenAIApiKey()) {
      res.status(503).json({
        error: 'OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to generate reports with OpenAI.',
      });
      return;
    }
    if (activeMeta.provider === 'gemini' && !getGeminiClient()) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to generate reports with Gemini.',
      });
      return;
    }

    const datasetName = sanitizeDatasetName(body.datasetName);
    const rowCount = typeof body.rowCount === 'number' && Number.isFinite(body.rowCount) ? body.rowCount : 0;
    const title = sanitizeString(body.title, 120, 'Executive Performance Report');
    const focus = sanitizeString(
      body.focus,
      400,
      'Revenue growth, top categories, profitability, and operational recommendations.',
    );
    const columns = Array.isArray(body.columns) ? body.columns.slice(0, 30) : [];
    const summaryStats = body.summaryStats && typeof body.summaryStats === 'object' ? body.summaryStats : {};
    const recentAnalyses = Array.isArray(body.recentAnalyses) ? body.recentAnalyses.slice(0, 6) : [];

    const reportText = await callStructuredAI({
      model: activeModel,
      systemInstruction:
        'You are an executive business intelligence writer producing boardroom-ready analytical reports grounded strictly in the provided dataset metrics.',
      input: [
        `Report Title: ${title}`,
        `Focus Area: ${focus}`,
        `Dataset: ${datasetName} (${rowCount.toLocaleString()} rows)`,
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

    const parsed = safeJsonParse<Record<string, unknown>>(reportText);
    if (!parsed) {
      res.status(502).json({ error: 'AI provider returned an unexpected report format. Please try again.' });
      return;
    }

    res.json({
      report: parsed,
      model: activeModel,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    const info = extractAIError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.use((req: Request, res: Response, next) => {
        if (req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DataPilot AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
