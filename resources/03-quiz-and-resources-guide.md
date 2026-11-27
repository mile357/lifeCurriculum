# 03 — Placement Quizzes (Level 2.0 Cap) & Learning Resources Guide

This guide defines the authoring standards, JSON contracts, source-vetting rules, and platform integration specifications for two core LifeCurriculum capabilities:

1. **Multi-Question Placement Checks (`quiz.json` v2)** — objective, criterion-referenced checks capped strictly at **Level `2.0`** (`0.0`–`2.0`).
2. **Curated Learning Resources (`resources` on `<skill-slug>.json`)** — verified, high-craft books, accredited videos, and guides that eliminate *"where do I start?"* friction.

---

## Part A: Refactored Placement Checks (`quiz.json` v2 — Strictly Capped at `2.0`)

### 1. Why the Level `2.0` Cap Matters
Under LifeCurriculum's Marzano contract:
- **Level `2.0`** is purely declarative/conceptual knowledge and scenario recognition — reliably measurable by short objective questions.
- **Level `3.0`** requires **real-world independent performance** observed by an Admin or two Level 4 peers — it can NEVER be granted by a multiple-choice quiz.

Capping placement checks strictly at **`2.0`** delivers four simultaneous wins:
1. **Marzano validity**: No unverified `3.0` credit without real demonstration.
2. **Gordon autonomy**: Eliminates the distrustful *"learner claims 3.0 → parent downgrades/rejects"* power clash.
3. **BJ Fogg momentum**: Experienced kids/teens fast-forward straight to `2.0` (*"Pre-Flight Ready"*, +75 XP!) and jump immediately into exciting hands-on `3.0` showcases.
4. **Developmental fairness**: Objective micro-scenarios eliminate Dunning-Kruger over/under-reporting and shame-laden self-rating checklists.

---

### 2. Authoring Standards for Placement Questions

| Dimension | Binding Standard |
|---|---|
| **Coverage** | **100% of enabled skills** in a domain must have a question block in `quiz.json` (zero orphaned skills). |
| **Questions per Skill** | **3 questions default** (4 required whenever `scale["2.0"].criteria` has 4 bullets, and recommended for safety-critical skills; **minimum 3** per skill). |
| **Full Criterion Coverage** | Every question MUST reference a valid `criterion_index` (0-based index into `skill.scale["2.0"].criteria`), AND **every `2.0` criterion (`0..k-1`) must be covered by at least one question** (verified by `validate_packs.py`). Typical mix: (1) **Vocab / Recognition**, (2) **Core Principle / Safety Rule**, (3) **Real-World Micro-Scenario / Error Spotting** (+ optional 4th safety/misconception check). |
| **Answer Format** | **3–4 plausible answer choices** (1 `correct: true`, 2–3 realistic distractors — zero trick wording, zero leaked answers inside options) **PLUS** an explicit, zero-shame **`"I'm not sure yet"`** option (`"is_unsure": true`, scores `0`) so learners never guess blindly or feel bad skipping. On render, `public/app.js` **shuffles non-`is_unsure` options** (pinning `"I'm not sure yet"` last) so retakes measure real understanding, not option-position memory. |
| **Formative Explanation** | Every question MUST include a concise 1-sentence `explanation` shown after answering so missed items immediately teach the concept *and* give Guides clear evidence during review. |
| **Critical-Safety Flag** | Tag life-safety items (e.g., grease fire + water, bleach + ammonia, live electrical hazard, 911/choking red flags) with `"critical_safety": true`. Missing a critical-safety item caps that skill's placement at **`1.0` max** and surfaces an explicit **`"Safety Review Required"`** flag so the Guide and learner briefly review that hazard together before independent `1.5`/`2.0` credit. |
| **Reading-Level Ceilings & Read-Aloud Neutrality** | **Ring 1**: Grade 3–4 plain language (short sentences, concrete scenarios). **Ring 2**: Grade 5–6. **Ring 3**: Grade 7–9. Always support **oral read-aloud administration** with a parent/guide — **reading questions aloud NEVER downgrades an independent `2.0` quiz score** to `0.5`/`1.0` (vital for dyslexic and age 8–9 learners). |
| **Tone, Copy & Unlimited Retries** | Title learner-facing checks as **"Fast-Forward Check"** or **"Where Should We Start?"** — never *"Test"* or *"Exam"*. Zero deficit statements (*"I often interrupt and zone out"*) and zero suspicion language (*"Answer honestly so an admin can verify"*). **Unlimited, zero-stigma retries**: learners may read explanations, explore `resources`, and retake or jump straight to live practice anytime with zero cooldowns. |

---

### 3. Deterministic Scoring Rules (Hard-Capped at `2.0`)

Each skill's proposed placement level is computed deterministically from its objective item block:

- **3-Question Skill Block** (default):
  - `0 / 3` correct → **`0.0`**
  - `1 / 3` correct → **`0.5`** *(initial partial familiarity — ready for quick coaching)*
  - `2 / 3` correct → **`1.5`** *(independent partial `2.0` foundations)*
  - `3 / 3` correct → **`2.0`** *(Pre-Flight Ready!)*
- **4-Question Skill Block** (required for 4-bullet `2.0` scales; recommended for safety-critical skills):
  - `0 / 4` correct → **`0.0`**
  - `1 / 4` correct → **`0.5`** *(initial partial familiarity — ready for quick coaching)*
  - `2 / 4` correct → **`1.0`** *(developing `2.0` familiarity — ready for brief guided review)*
  - `3 / 4` correct → **`1.5`** *(independent partial `2.0` foundations)*
  - `4 / 4` correct → **`2.0`** *(Pre-Flight Ready!)*
- **Critical-Safety Override**: If any item with `"critical_safety": true` is answered incorrectly or `"unsure"`, cap the skill's computed level at **`min(computed, 1.0)`** and attach **`safety_review_required: true`** (meaning *"missed a life-safety rule — brief warm review with Guide before independent 1.5/2.0 credit"*). *(Note: capping at `1.5` would be a no-op on 3–4 item blocks since missing any single item already caps at `1.5`!)*
- **Note on `0.5`/`1.0` Quiz Outputs**: On an initial placement check, `0.5` and `1.0` represent *starting familiarity* (never a deficit judgment), calibrated warmly by the Guide.
- **Global Hard Clamp**: The schema, `lc_engine/graph.py` validator, `lc_engine/ledger.py` `submit_placement_quiz()`, and `public/app.js` MUST all hard-clamp quiz proposals to **`<= 2.0`** (`{0.0, 0.5, 1.0, 1.5, 2.0}`).

---

### 4. Preventing Test Fatigue & Protecting Instant Shine (Chunked UX Design)

A domain with 10 skills × 3 questions = 30 questions. Forcing an 8-year-old through 30 consecutive questions on topics they've never studied would violate both Fogg's Simplicity Chain and developmental attention limits. Therefore, the refactored quiz UX supports **two frictionless modes** powered by the same `quiz.json`:

1. **Single-Skill "Fast-Forward Check" (90 seconds)**:
   - Accessible directly inside any unlocked skill drawer (*"Already know the basics? Take the 3-question Fast-Forward Check → up to Level 2.0"*).
   - Learner answers just 3–4 questions for that single skill and submits that skill's proposal cleanly.
2. **Domain Placement Check with 1-Click Pre-Screen**:
   - Step 1 (*Pre-Screen*, ~15 seconds): Shows the domain's skills as simple tap cards: *"Tap any skills you already know a bit about — everything else starts cleanly at 0.0."*
   - Step 2 (*Questions*): Displays ONLY the question blocks for selected skills (keeping sessions under 5–8 minutes!), shuffling non-`is_unsure` options on render.
   - Step 3 (*Instant Shine & Non-Veto Guide Confirmation*):
     - Shows immediate, upbeat **Shine** copy (*"3/3 on Kitchen Safety — Pre-Flight Cleared for Level 2.0 (+75 XP once your Guide confirms!)"*), 1-sentence teaching explanations on any missed items, and any `Safety Review Required` highlight.
     - Offers **both** *"Submit for Guide Review"* (queued batch review with objective score evidence like `3/3 → 2.0`) **AND** an optional inline **"Confirm Now with Guide PIN"** button (reusing the existing inline shared-screen PIN pattern in `docs/CONTRACTS.md §8`) so a nearby parent/guide can celebrate and trigger instant XP + branch unlock in 3 seconds!
     - **Non-Veto Norm (Gordon)**: Guide review of objective v2 checks is a light celebration/coaching touchpoint, never an arbitrary veto — if a learner scored `3/3` objectively, celebrate and confirm `2.0`; if safety-flagged at `1.0`, warmly talk through the safety rule together.

---

### 5. Proposed `quiz.json` v2 Schema

```json
{
  "schema_version": 2,
  "domain_id": "safety-home-basics",
  "title": "Safety & Home Basics — Fast-Forward Check",
  "description": "See which Level 2.0 foundations you already know so you can jump straight to hands-on 3.0 practice!",
  "max_level": 2.0,
  "skill_checks": [
    {
      "skill_id": "safety-home-basics.kitchen-safety",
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
        },
        {
          "id": "kitchen-safety-q2",
          "criterion_index": 1,
          "critical_safety": false,
          "prompt": "Why should pot handles always be turned inward toward the back or side of the stove?",
          "options": [
            { "id": "a", "label": "So the food inside heats up faster", "correct": false },
            { "id": "b", "label": "So nobody accidentally bumps or pulls a hot pot off the burner", "correct": true },
            { "id": "c", "label": "So steam escapes away from the kitchen wall", "correct": false },
            { "id": "u", "label": "I'm not sure yet", "correct": false, "is_unsure": true }
          ],
          "explanation": "Handles sticking out over the edge can easily be snagged by a sleeve, elbow, or younger sibling."
        },
        {
          "id": "kitchen-safety-q3",
          "criterion_index": 2,
          "critical_safety": false,
          "prompt": "You just finished cutting raw chicken on a cutting board and want to slice apples next. What is the safe move?",
          "options": [
            { "id": "a", "label": "Wipe the board with a dry paper towel and slice the apples", "correct": false },
            { "id": "b", "label": "Flip the cutting board over and use the clean side", "correct": false },
            { "id": "c", "label": "Wash hands, knife, and board with hot soapy water—or grab a fresh clean board and knife", "correct": true },
            { "id": "u", "label": "I'm not sure yet", "correct": false, "is_unsure": true }
          ],
          "explanation": "Raw poultry juices carry bacteria that spread to ready-to-eat foods unless surfaces and hands are thoroughly washed."
        }
      ]
    }
  ]
}
```

### Platform Refactor Touchpoints for `quiz.json` v2 (Phase 3 Implemented Contract)
- `lc_engine/graph.py` & `scripts/validate_packs.py`: Validate `schema_version: 2`, `max_level <= 2.0`, 100% enabled skill coverage in `skill_checks`, 3–4 questions per skill (4 required when `scale["2.0"].criteria` has 4 bullets), **full `criterion_index` coverage of every `2.0` bullet (`0..k-1`)**, 3–4 non-unsure options + exactly 1 `is_unsure: true` option, exactly 1 `correct: true` option per question, and non-empty `explanation`. Continue validating legacy v1 (`questions`) cleanly while providing `--strict-v2` in `scripts/validate_packs.py` for Phase 4 enforcement. Also validate `skill_type` (`"capability" | "habit"`) and verify zero `"habit"` Ring 1 Day-1 roots.
- `lc_engine/ledger.py` & `server.py`: Hard-clamp `submit_placement_quiz()` proposals to `<= 2.0` (`min(x2_to_level(x2), 2.0)`), preserve optional per-proposal `score` (`"3/3"`) and `safety_review_required` (`bool`) in `proposals_json`, expose `skill.has_quiz_check` and `domain.quiz_schema_version` (`1 | 2 | null`) in `GET /api/state`, return `schema_version` and `max_level: 2.0` from `GET /api/domains/<domain_id>/quiz`, and accept optional inline Guide PIN confirmation (`approver_id` + `approver_pin`, or `confirm_immediately: true` if Admin session — PBKDF2 verified outside `DB_LOCK`) on `POST /api/domains/<domain_id>/quiz/submit`, returning `{"submission", "confirmed", "endorsed_count", "rpg"}`.
- `public/app.js`: Update `openQuizModal(domainId, { focusSkillId })` to support (a) single-skill 90-second Fast-Forward mode + domain Pre-Screen mode, (b) shuffled non-`is_unsure` option rendering + objective scoring (`0.0–2.0` only; `QUIZ_LEVELS = [0.0, 0.5, 1.0, 1.5, 2.0]`; `critical_safety` miss caps at `1.0`), (c) instant Shine feedback + 1-sentence explanations + unlimited retries, and (d) inline *"Confirm Now with Guide PIN"* confirmation.
- `docs/CONTRACTS.md` & `packs/README.md`: Synchronized with Schema v2 (`max_level: 2.0`) and inline Guide PIN submission.

---

## Part B: Curated Learning Resources (`resources` Field on Skills)

### 1. Purpose ("Spark Prompts" That Eliminate Blank-Page Friction)
A proficiency scale tells a learner *what mastery looks like*, but without great resources a 10-year-old (or busy parent) still asks: *"Okay, where do I actually learn this?"*
Every skill will gain a curated **`resources`** array directly inside `<skill-slug>.json` so learners can jump from `0.0` into real practice in **under 15 minutes**.

### 2. Proposed Skill `resources` JSON Schema

```json
"resources": [
  {
    "title": "Salt, Fat, Acid, Heat: Mastering the Elements of Good Cooking",
    "type": "book",
    "author_or_source": "Samin Nosrat",
    "isbn": "978-1476753836",
    "url": "https://www.saltfatacidheat.com/",
    "age_band": "12-18",
    "covers_levels": ["2.0", "3.0"],
    "duration_or_scope": "Part 2: Heat (pp. 129–158)",
    "notes": "Illustrated, joyful explanation of dry vs. moist heat; great for teens and parents cooking together."
  },
  {
    "title": "How to Use a Chef's Knife Properly (Pinch Grip & Claw)",
    "type": "video",
    "author_or_source": "America's Test Kitchen",
    "url": "https://www.youtube.com/watch?v=...",
    "age_band": "all-ages",
    "covers_levels": ["2.0", "3.0"],
    "duration_or_scope": "6 min (captioned)",
    "notes": "Clear close-up camera angles showing pinch grip, claw hand, and board stabilization."
  }
]
```

#### Field Specification
| Field | Required? | Allowed Values / Rules |
|---|---|---|
| `title` | **Required** | Exact verified title of the book, video, or guide. |
| `type` | **Required** | One of: `"book"`, `"video"`, `"guide"`, `"interactive"`. |
| `author_or_source` | **Required** | Author name (for books) or accredited organization/channel (for videos/guides). |
| `url` | Required for `video`, `guide`, `interactive`; optional for `book` | Must be a **verified live `https://` URL** (never invented from memory!). |
| `isbn` | Recommended for `book` | Verified ISBN-13 (or ISBN-10) when available so families can look it up at any local library. |
| `age_band` | **Required** | One of: `"8-12"`, `"12-18"`, `"all-ages"`. |
| `covers_levels` | **Required** | Non-empty subset of `["2.0", "3.0", "4.0"]` showing which tiers the resource teaches. |
| `duration_or_scope` | **Required** | Concrete commitment cue — e.g., `"5 min (captioned)"`, `"Ch. 2–3 (~20 pages)"`, `"Interactive simulator (~10 min)"`. |
| `co_review_recommended` | Optional (default `false`) | Boolean; set `true` for sensitive or high-risk topics (crisis/988, body/consent, graphic first aid, fire/power tools) so younger learners see a friendly *"Best explored with a Guide/parent"* cue. |
| `notes` | **Required** | 1 crisp sentence explaining *why* this resource matches this exact skill (and any parent co-reading or accessibility tip). |

---

### 3. Strict Source-Vetting & Zero-Hallucination Policy

> **HARD RULE — ZERO HALLUCINATIONS**: Never fabricate a book title, author, ISBN, YouTube video ID, or URL from memory. Every single `resources` entry added to `packs/` MUST be **explicitly verified via web lookup** before it is written to JSON. If an exact verified match cannot be confirmed, leave `resources` with only verified entries (never pad with guessed links).

#### Preferred Resource Hierarchy
1. **Books (Gold Standard when an exact match exists — Youth-Facing First!)**:
   - Prefer **youth-facing**, illustrated, library-findable books that speak respectfully directly to kids/teens (e.g., *The Complete Cookbook for Young Chefs* by America's Test Kitchen, *Scouting America / BSA Fieldbook*, *NOLS Wilderness First Aid*, *The Psychology of Money*, *Storey's* hands-on craft guides).
   - If an adult/parenting classic is included (e.g., a communication or psychology guide), explicitly note *"Best for parent/learner co-reading"* in `notes` so an 11-year-old isn't handed a parenting manual.
   - Always specify a **targeted chapter/section** in `duration_or_scope` for long books so a 10-year-old isn't handed a 400-page encyclopedia without a bookmark!
2. **Accredited / Widely Accepted Videos & Online Guides**:
   - **Health / First Aid / Safety**: American Red Cross, American Heart Association (AHA), NOLS, National Safety Council, Ready.gov, NFPA, CDC, Stop the Bleed.
   - **Cooking / Nutrition**: America's Test Kitchen (ATK), Serious Eats, BBC Good Food, USDA FoodSafety.gov.
   - **Outdoors / Navigation**: REI Co-op Expert Advice, Leave No Trace Center (lnt.org), Scouting America / BSA, Animated Knots by Grog (`animatedknots.com`).
   - **Home Maintenance / Trades**: This Old House, Dad How Do I?, Park Tool (bike repair), Family Handyman.
   - **Math / Science / Civics / Finance / Logic**: Khan Academy, CrashCourse, Veritasium, Kurzgesagt, Ted-Ed, Consumer Financial Protection Bureau (CFPB), iCivics, Federal Trade Commission (FTC / consumer.gov), Common Sense Media (digital citizenship).
   - **Communication / Emotions / Relationships**: Child Mind Institute, Greater Good Science Center (UC Berkeley), Gordon Training International.
3. **Multimodal Choice & Fast-Ramp Balance (Gordon + Child-Psych + Fogg)**:
   - Target **1–3 curated resources per skill** (quality over link-dumping!). Offering 2–3 varied modalities empowers **learner choice** (*how* they want to learn).
   - For Ring 1–2 skills, aim to pair **at least one fast-ramp visual/video or illustrated guide (≤15 min)** (supporting concrete learners, younger readers, and dyslexic learners) with **one great youth-facing book** where an exact match exists.
4. **Automatic Disqualifiers (Never Include)**:
   - ❌ Unverified or broken URLs, clickbait channels, content farms, or paywalled-only courses with no free/library path.
   - ❌ Fear-mongering safety content, diet-culture/weight-shaming health advice, or crypto/get-rich-quick/hustle-scam finance influencers.
   - ❌ Patronizing "kiddie" videos for skills shared with teens (unless explicitly tagged `age_band: "8-12"` alongside a `12-18` option).

---

### 4. Platform Integration for `resources` (Phase 3 Implemented Contract)
- **`lc_engine/packs.py` & `lc_engine/ledger.py`**: Pass `resources` (defaulting to `[]`) and `skill_type` (defaulting to `"capability"`) through `load_catalog()` and `GET /api/state` skill objects, and allow editing in Admin curriculum overrides / custom skills.
- **`lc_engine/graph.py`**: Validate optional `resources` array schema (required strings `title`, `author_or_source`, `duration_or_scope`, `notes`; valid `type`, `age_band`, `covers_levels`; `url` required when `type != "book"`, and any non-empty `url` MUST start with `https://` — rejecting `http://`, `javascript:`, etc.; optional `isbn` string and `co_review_recommended` bool).
- **`public/app.js`**: Render a clean, low-chrome **"Learn & Practice"** section inside the Skill Detail Drawer below the proficiency scale (modality badge, title link opening safely with `rel="noopener noreferrer" target="_blank"` when `https://`, `author_or_source`, `age_band` + `duration_or_scope` + `covers_levels` + optional `isbn` chips, warm *"Best explored with a Guide"* cue when `co_review_recommended: true`, and 1-line `notes`) plus a **"Fast-Forward Check (90 sec)"** button when `has_quiz_check` is true and `effective_level < 2.0`.
- **`public/print.js`**: Include a compact **"Recommended Study Resources"** footer box on printable field worksheets (title, author/source, scope/ISBN, clean `https://` URL — concise so sheets stay 1–2 crisp printed pages) alongside tightened derived half-steps and **"Guide / Mentor (Admin)"** sign-off copy.
