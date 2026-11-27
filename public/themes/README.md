# LifeCurriculum — Modern Field Atlas Theme

LifeCurriculum uses a single cohesive visual system — **Modern Field Atlas** (`public/themes/atlas/`) — engineered for readability, developmental clarity (ages 8–18), and guide usability:

- **Field Atlas (Light Mode):** Warm archival paper canvas, cartographic grid lines, crisp drafting arcs, and grounded expedition contrast.
- **Star Chart (Dark Mode):** Deep midnight observatory slate, subtle starfield depth, luminous constellation paths, and calm contrast.
- **Curated Explorer Accents:** Personal ownership via 7 contrast-checked accent hues that never collide with invariant semantic mastery states (Proficient emerald, Mentor 4.0 gold, Pending amber, Lockout crimson).

Base tokens are loaded synchronously in `public/styles.css` for zero-flash first paint, while `GET /api/themes` serves `public/themes/atlas/theme.json` for mode/accent metadata.
