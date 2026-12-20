"""Parameterized PostgreSQL repository for DataPilot AI."""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from db_schema import ensure_schema_initialized
from pg_driver import db_query, db_transaction


def _map_user_row(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "uid": row["uid"],
        "username": row.get("username"),
        "email": row["email"],
        "phone": row.get("phone"),
        "passwordHash": row.get("password_hash"),
        "displayName": row.get("display_name") or "",
        "createdAt": row.get("created_at"),
        "updatedAt": row.get("updated_at"),
    }


def get_or_create_user(uid: str, email: str, display_name: str = "") -> Dict[str, Any]:
    ensure_schema_initialized()
    rows = db_query(
        """
        INSERT INTO users (uid, email, display_name)
        VALUES ($1, $2, $3)
        ON CONFLICT (uid) DO UPDATE SET
          email = EXCLUDED.email,
          display_name = EXCLUDED.display_name,
          updated_at = NOW()
        RETURNING id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
        """,
        [uid, email, display_name],
    )
    return _map_user_row(rows[0])


def find_user_by_username(username: str) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    normalized = username.strip().lower()
    rows = db_query(
        """
        SELECT id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
        FROM users
        WHERE lower(username) = $1
        LIMIT 1
        """,
        [normalized],
    )
    return _map_user_row(rows[0]) if rows else None


def find_user_by_email(email: str) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    normalized = email.strip().lower()
    rows = db_query(
        """
        SELECT id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
        FROM users
        WHERE lower(email) = $1
        LIMIT 1
        """,
        [normalized],
    )
    return _map_user_row(rows[0]) if rows else None


def find_user_by_username_or_email(identifier: str) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    normalized = identifier.strip().lower()
    rows = db_query(
        """
        SELECT id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
        FROM users
        WHERE lower(username) = $1 OR lower(email) = $1
        LIMIT 1
        """,
        [normalized],
    )
    return _map_user_row(rows[0]) if rows else None


def find_user_by_uid(uid: str) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    clean_uid = (uid or "").strip()
    if not clean_uid:
        return None
    rows = db_query(
        """
        SELECT id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
        FROM users
        WHERE uid = $1
        LIMIT 1
        """,
        [clean_uid],
    )
    return _map_user_row(rows[0]) if rows else None


def create_local_user_account(
    username: str,
    email: str,
    phone: str,
    password_hash: str,
) -> Dict[str, Any]:
    ensure_schema_initialized()
    uid = f"local-{uuid.uuid4()}"
    clean_username = username.strip()
    clean_email = email.strip().lower()
    clean_phone = phone.strip()
    rows = db_query(
        """
        INSERT INTO users (uid, username, email, phone, password_hash, display_name)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, uid, username, email, phone, password_hash, display_name, created_at, updated_at
        """,
        [uid, clean_username, clean_email, clean_phone, password_hash, clean_username],
    )
    return _map_user_row(rows[0])


def create_password_reset_code_record(
    user_id: int,
    email: str,
    code_hash: str,
    expires_at: datetime,
) -> Dict[str, Any]:
    ensure_schema_initialized()
    clean_email = email.strip().lower()
    with db_transaction() as tx:
        tx.execute(
            """
            UPDATE password_reset_codes
            SET used_at = NOW()
            WHERE user_id = $1 AND used_at IS NULL
            """,
            [user_id],
        )
        rows = tx.execute(
            """
            INSERT INTO password_reset_codes (user_id, email, code_hash, expires_at)
            VALUES ($1, $2, $3, $4::timestamp)
            RETURNING id, user_id, email, code_hash, reset_token_hash, attempts, expires_at, verified_at, used_at, created_at
            """,
            [user_id, clean_email, code_hash, expires_at.replace(tzinfo=None).isoformat()],
        )
    return rows[0]


def get_latest_active_reset_code_record(email: str) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    normalized = email.strip().lower()
    rows = db_query(
        """
        SELECT id, user_id, email, code_hash, reset_token_hash, attempts, expires_at, verified_at, used_at, created_at
        FROM password_reset_codes
        WHERE lower(email) = $1 AND used_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
        """,
        [normalized],
    )
    return rows[0] if rows else None


def get_latest_reset_code_created_at(email: str) -> Optional[datetime]:
    ensure_schema_initialized()
    normalized = email.strip().lower()
    rows = db_query(
        """
        SELECT created_at
        FROM password_reset_codes
        WHERE lower(email) = $1
        ORDER BY created_at DESC
        LIMIT 1
        """,
        [normalized],
    )
    if not rows:
        return None
    ts = rows[0].get("created_at")
    if isinstance(ts, datetime):
        return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
    return None


def invalidate_reset_code_record(record_id: int) -> None:
    ensure_schema_initialized()
    db_query(
        """
        DELETE FROM password_reset_codes
        WHERE id = $1
        """,
        [record_id],
    )


def increment_reset_code_attempt(record_id: int, invalidate: bool = False) -> None:
    ensure_schema_initialized()
    if invalidate:
        db_query(
            """
            UPDATE password_reset_codes
            SET attempts = attempts + 1, used_at = NOW(), code_hash = ''
            WHERE id = $1
            """,
            [record_id],
        )
    else:
        db_query(
            """
            UPDATE password_reset_codes
            SET attempts = attempts + 1
            WHERE id = $1
            """,
            [record_id],
        )


def mark_reset_code_verified(record_id: int, reset_token_hash: str) -> None:
    ensure_schema_initialized()
    db_query(
        """
        UPDATE password_reset_codes
        SET verified_at = NOW(), reset_token_hash = $2, code_hash = ''
        WHERE id = $1 AND used_at IS NULL
        """,
        [record_id, reset_token_hash],
    )


def consume_reset_token_and_change_password(
    email: str,
    reset_token_hash: str,
    new_password_hash: str,
) -> bool:
    ensure_schema_initialized()
    normalized = email.strip().lower()
    with db_transaction() as tx:
        records = tx.execute(
            """
            SELECT id, user_id, verified_at
            FROM password_reset_codes
            WHERE lower(email) = $1
              AND reset_token_hash = $2
              AND verified_at IS NOT NULL
              AND used_at IS NULL
            ORDER BY created_at DESC
            LIMIT 1
            """,
            [normalized, reset_token_hash],
        )
        if not records:
            return False
        record = records[0]
        verified_at = record.get("verified_at")
        if not isinstance(verified_at, datetime):
            return False
        now_utc = datetime.now(timezone.utc)
        ver_utc = verified_at if verified_at.tzinfo else verified_at.replace(tzinfo=timezone.utc)
        if now_utc > ver_utc + timedelta(minutes=5):
            tx.execute(
                "UPDATE password_reset_codes SET used_at = NOW() WHERE id = $1",
                [record["id"]],
            )
            return False

        tx.execute(
            """
            UPDATE password_reset_codes
            SET used_at = NOW(), code_hash = '', reset_token_hash = NULL
            WHERE user_id = $1 AND used_at IS NULL
            """,
            [record["user_id"]],
        )
        tx.execute(
            "UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1",
            [record["user_id"], new_password_hash],
        )
        return True


def update_user_password_by_id(user_id: int, new_password_hash: str) -> None:
    ensure_schema_initialized()
    db_query(
        """
        UPDATE users
        SET password_hash = $2, updated_at = NOW()
        WHERE id = $1
        """,
        [user_id, new_password_hash],
    )


def get_preferences_for_user(user_id: int) -> Dict[str, Any]:
    ensure_schema_initialized()
    rows = db_query(
        """
        SELECT theme, completion_alerts AS "completionAlerts"
        FROM workspace_preferences
        WHERE user_id = $1
        LIMIT 1
        """,
        [user_id],
    )
    return rows[0] if rows else {"theme": "dark", "completionAlerts": True}


def upsert_preferences_for_user(user_id: int, patch: Dict[str, Any]) -> Dict[str, Any]:
    ensure_schema_initialized()
    current = get_preferences_for_user(user_id)
    next_theme = patch.get("theme") if patch.get("theme") in ("light", "dark") else current["theme"]
    next_alerts = (
        patch["completionAlerts"]
        if isinstance(patch.get("completionAlerts"), bool)
        else current["completionAlerts"]
    )
    rows = db_query(
        """
        INSERT INTO workspace_preferences (user_id, theme, completion_alerts, updated_at)
        VALUES ($1, $2, $3, NOW())
        ON CONFLICT (user_id) DO UPDATE SET
          theme = EXCLUDED.theme,
          completion_alerts = EXCLUDED.completion_alerts,
          updated_at = NOW()
        RETURNING theme, completion_alerts AS "completionAlerts"
        """,
        [user_id, next_theme, next_alerts],
    )
    return rows[0]


def list_datasets_for_user(user_id: int) -> List[Dict[str, Any]]:
    ensure_schema_initialized()
    return db_query(
        """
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
        """,
        [user_id],
    )


def save_dataset_for_user(user_id: int, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    rows = db_query(
        """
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
        """,
        [
            data["externalId"],
            user_id,
            data["name"],
            data["format"],
            data["uploadedAt"],
            int(data["fileSizeBytes"]),
            data["fileSizeLabel"],
            int(data["displayRowCount"]),
            int(data["duplicateRows"]),
            int(data["missingCells"]),
            json.dumps(data["columns"]),
            json.dumps(data["rows"]),
            data.get("storagePath"),
            bool(data.get("isSample", False)),
        ],
    )
    return rows[0] if rows else None


def delete_dataset_for_user(user_id: int, external_id: str) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    rows = db_query(
        """
        DELETE FROM datasets
        WHERE user_id = $1 AND external_id = $2
        RETURNING external_id AS id, storage_path AS "storagePath"
        """,
        [user_id, external_id],
    )
    return rows[0] if rows else None


def list_history_for_user(user_id: int) -> List[Dict[str, Any]]:
    ensure_schema_initialized()
    return db_query(
        """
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
        """,
        [user_id],
    )


def save_history_for_user(user_id: int, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    ver_json = json.dumps(data["verification"]) if data.get("verification") is not None else None
    rows = db_query(
        """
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
        """,
        [
            data["externalId"],
            user_id,
            data.get("datasetExternalId"),
            data["question"],
            data["datasetName"],
            data["dateLabel"],
            data["dateIso"],
            data["status"],
            data["category"],
            data["summary"],
            json.dumps(data["messages"]),
            ver_json,
        ],
    )
    return rows[0] if rows else None


def delete_history_item_for_user(user_id: int, external_id: str) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    rows = db_query(
        """
        DELETE FROM analysis_history
        WHERE user_id = $1 AND external_id = $2
        RETURNING external_id AS id
        """,
        [user_id, external_id],
    )
    return rows[0] if rows else None


def clear_history_for_user(user_id: int) -> None:
    ensure_schema_initialized()
    db_query("DELETE FROM analysis_history WHERE user_id = $1", [user_id])


def list_reports_for_user(user_id: int) -> List[Dict[str, Any]]:
    ensure_schema_initialized()
    return db_query(
        """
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
        """,
        [user_id],
    )


def save_report_for_user(user_id: int, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    rows = db_query(
        """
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
        """,
        [
            data["externalId"],
            user_id,
            data["title"],
            data["datasetName"],
            data["status"],
            data["description"],
            data["generatedLabel"],
            data["generatedIso"],
            data["fileSizeLabel"],
            data["accent"],
            data["executiveSummary"],
            json.dumps(data["highlights"]),
            json.dumps(data["keyFindings"]),
            json.dumps(data["recommendations"]),
            data["methodology"],
        ],
    )
    return rows[0] if rows else None


def delete_report_for_user(user_id: int, external_id: str) -> Optional[Dict[str, Any]]:
    ensure_schema_initialized()
    rows = db_query(
        """
        DELETE FROM reports
        WHERE user_id = $1 AND external_id = $2
        RETURNING external_id AS id
        """,
        [user_id, external_id],
    )
    return rows[0] if rows else None
