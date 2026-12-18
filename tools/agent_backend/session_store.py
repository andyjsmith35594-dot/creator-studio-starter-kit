"""SQLite-backed persistent session & run store for the Black Flag Agent Backend.

Stores high-level session metadata, message turns, streamed tool/status logs,
and links each session to its Google Antigravity SDK `conversation_id` so any
session can be resumed across app restarts from either Studio or Teleprompter.
"""
from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parent
DEFAULT_DB_PATH = BACKEND_DIR / "sessions.db"
SDK_SESSIONS_DIR = BACKEND_DIR / "sdk_sessions"


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class SessionStore:
    """Thread-safe SQLite store for persistent agent sessions and turns."""

    def __init__(self, db_path: Path = DEFAULT_DB_PATH) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        SDK_SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    conversation_id TEXT DEFAULT '',
                    project_slug TEXT DEFAULT '',
                    app_source TEXT DEFAULT 'studio',
                    action TEXT DEFAULT 'chat',
                    title TEXT NOT NULL,
                    status TEXT DEFAULT 'idle',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    metadata_json TEXT DEFAULT '{}'
                );

                CREATE TABLE IF NOT EXISTS messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    action TEXT DEFAULT '',
                    content TEXT NOT NULL,
                    tool_events_json TEXT DEFAULT '[]',
                    status TEXT DEFAULT 'completed',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS quota_usage (
                    day_local TEXT PRIMARY KEY,
                    api_calls INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);
                CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_slug);
                CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, id ASC);
                """
            )

    def create_session(
        self,
        *,
        title: str,
        action: str = "chat",
        project_slug: str = "",
        app_source: str = "studio",
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        session_id = uuid.uuid4().hex[:12]
        now = _utc_now()
        meta_json = json.dumps(metadata or {})
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO sessions (
                    id, conversation_id, project_slug, app_source, action,
                    title, status, created_at, updated_at, metadata_json
                ) VALUES (?, '', ?, ?, ?, ?, 'running', ?, ?, ?)
                """,
                (session_id, project_slug, app_source, action, title, now, now, meta_json),
            )
        return self.get_session(session_id) or {}

    def update_session(
        self,
        session_id: str,
        *,
        conversation_id: str | None = None,
        status: str | None = None,
        title: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        fields: list[str] = ["updated_at = ?"]
        values: list[Any] = [_utc_now()]
        if conversation_id is not None:
            fields.append("conversation_id = ?")
            values.append(conversation_id)
        if status is not None:
            fields.append("status = ?")
            values.append(status)
        if title is not None:
            fields.append("title = ?")
            values.append(title)
        if metadata is not None:
            fields.append("metadata_json = ?")
            values.append(json.dumps(metadata))
        values.append(session_id)

        with self._lock, self._connect() as conn:
            conn.execute(
                f"UPDATE sessions SET {', '.join(fields)} WHERE id = ?",
                values,
            )

    def add_message(
        self,
        session_id: str,
        *,
        role: str,
        content: str,
        action: str = "",
        tool_events: list[dict[str, Any]] | None = None,
        status: str = "completed",
    ) -> int:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO messages (
                    session_id, role, action, content, tool_events_json, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    role,
                    action,
                    content,
                    json.dumps(tool_events or []),
                    status,
                    now,
                ),
            )
            conn.execute(
                "UPDATE sessions SET updated_at = ? WHERE id = ?",
                (now, session_id),
            )
            return int(cur.lastrowid or 0)

    def list_sessions(
        self,
        *,
        project_slug: str | None = None,
        app_source: str | None = None,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if project_slug:
            clauses.append("s.project_slug = ?")
            params.append(project_slug)
        if app_source:
            clauses.append("s.app_source = ?")
            params.append(app_source)

        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(max(1, min(limit, 200)))

        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT s.*,
                       (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count,
                       (SELECT content FROM messages m
                        WHERE m.session_id = s.id AND m.role = 'assistant'
                        ORDER BY m.id DESC LIMIT 1) AS last_assistant_preview
                FROM sessions s
                {where}
                ORDER BY s.updated_at DESC
                LIMIT ?
                """,
                params,
            ).fetchall()

        results = []
        for r in rows:
            item = dict(r)
            try:
                item["metadata"] = json.loads(item.pop("metadata_json") or "{}")
            except Exception:
                item["metadata"] = {}
            preview = item.get("last_assistant_preview") or ""
            item["last_assistant_preview"] = preview[:220]
            results.append(item)
        return results

    def get_session(self, session_id: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM sessions WHERE id = ?", (session_id,)
            ).fetchone()
            if not row:
                return None
            msgs = conn.execute(
                "SELECT * FROM messages WHERE session_id = ? ORDER BY id ASC",
                (session_id,),
            ).fetchall()

        session = dict(row)
        try:
            session["metadata"] = json.loads(session.pop("metadata_json") or "{}")
        except Exception:
            session["metadata"] = {}

        formatted_msgs = []
        for m in msgs:
            d = dict(m)
            try:
                d["tool_events"] = json.loads(d.pop("tool_events_json") or "[]")
            except Exception:
                d["tool_events"] = []
            formatted_msgs.append(d)
        session["messages"] = formatted_msgs
        return session

    def delete_session(self, session_id: str) -> bool:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM messages WHERE session_id = ?", (session_id,))
            cur = conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            return cur.rowcount > 0

    def get_quota_status(self, daily_limit: int = 20) -> dict[str, Any]:
        day = datetime.now().strftime("%Y-%m-%d")
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT api_calls FROM quota_usage WHERE day_local = ?",
                (day,),
            ).fetchone()
        used = int(row["api_calls"]) if row else 0
        return {
            "day": day,
            "used": used,
            "limit": daily_limit,
            "remaining": max(0, daily_limit - used),
            "exhausted": used >= daily_limit,
        }

    def increment_quota(self, calls: int = 1, daily_limit: int = 20) -> dict[str, Any]:
        day = datetime.now().strftime("%Y-%m-%d")
        now = _utc_now()
        delta = max(0, int(calls))
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO quota_usage (day_local, api_calls, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(day_local) DO UPDATE SET
                    api_calls = quota_usage.api_calls + excluded.api_calls,
                    updated_at = excluded.updated_at
                """,
                (day, delta, now),
            )
            row = conn.execute(
                "SELECT api_calls FROM quota_usage WHERE day_local = ?",
                (day,),
            ).fetchone()
        used = int(row["api_calls"]) if row else delta
        return {
            "day": day,
            "used": used,
            "limit": daily_limit,
            "remaining": max(0, daily_limit - used),
            "exhausted": used >= daily_limit,
        }
