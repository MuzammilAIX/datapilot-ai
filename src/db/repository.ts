import crypto from 'crypto';
import { and, desc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  analysisHistory,
  datasets,
  passwordResetCodes,
  reports,
  users,
  workspacePreferences,
} from './schema.ts';

export async function getOrCreateUser(uid: string, email: string, displayName = '') {
  try {
    const result = await db
      .insert(users)
      .values({ uid, email, displayName })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName,
          updatedAt: new Date(),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function findUserByUsername(username: string) {
  const normalized = username.trim().toLowerCase();
  const rows = await db
    .select()
    .from(users)
    .where(eq(sql`lower(${users.username})`, normalized))
    .limit(1);
  return rows[0] ?? null;
}

export async function findUserByEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  const rows = await db
    .select()
    .from(users)
    .where(eq(sql`lower(${users.email})`, normalized))
    .limit(1);
  return rows[0] ?? null;
}

export async function findUserByUsernameOrEmail(identifier: string) {
  const normalized = identifier.trim().toLowerCase();
  const rows = await db
    .select()
    .from(users)
    .where(
      or(
        eq(sql`lower(${users.username})`, normalized),
        eq(sql`lower(${users.email})`, normalized),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function createLocalUserAccount(input: {
  username: string;
  email: string;
  phone: string;
  passwordHash: string;
}) {
  const uid = `local-${crypto.randomUUID()}`;
  const result = await db
    .insert(users)
    .values({
      uid,
      username: input.username.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.trim(),
      passwordHash: input.passwordHash,
      displayName: input.username.trim(),
    })
    .returning();
  return result[0];
}

export async function createPasswordResetCodeRecord(input: {
  userId: number;
  email: string;
  codeHash: string;
  expiresAt: Date;
}) {
  await db
    .update(passwordResetCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(passwordResetCodes.userId, input.userId), isNull(passwordResetCodes.usedAt)));

  const rows = await db
    .insert(passwordResetCodes)
    .values({
      userId: input.userId,
      email: input.email.trim().toLowerCase(),
      codeHash: input.codeHash,
      expiresAt: input.expiresAt,
    })
    .returning();
  return rows[0];
}

export async function getLatestActiveResetCodeRecord(email: string) {
  const normalized = email.trim().toLowerCase();
  const rows = await db
    .select()
    .from(passwordResetCodes)
    .where(and(eq(sql`lower(${passwordResetCodes.email})`, normalized), isNull(passwordResetCodes.usedAt)))
    .orderBy(desc(passwordResetCodes.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function incrementResetCodeAttempt(id: number, invalidate = false) {
  await db
    .update(passwordResetCodes)
    .set({
      attempts: sql`${passwordResetCodes.attempts} + 1`,
      ...(invalidate ? { usedAt: new Date() } : {}),
    })
    .where(eq(passwordResetCodes.id, id));
}

export async function markResetCodeVerified(id: number, resetTokenHash: string) {
  await db
    .update(passwordResetCodes)
    .set({
      verifiedAt: new Date(),
      resetTokenHash,
    })
    .where(eq(passwordResetCodes.id, id));
}

export async function consumeResetTokenAndChangePassword(input: {
  email: string;
  resetTokenHash: string;
  newPasswordHash: string;
}): Promise<boolean> {
  const normalizedEmail = input.email.trim().toLowerCase();
  return db.transaction(async (tx) => {
    const records = await tx
      .select()
      .from(passwordResetCodes)
      .where(
        and(
          eq(sql`lower(${passwordResetCodes.email})`, normalizedEmail),
          eq(passwordResetCodes.resetTokenHash, input.resetTokenHash),
          isNotNull(passwordResetCodes.verifiedAt),
          isNull(passwordResetCodes.usedAt),
        ),
      )
      .orderBy(desc(passwordResetCodes.createdAt))
      .limit(1);

    const record = records[0];
    if (!record || !record.verifiedAt) return false;

    // Reset token remains valid for up to 5 minutes after 2-minute OTP verification
    const maxFinishAt = new Date(record.verifiedAt.getTime() + 5 * 60 * 1000);
    if (new Date() > maxFinishAt) {
      await tx
        .update(passwordResetCodes)
        .set({ usedAt: new Date() })
        .where(eq(passwordResetCodes.id, record.id));
      return false;
    }

    await tx
      .update(passwordResetCodes)
      .set({ usedAt: new Date() })
      .where(eq(passwordResetCodes.id, record.id));

    await tx
      .update(users)
      .set({
        passwordHash: input.newPasswordHash,
        updatedAt: new Date(),
      })
      .where(eq(users.id, record.userId));

    return true;
  });
}

export async function getPreferencesForUser(userId: number) {
  try {
    const rows = await db
      .select({
        theme: workspacePreferences.theme,
        completionAlerts: workspacePreferences.completionAlerts,
      })
      .from(workspacePreferences)
      .where(eq(workspacePreferences.userId, userId));
    return rows[0] ?? { theme: 'dark', completionAlerts: true };
  } catch (error) {
    console.error('Database preferences fetch failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function upsertPreferencesForUser(
  userId: number,
  patch: { theme?: string; completionAlerts?: boolean },
) {
  try {
    const current = await getPreferencesForUser(userId);
    const nextTheme = patch.theme === 'light' || patch.theme === 'dark' ? patch.theme : current.theme;
    const nextAlerts =
      typeof patch.completionAlerts === 'boolean' ? patch.completionAlerts : current.completionAlerts;
    const result = await db
      .insert(workspacePreferences)
      .values({
        userId,
        theme: nextTheme,
        completionAlerts: nextAlerts,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: workspacePreferences.userId,
        set: {
          theme: nextTheme,
          completionAlerts: nextAlerts,
          updatedAt: new Date(),
        },
      })
      .returning({
        theme: workspacePreferences.theme,
        completionAlerts: workspacePreferences.completionAlerts,
      });
    return result[0];
  } catch (error) {
    console.error('Database preferences upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function listDatasetsForUser(userId: number) {
  try {
    return await db
      .select({
        id: datasets.externalId,
        name: datasets.name,
        format: datasets.format,
        uploadedAt: datasets.uploadedAt,
        fileSizeBytes: datasets.fileSizeBytes,
        fileSizeLabel: datasets.fileSizeLabel,
        displayRowCount: datasets.displayRowCount,
        duplicateRows: datasets.duplicateRows,
        missingCells: datasets.missingCells,
        columns: datasets.columnsJson,
        rows: datasets.rowsJson,
        isSample: datasets.isSample,
      })
      .from(datasets)
      .where(eq(datasets.userId, userId))
      .orderBy(desc(datasets.createdAt));
  } catch (error) {
    console.error('Database dataset list failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function saveDatasetForUser(
  userId: number,
  input: {
    externalId: string;
    name: string;
    format: string;
    uploadedAt: string;
    fileSizeBytes: number;
    fileSizeLabel: string;
    displayRowCount: number;
    duplicateRows: number;
    missingCells: number;
    columns: unknown;
    rows: unknown;
    storagePath?: string | null;
    isSample?: boolean;
  },
) {
  try {
    const result = await db
      .insert(datasets)
      .values({
        externalId: input.externalId,
        userId,
        name: input.name,
        format: input.format,
        uploadedAt: input.uploadedAt,
        fileSizeBytes: input.fileSizeBytes,
        fileSizeLabel: input.fileSizeLabel,
        displayRowCount: input.displayRowCount,
        duplicateRows: input.duplicateRows,
        missingCells: input.missingCells,
        columnsJson: input.columns,
        rowsJson: input.rows,
        storagePath: input.storagePath ?? null,
        isSample: Boolean(input.isSample),
      })
      .onConflictDoNothing({ target: datasets.externalId })
      .returning({
        id: datasets.externalId,
        name: datasets.name,
        format: datasets.format,
        uploadedAt: datasets.uploadedAt,
        fileSizeBytes: datasets.fileSizeBytes,
        fileSizeLabel: datasets.fileSizeLabel,
        displayRowCount: datasets.displayRowCount,
        duplicateRows: datasets.duplicateRows,
        missingCells: datasets.missingCells,
        columns: datasets.columnsJson,
        rows: datasets.rowsJson,
        isSample: datasets.isSample,
      });
    return result[0] ?? null;
  } catch (error) {
    console.error('Database dataset insert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deleteDatasetForUser(userId: number, externalId: string) {
  try {
    const result = await db
      .delete(datasets)
      .where(and(eq(datasets.userId, userId), eq(datasets.externalId, externalId)))
      .returning({ id: datasets.externalId, storagePath: datasets.storagePath });
    return result[0] ?? null;
  } catch (error) {
    console.error('Database dataset delete failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function listHistoryForUser(userId: number) {
  try {
    return await db
      .select({
        id: analysisHistory.externalId,
        question: analysisHistory.question,
        datasetName: analysisHistory.datasetName,
        dateLabel: analysisHistory.dateLabel,
        dateIso: analysisHistory.dateIso,
        status: analysisHistory.status,
        category: analysisHistory.category,
        summary: analysisHistory.summary,
        messages: analysisHistory.messagesJson,
        verification: analysisHistory.verificationJson,
      })
      .from(analysisHistory)
      .where(eq(analysisHistory.userId, userId))
      .orderBy(desc(analysisHistory.createdAt));
  } catch (error) {
    console.error('Database history list failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function saveHistoryForUser(
  userId: number,
  input: {
    externalId: string;
    datasetExternalId?: string | null;
    question: string;
    datasetName: string;
    dateLabel: string;
    dateIso: string;
    status: string;
    category: string;
    summary: string;
    messages: unknown;
    verification?: unknown;
  },
) {
  try {
    const result = await db
      .insert(analysisHistory)
      .values({
        externalId: input.externalId,
        userId,
        datasetExternalId: input.datasetExternalId ?? null,
        question: input.question,
        datasetName: input.datasetName,
        dateLabel: input.dateLabel,
        dateIso: input.dateIso,
        status: input.status,
        category: input.category,
        summary: input.summary,
        messagesJson: input.messages,
        verificationJson: input.verification ?? null,
      })
      .onConflictDoNothing({ target: analysisHistory.externalId })
      .returning({
        id: analysisHistory.externalId,
        question: analysisHistory.question,
        datasetName: analysisHistory.datasetName,
        dateLabel: analysisHistory.dateLabel,
        dateIso: analysisHistory.dateIso,
        status: analysisHistory.status,
        category: analysisHistory.category,
        summary: analysisHistory.summary,
        messages: analysisHistory.messagesJson,
        verification: analysisHistory.verificationJson,
      });
    return result[0] ?? null;
  } catch (error) {
    console.error('Database history insert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deleteHistoryItemForUser(userId: number, externalId: string) {
  try {
    const result = await db
      .delete(analysisHistory)
      .where(and(eq(analysisHistory.userId, userId), eq(analysisHistory.externalId, externalId)))
      .returning({ id: analysisHistory.externalId });
    return result[0] ?? null;
  } catch (error) {
    console.error('Database history item delete failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function clearHistoryForUser(userId: number) {
  try {
    await db.delete(analysisHistory).where(eq(analysisHistory.userId, userId));
  } catch (error) {
    console.error('Database history clear failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function listReportsForUser(userId: number) {
  try {
    return await db
      .select({
        id: reports.externalId,
        title: reports.title,
        datasetName: reports.datasetName,
        status: reports.status,
        description: reports.description,
        generatedLabel: reports.generatedLabel,
        generatedIso: reports.generatedIso,
        fileSizeLabel: reports.fileSizeLabel,
        accent: reports.accent,
        executiveSummary: reports.executiveSummary,
        highlights: reports.highlightsJson,
        keyFindings: reports.keyFindingsJson,
        recommendations: reports.recommendationsJson,
        methodology: reports.methodology,
      })
      .from(reports)
      .where(eq(reports.userId, userId))
      .orderBy(desc(reports.createdAt));
  } catch (error) {
    console.error('Database reports list failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function saveReportForUser(
  userId: number,
  input: {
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
    highlights: unknown;
    keyFindings: unknown;
    recommendations: unknown;
    methodology: string;
  },
) {
  try {
    const result = await db
      .insert(reports)
      .values({
        externalId: input.externalId,
        userId,
        title: input.title,
        datasetName: input.datasetName,
        status: input.status,
        description: input.description,
        generatedLabel: input.generatedLabel,
        generatedIso: input.generatedIso,
        fileSizeLabel: input.fileSizeLabel,
        accent: input.accent,
        executiveSummary: input.executiveSummary,
        highlightsJson: input.highlights,
        keyFindingsJson: input.keyFindings,
        recommendationsJson: input.recommendations,
        methodology: input.methodology,
      })
      .onConflictDoNothing({ target: reports.externalId })
      .returning({
        id: reports.externalId,
        title: reports.title,
        datasetName: reports.datasetName,
        status: reports.status,
        description: reports.description,
        generatedLabel: reports.generatedLabel,
        generatedIso: reports.generatedIso,
        fileSizeLabel: reports.fileSizeLabel,
        accent: reports.accent,
        executiveSummary: reports.executiveSummary,
        highlights: reports.highlightsJson,
        keyFindings: reports.keyFindingsJson,
        recommendations: reports.recommendationsJson,
        methodology: reports.methodology,
      });
    return result[0] ?? null;
  } catch (error) {
    console.error('Database report insert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deleteReportForUser(userId: number, externalId: string) {
  try {
    const result = await db
      .delete(reports)
      .where(and(eq(reports.userId, userId), eq(reports.externalId, externalId)))
      .returning({ id: reports.externalId });
    return result[0] ?? null;
  } catch (error) {
    console.error('Database report delete failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}
