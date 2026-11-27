"""Composable unlock-rule evaluator, cycle detector, and catalog validator."""

from __future__ import annotations

from typing import Any, Optional

_VALID_SCALE_KEYS = {"2.0", "3.0", "4.0"}
_VALID_HALF_STEPS = {0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0}
_VALID_QUIZ_LEVELS = {0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0}


def _is_number(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool)


def _dedup_preserve_order(items: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def _eval_rule_node(
    rule: Any,
    enabled_domains: dict[str, dict[str, Any]],
    enabled_skills: dict[str, dict[str, Any]],
    disabled_domains: set[str],
    disabled_skills: set[str],
    unlocked_domains: set[str],
    effective_level: dict[str, float],
) -> tuple[bool, list[str]]:
    """Evaluate a recursive unlock_rules node, returning (is_met, unmet_reasons)."""
    if rule is None:
        return True, []
    if not isinstance(rule, dict) or len(rule) == 0:
        return True, []

    if "all_of" in rule:
        children = rule["all_of"]
        if not isinstance(children, list) or len(children) == 0:
            return True, []
        unmet: list[str] = []
        all_ok = True
        for child in children:
            ok, reasons = _eval_rule_node(
                child,
                enabled_domains,
                enabled_skills,
                disabled_domains,
                disabled_skills,
                unlocked_domains,
                effective_level,
            )
            if not ok:
                all_ok = False
                unmet.extend(reasons)
        return all_ok, _dedup_preserve_order(unmet)

    if "any_of" in rule:
        children = rule["any_of"]
        if not isinstance(children, list) or len(children) == 0:
            return True, []
        branch_summaries: list[str] = []
        for child in children:
            ok, reasons = _eval_rule_node(
                child,
                enabled_domains,
                enabled_skills,
                disabled_domains,
                disabled_skills,
                unlocked_domains,
                effective_level,
            )
            if ok:
                return True, []
            if reasons:
                branch_summaries.append(" & ".join(reasons))
        if branch_summaries:
            return False, [f"Any of: {' OR '.join(_dedup_preserve_order(branch_summaries))}"]
        return False, ["Unmet alternative requirement"]

    rtype = rule.get("type")
    if rtype == "skill_min":
        sid = str(rule.get("skill_id") or "")
        min_lvl = float(rule.get("min_level") or 0.0)
        if sid in disabled_skills:
            return True, []
        if sid not in enabled_skills:
            return False, [f"Missing prerequisite skill: {sid} (Level {min_lvl:.1f}+)"]
        cur = effective_level.get(sid, 0.0)
        if cur >= min_lvl:
            return True, []
        skill_name = enabled_skills[sid].get("name") or sid
        return False, [f"Reach Level {min_lvl:.1f} in {skill_name}"]

    if rtype == "domain_count":
        did = str(rule.get("domain_id") or "")
        min_lvl = float(rule.get("min_level") or 0.0)
        req_count = int(rule.get("count") or 1)
        if did in disabled_domains:
            return True, []
        if did not in enabled_domains:
            return False, [f"Missing prerequisite domain: {did}"]
        cur_count = sum(
            1
            for sid, sk in enabled_skills.items()
            if sk.get("domain_id") == did and effective_level.get(sid, 0.0) >= min_lvl
        )
        if cur_count >= req_count:
            return True, []
        dom_name = enabled_domains[did].get("name") or did
        return False, [
            f"{req_count} skills in {dom_name} at Level {min_lvl:.1f}+ ({cur_count}/{req_count})"
        ]

    if rtype == "domain_unlocked":
        did = str(rule.get("domain_id") or "")
        if did in disabled_domains:
            return True, []
        if did in unlocked_domains:
            return True, []
        dom_name = enabled_domains.get(did, {}).get("name") or did
        return False, [f"Unlock {dom_name} domain"]

    return False, [f"Unsupported unlock rule: {rtype!r}"]


def evaluate_learner_graph(
    catalog: dict[str, Any],
    achieved_levels: Optional[dict[str, float]] = None,
) -> dict[str, Any]:
    """Run fixed-point unlock evaluation for domains and skills given achieved_levels."""
    raw_achieved = achieved_levels or {}
    domains_in = catalog.get("domains") or {}
    skills_in = catalog.get("skills") or {}

    disabled_domains: set[str] = set(catalog.get("disabled_domain_ids") or ())
    for did, dom in domains_in.items():
        if dom.get("disabled"):
            disabled_domains.add(did)

    disabled_skills: set[str] = set(catalog.get("disabled_skill_ids") or ())
    for sid, sk in skills_in.items():
        if sk.get("disabled") or sk.get("domain_id") in disabled_domains:
            disabled_skills.add(sid)

    enabled_domains: dict[str, dict[str, Any]] = {
        did: dom for did, dom in domains_in.items() if did not in disabled_domains
    }
    enabled_skills: dict[str, dict[str, Any]] = {
        sid: sk
        for sid, sk in skills_in.items()
        if sid not in disabled_skills and sk.get("domain_id") in enabled_domains
    }

    unlocked_domains: set[str] = set()
    unlocked_skills: set[str] = set()
    effective_level: dict[str, float] = {sid: 0.0 for sid in enabled_skills}

    max_passes = len(enabled_domains) + len(enabled_skills) + 2
    for _ in range(max_passes):
        changed = False
        for did, dom in enabled_domains.items():
            if did in unlocked_domains:
                continue
            ok, _ = _eval_rule_node(
                dom.get("unlock_rules"),
                enabled_domains,
                enabled_skills,
                disabled_domains,
                disabled_skills,
                unlocked_domains,
                effective_level,
            )
            if ok:
                unlocked_domains.add(did)
                changed = True

        for sid, sk in enabled_skills.items():
            if sid in unlocked_skills:
                continue
            if sk.get("domain_id") not in unlocked_domains:
                continue
            ok, _ = _eval_rule_node(
                sk.get("unlock_rules"),
                enabled_domains,
                enabled_skills,
                disabled_domains,
                disabled_skills,
                unlocked_domains,
                effective_level,
            )
            if ok:
                unlocked_skills.add(sid)
                achieved = float(raw_achieved.get(sid, 0.0) or 0.0)
                effective_level[sid] = achieved
                changed = True

        if not changed:
            break

    domain_results: dict[str, dict[str, Any]] = {}
    for did, dom in enabled_domains.items():
        is_unlocked = did in unlocked_domains
        if is_unlocked:
            unmet_dom: list[str] = []
        else:
            _, unmet_dom = _eval_rule_node(
                dom.get("unlock_rules"),
                enabled_domains,
                enabled_skills,
                disabled_domains,
                disabled_skills,
                unlocked_domains,
                effective_level,
            )

        dom_skills = [sid for sid, sk in enabled_skills.items() if sk.get("domain_id") == did]
        stats = {
            "total": len(dom_skills),
            "unlocked": sum(1 for sid in dom_skills if sid in unlocked_skills),
            "proficient": sum(1 for sid in dom_skills if effective_level.get(sid, 0.0) >= 3.0),
            "mastered": sum(1 for sid in dom_skills if effective_level.get(sid, 0.0) >= 4.0),
        }
        domain_results[did] = {
            "id": did,
            "unlocked": is_unlocked,
            "unmet_requirements": unmet_dom,
            "stats": stats,
        }

    skill_results: dict[str, dict[str, Any]] = {}
    for sid, sk in enabled_skills.items():
        did = str(sk.get("domain_id") or "")
        achieved = float(raw_achieved.get(sid, 0.0) or 0.0)
        is_unlocked = sid in unlocked_skills
        if is_unlocked:
            status = "unlocked"
            eff = achieved
            unmet_sk: list[str] = []
        else:
            status = "locked_suspended" if achieved > 0.0 else "locked"
            eff = 0.0
            unmet_sk = []
            if did not in unlocked_domains:
                dom_unmet = domain_results.get(did, {}).get("unmet_requirements") or []
                if dom_unmet:
                    unmet_sk.extend(dom_unmet)
                else:
                    dom_name = enabled_domains.get(did, {}).get("name") or did
                    unmet_sk.append(f"Unlock {dom_name} domain")
            _, own_unmet = _eval_rule_node(
                sk.get("unlock_rules"),
                enabled_domains,
                enabled_skills,
                disabled_domains,
                disabled_skills,
                unlocked_domains,
                effective_level,
            )
            unmet_sk.extend(own_unmet)
            unmet_sk = _dedup_preserve_order(unmet_sk)

        skill_results[sid] = {
            "id": sid,
            "domain_id": did,
            "status": status,
            "achieved_level": achieved,
            "effective_level": eff,
            "unmet_requirements": unmet_sk,
        }

    return {
        "domains": domain_results,
        "skills": skill_results,
        "unlocked_domains": sorted(unlocked_domains),
        "unlocked_skills": sorted(unlocked_skills),
    }


def _collect_rule_deps(rule: Any) -> list[tuple[str, str]]:
    """Collect structural dependency targets ('skill', id) and ('domain', id)."""
    if not isinstance(rule, dict):
        return []
    deps: list[tuple[str, str]] = []
    if "all_of" in rule and isinstance(rule["all_of"], list):
        for child in rule["all_of"]:
            deps.extend(_collect_rule_deps(child))
    if "any_of" in rule and isinstance(rule["any_of"], list):
        for child in rule["any_of"]:
            deps.extend(_collect_rule_deps(child))
    rtype = rule.get("type")
    if rtype == "skill_min" and rule.get("skill_id"):
        deps.append(("skill", str(rule["skill_id"])))
    elif rtype in ("domain_count", "domain_unlocked") and rule.get("domain_id"):
        deps.append(("domain", str(rule["domain_id"])))
    return deps


def detect_cycles(catalog: dict[str, Any]) -> list[list[str]]:
    """Return list of dependency cycles across domains and skills, or [] if acyclic."""
    domains = catalog.get("domains") or {}
    skills = catalog.get("skills") or {}

    adj: dict[str, list[str]] = {}
    for did, dom in domains.items():
        node = f"domain:{did}"
        targets = []
        for kind, target_id in _collect_rule_deps(dom.get("unlock_rules")):
            targets.append(f"{kind}:{target_id}")
        adj[node] = targets

    for sid, sk in skills.items():
        node = f"skill:{sid}"
        targets = []
        did = sk.get("domain_id")
        if did:
            targets.append(f"domain:{did}")
        for kind, target_id in _collect_rule_deps(sk.get("unlock_rules")):
            targets.append(f"{kind}:{target_id}")
        adj[node] = targets

    color: dict[str, int] = {}  # 0=unvisited, 1=visiting, 2=done
    stack: list[str] = []
    cycles: list[list[str]] = []
    seen_cycle_sigs: set[tuple[str, ...]] = set()

    def _dfs(u: str) -> None:
        color[u] = 1
        stack.append(u)
        for v in adj.get(u, ()):
            state = color.get(v, 0)
            if state == 1:
                idx = stack.index(v)
                cyc = stack[idx:] + [v]
                sig = tuple(sorted(cyc[:-1]))
                if sig not in seen_cycle_sigs:
                    seen_cycle_sigs.add(sig)
                    cycles.append(cyc)
            elif state == 0 and v in adj:
                _dfs(v)
        stack.pop()
        color[u] = 2

    for node in sorted(adj.keys()):
        if color.get(node, 0) == 0:
            _dfs(node)

    return cycles


def _validate_rule_schema(
    rule: Any,
    context_label: str,
    domains: dict[str, Any],
    skills: dict[str, Any],
    domain_skill_counts: dict[str, int],
    errors: list[str],
) -> None:
    if rule is None:
        return
    if not isinstance(rule, dict):
        errors.append(f"{context_label}: unlock_rules must be an object or null.")
        return
    if len(rule) == 0:
        return

    if "all_of" in rule:
        if len(rule) > 1:
            errors.append(f"{context_label}: 'all_of' rule must not mix extra keys.")
        children = rule["all_of"]
        if not isinstance(children, list):
            errors.append(f"{context_label}: 'all_of' must be a list.")
            return
        for idx, child in enumerate(children):
            _validate_rule_schema(
                child, f"{context_label}.all_of[{idx}]", domains, skills, domain_skill_counts, errors
            )
        return

    if "any_of" in rule:
        if len(rule) > 1:
            errors.append(f"{context_label}: 'any_of' rule must not mix extra keys.")
        children = rule["any_of"]
        if not isinstance(children, list):
            errors.append(f"{context_label}: 'any_of' must be a list.")
            return
        for idx, child in enumerate(children):
            _validate_rule_schema(
                child, f"{context_label}.any_of[{idx}]", domains, skills, domain_skill_counts, errors
            )
        return

    rtype = rule.get("type")
    if rtype == "skill_min":
        sid = rule.get("skill_id")
        min_lvl = rule.get("min_level")
        if not isinstance(sid, str) or not sid.strip():
            errors.append(f"{context_label}: skill_min requires non-empty 'skill_id'.")
        elif sid not in skills:
            errors.append(f"{context_label}: dangling skill_id '{sid}' in skill_min.")
        if not _is_number(min_lvl) or float(min_lvl) not in _VALID_HALF_STEPS:
            errors.append(
                f"{context_label}: skill_min 'min_level' must be a half-step in 0.5..4.0 (got {min_lvl!r})."
            )
    elif rtype == "domain_count":
        did = rule.get("domain_id")
        min_lvl = rule.get("min_level")
        count = rule.get("count")
        if not isinstance(did, str) or not did.strip():
            errors.append(f"{context_label}: domain_count requires non-empty 'domain_id'.")
        elif did not in domains:
            errors.append(f"{context_label}: dangling domain_id '{did}' in domain_count.")
        if not _is_number(min_lvl) or float(min_lvl) not in _VALID_HALF_STEPS:
            errors.append(
                f"{context_label}: domain_count 'min_level' must be a half-step in 0.5..4.0 (got {min_lvl!r})."
            )
        if isinstance(count, bool) or not isinstance(count, int) or count < 1:
            errors.append(f"{context_label}: domain_count 'count' must be a positive integer.")
        elif isinstance(did, str) and did in domains and count > domain_skill_counts.get(did, 0):
            errors.append(
                f"{context_label}: domain_count count={count} exceeds skill count ({domain_skill_counts.get(did, 0)}) in domain '{did}'."
            )
    elif rtype == "domain_unlocked":
        did = rule.get("domain_id")
        if not isinstance(did, str) or not did.strip():
            errors.append(f"{context_label}: domain_unlocked requires non-empty 'domain_id'.")
        elif did not in domains:
            errors.append(f"{context_label}: dangling domain_id '{did}' in domain_unlocked.")
    else:
        errors.append(f"{context_label}: unknown unlock rule {rule!r}.")


def validate_catalog(catalog: dict[str, Any]) -> list[str]:
    """Validate packs, domains, skills, quizzes, scale keys, references, and DAG acyclicity."""
    errors: list[str] = []
    packs = catalog.get("packs") or {}
    domains = catalog.get("domains") or {}
    skills = catalog.get("skills") or {}
    quizzes = catalog.get("quizzes") or {}

    for pid, pack in packs.items():
        if not isinstance(pack, dict):
            errors.append(f"pack '{pid}': must be an object.")
            continue
        for field in ("id", "name", "version"):
            val = pack.get(field)
            if not isinstance(val, str) or not val.strip():
                errors.append(f"pack '{pid}': missing or empty required field '{field}'.")
        if pack.get("id") and pack.get("id") != pid:
            errors.append(f"pack '{pid}': id '{pack.get('id')}' does not match catalog key '{pid}'.")

    domain_skill_counts: dict[str, int] = {did: 0 for did in domains}
    for sk in skills.values():
        if isinstance(sk, dict) and sk.get("domain_id") in domain_skill_counts:
            domain_skill_counts[sk["domain_id"]] += 1

    for did, dom in domains.items():
        if not isinstance(dom, dict):
            errors.append(f"domain '{did}': must be an object.")
            continue
        for field in ("id", "name", "short_name", "description"):
            val = dom.get(field)
            if not isinstance(val, str) or not val.strip():
                errors.append(f"domain '{did}': missing or empty required field '{field}'.")
        if dom.get("id") and dom.get("id") != did:
            errors.append(f"domain '{did}': id '{dom.get('id')}' does not match key '{did}'.")
        ring = dom.get("ring")
        if isinstance(ring, bool) or not isinstance(ring, int) or ring not in (1, 2, 3):
            errors.append(f"domain '{did}': 'ring' must be integer 1, 2, or 3 (got {ring!r}).")
        order = dom.get("order")
        if not _is_number(order):
            errors.append(f"domain '{did}': 'order' must be a number (got {order!r}).")
        _validate_rule_schema(
            dom.get("unlock_rules"),
            f"domain '{did}'",
            domains,
            skills,
            domain_skill_counts,
            errors,
        )

    for sid, sk in skills.items():
        if not isinstance(sk, dict):
            errors.append(f"skill '{sid}': must be an object.")
            continue
        for field in ("id", "domain_id", "name", "summary"):
            val = sk.get(field)
            if not isinstance(val, str) or not val.strip():
                errors.append(f"skill '{sid}': missing or empty required field '{field}'.")
        if sk.get("id") and sk.get("id") != sid:
            errors.append(f"skill '{sid}': id '{sk.get('id')}' does not match key '{sid}'.")
        did = sk.get("domain_id")
        if isinstance(did, str) and did and did not in domains:
            errors.append(f"skill '{sid}': dangling domain_id '{did}'.")
        if not _is_number(sk.get("order")):
            errors.append(f"skill '{sid}': 'order' must be a number (got {sk.get('order')!r}).")

        scale = sk.get("scale")
        if not isinstance(scale, dict):
            errors.append(f"skill '{sid}': missing or invalid 'scale' object.")
        else:
            keys = set(scale.keys())
            if keys != _VALID_SCALE_KEYS:
                missing = sorted(_VALID_SCALE_KEYS - keys)
                extra = sorted(keys - _VALID_SCALE_KEYS)
                errors.append(
                    f"skill '{sid}': scale keys must be exactly ['2.0', '3.0', '4.0'] (missing={missing}, extra={extra})."
                )
            for lvl in sorted(_VALID_SCALE_KEYS & keys):
                lvl_obj = scale.get(lvl)
                if not isinstance(lvl_obj, dict):
                    errors.append(f"skill '{sid}': scale['{lvl}'] must be an object.")
                    continue
                if not isinstance(lvl_obj.get("label"), str) or not lvl_obj["label"].strip():
                    errors.append(f"skill '{sid}': scale['{lvl}'].label must be a non-empty string.")
                criteria = lvl_obj.get("criteria")
                if not isinstance(criteria, list) or len(criteria) == 0:
                    errors.append(
                        f"skill '{sid}': scale['{lvl}'].criteria must be a non-empty list."
                    )
                else:
                    for idx, crit in enumerate(criteria):
                        if not isinstance(crit, str) or not crit.strip():
                            errors.append(
                                f"skill '{sid}': scale['{lvl}'].criteria[{idx}] must be a non-empty string."
                            )

        _validate_rule_schema(
            sk.get("unlock_rules"),
            f"skill '{sid}'",
            domains,
            skills,
            domain_skill_counts,
            errors,
        )

    for q_did, quiz in quizzes.items():
        if not isinstance(quiz, dict):
            errors.append(f"quiz '{q_did}': must be an object.")
            continue
        did = quiz.get("domain_id")
        if not isinstance(did, str) or not did.strip():
            errors.append(f"quiz '{q_did}': missing 'domain_id'.")
        elif did not in domains:
            errors.append(f"quiz '{q_did}': dangling domain_id '{did}'.")
        if not isinstance(quiz.get("title"), str) or not quiz["title"].strip():
            errors.append(f"quiz '{q_did}': missing or empty 'title'.")
        questions = quiz.get("questions")
        if not isinstance(questions, list) or len(questions) == 0:
            errors.append(f"quiz '{q_did}': 'questions' must be a non-empty list.")
            continue
        for idx, q in enumerate(questions):
            q_label = f"quiz '{q_did}'.questions[{idx}]"
            if not isinstance(q, dict):
                errors.append(f"{q_label}: must be an object.")
                continue
            if not isinstance(q.get("id"), str) or not q["id"].strip():
                errors.append(f"{q_label}: missing or empty 'id'.")
            q_sid = q.get("skill_id")
            if not isinstance(q_sid, str) or not q_sid.strip():
                errors.append(f"{q_label}: missing or empty 'skill_id'.")
            elif q_sid not in skills:
                errors.append(f"{q_label}: dangling skill_id '{q_sid}'.")
            elif isinstance(did, str) and skills[q_sid].get("domain_id") != did:
                errors.append(
                    f"{q_label}: skill_id '{q_sid}' belongs to domain '{skills[q_sid].get('domain_id')}', not '{did}'."
                )
            if not isinstance(q.get("prompt"), str) or not q["prompt"].strip():
                errors.append(f"{q_label}: missing or empty 'prompt'.")
            options = q.get("options")
            if not isinstance(options, list) or len(options) == 0:
                errors.append(f"{q_label}: 'options' must be a non-empty list.")
                continue
            for oidx, opt in enumerate(options):
                o_label = f"{q_label}.options[{oidx}]"
                if not isinstance(opt, dict):
                    errors.append(f"{o_label}: must be an object.")
                    continue
                if not isinstance(opt.get("label"), str) or not opt["label"].strip():
                    errors.append(f"{o_label}: missing or empty 'label'.")
                est = opt.get("estimated_level")
                if not _is_number(est):
                    errors.append(f"{o_label}: 'estimated_level' must be a number (got {est!r}).")
                else:
                    est_f = float(est)
                    if est_f > 3.0:
                        errors.append(
                            f"{o_label}: placement quiz estimated_level {est_f} exceeds maximum 3.0."
                        )
                    elif est_f not in _VALID_QUIZ_LEVELS:
                        errors.append(
                            f"{o_label}: estimated_level {est_f} must be a half-step in 0.0..3.0."
                        )

    for cyc in detect_cycles(catalog):
        errors.append(f"dependency cycle detected: {' -> '.join(cyc)}")

    return errors
