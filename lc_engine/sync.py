"""3-way GitHub pack sync engine with offline fetcher injection and atomic apply."""

from __future__ import annotations

import copy
import json
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional, Union

from lc_engine.packs import compute_content_hash, get_packs_dir

try:
    from lc_engine.db import DB_LOCK
except ImportError:
    DB_LOCK = threading.RLock()

_SYNC_LOCK = threading.Lock()
_SYNC_SESSIONS: dict[str, dict[str, Any]] = {}
_SESSION_TTL_SECONDS = 3600
_MAX_SYNC_SESSIONS = 16

MAX_ZIP_BYTES = 25 * 1024 * 1024
MAX_EXTRACTED_BYTES = 50 * 1024 * 1024
MAX_ENTRY_BYTES = 5 * 1024 * 1024
MAX_ZIP_ENTRIES = 5000

_PACK_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
_GITHUB_URL_RE = re.compile(
    r"^https?://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?(?:/tree/([^/?#]+)(?:/([^?#]*))?)?/?$"
)
_SHORTHAND_RE = re.compile(r"^([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)$")


def _validate_pack_id(pack_id: Any) -> str:
    pid = str(pack_id or "").strip()
    if not _PACK_ID_RE.fullmatch(pid):
        raise ValueError(
            f"Invalid pack_id {pack_id!r}. Must start with an alphanumeric character and contain only letters, digits, '_' or '-'."
        )
    return pid


def _resolve_contained(root: Path, *parts: str) -> Path:
    """Resolve root / parts and verify the result remains strictly inside root."""
    root_resolved = root.resolve()
    for part in parts:
        if "\x00" in part:
            raise ValueError("Invalid null byte in path.")
    target = root_resolved.joinpath(*parts).resolve()
    try:
        target.relative_to(root_resolved)
    except ValueError as exc:
        raise ValueError(f"Unsafe path escapes base directory: {'/'.join(parts)!r}") from exc
    return target


def _copy_bounded(src: Any, dst: Any, max_bytes: int, label: str) -> int:
    total = 0
    while True:
        chunk = src.read(65536)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise ValueError(f"{label} exceeds safety limit of {max_bytes} bytes.")
        dst.write(chunk)
    return total


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(f".{path.name}.tmp.{os.getpid()}.{threading.get_ident()}")
    try:
        with tmp_path.open("w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
        os.replace(tmp_path, path)
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def _read_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def _prune_expired_sessions() -> None:
    now = time.time()
    expired = [
        tok
        for tok, sess in _SYNC_SESSIONS.items()
        if now - sess.get("created_epoch", now) > _SESSION_TTL_SECONDS
    ]
    for tok in expired:
        sess = _SYNC_SESSIONS.pop(tok, None)
        if sess and sess.get("owns_staging_dir") and sess.get("staging_dir"):
            shutil.rmtree(sess["staging_dir"], ignore_errors=True)


def list_pack_sources(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """Return all configured pack_sources ordered by pack_id."""
    with DB_LOCK:
        rows = conn.execute(
            """
            SELECT pack_id, repo_url, branch, subpath, last_synced_at, last_commit_sha, file_hashes_json
            FROM pack_sources
            ORDER BY pack_id
            """
        ).fetchall()
    out: list[dict[str, Any]] = []
    for row in rows:
        raw_hashes = row[6] or "{}"
        try:
            hashes = json.loads(raw_hashes)
            if not isinstance(hashes, dict):
                hashes = {}
        except Exception:
            hashes = {}
        out.append(
            {
                "pack_id": row[0],
                "repo_url": row[1],
                "branch": row[2],
                "subpath": row[3],
                "last_synced_at": row[4],
                "last_commit_sha": row[5],
                "file_hashes": hashes,
            }
        )
    return out


def save_pack_source(
    conn: sqlite3.Connection,
    pack_id: str,
    repo_url: str,
    branch: str = "main",
    subpath: str = "",
) -> dict[str, Any]:
    """Create or update a GitHub source configuration for a pack."""
    pid = _validate_pack_id(pack_id)
    url = str(repo_url or "").strip()
    br = str(branch or "main").strip() or "main"
    sub = str(subpath or "").strip().strip("/")
    if not url:
        raise ValueError("repo_url is required.")

    with DB_LOCK:
        with conn:
            conn.execute(
                """
                INSERT INTO pack_sources (pack_id, repo_url, branch, subpath, file_hashes_json)
                VALUES (?, ?, ?, ?, '{}')
                ON CONFLICT(pack_id) DO UPDATE SET
                    repo_url = excluded.repo_url,
                    branch = excluded.branch,
                    subpath = excluded.subpath
                """,
                (pid, url, br, sub),
            )
        cur = conn.execute(
            """
            SELECT pack_id, repo_url, branch, subpath, last_synced_at, last_commit_sha, file_hashes_json
            FROM pack_sources
            WHERE pack_id = ?
            """,
            (pid,),
        )
        row = cur.fetchone()

    hashes = json.loads(row[6] or "{}") if row and row[6] else {}
    return {
        "pack_id": row[0],
        "repo_url": row[1],
        "branch": row[2],
        "subpath": row[3],
        "last_synced_at": row[4],
        "last_commit_sha": row[5],
        "file_hashes": hashes,
    }


def _parse_github_repo(repo_url: str, branch: str, subpath: str) -> tuple[str, str, str, str]:
    url = repo_url.strip()
    m = _GITHUB_URL_RE.match(url)
    if m:
        owner, repo, url_branch, url_subpath = m.groups()
        if owner in (".", "..") or repo in (".", ".."):
            raise ValueError(f"Unsupported GitHub repository URL: {repo_url!r}.")
        effective_branch = branch or url_branch or "main"
        effective_subpath = (subpath or url_subpath or "").strip("/")
        return owner, repo, effective_branch, effective_subpath
    sh = _SHORTHAND_RE.match(url)
    if sh:
        owner, repo = sh.groups()
        if owner in (".", "..") or repo in (".", ".."):
            raise ValueError(f"Unsupported GitHub repository URL: {repo_url!r}.")
        return owner, repo, branch or "main", subpath.strip("/")
    raise ValueError(
        f"Unsupported GitHub repository URL: {repo_url!r}. Expected https://github.com/<owner>/<repo>."
    )


def _download_github_zipball(
    repo_url: str,
    branch: str,
    subpath: str,
    pack_id_hint: Optional[str] = None,
) -> tuple[Path, Path, Optional[str]]:
    """Download a GitHub zipball into a temp staging dir, returning (staging_root, pack_dir, commit_sha)."""
    owner, repo, effective_branch, effective_subpath = _parse_github_repo(repo_url, branch, subpath)
    safe_hint = _validate_pack_id(pack_id_hint) if pack_id_hint else None

    zip_url = f"https://github.com/{owner}/{repo}/archive/{urllib.parse.quote(effective_branch)}.zip"
    staging_root = Path(tempfile.mkdtemp(prefix="lc_gh_sync_"))
    zip_path = staging_root / "archive.zip"
    extract_dir = staging_root / "extracted"
    extract_dir.mkdir(parents=True, exist_ok=True)

    try:
        req = urllib.request.Request(
            zip_url,
            headers={"User-Agent": "LifeCurriculum-PackSync/1.0"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            with zip_path.open("wb") as out_fh:
                _copy_bounded(resp, out_fh, MAX_ZIP_BYTES, "Zipball download")

        commit_sha: Optional[str] = None
        extract_resolved = extract_dir.resolve()
        total_extracted = 0
        with zipfile.ZipFile(zip_path, "r") as zf:
            if zf.comment:
                comment_txt = zf.comment.decode("utf-8", errors="ignore").strip()
                if re.fullmatch(r"[0-9a-fA-F]{7,40}", comment_txt):
                    commit_sha = comment_txt
            entries = zf.infolist()
            if len(entries) > MAX_ZIP_ENTRIES:
                raise ValueError(f"Zipball exceeds maximum entry count ({MAX_ZIP_ENTRIES}).")
            for info in entries:
                if "\x00" in info.filename or info.filename.startswith(("/", "\\")):
                    raise ValueError(f"Unsafe zip entry path detected: {info.filename!r}")
                # Skip symlinks (external_attr unix symlink bit 0o120000)
                if ((info.external_attr >> 16) & 0o170000) == 0o120000:
                    continue
                target = (extract_dir / info.filename).resolve()
                if target != extract_resolved and extract_resolved not in target.parents:
                    raise ValueError(f"Unsafe zip entry path detected: {info.filename!r}")
                if info.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                else:
                    if target == extract_resolved:
                        raise ValueError(f"Unsafe zip entry path detected: {info.filename!r}")
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with zf.open(info, "r") as src, target.open("wb") as dst:
                        entry_limit = min(MAX_ENTRY_BYTES, MAX_EXTRACTED_BYTES - total_extracted)
                        total_extracted += _copy_bounded(
                            src, dst, max(0, entry_limit), f"Zip entry {info.filename!r}"
                        )

        top_entries = [p for p in extract_dir.iterdir() if p.is_dir()]
        repo_root = top_entries[0] if len(top_entries) == 1 else extract_dir

        if effective_subpath:
            pack_dir = _resolve_contained(repo_root, effective_subpath)
        elif (repo_root / "pack.json").is_file():
            pack_dir = repo_root
        elif safe_hint and (repo_root / "packs" / safe_hint / "pack.json").is_file():
            pack_dir = _resolve_contained(repo_root, "packs", safe_hint)
        else:
            pack_dir = repo_root

        if not (pack_dir / "pack.json").is_file():
            raise ValueError(
                f"Could not find pack.json in upstream repo at subpath {effective_subpath!r}."
            )
        return staging_root, pack_dir, commit_sha
    except Exception:
        shutil.rmtree(staging_root, ignore_errors=True)
        raise


def _scan_pack_directory(pack_dir: Path) -> tuple[str, dict[str, dict[str, Any]]]:
    """Scan a pack directory into rel_path -> item metadata dict."""
    pack_manifest_path = pack_dir / "pack.json"
    if not pack_manifest_path.is_file():
        raise ValueError(f"Missing pack.json in {pack_dir}")

    pack_raw = _read_json(pack_manifest_path)
    pack_id = _validate_pack_id(pack_raw.get("id") or pack_dir.name)
    items: dict[str, dict[str, Any]] = {
        "pack.json": {
            "rel_path": "pack.json",
            "entity_type": "pack",
            "entity_id": pack_id,
            "data": pack_raw,
            "hash": compute_content_hash(pack_raw),
            "name": pack_raw.get("name") or pack_id,
        }
    }

    domains_dir = pack_dir / "domains"
    if domains_dir.is_dir():
        for ddir in sorted(domains_dir.iterdir()):
            if not ddir.is_dir() or ddir.name.startswith("."):
                continue
            dfile = ddir / "domain.json"
            if dfile.is_file():
                d_raw = _read_json(dfile)
                did = str(d_raw.get("id") or ddir.name)
                rel = f"domains/{ddir.name}/domain.json"
                items[rel] = {
                    "rel_path": rel,
                    "entity_type": "domain",
                    "entity_id": did,
                    "data": d_raw,
                    "hash": compute_content_hash(d_raw),
                    "name": d_raw.get("name") or did,
                }

            qfile = ddir / "quiz.json"
            if qfile.is_file():
                q_raw = _read_json(qfile)
                qid = str(q_raw.get("domain_id") or ddir.name)
                rel = f"domains/{ddir.name}/quiz.json"
                items[rel] = {
                    "rel_path": rel,
                    "entity_type": "quiz",
                    "entity_id": qid,
                    "data": q_raw,
                    "hash": compute_content_hash(q_raw),
                    "name": q_raw.get("title") or f"{qid} Quiz",
                }

            sdir = ddir / "skills"
            if sdir.is_dir():
                for sfile in sorted(sdir.glob("*.json")):
                    if sfile.name.startswith("."):
                        continue
                    s_raw = _read_json(sfile)
                    sid = str(s_raw.get("id") or f"{ddir.name}.{sfile.stem}")
                    rel = f"domains/{ddir.name}/skills/{sfile.name}"
                    items[rel] = {
                        "rel_path": rel,
                        "entity_type": "skill",
                        "entity_id": sid,
                        "data": s_raw,
                        "hash": compute_content_hash(s_raw),
                        "name": s_raw.get("name") or sid,
                    }

    return pack_id, items


def _load_pack_overrides(conn: Optional[sqlite3.Connection]) -> dict[tuple[str, str], dict[str, Any]]:
    if conn is None:
        return {}
    try:
        with DB_LOCK:
            rows = conn.execute(
                """
                SELECT entity_type, entity_id, pack_id, disabled, override_json, base_hash
                FROM curriculum_overrides
                """
            ).fetchall()
    except sqlite3.OperationalError:
        return {}

    out: dict[tuple[str, str], dict[str, Any]] = {}
    for row in rows:
        ov_data = None
        if row[4] is not None and str(row[4]).strip():
            try:
                parsed = json.loads(row[4])
                if isinstance(parsed, dict) and parsed:
                    ov_data = parsed
            except (json.JSONDecodeError, TypeError):
                ov_data = None
        out[(row[0], row[1])] = {
            "pack_id": row[2],
            "disabled": bool(row[3]),
            "override_data": ov_data,
            "base_hash": row[5],
        }
    return out


def _effective_local_view(local_data: Optional[dict[str, Any]], ov: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    if local_data is None and (not ov or not ov.get("override_data")):
        return None
    merged = copy.deepcopy(local_data) if local_data is not None else {}
    if ov and isinstance(ov.get("override_data"), dict):
        merged.update(copy.deepcopy(ov["override_data"]))
    return merged


def check_github_sync(
    conn: sqlite3.Connection,
    pack_id: Optional[str] = None,
    repo_url: Optional[str] = None,
    branch: str = "main",
    subpath: str = "",
    packs_dir: Optional[Union[str, Path]] = None,
    fetcher: Optional[Callable[[str, str, str], Union[str, Path]]] = None,
) -> dict[str, Any]:
    """Fetch upstream pack files, run 3-way diff vs stored hashes & overrides, and stage session."""
    base_dir = get_packs_dir(packs_dir)
    stored_source: Optional[dict[str, Any]] = None
    safe_pack_id = _validate_pack_id(pack_id) if pack_id else None

    if safe_pack_id:
        with DB_LOCK:
            row = conn.execute(
                """
                SELECT pack_id, repo_url, branch, subpath, last_synced_at, last_commit_sha, file_hashes_json
                FROM pack_sources
                WHERE pack_id = ?
                """,
                (safe_pack_id,),
            ).fetchone()
        if row is not None:
            stored_source = {
                "pack_id": row[0],
                "repo_url": row[1],
                "branch": row[2],
                "subpath": row[3],
                "last_synced_at": row[4],
                "last_commit_sha": row[5],
                "file_hashes": json.loads(row[6] or "{}"),
            }

    effective_repo = (repo_url or "").strip()
    effective_branch = (branch or "").strip() or "main"
    effective_subpath = (subpath or "").strip("/")

    if not effective_repo and stored_source:
        effective_repo = stored_source["repo_url"]
        if branch == "main" and stored_source.get("branch"):
            effective_branch = stored_source["branch"]
        if not subpath and stored_source.get("subpath"):
            effective_subpath = stored_source["subpath"]

    if not effective_repo and safe_pack_id:
        manifest = _resolve_contained(base_dir, safe_pack_id, "pack.json")
        if manifest.is_file():
            m_raw = _read_json(manifest)
            effective_repo = str(m_raw.get("source_repo") or "").strip()
            effective_branch = str(m_raw.get("source_branch") or effective_branch).strip() or "main"
            effective_subpath = str(m_raw.get("source_path") or effective_subpath).strip("/")

    if not effective_repo:
        raise ValueError("No repository URL provided or configured for this pack.")

    staging_root: Optional[Path] = None
    owns_staging_dir = False
    commit_sha: Optional[str] = None

    if fetcher is not None:
        fetched = Path(fetcher(effective_repo, effective_branch, effective_subpath))
        if (fetched / "pack.json").is_file():
            upstream_pack_dir = fetched
        elif effective_subpath and (_resolve_contained(fetched, effective_subpath) / "pack.json").is_file():
            upstream_pack_dir = _resolve_contained(fetched, effective_subpath)
        elif safe_pack_id and (_resolve_contained(fetched, "packs", safe_pack_id) / "pack.json").is_file():
            upstream_pack_dir = _resolve_contained(fetched, "packs", safe_pack_id)
        else:
            raise ValueError(f"pack.json not found in fetched directory {fetched}")
    else:
        staging_root, upstream_pack_dir, commit_sha = _download_github_zipball(
            effective_repo, effective_branch, effective_subpath, pack_id_hint=safe_pack_id
        )
        owns_staging_dir = True

    try:
        upstream_pack_id, upstream_items = _scan_pack_directory(upstream_pack_dir)
        effective_pack_id = _validate_pack_id(safe_pack_id or upstream_pack_id)

        # If pack_id wasn't known beforehand, look up stored source now
        if stored_source is None:
            with DB_LOCK:
                row = conn.execute(
                    """
                    SELECT pack_id, repo_url, branch, subpath, last_synced_at, last_commit_sha, file_hashes_json
                    FROM pack_sources
                    WHERE pack_id = ?
                    """,
                    (effective_pack_id,),
                ).fetchone()
            if row is not None:
                stored_source = {
                    "pack_id": row[0],
                    "repo_url": row[1],
                    "branch": row[2],
                    "subpath": row[3],
                    "last_synced_at": row[4],
                    "last_commit_sha": row[5],
                    "file_hashes": json.loads(row[6] or "{}"),
                }

        stored_hashes: dict[str, str] = (
            dict(stored_source["file_hashes"]) if stored_source else {}
        )

        local_pack_dir = _resolve_contained(base_dir, effective_pack_id)
        if (local_pack_dir / "pack.json").is_file():
            _, local_items = _scan_pack_directory(local_pack_dir)
        else:
            local_items = {}

        overrides = _load_pack_overrides(conn)

        clean_updates: list[dict[str, Any]] = []
        modified_conflicts: list[dict[str, Any]] = []
        disabled_updates: list[dict[str, Any]] = []
        new_items: list[dict[str, Any]] = []
        removed_upstream: list[dict[str, Any]] = []

        staged_items: dict[str, dict[str, Any]] = {}

        all_paths = sorted(set(upstream_items.keys()) | set(local_items.keys()))
        for rel_path in all_paths:
            up = upstream_items.get(rel_path)
            loc = local_items.get(rel_path)

            if up is not None and loc is not None:
                etype = up["entity_type"]
                eid = up["entity_id"]
                u_hash = up["hash"]
                l_hash = loc["hash"]
                ov = overrides.get((etype, eid))
                b_hash = stored_hashes.get(rel_path)
                if b_hash is None:
                    b_hash = ov["base_hash"] if (ov and ov.get("base_hash")) else l_hash

                disk_modified = l_hash != b_hash
                is_disabled = bool(ov and ov["disabled"])
                has_override = bool(ov and ov.get("override_data") is not None)
                locally_modified = disk_modified or has_override

                if u_hash == b_hash:
                    # Upstream unchanged since baseline
                    continue

                entry_meta = {
                    "rel_path": rel_path,
                    "entity_type": etype,
                    "entity_id": eid,
                    "name": up["name"],
                    "upstream_data": copy.deepcopy(up["data"]),
                    "upstream_hash": u_hash,
                    "local_data": _effective_local_view(loc["data"], ov),
                    "disk_modified": disk_modified,
                    "has_override": has_override,
                    "disabled": is_disabled,
                }

                if is_disabled:
                    entry_meta["category"] = "disabled_updates"
                    disabled_updates.append(
                        {
                            "entity_type": etype,
                            "entity_id": eid,
                            "rel_path": rel_path,
                            "name": up["name"],
                            "upstream_data": copy.deepcopy(up["data"]),
                        }
                    )
                elif locally_modified:
                    entry_meta["category"] = "modified_conflicts"
                    modified_conflicts.append(
                        {
                            "entity_type": etype,
                            "entity_id": eid,
                            "rel_path": rel_path,
                            "name": up["name"],
                            "local_data": _effective_local_view(loc["data"], ov),
                            "upstream_data": copy.deepcopy(up["data"]),
                        }
                    )
                else:
                    entry_meta["category"] = "clean_updates"
                    clean_updates.append(
                        {
                            "entity_type": etype,
                            "entity_id": eid,
                            "rel_path": rel_path,
                            "name": up["name"],
                            "upstream_data": copy.deepcopy(up["data"]),
                        }
                    )
                staged_items[rel_path] = entry_meta

            elif up is not None and loc is None:
                etype = up["entity_type"]
                eid = up["entity_id"]
                u_hash = up["hash"]
                ov = overrides.get((etype, eid))
                is_disabled = bool(ov and ov["disabled"])

                entry_meta = {
                    "rel_path": rel_path,
                    "entity_type": etype,
                    "entity_id": eid,
                    "name": up["name"],
                    "upstream_data": copy.deepcopy(up["data"]),
                    "upstream_hash": u_hash,
                    "local_data": None,
                    "disk_modified": False,
                    "has_override": bool(ov and ov.get("override_data") is not None),
                    "disabled": is_disabled,
                }

                if is_disabled:
                    entry_meta["category"] = "disabled_updates"
                    disabled_updates.append(
                        {
                            "entity_type": etype,
                            "entity_id": eid,
                            "rel_path": rel_path,
                            "name": up["name"],
                            "upstream_data": copy.deepcopy(up["data"]),
                        }
                    )
                else:
                    entry_meta["category"] = "new_items"
                    new_items.append(
                        {
                            "entity_type": etype,
                            "entity_id": eid,
                            "rel_path": rel_path,
                            "name": up["name"],
                            "upstream_data": copy.deepcopy(up["data"]),
                        }
                    )
                staged_items[rel_path] = entry_meta

            elif up is None and loc is not None:
                etype = loc["entity_type"]
                eid = loc["entity_id"]
                ov = overrides.get((etype, eid))
                staged_items[rel_path] = {
                    "rel_path": rel_path,
                    "entity_type": etype,
                    "entity_id": eid,
                    "name": loc["name"],
                    "upstream_data": None,
                    "upstream_hash": None,
                    "local_data": _effective_local_view(loc["data"], ov),
                    "disk_modified": False,
                    "has_override": bool(ov and ov.get("override_data") is not None),
                    "disabled": bool(ov and ov["disabled"]),
                    "category": "removed_upstream",
                }
                removed_upstream.append(
                    {
                        "entity_type": etype,
                        "entity_id": eid,
                        "rel_path": rel_path,
                        "name": loc["name"],
                        "local_data": _effective_local_view(loc["data"], ov),
                    }
                )

        sync_token = secrets.token_urlsafe(24)
        with _SYNC_LOCK:
            _prune_expired_sessions()
            while len(_SYNC_SESSIONS) >= _MAX_SYNC_SESSIONS:
                oldest_tok = min(
                    _SYNC_SESSIONS.keys(),
                    key=lambda t: _SYNC_SESSIONS[t].get("created_epoch", 0),
                )
                _SYNC_SESSIONS.pop(oldest_tok, None)
            _SYNC_SESSIONS[sync_token] = {
                "sync_token": sync_token,
                "pack_id": effective_pack_id,
                "repo_url": effective_repo,
                "branch": effective_branch,
                "subpath": effective_subpath,
                "commit_sha": commit_sha,
                "staging_dir": None,
                "owns_staging_dir": False,
                "staged_items": staged_items,
                "upstream_hashes": {rel: it["hash"] for rel, it in upstream_items.items()},
                "stored_hashes": stored_hashes,
                "local_hashes": {rel: it["hash"] for rel, it in local_items.items()},
                "created_epoch": time.time(),
            }

        return {
            "sync_token": sync_token,
            "pack_id": effective_pack_id,
            "clean_updates": clean_updates,
            "modified_conflicts": modified_conflicts,
            "disabled_updates": disabled_updates,
            "new_items": new_items,
            "removed_upstream": removed_upstream,
        }
    finally:
        # All upstream payloads are staged in memory; clean temp dir immediately to prevent /tmp leaks.
        if owns_staging_dir and staging_root is not None:
            shutil.rmtree(staging_root, ignore_errors=True)


def _resolve_choice(
    item: dict[str, Any],
    resolutions: dict[str, str],
) -> Optional[str]:
    key = f"{item['entity_type']}:{item['entity_id']}"
    if key in resolutions:
        return resolutions[key]
    if item["rel_path"] in resolutions:
        return resolutions[item["rel_path"]]
    if item["entity_id"] in resolutions:
        return resolutions[item["entity_id"]]
    return None


def _validate_resolutions(
    staged_items: dict[str, dict[str, Any]],
    res_map: dict[str, str],
) -> None:
    """Validate all resolution choices before mutating disk or consuming sync_token."""
    for item in staged_items.values():
        cat = item["category"]
        if cat == "clean_updates":
            continue
        etype = item["entity_type"]
        eid = item["entity_id"]
        choice = _resolve_choice(item, res_map)
        if cat == "modified_conflicts":
            action = choice or "keep_mine"
            if action not in ("take_upstream", "keep_mine", "skip"):
                raise ValueError(f"Invalid resolution {action!r} for conflict {etype}:{eid}.")
        elif cat == "disabled_updates":
            action = choice or "keep_disabled"
            if action not in ("enable_update", "keep_disabled", "keep_mine", "skip"):
                raise ValueError(f"Invalid resolution {action!r} for disabled_update {etype}:{eid}.")
        elif cat == "new_items":
            default_new = "add" if etype == "pack" else "skip"
            action = choice or default_new
            if action not in ("add", "skip"):
                raise ValueError(f"Invalid resolution {action!r} for new_item {etype}:{eid}.")
        elif cat == "removed_upstream":
            action = choice or "keep_mine"
            if action not in ("take_upstream", "keep_mine", "skip"):
                raise ValueError(f"Invalid resolution {action!r} for removed_upstream {etype}:{eid}.")


def apply_github_sync(
    conn: sqlite3.Connection,
    sync_token: str,
    resolutions: Optional[dict[str, str]] = None,
    packs_dir: Optional[Union[str, Path]] = None,
) -> dict[str, Any]:
    """Apply clean updates and user conflict resolutions atomically, cleaning temp staging."""
    res_map = resolutions or {}
    with _SYNC_LOCK:
        _prune_expired_sessions()
        session = _SYNC_SESSIONS.get(sync_token)
        if session is None:
            raise ValueError("Invalid or expired sync_token.")
        _validate_resolutions(session["staged_items"], res_map)
        session = _SYNC_SESSIONS.pop(sync_token)

    staging_dir = session.get("staging_dir")
    owns_staging = bool(session.get("owns_staging_dir"))

    try:
        base_dir = get_packs_dir(packs_dir)
        pack_id = _validate_pack_id(session["pack_id"])
        pack_dir = _resolve_contained(base_dir, pack_id)

        next_hashes: dict[str, str] = dict(session.get("stored_hashes") or {})
        for rel, lhash in (session.get("local_hashes") or {}).items():
            if rel not in next_hashes:
                next_hashes[rel] = lhash

        now = _utc_now_iso()
        applied_clean = 0
        applied_resolutions = 0
        added = 0
        updated = 0
        removed = 0
        kept_local = 0
        skipped = 0

        staged_items: dict[str, dict[str, Any]] = session["staged_items"]
        db_ops: list[tuple[str, tuple[Any, ...]]] = []

        for rel_path, item in staged_items.items():
            cat = item["category"]
            etype = item["entity_type"]
            eid = item["entity_id"]
            target_file = _resolve_contained(pack_dir, rel_path)

            if cat == "clean_updates":
                _atomic_write_json(target_file, item["upstream_data"])
                next_hashes[rel_path] = item["upstream_hash"]
                applied_clean += 1
                updated += 1
                continue

            choice = _resolve_choice(item, res_map)

            if cat == "modified_conflicts":
                action = choice or "keep_mine"
                applied_resolutions += 1
                if action == "take_upstream":
                    _atomic_write_json(target_file, item["upstream_data"])
                    next_hashes[rel_path] = item["upstream_hash"]
                    if etype in ("domain", "skill"):
                        if item["disabled"]:
                            db_ops.append(
                                (
                                    """
                                    UPDATE curriculum_overrides
                                    SET override_json = NULL, base_hash = ?, updated_at = ?
                                    WHERE entity_type = ? AND entity_id = ?
                                    """,
                                    (item["upstream_hash"], now, etype, eid),
                                )
                            )
                        else:
                            db_ops.append(
                                (
                                    "DELETE FROM curriculum_overrides WHERE entity_type = ? AND entity_id = ?",
                                    (etype, eid),
                                )
                            )
                    updated += 1
                elif action in ("keep_mine", "skip"):
                    if not item["disk_modified"] and item["has_override"]:
                        # Non-destructive overlay: update underlying disk file & advance base_hash
                        _atomic_write_json(target_file, item["upstream_data"])
                        if etype in ("domain", "skill"):
                            db_ops.append(
                                (
                                    """
                                    UPDATE curriculum_overrides
                                    SET base_hash = ?, updated_at = ?
                                    WHERE entity_type = ? AND entity_id = ?
                                    """,
                                    (item["upstream_hash"], now, etype, eid),
                                )
                            )
                    next_hashes[rel_path] = item["upstream_hash"]
                    kept_local += 1
                else:
                    raise ValueError(f"Invalid resolution {action!r} for conflict {etype}:{eid}.")

            elif cat == "disabled_updates":
                action = choice or "keep_disabled"
                applied_resolutions += 1
                if action == "enable_update":
                    _atomic_write_json(target_file, item["upstream_data"])
                    next_hashes[rel_path] = item["upstream_hash"]
                    if etype in ("domain", "skill"):
                        db_ops.append(
                            (
                                "DELETE FROM curriculum_overrides WHERE entity_type = ? AND entity_id = ?",
                                (etype, eid),
                            )
                        )
                    updated += 1
                elif action in ("keep_disabled", "keep_mine", "skip"):
                    _atomic_write_json(target_file, item["upstream_data"])
                    next_hashes[rel_path] = item["upstream_hash"]
                    if etype in ("domain", "skill"):
                        db_ops.append(
                            (
                                """
                                UPDATE curriculum_overrides
                                SET base_hash = ?, updated_at = ?
                                WHERE entity_type = ? AND entity_id = ?
                                """,
                                (item["upstream_hash"], now, etype, eid),
                            )
                        )
                    kept_local += 1
                else:
                    raise ValueError(
                        f"Invalid resolution {action!r} for disabled_update {etype}:{eid}."
                    )

            elif cat == "new_items":
                default_new = "add" if etype == "pack" else "skip"
                action = choice or default_new
                applied_resolutions += 1
                if action == "add":
                    _atomic_write_json(target_file, item["upstream_data"])
                    next_hashes[rel_path] = item["upstream_hash"]
                    added += 1
                elif action == "skip":
                    skipped += 1
                else:
                    raise ValueError(f"Invalid resolution {action!r} for new_item {etype}:{eid}.")

            elif cat == "removed_upstream":
                action = choice or "keep_mine"
                applied_resolutions += 1
                if action == "take_upstream":
                    if target_file.exists():
                        target_file.unlink()
                    next_hashes.pop(rel_path, None)
                    if etype in ("domain", "skill"):
                        db_ops.append(
                            (
                                "DELETE FROM curriculum_overrides WHERE entity_type = ? AND entity_id = ?",
                                (etype, eid),
                            )
                        )
                    removed += 1
                elif action in ("keep_mine", "skip"):
                    kept_local += 1
                else:
                    raise ValueError(
                        f"Invalid resolution {action!r} for removed_upstream {etype}:{eid}."
                    )

        # Ensure stored hashes include unchanged synced upstream items
        for rel, uhash in (session.get("upstream_hashes") or {}).items():
            if rel not in staged_items and rel in (session.get("local_hashes") or {}):
                next_hashes[rel] = uhash

        with DB_LOCK:
            with conn:
                for sql, params in db_ops:
                    conn.execute(sql, params)
                conn.execute(
                    """
                    INSERT INTO pack_sources (
                        pack_id, repo_url, branch, subpath, last_synced_at, last_commit_sha, file_hashes_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(pack_id) DO UPDATE SET
                        repo_url = excluded.repo_url,
                        branch = excluded.branch,
                        subpath = excluded.subpath,
                        last_synced_at = excluded.last_synced_at,
                        last_commit_sha = COALESCE(excluded.last_commit_sha, pack_sources.last_commit_sha),
                        file_hashes_json = excluded.file_hashes_json
                    """,
                    (
                        pack_id,
                        session["repo_url"],
                        session["branch"],
                        session["subpath"],
                        now,
                        session.get("commit_sha"),
                        json.dumps(next_hashes, sort_keys=True, ensure_ascii=False),
                    ),
                )

        return {
            "pack_id": pack_id,
            "applied_clean": applied_clean,
            "applied_resolutions": applied_resolutions,
            "added": added,
            "updated": updated,
            "removed": removed,
            "kept_local": kept_local,
            "skipped": skipped,
            "last_synced_at": now,
        }
    finally:
        if owns_staging and staging_dir:
            shutil.rmtree(staging_dir, ignore_errors=True)
