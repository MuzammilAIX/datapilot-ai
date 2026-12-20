"""PostgreSQL database driver for DataPilot AI.

Uses `psycopg` when available in standard Python deployments, and includes a
built-in pure-Python PostgreSQL v3 Extended Query Protocol client (with
SCRAM-SHA-256 authentication over Unix sockets or TCP) so database queries run
natively in zero-dependency Python 3.11 runtimes as well.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import socket
import ssl
import struct
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

try:
    import psycopg  # type: ignore
except ImportError:  # pragma: no cover - optional external driver
    psycopg = None


def is_sql_configured() -> bool:
    return bool(
        (os.getenv("SQL_HOST") or "").strip()
        and (os.getenv("SQL_USER") or "").strip()
        and (os.getenv("SQL_PASSWORD") or "").strip()
        and (os.getenv("SQL_DB_NAME") or "").strip()
    )


def _recv_exact(sock: socket.socket, n: int) -> bytes:
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("PostgreSQL connection closed unexpectedly.")
        buf.extend(chunk)
    return bytes(buf)


def _read_pg_message(sock: socket.socket) -> Tuple[str, bytes]:
    header = _recv_exact(sock, 5)
    msg_type = chr(header[0])
    length = struct.unpack("!I", header[1:5])[0]
    payload = _recv_exact(sock, length - 4) if length > 4 else b""
    return msg_type, payload


def _parse_error_payload(payload: bytes) -> str:
    fields: Dict[str, str] = {}
    idx = 0
    while idx < len(payload):
        code = chr(payload[idx])
        idx += 1
        if code == "\x00":
            break
        end = payload.find(b"\x00", idx)
        if end == -1:
            break
        fields[code] = payload[idx:end].decode("utf-8", errors="replace")
        idx = end + 1
    msg = fields.get("M") or "PostgreSQL server error."
    detail = fields.get("D")
    return f"{msg} ({detail})" if detail else msg


def _send_pg_message(sock: socket.socket, msg_type: str, payload: bytes) -> None:
    packet = msg_type.encode("ascii") + struct.pack("!I", len(payload) + 4) + payload
    sock.sendall(packet)


def _xor_bytes(a: bytes, b: bytes) -> bytes:
    return bytes(x ^ y for x, y in zip(a, b))


def _decode_pg_value(raw: Optional[bytes], oid: int) -> Any:
    if raw is None:
        return None
    text = raw.decode("utf-8", errors="replace")
    if oid == 16:  # bool
        return text.lower() in ("t", "true", "1")
    if oid in (20, 21, 23):  # int8, int2, int4
        try:
            return int(text)
        except ValueError:
            return text
    if oid in (700, 701, 1700):  # float4, float8, numeric
        try:
            return float(text)
        except ValueError:
            return text
    if oid in (114, 3802):  # json, jsonb
        try:
            return json.loads(text)
        except json.JSONDecodeError:
            return text
    if oid in (1114, 1184):  # timestamp, timestamptz
        cleaned = text.replace(" ", "T")
        if cleaned.endswith("+00"):
            cleaned += ":00"
        elif len(cleaned) >= 3 and cleaned[-3] in ("+", "-") and cleaned[-2:].isdigit():
            cleaned += ":00"
        try:
            dt = datetime.fromisoformat(cleaned)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt
        except ValueError:
            return text
    return text


def _encode_pg_param(val: Any) -> Optional[bytes]:
    if val is None:
        return None
    if isinstance(val, bool):
        return b"true" if val else b"false"
    if isinstance(val, (int, float)):
        return str(val).encode("utf-8")
    if isinstance(val, datetime):
        dt = val if val.tzinfo else val.replace(tzinfo=timezone.utc)
        return dt.isoformat().encode("utf-8")
    if isinstance(val, (dict, list)):
        return json.dumps(val).encode("utf-8")
    return str(val).encode("utf-8")


class PurePgConnection:
    """Minimal pure-Python PostgreSQL v3 connection with parameterized queries."""

    def __init__(
        self,
        host: str,
        user: str,
        password: str,
        database: str,
        port: int = 5432,
        timeout: float = 15.0,
    ) -> None:
        self.host = host
        self.user = user
        self.password = password
        self.database = database
        self.port = port
        self.timeout = timeout
        self.sock: Optional[socket.socket] = None
        self._connect()

    def _connect(self) -> None:
        if self.host.startswith("/"):
            sock_path = (
                self.host
                if (os.path.exists(self.host) and not os.path.isdir(self.host))
                else os.path.join(self.host, f".s.PGSQL.{self.port}")
            )
            sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            sock.settimeout(self.timeout)
            sock.connect(sock_path)
        else:
            sock = socket.create_connection((self.host, self.port), timeout=self.timeout)
            sock.settimeout(self.timeout)
            ssl_mode = (os.getenv("PGSSLMODE") or "").strip().lower()
            if ssl_mode in ("require", "verify-ca", "verify-full", "prefer"):
                sock.sendall(struct.pack("!II", 8, 80877103))
                reply = _recv_exact(sock, 1)
                if reply == b"S":
                    ctx = ssl.create_default_context()
                    if ssl_mode in ("require", "prefer"):
                        ctx.check_hostname = False
                        ctx.verify_mode = ssl.CERT_NONE
                    sock = ctx.wrap_socket(sock, server_hostname=self.host)

        self.sock = sock
        body = (
            struct.pack("!I", 196608)
            + b"user\x00"
            + self.user.encode("utf-8")
            + b"\x00database\x00"
            + self.database.encode("utf-8")
            + b"\x00client_encoding\x00UTF8\x00DateStyle\x00ISO, MDY\x00\x00"
        )
        sock.sendall(struct.pack("!I", len(body) + 4) + body)
        self._authenticate()

    def _authenticate(self) -> None:
        assert self.sock is not None
        scram_state: Dict[str, Any] = {}

        while True:
            msg_type, payload = _read_pg_message(self.sock)
            if msg_type == "E":
                raise RuntimeError(_parse_error_payload(payload))
            if msg_type == "R":
                auth_code = struct.unpack("!I", payload[:4])[0]
                if auth_code == 0:
                    continue
                if auth_code == 3:  # cleartext
                    _send_pg_message(self.sock, "p", self.password.encode("utf-8") + b"\x00")
                elif auth_code == 5:  # md5
                    salt = payload[4:8]
                    inner = hashlib.md5(
                        (self.password + self.user).encode("utf-8")
                    ).hexdigest()
                    digest = (
                        "md5"
                        + hashlib.md5(inner.encode("ascii") + salt).hexdigest()
                    )
                    _send_pg_message(self.sock, "p", digest.encode("ascii") + b"\x00")
                elif auth_code == 10:  # SASL
                    mechs = payload[4:].split(b"\x00")
                    if b"SCRAM-SHA-256" not in mechs:
                        raise RuntimeError("PostgreSQL requires an unsupported SASL mechanism.")
                    client_nonce = base64.b64encode(secrets.token_bytes(18)).decode("ascii")
                    client_first_bare = f"n=,r={client_nonce}"
                    client_first = f"n,,{client_first_bare}".encode("utf-8")
                    scram_state["nonce"] = client_nonce
                    scram_state["client_first_bare"] = client_first_bare
                    sasl_init = (
                        b"SCRAM-SHA-256\x00"
                        + struct.pack("!I", len(client_first))
                        + client_first
                    )
                    _send_pg_message(self.sock, "p", sasl_init)
                elif auth_code == 11:  # SASLContinue
                    server_first = payload[4:].decode("utf-8")
                    parts = dict(item.split("=", 1) for item in server_first.split(",") if "=" in item)
                    server_nonce = parts["r"]
                    if not server_nonce.startswith(scram_state["nonce"]):
                        raise RuntimeError("SCRAM-SHA-256 server nonce mismatch.")
                    salt = base64.b64decode(parts["s"])
                    iterations = int(parts["i"])

                    salted_password = hashlib.pbkdf2_hmac(
                        "sha256",
                        self.password.encode("utf-8"),
                        salt,
                        iterations,
                        dklen=32,
                    )
                    client_key = hmac.new(salted_password, b"Client Key", hashlib.sha256).digest()
                    stored_key = hashlib.sha256(client_key).digest()
                    server_key = hmac.new(salted_password, b"Server Key", hashlib.sha256).digest()

                    client_final_without_proof = f"c=biws,r={server_nonce}"
                    auth_message = (
                        f"{scram_state['client_first_bare']},{server_first},{client_final_without_proof}"
                    ).encode("utf-8")
                    client_signature = hmac.new(stored_key, auth_message, hashlib.sha256).digest()
                    client_proof = base64.b64encode(_xor_bytes(client_key, client_signature)).decode("ascii")
                    expected_server_sig = base64.b64encode(
                        hmac.new(server_key, auth_message, hashlib.sha256).digest()
                    ).decode("ascii")
                    scram_state["expected_server_sig"] = expected_server_sig

                    client_final = f"{client_final_without_proof},p={client_proof}".encode("utf-8")
                    _send_pg_message(self.sock, "p", client_final)
                elif auth_code == 12:  # SASLFinal
                    server_final = payload[4:].decode("utf-8")
                    parts = dict(item.split("=", 1) for item in server_final.split(",") if "=" in item)
                    if not hmac.compare_digest(
                        parts.get("v", ""), scram_state.get("expected_server_sig", "")
                    ):
                        raise RuntimeError("SCRAM-SHA-256 server signature verification failed.")
                else:
                    raise RuntimeError(f"Unsupported PostgreSQL auth code: {auth_code}")
            elif msg_type == "Z":  # ReadyForQuery
                return
            # Ignore ParameterStatus ('S'), BackendKeyData ('K'), NoticeResponse ('N')

    def execute(
        self, sql_query: str, params: Sequence[Any] = ()
    ) -> List[Dict[str, Any]]:
        assert self.sock is not None

        # Extended query protocol: Parse -> Bind -> Describe(Portal) -> Execute -> Sync
        parse_payload = (
            b"\x00"  # unnamed prepared statement
            + sql_query.encode("utf-8")
            + b"\x00"
            + struct.pack("!H", 0)  # infer parameter OIDs
        )
        _send_pg_message(self.sock, "P", parse_payload)

        encoded_params = [_encode_pg_param(p) for p in params]
        bind_parts = [
            b"\x00\x00",  # unnamed portal, unnamed statement
            struct.pack("!H", 0),  # all parameters text format
            struct.pack("!H", len(encoded_params)),
        ]
        for ep in encoded_params:
            if ep is None:
                bind_parts.append(struct.pack("!i", -1))
            else:
                bind_parts.append(struct.pack("!i", len(ep)) + ep)
        bind_parts.append(struct.pack("!H", 0))  # all result columns text format
        _send_pg_message(self.sock, "B", b"".join(bind_parts))

        _send_pg_message(self.sock, "D", b"P\x00")
        _send_pg_message(self.sock, "E", b"\x00" + struct.pack("!I", 0))
        _send_pg_message(self.sock, "S", b"")

        columns: List[Tuple[str, int]] = []
        rows: List[Dict[str, Any]] = []
        err_msg: Optional[str] = None

        while True:
            msg_type, payload = _read_pg_message(self.sock)
            if msg_type in ("1", "2", "3", "n"):  # ParseComplete, BindComplete, CloseComplete, NoData
                continue
            if msg_type == "T":  # RowDescription
                col_count = struct.unpack("!H", payload[:2])[0]
                idx = 2
                columns = []
                for _ in range(col_count):
                    end = payload.find(b"\x00", idx)
                    col_name = payload[idx:end].decode("utf-8")
                    idx = end + 1
                    # table_oid(4), col_attr(2), type_oid(4), type_size(2), type_mod(4), format(2)
                    _, _, type_oid, _, _, _ = struct.unpack("!IhIhih", payload[idx : idx + 18])
                    idx += 18
                    columns.append((col_name, type_oid))
            elif msg_type == "D":  # DataRow
                col_count = struct.unpack("!H", payload[:2])[0]
                idx = 2
                row: Dict[str, Any] = {}
                for col_idx in range(col_count):
                    val_len = struct.unpack("!i", payload[idx : idx + 4])[0]
                    idx += 4
                    col_name, type_oid = columns[col_idx]
                    if val_len == -1:
                        row[col_name] = None
                    else:
                        raw_val = payload[idx : idx + val_len]
                        idx += val_len
                        row[col_name] = _decode_pg_value(raw_val, type_oid)
                rows.append(row)
            elif msg_type == "C":  # CommandComplete
                continue
            elif msg_type == "E":
                err_msg = _parse_error_payload(payload)
            elif msg_type == "Z":
                if err_msg:
                    raise RuntimeError(err_msg)
                return rows

    def close(self) -> None:
        if self.sock is not None:
            try:
                _send_pg_message(self.sock, "X", b"")
            except Exception:
                pass
            try:
                self.sock.close()
            finally:
                self.sock = None


class _PsycopgAdapter:
    """Adapter wrapping psycopg3 connection when installed."""

    def __init__(self, conn: Any) -> None:
        self.conn = conn

    def execute(
        self, sql_query: str, params: Sequence[Any] = ()
    ) -> List[Dict[str, Any]]:
        # Convert $1, $2... placeholders to %s positional placeholders for psycopg
        import re

        converted = sql_query
        ordered_params: List[Any] = []
        if params:
            matches = list(re.finditer(r"\$(\d+)", sql_query))
            if matches:
                pieces: List[str] = []
                last = 0
                for m in matches:
                    idx = int(m.group(1)) - 1
                    pieces.append(sql_query[last : m.start()])
                    pieces.append("%s")
                    ordered_params.append(params[idx])
                    last = m.end()
                pieces.append(sql_query[last:])
                converted = "".join(pieces)

        with self.conn.cursor() as cur:
            cur.execute(converted, ordered_params or None)
            if cur.description is None:
                return []
            col_names = [desc[0] for desc in cur.description]
            return [dict(zip(col_names, row)) for row in cur.fetchall()]

    def close(self) -> None:
        self.conn.close()


def open_pg_connection(admin: bool = False):
    host = (os.getenv("SQL_HOST") or "").strip()
    user = (
        (os.getenv("SQL_ADMIN_USER") or os.getenv("SQL_USER") or "").strip()
        if admin
        else (os.getenv("SQL_USER") or "").strip()
    )
    password = (
        (os.getenv("SQL_ADMIN_PASSWORD") or os.getenv("SQL_PASSWORD") or "").strip()
        if admin
        else (os.getenv("SQL_PASSWORD") or "").strip()
    )
    database = (os.getenv("SQL_DB_NAME") or "").strip()
    port_raw = (os.getenv("SQL_PORT") or "5432").strip()
    port = int(port_raw) if port_raw.isdigit() else 5432

    if not (host and user and password and database):
        raise RuntimeError("PostgreSQL connection environment variables are not configured.")

    if psycopg is not None:
        conn = psycopg.connect(
            host=host,
            port=port,
            user=user,
            password=password,
            dbname=database,
            autocommit=True,
            connect_timeout=15,
        )
        return _PsycopgAdapter(conn)

    return PurePgConnection(
        host=host,
        user=user,
        password=password,
        database=database,
        port=port,
        timeout=15.0,
    )


def db_query(sql_query: str, params: Sequence[Any] = ()) -> List[Dict[str, Any]]:
    conn = open_pg_connection(admin=False)
    try:
        return conn.execute(sql_query, params)
    finally:
        conn.close()


@contextmanager
def db_transaction(admin: bool = False):
    conn = open_pg_connection(admin=admin)
    try:
        conn.execute("BEGIN")
        yield conn
        conn.execute("COMMIT")
    except Exception:
        try:
            conn.execute("ROLLBACK")
        except Exception:
            pass
        raise
    finally:
        conn.close()
