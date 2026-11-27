# 01 — Domain Design, Ring Placement & Progression Guide

This guide governs how domains are scoped, named, placed into **Rings 1, 2, and 3**, and wired together via composable `unlock_rules` (`docs/CONTRACTS.md §4`).

---

## 1. What Makes a Great LifeCurriculum Domain?

A domain is a **recognizable, real-world area of human capability** — the kind of branch a kid or teen points to on the RPG skill tree and thinks, *"Ooh, I want to be able to do THAT."*

### Domain Boundary Rules
1. **Coherent Capability Family (Not a Junk Drawer)**:
   - Every skill inside a domain must share a cohesive real-world identity and natural progression. Avoid grab-bag domains that smash unrelated topics together (e.g., mixing DMV driving, cybersecurity, and resumes under one roof).
2. **Intrinsic, Freedom-Expanding Framing (Gordon Standard)**:
   - Frame the domain `name` and `description` around **what expands the learner's capability, freedom, safety, and self-trust** — never around making youth more compliant or convenient for adults.
   - *Good*: *"Cook real meals from scratch, handle knives and heat safely, and feed yourself or a group with confidence."*
   - *Avoid*: *"Do household chores reliably without being reminded."*
3. **Right-Sized Scope (8–12 Atomic Skills)**:
   - Aim for **8–12 unidimensional skills per domain** (large enough to feel like a meaningful RPG branch, small enough to keep the radial skill tree crisp and readable).
   - If a domain balloons past 12 skills or splits into two clearly distinct worlds (e.g., *Digital Life & Tech* vs. *Career & Adult Logistics*), split it cleanly rather than compressing skills into multidimensional "boulders."
4. **One Canonical Home (Zero Duplicate Measurement Topics Across Domains)**:
   - Every life-skill construct gets **one canonical domain home** (or an explicitly scoped progressive handoff with zero overlapping `2.0`/`3.0` criteria — e.g., Ring 1 *Core Utility Knots* vs. Ring 2 *Camp Hitches & Lashings*). Never duplicate sleep hygiene, mending, scams, or media literacy across two or three domains.
5. **Drop-In Extension Friendly (Pure-Utility Core)**:
   - Core domains cover universal practical life skills for ages ~8–18 (including pure-utility Ring 1 craft in `everyday-craft-home`). Creative, regional, or interest-specific specialties (e.g., *Creative Arts & Design*, *Backcountry Aquatics*, *Homesteading & Gardening*, *Music Performance*, *Coding & Robotics*) belong in drop-in packs (`packs/<pack-id>/`) that hook cleanly onto core anchor skills.

---

## 2. The Three-Ring Architecture (Ages ~8–18 Progression)

LifeCurriculum serves kids and teens across a wide developmental span (~8 to ~18). The three rings are **NOT rigid age locks** — an ambitious 9-year-old can unlock Ring 2 Cooking in their first weekend, and a 15-year-old can fast-track Ring 1 via Level-2.0 placement checks and quick 3.0 demonstrations. Instead, the rings reflect **cognitive, executive-function, and real-world independence progression**:

| Ring | Role in the RPG Tree | Typical Developmental Sweet Spot | Core Design Standard |
|---|---|---|---|
| **Ring 1 — Roots & Launchpad** (`unlock_rules: null`) | Open from **Day 1**. The front door of the entire experience. | Concrete Operational entry (**~8–10+**) while staying **100% adult-real and respectful** for **13–18** starters. | Concrete, observable, hands-on, low-gear, high-**Shine** foundations + essential protective/agency basics. Zero baby-talk; zero bureaucratic funnels. |
| **Ring 2 — Practical Independence** | Unlocked via crisp, meaningful Ring 1 prerequisites. | Applied Systems & Emerging Independence (**~10–14+** typical, accessible earlier when prereqs are met). | Multi-step procedural craft, cause-and-effect real-world systems (cooking, outdoors, first aid, fixing things, practical money/tech, everyday creative/making craft). |
| **Ring 3 — Adulthood, Citizenship & Mastery** | Unlocked via Ring 1/2 anchors. | Formal Operational Abstraction & Identity (**~13–18+** typical). | Abstract reasoning, long-horizon systems, civic/legal literacy, complex relationships, financial wealth/taxes, career/logistics, and community leadership. |

### The Anti-Gating Rule (Developmental & Emotional Safety)
**Never trap age-8 protective, relational, or daily-agency necessities behind Ring 3 teenage academic gates.**
- Examples of protective/agency basics that MUST be accessible early (Ring 1 or early Ring 2):
  - **Personal boundaries & consent** (an 8-year-old needs "how to say no clearly and respect someone else's no" on Day 1, not behind Ring 3!).
  - **Basic digital safety & scam awareness** (kids ages 8–12 already encounter gaming chats, phishing links, and privacy risks).
  - **Beginner money sense** (counting change, saving vs. spending, spotting ads/traps) — distinct from Ring 3 taxes, APR, and retirement investing.
  - **Basic wound care & calling for help** (bandaging a scrape shouldn't wait behind shutting off the house main gas valve!).

---

## 3. Ring 1: The Gold Standard for the Launchpad

> **Josh's Core Priority**: Ring 1 is the single most important ring in LifeCurriculum. Learners must come away from Ring 1 with real new skills, genuine pride in what they've accomplished, and excitement to keep building. If Ring 1 feels like schoolwork, chores, or nagging, learners quit before they ever reach Ring 2.

Every Ring 1 domain and every **Day-1 Root Skill** (skills in Ring 1 with empty `unlock_rules`) must pass **all six Ring 1 Launchpad Standards**:

### 1. The Day-1 Root Frontier Budget (10–14 Crisp Roots + "15-Minute First Wins")
- Across all Ring 1 domains combined, expose **10–14 Day-1 unlocked root skills** (2–3 per Ring 1 domain) so the initial RPG skill tree feels **alive, inviting, and uncluttered** — never an overwhelming wall of 45 nodes and never a sterile row of school worksheets.
- **100% Type-A Capability Roots**: Every single Day-1 root MUST be a **Type-A Capability Demonstration** (`"skill_type": "capability"`, completable to `1.0–2.0` in **10–20 minutes** and to `3.0` in **one sitting to one afternoon**).
- **Zero Type-B Habit Gatekeepers on Day 1**: Never place multi-week habit skills (sleep hygiene streaks, daily grooming logs, screen-time compliance) on the Day-1 root frontier or as mandatory prerequisites for hands-on domains.
- **Prevent Day-1 Choice Overload ("15-Minute First Wins" Prompt)**: Even 12–14 Day-1 roots can feel like a lot to an 8–10-year-old on first login. Highlight **3–4 ultra-fast, high-Shine starter spotlights** (e.g., *Essential Knots*, *Kitchen Fire & Stove Safety*, *Basic Hand Tools*, *Measuring & Estimation*) in onboarding/guides so a brand-new learner has an unmistakable Action Prompt within 10 seconds.

### 2. First-Session Character Level 2 Rule (`B = MAP` + XP Math)
- Per `docs/CONTRACTS.md §2.2`, advancing from **Character Level 1 → Level 2** requires **`100 XP`** (`2.0` = `75 XP`, `3.0` = `150 XP`).
- A motivated learner on Day 1 MUST be able to pick a root skill that excites them, learn the `2.0` basics in ≤15 minutes, demonstrate `3.0` that afternoon (or earn `2.0` on two starter skills), receive an inline PIN sign-off, and **hit Character Level 2 + unlock a brand-new branch on their very first weekend**.

### 3. The 5-Factor Simplicity Chain (BJ Fogg)
Every Day-1 root must clear all five friction checks:
1. **Time**: `0.5→2.0` in 10–20 min; `3.0` in one sitting/afternoon.
2. **Money / Gear**: **Zero special purchases** — uses common household items (a shoelace/cord, tape measure, skillet & egg, bandage, pencil & paper, kitchen timer).
3. **Physical Effort**: Manageable for an 8–10-year-old body without adult-only strength or inaccessible fixtures (e.g., no basement main gas shutoff required on Day 1).
4. **Mental Effort**: One atomic, concrete construct (max 3 crisp criteria per level; no hidden executive-function bundles).
5. **Routine Disruption**: Plugs into natural family **Anchor Moments** (Saturday breakfast, a family walk, wrapping a package, checking the kitchen) rather than demanding an overnight lifestyle overhaul.

### 4. The Identity & Tangible-Output Test ("Shine")
Every Ring 1 starter must pass two gut-checks:
- **Identity Test**: Completes *"I'm the kind of person who can ___"* (e.g., *"cook safely at the stove," "tie real rescue/camp knots," "read a map," "handle an emergency call," "measure and build accurately," "speak up calmly for my boundaries"*) — NEVER *"I'm a compliant kid who does chores without reminding."*
- **Tangible Output Preference**: Prioritize Day-1 skills where the learner can **eat, hold, test, fix, make, or show** something real at the finish line.

### 5. Adult-Real, Concrete-Entry (Solving the 8-vs-16 Span)
- **Zero patronizing "kiddie" framing**: Teens ages 13–18 immediately reject babyish language or obedience charts.
- **Concrete entry, deep ceiling**: A 9-year-old and a 16-year-old both genuinely respect real kitchen fire safety, real knots, practical estimation, real hand tools, clear communication, and everyday money smarts. The 16-year-old simply fast-tracks `2.0` via the placement check, demos `3.0` quickly, and rockets into Ring 2/3 or `4.0` mentoring.

### 6. Balanced Day-1 Variety (Pure Utility + Agency — Not "School + Chores")
A learner opening LifeCurriculum on Day 1 immediately sees **13 diverse, high-pull Type-A roots** across five balanced Ring 1 domains:
- **Safety & Readiness (`safety-readiness`)** — `kitchen-safety`, `emergency-call-readiness`, `situational-awareness`
- **Everyday Craft, Tools & Home (`everyday-craft-home`)** — `essential-knots`, `basic-hand-tools`, `hand-sewing-mending`
- **Communication & Boundaries (`communication-agency`)** — `active-listening`, `personal-boundaries`, `clear-explaining`
- **Everyday Math & Money (`everyday-math-money`)** — `measurement-estimation`, `everyday-money-smart`
- **Self-Leadership & Habits (`self-leadership-habits`)** — `stress-reset-tools`, `mini-mission-planning`

*(Creative Arts & Design ships as an optional first-party drop-in extension pack `packs/creative-arts/` so Core Ring 1 stays crisp, universal, and strictly observable.)*

---

## 4. Progressive Map Disclosure ("Frontier Horizon")

Dumping ~170 nodes and 17 locked domain pills on Day 1 creates extraneous cognitive load (Sweller) and feels like a wall of adult checkboxes, while hiding Ring 2–3 completely kills curiosity. LifeCurriculum resolves this via **Frontier Horizon** progressive disclosure (`public/tree.js`):

1. **Active Frontier (`"frontier"` default)**: Shows all **unlocked** skills (Day 1 = 13 Type-A Ring 1 roots, with the 4 *"15-Minute First Wins"* warmly highlighted) plus **1-hop next skills** inside unlocked domains as muted dashed silhouettes. Locked nodes `2+` hops deep and their edges stay hidden.
2. **Hinted Horizon — Collapsed Domain Portals**: Locked Ring 2 domains (and locked Ring 3 domains once at least one Ring 2 domain unlocks) render as **single-emblem Domain Portals** on the outer orbit (domain icon + short title + crisp 1-line unlock teaser like *"Kitchen Safety 2.0"*) — without rendering their ~10 internal locked nodes. On Day 1, Ring 3 appears as a soft outer horizon ring (*"Adulthood Domains Ahead"*).
3. **Map Bloom Shine**: Unlocking a domain visibly unfurls its portal into its starter skills + 1-hop silhouettes. Top HUD quick-jump pills show **unlocked domains only** in `frontier` mode, paired with a compact **Roots Progress Crest** (`Roots 3/5` → `Roots Ready 5/5`).
4. **Zero-Paternalism Toggle (`Frontier ↔ Full Map`)**: Any learner, teen, or Guide can toggle `Full Map` anytime (persisted in `localStorage`). Both modes share **identical world coordinates** so nodes never jump when blooming or toggling.

---

## 5. Unlock-Rule Graph & T-Shaped Breadth Progression (`unlock_rules`)

Composable `unlock_rules` (`docs/CONTRACTS.md §4`) balance two goals: **(a) never slamming the brakes** when a learner is excited about a branch, and **(b) ensuring broad Ring 1 foundations** before deep capstone/adulthood mastery.

### T-Shaped Progression (Locked Option 2A — `ring_breadth`)
Never require 100% of Ring 1 (or all Ring 1 skills at `3.0`) before entering Ring 2 — that triggers "eat your broccoli" reactance and traps neurodivergent / spiky-profile learners behind a single disliked or Type-B skill. Instead, use **three clean altitudes** powered by `{ "type": "ring_breadth", "ring": 1, "min_level": ..., "count_per_domain": ..., "core_only": true }`:

| Altitude | Unlock Gate | Design Payoff |
|---|---|---|
| **1. Ring 2 Entry & Core Branching** *(Passion Runway)* | **Direct 1-hop `2.0` safety/conceptual prerequisite ONLY** (zero Ring 1 breadth wall). | Kids ride their Motivation Wave 5–6 skills deep into Cooking, Outdoors, First Aid, Movement/Health, Home Trades, Relationships, or Digital Life immediately. |
| **2. Checkpoint A — "Roots Ready"** *(Ring 2 Master Capstones + 4 Adulthood Ring 3 Domains + `science-world` Deeper Tier)* | Direct prereq **PLUS** `ring_breadth(ring=1, min_level=2.0, count_per_domain=2, core_only=true)` — **`>= 2.0` on ANY 2 skills in EACH of the 5 core Ring 1 domains** (10 `2.0` skills total).<br>*(Per locked Decision #3, `science-world` starters remain open in 1 hop via `measurement 2.0 OR charts 2.0`, with Checkpoint A gating its deeper analytical tier!)* | **15-minute pit stop, not a brick wall**: Choice-within-breadth (`2` of 8–10 skills per domain, all Type-A roots available) + 90-sec Quiz v2 Fast-Forward Checks eliminates `0.0` blind spots while protecting dyslexic/ADHD/spiky learners. |
| **3. Checkpoint B — "Proven Roots"** *(Deep Ring 3 Capstones)* | Direct Ring 3 prereqs **PLUS** `ring_breadth(ring=1, min_level=3.0, count_per_domain=1, core_only=true)` — **`>= 3.0` on ANY 1 skill in EACH of the 5 core Ring 1 domains** (5 real-world demonstrations). | Guarantees top Ring 3 mastery always rests on at least one learner-chosen real-world `3.0` demonstration in every Ring 1 pillar — never quizzes or one rabbit hole alone. |

*(Note: `"core_only": true` ensures installing optional drop-in extension packs never unexpectedly re-locks a learner's Ring 3 breadth!)*

### Golden Rules for `unlock_rules`
1. **Safety & True Cognitive Prerequisites ONLY**:
   - Gate a domain or skill **only** when a learner genuinely needs the prerequisite for **physical safety** (e.g., kitchen fire/stove safety before cooking on heat; basic knife/tool safety before power tools) or **direct conceptual scaffolding** (e.g., fractions/percentages before compound interest & budgets).
   - Never gate a fun, hands-on domain behind an unrelated compliance or academic hoop (e.g., don't lock *Hand Sewing* behind *Measurement Estimation* + *Knots*, or lock *Basic Wound Care* behind shutting off the house gas main!).
2. **Max 1–2 Hops from Day 1 into Ring 2**:
   - A learner excited about **Cooking**, **Outdoors**, **First Aid**, or **Making/Fixing** must be able to unlock that Ring 2 domain in **1–2 crisp, meaningful prerequisite achievements** — never a 3–4 hop sequential chain.
   - Avoid **double-gating** the exact same prerequisite on both `domain.json` AND its starter skills (when a domain unlocks, its 2–3 starter skills should be **immediately open** with `unlock_rules: null`!).
3. **Zero Chicken-and-Egg Paradoxes**:
   - Check that the prerequisite's `3.0` criteria do **not** require already doing the downstream skill!
   - *Classic trap in current `packs/core`*: `cooking-nutrition` requires `kitchen-safety >= 3.0`, whose `3.0` requires independently cooking on the stove and handling raw proteins — forcing the learner to cook before unlocking Cooking!
   - *Fix*: Gate `cooking-nutrition` on `kitchen-safety >= 2.0` (passed safety rules & fire response — *"Pre-Flight Cleared"*) OR scope `kitchen-safety` `3.0` to safe appliance/heat setup & fire-response drills without requiring full raw-protein cooking!
4. **Use Whole-Number Gates Only (`2.0` Liberally, `3.0` Selectively — No `2.5` Hoops)**:
   - **`min_level: 2.0`** = *"Knows the safety rules / foundational vocabulary — cleared to start practicing the next branch!"* Ideal for unlocking adjacent skills and introductory Ring 2 domains.
   - **`min_level: 3.0`** = *"Proven independent execution required for safety or complex synthesis."* Reserve for high-risk progressions (e.g., sharp/power tools, backcountry overnight trips, high-heat proteins) and capstone Ring 3 skills.
   - **Standardize on whole numbers (`2.0` or `3.0`)**: Avoid fractional `min_level: 2.5` unlock gates across the catalog — whole thresholds are far clearer for kids and families to read on the skill tree.
5. **Prefer `any_of` Over Rigid `all_of` When Multiple Paths Work**:
   - Use `domain_count` or `any_of` when breadth matters more than one specific narrow skill, so learners retain autonomy over their path through the tree.
6. **Strict DAG & Disable-Safe Hygiene**:
   - The graph must remain strictly acyclic (`detect_cycles` = 0).
   - Never create hidden circular dependencies via `domain_count` referencing the domain itself (a capstone skill inside domain `D` using `domain_count(D)` is safe ONLY if enough non-gated skills in `D` can satisfy it — verify with `scripts/validate_packs.py`!).
   - Remember that `lc_engine/graph.py` treats Admin-disabled `skill_min` clauses as satisfied, so disabling a single skill never bricks downstream branches.

---

## 6. Domain Checklist (Quick Pre-Flight)

Before proposing a new domain or re-ringing an existing one, verify:
- [ ] Single cohesive capability family (8–12 atomic skills, no junk drawer) with **zero duplicate measurement topics** across other domains.
- [ ] Pure-utility Core vs. Drop-In Extension discipline respected (interest/creative/regional specialties belong in extension packs).
- [ ] Intrinsic, learner-freedom description (zero adult-convenience or compliance framing).
- [ ] Developmental ring match (Ring 1 = concrete/observable + protective basics; Ring 2 = applied systems; Ring 3 = abstract/long-horizon).
- [ ] If Ring 1: 2–3 **Type-A** (`"skill_type": "capability"`) Day-1 roots passing the 5-Factor Simplicity Chain, Identity Test, and First-Session Level-2 Rule.
- [ ] Unlock rules use whole numbers (`2.0` / `3.0`) enforcing genuine safety/scaffolding + T-Shaped `ring_breadth` Option 2A (`core_only: true`), with ≤1–2 hops into Ring 2, zero chicken-and-egg loops, zero unrelated chore-domain taxes, and 2–3 immediately open starter skills upon domain unlock.
