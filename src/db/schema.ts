import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username'),
  email: text('email').notNull(),
  phone: text('phone'),
  passwordHash: text('password_hash'),
  displayName: text('display_name').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const passwordResetCodes = pgTable('password_reset_codes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  email: text('email').notNull(),
  codeHash: text('code_hash').notNull(),
  resetTokenHash: text('reset_token_hash'),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at').notNull(),
  verifiedAt: timestamp('verified_at'),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const datasets = pgTable('datasets', {
  id: serial('id').primaryKey(),
  externalId: text('external_id').notNull().unique(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  format: text('format').notNull(),
  uploadedAt: text('uploaded_at').notNull(),
  fileSizeBytes: integer('file_size_bytes').notNull().default(0),
  fileSizeLabel: text('file_size_label').notNull(),
  displayRowCount: integer('display_row_count').notNull().default(0),
  duplicateRows: integer('duplicate_rows').notNull().default(0),
  missingCells: integer('missing_cells').notNull().default(0),
  columnsJson: jsonb('columns_json').notNull(),
  rowsJson: jsonb('rows_json').notNull(),
  storagePath: text('storage_path'),
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const analysisHistory = pgTable('analysis_history', {
  id: serial('id').primaryKey(),
  externalId: text('external_id').notNull().unique(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  datasetExternalId: text('dataset_external_id'),
  question: text('question').notNull(),
  datasetName: text('dataset_name').notNull(),
  dateLabel: text('date_label').notNull(),
  dateIso: text('date_iso').notNull(),
  status: text('status').notNull().default('Completed'),
  category: text('category').notNull().default('bar'),
  summary: text('summary').notNull(),
  messagesJson: jsonb('messages_json').notNull(),
  verificationJson: jsonb('verification_json'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const reports = pgTable('reports', {
  id: serial('id').primaryKey(),
  externalId: text('external_id').notNull().unique(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  datasetName: text('dataset_name').notNull(),
  status: text('status').notNull().default('Ready'),
  description: text('description').notNull(),
  generatedLabel: text('generated_label').notNull(),
  generatedIso: text('generated_iso').notNull(),
  fileSizeLabel: text('file_size_label').notNull().default('1.1 MB'),
  accent: text('accent').notNull().default('primary'),
  executiveSummary: text('executive_summary').notNull(),
  highlightsJson: jsonb('highlights_json').notNull(),
  keyFindingsJson: jsonb('key_findings_json').notNull(),
  recommendationsJson: jsonb('recommendations_json').notNull(),
  methodology: text('methodology').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const workspacePreferences = pgTable('workspace_preferences', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  theme: text('theme').notNull().default('dark'),
  completionAlerts: boolean('completion_alerts').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many, one }) => ({
  datasets: many(datasets),
  analyses: many(analysisHistory),
  reports: many(reports),
  preferences: one(workspacePreferences, {
    fields: [users.id],
    references: [workspacePreferences.userId],
  }),
}));

export const datasetsRelations = relations(datasets, ({ one }) => ({
  owner: one(users, {
    fields: [datasets.userId],
    references: [users.id],
  }),
}));

export const analysisHistoryRelations = relations(analysisHistory, ({ one }) => ({
  owner: one(users, {
    fields: [analysisHistory.userId],
    references: [users.id],
  }),
}));

export const reportsRelations = relations(reports, ({ one }) => ({
  owner: one(users, {
    fields: [reports.userId],
    references: [users.id],
  }),
}));
