#!/usr/bin/env python3
"""CLI validator for LifeCurriculum pack manifests, domains, skills, quizzes, and unlock DAG."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from lc_engine.graph import evaluate_learner_graph, validate_catalog
from lc_engine.packs import get_packs_dir, load_catalog


def _is_empty_rule(rule: Any) -> bool:
    if rule is None:
        return True
    if isinstance(rule, dict):
        if len(rule) == 0:
            return True
        if "all_of" in rule and isinstance(rule["all_of"], list) and len(rule["all_of"]) == 0:
            return True
        if "any_of" in rule and isinstance(rule["any_of"], list) and len(rule["any_of"]) == 0:
            return True
    return False


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Validate all LifeCurriculum packs, skills, quizzes, and unlock DAG."
    )
    parser.add_argument(
        "--packs-dir",
        type=Path,
        default=None,
        help="Optional packs directory (defaults to LC_PACKS_DIR or ./packs).",
    )
    args = parser.parse_args(argv)

    packs_dir = get_packs_dir(args.packs_dir)
    if not packs_dir.is_dir():
        print(f"ERROR: Packs directory does not exist: {packs_dir}", file=sys.stderr)
        return 1

    try:
        catalog = load_catalog(None, packs_dir=packs_dir, include_disabled=True)
    except (json.JSONDecodeError, OSError, ValueError) as exc:
        print(f"ERROR: Failed to load packs from {packs_dir}: {exc}", file=sys.stderr)
        return 1

    packs = catalog["packs"]
    domains = catalog["domains"]
    skills = catalog["skills"]
    quizzes = catalog["quizzes"]

    errors = validate_catalog(catalog)
    if not packs:
        errors.append(f"No curriculum packs found in {packs_dir}.")

    ring_counts = {1: 0, 2: 0, 3: 0}
    for dom in domains.values():
        r = dom.get("ring")
        if r in ring_counts:
            ring_counts[r] += 1

    ring1_domains = {did for did, dom in domains.items() if dom.get("ring") == 1}
    ring1_root_skills = sorted(
        sid
        for sid, sk in skills.items()
        if sk.get("domain_id") in ring1_domains and _is_empty_rule(sk.get("unlock_rules"))
    )

    quiz_skill_ids: set[str] = set()
    for quiz in quizzes.values():
        for q in quiz.get("questions") or []:
            if isinstance(q, dict) and q.get("skill_id"):
                quiz_skill_ids.add(str(q["skill_id"]))

    # Also verify Day-1 evaluation runs cleanly
    day1_eval = evaluate_learner_graph(catalog, {})

    print("LifeCurriculum Pack Validation Report")
    print("=====================================")
    print(f"Packs directory : {packs_dir}")
    print(
        f"Packs ({len(packs)})      : "
        + (", ".join(f"{p['id']}@{p.get('version', '?')}" for p in packs.values()) or "none")
    )
    print(
        f"Domains ({len(domains)})    : "
        f"Ring 1={ring_counts[1]}, Ring 2={ring_counts[2]}, Ring 3={ring_counts[3]}"
    )
    print(f"Skills ({len(skills)})")
    print(
        f"Ring 1 roots    : {len(ring1_root_skills)} Day-1 unlocked root skills"
        + (f" ({len(day1_eval['unlocked_skills'])} total Day-1 unlocked)" if skills else "")
    )
    print(
        f"Quiz coverage   : {len(quizzes)}/{len(domains)} domains with quiz.json, "
        f"{len(quiz_skill_ids)}/{len(skills)} skills covered"
    )

    if errors:
        print(f"\nValidation FAILED ({len(errors)} error(s)):")
        for idx, err in enumerate(errors, start=1):
            print(f"  {idx}. {err}")
        return 1

    print("\nValidation PASSED: 0 errors.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
