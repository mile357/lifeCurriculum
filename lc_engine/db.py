"""SQLite database initialization, WAL configuration, and concurrency lock."""

from __future__ import annotations

import os
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, Union

DB_LOCK = threading.RLock()

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = ROOT_DIR / "data" / "lifecurriculum.db"

SCHEMA_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      role TEXT NOT NULL CHECK(role IN ('admin', 'learner')),
      pin_hash TEXT NOT NULL,
      pin_salt TEXT NOT NULL,
      theme_id TEXT DEFAULT 'atlas',
      theme_mode TEXT DEFAULT 'dark',
      accent_color TEXT DEFAULT '#1F8A88',
      celebrations_json TEXT DEFAULT NULL,
      archived_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS pin_rate_limits (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      failures INTEGER NOT NULL DEFAULT 0,
      locked_until REAL NOT NULL DEFAULT 0
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS revocation_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mode TEXT NOT NULL CHECK(mode IN ('single', 'pair')),
      target_approver_a INTEGER NOT NULL REFERENCES users(id),
      target_approver_b INTEGER REFERENCES users(id),
      skill_id TEXT,
      since_ts TEXT,
      until_ts TEXT,
      reason TEXT NOT NULL DEFAULT '',
      created_by_admin_id INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      undone_at TEXT,
      undone_by_admin_id INTEGER REFERENCES users(id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS endorsements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      learner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      skill_id TEXT NOT NULL,
      level_x2 INTEGER NOT NULL CHECK(level_x2 BETWEEN 1 AND 8),
      approver_id INTEGER NOT NULL REFERENCES users(id),
      approver_was_admin INTEGER NOT NULL CHECK(approver_was_admin IN (0, 1)),
      created_at TEXT NOT NULL,
      revoked_by_batch_id INTEGER REFERENCES revocation_batches(id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS active_skills (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      skill_id TEXT NOT NULL,
      pinned_at TEXT NOT NULL,
      PRIMARY KEY (user_id, skill_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS placement_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      learner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      domain_id TEXT NOT NULL,
      proposals_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'reviewed')),
      created_at TEXT NOT NULL,
      reviewed_by_admin_id INTEGER REFERENCES users(id),
      reviewed_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS curriculum_overrides (
      entity_type TEXT NOT NULL CHECK(entity_type IN ('domain', 'skill')),
      entity_id TEXT NOT NULL,
      pack_id TEXT NOT NULL,
      disabled INTEGER NOT NULL DEFAULT 0,
      override_json TEXT,
      base_hash TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS pack_sources (
      pack_id TEXT PRIMARY KEY,
      repo_url TEXT NOT NULL,
      branch TEXT NOT NULL DEFAULT 'main',
      subpath TEXT NOT NULL DEFAULT '',
      last_synced_at TEXT,
      last_commit_sha TEXT,
      file_hashes_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS pack_settings (
      pack_id TEXT PRIMARY KEY,
      disabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS user_tree_preferences (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tree_id TEXT NOT NULL,
      visible INTEGER NOT NULL CHECK(visible IN (0, 1)),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, tree_id)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)",
    "CREATE INDEX IF NOT EXISTS idx_endorsements_learner_skill ON endorsements(learner_id, skill_id)",
    "CREATE INDEX IF NOT EXISTS idx_endorsements_approver ON endorsements(approver_id)",
    "CREATE INDEX IF NOT EXISTS idx_endorsements_batch ON endorsements(revoked_by_batch_id)",
    "CREATE INDEX IF NOT EXISTS idx_endorsements_skill ON endorsements(skill_id)",
    "CREATE INDEX IF NOT EXISTS idx_placements_status ON placement_submissions(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_placements_learner ON placement_submissions(learner_id)",
    "CREATE INDEX IF NOT EXISTS idx_user_tree_prefs_user ON user_tree_preferences(user_id)",
]


def utc_now_iso() -> str:
    """Return current UTC timestamp in sortable ISO-8601 format."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def get_db_path() -> Path:
    """Return configured SQLite database path, honoring LC_DB_PATH."""
    env_path = os.environ.get("LC_DB_PATH", "").strip()
    if env_path:
        return Path(env_path)
    return DEFAULT_DB_PATH


def get_connection(db_path: Optional[Union[str, Path]] = None) -> sqlite3.Connection:
    """Open a SQLite connection configured with WAL mode and foreign keys."""
    path_str = str(db_path) if db_path is not None else str(get_db_path())
    if path_str != ":memory:" and not path_str.startswith("file:"):
        Path(path_str).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path_str, check_same_thread=False, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    return conn


def init_db(
    conn: Optional[sqlite3.Connection] = None,
    db_path: Optional[Union[str, Path]] = None,
) -> sqlite3.Connection:
    """Create all tables and indexes if absent, returning the active connection."""
    target = conn if conn is not None else get_connection(db_path)
    with DB_LOCK:
        with target:
            for stmt in SCHEMA_STATEMENTS:
                target.execute(stmt)
            cols = {
                row["name"]
                for row in target.execute("PRAGMA table_info(users)").fetchall()
            }
            if "celebrations_json" not in cols:
                target.execute("ALTER TABLE users ADD COLUMN celebrations_json TEXT DEFAULT NULL")
            if "archived_at" not in cols:
                target.execute("ALTER TABLE users ADD COLUMN archived_at TEXT DEFAULT NULL")
            # One-time cleanup of any legacy duplicate pending placement rows per (learner_id, domain_id).
            target.execute(
                """
                DELETE FROM placement_submissions
                WHERE status = 'pending'
                  AND id NOT IN (
                      SELECT MAX(id)
                      FROM placement_submissions
                      WHERE status = 'pending'
                      GROUP BY learner_id, domain_id
                  )
                """
            )
    return target
