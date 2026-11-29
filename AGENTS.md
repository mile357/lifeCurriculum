# AGENTS.md — LifeCurriculum

Project instructions for AI coding assistants working in `/Users/josh/Documents/LifeCurriculum`.
Derived from [`WORKING_WITH_JOSH.md`](WORKING_WITH_JOSH.md) and adapted with lightweight **Compound Engineering** practices (`docs/solutions/`).

---

## 1. Compound Engineering Loop (How We Work)

Before non-trivial changes:
1. **Check Institutional Memory**: Scan [`docs/solutions/`](docs/solutions/README.md) for relevant prior gotchas, invariants, and contracts before designing or editing.
2. **Co-Architect First, Implement Second**:
   - When Josh asks a design or architectural question, **do not jump straight into writing code**. Provide a concise, structured trade-off analysis with a concrete recommendation and wait for approval.
   - When Josh invokes one of his named review panels (**Curriculum Review Panel**, **Design Review Panel**, or **Architecture Panel** — defined in [`WORKING_WITH_JOSH.md`](WORKING_WITH_JOSH.md#5-advisory-review-panels-invoke-by-name)), review candidly through each panelist's role before proposing next steps.
   - Once a direction is approved, execute the full change cleanly without half-measures.
3. **Map Edge Cases Up Front**: Before coding state transitions, scales, persistence, or cross-cutting logic, explicitly map boundary and failure states.
4. **Review Before Finishing**: Check edits against the **4 Blind Spots** below, verify syntax/runtime behavior and tests, and keep explanations concise and high-signal. Whenever files under `packs/` are created or edited, run the full curriculum test gate (`python3 scripts/validate_packs.py --strict-v2`, `python3 -m unittest tests/test_curriculum_quality.py`, and `python3 scripts/check_resource_links.py --domain <id>` when resources change).
5. **Compound After Non-Obvious Fixes**: When solving a tricky bug, concurrency race, caching trap, or cross-cutting invariant, add a short note in [`docs/solutions/`](docs/solutions/) using the template in [`docs/solutions/README.md`](docs/solutions/README.md).

### Version Control Discipline
- Do **not** `git commit` or `git push` automatically after edits. Wait until a feature or fix is verified and Josh explicitly asks to commit/push.

---

## 2. UI/UX Design Philosophy

- **"Content, Not Chrome"**: Eliminate visual clutter, redundant labels, borders, drop shadows, and permanent admin controls. Everyday views show daily-use content; settings, management, and destructive actions belong inside contextual drawers (`•••`) or explicit edit modes.
- **Subtle Visual Encoding Over Verbose Labels**: Encode information via typography, scale, proximity, and meaningful thresholds rather than cluttered captions.
- **Strict Visual & Typographic Alignment**: Match optical sizing, baselines, and grid alignment across headers, cards, columns, and panes.
- **Physical Form Factor First**: Design for the target device context (phone, tablet, desktop, or touchscreen) — generous tap targets, accidental-tap prevention, and low-friction input flows.
- **Direct Manipulation Over Parallel Control Panels ("One Surface, Not Two")**:
  - Never mirror backend APIs, endpoints, or enums 1-to-1 as separate UI forms, modals, or mode toggles when the primary view already shows the data.
  - **Operate in place**: Edit, expand, filter, and act directly on the live list/table (e.g., expanding packs → domains → skills inline, or filtering the live ledger directly rather than opening a second "builder" modal that duplicates filters).
  - **Selection IS Preview**: Prefer live filtering + checkboxes + Select All over separate "Dry-Run Preview" forms — seeing the exact checked rows *is* the preview and provides natural deliberate confirmation before a brief final confirmation dialog.
  - **Data Shape Over Mode Toggles**: Collapse artificial mode switches into natural inputs (e.g., a single "up to 2 approvers" multi-select instead of a `Single | Pair` mode toggle; infer the backend mode from the data).
  - **Quiet Until Needed**: Hide bulk checkboxes, filter trays, and empty history sections until a single contextual trigger (like `Filter` or `Edit`) is toggled, and favor compact iconic buttons (`✎`, `🗑`, `↻`, toggle switches) with accessible tooltips over verbose text-button rows.
  - **Spatial Stability & Zero Double-Gate Tax**: Never swap one set of buttons for a different set of buttons in the same coordinates on a mode toggle (especially replacing text buttons with icons), and never require a global `Edit` click just to reveal a second `Edit` button on a card. Keep each card's compact iconic actions directly accessible in one stable row, never mix text and same-size icon buttons in the same bar, give identity / action row / conditional alerts their own clean full-width vertical bands, and render all team members (Guides and Learners) with uniform cards distinguished by subtle role tags.

---

## 3. Software Architecture Philosophy

- **Default to Modular Architecture (Never Monolithic)**: Structure both backend and frontend code into focused, cohesive modules with single responsibilities and clean public boundaries (e.g., native ES modules under `public/js/`, domain-specific Python modules under `lc_engine/`). Never accumulate unrelated views, modals, or workflows into a single monolithic host file — when building or expanding features (including the Guide Hub), split new views and subsystems into dedicated modules automatically.
- **Uniform Abstractions ("No Special Cases")**: Generalize capabilities in the core engine rather than hard-coding special-case features into host files.
- **Zero-Ceremony Modularity**: Keep features and content self-contained and drop-in where practical, with clean documented contracts that don't require editing core host files or wrestling complex build chains.
- **Strict Decoupling via Events/Intents**: Modules should never reach into another module's internal state; communicate across boundaries through clean contracts or events.
- **Zero-Dependency Resilience**: Favor standard platform and browser primitives (e.g., Python 3 stdlib + SQLite, native ES modules, vanilla CSS/HTML) that run reliably across macOS development and Linux deployment without fragile build chains.

---

## 4. Blind Spots to Proactively Catch

Proactively flag and handle these four areas during planning, implementation, and review:

1. **State-Transition & Edge-Case Matrices**:
   - Explicitly map boundary states before coding (empty/partial states, min/max bounds, collisions, edits/deletions, failure paths) and handle them on the first pass.
2. **Discoverability for First-Time Users**:
   - When stripping chrome or labels, flag interactions or visual encodings that could become invisible or ambiguous to a new user, and propose subtle, zero-clutter cues.
3. **Ergonomics of Data Entry**:
   - Watch for typing-heavy or awkward input flows on the target hardware and favor tap-first / low-friction controls and clean keyboard navigation.
4. **Data Lifecycle, Concurrency & Caching**:
   - Account for multi-device sync/concurrency without clobbering state, long-term data growth/archiving/resets, and consistent cache-busting (`?v=N` / `Cache-Control: no-store`) across client and server boundaries.
