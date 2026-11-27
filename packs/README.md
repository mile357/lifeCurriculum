# LifeCurriculum Pack Authoring Guide

Curriculum packs are self-contained, drop-in folders discovered automatically by `lc_engine/packs.py`. Adding or updating a pack requires **zero edits** to core server or UI code.

---

## 1. Folder Structure

```text
packs/
└── <pack-id>/
    ├── pack.json
    └── domains/
        └── <domain-id>/
            ├── domain.json
            ├── quiz.json              # Optional (recommended): placement check
            └── skills/
                └── <skill-slug>.json  # One JSON file per skill
```

- Every `<skill-slug>.json` file uses `id: "<domain-id>.<skill-slug>"` (e.g., `cooking-nutrition.knife-skills` in `skills/knife-skills.json`).
- **Custom family skills** created via the Admin UI are written automatically to `packs/local-custom/domains/<domain-id>/skills/<slug>.json`. That folder can add skills to an existing domain without duplicating `domain.json`.

---

## 2. File Schemas

### `pack.json`
```json
{
  "id": "my-community-pack",
  "name": "Backcountry & Homesteading",
  "version": "1.0.0",
  "description": "Extension pack adding water safety and homesteading skills.",
  "author": "Community Name",
  "source_repo": "https://github.com/org/my-community-pack",
  "source_branch": "main",
  "source_path": ""
}
```

### `domain.json`
```json
{
  "id": "backcountry-aquatics",
  "name": "Backcountry Aquatics",
  "short_name": "Aquatics",
  "ring": 2,
  "order": 15,
  "icon": "compass",
  "accent_hint": "#00ABA9",
  "description": "Cold-water safety, paddling, and river crossings.",
  "unlock_rules": {
    "all_of": [
      { "type": "skill_min", "skill_id": "outdoors-wilderness.leave-no-trace", "min_level": 2.0 },
      { "type": "skill_min", "skill_id": "first-aid-health.cpr-choking", "min_level": 2.0 }
    ]
  }
}
```
- `ring`: `1` (Roots, Day 1), `2` (Practical Independence), or `3` (Adulthood & Mastery).

### `skills/<skill-slug>.json`
Author **only** levels `"2.0"`, `"3.0"`, and `"4.0"`. The engine derives all half-step levels (`0.0`–`4.0`) uniformly:

```json
{
  "id": "backcountry-aquatics.cold-water-safety",
  "domain_id": "backcountry-aquatics",
  "name": "Cold-Water Survival & Rescue",
  "summary": "Recognize cold-shock hazards and execute safe shore-based water rescues.",
  "order": 1,
  "unlock_rules": null,
  "scale": {
    "2.0": {
      "label": "Foundational Knowledge",
      "criteria": [
        "Explains cold-shock response, hypothermia stages, and why swimming to shore can be fatal.",
        "Describes the Reach-Throw-Row-Go rescue sequence."
      ]
    },
    "3.0": {
      "label": "Independent Mastery (Target)",
      "criteria": [
        "Demonstrates accurate throw-bag tosses to a moving target from shore.",
        "Selects and properly fits PFDs and cold-water layers before launch."
      ]
    },
    "4.0": {
      "label": "Above & Beyond",
      "criteria": [
        "Plans and leads a controlled group rescue drill and debriefs safety lessons."
      ]
    }
  }
}
```

### `quiz.json` (Optional Placement Quiz)
- Options **must never** set `estimated_level` above `3.0` (`3.5` and `4.0` always require direct Admin evaluation).
- Valid `estimated_level` values: `0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0`.

```json
{
  "domain_id": "backcountry-aquatics",
  "title": "Backcountry Aquatics — Quick Placement Check",
  "description": "Estimate your starting level for Admin review.",
  "questions": [
    {
      "id": "q1",
      "skill_id": "backcountry-aquatics.cold-water-safety",
      "prompt": "How comfortable are you with cold-water safety and shore rescues?",
      "options": [
        { "label": "Haven't practiced this yet", "estimated_level": 0.0 },
        { "label": "Know basic water rules and PFD fit", "estimated_level": 2.0 },
        { "label": "Can execute throw-bag rescues independently", "estimated_level": 3.0 }
      ]
    }
  ]
}
```

---

## 3. Composable `unlock_rules`

`unlock_rules` may be `null` (unlocked immediately when parent domain is unlocked) or any recursive combination of:
- `{"all_of": [ ...rules ]}` — every child rule must pass
- `{"any_of": [ ...rules ]}` — at least one child rule must pass
- `{"type": "skill_min", "skill_id": "<domain>.<slug>", "min_level": 3.0}`
- `{"type": "domain_count", "domain_id": "<domain>", "min_level": 2.0, "count": 3}`
- `{"type": "domain_unlocked", "domain_id": "<domain>"}`

> Note: If an Admin disables a prerequisite skill in SQLite overrides, `skill_min` automatically treats that prerequisite as satisfied so hiding one skill never bricks downstream branches.

---

## 4. Local Validation & GitHub Sync

Validate all packs before sharing or opening a PR:

```bash
python3 scripts/validate_packs.py
```

When syncing upstream packs from GitHub (`Admin -> Curriculum & Sync`), LifeCurriculum performs a 3-way hash merge against `curriculum_overrides` and `pack_sources.file_hashes_json`:
- Unmodified upstream updates apply cleanly.
- Locally edited or disabled items never get silently overwritten — conflicts surface side-by-side (`keep_mine` / `take_upstream` / `keep_disabled` / `enable_update`).
