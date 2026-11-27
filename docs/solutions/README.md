# Solutions & Institutional Memory (`docs/solutions/`)

Short, high-signal notes capturing solved gotchas, invariants, and architectural lessons in **LifeCurriculum**.
Consult relevant notes before making cross-cutting changes, and add a new note whenever a non-obvious bug or subtle contract is resolved.

## Index

- [`ledger-lockout-and-override-contracts.md`](ledger-lockout-and-override-contracts.md) — Fixed-point conditional lockout & derived XP, `override_data: null` vs omitted key clearing semantics, and strict CSP / `?v=1` / `DB_LOCK` invariants.
- [`svg-viewport-flex-collapse.md`](svg-viewport-flex-collapse.md) — Preventing Chrome's 150px intrinsic `<svg>` height collapse inside flex layouts and keeping radial skill-tree spacing compact and readable on initial load.

---

## Template for New Notes

```markdown
# <Short Descriptive Title>

- **Area**: <e.g., Data Model / Auth / Persistence / UI / Layout / Caching>
- **Key Files**: `<relative/path>`

## Symptom / Problem
What broke or could silently regress.

## Root Cause / Invariant
Why it happens and the exact rule to respect.

## Fix / Pattern to Follow
Concrete steps or code pattern to use going forward.
```
