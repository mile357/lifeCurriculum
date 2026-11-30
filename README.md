# LifeCurriculum

**A self-hosted, zero-dependency RPG skill tree for real-world life skills — built on Marzano mastery scales, peer mentoring, and drop-in curriculum packs.**

`Self-Hosted` · `Python 3 Stdlib + SQLite` · `Zero Build Step` · `Public Beta`

---

## What Is LifeCurriculum?

Most chore apps track compliance. Most learning platforms track clicks. **LifeCurriculum** tracks real-world capability.

It maps 158 practical life skills—from boiling pasta, budgeting, and boundary-setting to CPR, home repairs, rhetoric, and taxes—onto an interactive **3-ring RPG skill tree**. Learners explore their own constellation, study vetted resources, take fast-forward placement checks for foundational knowledge, and earn mastery by demonstrating skills in the real world.

It runs anywhere Python 3 runs (a laptop, a Raspberry Pi, a NAS, or a Docker container) with **zero external dependencies**, no accounts, no cloud lock-in, and no telemetry.

> **Status: Beta.** The core platform, curriculum, and Guide tools are ready for everyday use. We're actively dogfooding it and welcome bug reports, usability feedback, and community curriculum packs.

---

## What Makes It Different

- **Real-World Mastery, Not Click-Through Checkboxes**: Every skill uses a **Marzano `0.0–4.0` half-step proficiency scale** with uniform RPG XP (`0.5 = 15 XP` up to `4.0 = 275 XP`). Objective placement quizzes ("Level Checks") can fast-forward foundational knowledge up to `2.0`, but `3.0` (independent execution) and `4.0` (transfer & mentoring) always require real-world demonstration.
- **Peer Mentoring Built Into the Rules**: Guides can sign off any level (`0.5–4.0`), and **any two active Level-4 peers** can jointly endorse a teammate up to `3.0`. Mastery becomes a social engine where experienced learners coach newer ones—backed by an append-only ledger and reversible audit rollbacks if collusion ever happens.
- **Guides Are Learners, Too**: There is no "us vs. them" teacher portal. Guides sit on the same skill tree alongside everyone else, modeling lifelong learning while keeping administrative tools tucked cleanly inside the Guide Hub.
- **Built for Shared Screens & Offline Use**: Name + 4-digit PIN sign-in with an inline approver modal lets a Guide or two L4 peers endorse a skill right on the learner's tablet or wall touchscreen without logging anyone out. Heading off-grid? Print any skill or domain as a clean **offline field worksheet**.
- **Interactive "Modern Field Atlas" Skill Tree**: Pan, zoom, search, and filter across concentric rings in Light (*Field Atlas*) or Dark (*Star Chart*) mode, with custom SVG badges, 7 per-learner accent colors, and conditional lockouts that preserve earned history if a prerequisite is ever rolled back.
- **Drop-In Packs & 3-Way GitHub Sync**: Curriculum packs are plain JSON folders. Customize skills or study links inline (saved non-destructively in SQLite or `packs/local-custom/`), switch between multiple trees, and pull upstream GitHub updates with a 3-way hash merge that preserves your local edits.

---

## What's Inside the Core Curriculum

LifeCurriculum ships with **3 modular core packs** enabled out of the box (**17 domains · 158 skills · 400+ vetted books, guides, and videos · 17 placement checks**), plus an optional example extension pack (`backcountry-aquatics`, 3 skills):

| Ring | Pack | Domains Included | Skills |
| :--- | :--- | :--- | :---: |
| **Ring 1** | **Life Foundations** | Communication & Boundaries · Everyday Craft, Tools & Home · Everyday Math & Money · Safety & Readiness · Self-Leadership & Habits | **45** |
| **Ring 2** | **Life Craft & Outdoors** | Cooking & Nutrition · Digital Life & Tech · First Aid & Emergency Response · Home Maintenance & Trades · Movement, Body & Preventive Health · Outdoors & Wilderness · Relationships & Social Craft | **64** |
| **Ring 3** | **Life Independence** | Career & Adult Logistics · Civics, Law & Community · Personal Finance · Rhetoric, Logic & Philosophy · Science & How the World Works | **49** |

Every resource link is vetted against a strict quality rubric (zero hallucinated books or dead links), and every pack can be toggled, customized, or replaced with your own.

---

## Ways to Use It

- **Families & Homeschoolers**: Give kids and teens (ages 8–18) a concrete, respectful, non-schoolish roadmap toward independence—with clear criteria everyone can see and celebrate together.
- **Scouts, Youth Groups & Co-Ops**: Run it on a shared tablet during meetings, lean on two-peer Level-4 mentoring for badge-style sign-offs, and print offline field worksheets for campouts and workshops.
- **Makerspaces, Apprenticeships & Custom Teams**: Toggle off the default life-skills packs (or run alongside them via the multi-tree switcher) and drop in your own JSON skill packs for shop safety, homesteading, backcountry skills, or team onboarding.

---

## Quick Start & Deployment

### Option 1: Run Locally (Zero Dependencies)

Requires **Python 3.9+** (standard library only — no `pip install`, no Node, no build step):

```bash
git clone https://github.com/mile357/lifeCurriculum.git
cd lifeCurriculum
python3 server.py
```

Open **[http://localhost:8080](http://localhost:8080)**. On first launch, you'll create the initial Guide (Admin) profile with a name and 4-digit PIN, and an optional built-in tour walks through the workspace.

### Option 2: Docker / Home Server / Raspberry Pi / NAS

```bash
docker compose up -d
```

- Exposes port **`8080`** with a built-in healthcheck at `GET /api/health`
- Runs as a non-root `appuser` using named Docker volumes (`lifecurriculum_data` for `/app/data` and `lifecurriculum_packs` for `/app/packs`) so permissions work out of the box on Linux, Raspberry Pi, and NAS hosts
- *Want to edit pack JSON files directly on the host?* Swap the named volumes in [`docker-compose.yml`](docker-compose.yml) for bind mounts (`./data:/app/data` and `./packs:/app/packs`) writable by `appuser`

### Option 3: Remote or Multi-Household Access (Security Posture)

Name + 4-digit PIN auth and the visual profile picker are designed for a **trusted household or local network (LAN)**.

> **Do not expose port `8080` directly to the public internet.** Doing so exposes member names/badges and leaves 4-digit PINs vulnerable to online abuse.

To access your instance remotely or host it on a VPS, place it behind a private mesh VPN (**Tailscale** or **WireGuard**) or an external authentication gate (**Cloudflare Access**, **Authelia**, or **Caddy/Nginx Basic Auth** over HTTPS), and set `LC_SECURE_COOKIES=1` (also auto-enabled when your reverse proxy forwards `X-Forwarded-Proto: https`).

<details>
<summary><strong>Configuration, Backups & Emergency PIN Recovery</strong></summary>

#### Environment Variables
| Variable | Default | Description |
| :--- | :--- | :--- |
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `8080` | HTTP port |
| `LC_DB_PATH` | `data/lifecurriculum.db` | SQLite database file path |
| `LC_PACKS_DIR` | `packs/` | Curriculum packs directory |
| `LC_SECURE_COOKIES` | *(auto)* | Set to `1` to force `Secure` session cookies |

#### Backups
- **One-Click UI Backup**: Guides can download a consistent live `.zip` archive (`lifecurriculum.db` + `packs/local-custom/` if present) from the Guide Hub (**Download Backup (.zip)**) or `GET /api/admin/backup`.
- **Scripted Host Backup (SQLite WAL-safe)**:
  ```bash
  sqlite3 data/lifecurriculum.db ".backup data/backup.db"
  ```

#### Emergency CLI PIN Reset
If a Guide forgets their 4-digit PIN, reset it from the terminal (also clears any PIN rate-limit lockout and revokes active sessions for that user):
```bash
# Local install (prompts securely without echoing the PIN):
python3 scripts/reset_pin.py --user "Mom"

# Explicit flags:
python3 scripts/reset_pin.py --user "Mom" --pin 1234 --db data/lifecurriculum.db

# Docker deployment:
docker compose exec -it lifecurriculum python3 scripts/reset_pin.py --user "Mom"
```

</details>

---

## How It Was Built

LifeCurriculum was co-architected with AI assistance and intentionally held to two strict standards: **zero-dependency software craft** and **evidence-based learning design**.

- **Pedagogy & UX Review Panels**: Every major curriculum, interaction, and architectural decision was stress-tested against structured review lenses inspired by **Robert Marzano** (0.0–4.0 mastery scales & prerequisite DAGs), **Dr. Thomas Gordon** (P.E.T./T.E.T. mutual respect and non-authoritarian framing), **BJ Fogg** (low-friction behavior design & honest celebration of progress), and **Steve Krug** (*"Content, Not Chrome"* usability). You can read the full design playbook in [SoftwarePrinter](https://github.com/mile357/SoftwarePrinter).
- **Zero-Dependency, Modular Architecture**: The backend is a focused Python 3 standard-library server backed by SQLite in WAL mode (`server.py` + `lc_engine/`). The frontend is native ES modules + vanilla CSS/SVG (`public/js/` + `public/tree.js`) with no bundler, no framework churn, and clean module boundaries.

---

## Extending, Verifying & Contributing

LifeCurriculum is designed to be forked, extended, and adapted to your community without touching core code:

- **Author a Drop-In Pack**: Drop a folder under `packs/<pack-id>/` with `pack.json`, `domains/<domain-id>/domain.json`, optional `quiz.json`, and `skills/<slug>.json`. See [`packs/README.md`](packs/README.md) for the schema and `unlock_rules` contract.
- **Curriculum Editorial Standards**: See [`resources/README.md`](resources/README.md) for the domain design, proficiency scale, and resource-vetting guides.
- **Architecture & API Contracts**: See [`docs/CONTRACTS.md`](docs/CONTRACTS.md) and [`public/themes/README.md`](public/themes/README.md).

Before opening a PR—especially when adding or editing curriculum packs—run the test suite and strict v2 pack validator:

```bash
python3 -m unittest discover -s tests -v
python3 scripts/validate_packs.py --strict-v2
```

When modifying study resource URLs in a domain, also run:

```bash
python3 scripts/check_resource_links.py --domain <domain-id>
```
