# LifeCurriculum Drop-In Themes

Drop any theme folder into `public/themes/<theme-id>/` and it is automatically discovered by the server (`GET /api/themes`) and appears in **Settings (`•••`) → Appearance**.

Ships with **10 curated, distinct themes** (100% token-compatible with HeyJournal / FamilyCoordination):
`metro`, `apple`, `skyrim`, `starfield`, `wabisabi`, `eink`, `artdeco`, `hardware`, `lcars`, `gameboy`.

## Folder Structure

```text
public/themes/<theme-id>/
├── theme.json   # Metadata, supported modes, accents & preview swatches
├── theme.css    # Scoped under [data-theme-id="<theme-id>"]
└── fonts/       # Optional self-hosted .woff2 / .ttf font files
```
