#!/usr/bin/env python3
"""Zero-dependency CLI tool to reset a LifeCurriculum user's 4-digit PIN.

Usage:
  python3 scripts/reset_pin.py --user "Mom"
  python3 scripts/reset_pin.py --user "Mom" --pin 1234
  python3 scripts/reset_pin.py --user "Mom" --db /app/data/lifecurriculum.db
"""

from __future__ import annotations

import argparse
import getpass
import sys
from pathlib import Path
from typing import Optional, Sequence

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from lc_engine import auth, db  # noqa: E402


def reset_user_pin_cli(
    user_name: str,
    new_pin: str,
    db_path: Optional[Path] = None,
) -> str:
    """Reset a user's PIN, clear rate-limit lockout, and revoke active sessions."""
    cleaned_name = " ".join(str(user_name or "").strip().split())
    if not cleaned_name:
        raise auth.ValidationError("User name is required.")

    clean_pin = auth.validate_pin(new_pin)

    target_db = Path(db_path) if db_path is not None else db.get_db_path()
    if str(target_db) != ":memory:" and not target_db.is_file():
        raise FileNotFoundError(f"Database file not found: {target_db}")

    pin_hash, pin_salt = auth.hash_pin(clean_pin)

    conn = db.init_db(db.get_connection(target_db))
    try:
        with db.DB_LOCK:
            row = conn.execute(
                "SELECT id, name, role, archived_at FROM users WHERE name = ? COLLATE NOCASE",
                (cleaned_name,),
            ).fetchone()
            if row is None:
                raise auth.NotFoundError(f"No user found matching '{cleaned_name}'.")
            user_id = int(row["id"])
            display_name = str(row["name"])
            with conn:
                conn.execute(
                    "UPDATE users SET pin_hash = ?, pin_salt = ? WHERE id = ?",
                    (pin_hash, pin_salt, user_id),
                )
                conn.execute("DELETE FROM pin_rate_limits WHERE user_id = ?", (user_id,))
                conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        return display_name
    finally:
        conn.close()


def _prompt_pin() -> str:
    pin1 = getpass.getpass("New 4-digit PIN: ").strip()
    auth.validate_pin(pin1)
    pin2 = getpass.getpass("Confirm 4-digit PIN: ").strip()
    if pin1 != pin2:
        raise auth.ValidationError("PINs do not match.")
    return pin1


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Reset a LifeCurriculum user's 4-digit PIN, clear lockouts, and revoke active sessions."
    )
    parser.add_argument(
        "--user",
        required=True,
        help="User display name (case-insensitive).",
    )
    parser.add_argument(
        "--pin",
        default=None,
        help="New 4-digit PIN (omit to enter interactively without echo).",
    )
    parser.add_argument(
        "--db",
        default=None,
        help=f"Path to SQLite database (default: LC_DB_PATH or {db.DEFAULT_DB_PATH}).",
    )
    args = parser.parse_args(argv)

    try:
        pin_val = args.pin if args.pin is not None else _prompt_pin()
        target_db = Path(args.db) if args.db else None
        display_name = reset_user_pin_cli(args.user, pin_val, db_path=target_db)
    except (auth.AppError, FileNotFoundError, KeyboardInterrupt, EOFError) as exc:
        msg = str(exc) or "Cancelled."
        print(f"Error: {msg}", file=sys.stderr)
        return 1

    print(f"PIN updated for '{display_name}'. Rate-limit lockout cleared and active sessions revoked.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
