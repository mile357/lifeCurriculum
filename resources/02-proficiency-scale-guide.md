# 02 — Skill Scoping & Marzano Proficiency-Scale Authoring Guide

This guide defines how to scope individual skills and write rock-solid **`2.0 / 3.0 / 4.0`** proficiency scales that satisfy **Marzano measurement rigor**, **Gordon autonomy**, **ages 8–18 developmental & neurodiversity science**, and **BJ Fogg behavior design** simultaneously.

---

## 1. Scoping a Skill Before Writing a Single Criterion

### Rule 1: Unidimensionality (The Single-Score Coherence Test)
Every skill file (`<skill-slug>.json`) must measure **one coherent construct**.
- **The Test**: Ask *"Could a learner genuinely be `3.0` on Part A and `0.0` on Part B?"*
  - If **yes**, the skill is multidimensional and breaks the `0.0–4.0` ruler — **split it**.
- **No "X & Y" Kitchen-Sink Bundles**: Never fuse unrelated crafts with separate learning curves (e.g., *Knots + Hand Tools*, *Laundry + Chemical Sanitation*, *Plumbing + Electrical*, *DMV + International Travel*).
- **Vertical Alignment**: Every `2.0` criterion must directly scaffold `3.0` (zero orphaned trivia), and `4.0` must deepen cognitive complexity on that *same* construct.

### Rule 2: Classify as Type A (`"capability"`) or Type B (`"habit"`)
Every skill belongs cleanly to one of two machine-checkable categories via an optional `"skill_type": "capability" | "habit"` field on `<skill-slug>.json` (default `"capability"`), enabling `scripts/validate_packs.py` to mechanically enforce that **zero Ring 1 Day-1 roots are `"habit"`**:

| Type (`skill_type`) | Definition | Verification Window | Where It Belongs |
|---|---|---|---|
| **Type A — Capability Demonstration** (`"capability"`) | A concrete skill a learner can learn, practice, and cleanly demonstrate in **one sitting to one afternoon** (e.g., tying 4 core knots, cooking scrambled eggs, reading a compass bearing, writing a clear email, sewing a button). | Single observable session or concrete artifact. | **100% of Day-1 Ring 1 roots**; the majority of Ring 1–3 skills. |
| **Type B — Bounded Habit Experiment** (`"habit"`) | A cadence or self-regulation practice that inherently unfolds over time (e.g., personal sleep/morning routine, weekly planning rhythm, digital balance, personal fitness plan). | **Self-designed, developmentally scaled experiment**: **7 days (e.g., 5 of 7)** for Ring 1/early habits; **14 days (e.g., 10 of 14)** or 1–2 cycles for Ring 2–3 — always with explicit graceful reset after a miss. | Deeper Ring 1 branches or Ring 2–3 — **NEVER a Day-1 gatekeeper**. |

**Hard Cross-Contamination Ban**: Never smuggle an ongoing habit requirement into a Type-A skill's `3.0` criteria (e.g., do NOT put *"Maintains steady daily reading habits"* inside *Reading Comprehension*).

### Rule 3: Cognitive Load & Atomic Bullet Budget
- Write **2–4 atomic, single-concept bullets** per tier (`2.0`, `3.0`), and **1–3 pathways** at `4.0`.
- **No Compound Mega-Bullets**: Never pack 4 separate procedures into one sentence (e.g., *"plunges drains, removes P-traps, replaces toilet flappers, and adjusts fill valves"*). Atomic bullets make half-steps (`1.5`, `2.5`, `3.5`) unmistakable for parents and Level 4 peer mentors.

---

## 2. Exact Tier Standards (`2.0`, `3.0`, `4.0` + Derived Half-Steps)

Remember: authors write **ONLY** `"2.0"`, `"3.0"`, and `"4.0"`. The engine derives `0.0, 0.5, 1.0, 1.5, 2.5, 3.5` uniformly.

### Level `2.0` — Foundational Knowledge (*"Pre-Flight Ready"*)
- **Cognitive Level (Marzano)**: Retrieval & basic comprehension — vocabulary, symbols, declarative facts/principles, safety thresholds, and decision/error recognition in simple scenarios.
- **Strictly Declarative & Quiz-Assessable**: Keep `2.0` **purely conceptual/declarative/recognition-based** — save live physical execution for `3.0`. This guarantees our refactored Level-2.0-capped placement quizzes (`03-quiz-and-resources-guide.md`) measure the *actual* `2.0` standard cleanly without a motor-demo contradiction.
- **Shine Framing**: `2.0` is an exciting green light (*"Cleared for Action"*), not a boring worksheet.
- **Length**: 2–4 crisp, explicit bullets naming the exact terms, rules, or hazards learners need to know.

### Level `3.0` — Independent Mastery (Target — *"Show What You Can Do"*)
- **Cognitive Level (Marzano)**: Independent procedural or analytical performance in a realistic context with **no major errors or omissions** (self-corrected minor slips still earn `3.0`!).
- **Observable & Bounded**: Must be verifiable by an Admin or two Level 4 peers via a live demonstration, tangible artifact, or bounded window (e.g., *"over 10 of 14 days"*, *"across one complete month"*). **Never** use unbounded character traits (*"always"*, *"steadily maintains"*, *"reliably"*).
- **Safety-Critical Floor**: For skills involving fire, blades, heat, electricity, traffic, water, or medical emergencies, state an explicit **zero-safety-violation floor** (any safety violation pauses the attempt at `2.5` for safe re-practice).
- **External Scaffolds & Multimodal Expression = Full `3.0` Independence (Neurodiversity & EF Rule)**:
  - Using self-chosen checklists, timers, visual schedules, calendars, calculators/scratch paper, or typed/audio tools is **authentic adult mastery**, NOT `0.5–1.0` "with help" — *unless* unassisted recall is itself the safety-critical construct (e.g., grease-fire response, 911 address, CPR sequence).
  - **Multimodal Expression**: Whenever formal handwriting or essay composition is NOT the target construct, allow oral, audio-recorded, sketched/diagrammed, or dictated/typed `3.0` demonstrations so dysgraphia or decoding differences never block mastery of non-writing skills.
- **Real-World Access Equity**:
  - Never require resources youth don't control (W-2 paystubs, homeownership main gas shutoffs, adult body weight for 2-inch adult CPR depth) without an explicit accessible equivalent (allowance/stipend/simulated budget, locate-and-explain walkthrough, youth/training manikin).
- **Type-B Habit Experiment Formula**:
  - For Type-B skills, `2.0` = purely declarative understanding of the mechanism, anchors, and friction factors (100% quiz-assessable — save drafting/building the personal plan for `3.0`); `3.0` = designing and running a **learner-chosen, developmentally scaled experiment** (**7 days [e.g., 5/7]** for Ring 1/early skills; **14 days [e.g., 10/14]** for Ring 2–3) using self-chosen cues/checklists, including a clean reset after a missed day.

### Level `4.0` — Above & Beyond (*Complex Transfer & Mentoring*)
- **Cognitive Level (Marzano)**: Deeper cognitive complexity on the **same construct** — at least one of:
  1. **Novel / Constrained Transfer**: Adapting cleanly to unfamiliar conditions, missing tools, unexpected variables, or troubleshooting real edge cases.
  2. **Complex Synthesis / Design / Optimization**: Combining principles to design a system, compare competing approaches, or solve a real multi-variable problem.
  3. **Non-Coercive Diagnostic Mentoring (Gordon + Marzano)**: Guiding a beginner through the skill using **Active Listening, safe struggle, error diagnosis, and descriptive criterion-based feedback** (never lecturing, hovering, or taking over).
- **Explicit `ALL` vs. `AT LEAST ONE` Rule + Solo-Learner Fairness**:
  - Every `4.0` tier MUST make clear whether the learner completes **at least one** pathway (preferred default!) or all listed bullets — e.g., set `"label": "Above & Beyond (Complete at least one)"` or explicitly frame bullets as independent pathways.
  - **Always include a non-teaching mastery pathway** so solo learners / only children can earn `4.0` on equal footing!
- **Banned `4.0` Anti-Patterns**:
  - ❌ *"More of 3.0"* (doing the same chore for more weeks, or raw speed alone).
  - ❌ Unrelated craft bolted on (e.g., whetstone sharpening inside *Knife Skills & Prep*).
  - ❌ Clerical repackaging of `3.0` (e.g., drawing a wall chart of breakers you already labeled).
  - ❌ Paid third-party certification as the *only* pathway (certifications may be an *optional* equivalent, never the sole gate).
  - ❌ External praise/approval criteria (*"earns strong supervisor commendation"*).

### Derived Half-Step Descriptors (Engine & Printable Alignment)
To eliminate ambiguity between `0.5` and `1.0` (and distinguish human coaching from self-chosen tools), our recommended standardized descriptors for `docs/CONTRACTS.md §2.1` and `public/print.js` are:

| Score | Operational Meaning |
|---|---|
| `0.0` | Not started yet, or no success yet even with coaching. |
| `0.5` | **With coaching**, recognizes or completes *some* `2.0` basics (building initial vocabulary/rules). |
| `1.0` | **With coaching**, succeeds on `2.0` foundations and/or completes `3.0` steps with step-by-step guidance. |
| `1.5` | **Independently** meets *some* (not all) `2.0` criteria. |
| `2.0` | **Independently** meets all `2.0` foundational criteria (*Pre-Flight Ready*). |
| `2.5` | **Independently** meets all `2.0` criteria + partial success on `3.0` (some `3.0` bullets met, minor prompting, or a safety/major error requiring safe re-practice before `3.0`). |
| `3.0` | **Independently** meets all `3.0` target criteria with no major errors or omissions (self-chosen checklists/tools allowed). |
| `3.5` | **Independently** meets all `3.0` criteria + partial success on `4.0` criteria. |
| `4.0` | **Independently** meets `4.0` advanced transfer/synthesis/mentoring criteria (unlocks peer-mentor authority up to `3.0`). |

---

## 3. Language, Autonomy & Neurodiversity Guardrails

### Ban List (Never Write These in Summaries, Criteria, or Quizzes)

| Anti-Pattern Category | Red-Flag Phrases to Eliminate | What to Write Instead |
|---|---|---|
| **Invisible Nagging (Gordon)** | *"without reminders"*, *"without prompting"*, *"without being asked"*, *"without repeated follow-ups"* | *"uses a self-chosen cue, timer, or checklist to..."*, *"runs their own routine..."*, *"proactively sets up..."* |
| **Compliance / Affect Policing (Gordon + Child-Psych)** | *"without arguing or bargaining"*, *"without complaining/sulking"*, *"without excuses/defensiveness"* | *"co-creates an agreement and renegotiates changes ahead of time"*, *"uses non-blaming I-messages"*, *"pauses to name feelings/needs and returns to repair"* |
| **Top-Down Chores (Gordon)** | *"assigned chores"*, *"required responsibilities"*, *"follows instructions without question"* | *"commitments agreed to in a shared family/group charter"*, *"clarifies shared expectations"* |
| **Neurotypical Conformity (Child-Psych)** | *"maintains eye contact"*, *"sits still"*, *"appropriate posture/nodding"* | Measure actual comprehension/engagement: *"paraphrases the speaker's main point and feelings accurately"*, *"asks clarifying questions"* |
| **Speed Traps (Child-Psych)** | *"rapidly"*, *"effortlessly"*, *"under time pressure"* (at `2.0`/`3.0` for non-emergency skills) | Measure accuracy and safe execution at `3.0`; reserve speed/pace fluency for `4.0` or genuinely time-critical emergencies (911/CPR). |
| **External Approval (Gordon)** | *"earns supervisor commendation"*, *"impresses adults"*, *"respectfully / maturely"* | Observable learner actions & concrete real-world outcomes. |
| **Emotional / Crisis Overreach (Child-Psych)** | *"never snaps or shuts down"*, acting as peer therapist | *"notices rising stress (in the moment or shortly after), uses a reset tool, and repairs"*; explicit **"bridge, not therapist"** handoff to trusted adults / 988 / 911. |

### Gordon Operational Cheat-Sheet (For Authors of Communication, Relationship & Leadership Skills)
Use Gordon's true definitions so scales never drift into fake I-messages (*"I feel that you're being rude"*) or lose-lose compromises:
- **I-Message**: *Observed behavior + concrete tangible effect + feeling* (zero blame, zero *"You always/never..."*).
- **Active Listening**: *Reflecting content AND underlying feeling/need without the 12 Roadblocks* (ordering, lecturing, judging, unsolicited advising, dismissing).
- **Method III (No-Lose Problem Solving)**: *Surface mutual needs (not rigid positions) → brainstorm mutually acceptable options → agree on a plan → test & revise without winners or losers.*

### Learner-Owned Sign-Off, Peer Mentoring & Lockout Culture (Family / Guide Standard)
Even perfect scales fail if adults or peers wield them coercively. Author copy and family guides to uphold four Gordon + Fogg + Developmental norms:
1. **Learner-Initiated Sign-Off (Admin & L4 Peer Shine Ritual)**: Both **Guides (Admins)** and **Level 4 Peers** follow the exact same ritual: the learner initiates when ready (*"Want to see me do my 3.0 check?"*), they jointly review the transparent bullets (*"Which ones felt solid? Anything you want another run on?"*), and a *"not yet"* is a warm, neutral `2.5` + one specific, non-lecturing observation (never status flexing or favor-trading). When earned, celebrate the concrete accomplishment immediately!
2. **Adult-Present Safety Guardrail for L4 Peer Mentoring**: While L4 peers hold authority to endorse `0.5–3.0`, for **high-risk or emotionally sensitive skills** (live fire/power tools, CPR/choking, crisis disclosures) pair L4 peer coaching with an **Admin/adult present** so an 11-year-old mentor is never left solely responsible for physical safety or acute distress.
3. **Respectful Naming**: In learner-facing UI and printable worksheets (`public/print.js`), prefer **"Guide / Mentor (Admin)"** alongside clear authority rules rather than *"Admin Leader (Unilateral)"*.
4. **Zero Punitive Rollbacks & Zero Extrinsic Bribes**: Endorsement rollbacks exist **strictly for data integrity** (accidental clicks or collusive peer sign-offs), **never** as household punishment. Never tie XP or Character Levels to allowances, screen-time privileges, or sibling comparisons — XP is a playful trail map of capability, not a currency.

---

## 4. Concrete Before / After Rewrites (From Historical `packs/core` Baseline → Current `life-ring-1/2/3`)

### Example 1 — Splitting a Multidimensional Day-1 Boulder (`safety-home-basics.cleaning-laundry`)
- **Before (Violates Marzano Unidimensionality + Fogg Simplicity Chain)**:
  - One skill (`cleaning-laundry.json`) bundles full laundry cycles (sorting, care labels, washer/dryer, folding) AND kitchen/bathroom/floor chemical sanitation AND trash/sponges into a single Day-1 root. A 10-year-old who does their own laundry impeccably (`3.0`) but hasn't scrubbed toilets (`0.0`) has no coherent score.
- **After (Two Crisp, Atomic Type-A Skills)**:
  1. **`laundry-care` (Laundry & Fabric Care)** — *Ring 1/2 Type A*:
     - `2.0`: Identifies garment care-label symbols (wash temp, bleach, tumble/hang dry); explains sorting by color/fabric weight; states lint-trap fire safety and proper detergent dosing.
     - `3.0`: Completes one full laundry cycle independently (sort, dose detergent, wash, clear lint trap, dry/hang appropriately, fold and put away) with zero shrunken/dyed items.
     - `4.0` *(Complete at least one)*: Safely treats and removes a stubborn/delicate stain (e.g., grease, ink, or wool/delicate item) by selecting the right method without damaging fabric; OR coaches a beginner through their first laundry load using clear demonstrations and safe-struggle feedback.
  2. **`surface-cleaning-sanitation` (Safe Home Cleaning & Sanitation)** — *Ring 1/2 Type A*:
     - `2.0`: Distinguishes cleaning (removing dirt/grease) from sanitizing/disinfecting (required dwell time); states critical chemical-mixing hazards (NEVER mix bleach with ammonia, vinegar, or acid cleaners); matches common cleaners/tools to surfaces without causing damage.
     - `3.0`: Cleans and sanitizes a chosen household zone (kitchen prep area OR bathroom sink/tub/toilet) end-to-end with proper ventilation, safe product choice, and zero chemical-safety errors.
     - `4.0` *(Complete at least one)*: Adapts a sanitation protocol for a high-risk scenario (e.g., household stomach illness or food allergen cross-contact); OR audits a home's cleaning supplies for safe storage/labeling and coaches a beginner on safe surface care.

### Example 2 — Fixing Cognitive Alignment & Unrelated `4.0` (`cooking-nutrition.knife-skills`)
- **Before (Motor Demo in `2.0` + Unrelated Craft in `4.0` + Ambiguous `AND/OR`)**:
  - `2.0` bullet 2 required physical *"Demonstrates the pinch grip and claw hand positioning"* (contradicting knowledge-only `2.0` quizzes).
  - `4.0` bullet 1 required *"Sharpens a dull kitchen knife on a whetstone"* (a separate tool-maintenance craft, not cutting/prep) and didn't specify whether both `4.0` bullets were required.
- **After (Clean Declarative `2.0` → Performative `3.0` → True Transfer `4.0`)**:
  - `2.0` *(Foundational Knowledge — Pre-Flight Ready)*:
    - Names essential knife types (chef's, paring, serrated) and matches each to its intended food-prep task.
    - Explains pinch grip, tucked-knuckle claw hand, and cutting-board stabilization mechanics — and why each prevents slips.
    - Explains why a sharp knife is safer than a dull one, plus safe hand-washing, drying, honing, and storage rules.
  - `3.0` *(Independent Mastery — Target; zero safety violations)*:
    - Maintains consistent pinch grip, claw hand, and a stabilized board across a full vegetable-prep session with no unsafe habits.
    - Produces uniform slices, dices, and fine minces on at least two contrasting vegetables (e.g., onion and carrot) cleanly.
    - Hones a chef's knife safely and hand-washes, dries, and stores all knives safely immediately after prep.
  - `4.0` *(Above & Beyond — Complete at least one)*:
    - Safely breaks down an awkward or high-resistance unfamiliar ingredient (e.g., whole winter squash, pineapple, or whole chicken) by adapting grip, stabilizing surfaces, and choosing appropriate blades.
    - Coaches a beginner through their first knife-prep session — diagnosing grip/claw drift constructively and modeling safe correction without taking the knife away unnecessarily.

### Example 3 — Replacing Coercion, Compliance & Hidden EF Traps (`self-management.daily-routines` & `impulse-screen-habits`)
- **Before (Nag-Centered + Biological Mismatch + Compliance Reactance)**:
  - `daily-routines.json` (Day-1 root!): *"Build reliable morning, evening, and sleep routines that run smoothly without constant reminders."* `3.0` demands *"5 of 7 days without prompting"* AND a *"steady sleep-wake window within 45 minutes"* (ignoring adolescent sleep-phase delay and age-8 family bedtimes).
  - `impulse-screen-habits.json`: `3.0` demands *"Stops recreational screens cleanly at agreed cutoffs without arguing or bargaining."*
- **After (Type-B Tiny Habits Experiment + Gordon Method III Autonomy, Moved Off Day-1 Root Frontier)**:
  - **`personal-routines` (Designing Your Own Routines)** — *Type B (`"skill_type": "habit"`), deeper branch (NOT a Day-1 root)*:
    - Summary: *"Design simple morning and evening routines anchored to your own cues so your days start smoothly on your terms."*
    - `2.0`: Explains the Tiny Habits cue-action-celebration loop and why friction reduction beats willpower; identifies key factors that protect personal energy and sleep quality; identifies the elements of a realistic 3–5 step checklist and spots overloaded plans.
    - `3.0`: Drafts a realistic 3–5 step personal checklist anchored to self-chosen cues (alarm, visual card, night-before prep) and runs a bounded routine experiment (**5 of 7 days** for Ring 1/starter; **10 of 14 days** for Ring 2–3), adjusting one friction point after an off day.
    - `4.0` *(Complete at least one)*: Adapts a personal routine cleanly through a major disruption (travel, camp, illness, or schedule change) and reflects on what held up; OR guides a peer/younger learner in designing their own tiny anchored routine using Active Listening and zero nagging.
  - **`digital-balance` (Owning Your Attention & Screens)** — *Type B, autonomy framing*:
    - Summary: *"Understand how apps and feeds compete for your attention and design your own screen habits so you stay in the driver's seat."*
    - `2.0`: Identifies persuasive design hooks (autoplay, infinite scroll, variable notifications, streaks) and how they capture attention; describes at least three personal friction tools (grayscale, timers, charging dock outside bedroom, app limits); explains how Method III agreements prevent screen-time friction.
    - `3.0`: Co-creates a personal or shared household screen agreement, configures at least two self-chosen transition cues/friction tweaks, follows the agreement across a 14-day experiment, and renegotiates adjustments ahead of time when schedules shift.
    - `4.0` *(Complete at least one)*: Runs a 7-day deliberate attention experiment (e.g., notification audit or single-screen challenge), tracks before/after focus/mood data, and refines their personal system; OR facilitates a collaborative family/peer discussion on healthy tech norms without lecturing.

### Example 4 — Removing Neurotypical Conformity & Formal-Operational Overload (`active-listening` & `active-reading`)
- **Before**:
  - `active-listening.json` `2.0` required *"eye contact, posture, nodding"* (excludes autistic/ADHD learners) and `3.0` focused on reciting instructions rather than true empathy/clarifying.
  - `active-reading.json` (a Day-1 Ring 1 root!) demanded reading an *"unfamiliar 1,000+ word article"* + analyzing *"stated assumptions or gaps"* + *"steady independent reading habits"* (locking out 8–10-year-olds and smuggling a Type-B habit into a Type-A skill).
- **After**:
  - **`active-listening` (Active Listening & Clarifying)** — *Type A, neurodiversity-affirming + Gordon-authentic*:
    - `2.0`: Identifies common listening roadblocks (interrupting, lecturing, unsolicited advising, dismissing feelings, multitasking); explains how paraphrasing content AND reflecting feelings prevents misunderstandings; explains how open-ended clarifying questions check shared meaning.
    - `3.0`: Gives focused attention during a real conversation or instruction (in whatever sensory/body posture supports genuine focus, with devices parked); accurately paraphrases the speaker's core message—and underlying feeling when relevant—before replying; asks a specific clarifying question when details are ambiguous.
    - `4.0` *(Complete at least one)*: Practices calm, roadblock-free Active Listening during a genuinely tense or emotional disagreement without escalating or taking over; OR helps two people who are talking past each other surface what each actually means and needs.
  - **Split `active-reading` cleanly across Rings**:
    - Ring 1 Type-A starter (`reading-for-meaning` or `following-guides-and-reading`): Concrete, age-accessible comprehension of an unfamiliar right-sized nonfiction guide/article/story (audio read-aloud allowed when decoding isn't the target), summarizing key points in own words and extracting actionable steps.
    - Ring 2/3 analytical skill (`critical-reading-analysis` / `source-evaluation`): Analyzing author claims, evidence quality, assumptions, and comparing conflicting long-form texts.
