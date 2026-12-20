"""PostgreSQL schema definitions matching DataPilot AI relational tables."""

from __future__ import annotations

import threading

from pg_driver import db_transaction, is_sql_configured

SCHEMA_STATEMENTS = [
    """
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
    """,
    """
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
    """,
    """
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
    """,
    """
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
    """,
    """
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
    """,
    """
    CREATE TABLE IF NOT EXISTS workspace_preferences (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      theme TEXT NOT NULL DEFAULT 'dark',
      completion_alerts BOOLEAN NOT NULL DEFAULT TRUE,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )
    """,
]

_REQUIRED_TABLES = {
    "users",
    "password_reset_codes",
    "datasets",
    "analysis_history",
    "reports",
    "workspace_preferences",
}

_SCHEMA_LOCK = threading.Lock()
_SCHEMA_READY = False


def ensure_schema_initialized() -> None:
    global _SCHEMA_READY
    if _SCHEMA_READY or not is_sql_configured():
        return
    with _SCHEMA_LOCK:
        if _SCHEMA_READY:
            return
        from pg_driver import db_query

        existing_rows = db_query(
            """
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = 'public'
            """
        )
        existing = {str(r.get("table_name") or "") for r in existing_rows}
        if _REQUIRED_TABLES.issubset(existing):
            _SCHEMA_READY = True
            return

        with db_transaction(admin=True) as tx:
            for ddl in SCHEMA_STATEMENTS:
                tx.execute(ddl)
        _SCHEMA_READY = True
