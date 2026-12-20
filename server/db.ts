import crypto from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;

export function isSqlConfigured(): boolean {
  return Boolean(
    (process.env.SQL_HOST ?? '').trim() &&
      (process.env.SQL_USER ?? '').trim() &&
      (process.env.SQL_PASSWORD ?? '').trim() &&
      (process.env.SQL_DB_NAME ?? '').trim(),
  );
}

const SCHEMA_STATEMENTS = [
  `
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    uid TEXT NOT NULL UNIQUE,
    username TEXT,
    email TEXT NOT NULL,
    phone TEXT,
    password_hash TEXT,
    display_name TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS password_reset_codes (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    reset_token_hash TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMP NOT NULL,
    verified_at TIMESTAMP,
    used_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS datasets (
    id SERIAL PRIMARY KEY,
    external_id TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    format TEXT NOT NULL,
    uploaded_at TEXT NOT NULL,
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    file_size_label TEXT NOT NULL,
    display_row_count INTEGER NOT NULL DEFAULT 0,
    duplicate_rows INTEGER NOT NULL DEFAULT 0,
    missing_cells INTEGER NOT NULL DEFAULT 0,
    columns_json JSONB NOT NULL,
    rows_json JSONB NOT NULL,
    storage_path TEXT,
    is_sample BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS analysis_history (
    id SERIAL PRIMARY KEY,
    external_id TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dataset_external_id TEXT,
    question TEXT NOT NULL,
    dataset_name TEXT NOT NULL,
    date_label TEXT NOT NULL,
    date_iso TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Completed',
    category TEXT NOT NULL DEFAULT 'bar',
    summary TEXT NOT NULL,
    messages_json JSONB NOT NULL,
    verification_json JSONB,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS reports (
    id SERIAL PRIMARY KEY,
    external_id TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    dataset_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Ready',
    description TEXT NOT NULL,
    generated_label TEXT NOT NULL,
    generated_iso TEXT NOT NULL,
    file_size_label TEXT NOT NULL DEFAULT '1.1 MB',
    accent TEXT NOT NULL DEFAULT 'primary',
    executive_summary TEXT NOT NULL,
    highlights_json JSONB NOT NULL,
    key_findings_json JSONB NOT NULL,
    recommendations_json JSONB NOT NULL,
    methodology TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS workspace_preferences (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    theme TEXT NOT NULL DEFAULT 'dark',
    completion_alerts BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
  )
  `,
];

const REQUIRED_TABLES = [
  'users',
  'password_reset_codes',
  'datasets',
  'analysis_history',
  'reports',
  'workspace_preferences',
];

let appPool: pg.Pool | null = null;
let schemaReady = false;
let schemaPromise: Promise<void> | null = null;

function buildPoolConfig(admin = false): pg.PoolConfig {
  const host = (process.env.SQL_HOST ?? '').trim();
  const user = admin
    ? (process.env.SQL_ADMIN_USER || process.env.SQL_USER || '').trim()
    : (process.env.SQL_USER ?? '').trim();
  const password = admin
    ? (process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD || '').trim()
    : (process.env.SQL_PASSWORD ?? '').trim();
  const database = (process.env.SQL_DB_NAME ?? '').trim();
  const portRaw = (process.env.SQL_PORT ?? '5432').trim();
  const port = /^\d+$/.test(portRaw) ? Number(portRaw) : 5432;

  if (!host || !user || !password || !database) {
    throw new Error('PostgreSQL connection environment variables are not configured.');
  }

  const sslMode = (process.env.PGSSLMODE ?? '').trim().toLowerCase();
  const isUnixSocket = host.startsWith('/');
  const config: pg.PoolConfig = {
    host,
    user,
    password,
    database,
    port,
    max: admin ? 2 : 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  };
  if (!isUnixSocket && ['require', 'verify-ca', 'verify-full', 'prefer'].includes(sslMode)) {
    config.ssl =
      sslMode === 'require' || sslMode === 'prefer'
        ? { rejectUnauthorized: false }
        : true;
  }
  return config;
}

function getPool(): pg.Pool {
  if (!appPool) {
    appPool = new Pool(buildPoolConfig(false));
  }
  return appPool;
}

export async function dbQuery<T extends pg.QueryResultRow = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await getPool().query<T>(sql, params);
  return result.rows;
}

export async function ensureSchemaInitialized(): Promise<void> {
  if (schemaReady || !isSqlConfigured()) return;
  if (schemaPromise) return schemaPromise;

  schemaPromise = (async () => {
    const existingRows = await dbQuery<{ table_name: string }>(
      `
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      `,
    );
    const existing = new Set(existingRows.map((r) => String(r.table_name ?? '')));
    if (REQUIRED_TABLES.every((t) => existing.has(t))) {
      schemaReady = true;
      return;
    }

    const adminPool = new Pool(buildPoolConfig(true));
    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      for (const ddl of SCHEMA_STATEMENTS) {
        await client.query(ddl);
      }
      await client.query('COMMIT');
      schemaReady = true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
      await adminPool.end().catch(() => {});
    }
  })().finally(() => {
    schemaPromise = null;
  });

  return schemaPromise;
}

export interface DbUser {
  id: number;
  uid: string;
  username: string | null;
  email: string;
  phone: string | null;
  passwordHash: string | null;
  displayName: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

function mapUserRow(row: Record<string, unknown>): DbUser {
  return {
    id: Number(row.id),
    uid: String(row.uid),
    username: row.username != null ? String(row.username) : null,
    email: String(row.email),
    phone: row.phone != null ? String(row.phone) : null,
    passwordHash: row.password_hash != null ? String(row.password_hash) : null,
    displayName: String(row.display_name ?? ''),
    createdAt: row.created_at as Date | string,
    updatedAt: row.updated_at as Date | string,
  };
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName = '',
): Promise<DbUser> {
  await ensureSchemaInitialized();
  const rows = await dbQuery(
    `
    INSERT INTO users (uid, email, display_name)
    VALUES ($1, $2, $3)
    ON CONFLICT (uid) DO UPDATE SET
      email = EXCLUDED.email,
      display_name = EXCLUDED.display_name,
      updated_at = NOW()
    RETURNING id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
    `,
    [uid, email, displayName],
  );
  return mapUserRow(rows[0]);
}

export async function findUserByUsername(username: string): Promise<DbUser | null> {
  await ensureSchemaInitialized();
  const rows = await dbQuery(
    `
    SELECT id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
    FROM users
    WHERE lower(username) = $1
    LIMIT 1
    `,
    [username.trim().toLowerCase()],
  );
  return rows[0] ? mapUserRow(rows[0]) : null;
}

export async function findUserByEmail(email: string): Promise<DbUser | null> {
  await ensureSchemaInitialized();
  const rows = await dbQuery(
    `
    SELECT id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
    FROM users
    WHERE lower(email) = $1
    LIMIT 1
    `,
    [email.trim().toLowerCase()],
  );
  return rows[0] ? mapUserRow(rows[0]) : null;
}

export async function findUserByUsernameOrEmail(identifier: string): Promise<DbUser | null> {
  await ensureSchemaInitialized();
  const normalized = identifier.trim().toLowerCase();
  const rows = await dbQuery(
    `
    SELECT id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
    FROM users
    WHERE lower(username) = $1 OR lower(email) = $1
    LIMIT 1
    `,
    [normalized],
  );
  return rows[0] ? mapUserRow(rows[0]) : null;
}

export async function findUserByUid(uid: string): Promise<DbUser | null> {
  await ensureSchemaInitialized();
  const cleanUid = (uid || '').trim();
  if (!cleanUid) return null;
  const rows = await dbQuery(
    `
    SELECT id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
    FROM users
    WHERE uid = $1
    LIMIT 1
    `,
    [cleanUid],
  );
  return rows[0] ? mapUserRow(rows[0]) : null;
}

export async function createLocalUserAccount(params: {
  username: string;
  email: string;
  phone: string;
  passwordHash: string;
}): Promise<DbUser> {
  await ensureSchemaInitialized();
  const uid = `local-${crypto.randomUUID()}`;
  const cleanUsername = params.username.trim();
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanPhone = params.phone.trim();
  const rows = await dbQuery(
    `
    INSERT INTO users (uid, username, email, phone, password_hash, display_name)
    VALUES ($1, $2, $3, $4, $5, $6)
    RETURNING id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
    `,
    [uid, cleanUsername, cleanEmail, cleanPhone, params.passwordHash, cleanUsername],
  );
  return mapUserRow(rows[0]);
}

function parsePgTimestampUtc(raw: unknown): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  const text = String(raw).trim();
  if (!text) return null;
  const iso = text.includes('T') ? text : text.replace(' ', 'T');
  const withTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : `${iso}Z`;
  const dt = new Date(withTz);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export interface PasswordResetRecord {
  id: number;
  user_id: number;
  email: string;
  code_hash: string;
  reset_token_hash: string | null;
  attempts: number;
  expires_at: Date;
  verified_at: Date | null;
  used_at: Date | null;
  created_at: Date;
}

function mapResetRecord(row: Record<string, unknown>): PasswordResetRecord {
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    email: String(row.email),
    code_hash: String(row.code_hash ?? ''),
    reset_token_hash: row.reset_token_hash != null ? String(row.reset_token_hash) : null,
    attempts: Number(row.attempts ?? 0),
    expires_at: parsePgTimestampUtc(row.expires_at) ?? new Date(0),
    verified_at: parsePgTimestampUtc(row.verified_at),
    used_at: parsePgTimestampUtc(row.used_at),
    created_at: parsePgTimestampUtc(row.created_at) ?? new Date(0),
  };
}

export async function createPasswordResetCodeRecord(params: {
  userId: number;
  email: string;
  codeHash: string;
  expiresAt: Date;
}): Promise<PasswordResetRecord> {
  await ensureSchemaInitialized();
  const cleanEmail = params.email.trim().toLowerCase();
  const expiresNaiveIso = params.expiresAt.toISOString().replace('Z', '');
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `
      UPDATE password_reset_codes
      SET used_at = NOW()
      WHERE user_id = $1 AND used_at IS NULL
      `,
      [params.userId],
    );
    const res = await client.query(
      `
      INSERT INTO password_reset_codes (user_id, email, code_hash, expires_at)
      VALUES ($1, $2, $3, $4::timestamp)
      RETURNING id, user_id, email, code_hash, reset_token_hash, attempts, expires_at, verified_at, used_at, created_at
      `,
      [params.userId, cleanEmail, params.codeHash, expiresNaiveIso],
    );
    await client.query('COMMIT');
    return mapResetRecord(res.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function getLatestActiveResetCodeRecord(
  email: string,
): Promise<PasswordResetRecord | null> {
  await ensureSchemaInitialized();
  const rows = await dbQuery(
    `
    SELECT id, user_id, email, code_hash, reset_token_hash, attempts, expires_at, verified_at, used_at, created_at
    FROM password_reset_codes
    WHERE lower(email) = $1 AND used_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1
    `,
    [email.trim().toLowerCase()],
  );
  return rows[0] ? mapResetRecord(rows[0]) : null;
}

export async function getLatestResetCodeCreatedAt(email: string): Promise<Date | null> {
  await ensureSchemaInitialized();
  const rows = await dbQuery<{ created_at: unknown }>(
    `
    SELECT created_at
    FROM password_reset_codes
    WHERE lower(email) = $1
    ORDER BY created_at DESC
    LIMIT 1
    `,
    [email.trim().toLowerCase()],
  );
  if (!rows[0]) return null;
  return parsePgTimestampUtc(rows[0].created_at);
}

export async function invalidateResetCodeRecord(recordId: number): Promise<void> {
  await ensureSchemaInitialized();
  await dbQuery('DELETE FROM password_reset_codes WHERE id = $1', [recordId]);
}

export async function incrementResetCodeAttempt(recordId: number, invalidate = false): Promise<void> {
  await ensureSchemaInitialized();
  if (invalidate) {
    await dbQuery(
      `
      UPDATE password_reset_codes
      SET attempts = attempts + 1, used_at = NOW(), code_hash = ''
      WHERE id = $1
      `,
      [recordId],
    );
  } else {
    await dbQuery(
      `
      UPDATE password_reset_codes
      SET attempts = attempts + 1
      WHERE id = $1
      `,
      [recordId],
    );
  }
}

export async function markResetCodeVerified(
  recordId: number,
  resetTokenHash: string,
): Promise<void> {
  await ensureSchemaInitialized();
  await dbQuery(
    `
    UPDATE password_reset_codes
    SET verified_at = NOW(), reset_token_hash = $2, code_hash = ''
    WHERE id = $1 AND used_at IS NULL
    `,
    [recordId, resetTokenHash],
  );
}

export async function consumeResetTokenAndChangePassword(params: {
  email: string;
  resetTokenHash: string;
  newPasswordHash: string;
}): Promise<boolean> {
  await ensureSchemaInitialized();
  const normalized = params.email.trim().toLowerCase();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const records = await client.query(
      `
      SELECT id, user_id, verified_at
      FROM password_reset_codes
      WHERE lower(email) = $1
        AND reset_token_hash = $2
        AND verified_at IS NOT NULL
        AND used_at IS NULL
      ORDER BY created_at DESC
      LIMIT 1
      `,
      [normalized, params.resetTokenHash],
    );
    if (!records.rows[0]) {
      await client.query('COMMIT');
      return false;
    }
    const record = records.rows[0] as { id: number; user_id: number; verified_at: unknown };
    const verifiedAt = parsePgTimestampUtc(record.verified_at);
    if (!verifiedAt || Date.now() > verifiedAt.getTime() + 5 * 60 * 1000) {
      await client.query('UPDATE password_reset_codes SET used_at = NOW() WHERE id = $1', [
        record.id,
      ]);
      await client.query('COMMIT');
      return false;
    }
    await client.query(
      `
      UPDATE password_reset_codes
      SET used_at = NOW(), code_hash = '', reset_token_hash = NULL
      WHERE user_id = $1 AND used_at IS NULL
      `,
      [record.user_id],
    );
    await client.query(
      'UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1',
      [record.user_id, params.newPasswordHash],
    );
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function getPreferencesForUser(
  userId: number,
): Promise<{ theme: string; completionAlerts: boolean }> {
  await ensureSchemaInitialized();
  const rows = await dbQuery<{ theme: string; completionAlerts: boolean }>(
    `
    SELECT theme, completion_alerts AS "completionAlerts"
    FROM workspace_preferences
    WHERE user_id = $1
    LIMIT 1
    `,
    [userId],
  );
  return rows[0] ?? { theme: 'dark', completionAlerts: true };
}

export async function upsertPreferencesForUser(
  userId: number,
  patch: Record<string, unknown>,
): Promise<{ theme: string; completionAlerts: boolean }> {
  await ensureSchemaInitialized();
  const current = await getPreferencesForUser(userId);
  const nextTheme =
    patch.theme === 'light' || patch.theme === 'dark' ? patch.theme : current.theme;
  const nextAlerts =
    typeof patch.completionAlerts === 'boolean'
      ? patch.completionAlerts
      : current.completionAlerts;
  const rows = await dbQuery<{ theme: string; completionAlerts: boolean }>(
    `
    INSERT INTO workspace_preferences (user_id, theme, completion_alerts, updated_at)
    VALUES ($1, $2, $3, NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      theme = EXCLUDED.theme,
      completion_alerts = EXCLUDED.completion_alerts,
      updated_at = NOW()
    RETURNING theme, completion_alerts AS "completionAlerts"
    `,
    [userId, nextTheme, nextAlerts],
  );
  return rows[0];
}

export async function listDatasetsForUser(userId: number): Promise<Record<string, unknown>[]> {
  await ensureSchemaInitialized();
  return dbQuery(
    `
    SELECT
      external_id AS id,
      name,
      format,
      uploaded_at AS "uploadedAt",
      file_size_bytes AS "fileSizeBytes",
      file_size_label AS "fileSizeLabel",
      display_row_count AS "displayRowCount",
      duplicate_rows AS "duplicateRows",
      missing_cells AS "missingCells",
      columns_json AS columns,
      rows_json AS rows,
      is_sample AS "isSample"
    FROM datasets
    WHERE user_id = $1
    ORDER BY created_at DESC
    `,
    [userId],
  );
}

export async function saveDatasetForUser(
  userId: number,
  data: {
    externalId: string;
    name: string;
    format: string;
    uploadedAt: string;
    fileSizeBytes: number;
    fileSizeLabel: string;
    displayRowCount: number;
    duplicateRows: number;
    missingCells: number;
    columns: unknown[];
    rows: unknown[];
    storagePath?: string | null;
    isSample?: boolean;
  },
): Promise<Record<string, unknown> | null> {
  await ensureSchemaInitialized();
  const rows = await dbQuery(
    `
    INSERT INTO datasets (
      external_id, user_id, name, format, uploaded_at,
      file_size_bytes, file_size_label, display_row_count,
      duplicate_rows, missing_cells, columns_json, rows_json,
      storage_path, is_sample
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14)
    ON CONFLICT (external_id) DO NOTHING
    RETURNING
      external_id AS id,
      name,
      format,
      uploaded_at AS "uploadedAt",
      file_size_bytes AS "fileSizeBytes",
      file_size_label AS "fileSizeLabel",
      display_row_count AS "displayRowCount",
      duplicate_rows AS "duplicateRows",
      missing_cells AS "missingCells",
      columns_json AS columns,
      rows_json AS rows,
      is_sample AS "isSample"
    `,
    [
      data.externalId,
      userId,
      data.name,
      data.format,
      data.uploadedAt,
      Math.trunc(data.fileSizeBytes),
      data.fileSizeLabel,
      Math.trunc(data.displayRowCount),
      Math.trunc(data.duplicateRows),
      Math.trunc(data.missingCells),
      JSON.stringify(data.columns),
      JSON.stringify(data.rows),
      data.storagePath ?? null,
      Boolean(data.isSample),
    ],
  );
  return rows[0] ?? null;
}

export async function deleteDatasetForUser(
  userId: number,
  externalId: string,
): Promise<{ id: string } | null> {
  await ensureSchemaInitialized();
  const rows = await dbQuery<{ id: string }>(
    `
    DELETE FROM datasets
    WHERE user_id = $1 AND external_id = $2
    RETURNING external_id AS id
    `,
    [userId, externalId],
  );
  return rows[0] ?? null;
}

export async function listHistoryForUser(userId: number): Promise<Record<string, unknown>[]> {
  await ensureSchemaInitialized();
  return dbQuery(
    `
    SELECT
      external_id AS id,
      question,
      dataset_name AS "datasetName",
      date_label AS "dateLabel",
      date_iso AS "dateIso",
      status,
      category,
      summary,
      messages_json AS messages,
      verification_json AS verification
    FROM analysis_history
    WHERE user_id = $1
    ORDER BY created_at DESC
    `,
    [userId],
  );
}

export async function saveHistoryForUser(
  userId: number,
  data: {
    externalId: string;
    datasetExternalId?: string | null;
    question: string;
    datasetName: string;
    dateLabel: string;
    dateIso: string;
    status: string;
    category: string;
    summary: string;
    messages: unknown[];
    verification?: Record<string, unknown> | null;
  },
): Promise<Record<string, unknown> | null> {
  await ensureSchemaInitialized();
  const verJson = data.verification ? JSON.stringify(data.verification) : null;
  const rows = await dbQuery(
    `
    INSERT INTO analysis_history (
      external_id, user_id, dataset_external_id, question, dataset_name,
      date_label, date_iso, status, category, summary, messages_json, verification_json
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb)
    ON CONFLICT (external_id) DO NOTHING
    RETURNING
      external_id AS id,
      question,
      dataset_name AS "datasetName",
      date_label AS "dateLabel",
      date_iso AS "dateIso",
      status,
      category,
      summary,
      messages_json AS messages,
      verification_json AS verification
    `,
    [
      data.externalId,
      userId,
      data.datasetExternalId ?? null,
      data.question,
      data.datasetName,
      data.dateLabel,
      data.dateIso,
      data.status,
      data.category,
      data.summary,
      JSON.stringify(data.messages),
      verJson,
    ],
  );
  return rows[0] ?? null;
}

export async function deleteHistoryItemForUser(
  userId: number,
  externalId: string,
): Promise<{ id: string } | null> {
  await ensureSchemaInitialized();
  const rows = await dbQuery<{ id: string }>(
    `
    DELETE FROM analysis_history
    WHERE user_id = $1 AND external_id = $2
    RETURNING external_id AS id
    `,
    [userId, externalId],
  );
  return rows[0] ?? null;
}

export async function clearHistoryForUser(userId: number): Promise<void> {
  await ensureSchemaInitialized();
  await dbQuery('DELETE FROM analysis_history WHERE user_id = $1', [userId]);
}

export async function listReportsForUser(userId: number): Promise<Record<string, unknown>[]> {
  await ensureSchemaInitialized();
  return dbQuery(
    `
    SELECT
      external_id AS id,
      title,
      dataset_name AS "datasetName",
      status,
      description,
      generated_label AS "generatedLabel",
      generated_iso AS "generatedIso",
      file_size_label AS "fileSizeLabel",
      accent,
      executive_summary AS "executiveSummary",
      highlights_json AS highlights,
      key_findings_json AS "keyFindings",
      recommendations_json AS recommendations,
      methodology
    FROM reports
    WHERE user_id = $1
    ORDER BY created_at DESC
    `,
    [userId],
  );
}

export async function saveReportForUser(
  userId: number,
  data: {
    externalId: string;
    title: string;
    datasetName: string;
    status: string;
    description: string;
    generatedLabel: string;
    generatedIso: string;
    fileSizeLabel: string;
    accent: string;
    executiveSummary: string;
    highlights: unknown[];
    keyFindings: unknown[];
    recommendations: unknown[];
    methodology: string;
  },
): Promise<Record<string, unknown> | null> {
  await ensureSchemaInitialized();
  const rows = await dbQuery(
    `
    INSERT INTO reports (
      external_id, user_id, title, dataset_name, status, description,
      generated_label, generated_iso, file_size_label, accent,
      executive_summary, highlights_json, key_findings_json,
      recommendations_json, methodology
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::jsonb, $14::jsonb, $15)
    ON CONFLICT (external_id) DO NOTHING
    RETURNING
      external_id AS id,
      title,
      dataset_name AS "datasetName",
      status,
      description,
      generated_label AS "generatedLabel",
      generated_iso AS "generatedIso",
      file_size_label AS "fileSizeLabel",
      accent,
      executive_summary AS "executiveSummary",
      highlights_json AS highlights,
      key_findings_json AS "keyFindings",
      recommendations_json AS recommendations,
      methodology
    `,
    [
      data.externalId,
      userId,
      data.title,
      data.datasetName,
      data.status,
      data.description,
      data.generatedLabel,
      data.generatedIso,
      data.fileSizeLabel,
      data.accent,
      data.executiveSummary,
      JSON.stringify(data.highlights),
      JSON.stringify(data.keyFindings),
      JSON.stringify(data.recommendations),
      data.methodology,
    ],
  );
  return rows[0] ?? null;
}

export async function deleteReportForUser(
  userId: number,
  externalId: string,
): Promise<{ id: string } | null> {
  await ensureSchemaInitialized();
  const rows = await dbQuery<{ id: string }>(
    `
    DELETE FROM reports
    WHERE user_id = $1 AND external_id = $2
    RETURNING external_id AS id
    `,
    [userId, externalId],
  );
  return rows[0] ?? null;
}
