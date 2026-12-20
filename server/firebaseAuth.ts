import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;
let projectIdCache: string | null = null;

function getProjectId(): string {
  if (projectIdCache) return projectIdCache;

  const envId = (process.env.FIREBASE_PROJECT_ID ?? '').trim();
  if (envId) {
    projectIdCache = envId;
    return envId;
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const configPath = path.resolve(currentDir, '..', 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: unknown };
    const projectId = String(raw.projectId ?? '').trim();
    if (projectId) {
      projectIdCache = projectId;
      return projectId;
    }
  }

  throw new Error('Firebase projectId is not configured.');
}

async function fetchGoogleCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && Object.keys(cachedCerts).length > 0 && now < certsExpiresAt) {
    return cachedCerts;
  }
  const resp = await fetch(CERTS_URL, {
    headers: { 'User-Agent': 'datapilot-ai/2.0' },
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) {
    throw new Error(`Failed to fetch Google signing certificates (HTTP ${resp.status}).`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') ?? '';
  const match = cacheControl.match(/max-age=(\d+)/);
  const ttlSec = match ? Math.max(60, Number(match[1])) : 3600;
  cachedCerts = certs;
  certsExpiresAt = now + ttlSec * 1000;
  return cachedCerts;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  name?: string;
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser> {
  const parts = (token || '').split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Firebase ID token structure.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    name?: string;
  };
  const signature = Buffer.from(sigB64, 'base64url');

  if (header.alg !== 'RS256') {
    throw new Error('Unsupported Firebase JWT algorithm.');
  }
  if (!header.kid || typeof header.kid !== 'string') {
    throw new Error('Missing Firebase key ID (kid).');
  }

  const projectId = getProjectId();
  const nowSec = Math.floor(Date.now() / 1000);

  if (payload.aud !== projectId) {
    throw new Error('Firebase token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase token issuer mismatch.');
  }
  const sub = payload.sub;
  if (typeof sub !== 'string' || !sub.trim() || sub.length > 128) {
    throw new Error('Firebase token subject (sub) is invalid.');
  }
  const exp = Number(payload.exp ?? 0);
  const iat = Number(payload.iat ?? 0);
  const authTime = Number(payload.auth_time ?? iat);
  if (exp <= nowSec - 30) {
    throw new Error('Firebase ID token has expired.');
  }
  if (iat > nowSec + 300 || authTime > nowSec + 300) {
    throw new Error('Firebase ID token timestamp is in the future.');
  }

  let certs = await fetchGoogleCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGoogleCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Matching Google signing certificate not found.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`, 'ascii');
  verifier.end();
  if (!verifier.verify(certPem, signature)) {
    throw new Error('Firebase ID token signature verification failed.');
  }

  return {
    uid: sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined,
  };
}
