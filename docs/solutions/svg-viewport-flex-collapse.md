# Full-Viewport SVG Collapse in Flex Containers (`150px` Clipping Trap)

- **Area**: UI / SVG / Layout / Skill Tree
- **Key Files**: `public/styles.css`, `public/tree.css`, `public/tree.js`

## Symptom / Problem
The interactive SVG skill tree rendered only a ~150px tall strip at the top of the screen, clipping the rest of the constellation to empty background, while the zoom HUD stopped halfway down the viewport.

## Root Cause / Invariant
1. **CSS `%` height on `<svg>` inside `min-height`-only flex items**: `.lc-tree-root` relied on `height: 100%; min-height: 460px;` inside a flex container without a definite parent height. In Chromium, `<svg style="height: 100%">` inside a parent whose height resolves only from `min-height` falls back to HTML SVG's intrinsic `150px` height.
2. **Radial tier inflation**: Summing all skill tiers across all domains (`maxTierNodes += c`) instead of each domain's max single tier inflated Ring 3's diameter to ~4,800px, forcing `All Rings` fit-zoom into microscopic specks.

## Fix / Pattern to Follow
- Give `.tree-view-shell` a definite viewport height (`height: calc(100dvh - var(--header-height)); overflow: hidden;`), give `.skill-tree-mount` and `.lc-tree-root` `flex: 1 1 0%; min-height: 0;`, and pin `.lc-tree-svg` with `position: absolute; inset: 0; width: 100%; height: 100%;`.
- Compute ring circumferences from the sum of per-domain **max single-tier counts**, and default the initial camera (`getInitialFocusBounds()`) to the learner's unlocked ring frontier (Ring 1 for Day-1 learners) while keeping Ring 2 & 3 pannable/zoomable.
- Bump `ASSET_VERSION` (`?v=N`) consistently across `index.html`, `theme-engine.js`, `theme-boot.js`, and `app.js` on every CSS/JS change.
