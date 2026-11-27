# 04 — Multi-Expert Curriculum Review Rubric (Phase 4 Scorecard)

Use this rubric during **Phase 4** (and all future curriculum contributions) to review every domain, skill, placement check, and learning resource before finalizing changes in `packs/`.

**Pass Rule**: Every item must clear **all Must-Pass Gates** across all four expert lenses plus automated validation (`python3 scripts/validate_packs.py`). Any failed gate requires revision before approval.

---

## 1. Domain-Level Review Checklist

- [ ] **Coherent Identity, Pure-Utility Core & Zero Duplicates (Architect + Marzano)**: Domain represents one natural capability family (8–12 skills, no grab-bag/junk drawer) with **zero duplicate measurement topics** across other domains; interest/creative/regional specialties live in drop-in extension packs (e.g., *Creative Arts & Design*, *Backcountry Aquatics*).
- [ ] **Intrinsic Freedom Framing (Gordon)**: Domain `name` and `description` highlight learner capability, freedom, and self-trust — zero adult-convenience or chore-chart language.
- [ ] **Developmental Ring Match (Child-Psych)**: Ring matches cognitive/EF stage (Ring 1 = concrete/observable + protective basics; Ring 2 = applied systems; Ring 3 = abstract/long-horizon). Zero age-8 protective/relational basics trapped in Ring 3.
- [ ] **Ring 1 Launchpad Standard (BJ Fogg — *Ring 1 only*)**:
  - [ ] Exposes 2–3 **Type-A Capability** (`"skill_type": "capability"`) Day-1 roots (zero Type-B multi-week habit gatekeepers on Day 1).
  - [ ] Every Day-1 root passes the 5-Factor Simplicity Chain (≤15–20 min to `1.0–2.0`, one sitting/afternoon to `3.0`, zero special purchases, manageable physical/mental load, natural family anchor).
  - [ ] Motivated Day-1 learner can earn **Character Level 2 (100 XP)** in their first session/weekend.
- [ ] **Clean Unlock Graph & T-Shaped `ring_breadth` Option 2A (Architect + BJ Fogg + Gordon)**:
  - [ ] `unlock_rules` use whole numbers (`2.0` / `3.0`) enforcing genuine safety or direct conceptual scaffolding ONLY — zero unrelated chore-domain taxes (`domain_count(self-management)`).
  - [ ] Ring 2 entry & core skills unlock in ≤1–2 hops at `2.0` with zero global Ring 1 breadth walls and zero chicken-and-egg loops; domain unlock opens 2–3 starter skills immediately (`unlock_rules: null`).
  - [ ] **T-Shaped Breadth (`ring_breadth`, `core_only: true`)**: Checkpoint A (`ring=1, min_level=2.0, count_per_domain=2`) placed on Ring 2 capstones, the 4 adulthood Ring 3 domains, and `science-world`'s deeper tier; Checkpoint B (`ring=1, min_level=3.0, count_per_domain=1`) placed on deep Ring 3 capstones.
  - [ ] Acyclic DAG (`python3 scripts/validate_packs.py --strict-v2` passes with 0 errors).

---

## 2. Skill & Proficiency-Scale Review Checklist (Per Skill)

### Lens A — Marzano Rigor & Measurement Validity
- [ ] **M1. Unidimensional Construct**: Passes the Single-Score Coherence Test (no "X & Y" bundles where a learner could be `3.0` on Part A and `0.0` on Part B).
- [ ] **M2. Purely Foundational `2.0`**: Strictly declarative/conceptual/recognition-based (vocabulary, rules, hazards, simple decisions); zero live motor demos or `3.0` analysis smuggled in.
- [ ] **M3. Vertical Alignment (`2.0 → 3.0 → 4.0`)**: Every `2.0` bullet scaffolds `3.0` (no orphaned trivia), and `4.0` deepens cognitive complexity on the *same* construct.
- [ ] **M4. Observable, Bounded `3.0`**: Verifiable via concrete demo, artifact, or bounded window (e.g., 14 days / 1 cycle) with "no major errors/omissions"; zero unbounded character traits (*"always"*, *"steadily maintains"*). Safety-critical skills explicitly state a zero-safety-violation floor.
- [ ] **M5. True Cognitive Transfer `4.0`**: Novel/constrained context, complex synthesis/optimization, or diagnostic mentoring — NOT "more of `3.0`", unrelated craft, clerical chores, or paid-cert-only gate.
- [ ] **M6. `4.0` Pathway Clarity & Solo Fairness**: Explicitly states `ALL` vs. `AT LEAST ONE` (prefer *Complete at least one*) AND provides a non-teaching mastery pathway for solo learners.
- [ ] **M7. Atomic Bullets for Half-Steps**: 2–4 discrete single-concept bullets per tier (no 4-procedure mega-bullets), making `1.5 / 2.5 / 3.5` unmistakable.

### Lens B — Gordon Autonomy & Non-Coercive Framing
- [ ] **G1. Learner Payoff**: Skill `name` and `summary` articulate the learner's real-world capability/freedom payoff — never adult convenience.
- [ ] **G2. Zero Invisible-Nagging Copy**: Zero *"without reminders / prompting / being asked / follow-ups"* — replaced with self-chosen cues, checklists, or learner-owned systems.
- [ ] **G3. Zero Coercive / Shaming Roadblocks**: Zero *"without arguing / bargaining / complaining / sulking / excuses / defensiveness"* or vague compliance adjectives (*"respectfully"*, *"maturely"*, *"earns commendation"*).
- [ ] **G4. Horizontal, Non-Coercive `4.0` Mentoring**: Any `4.0` teaching/coaching bullet models Active Listening, safe struggle, and descriptive criterion-based feedback (never lecturing or taking over).
- [ ] **G5. Pathway Autonomy & Anti-Arbitrary-Gating**: `unlock_rules` never force learners through unrelated chore/habit compliance gates to reach passion or agency branches.

### Lens C — Child & Adolescent Developmental Science (~8–18)
- [ ] **D1. Age-Span Respect**: Feels authentically useful (non-babyish) to a 15-year-old AND concretely approachable (at `0.5–2.0` or ring-appropriate stage) to an 8–10-year-old.
- [ ] **D2. Clean Executive-Function Load**: Max ~3 crisp single-construct criteria per level; no hidden EF bundling (skill + prospective memory + multi-week streak + emotion regulation mashed together).
- [ ] **D3. Neurodiversity-Affirming Access & Multimodal Expression**: Self-chosen external scaffolds (checklists, timers, calendars, calculators, audio/typed tools) count as full `3.0` independence unless unassisted recall is safety-critical; oral/sketched/typed/audio `3.0` demos allowed whenever formal writing isn't the construct; zero eye-contact/stillness/conformity or arbitrary speed traps at `2.0`/`3.0`.
- [ ] **D4. Emotional Safety & Access Equity**: Empowerment framing (zero fear-mongering, zero diet culture/body shaming, *"bridge, not therapist"* boundary in crisis skills); zero adult-only access walls (W-2 paystubs, homeownership shutoffs, adult-only physical weight) without an accessible equivalent.

### Lens D — BJ Fogg Behavior Design (`B = MAP` & Shine)
- [ ] **F1. Identity & Shine Test**: Mastering `3.0` completes *"I'm the kind of person who can ___"* with a concrete, pride-worthy finish line (tangible/visible output wherever possible).
- [ ] **F2. Clean Type-A / Type-B Separation (`skill_type`)**: Accurate `"skill_type"` (`"capability" | "habit"`); Type-A capability skills contain zero smuggled ongoing habit bullets; Type-B habit skills live off the Day-1 root frontier and use Tiny Habits anchors + developmentally scaled experiments (7 days Ring 1 / 14 days Ring 2–3) with graceful reset after a miss.
- [ ] **F3. Anchor-Moment Prompts**: Criteria naturally connect to real family/life moments rather than abstract willpower.
- [ ] **F4. Simplicity Chain (Time, Gear & Friction)**: Scoped cleanly without unnecessary special-purchase gear, marathon time blocks, or mega-bundled scope.

---

## 3. Placement Quiz Review Checklist (`quiz.json` v2 — Per Domain)

- [ ] **Q1. Strict `2.0` Hard Cap**: `max_level: 2.0`, zero options or scoring paths above `2.0`, zero confidence self-report Likert scales.
- [ ] **Q2. 100% Skill Coverage & Full `2.0` Criterion Coverage**: Every enabled skill has **3–4 objective items** (4 required when `scale["2.0"].criteria` has 4 bullets), and **every `2.0` `criterion_index` (`0..k-1`) is covered by ≥1 question**.
- [ ] **Q3. Direct `2.0` Alignment & Explanations**: Every question probes genuine `2.0` declarative/scenario knowledge (zero leaked answers in options) and includes a concise 1-sentence `explanation`.
- [ ] **Q4. Zero-Shame, Anti-Guessing & Shuffled Retries**: Every question includes `"is_unsure": true` (*"I'm not sure yet"*) and neutral, growth-safe phrasing (zero deficit options or honesty-policing copy); non-unsure options shuffle on render; unlimited zero-stigma retries.
- [ ] **Q5. Critical-Safety Flags**: Life-safety misconceptions are tagged `"critical_safety": true` (capping placement at **`1.0`** + `Safety Review Required` if missed).
- [ ] **Q6. Reading Ceiling, Read-Aloud Neutrality & Fatigue Safety**: Plain-language reading level matches ring (Ring 1 ~Gr 3–4, Ring 2 ~Gr 5–6, Ring 3 ~Gr 7–9); oral read-aloud never downgrades `2.0`; grouped in per-skill `skill_checks` blocks for 90-second single-skill or pre-screened domain runs.

---

## 4. Learning Resources Review Checklist (Per Skill)

- [ ] **R1. Zero-Hallucination Verification**: Every book title, author, ISBN, video title, channel/org, and `https://` URL has been **explicitly verified live** (zero invented or unverified entries).
- [ ] **R2. Direct `2.0 / 3.0` Alignment & Fast Ramp**: Resources directly teach the skill's `2.0` vocabulary/rules and/or model `3.0` execution; Ring 1–2 skills include at least one ≤15-min visual/video or targeted book section.
- [ ] **R3. Developmental, Youth-Facing & Multimodal Fit**: Accurately tagged with `age_band` (`8-12` / `12-18` / `all-ages`), `duration_or_scope`, optional `co_review_recommended` on sensitive/high-risk topics, and concise `notes`; youth-facing books preferred (adult classics explicitly flagged for co-reading); pairs visual/video + book/guide where practical.
- [ ] **R4. Quality & Safety Vetting**: Accredited/widely respected source, respectful tone, evidence-based accuracy; zero clickbait, paywall-only traps, fear-mongering, diet culture, or scam/hustle content.

---

## 5. Compact Review Scorecard Template (For Phase 4 PRs / Domain Audits)

```markdown
### Domain Review: `<domain-id>` (Ring X)
- **Automated Validator (`validate_packs.py`)**: PASS / FAIL
- **Domain & Unlock Graph**: PASS / NEEDS REVISION
- **Skills Reviewed**: X / X passed all 4 lenses (M / G / D / F)
- **Quiz v2 (Cap 2.0)**: PASS (X skills × 3–4 items = Y questions) / NEEDS REVISION
- **Verified Resources**: PASS (X/X skills with verified resources) / NEEDS REVISION
- **Key Revisions / Notes**:
  - ...
```
