# LifeCurriculum

A self-hosted, zero-dependency life-skills & mastery curriculum tracker built on **Marzano 0.0–4.0 proficiency scales**, an **interactive 3-ring RPG Skill Tree**, **two-peer L4 mentoring + Admin sign-off**, **reversible audit rollbacks**, and **3-way GitHub curriculum sync**.

Designed for desktop browsers, tablets, and shared team/community touchscreens using Python 3 standard library + SQLite on the backend and vanilla ES modules + CSS/SVG on the frontend.

---

## Features at a Glance

- **Marzano 0.0–4.0 Half-Step Scales & Uniform RPG XP**: Every skill authors explicit `2.0`, `3.0`, and `4.0` criteria; half-steps (`0.0`–`4.0`) and uniform XP (`0.5=15` up to `4.0=275`) are computed live from an append-only endorsement ledger.
- **Interactive 3-Ring RPG Skill Tree**: Concentric Ring 1 (Roots), Ring 2 (Practical Independence), and Ring 3 (Adulthood & Mastery) constellation with pan/zoom, ring/domain jump filters, conditional lockout (`locked_suspended`) without losing earned history, and printable offline Marzano field worksheets.
- **Name + 4-Digit PIN & Shared-Screen Sign-Off**: Inline approver PIN modal lets an Admin (`0.5–4.0`) or two active Level-4 peers (`0.5–3.0`) sign off directly without logging the learner out.
- **Admin Audit, Rollbacks & Placement Reviews**: Batch-review learner Level Check placement quizzes (strictly capped at `<= 2.0`), and run dry-run previews + reversible single-approver or colluding-pair endorsement rollbacks.
- **Drop-In Packs & 3-Way GitHub Sync**: Ships with 3 modular core ring packs (`life-ring-1`, `life-ring-2`, `life-ring-3` — `17` domains, `158` skills enabled by default) plus an optional extension (`backcountry-aquatics`, `1` domain, `3` skills), non-destructive SQLite overrides, local custom skills (`packs/local-custom/`), and 3-way hash merge for upstream GitHub updates.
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

## Docker / Home-Server Deployment

```bash
docker compose up -d
```

- Exposes port **`8080`** and includes a lightweight healthcheck at `GET /api/health`
- Uses named Docker volumes (`lifecurriculum_data` for `/app/data` and `lifecurriculum_packs` for `/app/packs`) so non-root `appuser` permissions work automatically on Linux, Raspberry Pi, and NAS hosts without manual `chown`
  - *(Prefer editing pack files directly on the host? Replace the named volumes in `docker-compose.yml` with `./data:/app/data` and `./packs:/app/packs`, ensuring both host folders are writable by `appuser`.)*

### Home-Server Notes (Backups, PIN Recovery & Security Posture)
- **One-Click & CLI SQLite Backups**: Admins can download a consistent live `.zip` backup (`lifecurriculum.db` + `packs/local-custom/` if present) directly from the Guide Hub (`Download Backup (.zip)`) or `GET /api/admin/backup`. For scripted host backups while running in WAL mode, use SQLite's online backup command: `sqlite3 data/lifecurriculum.db ".backup data/backup.db"`.
- **Emergency CLI PIN Reset**: If a Guide/Admin forgets their 4-digit PIN, reset it from the terminal (also clears any persistent PIN rate-limit lockout and revokes active sessions for that user):
  ```bash
  # Local install (prompts securely without echoing the PIN):
  python3 scripts/reset_pin.py --user "Mom"

  # Or pass --pin / --db explicitly:
  python3 scripts/reset_pin.py --user "Mom" --pin 1234 --db data/lifecurriculum.db

  # Docker deployment:
  docker compose exec -it lifecurriculum python3 scripts/reset_pin.py --user "Mom"
  ```
- **Network & Cloud-Hosting Risk Warning**: Name + 4-digit PIN auth and the unauthenticated profile picker (`/api/auth/bootstrap-status`) are designed strictly for a **trusted household LAN**. **Do not expose port `8080` directly to the public internet** — doing so exposes family member names/badges and leaves 4-digit PINs vulnerable to online abuse. If you want remote access or cloud hosting, put LifeCurriculum behind a private VPN (**Tailscale** / **WireGuard**) or an external authentication gate (**Cloudflare Access**, **Authelia**, or **Caddy/Nginx Basic Auth** over HTTPS) and set `LC_SECURE_COOKIES=1` (or forward `X-Forwarded-Proto: https`).

---

## Verification & Testing

Run the full test suite and strict v2 curriculum pack validator:

```bash
python3 -m unittest discover -s tests -v
python3 scripts/validate_packs.py --strict-v2
```

---

## Extending LifeCurriculum

- **Drop-In Curriculum Packs (`packs/`)**: Add a folder under `packs/<pack-id>/` with `pack.json`, `domains/<domain-id>/domain.json`, optional `quiz.json`, and `skills/<slug>.json`. See [`packs/README.md`](packs/README.md) for the full schema and `unlock_rules` contract.
- **Theme System (`public/themes/atlas/`)**: Single cohesive Modern Field Atlas visual system (`theme.json` + `theme.css`) served via `GET /api/themes`. See [`public/themes/README.md`](public/themes/README.md).
- **Architecture & API Contracts**: See [`docs/CONTRACTS.md`](docs/CONTRACTS.md).
