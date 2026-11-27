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
  - All `/api/*` responses MUST include `Cache-Control: no-store`.
  - All static asset references (`styles.css`, `tree.css`, `app.js`, `tree.js`, `print.js`, `theme-boot.js`, `theme-engine.js`) use `?v=1` matching `ASSET_VERSION = "1"` in `public/theme-engine.js`.
- **Target Form Factors**: Desktop browsers, tablets, and shared wall touchscreens (minimum `44px` touch targets for PIN keys, skill actions, and nav buttons). No offline queue; every skill provides a **Print Proficiency Scale** button (`public/print.js`) that renders a clean printable Marzano 0–4 sheet with paper sign-off lines.

---

## 2. Marzano 0.0–4.0 Half-Point Scale & RPG XP Rules

### 2.1 Scale Representation
- Valid mastery scores are `0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0`.
- In SQLite, store integer `level_x2` in `0..8` (`level = level_x2 / 2.0`) to avoid floating-point drift.
- In JSON APIs, accept and return float `level` (`0.0` .. `4.0`), strictly validated as a multiple of `0.5` in `[0.5, 4.0]` for endorsements.
- **Authoring rule**: Every skill file authors ONLY explicit criteria for **`2.0`** (Foundational/Declarative), **`3.0`** (Target/Performative), and **`4.0`** (Advanced/Passion). All other scores are derived uniformly by the engine:
  - `0.0`: No success yet, even with help.
  - `0.5`: With help, partial success at 2.0 basics.
  - `1.0`: With help, partial success at 2.0 and/or 3.0 content.
  - `1.5`: Independent partial success at 2.0 content.
  - `2.0`: Independent full mastery of 2.0 foundational/declarative criteria.
  - `2.5`: Independent 2.0 + partial success at 3.0 target criteria.
  - `3.0`: Independent full mastery of 3.0 performative target criteria.
  - `3.5`: Independent 3.0 + partial success at 4.0 advanced criteria.
  - `4.0`: Independent full mastery of 4.0 advanced/passion criteria.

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

*(Note: Disabled/hidden skills are ignored when evaluating `domain_count`, and if a referenced prerequisite skill is explicitly disabled by an Admin, that specific `skill_min` clause evaluates as satisfied so disabling one skill never permanently bricks downstream branches!)*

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
  "summary": "Safely grip, sharpen, and use a chef's knife for uniform everyday meal prep.",
  "order": 1,
  "unlock_rules": {
    "all_of": [
      { "type": "skill_min", "skill_id": "safety-home-basics.kitchen-safety", "min_level": 3.0 }
    ]
  },
  "scale": {
    "2.0": {
      "label": "Foundational Knowledge",
      "criteria": [
        "Names essential knife types (chef's, paring, serrated) and their proper uses.",
        "Explains pinch grip, claw hand positioning, and cutting-board stabilization.",
        "Describes safe washing, drying, honing, and storage practices."
      ]
    },
    "3.0": {
      "label": "Independent Mastery (Target)",
      "criteria": [
        "Demonstrates consistent pinch grip and claw hand without prompting across a full prep session.",
        "Produces uniform dice, slice, and julienne cuts on vegetables cleanly and safely.",
        "Hones a chef's knife properly and cleans/stores knives safely immediately after use."
      ]
    },
    "4.0": {
      "label": "Above & Beyond",
      "criteria": [
        "Sharpens a dull knife on a whetstone to a clean paper-slicing edge.",
        "Prepares a multi-component meal requiring varied knife cuts cleanly at pace, or teaches safe knife technique to a beginner."
      ]
    }
  }
}
```

### 5.5 `quiz.json` (Domain Placement Quiz — "Where Are You At?")
```json
{
  "domain_id": "cooking-nutrition",
  "title": "Cooking & Nutrition — Quick Placement Check",
  "description": "Answer honestly to estimate your starting levels. An admin will review and approve your selections.",
  "questions": [
    {
      "id": "q1",
      "skill_id": "cooking-nutrition.knife-skills",
      "prompt": "How comfortable are you using a chef's knife to prep vegetables?",
      "options": [
        { "label": "I haven't practiced this yet", "estimated_level": 0.0 },
        { "label": "I know the safety basics and can chop with someone guiding me", "estimated_level": 1.0 },
        { "label": "I know knife types, pinch grip, and claw hand rules", "estimated_level": 2.0 },
        { "label": "I regularly dice and slice meals independently and safely", "estimated_level": 3.0 }
      ]
    }
  ]
}
```
- Placement quizzes NEVER estimate above `3.0` (Levels `3.5` and `4.0` always require Admin evaluation directly).
- Submitting a placement quiz creates a `placement_submissions` row with status `"pending"` containing the learner's confirmed `[{skill_id, proposed_level}]` list. Admin reviews in batch (approve all / adjust / reject individual items), which writes Admin endorsement events into `endorsements`!

---

## 6. Canonical Core Curriculum Registry (14 Domains & Anchor Skill IDs)

> **Curriculum Authors MUST use these exact `domain_id`s and include the listed Anchor Skill IDs** so cross-domain `unlock_rules` across Ring 2 and Ring 3 resolve with zero broken links. Each domain should contain **10–12 high-craft skills** (~145–160 skills total).
> **Root Frontier Rule**: Across all four Ring 1 domains combined, **10–12 skills total** (2–3 per Ring 1 domain) have empty `unlock_rules` so Day 1 learners start with a crisp, uncluttered RPG root ring!

### Ring 1 — Roots (`domain.unlock_rules: null`) — Owned by `curr-roots`
1. **`self-management`** (order 1): Anchor IDs: `self-management.daily-routines`, `self-management.time-planning`, `self-management.emotional-regulation`, `self-management.goal-setting`
2. **`literacy-communication`** (order 2): Anchor IDs: `literacy-communication.active-reading`, `literacy-communication.clear-writing`, `literacy-communication.active-listening`, `literacy-communication.research-basics`
3. **`numeracy-reasoning`** (order 3): Anchor IDs: `numeracy-reasoning.mental-math`, `numeracy-reasoning.fractions-ratios`, `numeracy-reasoning.measurement-estimation`, `numeracy-reasoning.reading-data`
4. **`safety-home-basics`** (order 4): Anchor IDs: `safety-home-basics.emergency-response`, `safety-home-basics.kitchen-safety`, `safety-home-basics.cleaning-laundry`, `safety-home-basics.basic-knots-tools`

### Ring 2 — Practical Independence — Owned by `curr-practical`
5. **`cooking-nutrition`** (order 5, unlocks via `safety-home-basics.kitchen-safety >= 3.0`): Anchor IDs: `cooking-nutrition.knife-skills`, `cooking-nutrition.food-safety`, `cooking-nutrition.meal-planning`
6. **`outdoors-wilderness`** (order 6, unlocks via `safety-home-basics.emergency-response >= 2.0` AND `safety-home-basics.basic-knots-tools >= 2.0`): Anchor IDs: `outdoors-wilderness.map-compass`, `outdoors-wilderness.leave-no-trace`, `outdoors-wilderness.fire-craft`, `outdoors-wilderness.shelter-campcraft`
7. **`first-aid-health`** (order 7, unlocks via `safety-home-basics.emergency-response >= 3.0`): Anchor IDs: `first-aid-health.wound-care`, `first-aid-health.cpr-choking`, `first-aid-health.fitness-fundamentals`
8. **`home-maintenance-trades`** (order 8, unlocks via `safety-home-basics.basic-knots-tools >= 3.0` AND `numeracy-reasoning.measurement-estimation >= 2.0`): Anchor IDs: `home-maintenance-trades.hand-power-tools`, `home-maintenance-trades.plumbing-electrical-safety`, `home-maintenance-trades.vehicle-basics`

### Ring 3 — Adulthood, Citizenship & Mastery
- Owned by **`curr-mind-money`**:
  9. **`personal-finance`** (order 9, unlocks via `numeracy-reasoning.fractions-ratios >= 3.0` AND `domain_count(self-management, >=2.0, 3)`): Anchor IDs: `personal-finance.budgeting`, `personal-finance.banking-credit`, `personal-finance.taxes-basics`
  10. **`rhetoric-philosophy`** (order 10, unlocks via `literacy-communication.active-reading >= 3.0` AND `literacy-communication.clear-writing >= 3.0`): Anchor IDs: `rhetoric-philosophy.logical-fallacies`, `rhetoric-philosophy.argument-structure`, `rhetoric-philosophy.ethics-reasoning`
  11. **`science-world`** (order 11, unlocks via `numeracy-reasoning.reading-data >= 3.0` AND `literacy-communication.research-basics >= 2.0`): Anchor IDs: `science-world.scientific-method`, `science-world.everyday-physics`, `science-world.ecology-systems`
- Owned by **`curr-society-life`**:
  12. **`civics-law-community`** (order 12, unlocks via `literacy-communication.active-reading >= 3.0` AND `domain_count(self-management, >=3.0, 2)`): Anchor IDs: `civics-law-community.government-voting`, `civics-law-community.contracts-rights`, `civics-law-community.community-leadership`
  13. **`relationships-social`** (order 13, unlocks via `self-management.emotional-regulation >= 3.0` AND `literacy-communication.active-listening >= 3.0`): Anchor IDs: `relationships-social.healthy-boundaries`, `relationships-social.conflict-resolution`, `relationships-social.teamwork-feedback`
  14. **`career-tech-logistics`** (order 14, unlocks via `domain_count(self-management, >=3.0, 3)` AND `literacy-communication.clear-writing >= 3.0`): Anchor IDs: `career-tech-logistics.resumes-interviews`, `career-tech-logistics.cybersecurity-privacy`, `career-tech-logistics.project-planning`
- Plus **`packs/example-extension/`** (owned by `curr-society-life`): 1 small example drop-in pack (`id: "backcountry-aquatics"`, 1 domain, 3 skills) hooking into `outdoors-wilderness.leave-no-trace` and `first-aid-health.cpr-choking` to prove third-party drop-in packs work with zero core edits!

---

## 7. SQLite Schema (`lc_engine/db.py`)

```sql
users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK(role IN ('admin', 'learner')),
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  theme_id TEXT DEFAULT 'metro',
  theme_mode TEXT DEFAULT 'dark',
  accent_color TEXT DEFAULT '#00ABA9',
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
    "active_skill_ids": ["safety-home-basics.kitchen-safety"],
    "domains": [ { "id", "name", "short_name", "ring", "order", "icon", "accent_hint", "description", "pack_id", "unlocked", "unmet_requirements", "stats": {"total", "unlocked", "proficient", "mastered"}, "has_quiz", "pending_quiz_submission_id" } ],
    "skills": [ { "id", "domain_id", "pack_id", "name", "summary", "order", "scale", "unlock_rules", "status": "unlocked"|"locked"|"locked_suspended", "achieved_level", "effective_level", "xp_earned", "unmet_requirements", "pending_peer_endorsement", "endorsements": [{"id","level","approver_id","approver_name","approver_was_admin","created_at"}], "is_active": bool, "is_overridden": bool } ],
    "eligible_approvers_by_skill": { "<skill_id>": [{"id", "name", "role"}] }
  }
  ```
- `POST /api/active-skills/toggle` `{skill_id}` → toggles pinned/working-on status for current learner → `{"active_skill_ids": [...]}`
- `POST /api/endorsements` `{learner_id, skill_id, level, approver_id, approver_pin}`:
  - Supports **both** inline shared-screen PIN sign-off (verifies `approver_id + approver_pin` directly without switching sessions!) **and** logged-in Admin sign-off (if current session is Admin and `approver_id` omitted).
  - Enforces: `level > 3.0` strictly Admin-only; peer must hold active unlocked `4.0` on `skill_id` and `approver_id != learner_id`.
  - Returns updated `skill` state + updated `rpg` summary!

### Placement Quizzes
- `GET /api/domains/<domain_id>/quiz` → returns `quiz.json` for that domain
- `POST /api/domains/<domain_id>/quiz/submit` `{proposals: [{"skill_id", "proposed_level"}]}` → queues pending placement submission for Admin review (clamps `proposed_level <= 3.0`).
- `GET /api/admin/placements` → lists pending placement submissions with learner name, domain name, and proposals.
- `POST /api/admin/placements/<id>/review` `{decisions: [{"skill_id", "approved_level"}]}` (`approved_level: 0` skips/rejects) → writes Admin endorsement events for approved items and marks submission `"reviewed"`.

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
- `POST /api/admin/curriculum/custom-skill` `{domain_id, name, summary, unlock_rules, scale}` → creates a local family skill inside `packs/local-custom/`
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
- Distinct, immediately readable visual states:
  - **Locked**: subtle muted node + dashed prereq edges.
  - **Available / Unlocked (`0.0`)**: crisp outlined node with glow on hover.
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
- Opens a CSP-safe `blob:` HTML printable Marzano 0.0–4.0 proficiency scale worksheet (with `2.0`, `3.0`, `4.0` checklists, derived half-step guide, learner name/date header, and physical **Peer 1 / Peer 2 / Admin Sign-Off** lines so families can print and take it camping/hiking!).
