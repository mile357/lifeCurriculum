"""Endorsement ledger, Marzano 0-4 scale, RPG XP/Level curve, placements, and rollbacks."""

from __future__ import annotations

import json
import math
import sqlite3
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Mapping, Optional, Set, Tuple

from lc_engine.auth import (
    ConflictError,
    ForbiddenError,
    NotFoundError,
    ValidationError,
    get_user_by_id,
    list_users_raw,
)
from lc_engine.db import DB_LOCK, utc_now_iso
from lc_engine.graph import get_quiz_covered_skill_ids, get_quiz_schema_version

XP_BY_LEVEL_X2: Dict[int, int] = {
    0: 0,
    1: 15,
    2: 30,
    3: 50,
    4: 75,
    5: 105,
    6: 150,
    7: 200,
    8: 275,
}

RANK_BANDS: List[Tuple[int, str]] = [
    (3, "Initiate"),
    (7, "Apprentice"),
    (12, "Pathfinder"),
    (18, "Wayfarer"),
    (25, "Artisan"),
    (33, "Steward"),
    (41, "Master"),
]


def _evaluate_graph(catalog: Dict[str, Any], achieved_levels: Dict[str, float]) -> Dict[str, Any]:
    from lc_engine.graph import evaluate_learner_graph

    return evaluate_learner_graph(catalog, achieved_levels)


def level_to_x2(level: Any, allow_zero: bool = False) -> int:
    """Convert a Marzano 0.0-4.0 half-step float into integer level_x2."""
    if isinstance(level, bool) or level is None:
        raise ValidationError("Level must be a number between 0.5 and 4.0.")
    try:
        val = float(level)
    except (TypeError, ValueError) as exc:
        raise ValidationError("Level must be a valid number.") from exc
    if not math.isfinite(val):
        raise ValidationError("Level must be finite.")
    x2_float = val * 2.0
    if abs(x2_float - round(x2_float)) > 1e-9:
        raise ValidationError("Level must be a multiple of 0.5.")
    x2 = int(round(x2_float))
    min_x2 = 0 if allow_zero else 1
    if x2 < min_x2 or x2 > 8:
        low_str = "0.0" if allow_zero else "0.5"
        raise ValidationError(f"Level must be between {low_str} and 4.0.")
    return x2


def x2_to_level(level_x2: int) -> float:
    return round(int(level_x2) / 2.0, 1)


def xp_for_level(level: float) -> int:
    x2 = level_to_x2(level, allow_zero=True)
    return XP_BY_LEVEL_X2[x2]


def level_threshold(char_level: int) -> int:
    if char_level <= 1:
        return 0
    return 20 * (char_level - 1) * (char_level + 3)


def rank_title_for_level(char_level: int) -> str:
    for max_lvl, title in RANK_BANDS:
        if char_level <= max_lvl:
            return title
    return "Polymath"


def build_rank_ladder(current_level: int = 1) -> List[Dict[str, Any]]:
    """Build rank bands and exact per-level XP unlock thresholds."""
    top_level = max(45, int(current_level) + 4)
    ladder: List[Dict[str, Any]] = []
    prev_max = 0
    for max_lvl, title in RANK_BANDS:
        min_lvl = prev_max + 1
        levels = [{"level": lvl, "xp": level_threshold(lvl)} for lvl in range(min_lvl, max_lvl + 1)]
        ladder.append(
            {
                "title": title,
                "min_level": min_lvl,
                "max_level": max_lvl,
                "unlock_xp": level_threshold(min_lvl),
                "levels": levels,
            }
        )
        prev_max = max_lvl
    poly_min = prev_max + 1
    ladder.append(
        {
            "title": "Polymath",
            "min_level": poly_min,
            "max_level": None,
            "unlock_xp": level_threshold(poly_min),
            "levels": [{"level": lvl, "xp": level_threshold(lvl)} for lvl in range(poly_min, top_level + 1)],
        }
    )
    return ladder


def compute_xp_history(
    standings: Mapping[str, Mapping[str, Any]],
    valid_skill_ids: Set[str],
    final_total_xp: int,
    origin_at: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Replay active endorsements chronologically to produce a cumulative XP progression series."""
    events: List[Tuple[str, int, str, int, int, bool]] = []
    for sid, st in standings.items():
        if sid not in valid_skill_ids:
            continue
        for e in st.get("endorsements", []):
            lvl_x2 = max(0, min(8, int(round(float(e.get("level", 0.0)) * 2.0))))
            if lvl_x2 <= 0:
                continue
            events.append(
                (
                    str(e.get("created_at") or ""),
                    int(e.get("id") or 0),
                    sid,
                    lvl_x2,
                    int(e.get("approver_id") or 0),
                    bool(e.get("approver_was_admin")),
                )
            )
    if not events:
        return []

    events.sort(key=lambda item: (item[0], item[1]))
    admin_max_by_skill: Dict[str, int] = defaultdict(int)
    peer_levels_by_skill: Dict[str, Dict[int, int]] = defaultdict(dict)
    achieved_x2_by_skill: Dict[str, int] = defaultdict(int)
    running_xp = 0
    points: List[Dict[str, Any]] = [{"at": origin_at or events[0][0], "xp": 0}]

    for created_at, _eid, sid, lvl_x2, approver_id, is_admin in events:
        if is_admin:
            if lvl_x2 > admin_max_by_skill[sid]:
                admin_max_by_skill[sid] = lvl_x2
        else:
            prev_peer = peer_levels_by_skill[sid].get(approver_id, 0)
            if lvl_x2 > prev_peer:
                peer_levels_by_skill[sid][approver_id] = lvl_x2

        best_x2 = admin_max_by_skill[sid]
        peer_vals = list(peer_levels_by_skill[sid].values())
        if len(peer_vals) >= 2:
            for cand in range(6, best_x2, -1):
                if sum(1 for v in peer_vals if v >= cand) >= 2:
                    best_x2 = cand
                    break

        old_x2 = achieved_x2_by_skill[sid]
        if best_x2 > old_x2:
            running_xp += XP_BY_LEVEL_X2[best_x2] - XP_BY_LEVEL_X2[old_x2]
            achieved_x2_by_skill[sid] = best_x2
            points.append({"at": created_at, "xp": running_xp})

    if len(points) == 1:
        return []
    if points[-1]["xp"] != final_total_xp:
        points.append({"at": points[-1]["at"], "xp": max(0, int(final_total_xp))})
    return points


def compute_rpg_summary(total_xp: int) -> Dict[str, Any]:
    xp = max(0, int(total_xp))
    char_level = 1
    while level_threshold(char_level + 1) <= xp:
        char_level += 1
    cur_xp = level_threshold(char_level)
    nxt_xp = level_threshold(char_level + 1)
    xp_into = xp - cur_xp
    xp_for_next = nxt_xp - cur_xp
    progress_pct = round((xp_into / xp_for_next) * 100.0, 1) if xp_for_next > 0 else 0.0
    return {
        "total_xp": xp,
        "level": char_level,
        "rank_title": rank_title_for_level(char_level),
        "current_level_xp": cur_xp,
        "next_level_xp": nxt_xp,
        "xp_into_level": xp_into,
        "xp_for_next_level": xp_for_next,
        "progress_pct": progress_pct,
    }


def _first_threshold_reached_at(
    rows: List[Mapping[str, Any]], target_x2: int
) -> Optional[str]:
    """Return earliest created_at timestamp when chronological endorsements reached target_x2."""
    if not rows:
        return None
    chronological = sorted(rows, key=lambda r: (str(r["created_at"] or ""), int(r["id"] or 0)))
    peer_approvers: Set[int] = set()
    for r in chronological:
        if int(r["level_x2"]) < target_x2:
            continue
        if int(r["approver_was_admin"]) == 1:
            return str(r["created_at"] or "") or None
        if target_x2 <= 6:
            peer_approvers.add(int(r["approver_id"]))
            if len(peer_approvers) >= 2:
                return str(r["created_at"] or "") or None
    return None


def compute_skill_standing(endorsement_rows: Iterable[Mapping[str, Any]]) -> Dict[str, Any]:
    """Compute achieved level, pending 1/2 peer status, earned timestamps, and history for one skill."""
    rows = list(endorsement_rows)
    achieved_x2 = 0
    for lvl in range(8, 0, -1):
        has_admin = any(r["approver_was_admin"] == 1 and r["level_x2"] >= lvl for r in rows)
        peer_approvers = {
            r["approver_id"] for r in rows if r["approver_was_admin"] == 0 and r["level_x2"] >= lvl
        }
        if has_admin or (lvl <= 6 and len(peer_approvers) >= 2):
            achieved_x2 = lvl
            break

    earned_3_at = _first_threshold_reached_at(rows, 6) if achieved_x2 >= 6 else None
    earned_4_at = _first_threshold_reached_at(rows, 8) if achieved_x2 >= 8 else None

    pending_peer: Optional[Dict[str, Any]] = None
    for lvl in range(6, achieved_x2, -1):
        matching_peers: Dict[int, Mapping[str, Any]] = {}
        for r in rows:
            if r["approver_was_admin"] == 0 and r["level_x2"] >= lvl:
                aid = r["approver_id"]
                prev = matching_peers.get(aid)
                if prev is None or (r["created_at"], r["id"]) > (prev["created_at"], prev["id"]):
                    matching_peers[aid] = r
        if len(matching_peers) == 1:
            approver_row = next(iter(matching_peers.values()))
            pending_peer = {
                "target_level": x2_to_level(lvl),
                "count": 1,
                "required": 2,
                "approvers": [
                    {
                        "id": approver_row["approver_id"],
                        "name": approver_row["approver_name"],
                        "created_at": approver_row["created_at"],
                    }
                ],
            }
            break

    ordered_rows = sorted(rows, key=lambda r: (r["created_at"], r["id"]), reverse=True)
    formatted = [
        {
            "id": r["id"],
            "level": x2_to_level(r["level_x2"]),
            "approver_id": r["approver_id"],
            "approver_name": r["approver_name"],
            "approver_was_admin": bool(r["approver_was_admin"]),
            "created_at": r["created_at"],
        }
        for r in ordered_rows
    ]

    return {
        "achieved_x2": achieved_x2,
        "achieved_level": x2_to_level(achieved_x2),
        "earned_3_at": earned_3_at,
        "earned_4_at": earned_4_at,
        "pending_peer_endorsement": pending_peer,
        "endorsements": formatted,
    }


def compute_earned_badges(
    catalog: Dict[str, Any],
    standings: Mapping[str, Mapping[str, Any]],
    eval_res: Mapping[str, Any],
) -> Dict[str, Any]:
    """Compute earned skill badges (3.0+ solid, 4.0 gold) and domain badges (all enabled skills 3.0+, solid only).

    Respects effective_level (so conditionally suspended skills are excluded while paused)
    and orders badges deterministically by most recently earned first.
    """
    domains_map = catalog.get("domains", {})
    skills_map = catalog.get("skills", {})
    eval_skills = eval_res.get("skills", {})

    skill_badges_by_id: Dict[str, Dict[str, Any]] = {}
    domain_skill_ids: Dict[str, List[str]] = defaultdict(list)

    for sid, s_def in skills_map.items():
        dom_id = str(s_def.get("domain_id") or "")
        if dom_id in domains_map:
            domain_skill_ids[dom_id].append(sid)

        s_eval = eval_skills.get(sid, {})
        effective = float(s_eval.get("effective_level", 0.0))
        if effective < 3.0:
            continue

        standing = standings.get(sid) or {}
        tier = "gold" if effective >= 4.0 else "solid"
        earned_at = (
            standing.get("earned_4_at")
            if tier == "gold"
            else standing.get("earned_3_at")
        ) or standing.get("earned_3_at") or ""

        d_def = domains_map.get(dom_id, {})
        badge = {
            "id": sid,
            "kind": "skill",
            "tier": tier,
            "name": s_def.get("name", sid),
            "domain_id": dom_id,
            "domain_name": d_def.get("name", dom_id),
            "domain_icon": d_def.get("icon", "circle"),
            "badge_icon": s_def.get("badge_icon") or None,
            "level": effective,
            "earned_at": str(earned_at),
            "_earned_3_at": str(standing.get("earned_3_at") or earned_at or ""),
        }
        skill_badges_by_id[sid] = badge

    domain_badges_by_id: Dict[str, Dict[str, Any]] = {}
    for did, d_def in domains_map.items():
        sids = domain_skill_ids.get(did, [])
        if not sids:
            continue
        if not all(sid in skill_badges_by_id for sid in sids):
            continue
        # Domain badge is earned when the final enabled skill in the domain reaches 3.0+
        # (solid tier only — no gold domain badges to avoid completionist grind).
        domain_earned_at = max(
            (skill_badges_by_id[sid].get("_earned_3_at") or "")
            for sid in sids
        )
        domain_badges_by_id[did] = {
            "id": did,
            "kind": "domain",
            "tier": "solid",
            "name": d_def.get("name", did),
            "short_name": d_def.get("short_name", d_def.get("name", did)),
            "domain_id": did,
            "domain_name": d_def.get("name", did),
            "domain_icon": d_def.get("icon", "circle"),
            "badge_icon": d_def.get("badge_icon") or None,
            "skill_count": len(sids),
            "earned_at": str(domain_earned_at),
        }

    all_badges: List[Dict[str, Any]] = []
    for b in domain_badges_by_id.values():
        all_badges.append(dict(b))
    for b in skill_badges_by_id.values():
        cleaned = {k: v for k, v in b.items() if not k.startswith("_")}
        all_badges.append(cleaned)

    def _badge_sort_key(item: Dict[str, Any]) -> Tuple[Any, ...]:
        # Primary: most recently earned first (descending ISO timestamp)
        # Tie-breakers when two badges share exact timestamp (e.g., final skill unlocks domain badge):
        # domain badge before skill badge, then gold before solid, then alphabetical name.
        earned_ts = str(item.get("earned_at") or "")
        is_domain = 1 if item.get("kind") == "domain" else 0
        tier_rank = 2 if item.get("tier") == "gold" else 1
        return (earned_ts, is_domain, tier_rank)

    all_badges.sort(key=lambda b: str(b.get("name") or "").lower())
    all_badges.sort(key=_badge_sort_key, reverse=True)

    return {
        "badges": all_badges,
        "domain_badges_by_id": domain_badges_by_id,
        "skill_badges_by_id": {
            sid: {k: v for k, v in b.items() if not k.startswith("_")}
            for sid, b in skill_badges_by_id.items()
        },
    }


CELEBRATION_REPLAY_WINDOW_HOURS = 24


def _parse_iso_utc(ts: Any) -> Optional[datetime]:
    raw = str(ts or "").strip()
    if not raw:
        return None
    try:
        if raw.endswith("Z"):
            raw = raw[:-1] + "+00:00"
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _badge_key(badge: Mapping[str, Any]) -> str:
    return f"{badge.get('kind', 'skill')}:{badge.get('id', '')}:{badge.get('tier', 'solid')}"


def _load_user_celebrations(conn: sqlite3.Connection, user_id: int) -> Optional[Dict[str, Any]]:
    with DB_LOCK:
        row = conn.execute(
            "SELECT celebrations_json FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    if row is None or not row["celebrations_json"]:
        return None
    try:
        parsed = json.loads(row["celebrations_json"])
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def _save_user_celebrations(
    conn: sqlite3.Connection, user_id: int, data: Dict[str, Any]
) -> None:
    encoded = json.dumps(data, separators=(",", ":"))
    with DB_LOCK:
        with conn:
            conn.execute(
                "UPDATE users SET celebrations_json = ? WHERE id = ?",
                (encoded, user_id),
            )


def _zero_progress_unlocks(catalog: Dict[str, Any]) -> Tuple[List[str], List[str]]:
    base_eval = _evaluate_graph(catalog, {})
    base_domains = sorted(
        did for did, d_eval in base_eval.get("domains", {}).items() if d_eval.get("unlocked")
    )
    base_skills = sorted(
        sid
        for sid, s_eval in base_eval.get("skills", {}).items()
        if s_eval.get("status") in ("unlocked", "mastered")
    )
    return base_skills, base_domains


def _empty_celebrations_payload() -> Dict[str, Any]:
    return {
        "pending_home": {
            "has_any": False,
            "from_level": 1,
            "to_level": 1,
            "from_rank_title": "Initiate",
            "to_rank_title": "Initiate",
            "rank_title_changed": False,
            "new_badge_keys": [],
            "new_domain_badge_ids": [],
            "first_mentor_skill_name": None,
        },
        "pending_map": {
            "has_any": False,
            "source_skill_ids": [],
            "new_badge_keys": [],
            "new_preview_skill_ids": [],
            "newly_unlocked_skill_ids": [],
            "newly_unlocked_domain_ids": [],
        },
        "replay_available": False,
        "replay_expires_at": None,
        "last_celebration": None,
    }


def _evaluate_celebrations_for_state(
    conn: sqlite3.Connection,
    learner_id: int,
    catalog: Dict[str, Any],
    rpg_summary: Mapping[str, Any],
    badge_data: Mapping[str, Any],
    domains_out: List[Dict[str, Any]],
    skills_out: List[Dict[str, Any]],
    viewer_is_self: bool,
) -> Tuple[Dict[str, Any], Optional[Dict[str, Any]]]:
    """Compute pending Home/Map celebrations and 24h replay availability for the learner."""
    if not viewer_is_self:
        return _empty_celebrations_payload(), None

    cur_level = int(rpg_summary.get("level", 1))
    cur_rank_title = str(rpg_summary.get("rank_title") or "Initiate")
    earned_badges = list(badge_data.get("badges") or [])
    earned_badge_keys = [_badge_key(b) for b in earned_badges]
    earned_skill_ids_solid_or_gold = {
        b["id"] for b in earned_badges if b.get("kind") == "skill"
    }
    preview_skill_ids = [
        s["id"]
        for s in skills_out
        if s.get("badge_tier") == "preview" and s["id"] not in earned_skill_ids_solid_or_gold
    ]
    unlocked_skill_ids = sorted(
        s["id"] for s in skills_out if s.get("status") in ("unlocked", "mastered")
    )
    unlocked_domain_ids = sorted(
        d["id"] for d in domains_out if d.get("unlocked")
    )
    gold_skills = [
        b for b in earned_badges if b.get("kind") == "skill" and b.get("tier") == "gold"
    ]
    has_mentor = len(gold_skills) > 0
    first_mentor_skill_name = gold_skills[0]["name"] if gold_skills else None

    stored = _load_user_celebrations(conn, learner_id)
    if stored is None:
        # Existing pre-upgrade learner: seed silently to current state so no stale backlog fires
        seeded = {
            "initialized": True,
            "home_seen_level": cur_level,
            "home_seen_rank_title": cur_rank_title,
            "home_seen_badge_keys": sorted(set(earned_badge_keys)),
            "home_seen_mentor": has_mentor,
            "map_seen_badge_keys": sorted(
                set(earned_badge_keys)
                | {f"skill:{sid}:preview" for sid in preview_skill_ids}
            ),
            "map_seen_unlocked_skills": unlocked_skill_ids,
            "map_seen_unlocked_domains": unlocked_domain_ids,
            "last_celebration": None,
        }
        _save_user_celebrations(conn, learner_id, seeded)
        return _empty_celebrations_payload(), seeded

    # Resolve zero-progress baseline for fresh learners who have not opened the map yet
    map_seen_skills_raw = stored.get("map_seen_unlocked_skills")
    map_seen_domains_raw = stored.get("map_seen_unlocked_domains")
    if map_seen_skills_raw is None or map_seen_domains_raw is None:
        base_skills, base_domains = _zero_progress_unlocks(catalog)
        if map_seen_skills_raw is None:
            map_seen_skills_raw = base_skills
        if map_seen_domains_raw is None:
            map_seen_domains_raw = base_domains

    home_seen_level = int(stored.get("home_seen_level") or 1)
    home_seen_rank_title = str(
        stored.get("home_seen_rank_title") or rank_title_for_level(home_seen_level)
    )
    home_seen_badges = set(stored.get("home_seen_badge_keys") or [])
    home_seen_mentor = bool(stored.get("home_seen_mentor", False))

    map_seen_badges = set(stored.get("map_seen_badge_keys") or [])
    map_seen_skills = set(map_seen_skills_raw)
    map_seen_domains = set(map_seen_domains_raw)

    # Pending Home celebrations
    leveled_up = cur_level > home_seen_level
    rank_title_changed = leveled_up and cur_rank_title != home_seen_rank_title
    home_new_badge_keys = [k for k in earned_badge_keys if k not in home_seen_badges]
    home_new_domain_ids = [
        b["id"]
        for b in earned_badges
        if b.get("kind") == "domain" and _badge_key(b) not in home_seen_badges
    ]
    mentor_unlock_name = first_mentor_skill_name if (has_mentor and not home_seen_mentor) else None
    pending_home_has_any = bool(
        leveled_up or home_new_badge_keys or mentor_unlock_name
    )

    pending_home = {
        "has_any": pending_home_has_any,
        "from_level": home_seen_level if leveled_up else cur_level,
        "to_level": cur_level,
        "from_rank_title": home_seen_rank_title if leveled_up else cur_rank_title,
        "to_rank_title": cur_rank_title,
        "rank_title_changed": rank_title_changed,
        "new_badge_keys": home_new_badge_keys,
        "new_domain_badge_ids": home_new_domain_ids,
        "first_mentor_skill_name": mentor_unlock_name,
    }

    # Pending Map celebrations
    map_new_badge_keys = [k for k in earned_badge_keys if k not in map_seen_badges]
    map_new_preview_ids = [
        sid
        for sid in preview_skill_ids
        if f"skill:{sid}:preview" not in map_seen_badges
        and f"skill:{sid}:solid" not in map_seen_badges
        and f"skill:{sid}:gold" not in map_seen_badges
    ]
    newly_unlocked_skills = [sid for sid in unlocked_skill_ids if sid not in map_seen_skills]
    newly_unlocked_domains = [did for did in unlocked_domain_ids if did not in map_seen_domains]
    map_source_skill_ids = [
        b["id"]
        for b in earned_badges
        if b.get("kind") == "skill" and _badge_key(b) in map_new_badge_keys
    ] + map_new_preview_ids
    pending_map_has_any = bool(
        map_new_badge_keys
        or map_new_preview_ids
        or newly_unlocked_skills
        or newly_unlocked_domains
    )

    pending_map = {
        "has_any": pending_map_has_any,
        "source_skill_ids": list(dict.fromkeys(map_source_skill_ids)),
        "new_badge_keys": map_new_badge_keys,
        "new_preview_skill_ids": map_new_preview_ids,
        "newly_unlocked_skill_ids": newly_unlocked_skills,
        "newly_unlocked_domain_ids": newly_unlocked_domains,
    }

    # 24-hour replay availability for the system menu "Celebrate" button
    last_cel = stored.get("last_celebration")
    replay_available = False
    replay_expires_at = None
    active_last_cel = None
    if isinstance(last_cel, dict):
        seen_dt = _parse_iso_utc(last_cel.get("seen_at"))
        if seen_dt is not None:
            expires_dt = seen_dt + timedelta(hours=CELEBRATION_REPLAY_WINDOW_HOURS)
            now_dt = datetime.now(timezone.utc)
            if now_dt <= expires_dt and (
                (isinstance(last_cel.get("home"), dict) and last_cel["home"].get("has_any"))
                or (isinstance(last_cel.get("map"), dict) and last_cel["map"].get("has_any"))
            ):
                replay_available = True
                replay_expires_at = expires_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
                active_last_cel = last_cel

    return (
        {
            "pending_home": pending_home,
            "pending_map": pending_map,
            "replay_available": replay_available,
            "replay_expires_at": replay_expires_at,
            "last_celebration": active_last_cel,
        },
        stored,
    )


def acknowledge_celebrations(
    conn: sqlite3.Connection,
    user_id: int,
    catalog: Dict[str, Any],
    scope: str = "both",
    source_skill_ids: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Acknowledge pending home and/or map celebrations for user_id and persist 24h replay."""
    clean_scope = str(scope or "both").strip().lower()
    if clean_scope not in ("home", "map", "both"):
        raise ValidationError("scope must be 'home', 'map', or 'both'.")

    with DB_LOCK:
        state = build_learner_state(
            conn, user_id, catalog, include_approvers=False, viewer_is_self=True
        )
        stored = _load_user_celebrations(conn, user_id) or {}
        cels = state["celebrations"]
        pending_home = cels["pending_home"]
        pending_map = cels["pending_map"]

        rpg = state["rpg"]
        cur_level = int(rpg.get("level", 1))
        cur_rank_title = str(rpg.get("rank_title") or "Initiate")
        earned_badges = list(state.get("badges") or [])
        earned_badge_keys = [_badge_key(b) for b in earned_badges]
        earned_skill_ids = {b["id"] for b in earned_badges if b.get("kind") == "skill"}
        preview_skill_ids = [
            s["id"]
            for s in state["skills"]
            if s.get("badge_tier") == "preview" and s["id"] not in earned_skill_ids
        ]
        unlocked_skill_ids = sorted(
            s["id"] for s in state["skills"] if s.get("status") in ("unlocked", "mastered")
        )
        unlocked_domain_ids = sorted(
            d["id"] for d in state["domains"] if d.get("unlocked")
        )
        has_mentor = any(
            b.get("kind") == "skill" and b.get("tier") == "gold" for b in earned_badges
        )

        now_iso = utc_now_iso()
        now_dt = datetime.now(timezone.utc)

        # Preserve existing active last_celebration if still within 24h so home+map merge cleanly
        prev_last = stored.get("last_celebration")
        merged_last: Optional[Dict[str, Any]] = None
        if isinstance(prev_last, dict):
            prev_dt = _parse_iso_utc(prev_last.get("seen_at"))
            if prev_dt is not None and now_dt <= prev_dt + timedelta(hours=CELEBRATION_REPLAY_WINDOW_HOURS):
                merged_last = {
                    "seen_at": prev_last.get("seen_at"),
                    "home": prev_last.get("home"),
                    "map": prev_last.get("map"),
                }

        if clean_scope in ("home", "both"):
            if pending_home.get("has_any"):
                if merged_last is None:
                    merged_last = {"seen_at": now_iso, "home": None, "map": None}
                merged_last["seen_at"] = now_iso
                merged_last["home"] = dict(pending_home)
            stored["home_seen_level"] = max(int(stored.get("home_seen_level") or 1), cur_level)
            if stored["home_seen_level"] == cur_level:
                stored["home_seen_rank_title"] = cur_rank_title
            else:
                stored["home_seen_rank_title"] = rank_title_for_level(stored["home_seen_level"])
            # Keep currently earned keys recorded (allowing re-celebration only if an unseen tier is earned)
            stored["home_seen_badge_keys"] = sorted(set(earned_badge_keys))
            stored["home_seen_mentor"] = bool(stored.get("home_seen_mentor", False) or has_mentor)

        if clean_scope in ("map", "both"):
            if pending_map.get("has_any"):
                map_record = dict(pending_map)
                if isinstance(source_skill_ids, list):
                    valid_sources = [str(s).strip() for s in source_skill_ids if str(s).strip()]
                    if valid_sources:
                        map_record["source_skill_ids"] = list(
                            dict.fromkeys(valid_sources + list(map_record.get("source_skill_ids") or []))
                        )
                if merged_last is None:
                    merged_last = {"seen_at": now_iso, "home": None, "map": None}
                merged_last["seen_at"] = now_iso
                merged_last["map"] = map_record
            stored["map_seen_badge_keys"] = sorted(
                set(earned_badge_keys) | {f"skill:{sid}:preview" for sid in preview_skill_ids}
            )
            stored["map_seen_unlocked_skills"] = unlocked_skill_ids
            stored["map_seen_unlocked_domains"] = unlocked_domain_ids

        stored["initialized"] = True
        stored["last_celebration"] = merged_last
        _save_user_celebrations(conn, user_id, stored)

        updated = build_learner_state(
            conn, user_id, catalog, include_approvers=False, viewer_is_self=True
        )
    return updated["celebrations"]


def get_learner_recent_badges(
    conn: sqlite3.Connection,
    learner_id: int,
    catalog: Dict[str, Any],
    limit: int = 12,
) -> Tuple[List[Dict[str, Any]], int]:
    """Return minimal recent earned badges (up to limit) and total earned badge count for a learner."""
    standings = get_learner_standings(conn, learner_id)
    if not standings:
        return [], 0
    achieved_levels = {
        sid: data["achieved_level"]
        for sid, data in standings.items()
        if data["achieved_level"] > 0.0
    }
    eval_res = _evaluate_graph(catalog, achieved_levels)
    badge_data = compute_earned_badges(catalog, standings, eval_res)
    all_badges = badge_data["badges"]
    trimmed = [
        {
            "id": b["id"],
            "kind": b["kind"],
            "tier": b["tier"],
            "name": b["name"],
            "domain_id": b["domain_id"],
            "domain_icon": b.get("domain_icon", "circle"),
            "badge_icon": b.get("badge_icon"),
            "earned_at": b.get("earned_at", ""),
        }
        for b in all_badges[: max(0, int(limit))]
    ]
    return trimmed, len(all_badges)


def _fetch_active_endorsements_for_learner(
    conn: sqlite3.Connection, learner_id: int
) -> List[sqlite3.Row]:
    with DB_LOCK:
        return conn.execute(
            """
            SELECT e.*, u.name AS approver_name
            FROM endorsements e
            JOIN users u ON u.id = e.approver_id
            WHERE e.learner_id = ? AND e.revoked_by_batch_id IS NULL
            ORDER BY e.created_at ASC, e.id ASC
            """,
            (learner_id,),
        ).fetchall()


def get_learner_standings(conn: sqlite3.Connection, learner_id: int) -> Dict[str, Dict[str, Any]]:
    rows = _fetch_active_endorsements_for_learner(conn, learner_id)
    grouped: Dict[str, List[sqlite3.Row]] = defaultdict(list)
    for row in rows:
        grouped[row["skill_id"]].append(row)
    return {skill_id: compute_skill_standing(skill_rows) for skill_id, skill_rows in grouped.items()}


def get_learner_achieved_levels(conn: sqlite3.Connection, learner_id: int) -> Dict[str, float]:
    standings = get_learner_standings(conn, learner_id)
    return {
        skill_id: data["achieved_level"]
        for skill_id, data in standings.items()
        if data["achieved_level"] > 0.0
    }


def get_user_tree_preferences(conn: sqlite3.Connection, user_id: int) -> Dict[str, bool]:
    """Return explicit per-tree visibility overrides {tree_id: bool} for a user."""
    try:
        with DB_LOCK:
            rows = conn.execute(
                "SELECT tree_id, visible FROM user_tree_preferences WHERE user_id = ?",
                (user_id,),
            ).fetchall()
    except sqlite3.OperationalError:
        return {}
    return {str(r["tree_id"]): bool(r["visible"]) for r in rows}


def _find_owner_tree_id(catalog: Mapping[str, Any], domain_id: str) -> Optional[str]:
    for tree in catalog.get("trees") or []:
        if domain_id in (tree.get("domain_ids") or []):
            return str(tree.get("id") or "") or None
    return None


def resolve_user_visible_tree_ids(
    catalog: Mapping[str, Any],
    user_prefs: Mapping[str, bool],
    achieved_levels: Mapping[str, float],
    active_skill_ids: Iterable[str],
) -> List[str]:
    """Resolve ordered visible tree_ids for a learner without hiding existing progress."""
    raw_trees = list(catalog.get("trees") or [])
    if not raw_trees:
        return []

    tree_ids = [str(t.get("id") or "") for t in raw_trees if t.get("id")]
    if not tree_ids:
        return []

    primary_tid = "life-curriculum" if "life-curriculum" in tree_ids else tree_ids[0]
    domain_to_tree: Dict[str, str] = {}
    for t in raw_trees:
        tid = str(t.get("id") or "")
        for did in t.get("domain_ids") or []:
            domain_to_tree[str(did)] = tid

    active_set = set(active_skill_ids or ())
    trees_with_activity: Set[str] = set()
    skills_map = catalog.get("skills") or {}
    for sid, s_def in skills_map.items():
        if sid in active_set or float(achieved_levels.get(sid, 0.0) or 0.0) > 0.0:
            owner_tid = domain_to_tree.get(str(s_def.get("domain_id") or ""))
            if owner_tid:
                trees_with_activity.add(owner_tid)

    visible_ids: List[str] = []
    for tid in tree_ids:
        if tid in user_prefs:
            if user_prefs[tid]:
                visible_ids.append(tid)
        elif tid == primary_tid or tid in trees_with_activity:
            visible_ids.append(tid)

    if not visible_ids:
        visible_ids = [primary_tid]
    return visible_ids


def set_user_tree_visibility(
    conn: sqlite3.Connection,
    user_id: int,
    tree_id: str,
    visible: bool,
    catalog: Mapping[str, Any],
) -> Dict[str, Any]:
    """Show or hide an installed skill tree for a learner (non-destructive; preserves all XP/badges)."""
    if not isinstance(tree_id, str) or not tree_id.strip():
        raise ValidationError("tree_id is required.")
    if not isinstance(visible, bool):
        raise ValidationError("visible must be a boolean.")
    clean_tid = tree_id.strip()

    target_tree: Optional[Dict[str, Any]] = None
    for t in catalog.get("trees") or []:
        if str(t.get("id") or "") == clean_tid:
            target_tree = t
            break
    if target_tree is None:
        raise NotFoundError(f"Skill tree '{clean_tid}' not found.")

    get_user_by_id(conn, user_id)
    standings = get_learner_standings(conn, user_id)
    achieved_levels = {
        sid: data["achieved_level"]
        for sid, data in standings.items()
        if data["achieved_level"] > 0.0
    }
    now = utc_now_iso()
    unpinned_count = 0

    with DB_LOCK:
        prefs = get_user_tree_preferences(conn, user_id)
        active_ids = get_active_skill_ids(conn, user_id)
        current_visible = resolve_user_visible_tree_ids(
            catalog, prefs, achieved_levels, active_ids
        )
        if not visible:
            remaining = [tid for tid in current_visible if tid != clean_tid]
            if not remaining:
                raise ValidationError("Keep at least one skill tree visible.")

        tree_domain_set = set(str(d) for d in (target_tree.get("domain_ids") or []))
        tree_skill_ids = [
            sid
            for sid, sk in (catalog.get("skills") or {}).items()
            if str(sk.get("domain_id") or "") in tree_domain_set
        ]

        with conn:
            conn.execute(
                """
                INSERT INTO user_tree_preferences (user_id, tree_id, visible, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id, tree_id) DO UPDATE SET
                  visible = excluded.visible,
                  updated_at = excluded.updated_at
                """,
                (user_id, clean_tid, 1 if visible else 0, now),
            )
            if not visible and tree_skill_ids:
                placeholders = ",".join("?" for _ in tree_skill_ids)
                cur = conn.execute(
                    f"DELETE FROM active_skills WHERE user_id = ? AND skill_id IN ({placeholders})",
                    (user_id, *tree_skill_ids),
                )
                unpinned_count = int(cur.rowcount or 0)

        updated_prefs = get_user_tree_preferences(conn, user_id)
        updated_active = get_active_skill_ids(conn, user_id)
        updated_visible = resolve_user_visible_tree_ids(
            catalog, updated_prefs, achieved_levels, updated_active
        )

    return {
        "tree_id": clean_tid,
        "visible": visible,
        "visible_tree_ids": updated_visible,
        "active_skill_ids": updated_active,
        "unpinned_count": unpinned_count,
    }


def get_active_skill_ids(conn: sqlite3.Connection, user_id: int) -> List[str]:
    with DB_LOCK:
        rows = conn.execute(
            "SELECT skill_id FROM active_skills WHERE user_id = ? ORDER BY pinned_at ASC, skill_id ASC",
            (user_id,),
        ).fetchall()
    return [r["skill_id"] for r in rows]


def toggle_active_skill(
    conn: sqlite3.Connection,
    user_id: int,
    skill_id: str,
    catalog: Optional[Dict[str, Any]] = None,
) -> Tuple[List[str], bool]:
    if not isinstance(skill_id, str) or not skill_id.strip():
        raise ValidationError("skill_id is required.")
    sid = skill_id.strip()
    if catalog is not None and sid not in catalog.get("skills", {}):
        raise NotFoundError(f"Skill '{sid}' not found.")

    now = utc_now_iso()
    with DB_LOCK:
        existing = conn.execute(
            "SELECT 1 FROM active_skills WHERE user_id = ? AND skill_id = ?",
            (user_id, sid),
        ).fetchone()
        with conn:
            if existing is not None:
                conn.execute(
                    "DELETE FROM active_skills WHERE user_id = ? AND skill_id = ?",
                    (user_id, sid),
                )
                is_active = False
            else:
                conn.execute(
                    "INSERT INTO active_skills (user_id, skill_id, pinned_at) VALUES (?, ?, ?)",
                    (user_id, sid, now),
                )
                is_active = True
                if catalog is not None:
                    s_def = catalog.get("skills", {}).get(sid) or {}
                    owner_tid = _find_owner_tree_id(catalog, str(s_def.get("domain_id") or ""))
                    if owner_tid:
                        conn.execute(
                            """
                            INSERT INTO user_tree_preferences (user_id, tree_id, visible, updated_at)
                            VALUES (?, ?, 1, ?)
                            ON CONFLICT(user_id, tree_id) DO UPDATE SET
                              visible = 1,
                              updated_at = excluded.updated_at
                            """,
                            (user_id, owner_tid, now),
                        )
        updated = get_active_skill_ids(conn, user_id)
    return updated, is_active


def _skill_is_unlocked_l4(eval_res: Dict[str, Any], skill_id: str) -> bool:
    skills_map = eval_res.get("skills", {})
    s_eval = skills_map.get(skill_id)
    if not s_eval:
        return False
    status = s_eval.get("status")
    unlocked_set = eval_res.get("unlocked_skills")
    is_unlocked = (skill_id in unlocked_set) if unlocked_set is not None else (
        status not in ("locked", "locked_suspended")
    )
    return bool(is_unlocked and float(s_eval.get("effective_level", 0.0)) >= 4.0)


def grant_endorsement(
    conn: sqlite3.Connection,
    learner_id: int,
    skill_id: str,
    level: Any,
    approver_id: int,
    catalog: Dict[str, Any],
) -> Dict[str, Any]:
    if not isinstance(skill_id, str) or not skill_id.strip():
        raise ValidationError("skill_id is required.")
    sid = skill_id.strip()
    level_x2 = level_to_x2(level, allow_zero=False)

    skill_def = catalog.get("skills", {}).get(sid)
    if skill_def is None:
        raise NotFoundError(f"Skill '{sid}' not found in active curriculum.")
    if skill_def.get("disabled"):
        raise ValidationError(f"Skill '{sid}' is currently disabled.")

    now = utc_now_iso()
    with DB_LOCK:
        learner = get_user_by_id(conn, int(learner_id))
        if learner.get("archived_at") is not None:
            raise ConflictError("Cannot endorse an archived user.")
        approver = get_user_by_id(conn, int(approver_id))
        if approver.get("archived_at") is not None:
            raise ForbiddenError("Archived accounts cannot grant endorsements.")

        if approver["role"] == "admin":
            approver_was_admin = 1
        else:
            if approver["id"] == learner["id"]:
                raise ForbiddenError("Learners cannot endorse their own skills.")
            if level_x2 > 6:
                raise ForbiddenError("Levels above 3.0 (3.5 and 4.0) require an Admin.")
            approver_achieved = get_learner_achieved_levels(conn, approver["id"])
            approver_eval = _evaluate_graph(catalog, approver_achieved)
            if not _skill_is_unlocked_l4(approver_eval, sid):
                raise ForbiddenError(
                    "Peer approver must hold an active, unlocked Level 4.0 on this skill."
                )
            approver_was_admin = 0

        with conn:
            cur = conn.execute(
                """
                INSERT INTO endorsements
                  (learner_id, skill_id, level_x2, approver_id, approver_was_admin, created_at, revoked_by_batch_id)
                VALUES (?, ?, ?, ?, ?, ?, NULL)
                """,
                (learner["id"], sid, level_x2, approver["id"], approver_was_admin, now),
            )
            eid = cur.lastrowid

    return {
        "id": eid,
        "learner_id": learner["id"],
        "skill_id": sid,
        "level": x2_to_level(level_x2),
        "approver_id": approver["id"],
        "approver_name": approver["name"],
        "approver_was_admin": bool(approver_was_admin),
        "created_at": now,
    }


def get_eligible_approvers_by_skill(
    conn: sqlite3.Connection,
    learner_id: int,
    catalog: Dict[str, Any],
) -> Dict[str, List[Dict[str, Any]]]:
    users = [u for u in list_users_raw(conn) if not u.get("archived_at")]
    admins = [{"id": u["id"], "name": u["name"], "role": u["role"]} for u in users if u["role"] == "admin"]
    users_by_id = {u["id"]: u for u in users}

    with DB_LOCK:
        l4_candidates = conn.execute(
            """
            SELECT DISTINCT learner_id
            FROM endorsements
            WHERE level_x2 = 8 AND revoked_by_batch_id IS NULL AND learner_id != ?
            """,
            (learner_id,),
        ).fetchall()

    l4_peers_by_skill: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for row in l4_candidates:
        cid = row["learner_id"]
        peer_user = users_by_id.get(cid)
        if not peer_user or peer_user["role"] != "learner":
            continue
        achieved = get_learner_achieved_levels(conn, cid)
        eval_res = _evaluate_graph(catalog, achieved)
        for sid in catalog.get("skills", {}):
            if _skill_is_unlocked_l4(eval_res, sid):
                l4_peers_by_skill[sid].append(
                    {"id": peer_user["id"], "name": peer_user["name"], "role": peer_user["role"]}
                )

    result: Dict[str, List[Dict[str, Any]]] = {}
    for sid in catalog.get("skills", {}):
        peers = sorted(l4_peers_by_skill.get(sid, []), key=lambda p: p["name"].lower())
        result[sid] = list(admins) + peers
    return result


def build_learner_state(
    conn: sqlite3.Connection,
    learner_id: int,
    catalog: Dict[str, Any],
    include_approvers: bool = True,
    viewer_is_self: bool = False,
) -> Dict[str, Any]:
    learner = get_user_by_id(conn, learner_id)
    standings = get_learner_standings(conn, learner_id)
    achieved_levels = {
        sid: data["achieved_level"]
        for sid, data in standings.items()
        if data["achieved_level"] > 0.0
    }
    eval_res = _evaluate_graph(catalog, achieved_levels)
    active_ids = get_active_skill_ids(conn, learner_id)
    active_set = set(active_ids)

    with DB_LOCK:
        pending_rows = conn.execute(
            """
            SELECT id, domain_id, proposals_json, created_at
            FROM placement_submissions
            WHERE learner_id = ? AND status = 'pending'
            ORDER BY id DESC
            """,
            (learner_id,),
        ).fetchall()
    pending_quiz_by_domain: Dict[str, int] = {}
    pending_proposed_by_skill: Dict[str, float] = {}
    pending_created_by_skill: Dict[str, str] = {}
    for r in pending_rows:
        did = r["domain_id"]
        if did in pending_quiz_by_domain:
            continue
        pending_quiz_by_domain[did] = r["id"]
        sub_created = str(r["created_at"] or "")
        try:
            raw_proposals = json.loads(r["proposals_json"])
        except Exception:
            raw_proposals = []
        if isinstance(raw_proposals, list):
            for item in raw_proposals:
                if not isinstance(item, dict):
                    continue
                sid_prop = str(item.get("skill_id") or "").strip()
                if not sid_prop:
                    continue
                try:
                    lvl_prop = min(max(float(item.get("proposed_level", 0.0)), 0.0), 2.0)
                except (TypeError, ValueError):
                    lvl_prop = 0.0
                if lvl_prop > 0.0:
                    pending_proposed_by_skill[sid_prop] = max(
                        pending_proposed_by_skill.get(sid_prop, 0.0), lvl_prop
                    )
                    if sub_created and sub_created > pending_created_by_skill.get(sid_prop, ""):
                        pending_created_by_skill[sid_prop] = sub_created

    badge_data = compute_earned_badges(catalog, standings, eval_res)
    domain_badges_by_id = badge_data["domain_badges_by_id"]
    skill_badges_by_id = badge_data["skill_badges_by_id"]

    quizzes = catalog.get("quizzes", {})
    quiz_covered_by_domain: Dict[str, Set[str]] = {
        did: get_quiz_covered_skill_ids(q) for did, q in quizzes.items()
    }
    eval_domains = eval_res.get("domains", {})
    domains_out: List[Dict[str, Any]] = []
    for did, d_def in catalog.get("domains", {}).items():
        d_eval = eval_domains.get(did, {})
        quiz_obj = quizzes.get(did)
        dom_badge = domain_badges_by_id.get(did)
        domains_out.append(
            {
                "id": did,
                "name": d_def.get("name", did),
                "short_name": d_def.get("short_name", d_def.get("name", did)),
                "ring": d_def.get("ring", 1),
                "order": d_def.get("order", 999),
                "icon": d_def.get("icon", "circle"),
                "badge_icon": d_def.get("badge_icon") or None,
                "badge_earned": dom_badge is not None,
                "badge_earned_at": dom_badge["earned_at"] if dom_badge else None,
                "accent_hint": d_def.get("accent_hint", "#00ABA9"),
                "description": d_def.get("description", ""),
                "pack_id": d_def.get("pack_id", ""),
                "unlocked": bool(d_eval.get("unlocked", False)),
                "unmet_requirements": list(d_eval.get("unmet_requirements", [])),
                "stats": d_eval.get(
                    "stats", {"total": 0, "unlocked": 0, "proficient": 0, "mastered": 0}
                ),
                "has_quiz": did in quizzes,
                "quiz_schema_version": get_quiz_schema_version(quiz_obj),
                "pending_quiz_submission_id": pending_quiz_by_domain.get(did),
            }
        )
    domains_out.sort(key=lambda d: (d["ring"], d["order"], d["name"].lower()))

    eval_skills = eval_res.get("skills", {})
    skills_out: List[Dict[str, Any]] = []
    total_xp = 0
    for sid, s_def in catalog.get("skills", {}).items():
        s_eval = eval_skills.get(sid, {})
        standing = standings.get(sid)
        achieved = standing["achieved_level"] if standing else 0.0
        status = s_eval.get("status", "locked")
        if status == "mastered":
            status = "unlocked"
        effective = float(s_eval.get("effective_level", 0.0))
        xp_earned = xp_for_level(effective)
        total_xp += xp_earned
        dom_id = s_def.get("domain_id", "")
        raw_resources = s_def.get("resources")
        proposed_lvl = pending_proposed_by_skill.get(sid, 0.0)
        pending_proposed = proposed_lvl if proposed_lvl > effective else None
        endorsements_list = standing["endorsements"] if standing else []
        last_endorsement_at = str(endorsements_list[0].get("created_at") or "") if endorsements_list else ""
        last_pending_at = pending_created_by_skill.get(sid, "") if pending_proposed else ""
        last_activity_at = max(last_endorsement_at, last_pending_at) or None
        s_badge = skill_badges_by_id.get(sid)
        badge_tier = (
            "gold"
            if effective >= 4.0
            else ("solid" if effective >= 3.0 else ("preview" if effective >= 2.0 else None))
        )
        skills_out.append(
            {
                "id": sid,
                "domain_id": dom_id,
                "pack_id": s_def.get("pack_id", ""),
                "name": s_def.get("name", sid),
                "summary": s_def.get("summary", ""),
                "order": s_def.get("order", 999),
                "skill_type": s_def.get("skill_type") or "capability",
                "badge_icon": s_def.get("badge_icon") or None,
                "badge_tier": badge_tier,
                "badge_earned_at": s_badge["earned_at"] if s_badge else None,
                "resources": list(raw_resources) if isinstance(raw_resources, list) else [],
                "has_quiz_check": sid in quiz_covered_by_domain.get(dom_id, set()),
                "scale": s_def.get("scale", {}),
                "unlock_rules": s_def.get("unlock_rules"),
                "status": status,
                "achieved_level": achieved,
                "effective_level": effective,
                "pending_proposed_level": pending_proposed,
                "last_activity_at": last_activity_at,
                "xp_earned": xp_earned,
                "unmet_requirements": list(s_eval.get("unmet_requirements", [])),
                "pending_peer_endorsement": standing["pending_peer_endorsement"] if standing else None,
                "endorsements": endorsements_list,
                "is_active": sid in active_set,
                "is_overridden": bool(s_def.get("is_overridden", False)),
            }
        )
    skills_out.sort(key=lambda s: (s["domain_id"], s["order"], s["name"].lower()))

    approvers_map = get_eligible_approvers_by_skill(conn, learner_id, catalog) if include_approvers else {}
    valid_skill_ids = set(catalog.get("skills", {}).keys())
    xp_history = compute_xp_history(
        standings,
        valid_skill_ids,
        total_xp,
        origin_at=learner.get("created_at"),
    )

    rpg_summary = compute_rpg_summary(total_xp)
    celebrations_payload, _ = _evaluate_celebrations_for_state(
        conn,
        learner_id,
        catalog,
        rpg_summary,
        badge_data,
        domains_out,
        skills_out,
        viewer_is_self=viewer_is_self,
    )

    tree_prefs = get_user_tree_preferences(conn, learner_id)
    visible_tree_ids = resolve_user_visible_tree_ids(
        catalog, tree_prefs, achieved_levels, active_ids
    )
    visible_tree_set = set(visible_tree_ids)
    trees_out: List[Dict[str, Any]] = []
    for t in catalog.get("trees", []):
        tid = str(t.get("id") or "")
        dom_ids = list(t.get("domain_ids") or [])
        dom_set = set(dom_ids)
        t_skills = [s for s in skills_out if s["domain_id"] in dom_set]
        earned_skill_count = sum(1 for s in t_skills if s["achieved_level"] > 0.0)
        earned_badge_count = sum(1 for s in t_skills if s["effective_level"] >= 3.0) + sum(
            1 for d in domains_out if d["id"] in dom_set and d.get("badge_earned")
        )
        trees_out.append(
            {
                **t,
                "description": str(t.get("description") or ""),
                "domain_count": len(dom_ids),
                "skill_count": len(t_skills),
                "visible": tid in visible_tree_set,
                "earned_skill_count": earned_skill_count,
                "earned_badge_count": earned_badge_count,
            }
        )

    return {
        "learner": {"id": learner["id"], "name": learner["name"], "role": learner["role"]},
        "rpg": rpg_summary,
        "rank_ladder": build_rank_ladder(rpg_summary["level"]),
        "xp_history": xp_history,
        "badges": badge_data["badges"],
        "custom_icons": catalog.get("icons", {}),
        "celebrations": celebrations_payload,
        "ring_breadth": eval_res.get("ring_breadth", {}),
        "ring_breadth_by_tree": eval_res.get("ring_breadth_by_tree", {}),
        "trees": trees_out,
        "visible_tree_ids": visible_tree_ids,
        "active_skill_ids": [sid for sid in active_ids if sid in valid_skill_ids],
        "domains": domains_out,
        "skills": skills_out,
        "eligible_approvers_by_skill": approvers_map,
    }


def get_latest_placement_submission(
    conn: sqlite3.Connection,
    learner_id: int,
    domain_id: str,
) -> Optional[Dict[str, Any]]:
    with DB_LOCK:
        row = conn.execute(
            """
            SELECT id, learner_id, domain_id, proposals_json, status, created_at, reviewed_at
            FROM placement_submissions
            WHERE learner_id = ? AND domain_id = ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (learner_id, domain_id),
        ).fetchone()
    if row is None:
        return None
    try:
        proposals = json.loads(row["proposals_json"])
    except (TypeError, ValueError):
        proposals = []
    return {
        "id": row["id"],
        "learner_id": row["learner_id"],
        "domain_id": row["domain_id"],
        "proposals": proposals if isinstance(proposals, list) else [],
        "status": row["status"],
        "created_at": row["created_at"],
        "reviewed_at": row["reviewed_at"],
    }


def submit_placement_quiz(
    conn: sqlite3.Connection,
    learner_id: int,
    domain_id: str,
    proposals: Any,
    catalog: Dict[str, Any],
    confirmed_by_admin_id: Optional[int] = None,
) -> Dict[str, Any]:
    if domain_id not in catalog.get("domains", {}):
        raise NotFoundError(f"Domain '{domain_id}' not found.")
    if not isinstance(proposals, list) or len(proposals) == 0:
        raise ValidationError("proposals must be a non-empty list.")

    learner = get_user_by_id(conn, int(learner_id))
    if learner.get("archived_at") is not None:
        raise ConflictError("Cannot submit placement quizzes for an archived user.")

    confirmed_admin: Optional[Dict[str, Any]] = None
    if confirmed_by_admin_id is not None:
        confirmed_admin = get_user_by_id(conn, int(confirmed_by_admin_id))
        if confirmed_admin.get("archived_at") is not None or confirmed_admin["role"] != "admin":
            raise ForbiddenError("Only an Admin Guide can immediately confirm placement quizzes.")

    skills_map = catalog.get("skills", {})
    cleaned: List[Dict[str, Any]] = []
    cleaned_x2: List[Tuple[str, int]] = []
    seen: Set[str] = set()
    for item in proposals:
        if not isinstance(item, dict):
            raise ValidationError("Each proposal must be an object.")
        sid = str(item.get("skill_id", "")).strip()
        if not sid or sid not in skills_map:
            raise ValidationError(f"Unknown skill_id in proposals: '{sid}'.")
        if skills_map[sid].get("domain_id") != domain_id:
            raise ValidationError(f"Skill '{sid}' does not belong to domain '{domain_id}'.")
        if sid in seen:
            continue
        seen.add(sid)
        raw_x2 = level_to_x2(item.get("proposed_level", 0.0), allow_zero=True)
        # Strict Level 2.0 hard clamp for placement quizzes (level_x2 <= 4)
        clamped_x2 = min(raw_x2, 4)
        clamped_level = x2_to_level(clamped_x2)
        entry: Dict[str, Any] = {"skill_id": sid, "proposed_level": clamped_level}
        if item.get("score") is not None:
            score_str = str(item["score"]).strip()
            if score_str:
                entry["score"] = score_str
        if "safety_review_required" in item and item["safety_review_required"] is not None:
            entry["safety_review_required"] = bool(item["safety_review_required"])
        cleaned.append(entry)
        cleaned_x2.append((sid, clamped_x2))

    now = utc_now_iso()
    payload = json.dumps(cleaned)
    with DB_LOCK:
        with conn:
            # At most one pending approval per (learner, domain): replace any prior pending submission
            conn.execute(
                """
                DELETE FROM placement_submissions
                WHERE learner_id = ? AND domain_id = ? AND status = 'pending'
                """,
                (learner_id, domain_id),
            )
            if confirmed_admin is not None:
                cur = conn.execute(
                    """
                    INSERT INTO placement_submissions
                      (learner_id, domain_id, proposals_json, status, created_at, reviewed_by_admin_id, reviewed_at)
                    VALUES (?, ?, ?, 'reviewed', ?, ?, ?)
                    """,
                    (learner_id, domain_id, payload, now, confirmed_admin["id"], now),
                )
                sub_id = cur.lastrowid
                for sid, clamped_x2 in cleaned_x2:
                    if clamped_x2 > 0:
                        conn.execute(
                            """
                            INSERT INTO endorsements
                              (learner_id, skill_id, level_x2, approver_id, approver_was_admin, created_at, revoked_by_batch_id)
                            VALUES (?, ?, ?, ?, 1, ?, NULL)
                            """,
                            (learner_id, sid, clamped_x2, confirmed_admin["id"], now),
                        )
            else:
                cur = conn.execute(
                    """
                    INSERT INTO placement_submissions
                      (learner_id, domain_id, proposals_json, status, created_at)
                    VALUES (?, ?, ?, 'pending', ?)
                    """,
                    (learner_id, domain_id, payload, now),
                )
                sub_id = cur.lastrowid

    if confirmed_admin is not None:
        return {
            "id": sub_id,
            "learner_id": learner_id,
            "domain_id": domain_id,
            "proposals": cleaned,
            "status": "reviewed",
            "created_at": now,
            "reviewed_by_admin_id": confirmed_admin["id"],
            "reviewed_at": now,
        }

    return {
        "id": sub_id,
        "learner_id": learner_id,
        "domain_id": domain_id,
        "proposals": cleaned,
        "status": "pending",
        "created_at": now,
    }


def list_pending_placements(conn: sqlite3.Connection, catalog: Dict[str, Any]) -> List[Dict[str, Any]]:
    with DB_LOCK:
        rows = conn.execute(
            """
            SELECT p.*, u.name AS learner_name
            FROM placement_submissions p
            JOIN users u ON u.id = p.learner_id
            WHERE p.status = 'pending'
            ORDER BY p.created_at ASC, p.id ASC
            """
        ).fetchall()

    # Keep only the newest pending row per (learner_id, domain_id) in memory without writing on GET.
    latest_by_pair: Dict[Tuple[int, str], sqlite3.Row] = {}
    for r in rows:
        latest_by_pair[(r["learner_id"], r["domain_id"])] = r
    deduped_rows = sorted(latest_by_pair.values(), key=lambda r: (r["created_at"], r["id"]))

    domains_map = catalog.get("domains", {})
    skills_map = catalog.get("skills", {})
    achieved_cache: Dict[int, Dict[str, float]] = {}
    out: List[Dict[str, Any]] = []
    for r in deduped_rows:
        did = r["domain_id"]
        d_def = domains_map.get(did, {})
        lid = r["learner_id"]
        if lid not in achieved_cache:
            achieved_cache[lid] = get_learner_achieved_levels(conn, lid)
        achieved_map = achieved_cache[lid]
        try:
            raw_proposals = json.loads(r["proposals_json"])
        except (TypeError, ValueError):
            raw_proposals = []
        if not isinstance(raw_proposals, list):
            raw_proposals = []
        enriched = []
        for p in raw_proposals:
            sid = p["skill_id"]
            s_def = skills_map.get(sid, {})
            prop_out: Dict[str, Any] = {
                "skill_id": sid,
                "skill_name": s_def.get("name", sid),
                "proposed_level": min(float(p["proposed_level"]), 2.0),
                "current_level": achieved_map.get(sid, 0.0),
                "safety_review_required": bool(p.get("safety_review_required", False)),
            }
            if p.get("score") is not None:
                prop_out["score"] = p["score"]
            enriched.append(prop_out)
        out.append(
            {
                "id": r["id"],
                "learner_id": r["learner_id"],
                "learner_name": r["learner_name"],
                "domain_id": did,
                "domain_name": d_def.get("name", did),
                "proposals": enriched,
                "status": r["status"],
                "created_at": r["created_at"],
            }
        )
    return out


def review_placement_submission(
    conn: sqlite3.Connection,
    submission_id: int,
    admin_id: int,
    decisions: Any,
    catalog: Dict[str, Any],
) -> Dict[str, Any]:
    if not isinstance(decisions, list):
        raise ValidationError("decisions must be a list.")

    with DB_LOCK:
        row = conn.execute(
            "SELECT * FROM placement_submissions WHERE id = ?",
            (submission_id,),
        ).fetchone()
    if row is None:
        raise NotFoundError("Placement submission not found.")
    if row["status"] != "pending":
        raise ConflictError("Placement submission has already been reviewed.")

    skills_map = catalog.get("skills", {})
    sub_domain_id = row["domain_id"]
    validated_decisions: List[Tuple[str, int]] = []
    seen_sids: Set[str] = set()
    for item in decisions:
        if not isinstance(item, dict):
            raise ValidationError("Each decision must be an object.")
        sid = str(item.get("skill_id", "")).strip()
        if not sid or sid not in skills_map:
            raise ValidationError(f"Unknown skill_id in decisions: '{sid}'.")
        if skills_map[sid].get("domain_id") != sub_domain_id:
            raise ValidationError(f"Skill '{sid}' does not belong to domain '{sub_domain_id}'.")
        if sid in seen_sids:
            continue
        seen_sids.add(sid)
        x2 = level_to_x2(item.get("approved_level", 0.0), allow_zero=True)
        validated_decisions.append((sid, x2))

    now = utc_now_iso()
    created_count = 0
    with DB_LOCK:
        # Re-check status inside lock to avoid concurrent double-review or concurrent replacement
        fresh = conn.execute(
            "SELECT status, learner_id FROM placement_submissions WHERE id = ?",
            (submission_id,),
        ).fetchone()
        if fresh is None:
            raise NotFoundError("Placement submission not found or was replaced by a newer submission.")
        if fresh["status"] != "pending":
            raise ConflictError("Placement submission has already been reviewed.")
        with conn:
            for sid, x2 in validated_decisions:
                if x2 > 0:
                    conn.execute(
                        """
                        INSERT INTO endorsements
                          (learner_id, skill_id, level_x2, approver_id, approver_was_admin, created_at, revoked_by_batch_id)
                        VALUES (?, ?, ?, ?, 1, ?, NULL)
                        """,
                        (fresh["learner_id"], sid, x2, admin_id, now),
                    )
                    created_count += 1
            conn.execute(
                """
                UPDATE placement_submissions
                SET status = 'reviewed', reviewed_by_admin_id = ?, reviewed_at = ?
                WHERE id = ?
                """,
                (admin_id, now, submission_id),
            )

    return {
        "submission": {
            "id": submission_id,
            "learner_id": row["learner_id"],
            "domain_id": row["domain_id"],
            "status": "reviewed",
            "reviewed_by_admin_id": admin_id,
            "reviewed_at": now,
        },
        "endorsements_created": created_count,
    }


def list_admin_users_with_stats(conn: sqlite3.Connection, catalog: Dict[str, Any]) -> List[Dict[str, Any]]:
    users = list_users_raw(conn)
    with DB_LOCK:
        grant_rows = conn.execute(
            """
            SELECT approver_id, COUNT(*) AS cnt
            FROM endorsements
            WHERE revoked_by_batch_id IS NULL
            GROUP BY approver_id
            """
        ).fetchall()
        active_rows = conn.execute(
            "SELECT user_id, COUNT(*) AS cnt FROM active_skills GROUP BY user_id"
        ).fetchall()

    grants_by_user = {r["approver_id"]: r["cnt"] for r in grant_rows}
    active_by_user = {r["user_id"]: r["cnt"] for r in active_rows}

    result: List[Dict[str, Any]] = []
    for u in users:
        achieved = get_learner_achieved_levels(conn, u["id"])
        eval_res = _evaluate_graph(catalog, achieved)
        total_xp = 0
        l4_count = 0
        for sid in catalog.get("skills", {}):
            s_eval = eval_res.get("skills", {}).get(sid, {})
            eff = float(s_eval.get("effective_level", 0.0))
            total_xp += xp_for_level(eff)
            if _skill_is_unlocked_l4(eval_res, sid):
                l4_count += 1
        rpg = compute_rpg_summary(total_xp)
        entry = dict(u)
        entry.update(
            {
                "total_xp": rpg["total_xp"],
                "level": rpg["level"],
                "rank_title": rpg["rank_title"],
                "l4_count": l4_count,
                "endorsements_granted": grants_by_user.get(u["id"], 0),
                "active_skill_count": active_by_user.get(u["id"], 0),
            }
        )
        result.append(entry)
    return result


def _parse_iso_dt(value: Optional[str], field_name: str) -> Optional[datetime]:
    if value is None:
        return None
    raw = str(value).strip()
    if not raw:
        return None
    if len(raw) == 10 and raw[4] == "-" and raw[7] == "-":
        raw = f"{raw}T00:00:00Z"
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(raw)
    except ValueError as exc:
        raise ValidationError(f"Invalid ISO timestamp for {field_name}.") from exc
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _select_rollback_endorsements(
    conn: sqlite3.Connection,
    mode: str,
    target_approver_a: int,
    target_approver_b: Optional[int] = None,
    skill_id: Optional[str] = None,
    since_ts: Optional[str] = None,
    until_ts: Optional[str] = None,
) -> Tuple[List[sqlite3.Row], Optional[str], Optional[str]]:
    if mode not in ("single", "pair"):
        raise ValidationError("Rollback mode must be 'single' or 'pair'.")

    try:
        app_a = int(target_approver_a)
    except (TypeError, ValueError) as exc:
        raise ValidationError("target_approver_a is required.") from exc
    get_user_by_id(conn, app_a)

    app_b: Optional[int] = None
    if mode == "pair":
        if target_approver_b is None:
            raise ValidationError("target_approver_b is required for pair mode.")
        try:
            app_b = int(target_approver_b)
        except (TypeError, ValueError) as exc:
            raise ValidationError("Invalid target_approver_b.") from exc
        if app_b == app_a:
            raise ValidationError("target_approver_a and target_approver_b must be distinct users.")
        get_user_by_id(conn, app_b)

    since_dt = _parse_iso_dt(since_ts, "since_ts")
    until_dt = _parse_iso_dt(until_ts, "until_ts")
    clean_skill = skill_id.strip() if isinstance(skill_id, str) and skill_id.strip() else None

    with DB_LOCK:
        if mode == "single":
            rows = conn.execute(
                """
                SELECT e.*, lu.name AS learner_name, au.name AS approver_name
                FROM endorsements e
                JOIN users lu ON lu.id = e.learner_id
                JOIN users au ON au.id = e.approver_id
                WHERE e.revoked_by_batch_id IS NULL AND e.approver_id = ?
                ORDER BY e.created_at ASC, e.id ASC
                """,
                (app_a,),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT e.*, lu.name AS learner_name, au.name AS approver_name
                FROM endorsements e
                JOIN users lu ON lu.id = e.learner_id
                JOIN users au ON au.id = e.approver_id
                WHERE e.revoked_by_batch_id IS NULL AND e.approver_id IN (?, ?)
                ORDER BY e.created_at ASC, e.id ASC
                """,
                (app_a, app_b),
            ).fetchall()

    filtered: List[sqlite3.Row] = []
    for r in rows:
        if clean_skill and r["skill_id"] != clean_skill:
            continue
        created_dt = _parse_iso_dt(r["created_at"], "created_at")
        if since_dt and created_dt and created_dt < since_dt:
            continue
        if until_dt and created_dt and created_dt > until_dt:
            continue
        filtered.append(r)

    if mode == "single":
        return (
            filtered,
            since_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if since_dt else None,
            until_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if until_dt else None,
        )

    approvers_by_pair: Dict[Tuple[int, str], Set[int]] = defaultdict(set)
    for r in filtered:
        approvers_by_pair[(r["learner_id"], r["skill_id"])].add(r["approver_id"])

    colluding_pairs = {
        pair for pair, approvers in approvers_by_pair.items() if app_a in approvers and app_b in approvers
    }
    selected = [r for r in filtered if (r["learner_id"], r["skill_id"]) in colluding_pairs]
    return (
        selected,
        since_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if since_dt else None,
        until_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if until_dt else None,
    )


def _fallback_evaluate(catalog: Optional[Dict[str, Any]], achieved: Dict[str, float]) -> Dict[str, Any]:
    if catalog is not None:
        return _evaluate_graph(catalog, achieved)
    skills_out = {}
    for sid, lvl in achieved.items():
        skills_out[sid] = {
            "status": "unlocked" if lvl > 0 else "locked",
            "achieved_level": lvl,
            "effective_level": lvl,
        }
    return {"skills": skills_out, "domains": {}}


def preview_rollback(
    conn: sqlite3.Connection,
    mode: str,
    target_approver_a: int,
    target_approver_b: Optional[int] = None,
    skill_id: Optional[str] = None,
    since_ts: Optional[str] = None,
    until_ts: Optional[str] = None,
    catalog: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    targets, _, _ = _select_rollback_endorsements(
        conn, mode, target_approver_a, target_approver_b, skill_id, since_ts, until_ts
    )
    target_ids = {r["id"] for r in targets}
    affected_learners_ids = sorted({r["learner_id"] for r in targets})

    skills_meta = catalog.get("skills", {}) if catalog else {}
    affected_learners: List[Dict[str, Any]] = []
    total_skill_drops = 0
    total_newly_suspended = 0

    for lid in affected_learners_ids:
        learner = get_user_by_id(conn, lid)
        all_active = _fetch_active_endorsements_for_learner(conn, lid)

        by_skill_before: Dict[str, List[sqlite3.Row]] = defaultdict(list)
        by_skill_after: Dict[str, List[sqlite3.Row]] = defaultdict(list)
        for r in all_active:
            by_skill_before[r["skill_id"]].append(r)
            if r["id"] not in target_ids:
                by_skill_after[r["skill_id"]].append(r)

        before_achieved = {
            sid: compute_skill_standing(rows)["achieved_level"]
            for sid, rows in by_skill_before.items()
        }
        after_achieved = {
            sid: compute_skill_standing(rows)["achieved_level"]
            for sid, rows in by_skill_after.items()
        }
        before_achieved = {k: v for k, v in before_achieved.items() if v > 0.0}
        after_achieved = {k: v for k, v in after_achieved.items() if v > 0.0}

        before_eval = _fallback_evaluate(catalog, before_achieved)
        after_eval = _fallback_evaluate(catalog, after_achieved)

        all_sids = set(skills_meta.keys()) | set(before_achieved.keys()) | set(after_achieved.keys())
        before_xp = sum(
            xp_for_level(float(before_eval["skills"].get(sid, {}).get("effective_level", 0.0)))
            for sid in all_sids
        )
        after_xp = sum(
            xp_for_level(float(after_eval["skills"].get(sid, {}).get("effective_level", 0.0)))
            for sid in all_sids
        )

        skill_drops: List[Dict[str, Any]] = []
        newly_suspended: List[Dict[str, Any]] = []
        for sid in sorted(all_sids):
            b_s = before_eval["skills"].get(sid, {})
            a_s = after_eval["skills"].get(sid, {})
            b_ach = before_achieved.get(sid, 0.0)
            a_ach = after_achieved.get(sid, 0.0)
            b_eff = float(b_s.get("effective_level", b_ach))
            a_eff = float(a_s.get("effective_level", a_ach))
            b_stat = b_s.get("status", "unlocked" if b_ach > 0 else "locked")
            a_stat = a_s.get("status", "unlocked" if a_ach > 0 else "locked")
            s_name = skills_meta.get(sid, {}).get("name", sid)

            if b_ach != a_ach or b_eff != a_eff:
                skill_drops.append(
                    {
                        "skill_id": sid,
                        "skill_name": s_name,
                        "before_achieved": b_ach,
                        "after_achieved": a_ach,
                        "before_effective": b_eff,
                        "after_effective": a_eff,
                        "before_status": b_stat,
                        "after_status": a_stat,
                    }
                )
            if a_stat == "locked_suspended" and b_stat != "locked_suspended":
                newly_suspended.append(
                    {
                        "skill_id": sid,
                        "skill_name": s_name,
                        "achieved_level": a_ach,
                        "before_status": b_stat,
                        "after_status": a_stat,
                    }
                )

        total_skill_drops += len(skill_drops)
        total_newly_suspended += len(newly_suspended)
        affected_learners.append(
            {
                "learner_id": lid,
                "learner_name": learner["name"],
                "before_rpg": compute_rpg_summary(before_xp),
                "after_rpg": compute_rpg_summary(after_xp),
                "xp_delta": after_xp - before_xp,
                "skill_drops": skill_drops,
                "newly_suspended_skills": newly_suspended,
            }
        )

    return {
        "mode": mode,
        "affected_endorsement_count": len(target_ids),
        "affected_endorsement_ids": sorted(target_ids),
        "affected_learner_count": len(affected_learners),
        "total_skill_drops": total_skill_drops,
        "total_newly_suspended": total_newly_suspended,
        "affected_learners": affected_learners,
    }


def _serialize_batch(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "mode": row["mode"],
        "target_approver_a": row["target_approver_a"],
        "target_approver_a_name": row["target_approver_a_name"] if "target_approver_a_name" in row.keys() else None,
        "target_approver_b": row["target_approver_b"],
        "target_approver_b_name": row["target_approver_b_name"] if "target_approver_b_name" in row.keys() else None,
        "skill_id": row["skill_id"],
        "since_ts": row["since_ts"],
        "until_ts": row["until_ts"],
        "reason": row["reason"],
        "created_by_admin_id": row["created_by_admin_id"],
        "created_by_admin_name": row["created_by_admin_name"] if "created_by_admin_name" in row.keys() else None,
        "created_at": row["created_at"],
        "undone_at": row["undone_at"],
        "undone_by_admin_id": row["undone_by_admin_id"],
        "undone_by_admin_name": row["undone_by_admin_name"] if "undone_by_admin_name" in row.keys() else None,
        "affected_count": row["affected_count"] if "affected_count" in row.keys() else 0,
    }


def commit_rollback(
    conn: sqlite3.Connection,
    admin_id: int,
    mode: str = "",
    target_approver_a: Optional[int] = None,
    target_approver_b: Optional[int] = None,
    skill_id: Optional[str] = None,
    since_ts: Optional[str] = None,
    until_ts: Optional[str] = None,
    reason: str = "",
    endorsement_ids: Optional[List[int]] = None,
) -> Dict[str, Any]:
    clean_reason = str(reason or "").strip()
    clean_skill = skill_id.strip() if isinstance(skill_id, str) and skill_id.strip() else None

    with DB_LOCK:
        if endorsement_ids is not None:
            if not isinstance(endorsement_ids, list) or len(endorsement_ids) == 0:
                raise ValidationError("Select at least one active sign-off to roll back.")
            clean_ids: List[int] = []
            seen_ids: set[int] = set()
            for raw_id in endorsement_ids:
                try:
                    eid = int(raw_id)
                except (TypeError, ValueError) as exc:
                    raise ValidationError(f"Invalid endorsement id: {raw_id!r}") from exc
                if eid > 0 and eid not in seen_ids:
                    seen_ids.add(eid)
                    clean_ids.append(eid)
            if not clean_ids:
                raise ValidationError("Select at least one active sign-off to roll back.")

            found_rows: List[sqlite3.Row] = []
            for start in range(0, len(clean_ids), 500):
                chunk = clean_ids[start : start + 500]
                placeholders = ",".join("?" for _ in chunk)
                found_rows.extend(
                    conn.execute(
                        f"""
                        SELECT id, approver_id, skill_id
                        FROM endorsements
                        WHERE id IN ({placeholders}) AND revoked_by_batch_id IS NULL
                        """,
                        tuple(chunk),
                    ).fetchall()
                )
            if not found_rows:
                raise ValidationError("No active endorsements match the selected sign-offs.")

            target_ids = [r["id"] for r in found_rows]
            unique_approvers = sorted({int(r["approver_id"]) for r in found_rows})
            if target_approver_a is not None and str(target_approver_a).strip() != "":
                try:
                    app_a = int(target_approver_a)
                except (TypeError, ValueError) as exc:
                    raise ValidationError("Invalid target_approver_a.") from exc
                get_user_by_id(conn, app_a)
            else:
                app_a = unique_approvers[0]

            if target_approver_b is not None and str(target_approver_b).strip() != "":
                try:
                    parsed_b = int(target_approver_b)
                except (TypeError, ValueError) as exc:
                    raise ValidationError("Invalid target_approver_b.") from exc
                if parsed_b != app_a:
                    get_user_by_id(conn, parsed_b)
                    app_b: Optional[int] = parsed_b
                else:
                    app_b = None
            elif len(unique_approvers) > 1:
                app_b = next((a for a in unique_approvers if a != app_a), None)
            else:
                app_b = None
            eff_mode = "pair" if app_b is not None else "single"
            since_dt = _parse_iso_dt(since_ts, "since_ts")
            until_dt = _parse_iso_dt(until_ts, "until_ts")
            norm_since = since_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if since_dt else None
            norm_until = until_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if until_dt else None
        else:
            targets, norm_since, norm_until = _select_rollback_endorsements(
                conn, mode, target_approver_a, target_approver_b, clean_skill, since_ts, until_ts
            )
            if not targets:
                raise ValidationError("No active endorsements match the rollback criteria.")
            target_ids = [r["id"] for r in targets]
            eff_mode = mode
            app_a = int(target_approver_a)
            app_b = int(target_approver_b) if mode == "pair" and target_approver_b is not None else None

        now = utc_now_iso()

        with conn:
            cur = conn.execute(
                """
                INSERT INTO revocation_batches
                  (mode, target_approver_a, target_approver_b, skill_id, since_ts, until_ts,
                   reason, created_by_admin_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (eff_mode, app_a, app_b, clean_skill, norm_since, norm_until, clean_reason, admin_id, now),
            )
            batch_id = cur.lastrowid
            revoked_count = 0
            for start in range(0, len(target_ids), 500):
                chunk = target_ids[start : start + 500]
                placeholders = ",".join("?" for _ in chunk)
                upd = conn.execute(
                    f"""
                    UPDATE endorsements
                    SET revoked_by_batch_id = ?
                    WHERE id IN ({placeholders}) AND revoked_by_batch_id IS NULL
                    """,
                    (batch_id, *chunk),
                )
                revoked_count += max(0, upd.rowcount)

        batch_row = _fetch_batch_row(conn, batch_id)

    return {"batch": _serialize_batch(batch_row), "revoked_count": revoked_count}


def _fetch_batch_row(conn: sqlite3.Connection, batch_id: int) -> Optional[sqlite3.Row]:
    return conn.execute(
        """
        SELECT b.*,
               ua.name AS target_approver_a_name,
               ub.name AS target_approver_b_name,
               ca.name AS created_by_admin_name,
               ua2.name AS undone_by_admin_name,
               (SELECT COUNT(*) FROM endorsements e WHERE e.revoked_by_batch_id = b.id) AS affected_count
        FROM revocation_batches b
        JOIN users ua ON ua.id = b.target_approver_a
        LEFT JOIN users ub ON ub.id = b.target_approver_b
        JOIN users ca ON ca.id = b.created_by_admin_id
        LEFT JOIN users ua2 ON ua2.id = b.undone_by_admin_id
        WHERE b.id = ?
        """,
        (batch_id,),
    ).fetchone()


def undo_rollback(conn: sqlite3.Connection, batch_id: int, admin_id: int) -> Dict[str, Any]:
    now = utc_now_iso()
    with DB_LOCK:
        row = _fetch_batch_row(conn, batch_id)
        if row is None:
            raise NotFoundError("Rollback batch not found.")
        if row["undone_at"] is not None:
            raise ConflictError("Rollback batch has already been undone.")
        with conn:
            cur = conn.execute(
                "UPDATE endorsements SET revoked_by_batch_id = NULL WHERE revoked_by_batch_id = ?",
                (batch_id,),
            )
            restored_count = cur.rowcount
            conn.execute(
                """
                UPDATE revocation_batches
                SET undone_at = ?, undone_by_admin_id = ?
                WHERE id = ?
                """,
                (now, admin_id, batch_id),
            )
        updated = _fetch_batch_row(conn, batch_id)
    return {"batch": _serialize_batch(updated), "restored_count": restored_count}


def get_audit_log(
    conn: sqlite3.Connection,
    approver_id: Optional[int] = None,
    learner_id: Optional[int] = None,
    skill_id: Optional[str] = None,
    include_revoked: bool = True,
) -> Dict[str, Any]:
    clauses: List[str] = []
    params: List[Any] = []
    if approver_id is not None:
        clauses.append("e.approver_id = ?")
        params.append(int(approver_id))
    if learner_id is not None:
        clauses.append("e.learner_id = ?")
        params.append(int(learner_id))
    if skill_id:
        clauses.append("e.skill_id = ?")
        params.append(skill_id.strip())
    if not include_revoked:
        clauses.append("e.revoked_by_batch_id IS NULL")

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    with DB_LOCK:
        e_rows = conn.execute(
            f"""
            SELECT e.*,
                   lu.name AS learner_name,
                   au.name AS approver_name
            FROM endorsements e
            JOIN users lu ON lu.id = e.learner_id
            JOIN users au ON au.id = e.approver_id
            {where_sql}
            ORDER BY e.created_at DESC, e.id DESC
            """,
            tuple(params),
        ).fetchall()

        b_rows = conn.execute(
            """
            SELECT b.*,
                   ua.name AS target_approver_a_name,
                   ub.name AS target_approver_b_name,
                   ca.name AS created_by_admin_name,
                   ua2.name AS undone_by_admin_name,
                   (SELECT COUNT(*) FROM endorsements e WHERE e.revoked_by_batch_id = b.id) AS affected_count
            FROM revocation_batches b
            JOIN users ua ON ua.id = b.target_approver_a
            LEFT JOIN users ub ON ub.id = b.target_approver_b
            JOIN users ca ON ca.id = b.created_by_admin_id
            LEFT JOIN users ua2 ON ua2.id = b.undone_by_admin_id
            ORDER BY b.id DESC
            """
        ).fetchall()

    endorsements_out = [
        {
            "id": r["id"],
            "learner_id": r["learner_id"],
            "learner_name": r["learner_name"],
            "skill_id": r["skill_id"],
            "level": x2_to_level(r["level_x2"]),
            "approver_id": r["approver_id"],
            "approver_name": r["approver_name"],
            "approver_was_admin": bool(r["approver_was_admin"]),
            "created_at": r["created_at"],
            "revoked_by_batch_id": r["revoked_by_batch_id"],
        }
        for r in e_rows
    ]
    batches_out = [_serialize_batch(b) for b in b_rows]

    return {"endorsements": endorsements_out, "revocation_batches": batches_out}
