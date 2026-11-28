# LifeCurriculum — Architecture & Schema Contracts

> **Single Source of Truth** for all platform modules, UI modules, tests, and curriculum packs.
> Every module communicates strictly across these contracts. Do not invent ad-hoc field names or reach across module internals.

---

## 1. Tech Stack & Runtime Invariants

- **Backend**: Python 3.11+ standard library only (`http.server.ThreadingHTTPServer`, `sqlite3`, `hashlib`, `hmac`, `secrets`, `urllib.request`, `zipfile`, `json`, `pathlib`, `threading`). Zero third-party pip packages.
- **Database**: SQLite in WAL mode (`data/lifecurriculum.db`, configurable via `LC_DB_PATH` env var for tests/Docker). Guard writes with a module-level `DB_LOCK = threading.RLock()`. Keep PBKDF2 PIN hashing **outside** `DB_LOCK`.
- **Frontend**: Vanilla ES modules (`type="module"`), vanilla CSS & SVG, zero bundler.
- **Security & Caching**:
  - Strict CSP header on HTML responses: `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'` (no inline `<script>` tags or `onclick=` handlers anywhere!).
  - Mutating API requests (`POST`, `PUT`, `DELETE`) enforce same-origin `Origin` checks (when `Origin` header is present) and `Content-Type: application/json` for non-empty bodies (`415 Unsupported Media Type` otherwise).
  - PIN verification (`/api/auth/login`, inline sign-off, inline Guide quiz confirm) enforces an escalating per-user cooldown: 5 consecutive wrong PINs trigger a 1-minute cooldown (`429 Too Many Requests` + `Retry-After`), adding +1 minute for each additional 5-error streak up to a 10-minute cap, resetting immediately on a valid PIN.
  - All `/api/*` responses MUST include `Cache-Control: no-store`.
  - All static asset references (`styles.css`, `tree.css`, `app.js`, `js/*.js`, `tree.js`, `print.js`, `badges.js`, `theme-boot.js`, `theme-engine.js`) use `?v=18` matching `ASSET_VERSION = "18"` in `public/theme-engine.js`.
- **Target Form Factors**: Desktop browsers, tablets, and shared wall touchscreens (minimum `44px` touch targets for PIN keys, skill actions, and nav buttons). No offline queue; every skill provides a **Print Proficiency Scale** button (`public/print.js`) that renders a clean printable Marzano 0–4 sheet with paper sign-off lines.

---

## 2. Marzano 0.0–4.0 Half-Point Scale & RPG XP Rules

### 2.1 Scale Representation
- Valid mastery scores are `0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0`.
- In SQLite, store integer `level_x2` in `0..8` (`level = level_x2 / 2.0`) to avoid floating-point drift.
- In JSON APIs, accept and return float `level` (`0.0` .. `4.0`), strictly validated as a multiple of `0.5` in `[0.5, 4.0]` for endorsements.
- **Authoring rule**: Every skill file authors ONLY explicit criteria for **`2.0`** (Foundational/Declarative), **`3.0`** (Target/Performative), and **`4.0`** (Advanced/Passion). All other scores are derived uniformly by the engine (clearly separating human coaching at `0.5`/`1.0` from self-chosen tools/checklists at `3.0`):
  - `0.0`: Not started yet, or no success yet even with coaching.
  - `0.5`: With coaching, recognizes or completes some 2.0 basics (building initial vocabulary/rules).
  - `1.0`: With coaching, succeeds on 2.0 foundations and/or completes 3.0 steps with step-by-step guidance.
  - `1.5`: Independently meets some (not all) 2.0 foundational criteria.
  - `2.0`: Independently meets all 2.0 foundational criteria (Pre-Flight Ready).
  - `2.5`: Independently meets all 2.0 criteria + partial success on 3.0 (some 3.0 bullets met, minor prompting, or a safety/major error requiring safe re-practice before 3.0).
  - `3.0`: Independently meets all 3.0 target criteria with no major errors or omissions (self-chosen checklists/tools allowed unless unassisted recall is safety-critical).
  - `3.5`: Independently meets all 3.0 criteria + partial success on 4.0 advanced criteria.
  - `4.0`: Independently meets 4.0 advanced transfer/synthesis/mentoring criteria (unlocks peer-mentor authority up to 3.0).

### 2.2 Uniform RPG XP & Level Curve
- Every skill grants the **exact same XP** per active, unlocked effective level (recomputed live from the ledger—never stored as mutable counters, never double-counted after rollback/re-earn, and paused cleanly while a skill is `locked_suspended`):

| Effective Level | `0.0` | `0.5` | `1.0` | `1.5` | `2.0` | `2.5` | `3.0` | `3.5` | `4.0` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Skill XP** | `0` | `15` | `30` | `50` | `75` | `105` | `150` | `200` | `275` |

- **Character Level Formula**:
  - Level `1` starts at `0` XP.
  - XP needed to advance from Level `L` to `L + 1` is `step_xp(L) = 100 + 40 * (L - 1)`.
  - Cumulative XP threshold for Level `L` (`L >= 1`): `threshold(L) = sum_{k=1}^{L-1} (100 + 40 * (k - 1)) = 20 * (L - 1) * (L + 3)`.
  - Return in learner summary:
    ```json
    {
      "total_xp": 485,
      "level": 4,
      "rank_title": "Apprentice",
      "current_level_xp": 420,
      "next_level_xp": 640,
      "xp_into_level": 65,
      "xp_for_next_level": 220,
      "progress_pct": 29.5
    }
    ```
- **RPG Rank Titles**:
  - `1–3`: `"Initiate"`
  - `4–7`: `"Apprentice"`
  - `8–12`: `"Pathfinder"`
  - `13–18`: `"Wayfarer"`
  - `19–25`: `"Artisan"`
  - `26–33`: `"Steward"`
  - `34–41`: `"Master"`
  - `42+`: `"Polymath"`

---

## 3. Users, Auth (Name + 4-Digit PIN), Authority & Ledger

### 3.1 Users & Auth
- Roles: `"admin"` or `"learner"`.
- Auth uses **Name + 4-digit PIN** (`^\d{4}$`), hashed with `hashlib.pbkdf2_hmac("sha256", pin.encode(), salt, 120_000)`.
- First-run bootstrap: When `users` table has 0 rows, `GET /api/auth/bootstrap-status` returns `{"needs_setup": true}` and `POST /api/auth/bootstrap` creates the first Admin (`name`, `pin`) and logs them in.
- Session stored in `sessions(token_hash, user_id, created_at, expires_at)` via `HttpOnly; SameSite=Lax; Path=/` cookie `lc_session`.
- **Landing Rule**:
  - `admin` login → UI opens **Admin Screen**.
  - `learner` login → UI checks `active_skills` count: if `> 0` opens **Learner Home** (highlighting active skills); if `== 0` opens **RPG Skill Tree**.

### 3.2 Authority & Two-Peer Quorum
- **Admin (`role == "admin"`)**: May approve any learner (or self) for any level `0.5..4.0` unilaterally (`1` active Admin endorsement suffices).
- **Level 4 Peer (`role == "learner"`)**: May endorse another learner (`approver_id != learner_id`) on `skill_id` for levels **`0.5..3.0` ONLY** (`level_x2 <= 6`) if and only if the approver currently holds **active, unlocked Level `4.0`** on `skill_id`.
- **Above 3.0 (`3.5` and `4.0`)**: Strictly **Admin-only**.
- **No notes or photos** on endorsements: store only `learner_id`, `skill_id`, `level_x2`, `approver_id`, `approver_was_admin`, `created_at` (ISO-8601 UTC), `revoked_by_batch_id`.
- **Duplicate/Upgrade Rule**: A peer (or admin) can endorse the same `(learner_id, skill_id)` at a higher level later; each endorsement is a new immutable event in `endorsements`.
- **Computed Achieved Level** (before prerequisite lockout check):
  - For a given `(learner_id, skill_id)`, consider all active endorsements (`revoked_by_batch_id IS NULL`):
  - For each candidate `lvl` in `8, 7, 6, 5, 4, 3, 2, 1` (descending):
    - `has_admin = any(e.approver_was_admin == 1 and e.level_x2 >= lvl)`
    - `peer_approvers = {e.approver_id for e in active if e.approver_was_admin == 0 and e.level_x2 >= lvl}`
    - Achieved at `lvl` if `has_admin` OR (`lvl <= 6` and `len(peer_approvers) >= 2`).
    - Return highest achieved `lvl / 2.0` (or `0.0`).
  - Also compute `pending_peer_endorsement`: if a single active L4 peer endorsed higher than `achieved_level` (e.g. `1/2` endorsements toward `3.0`), return `{"target_level": 3.0, "count": 1, "required": 2, "approvers": [{"id": ..., "name": ..., "created_at": ...}]}` so the UI clearly shows *"1 of 2 Level 4 peer sign-offs"*.

### 3.3 Audit Trail & Rollbacks
- Table `revocation_batches(id, mode, target_approver_a, target_approver_b, skill_id, since_ts, until_ts, reason, created_by_admin_id, created_at, undone_at, undone_by_admin_id)`.
- Two rollback modes:
  - `mode = "single"`: Revokes all active non-admin (or admin) endorsements by `target_approver_a` (optionally filtered by `skill_id`, `since_ts`, `until_ts`).
  - `mode = "pair"`: Finds all `(learner_id, skill_id)` pairs where **both** `target_approver_a` and `target_approver_b` have active endorsements (optionally filtered by `skill_id`, `since_ts`, `until_ts`), and revokes ONLY endorsements by `target_approver_a` and `target_approver_b` on those shared `(learner_id, skill_id)` pairs.
- **Undo Rollback**: `POST /api/admin/rollbacks/<batch_id>/undo` clears `revoked_by_batch_id` on all endorsements pointing to `batch_id` and sets `undone_at` + `undone_by_admin_id`.
- **Preview Rollback**: `POST /api/admin/rollbacks/preview` simulates the batch in memory without mutating SQLite and returns exact affected counts + per-learner skill drops + newly suspended downstream skills.

---

## 4. Composable Unlock Rules & Conditional Lockout (`lc_engine/graph.py`)

### 4.1 `unlock_rules` Schema (Used on both `domain.json` and `<skill-id>.json`)
`unlock_rules` is an optional object (omitted or `null` or `{"all_of": []}` means **unlocked from Day 1**):

```json
{
  "all_of": [
    { "type": "skill_min", "skill_id": "safety-home-basics.kitchen-safety", "min_level": 3.0 },
    { "type": "domain_count", "domain_id": "numeracy-reasoning", "min_level": 2.0, "count": 2 }
  ]
}
```

Supported rule nodes (recursively composable):
- `{"all_of": [ ...rules ]}` — true iff every child rule is true (empty list = true).
- `{"any_of": [ ...rules ]}` — true iff at least one child rule is true (empty list = true).
- `{"type": "skill_min", "skill_id": "<id>", "min_level": 3.0}` — true iff `effective_level[skill_id] >= min_level`.
- `{"type": "domain_count", "domain_id": "<id>", "min_level": 3.0, "count": 3}` — true iff at least `count` enabled skills in `domain_id` have `effective_level >= min_level`.
- `{"type": "domain_unlocked", "domain_id": "<id>"}` — true iff `domain_id` is currently unlocked.
- `{"type": "ring_breadth", "ring": 1, "min_level": 2.0, "count_per_domain": 2, "core_only": true}` — true iff every enabled domain in `ring` (restricted to `pack_id == "core"` when `core_only` is `true`, the default — falling back to all enabled domains in `ring` if `core_only` is `false` or no `"core"` pack exists) has at least `count_per_domain` enabled skills with `effective_level >= min_level`. When unmet, emits a single positive milestone line in `unmet_requirements` (e.g., `"Ring 1 Foundations (2+ skills at 2.0 in each domain): 3/5 ready — pick any 2 in Everyday Math & Money, Self-Leadership & Habits"`).

*(Note: Disabled/hidden skills and domains are ignored when evaluating `domain_count` and `ring_breadth`, and if a referenced prerequisite skill is explicitly disabled by an Admin, that specific `skill_min` clause evaluates as satisfied so disabling one item never permanently bricks downstream branches! Because `core_only` defaults to `true`, installing optional drop-in packs never silently breaks a learner's Ring 3 breadth progress.)*

### 4.2 Fixed-Point Evaluation & Conditional Lockout
Given a learner's raw `achieved_level` map from the endorsement ledger:
1. Initialize `unlocked_domains = set()`, `unlocked_skills = set()`, `effective_level = {}` (all `0.0`).
2. Iterate until fixed point (max `len(domains) + len(skills) + 2` passes):
   - A domain `d` (if enabled) becomes unlocked when its `unlock_rules` evaluate true under current `(unlocked_domains, effective_level)`.
   - A skill `s` (if enabled) becomes unlocked when `s.domain_id in unlocked_domains` AND `s.unlock_rules` evaluate true under current `(unlocked_domains, effective_level)`.
   - For every unlocked skill `s`, set `effective_level[s.id] = achieved_level[s.id]`.
3. Final per-skill status for UI:
   - `"unlocked"` (or `"mastered"` if `effective_level >= 3.0`): `s.id in unlocked_skills`.
   - `"locked_suspended"`: `s.id not in unlocked_skills` AND `achieved_level[s.id] > 0.0` (earned work preserved in ledger, paused in UI until missing prerequisites are re-earned!).
   - `"locked"`: `s.id not in unlocked_skills` AND `achieved_level[s.id] == 0.0`.
4. Also compute `unmet_requirements` (human-readable list of unmet prerequisite labels) for `"locked"` and `"locked_suspended"` skills/domains so first-time users immediately see *why* something is locked and *how* to unlock it!

---

## 5. Pack, Domain, Skill & Quiz File Contracts (`packs/`)

### 5.1 Folder Structure
```text
packs/
└── <pack-id>/
    ├── pack.json
    └── domains/
        └── <domain-id>/
            ├── domain.json
            ├── quiz.json
            └── skills/
                └── <skill-id>.json
```
*(Filename for `<skill-id>.json` uses the skill slug, e.g., `kitchen-safety.json`, while the `id` inside is `<domain-id>.<slug>`, e.g., `safety-home-basics.kitchen-safety`.)*

### 5.2 `pack.json`
```json
{
  "id": "core",
  "name": "LifeCurriculum Core",
  "version": "1.0.0",
  "description": "Comprehensive 14-domain adulthood & Human Scouts curriculum.",
  "author": "LifeCurriculum",
  "source_repo": "",
  "source_branch": "main",
  "source_path": "packs/core"
}
```

### 5.3 `domain.json`
```json
{
  "id": "cooking-nutrition",
  "name": "Cooking & Nutrition",
  "short_name": "Cooking",
  "ring": 2,
  "order": 5,
  "icon": "flame",
  "accent_hint": "#FA6800",
  "description": "Knife skills, food safety, everyday cooking, nutrition, and feeding a group.",
  "unlock_rules": {
    "all_of": [
      { "type": "skill_min", "skill_id": "safety-home-basics.kitchen-safety", "min_level": 3.0 }
    ]
  }
}
```
- `ring`: `1` (Roots, unlocked Day 1), `2` (Practical Independence), `3` (Adulthood & Mastery).

### 5.4 `<skill-slug>.json` (One File Per Skill!)
```json
{
  "id": "cooking-nutrition.knife-skills",
  "domain_id": "cooking-nutrition",
  "name": "Knife Skills & Prep",
  "summary": "Safely grip, hone, and use a chef's knife for uniform everyday meal prep.",
  "order": 2,
  "skill_type": "capability",
  "unlock_rules": null,
  "scale": {
    "2.0": {
      "label": "Foundational Knowledge",
      "criteria": [
        "Names essential knife types (chef's, paring, serrated) and their proper uses.",
        "Explains pinch grip, claw hand positioning, and cutting-board stabilization mechanics.",
        "Explains why sharp knives are safer than dull ones, plus safe washing, drying, honing, and storage rules."
      ]
    },
    "3.0": {
      "label": "Independent Mastery (Target)",
      "criteria": [
        "Maintains consistent pinch grip, claw hand, and a stabilized board across a full prep session with zero safety violations.",
        "Produces uniform slices, dices, and fine minces on contrasting vegetables cleanly.",
        "Hones a chef's knife safely and hand-washes, dries, and stores knives immediately after use."
      ]
    },
    "4.0": {
      "label": "Above & Beyond (Complete at least one)",
      "criteria": [
        "Safely breaks down an awkward or high-resistance unfamiliar ingredient by adapting grip, surface stabilization, and blade choice.",
        "Coaches a beginner through their first knife-prep session using Active Listening and constructive grip/claw feedback without taking over."
      ]
    }
  },
  "resources": [
    {
      "title": "The Complete Cookbook for Young Chefs",
      "type": "book",
      "author_or_source": "America's Test Kitchen",
      "isbn": "978-1492670025",
      "url": "https://www.americastestkitchen.com/",
      "age_band": "8-12",
      "covers_levels": ["2.0", "3.0"],
      "duration_or_scope": "Kitchen Basics: Knife Skills section (~10 pages)",
      "co_review_recommended": false,
      "notes": "Illustrated, youth-facing step-by-step photos of safe grips and basic vegetable cuts."
    }
  ]
}
```
- **`skill_type`** (optional, default `"capability"`): `"capability"` (Type A single-session/afternoon demonstration) or `"habit"` (Type B bounded habit experiment). Validator enforces that **zero Ring 1 Day-1 roots** (`unlock_rules` empty) may have `"skill_type": "habit"`.
- **`resources`** (optional, default `[]`): List of verified learning resources. Each item requires non-empty strings `title`, `author_or_source`, `duration_or_scope`, `notes`; `type` in `{"book", "video", "guide", "interactive"}`; `age_band` in `{"8-12", "12-18", "all-ages"}`; `covers_levels` non-empty subset of `{"2.0", "3.0", "4.0"}`; `url` required when `type != "book"` and any non-empty `url` MUST start with `"https://"` (never `http://` or `javascript:`); optional `isbn` (string) and `co_review_recommended` (bool, default `false`). **Zero hallucinated titles or unverified URLs.**

### 5.5 `quiz.json` (Domain & Single-Skill Fast-Forward Check — Schema v2, Strictly Capped at `2.0`)
Placement quizzes are **objective, criterion-referenced checks of Level `2.0` ONLY** (`0.0`–`2.0`; NEVER `3.0` or `4.0`, because `3.0` requires live real-world demonstration).

```json
{
  "schema_version": 2,
  "domain_id": "safety-readiness",
  "title": "Safety & Readiness — Fast-Forward Check",
  "description": "See which Level 2.0 foundations you already know so you can jump straight to hands-on 3.0 practice!",
  "max_level": 2.0,
  "skill_checks": [
    {
      "skill_id": "safety-readiness.kitchen-safety",
      "questions": [
        {
          "id": "kitchen-safety-q1",
          "criterion_index": 0,
          "critical_safety": true,
          "prompt": "Oil in a frying pan suddenly catches fire on the stove. What should you do first?",
          "options": [
            { "id": "a", "label": "Pour a glass of cold water onto the pan", "correct": false },
            { "id": "b", "label": "Turn off the burner and slide a metal lid over the pan", "correct": true },
            { "id": "c", "label": "Carry the burning pan quickly to the sink", "correct": false },
            { "id": "u", "label": "I'm not sure yet", "correct": false, "is_unsure": true }
          ],
          "explanation": "Water makes burning oil explode outward. Turning off the heat and smothering the pan with a metal lid cuts off oxygen safely."
        }
      ]
    }
  ]
}
```
- **Schema v2 Rules** (enforced by `lc_engine/graph.py` when `schema_version == 2` or `skill_checks` is present; legacy v1 `questions` files remain backward-compatible during migration and can be rejected via `python3 scripts/validate_packs.py --strict-v2`):
  - `max_level` MUST be `<= 2.0`. Hard-clamped to `<= 2.0` (`{0.0, 0.5, 1.0, 1.5, 2.0}`) across validator, API, ledger, and UI.
  - **100% enabled skill coverage** in `skill_checks`; **3–4 questions per skill** (4 required whenever `scale["2.0"].criteria` has 4 bullets); every `criterion_index` (`0..k-1`) covered by at least one question.
  - Each question has **3–4 non-unsure options** (with exactly 1 `"correct": true`) plus **exactly 1 `"is_unsure": true`** option (`"I'm not sure yet"`, pinned last while non-unsure options shuffle on render) and a non-empty 1-sentence `explanation`.
  - **Deterministic Scoring**: 3-item (`0→0.0, 1→0.5, 2→1.5, 3→2.0`); 4-item (`0→0.0, 1→0.5, 2→1.0, 3→1.5, 4→2.0`). Any missed/unsure `"critical_safety": true` item caps that skill at **`min(computed, 1.0)`** and sets `safety_review_required: true`.
  - Submitting a placement check either queues a `"pending"` row in `placement_submissions` for Guide/Admin review (with per-proposal `score` & `safety_review_required` metadata) OR confirms immediately inline via Guide PIN (`approver_id` + `approver_pin`, or Admin `confirm_immediately: true`), writing Admin endorsement events directly into `endorsements`.

---

## 6. Canonical Core Curriculum Registry (17 Pure-Utility Domains — `5 · 7 · 5`)

> **Locked Phase 2/3 Architecture** (see [`resources/domain-audit-proposal.md`](../resources/domain-audit-proposal.md)):
> - **17 Pure-Utility Core Domains** in balanced **`5 · 7 · 5`** symmetry (8–12 atomic unidimensional skills per domain, zero duplicate constructs, whole-number `2.0` / `3.0` unlock thresholds only).
> - **Root Frontier Rule**: Exactly **13 Day-1 unlocked Type-A (`"skill_type": "capability"`) root skills** across the 5 Ring 1 domains (2–3 per domain; zero Type-B habits on Day 1), with 4 *"15-Minute First Wins"* spotlights (`essential-knots`, `kitchen-safety`, `basic-hand-tools`, `measurement-estimation`).
> - **T-Shaped Breadth Progression (Option 2A — `ring_breadth`, `core_only: true`)**:
>   - **Ring 2 Entry & Core**: Direct 1-hop `2.0` safety/conceptual prereqs ONLY (zero Ring 1 breadth brake!).
>   - **Checkpoint A (`ring_breadth`: Ring 1, `min_level: 2.0`, `count_per_domain: 2`, `core_only: true`)**: Gates **Ring 2 Master Capstones**, the **4 adulthood Ring 3 domains** (`personal-finance`, `rhetoric-philosophy`, `civics-law-community`, `career-adult-logistics`), and **`science-world`'s deeper analytical tier** (`science-world` starters remain open in 1 hop!).
>   - **Checkpoint B (`ring_breadth`: Ring 1, `min_level: 3.0`, `count_per_domain: 1`, `core_only: true`)**: Gates **deep Ring 3 Capstones**.

### Ring 1 — Roots & Launchpad (`domain.unlock_rules: null` · 5 Domains · 13 Type-A Roots)
1. **`safety-readiness`** (order 1): Day-1 Roots: `safety-readiness.kitchen-safety`, `safety-readiness.emergency-call-readiness`, `safety-readiness.situational-awareness`
2. **`everyday-craft-home`** (order 2): Day-1 Roots: `everyday-craft-home.essential-knots`, `everyday-craft-home.basic-hand-tools`, `everyday-craft-home.hand-sewing-mending`
3. **`communication-agency`** (order 3): Day-1 Roots: `communication-agency.active-listening`, `communication-agency.personal-boundaries`, `communication-agency.clear-explaining` (also anchors `reading-guides-meaning`, `everyday-correspondence`)
4. **`everyday-math-money`** (order 4): Day-1 Roots: `everyday-math-money.measurement-estimation`, `everyday-math-money.everyday-money-smart` (also anchors `fractions-ratios`, `reading-charts-data`)
5. **`self-leadership-habits`** (order 5): Day-1 Roots: `self-leadership-habits.stress-reset-tools`, `self-leadership-habits.mini-mission-planning` (Type-B 7-day habit experiments live at depth 1 and never gate other domains)

### Ring 2 — Practical Independence (7 Domains · 1-Hop `2.0` Unlocks · Checkpoint A on Capstones)
6. **`cooking-nutrition`** (order 6, unlocks via `safety-readiness.kitchen-safety >= 2.0`): Starters: `food-safety`, `knife-skills`, `breakfast-eggs-grains`; Capstone (`Ckpt A`): `camp-group-cooking`
7. **`outdoors-wilderness`** (order 7, unlocks via `everyday-craft-home.essential-knots >= 2.0` AND `safety-readiness.emergency-call-readiness >= 2.0`): Starters: `leave-no-trace`, `outdoor-clothing-gear`, `map-compass`; Capstone (`Ckpt A`): `backpacking-expedition`
8. **`first-aid-response`** (order 8, unlocks via `safety-readiness.emergency-call-readiness >= 2.0`): Starters: `scene-assessment`, `wound-care`, `choking-airway-response` (anchors `cpr-aed-basics`); Capstone (`Ckpt A`): `wilderness-first-aid`
9. **`movement-body-health`** (order 9, unlocks via `any_of(self-leadership-habits.stress-reset-tools >= 2.0, safety-readiness.emergency-call-readiness >= 2.0)`): Starters: `joyful-movement-basics`, `water-pool-safety`, `personal-hygiene-self-care` (anchors `sleep-recovery`, `medical-navigation-otc`)
10. **`home-maintenance-trades`** (order 10, unlocks via `everyday-craft-home.basic-hand-tools >= 2.0` AND `everyday-math-money.measurement-estimation >= 2.0`): Starters: `fasteners-wall-mounting`, `plumbing-basics`, `bicycle-small-machines` (`hand-power-tools` gated on `basic-hand-tools >= 3.0`); Capstone (`Ckpt A`): `troubleshooting-diagnostics`
11. **`relationships-social`** (order 11, unlocks via `any_of(communication-agency.active-listening >= 2.0, communication-agency.personal-boundaries >= 2.0)`): Starters: `friendships-community`, `hospitality-etiquette`, `teamwork-feedback` (also hosts `mentoring-youth`, `conflict-resolution`)
12. **`digital-life-tech`** (order 12, unlocks via `any_of(communication-agency.personal-boundaries >= 2.0, safety-readiness.emergency-call-readiness >= 2.0)`): Starters: `online-scam-privacy-defense`, `digital-file-hygiene`, `tech-troubleshooting` (also hosts `digital-balance`, `spreadsheets-productivity`, `digital-citizenship-ai-literacy`)

### Ring 3 — Adulthood, Citizenship & Mastery (5 Domains · Checkpoint B on Deep Capstones)
13. **`personal-finance`** (order 13, unlocks via `everyday-math-money.everyday-money-smart >= 3.0` AND `everyday-math-money.fractions-ratios >= 2.0` AND `Checkpoint A`): Anchors: `budgeting`, `banking-credit`, `taxes-basics`
14. **`rhetoric-philosophy`** (order 14, unlocks via `any_of(communication-agency.reading-guides-meaning >= 2.0, communication-agency.clear-explaining >= 3.0)` AND `communication-agency.active-listening >= 2.0` AND `Checkpoint A`): Anchors: `argument-structure`, `logical-fallacies`, `ethics-reasoning`, `decision-uncertainty`
15. **`science-world`** (order 15, unlocks via `any_of(everyday-math-money.measurement-estimation >= 2.0, everyday-math-money.reading-charts-data >= 2.0)` — **1-hop starter door**; `Checkpoint A` gates deeper analytical tier `interpreting-studies` and `Checkpoint B` gates `evaluating-claims`): Anchors: `scientific-method`, `everyday-physics`, `ecology-systems`
16. **`civics-law-community`** (order 16, unlocks via `communication-agency.reading-guides-meaning >= 2.0` AND `communication-agency.active-listening >= 2.0` AND `Checkpoint A`): Anchors: `government-voting`, `contracts-rights`, `community-leadership`
17. **`career-adult-logistics`** (order 17, unlocks via `communication-agency.everyday-correspondence >= 2.0` AND `domain_count(digital-life-tech, >= 2.0, 2)` AND `Checkpoint A`): Anchors: `resumes-interviews`, `workplace-professionalism`, `project-planning`, `driving-dmv-readiness`, `trip-travel-planning`

### First-Party Drop-In Extension Packs
- **`packs/example-extension/`** (`id: "backcountry-aquatics"`, Ring 2): Hooks into `outdoors-wilderness.leave-no-trace >= 2.0` and `movement-body-health.water-pool-safety >= 2.0` (with `first-aid-response.cpr-aed-basics >= 2.0` on `river-cold-water-rescue`) to prove third-party drop-in packs work with zero core edits.
- **`packs/creative-arts/`** *(planned Phase 4 extension)*: *Creative Arts & Design* — observable sketching, prototyping, visual design, photography, music/rhythm, and studio critique.

---

## 7. SQLite Schema (`lc_engine/db.py`)

```sql
users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK(role IN ('admin', 'learner')),
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  theme_id TEXT DEFAULT 'atlas',
  theme_mode TEXT DEFAULT 'dark',
  accent_color TEXT DEFAULT '#1F8A88',
  celebrations_json TEXT DEFAULT NULL,
  created_at TEXT NOT NULL
)

sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
)

revocation_batches (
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

endorsements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skill_id TEXT NOT NULL,
  level_x2 INTEGER NOT NULL CHECK(level_x2 BETWEEN 1 AND 8),
  approver_id INTEGER NOT NULL REFERENCES users(id),
  approver_was_admin INTEGER NOT NULL CHECK(approver_was_admin IN (0, 1)),
  created_at TEXT NOT NULL,
  revoked_by_batch_id INTEGER REFERENCES revocation_batches(id)
)

active_skills (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skill_id TEXT NOT NULL,
  pinned_at TEXT NOT NULL,
  PRIMARY KEY (user_id, skill_id)
)

placement_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  domain_id TEXT NOT NULL,
  proposals_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending', 'reviewed')),
  created_at TEXT NOT NULL,
  reviewed_by_admin_id INTEGER REFERENCES users(id),
  reviewed_at TEXT
)

curriculum_overrides (
  entity_type TEXT NOT NULL CHECK(entity_type IN ('domain', 'skill')),
  entity_id TEXT NOT NULL,
  pack_id TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0,
  override_json TEXT,
  base_hash TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id)
)

pack_sources (
  pack_id TEXT PRIMARY KEY,
  repo_url TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT 'main',
  subpath TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT,
  last_commit_sha TEXT,
  file_hashes_json TEXT NOT NULL DEFAULT '{}'
)
```

---

## 8. REST API Contract (`server.py`)

All endpoints return JSON with `Cache-Control: no-store`. Errors return `{"error": "<message>"}` with appropriate HTTP status (`400`, `401`, `403`, `404`, `409`).

### Auth & Profiles
- `GET /api/auth/bootstrap-status` → `{"needs_setup": bool, "profiles": [{"id", "name", "role"}]}`
- `POST /api/auth/bootstrap` `{name, pin}` → creates first Admin & sets session cookie → `{"user": {...}}`
- `POST /api/auth/login` `{user_id, pin}` (or `{name, pin}`) → sets session cookie → `{"user": {...}, "active_skill_count": int, "default_view": "admin"|"home"|"tree"}`
- `POST /api/auth/logout` → clears session cookie
- `GET /api/auth/me` → current user + theme prefs + `active_skill_count` + `default_view`
- `PUT /api/me/preferences` `{themeId, theme, accentColor}` → saves current user's theme settings
- `GET /api/themes` → auto-discovers `public/themes/*/theme.json` → `{"themes": [...]}`

### Learner Curriculum, Active Skills & Endorsements
- `GET /api/state?learner_id=<optional_for_admin>` → returns full evaluated state for learner:
  ```json
  {
    "learner": {"id": 2, "name": "Sam", "role": "learner"},
    "rpg": { "total_xp": 485, "level": 4, "rank_title": "Apprentice", ... },
    "ring_breadth": {
      "1": {
        "core_domains_total": 5,
        "domains_at_2": 3,
        "domains_at_3": 1,
        "roots_ready_2": false,
        "proven_roots_3": false,
        "per_domain": { "safety-readiness": { "count_at_2": 2, "count_at_3": 1 } }
      }
    },
    "active_skill_ids": ["safety-readiness.kitchen-safety"],
    "domains": [ { "id", "name", "short_name", "ring", "order", "icon", "accent_hint", "description", "pack_id", "unlocked", "unmet_requirements", "stats": {"total", "unlocked", "proficient", "mastered"}, "has_quiz", "quiz_schema_version", "pending_quiz_submission_id" } ],
    "skills": [ { "id", "domain_id", "pack_id", "name", "summary", "order", "skill_type", "scale", "resources", "has_quiz_check", "unlock_rules", "status": "unlocked"|"locked"|"locked_suspended", "achieved_level", "effective_level", "xp_earned", "unmet_requirements", "pending_peer_endorsement", "endorsements": [{"id","level","approver_id","approver_name","approver_was_admin","created_at"}], "is_active": bool, "is_overridden": bool } ],
    "eligible_approvers_by_skill": { "<skill_id>": [{"id", "name", "role"}] }
  }
  ```
- `POST /api/active-skills/toggle` `{skill_id}` → toggles pinned/working-on status for current learner → `{"active_skill_ids": [...]}`
- `POST /api/me/celebrations/ack` `{scope: "home"|"map"|"both", source_skill_ids?}` → advances celebration watermark for the current learner → `{"celebrations": {...}}`
- `POST /api/endorsements` `{learner_id, skill_id, level, approver_id, approver_pin}`:
  - Supports **both** inline shared-screen PIN sign-off (verifies `approver_id + approver_pin` directly without switching sessions!) **and** logged-in Admin sign-off (if current session is Admin and `approver_id` omitted).
  - Enforces: `level > 3.0` strictly Admin-only; peer must hold active unlocked `4.0` on `skill_id` and `approver_id != learner_id`.
  - Returns updated `skill` state + updated `rpg` summary!

### Placement Quizzes (Strict Level `2.0` Cap)
- `GET /api/domains/<domain_id>/quiz` → returns `quiz.json` payload for that domain including `schema_version` (`1` or `2`), `max_level: 2.0`, and `latest_submission`.
- `POST /api/domains/<domain_id>/quiz/submit` `{proposals: [{"skill_id", "proposed_level", "score"?, "safety_review_required"?}], approver_id?, approver_pin?, confirm_immediately?}`:
  - Hard-clamps every `proposed_level <= 2.0` (`{0.0, 0.5, 1.0, 1.5, 2.0}`) and preserves optional per-proposal `score` (e.g. `"3/3"`) and `safety_review_required` (`bool`) in `proposals_json`.
  - **Standard (Pending) Flow**: When `approver_id`/`approver_pin` and `confirm_immediately` are omitted, queues `"pending"` submission for Guide/Admin review and returns `{"submission": ..., "confirmed": false}`.
  - **Inline Guide PIN Confirmation**: When `approver_id` + `approver_pin` are supplied (or `confirm_immediately: true` from an active Admin session), verifies PBKDF2 PIN **outside `DB_LOCK`** and confirms approver is an active Admin, then atomically records the submission as `status='reviewed'` AND inserts Admin endorsements for every proposal with `proposed_level > 0`, returning `{"submission": ..., "confirmed": true, "endorsed_count": N, "rpg": ...}`.
- `GET /api/admin/placements` → lists pending placement submissions with learner name, domain name, and proposals (including `score` and `safety_review_required` when present).
- `POST /api/admin/placements/<id>/review` `{decisions: [{"skill_id", "approved_level"}]}` (`approved_level: 0` skips/rejects) → writes Admin endorsement events for approved items and marks submission `"reviewed"`. Learner-submitted proposals remain strictly hard-clamped to `<= 2.0`, while Guides may intentionally select a **Direct Guide Override (`2.5–4.0`)** during review when they have already observed live mastery.

### Admin: Users, Audit & Rollbacks
- `GET /api/admin/users` → all users + summary stats (XP, level, L4 count, endorsements granted)
- `POST /api/admin/users` `{name, role, pin}` → creates user
- `PUT /api/admin/users/<id>` `{name?, role?, pin?}` → updates user (prevents removing the last Admin!)
- `DELETE /api/admin/users/<id>` → deletes user (prevents deleting last Admin or self)
- `GET /api/admin/audit` `?approver_id=&learner_id=&skill_id=&include_revoked=1` → full endorsement ledger log + `revocation_batches`
- `POST /api/admin/rollbacks/preview` `{mode, target_approver_a, target_approver_b?, skill_id?, since_ts?, until_ts?}` → dry-run impact summary
- `POST /api/admin/rollbacks` `{mode, target_approver_a, target_approver_b?, skill_id?, since_ts?, until_ts?, reason}` → commits rollback batch
- `POST /api/admin/rollbacks/<batch_id>/undo` → reverses rollback batch

### Admin: Curriculum Customization & 3-Way GitHub Sync
- `GET /api/admin/curriculum` → all packs, domains, and skills including disabled & local overrides
- `PUT /api/admin/curriculum/override` `{entity_type, entity_id, pack_id, disabled?, override_data?}` → saves/clears local override or hide toggle
- `POST /api/admin/curriculum/custom-skill` `{domain_id, name, summary, skill_type?, unlock_rules, scale, resources?}` → creates a local family skill inside `packs/local-custom/`
- `GET /api/admin/sync/sources` → configured GitHub pack sources
- `POST /api/admin/sync/sources` `{pack_id, repo_url, branch, subpath}` → saves/updates GitHub repo source
- `POST /api/admin/sync/check` `{pack_id}` (or `{repo_url, branch, subpath}`) → fetches GitHub zipball/files into temp staging, runs 3-way hash diff against `pack_sources.file_hashes_json` + `curriculum_overrides`, returns structured conflict report:
  ```json
  {
    "sync_token": "<id>",
    "pack_id": "core",
    "clean_updates": [...],
    "modified_conflicts": [{"entity_type","entity_id","name","local_data","upstream_data"}],
    "disabled_updates": [{"entity_type","entity_id","name","upstream_data"}],
    "new_items": [{"entity_type","entity_id","name","upstream_data"}],
    "removed_upstream": [...]
  }
  ```
- `POST /api/admin/sync/apply` `{sync_token, resolutions: {"<entity_type>:<entity_id>": "keep_mine"|"take_upstream"|"keep_disabled"|"enable_update"|"add"|"skip"}}` → applies clean updates + resolutions atomically and updates stored upstream hashes!

---

## 9. Frontend Module Contracts (`public/tree.js` & `public/print.js`)

### `public/tree.js` (Owned by `frontend-tree`)
Exported API imported by `public/app.js`:
```js
export function createSkillTree(containerEl, callbacks)
// callbacks: { onSelectSkill(skillId), onSelectDomain(domainId), onTakeQuiz(domainId), onToggleActive(skillId) }
// returns controller: { update(state, opts), focusDomain(domainId), resetView(), destroy() }
```
- Renders an interactive, responsive **RPG Skill Tree SVG** (pan/drag, wheel/pinch + `+/-` buttons, Fit-to-View button, Ring filter / Domain focus pills) using strictly CSS theme tokens (`var(--bg-canvas)`, `var(--bg-tile)`, `var(--accent)`, `var(--accent-fg)`, `var(--accent-text)`, `var(--text-primary)`, `var(--text-muted)`, `var(--border-color)`, `var(--success-color)`, `var(--warning-color)`, `var(--danger-color)`).
- **Frontier Horizon Progressive Map Disclosure (Default Mode)**:
  - Supports `"frontier"` (default for new users) and `"full"` view modes persisted in `localStorage` (`lc_tree_view_mode`) via an accessible `Frontier` / `Full Map` toggle pill (`>= 44px` height).
  - **Stable World Coordinates**: `computeConstellationLayout()` computes identical world positions in both modes so blooming a newly unlocked portal or toggling `Frontier ↔ Full Map` never jumps existing nodes.
  - **`"frontier"` Mode Visibility**: Renders unlocked skills (including `mastered` and `locked_suspended`) + 1-hop next skills inside unlocked domains (muted dashed silhouettes), hiding locked nodes `2+` hops deep. Locked Ring 2 domains (and locked Ring 3 domains once at least one Ring 2 domain unlocks) render as **collapsed single-emblem Domain Portals** (icon + short name + 1-line unlock teaser from `unmet_requirements[0]`) without internal locked skill nodes; on Day 1 (0 Ring 2 domains unlocked), Ring 3 renders as a soft outer horizon ring (*"Adulthood Domains Ahead"*).
  - **HUD & Roots Progress Crest**: In `"frontier"` mode, the domain quick-jump bar displays unlocked domains only (no padlock wall); when `state.ring_breadth["1"]` is present, renders a compact **Roots Progress Crest** pill (`Roots X/5` → accent-glowing `Roots Ready 5/5` when `roots_ready_2` is true).
- Distinct, immediately readable visual states:
  - **Locked**: subtle muted node + dashed prereq edges.
  - **Available / Unlocked (`0.0`)**: crisp outlined node with glow on hover (welcoming Day-1 starter highlight when `total_xp === 0`).
  - **In Progress (`0.5–2.5`)**: partial radial progress ring around node + numeric badge (`1.5`, `2.0`, etc.) + subtle indicator if marked **Working On**.
  - **Proficient (`3.0–3.5`)**: solid accent fill + crisp ring.
  - **Mastered (`4.0`)**: ornate double-ring / star halo (indicates peer-mentor status!).
  - **Suspended (`locked_suspended`)**: warning amber dashed ring + pause/lock emblem + preserved level badge (hover/click clearly explains *"Paused at Level X.X — re-verify prerequisite"*).
  - **Pending Peer (`1/2`)**: subtle half-filled endorsement pip so learners see they're one peer away!
- Hovering/selecting any node highlights its upstream prerequisites and downstream unlocks so the "web of life" feels alive and discoverable!

### `public/print.js` (Owned by `frontend-app`)
Exported API:
```js
export function printProficiencyScale(skill, domain, learnerName)
```
- Opens a CSP-safe `blob:` HTML printable Marzano 0.0–4.0 proficiency scale worksheet with `2.0`, `3.0`, `4.0` checklists, tightened derived half-step guide (`0.5`–`3.5`), compact **"Recommended Study Resources"** footer box when `skill.resources` is non-empty, learner name/date header, and physical **Peer 1 / Peer 2 / Guide / Mentor (Admin)** sign-off lines so families can print and take it camping/hiking!
