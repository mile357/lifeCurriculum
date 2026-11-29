# LifeCurriculum — Living Curriculum Design & Review Guide (`resources/`)

This folder is the **living editorial, pedagogical, and technical standard** for designing, auditing, and evolving the LifeCurriculum RPG skill tree.

Every domain, proficiency scale, placement check, and learning resource in LifeCurriculum is authored and reviewed through **four complementary expert lenses** synthesized into one cohesive standard:

| Lens | Core Focus | Primary Guardrail |
|---|---|---|
| **Marzano Proficiency Scales** (Dr. Robert Marzano) | Unidimensional constructs, crisp `2.0 / 3.0 / 4.0` cognitive separation, observable/bounded `3.0` mastery, true transfer at `4.0`, and criterion-referenced `2.0`-capped quizzes. | Every score (`0.0`–`4.0`) measures *one* coherent skill cleanly with zero ambiguity across half-steps. |
| **Autonomy & Intrinsic Ownership** (Dr. Thomas Gordon — P.E.T. / Y.E.T. / L.E.T.) | Learner-owned motivation, Method III (No-Lose) agreements, Active Listening, I-Messages, horizontal peer mentoring, and non-coercive sign-off rituals. | LifeCurriculum is a **freedom engine**, never a digitized chore chart or Method I compliance tracker. |
| **Developmental & Neurodiversity Science** (Ages ~8–18) | Low-floor, high-respect progression from concrete operational (~8–10) to formal operational (~13–18), realistic executive-function load, emotional safety, and neurodiversity-affirming access. | Authentic adult-world skills accessible to an 8–10-year-old without feeling patronizing to a 15–18-year-old. |
| **Behavior Design & Habit Mechanics** (Dr. BJ Fogg — *Tiny Habits*, `B = MAP`) | 5-factor Simplicity Chain (Ability), instant **Shine** (authentic pride), identity-building, Day-1 Capability vs. Habit separation, and frictionless Action Prompts. | **Ring 1 is the launchpad**: learners walk away from their very first session proud, capable, and excited to keep going. |

---

## Documents in This Guide

1. **[`01-domain-design-guide.md`](01-domain-design-guide.md)** — How to define domain boundaries, assign domains across Rings 1, 2, and 3, design the **Ring 1 launchpad** (fun, approachable, pride-building, zero bureaucratic friction), and architect clean, acyclic `unlock_rules`.
2. **[`02-proficiency-scale-guide.md`](02-proficiency-scale-guide.md)** — How to scope atomic skills (Type A Capability vs. Type B Habit Experiment), author compliant `2.0 / 3.0 / 4.0` Marzano scales infused with Gordon autonomy, developmental calibration, and Fogg Shine, plus concrete **before/after rewrites** from the original `packs/core` baseline (now split into `packs/life-ring-1`, `packs/life-ring-2`, and `packs/life-ring-3`).
3. **[`03-quiz-and-resources-guide.md`](03-quiz-and-resources-guide.md)** — The refactored **multi-question, Level-2.0-capped placement check** standard (`quiz.json` v2 schema, deterministic scoring, fatigue prevention) and the **`resources` field** contract (schema, strict zero-hallucination vetting rules, UI/printable-sheet integration).
4. **[`04-review-rubric.md`](04-review-rubric.md)** — Actionable multi-expert scorecard and pass/fail checklist used during domain-by-domain and skill-by-skill implementation and review.
5. **[`domain-audit-proposal.md`](domain-audit-proposal.md)** — **Approved Core Architecture Blueprint** (all 6 design decisions locked: 17 core domains in `5 · 7 · 5` radial symmetry, pure-utility `everyday-craft-home` + Creative Arts extension pack, Frontier Horizon map disclosure, T-Shaped `ring_breadth` Option 2A, 6-construct deduplication, and Phase 3 platform contracts).

---

## How This Living Guide Evolves

This guide is **living documentation**, not a frozen spec:

1. **Before authoring or revising a domain**, read the relevant chapters and open [`04-review-rubric.md`](04-review-rubric.md).
2. **During human review (with Josh)**, whenever a domain or skill review reveals a new edge case, phrasing trap, developmental nuance, or recurring preference:
   - Update the relevant rule or add a new before/after example right here in `resources/`.
   - Keep `docs/CONTRACTS.md` synchronized with any schema or platform changes (e.g., `resources` array, `quiz.json` v2, derived scale wording).
3. **Formal Curriculum Test Gate (Required After Any Edit in `packs/`)**:
   Curriculum changes are tested with the same rigor as code changes. After creating or modifying any domain, skill, or quiz:
   ```bash
   # 1. Schema v2, DAG acyclicity, Day-1 root & resource contract validation
   python3 scripts/validate_packs.py --strict-v2

   # 2. Automated editorial & Phase 4 quality gates (skill_type, 4.0 wording, banned phrases, 100% v2 quiz coverage)
   python3 -m unittest tests/test_curriculum_quality.py -v

   # 3. Live external https:// resource link health check (run whenever resources are added/changed)
   python3 scripts/check_resource_links.py --domain <domain-id> --fail-on-broken
   ```
   Finally, run a quick 4-lens human/panel spot-check against [`04-review-rubric.md`](04-review-rubric.md) before committing.

---

## Key Architectural Resolutions (Harmonizing All Four Lenses)

Where rigor, autonomy, developmental psychology, and approachability meet, LifeCurriculum applies three binding design resolutions:

1. **Type A (`"capability"`) vs. Type B (`"habit"`) Separation**:
   - **Day-1 Ring 1 roots are 100% Type A** (`"skill_type": "capability"`, mechanically enforced by `validate_packs.py`) — single-session or single-afternoon tangible demonstrations (zero special purchases, immediate Shine, fast path to Character Level 2).
   - **Type B habit/cadence skills** (`"skill_type": "habit"`) live deeper in branches or Ring 2–3, use self-chosen Tiny Habits anchors, and are verified over a **developmentally scaled bounded experiment** (7 days for Ring 1/early habits; 14 days for Ring 2–3, with graceful recovery after a miss) — never unbounded *"consistently without reminders."*
2. **External Scaffolds & Multimodal Expression = Mastery (`3.0`), Human Coaching = "With Help" (`0.5–1.0`)**:
   - Using self-managed checklists, timers, visual schedules, calendars, calculators, or typed/audio tools at `3.0` is **authentic adult independence**, not `0.5–1.0` assistance (unless unassisted recall is itself the safety-critical construct). Oral, sketched, or dictated/typed `3.0` demonstrations are valid whenever formal writing isn't the construct.
3. **Objective `2.0`-Capped Checks Without Test Fatigue**:
   - Placement quizzes use **3–4 objective scenario/knowledge items per skill** covering every `2.0` criterion (`criterion_index`), hard-capped at **`2.0`** (with `critical_safety` misses capping at `1.0` + `Safety Review Required`), an explicit zero-shame `"I'm not sure yet"` option, and shuffled options on render.
   - To prevent 35-question test fatigue and protect instant Shine, quizzes are structured in **per-skill blocks** supporting both a 90-second single-skill *"Fast-Forward Check"* and a domain check with a 1-click Pre-Screen, oral read-aloud neutrality, unlimited zero-stigma retries, and optional inline *"Confirm Now with Guide PIN."*
4. **Frontier Horizon Map Disclosure & T-Shaped Breadth (`ring_breadth` Option 2A)**:
   - **Frontier Horizon (`public/tree.js`)**: New learners open onto a calm, inviting beginning map showing unlocked roots + 1-hop next silhouettes + collapsed Ring 2 Domain Portals + a soft Ring 3 horizon, with a voluntary `Frontier ↔ Full Map` toggle (stable world coordinates, zero node jumping).
   - **T-Shaped Progression (`lc_engine/graph.py`)**: Ring 2 entry & core skills stay open via direct 1-hop `2.0` prerequisites (zero braking!), while cumulative Ring 1 breadth (`ring_breadth`, `core_only: true`) anchors integration milestones: **Checkpoint A** (`2+` skills at `2.0` in each of the 5 Ring 1 domains) gates Ring 2 capstones, the 4 adulthood Ring 3 domains, and `science-world`'s deeper tier; **Checkpoint B** (`1+` skill at `3.0` in each Ring 1 domain) gates deep Ring 3 capstones.
