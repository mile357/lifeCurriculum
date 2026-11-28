# LifeCurriculum

A self-hosted, zero-dependency life-skills & mastery curriculum tracker built on **Marzano 0.0–4.0 proficiency scales**, an **interactive 3-ring RPG Skill Tree**, **two-peer L4 mentoring + Admin sign-off**, **reversible audit rollbacks**, and **3-way GitHub curriculum sync**.

Designed for desktop browsers, tablets, and shared family/community touchscreens using Python 3 standard library + SQLite on the backend and vanilla ES modules + CSS/SVG on the frontend.

---

## Features at a Glance

- **Marzano 0.0–4.0 Half-Step Scales & Uniform RPG XP**: Every skill authors explicit `2.0`, `3.0`, and `4.0` criteria; half-steps (`0.0`–`4.0`) and uniform XP (`0.5=15` up to `4.0=275`) are computed live from an append-only endorsement ledger.
- **Interactive 3-Ring RPG Skill Tree**: Concentric Ring 1 (Roots), Ring 2 (Practical Independence), and Ring 3 (Adulthood & Mastery) constellation with pan/zoom, ring/domain jump filters, conditional lockout (`locked_suspended`) without losing earned history, and printable offline Marzano field worksheets.
- **Name + 4-Digit PIN & Shared-Screen Sign-Off**: Inline approver PIN modal lets an Admin (`0.5–4.0`) or two active Level-4 peers (`0.5–3.0`) sign off directly without logging the learner out.
- **Admin Audit, Rollbacks & Placement Reviews**: Batch-review learner Level Check placement quizzes (strictly capped at `<= 2.0`), and run dry-run previews + reversible single-approver or colluding-pair endorsement rollbacks.
- **Drop-In Packs & 3-Way GitHub Sync**: Ships with `core` (`15` domains, `151` skills) and `example-extension` (`backcountry-aquatics`, `1` domain, `3` skills), plus non-destructive SQLite overrides, local custom skills (`packs/local-custom/`), and 3-way hash merge for upstream GitHub updates.
- **Unified "Modern Field Atlas" Design System**: Warm cartographic roadmap in Light Mode (`Field Atlas`) and luminous midnight observatory in Dark Mode (`Star Chart`), paired with 7 contrast-checked per-learner accent colors and invariant semantic mastery colors.

---

## Quick Start (Local, Zero Dependencies)

Requires **Python 3.9+** (standard library only, no `pip install`):

```bash
python3 server.py
```

Open **http://localhost:8080** in your browser. On first launch, you will be prompted to create the initial Admin account (Name + 4-digit PIN).

Optional environment variables:
- `HOST` (default `0.0.0.0`)
- `PORT` (default `8080`)
- `LC_DB_PATH` (default `data/lifecurriculum.db`)
- `LC_PACKS_DIR` (default `packs/`)
- `LC_SECURE_COOKIES` (set to `1` to force `Secure` session cookies; also auto-enabled when behind an HTTPS reverse proxy sending `X-Forwarded-Proto: https`)

---

## Docker / Coolify Deployment

```bash
docker compose up -d
```

- Exposes port **`8080`**
- Persists SQLite data in `./data:/app/data` (`LC_DB_PATH=/app/data/lifecurriculum.db`)
- Mounts curriculum packs from `./packs:/app/packs`

---

## Verification & Testing

Run the full test suite and curriculum pack validator:

```bash
python3 -m unittest discover -s tests -v
python3 scripts/validate_packs.py
```

---

## Extending LifeCurriculum

- **Drop-In Curriculum Packs (`packs/`)**: Add a folder under `packs/<pack-id>/` with `pack.json`, `domains/<domain-id>/domain.json`, optional `quiz.json`, and `skills/<slug>.json`. See [`packs/README.md`](packs/README.md) for the full schema and `unlock_rules` contract.
- **Theme System (`public/themes/atlas/`)**: Single cohesive Modern Field Atlas visual system (`theme.json` + `theme.css`) served via `GET /api/themes`. See [`public/themes/README.md`](public/themes/README.md).
- **Architecture & API Contracts**: See [`docs/CONTRACTS.md`](docs/CONTRACTS.md).
