# AGENTS.md — LifeCurriculum

> **Global Operating System**: This project follows **[SoftwarePrinter](https://github.com/mile357/SoftwarePrinter)** (read `PRINTER.md` first, then load `core/collaboration.md`, `core/blind-spots.md`, and task-relevant playbooks in `core/`).
>
> This file contains **only LifeCurriculum-specific rules, paths, and verification gates** that extend or specialize SoftwarePrinter.

---

## 1. Project Overview & Target Hardware

- **Purpose**: A self-hosted, zero-dependency RPG skill tree for real-world life skills built on Marzano `0.0–4.0` mastery scales, peer mentoring, and drop-in JSON curriculum packs. It is a **freedom and capability engine** — explicitly **not** a compliance chore chart, school LMS, or cloud SaaS.
- **Target Form Factor(s)**: Desktop, shared household tablets/wall touchscreens (inline PIN approver modals without logging out), and printed offline field worksheets.
- **Primary Audience**: Families, homeschoolers, youth groups, co-ops, and learners (ages 8–18) alongside adult Guides (who sit on the same skill tree as full learners).

---

## 2. Project-Specific Sources of Truth

- **Architecture, DB & API Contracts**: [`docs/CONTRACTS.md`](docs/CONTRACTS.md)
- **Institutional Memory**: [`docs/solutions/README.md`](docs/solutions/README.md) *(scan before non-trivial changes; add a note after non-obvious fixes)*
- **Curriculum Design & Review Guide**: [`resources/README.md`](resources/README.md) *(Marzano, Gordon, Developmental Science, and BJ Fogg authoring guides + Phase 4 review rubric in [`resources/04-review-rubric.md`](resources/04-review-rubric.md))*
- **Drop-In Pack Schema**: [`packs/README.md`](packs/README.md) *(pack manifests, `unlock_rules`, `quiz.json` v2, and custom SVG badges)*
- **Visual System Contract**: [`public/themes/README.md`](public/themes/README.md)
- **Key Entry Points**:
  - Backend: `server.py`, `lc_engine/` (`db.py`, `auth.py`, `packs.py`, `graph.py`, `ledger.py`, `quizzes.py`, `sync.py`)
  - Frontend: `public/index.html`, `public/app.js`, `public/tree.js`, `public/print.js`, `public/js/` (including modular Guide Hub under `public/js/guide/`)
  - Drop-In Packs: `packs/` (`life-ring-1`, `life-ring-2`, `life-ring-3`, `backcountry-aquatics`, `local-custom`)

---

## 3. Project-Specific Verification Gate

Before finishing any change, run the relevant checks:

```bash
# Full automated test suite
python3 -m unittest discover -s tests -v
```

**Whenever files under `packs/` are created or edited**, run the full curriculum test gate:

```bash
# 1. Schema v2, DAG acyclicity, Day-1 root & resource contract validation
python3 scripts/validate_packs.py --strict-v2

# 2. Automated editorial & Phase 4 quality gates
python3 -m unittest tests/test_curriculum_quality.py -v

# 3. Live external https:// resource link health check (whenever resources change)
python3 scripts/check_resource_links.py --domain <domain-id> --fail-on-broken
```

- **Asset Cache-Busting Files** *(keep `?v=N` / `ASSET_VERSION` in sync across all of these on every CSS/JS edit)*:
  - `public/index.html`, `public/theme-boot.js`, `public/theme-engine.js`, `public/app.js`, `public/tree.js`, `public/print.js`, and all relative ES module imports under `public/js/` (including `public/js/guide/`).

---

## 4. Project-Specific Overrides & Active Panels

- **Visual System Strategy**: **One Cohesive Visual System** (*Modern Field Atlas* Light + *Star Chart* Dark + 7 contrast-checked per-learner accent hues that never collide with invariant semantic state colors).
- **Primary Review Panels**: **Curriculum Review Panel** (also called *Content & Curriculum Review Panel* in SoftwarePrinter), **Design Review Panel**, and **Architecture Panel**.
- **LifeCurriculum Domain Invariants**:
  - **Append-Only Ledger & Derived XP**: `endorsements` is append-only (soft-revoked via `revoked_by_batch_id`); XP, character level, and Level-4 peer-mentor eligibility are always computed live from `evaluate_learner_graph()`'s `effective_level`.
  - **Objective Checks Capped at `2.0`**: Level Checks (`quiz.json` v2) can fast-forward foundational knowledge up to `2.0` (`1.0` cap on `critical_safety` misses); `3.0` and `4.0` always require real-world demonstration.
  - **Guides Are Full Learners**: Guides and Learners share the same skill tree and uniform Team cards (no segregated "teacher portal").
  - **Arbitrary N-Ring Support**: Core ships with 3 rings (`life-ring-1..3`), but `lc_engine/graph.py` and `public/tree.js` support arbitrary N-ring custom packs.
