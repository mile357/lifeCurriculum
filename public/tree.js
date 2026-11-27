/**
 * LifeCurriculum — Interactive 3-Ring RPG Skill Tree Visualization
 * Contract: docs/CONTRACTS.md Section 9
 *
 * Exports:
 *   createSkillTree(containerEl, callbacks)
 *     callbacks: { onSelectSkill(skillId), onSelectDomain(domainId), onTakeQuiz(domainId), onToggleActive(skillId) }
 *     returns:   { update(state, opts), focusDomain(domainId), resetView(), destroy() }
 */

const SVG_NS = "http://www.w3.org/2000/svg";

const NODE_R = 22;
const HIT_R = 34;
const MEDALLION_W = 166;
const MEDALLION_H = 50;
const MIN_ZOOM = 0.14;
const MAX_ZOOM = 2.6;
const ZOOM_FAR_THRESHOLD = 0.36;
const DRAG_THRESHOLD_PX = 6;

const RING_TITLES = {
  1: "RING 1 · ROOTS",
  2: "RING 2 · PRACTICAL INDEPENDENCE",
  3: "RING 3 · ADULTHOOD & MASTERY",
};

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function el(tag, attrs = {}, text = null) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = String(text);
  return node;
}

function formatLevel(lvl) {
  const num = Number(lvl) || 0;
  return num.toFixed(1);
}

/**
 * Recursively extracts skill_min and domain_count/domain_unlocked references from unlock_rules.
 */
function extractRuleRefs(rule, out = { skillRefs: [], domainRefs: [] }) {
  if (!rule || typeof rule !== "object") return out;
  if (Array.isArray(rule.all_of)) {
    for (const child of rule.all_of) extractRuleRefs(child, out);
  }
  if (Array.isArray(rule.any_of)) {
    for (const child of rule.any_of) extractRuleRefs(child, out);
  }
  if (rule.type === "skill_min" && rule.skill_id) {
    out.skillRefs.push({
      skillId: rule.skill_id,
      minLevel: Number(rule.min_level) || 0,
    });
  } else if (
    (rule.type === "domain_count" || rule.type === "domain_unlocked") &&
    rule.domain_id
  ) {
    out.domainRefs.push({
      domainId: rule.domain_id,
      type: rule.type,
      minLevel: Number(rule.min_level) || 0,
      count: Number(rule.count) || 1,
    });
  }
  return out;
}

/**
 * Wraps a skill name into at most 2 concise lines for crisp constellation labels.
 */
function wrapLabelLines(name, maxChars = 15) {
  const clean = String(name || "").trim();
  if (!clean) return [""];
  if (clean.length <= maxChars) return [clean];

  const words = clean.split(/\s+/);
  const lines = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + " " + word).length <= maxChars) {
      current += " " + word;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === 2) break;
    }
  }
  if (lines.length < 2 && current) {
    lines.push(current);
  }
  if (lines.length === 2) {
    const joined = lines.join(" ");
    if (joined.length < clean.length && lines[1].length > maxChars - 1) {
      lines[1] = lines[1].slice(0, maxChars - 1) + "…";
    } else if (joined.length < clean.length && !lines[1].endsWith("…")) {
      lines[1] = lines[1].slice(0, maxChars - 1) + "…";
    }
  } else if (lines[0].length > maxChars) {
    lines[0] = lines[0].slice(0, maxChars - 1) + "…";
  }
  return lines;
}

/**
 * Maps domain.icon string to crisp 24x24 single-stroke SVG path strings.
 */
function getDomainIconPaths(iconName) {
  const key = String(iconName || "").toLowerCase();
  const map = {
    flame: [
      "M12 3c2 3 5 5.5 5 9a5 5 0 1 1-10 0c0-2 1-4 2.5-5.5C9.5 8 10.5 9 11 9c-.5-2 0-4.2 1-6Z",
    ],
    compass: [
      "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
      "m15.5 8.5-2.2 5.2-5.3 2.3 2.2-5.2 5.3-2.3Z",
    ],
    heart: [
      "M12 20s-7-4.5-8.5-9A4.8 4.8 0 0 1 12 6.8 4.8 4.8 0 0 1 20.5 11c-1.5 4.5-8.5 9-8.5 9Z",
    ],
    wrench: [
      "M14.7 6.3a4 4 0 0 0-5.4 5.4l-5 5a1.5 1.5 0 0 0 2.1 2.1l5-5a4 4 0 0 0 5.4-5.4l-2.3 2.3-2.1-2.1 2.3-2.3Z",
    ],
    shield: [
      "M12 3 5 6v5.5c0 4.5 3 8.2 7 9.5 4-1.3 7-5 7-9.5V6l-7-3Z",
    ],
    book: [
      "M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z",
      "M20 5.5A2.5 2.5 0 0 0 17.5 3H12v17h5.5A2.5 2.5 0 0 1 20 22V5.5Z",
    ],
    calculator: [
      "M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z",
      "M8 7h8M8 12h2M12 12h2M16 12h0M8 16h2M12 16h2M16 16h0",
    ],
    clock: [
      "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
      "M12 7v5l3 2",
    ],
    wallet: [
      "M4 7a2 2 0 0 1 2-2h12v14H6a2 2 0 0 1-2-2V7Z",
      "M16 11h4v4h-4a2 2 0 0 1 0-4Z",
    ],
    scale: [
      "M12 3v18M6 21h12M5 7h14",
      "m5 7-2.5 6h5L5 7Zm14 0-2.5 6h5L19 7Z",
    ],
    flask: [
      "M9 3h6M10 3v5.5L5.2 17.5A2 2 0 0 0 7 20.5h10a2 2 0 0 0 1.8-3L14 8.5V3",
    ],
    landmark: [
      "M3 20h18M4 17h16M6 17V10M10 17V10M14 17V10M18 17V10M3 10l9-6 9 6H3Z",
    ],
    users: [
      "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM4 19a5 5 0 0 1 10 0M16.5 11a2.5 2.5 0 1 0 0-5M17 14.5a4 4 0 0 1 3 4.5",
    ],
    briefcase: [
      "M4 8h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z",
      "M9 8V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3M3 13h18",
    ],
    waves: [
      "M3 9c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0",
      "M3 15c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0",
    ],
  };

  if (map[key]) return map[key];
  if (key.includes("cook") || key.includes("fire")) return map.flame;
  if (key.includes("out") || key.includes("camp") || key.includes("tree")) return map.compass;
  if (key.includes("health") || key.includes("aid") || key.includes("fit")) return map.heart;
  if (key.includes("tool") || key.includes("home") || key.includes("trade")) return map.wrench;
  if (key.includes("safe")) return map.shield;
  if (key.includes("lit") || key.includes("read")) return map.book;
  if (key.includes("num") || key.includes("math")) return map.calculator;
  if (key.includes("self") || key.includes("time")) return map.clock;
  if (key.includes("fin") || key.includes("money")) return map.wallet;
  if (key.includes("rhet") || key.includes("phil")) return map.scale;
  if (key.includes("sci")) return map.flask;
  if (key.includes("civic") || key.includes("law")) return map.landmark;
  if (key.includes("rel") || key.includes("soc")) return map.users;
  if (key.includes("car") || key.includes("tech")) return map.briefcase;
  if (key.includes("aqua") || key.includes("swim") || key.includes("water")) return map.waves;

  return ["M12 3l2.6 5.5 6 .9-4.3 4.2 1 6-5.3-2.8L6.7 19.6l1-6L3.4 9.4l6-.9L12 3Z"];
}

/**
 * Computes radial positions, domain sectors, topological sub-tiers, edges, and bounding boxes.
 */
function computeConstellationLayout(state) {
  const rawDomains = Array.isArray(state?.domains) ? state.domains : [];
  const rawSkills = Array.isArray(state?.skills) ? state.skills : [];
  const activeSet = new Set(Array.isArray(state?.active_skill_ids) ? state.active_skill_ids : []);

  const domainsById = new Map();
  const skillsById = new Map();
  const skillsByDomain = new Map();

  for (const d of rawDomains) {
    if (!d || !d.id) continue;
    const ring = clamp(Number(d.ring) || 1, 1, 3);
    const domainObj = { ...d, ring };
    domainsById.set(d.id, domainObj);
    skillsByDomain.set(d.id, []);
  }

  for (const s of rawSkills) {
    if (!s || !s.id || !domainsById.has(s.domain_id)) continue;
    const skillObj = {
      ...s,
      is_active: Boolean(s.is_active || activeSet.has(s.id)),
      achieved_level: Number(s.achieved_level) || 0,
      effective_level: Number(s.effective_level) || 0,
    };
    skillsById.set(s.id, skillObj);
    skillsByDomain.get(s.domain_id).push(skillObj);
  }

  // Group domains per ring
  const domainsByRing = { 1: [], 2: [], 3: [] };
  for (const d of domainsById.values()) {
    domainsByRing[d.ring].push(d);
  }
  for (const r of [1, 2, 3]) {
    domainsByRing[r].sort((a, b) => {
      const oa = a.order ?? 9999;
      const ob = b.order ?? 9999;
      if (oa !== ob) return oa - ob;
      return String(a.name || a.id).localeCompare(String(b.name || b.id));
    });
  }

  // Extract rule refs for all skills and domains
  const skillRefsMap = new Map();
  for (const s of skillsById.values()) {
    skillRefsMap.set(s.id, extractRuleRefs(s.unlock_rules));
  }
  const domainRefsMap = new Map();
  for (const d of domainsById.values()) {
    domainRefsMap.set(d.id, extractRuleRefs(d.unlock_rules));
  }

  // Compute intra-domain topological depth per skill (cycle-safe)
  const depthBySkill = new Map();
  const intraParents = new Map();

  for (const [domainId, dSkills] of skillsByDomain.entries()) {
    const localIds = new Set(dSkills.map((s) => s.id));
    for (const s of dSkills) {
      const refs = skillRefsMap.get(s.id);
      const parents = [];
      for (const sr of refs.skillRefs) {
        if (localIds.has(sr.skillId) && sr.skillId !== s.id) {
          parents.push(sr.skillId);
        }
      }
      intraParents.set(s.id, parents);
    }

    const visiting = new Set();
    function getDepth(id) {
      if (depthBySkill.has(id)) return depthBySkill.get(id);
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const parents = intraParents.get(id) || [];
      let maxP = -1;
      for (const pid of parents) {
        maxP = Math.max(maxP, getDepth(pid));
      }
      visiting.delete(id);
      const d = maxP + 1;
      depthBySkill.set(id, d);
      return d;
    }
    for (const s of dSkills) getDepth(s.id);

    // If flat (all depth 0) and >= 5 skills, split evenly into 2 tiers so nodes never crowd
    const maxLocalDepth = dSkills.reduce((m, s) => Math.max(m, depthBySkill.get(s.id) || 0), 0);
    if (maxLocalDepth === 0 && dSkills.length >= 5) {
      dSkills.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
      const splitAt = Math.ceil(dSkills.length / 2);
      dSkills.forEach((s, idx) => {
        depthBySkill.set(s.id, idx < splitAt ? 0 : 1);
      });
    }
  }

  // Compute compact, zero-overlap dynamic radii per ring
  const ringMetrics = {};
  let prevOuterR = 72;
  const ringBaseGaps = { 1: 72, 2: 96, 3: 108 };
  const ringBandMinWidths = { 1: 185, 2: 215, 3: 245 };

  for (const r of [1, 2, 3]) {
    const rDomains = domainsByRing[r];
    const count = rDomains.length;
    const minMedallionCircum = count > 1 ? count * (MEDALLION_W + 24) : 0;
    const minMedallionR = minMedallionCircum / (2 * Math.PI);
    const medallionR = Math.max(prevOuterR + ringBaseGaps[r], minMedallionR);

    let maxTierNodes = 0;
    let maxDepthInRing = 1;
    for (const d of rDomains) {
      const dSkills = skillsByDomain.get(d.id) || [];
      const tierCounts = new Map();
      for (const s of dSkills) {
        const dp = depthBySkill.get(s.id) || 0;
        maxDepthInRing = Math.max(maxDepthInRing, dp + 1);
        tierCounts.set(dp, (tierCounts.get(dp) || 0) + 1);
      }
      let domainMaxTier = 0;
      for (const c of tierCounts.values()) domainMaxTier = Math.max(domainMaxTier, c);
      maxTierNodes += Math.max(1, domainMaxTier);
    }

    const skillStartR = Math.max(medallionR + 68, (maxTierNodes * 80) / (2 * Math.PI));
    const bandWidth = Math.max(ringBandMinWidths[r], maxDepthInRing * 84);
    const skillEndR = skillStartR + bandWidth;

    ringMetrics[r] = {
      medallionR,
      skillStartR,
      skillEndR,
      labelR: medallionR - 36,
      hasDomains: count > 0,
    };
    prevOuterR = skillEndR;
  }

  // Layout domains & skills
  const domainLayouts = new Map();
  const skillLayouts = new Map();
  const totalDomainCount = domainsById.size;

  for (const r of [1, 2, 3]) {
    const rDomains = domainsByRing[r];
    if (rDomains.length === 0) continue;

    const metrics = ringMetrics[r];
    const D = rDomains.length;
    const sectors = [];

    if (D === 1) {
      const d = rDomains[0];
      const count = (skillsByDomain.get(d.id) || []).length;
      const span =
        totalDomainCount === 1
          ? clamp(count * 0.25, Math.PI * 0.62, Math.PI * 1.18)
          : clamp(count * 0.22, Math.PI * 0.45, Math.PI * 0.92);
      const start = -Math.PI / 2 - span / 2;
      sectors.push({ domain: d, thetaStart: start, thetaEnd: start + span });
    } else {
      const gap = Math.min(0.08, (Math.PI * 0.34) / D);
      const usableAngle = 2 * Math.PI - D * gap;
      const weights = rDomains.map((d) => Math.max(4, (skillsByDomain.get(d.id) || []).length));
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      const firstSpan = usableAngle * (weights[0] / totalWeight);
      let cursor = -Math.PI / 2 - firstSpan / 2;

      for (let i = 0; i < D; i++) {
        const span = usableAngle * (weights[i] / totalWeight);
        sectors.push({
          domain: rDomains[i],
          thetaStart: cursor,
          thetaEnd: cursor + span,
        });
        cursor += span + gap;
      }
    }

    for (const sec of sectors) {
      const d = sec.domain;
      const dSkills = skillsByDomain.get(d.id) || [];
      const thetaMid = (sec.thetaStart + sec.thetaEnd) / 2;
      const mx = Math.cos(thetaMid) * metrics.medallionR;
      const my = Math.sin(thetaMid) * metrics.medallionR;

      const dLayout = {
        domain: d,
        ring: r,
        thetaStart: sec.thetaStart,
        thetaEnd: sec.thetaEnd,
        thetaMid,
        x: mx,
        y: my,
        minX: mx - MEDALLION_W / 2 - 20,
        maxX: mx + MEDALLION_W / 2 + 20,
        minY: my - MEDALLION_H / 2 - 20,
        maxY: my + MEDALLION_H / 2 + 20,
      };

      // Group skills by topological depth
      const tiers = new Map();
      let maxTier = 0;
      for (const s of dSkills) {
        const dp = depthBySkill.get(s.id) || 0;
        maxTier = Math.max(maxTier, dp);
        if (!tiers.has(dp)) tiers.set(dp, []);
        tiers.get(dp).push(s);
      }

      const span = sec.thetaEnd - sec.thetaStart;
      const pad = Math.min(span * 0.14, 0.1);
      const usableStart = sec.thetaStart + pad;
      const usableEnd = sec.thetaEnd - pad;
      const usableSpan = Math.max(0.12, usableEnd - usableStart);

      const numTiers = Math.max(1, maxTier + 1);
      for (let t = 0; t < numTiers; t++) {
        const list = tiers.get(t) || [];
        if (list.length === 0) continue;

        // Barycenter sort by intra-domain parents' placed angles
        list.sort((a, b) => {
          const avgAngle = (skill) => {
            const ps = intraParents.get(skill.id) || [];
            const placed = ps.map((pid) => skillLayouts.get(pid)).filter(Boolean);
            if (placed.length === 0) return null;
            return placed.reduce((sum, p) => sum + p.theta, 0) / placed.length;
          };
          const aa = avgAngle(a);
          const ab = avgAngle(b);
          if (aa !== null && ab !== null && Math.abs(aa - ab) > 0.001) return aa - ab;
          if (aa !== null && ab === null) return -1;
          if (ab !== null && aa === null) return 1;
          const oa = a.order ?? 9999;
          const ob = b.order ?? 9999;
          if (oa !== ob) return oa - ob;
          return String(a.name || a.id).localeCompare(String(b.name || b.id));
        });

        const baseR =
          numTiers === 1
            ? (metrics.skillStartR + metrics.skillEndR) * 0.48
            : metrics.skillStartR + (t / (numTiers - 1)) * (metrics.skillEndR - metrics.skillStartR);

        const arcLen = baseR * usableSpan;
        const needsStagger = list.length > 1 && arcLen / list.length < 90;

        list.forEach((s, idx) => {
          const frac = list.length === 1 ? 0.5 : (idx + 0.5) / list.length;
          const theta = usableStart + frac * usableSpan;
          const staggerOffset = needsStagger ? (idx % 2 === 0 ? -22 : 22) : 0;
          const radius = baseR + staggerOffset;
          const sx = Math.cos(theta) * radius;
          const sy = Math.sin(theta) * radius;

          skillLayouts.set(s.id, {
            skill: s,
            domain: d,
            ring: r,
            theta,
            radius,
            x: sx,
            y: sy,
          });

          dLayout.minX = Math.min(dLayout.minX, sx - 58);
          dLayout.maxX = Math.max(dLayout.maxX, sx + 58);
          dLayout.minY = Math.min(dLayout.minY, sy - 46);
          dLayout.maxY = Math.max(dLayout.maxY, sy + 64);
        });
      }

      domainLayouts.set(d.id, dLayout);
    }
  }

  // Build Edges & Dependency Illumination Graph
  const edges = [];
  const upstreamMap = new Map(); // nodeKey -> Set<nodeKey>
  const downstreamMap = new Map(); // nodeKey -> Set<nodeKey>

  const addGraphLink = (fromKey, toKey) => {
    if (!upstreamMap.has(toKey)) upstreamMap.set(toKey, new Set());
    upstreamMap.get(toKey).add(fromKey);
    if (!downstreamMap.has(fromKey)) downstreamMap.set(fromKey, new Set());
    downstreamMap.get(fromKey).add(toKey);
  };

  // Skill prerequisite edges
  for (const sLayout of skillLayouts.values()) {
    const s = sLayout.skill;
    const toKey = `skill:${s.id}`;
    const refs = skillRefsMap.get(s.id) || { skillRefs: [], domainRefs: [] };

    for (const sr of refs.skillRefs) {
      const srcLayout = skillLayouts.get(sr.skillId);
      if (!srcLayout) continue;
      const fromKey = `skill:${sr.skillId}`;
      addGraphLink(fromKey, toKey);
      const isCross = srcLayout.domain.id !== s.domain_id;
      const satisfied = srcLayout.skill.effective_level >= sr.minLevel;
      edges.push({
        fromKey,
        toKey,
        from: srcLayout,
        to: sLayout,
        isCross,
        satisfied,
        targetLocked: s.status === "locked" || s.status === "locked_suspended",
      });
    }

    for (const dr of refs.domainRefs) {
      const srcDomainLayout = domainLayouts.get(dr.domainId);
      if (!srcDomainLayout) continue;
      const fromKey = `domain:${dr.domainId}`;
      addGraphLink(fromKey, toKey);
      const satisfied = Boolean(srcDomainLayout.domain.unlocked);
      edges.push({
        fromKey,
        toKey,
        from: srcDomainLayout,
        to: sLayout,
        isCross: dr.domainId !== s.domain_id,
        satisfied,
        targetLocked: s.status === "locked" || s.status === "locked_suspended",
      });
    }
  }

  // Domain unlock_rules edges (if domain.unlock_rules is present in state)
  for (const dLayout of domainLayouts.values()) {
    const d = dLayout.domain;
    const toKey = `domain:${d.id}`;
    const refs = domainRefsMap.get(d.id) || { skillRefs: [], domainRefs: [] };

    for (const sr of refs.skillRefs) {
      const srcLayout = skillLayouts.get(sr.skillId);
      if (!srcLayout) continue;
      const fromKey = `skill:${sr.skillId}`;
      addGraphLink(fromKey, toKey);
      edges.push({
        fromKey,
        toKey,
        from: srcLayout,
        to: dLayout,
        isCross: true,
        satisfied: srcLayout.skill.effective_level >= sr.minLevel,
        targetLocked: !d.unlocked,
      });
    }

    for (const dr of refs.domainRefs) {
      const srcDomainLayout = domainLayouts.get(dr.domainId);
      if (!srcDomainLayout) continue;
      const fromKey = `domain:${dr.domainId}`;
      addGraphLink(fromKey, toKey);
      edges.push({
        fromKey,
        toKey,
        from: srcDomainLayout,
        to: dLayout,
        isCross: true,
        satisfied: Boolean(srcDomainLayout.domain.unlocked),
        targetLocked: !d.unlocked,
      });
    }

    // Link domain's entry skills (those with no intra-domain prereqs) to domain medallion visually
    const dSkills = skillsByDomain.get(d.id) || [];
    for (const s of dSkills) {
      if ((intraParents.get(s.id) || []).length === 0) {
        const sLayout = skillLayouts.get(s.id);
        if (!sLayout) continue;
        const fromKey = `domain:${d.id}`;
        const toKeySkill = `skill:${s.id}`;
        addGraphLink(fromKey, toKeySkill);
        edges.push({
          fromKey,
          toKey: toKeySkill,
          from: dLayout,
          to: sLayout,
          isCross: false,
          satisfied: Boolean(d.unlocked),
          targetLocked: s.status === "locked" || s.status === "locked_suspended",
          isEntryAnchor: true,
        });
      }
    }
  }

  // Compute bounding boxes (world & per-ring)
  const worldBounds = { minX: -220, maxX: 220, minY: -220, maxY: 220 };
  const ringBounds = { 1: null, 2: null, 3: null };

  for (const dLayout of domainLayouts.values()) {
    worldBounds.minX = Math.min(worldBounds.minX, dLayout.minX);
    worldBounds.maxX = Math.max(worldBounds.maxX, dLayout.maxX);
    worldBounds.minY = Math.min(worldBounds.minY, dLayout.minY);
    worldBounds.maxY = Math.max(worldBounds.maxY, dLayout.maxY);

    const rb = ringBounds[dLayout.ring];
    if (!rb) {
      ringBounds[dLayout.ring] = {
        minX: Math.min(dLayout.minX, -120),
        maxX: Math.max(dLayout.maxX, 120),
        minY: Math.min(dLayout.minY, -120),
        maxY: Math.max(dLayout.maxY, 120),
      };
    } else {
      rb.minX = Math.min(rb.minX, dLayout.minX);
      rb.maxX = Math.max(rb.maxX, dLayout.maxX);
      rb.minY = Math.min(rb.minY, dLayout.minY);
      rb.maxY = Math.max(rb.maxY, dLayout.maxY);
    }
  }

  return {
    domainsById,
    skillsById,
    domainsByRing,
    ringMetrics,
    domainLayouts,
    skillLayouts,
    edges,
    upstreamMap,
    downstreamMap,
    worldBounds,
    ringBounds,
  };
}

/**
 * Generates an organic curved SVG path between two layout nodes, trimmed cleanly to node perimeters.
 */
function buildEdgePath(edge) {
  const { from, to, isCross } = edge;
  const x1 = from.x;
  const y1 = from.y;
  const x2 = to.x;
  const y2 = to.y;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return "";

  const startPad = edge.fromKey.startsWith("domain:") ? 28 : NODE_R + 3;
  const endPad = edge.toKey.startsWith("domain:") ? 30 : NODE_R + 4;
  if (dist <= startPad + endPad) return "";

  const ux = dx / dist;
  const uy = dy / dist;
  const sx = x1 + ux * startPad;
  const sy = y1 + uy * startPad;
  const ex = x2 - ux * endPad;
  const ey = y2 - uy * endPad;

  if (isCross) {
    // Route smoothly along radial directions so cross-ring edges sweep around the constellation
    const r1 = Math.hypot(x1, y1) || 1;
    const r2 = Math.hypot(x2, y2) || 1;
    const pull = clamp(dist * 0.28, 45, 180);
    const c1x = sx + (x1 / r1) * pull;
    const c1y = sy + (y1 / r1) * pull;
    const c2x = ex - (x2 / r2) * pull;
    const c2y = ey - (y2 / r2) * pull;
    return `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  }

  // Gentle arc bow for intra-domain links
  const midX = (sx + ex) / 2;
  const midY = (sy + ey) / 2;
  const perpX = -uy;
  const perpY = ux;
  const curveAmt = clamp(dist * 0.12, 8, 28);
  const cx = midX + perpX * curveAmt;
  const cy = midY + perpY * curveAmt;
  return `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`;
}

/**
 * Traverses upstream or downstream node keys with cycle guard.
 */
function collectReachable(startKey, adjMap) {
  const visited = new Set();
  const queue = [startKey];
  while (queue.length > 0) {
    const curr = queue.shift();
    const neighbors = adjMap.get(curr);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited;
}

export function createSkillTree(containerEl, callbacks = {}) {
  if (!containerEl) {
    throw new Error("createSkillTree requires a valid container element.");
  }

  const cb = {
    onSelectSkill: typeof callbacks.onSelectSkill === "function" ? callbacks.onSelectSkill : null,
    onSelectDomain: typeof callbacks.onSelectDomain === "function" ? callbacks.onSelectDomain : null,
    onTakeQuiz: typeof callbacks.onTakeQuiz === "function" ? callbacks.onTakeQuiz : null,
    onToggleActive: typeof callbacks.onToggleActive === "function" ? callbacks.onToggleActive : null,
  };

  // Internal state
  let currentState = null;
  let layout = null;
  let ringFilter = "all"; // 'all' | 1 | 2 | 3
  let focusedDomainId = null;
  let selectedSkillId = null;
  let hoveredKey = null;
  let hasFittedOnce = false;
  let destroyed = false;

  // Camera state
  let cam = { tx: 0, ty: 0, scale: 0.5 };
  let animFrameId = null;
  let hoverHideTimer = null;

  // Pointer & gesture state
  const activePointers = new Map();
  let dragState = null;
  let pinchState = null;
  let suppressClickUntil = 0;

  // DOM References
  containerEl.innerHTML = "";
  const root = el("div", { class: "lc-tree-root is-zoom-far" });
  const svg = svgEl("svg", {
    class: "lc-tree-svg",
    role: "img",
    "aria-label": "Interactive RPG Skill Tree",
  });
  const worldG = svgEl("g", { class: "lc-tree-world" });
  const guidesLayer = svgEl("g", { class: "lc-layer-guides" });
  const edgesLayer = svgEl("g", { class: "lc-layer-edges" });
  const domainsLayer = svgEl("g", { class: "lc-layer-domains" });
  const nodesLayer = svgEl("g", { class: "lc-layer-nodes" });
  worldG.append(guidesLayer, edgesLayer, domainsLayer, nodesLayer);
  svg.appendChild(worldG);

  // Top HUD: Ring Filters + Domain Quick-Jump Bar
  const hudTop = el("div", { class: "lc-tree-hud-top" });
  const ringBar = el("div", { class: "lc-tree-ring-bar", role: "group", "aria-label": "Ring filter" });
  const ringButtons = new Map();
  for (const [val, label] of [
    ["all", "All Rings"],
    [1, "1 · Roots"],
    [2, "2 · Practical"],
    [3, "3 · Adulthood"],
  ]) {
    const btn = el("button", { type: "button", class: "lc-tree-pill-btn" }, label);
    btn.addEventListener("click", () => setRingFilter(val));
    ringButtons.set(val, btn);
    ringBar.appendChild(btn);
  }
  const domainBar = el("div", {
    class: "lc-tree-domain-bar",
    role: "navigation",
    "aria-label": "Domain quick jump",
  });
  hudTop.append(ringBar, domainBar);

  // Bottom-Right HUD: Zoom + Fit + Legend
  const hudZoom = el("div", { class: "lc-tree-hud-zoom" });
  const zoomGroup = el("div", { class: "lc-tree-zoom-group" });
  const btnZoomIn = el("button", { type: "button", class: "lc-tree-icon-btn", "aria-label": "Zoom in", title: "Zoom in" }, "+");
  const btnZoomOut = el("button", { type: "button", class: "lc-tree-icon-btn", "aria-label": "Zoom out", title: "Zoom out" }, "−");
  const btnFit = el("button", { type: "button", class: "lc-tree-icon-btn", "aria-label": "Fit all skills", title: "Fit all" }, "⌖");
  const btnLegend = el("button", { type: "button", class: "lc-tree-icon-btn", "aria-label": "Toggle legend", title: "Symbol guide" }, "?");
  zoomGroup.append(btnZoomIn, btnZoomOut, btnFit, btnLegend);
  hudZoom.appendChild(zoomGroup);

  // Tooltip Card
  const tooltipEl = el("div", { class: "lc-tree-tooltip", role: "status", "aria-live": "polite" });
  tooltipEl.addEventListener("pointerenter", () => {
    if (hoverHideTimer) {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = null;
    }
  });
  tooltipEl.addEventListener("pointerleave", () => {
    scheduleHideTooltip();
  });

  // Legend Popover
  const legendEl = buildLegendPopover();

  // Empty State
  const emptyEl = el("div", { class: "lc-tree-empty" });
  emptyEl.append(
    el("div", { class: "lc-tree-empty-title" }, "No Curriculum Loaded"),
    el("div", {}, "Domains and skills will appear here once curriculum packs are available.")
  );

  root.append(svg, hudTop, hudZoom, tooltipEl, legendEl, emptyEl);
  containerEl.appendChild(root);

  // Rendered element registries for fast highlight updates
  let renderedEdges = [];
  let renderedNodes = new Map();
  let renderedDomains = new Map();

  function buildLegendPopover() {
    const box = el("div", { class: "lc-tree-legend", role: "dialog", "aria-label": "Skill node state guide" });
    box.appendChild(el("h3", { class: "lc-tree-legend-title" }, "Skill States"));
    const grid = el("div", { class: "lc-tree-legend-grid" });

    const items = [
      ["Locked", "locked"],
      ["Available (0.0)", "available"],
      ["Working On", "active"],
      ["In Progress", "progress"],
      ["Proficient (3.0+)", "proficient"],
      ["Mastered (4.0)", "mastered"],
      ["Paused / Re-verify", "suspended"],
      ["1/2 Peer Sign-Off", "peer"],
    ];

    for (const [label, kind] of items) {
      const row = el("div", { class: "lc-tree-legend-item" });
      const sw = svgEl("svg", { class: "lc-tree-legend-swatch", viewBox: "-14 -14 28 28" });
      if (kind === "locked") {
        sw.appendChild(svgEl("circle", { r: 9, fill: "none", stroke: "var(--border-color)", "stroke-width": 1.8, "stroke-dasharray": "3 2" }));
      } else if (kind === "available") {
        sw.appendChild(svgEl("circle", { r: 9, fill: "var(--bg-tile)", stroke: "var(--text-primary)", "stroke-width": 2 }));
      } else if (kind === "active") {
        sw.appendChild(svgEl("circle", { r: 10, fill: "none", stroke: "var(--accent)", "stroke-width": 2, "stroke-dasharray": "2 2" }));
        sw.appendChild(svgEl("circle", { r: 6, fill: "var(--bg-tile)", stroke: "var(--text-primary)", "stroke-width": 1.5 }));
      } else if (kind === "progress") {
        sw.appendChild(svgEl("circle", { r: 9, fill: "var(--bg-tile)", stroke: "var(--border-color)", "stroke-width": 2 }));
        sw.appendChild(svgEl("path", { d: "M 0 -9 A 9 9 0 1 1 -9 0", fill: "none", stroke: "var(--accent)", "stroke-width": 3 }));
      } else if (kind === "proficient") {
        sw.appendChild(svgEl("circle", { r: 9, fill: "var(--accent)", stroke: "var(--accent-fg)", "stroke-width": 1.5 }));
      } else if (kind === "mastered") {
        sw.appendChild(svgEl("circle", { r: 11, fill: "none", stroke: "var(--warning-color)", "stroke-width": 1.6 }));
        sw.appendChild(svgEl("circle", { r: 8, fill: "var(--accent)", stroke: "var(--accent-fg)", "stroke-width": 1.5 }));
      } else if (kind === "suspended") {
        sw.appendChild(svgEl("circle", { r: 9, fill: "var(--bg-surface)", stroke: "var(--warning-color)", "stroke-width": 2, "stroke-dasharray": "3 2" }));
      } else if (kind === "peer") {
        sw.appendChild(svgEl("circle", { r: 7, fill: "var(--bg-canvas)", stroke: "var(--info-color, var(--accent))", "stroke-width": 1.6 }));
        sw.appendChild(svgEl("path", { d: "M 0 -7 A 7 7 0 0 1 0 7 Z", fill: "var(--info-color, var(--accent))" }));
      }
      row.append(sw, el("span", {}, label));
      grid.appendChild(row);
    }

    box.appendChild(grid);
    return box;
  }

  function applyWorldTransform() {
    worldG.setAttribute("transform", `translate(${cam.tx.toFixed(2)} ${cam.ty.toFixed(2)}) scale(${cam.scale.toFixed(4)})`);
    root.classList.toggle("is-zoom-far", cam.scale < ZOOM_FAR_THRESHOLD);
  }

  function cancelAnim() {
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
  }

  function prefersReducedMotion() {
    return typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function animateCamera(targetTx, targetTy, targetScale, durationMs = 260) {
    cancelAnim();
    const clampedScale = clamp(targetScale, MIN_ZOOM, MAX_ZOOM);
    if (prefersReducedMotion() || durationMs <= 0) {
      cam = { tx: targetTx, ty: targetTy, scale: clampedScale };
      applyWorldTransform();
      return;
    }
    const startTx = cam.tx;
    const startTy = cam.ty;
    const startScale = cam.scale;
    const startTime = performance.now();

    function step(now) {
      if (destroyed) return;
      const t = Math.min(1, (now - startTime) / durationMs);
      const ease = 1 - Math.pow(1 - t, 3);
      cam.tx = startTx + (targetTx - startTx) * ease;
      cam.ty = startTy + (targetTy - startTy) * ease;
      cam.scale = startScale + (clampedScale - startScale) * ease;
      applyWorldTransform();
      if (t < 1) {
        animFrameId = requestAnimationFrame(step);
      } else {
        animFrameId = null;
      }
    }
    animFrameId = requestAnimationFrame(step);
  }

  function getInitialFocusBounds() {
    if (!layout) return null;
    const unlockedRings = new Set();
    for (const d of layout.domainsById.values()) {
      if (d.unlocked) unlockedRings.add(d.ring);
    }
    // Day-1 / Ring-1 learners open centered & crisp on Ring 1 (Roots) so all
    // opening skills and labels are immediately legible; Ring 2 & 3 stay visible
    // as you pan or zoom out.
    if (unlockedRings.size > 0 && !unlockedRings.has(2) && !unlockedRings.has(3) && layout.ringBounds[1]) {
      return layout.ringBounds[1];
    }
    if (unlockedRings.has(2) && !unlockedRings.has(3) && layout.ringBounds[1] && layout.ringBounds[2]) {
      const b1 = layout.ringBounds[1];
      const b2 = layout.ringBounds[2];
      return {
        minX: Math.min(b1.minX, b2.minX),
        maxX: Math.max(b1.maxX, b2.maxX),
        minY: Math.min(b1.minY, b2.minY),
        maxY: Math.max(b1.maxY, b2.maxY),
      };
    }
    return layout.worldBounds;
  }

  function computeFitTransform(bounds, paddingPx = 64) {
    const w = root.clientWidth || containerEl.clientWidth;
    const h = root.clientHeight || containerEl.clientHeight;
    if (!w || !h || !bounds) return null;

    const hudRect = hudTop.getBoundingClientRect();
    const topPad = Math.max(64, (hudRect.height || 52) + 24);
    const availW = Math.max(120, w - paddingPx * 2);
    const availH = Math.max(120, h - topPad - paddingPx);
    const bw = Math.max(80, bounds.maxX - bounds.minX);
    const bh = Math.max(80, bounds.maxY - bounds.minY);
    const scale = clamp(Math.min(availW / bw, availH / bh), MIN_ZOOM, 1.35);
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    const viewCenterY = topPad + availH / 2;
    return {
      tx: w / 2 - cx * scale,
      ty: viewCenterY - cy * scale,
      scale,
    };
  }

  function fitBounds(bounds, animate = true, paddingPx = 54) {
    const target = computeFitTransform(bounds, paddingPx);
    if (!target) return false;
    hasFittedOnce = true;
    if (animate) {
      animateCamera(target.tx, target.ty, target.scale, 280);
    } else {
      cancelAnim();
      cam = target;
      applyWorldTransform();
    }
    return true;
  }

  function zoomAroundPoint(factor, clientX, clientY, animate = false) {
    const rect = svg.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const nextScale = clamp(cam.scale * factor, MIN_ZOOM, MAX_ZOOM);
    const ratio = nextScale / cam.scale;
    const nextTx = px - (px - cam.tx) * ratio;
    const nextTy = py - (py - cam.ty) * ratio;
    if (animate) {
      animateCamera(nextTx, nextTy, nextScale, 180);
    } else {
      cancelAnim();
      cam = { tx: nextTx, ty: nextTy, scale: nextScale };
      applyWorldTransform();
    }
  }

  function setRingFilter(nextRing) {
    ringFilter = nextRing;
    focusedDomainId = null;
    updateHudSelection();
    updateIllumination();

    if (!layout) return;
    if (nextRing === "all") {
      fitBounds(layout.worldBounds, true, 52);
    } else if (layout.ringBounds[nextRing]) {
      fitBounds(layout.ringBounds[nextRing], true, 56);
    }
  }

  function focusDomain(domainId) {
    if (!layout || !layout.domainLayouts.has(domainId)) return;
    focusedDomainId = domainId;
    ringFilter = "all";
    updateHudSelection();
    updateIllumination();
    fitBounds(layout.domainLayouts.get(domainId), true, 64);
  }

  function resetView() {
    ringFilter = "all";
    focusedDomainId = null;
    selectedSkillId = null;
    hoveredKey = null;
    hideTooltip();
    updateHudSelection();
    updateIllumination();
    if (layout) fitBounds(layout.worldBounds, true, 52);
  }

  function updateHudSelection() {
    for (const [val, btn] of ringButtons.entries()) {
      btn.classList.toggle("is-active", ringFilter === val && !focusedDomainId);
    }
    const domainBtns = domainBar.querySelectorAll("[data-domain-id]");
    for (const btn of domainBtns) {
      btn.classList.toggle("is-active", btn.getAttribute("data-domain-id") === focusedDomainId);
    }
  }

  function renderDomainQuickBar() {
    domainBar.innerHTML = "";
    if (!layout) return;

    const ordered = [
      ...layout.domainsByRing[1],
      ...layout.domainsByRing[2],
      ...layout.domainsByRing[3],
    ];

    for (const d of ordered) {
      const stats = d.stats || {};
      const total = Number(stats.total) || (currentState?.skills || []).filter((s) => s.domain_id === d.id).length;
      const prof = Number(stats.proficient) || 0;
      const label = d.short_name || d.name || d.id;

      const btn = el("button", {
        type: "button",
        class: `lc-tree-pill-btn${d.unlocked ? "" : " is-locked"}`,
        "data-domain-id": d.id,
        title: `${d.name} (${prof}/${total} proficient)`,
      });
      btn.append(
        el("span", {}, d.unlocked ? label : `🔒 ${label}`),
        el("span", { class: "lc-tree-pill-count" }, `${prof}/${total}`)
      );
      btn.addEventListener("click", () => {
        if (focusedDomainId === d.id) {
          resetView();
        } else {
          focusDomain(d.id);
          cb.onSelectDomain?.(d.id);
        }
      });
      domainBar.appendChild(btn);
    }
    updateHudSelection();
  }

  function renderTreeSvg() {
    guidesLayer.innerHTML = "";
    edgesLayer.innerHTML = "";
    domainsLayer.innerHTML = "";
    nodesLayer.innerHTML = "";
    renderedEdges = [];
    renderedNodes = new Map();
    renderedDomains = new Map();

    if (!layout || layout.domainsById.size === 0) {
      emptyEl.classList.add("is-visible");
      return;
    }
    emptyEl.classList.remove("is-visible");

    // 1. Guides & Ring Labels
    for (const r of [1, 2, 3]) {
      const m = layout.ringMetrics[r];
      if (!m.hasDomains) continue;

      guidesLayer.appendChild(svgEl("circle", { class: "lc-tree-orbit", cx: 0, cy: 0, r: m.medallionR }));
      guidesLayer.appendChild(
        svgEl("circle", {
          class: "lc-tree-orbit lc-tree-orbit--boundary",
          cx: 0,
          cy: 0,
          r: m.skillEndR + 28,
        })
      );
      guidesLayer.appendChild(
        svgEl("text", { class: "lc-tree-ring-label", x: 0, y: -m.labelR }, RING_TITLES[r])
      );

      if (layout.domainsByRing[r].length > 1) {
        for (const d of layout.domainsByRing[r]) {
          const dl = layout.domainLayouts.get(d.id);
          if (!dl) continue;
          const ang = dl.thetaStart;
          guidesLayer.appendChild(
            svgEl("line", {
              class: "lc-tree-sector-divider",
              x1: Math.cos(ang) * (m.medallionR - 18),
              y1: Math.sin(ang) * (m.medallionR - 18),
              x2: Math.cos(ang) * (m.skillEndR + 24),
              y2: Math.sin(ang) * (m.skillEndR + 24),
            })
          );
        }
      }
    }

    // Center RPG Core Crest & spokes to Ring 1
    const coreG = svgEl("g", { class: "lc-tree-core" });
    coreG.append(
      svgEl("circle", { class: "lc-tree-core-ring-outer", cx: 0, cy: 0, r: 62 }),
      svgEl("circle", { class: "lc-tree-core-ring", cx: 0, cy: 0, r: 52 })
    );
    const rpg = currentState?.rpg || {};
    const lvlText = rpg.level ? `LV ${rpg.level}` : "CORE";
    const rankText = rpg.rank_title || "CURRICULUM";
    const xpText = typeof rpg.total_xp === "number" ? `${rpg.total_xp} XP` : "";

    coreG.append(
      svgEl("text", { class: "lc-tree-core-level", x: 0, y: -8 }, lvlText),
      svgEl("text", { class: "lc-tree-core-rank", x: 0, y: 15 }, rankText)
    );
    if (xpText) {
      coreG.appendChild(svgEl("text", { class: "lc-tree-core-xp", x: 0, y: 30 }, xpText));
    }
    for (const d of layout.domainsByRing[1]) {
      const dl = layout.domainLayouts.get(d.id);
      if (!dl) continue;
      const dist = Math.hypot(dl.x, dl.y) || 1;
      coreG.appendChild(
        svgEl("line", {
          class: "lc-tree-core-spoke",
          x1: (dl.x / dist) * 62,
          y1: (dl.y / dist) * 62,
          x2: (dl.x / dist) * (dist - 30),
          y2: (dl.y / dist) * (dist - 30),
        })
      );
    }
    guidesLayer.appendChild(coreG);

    // 2. Prerequisite Edges
    for (const edge of layout.edges) {
      const dStr = buildEdgePath(edge);
      if (!dStr) continue;
      const cls = [
        "lc-edge",
        edge.isCross ? "lc-edge--cross" : "",
        edge.targetLocked ? "lc-edge--locked" : "",
        edge.satisfied ? "lc-edge--satisfied" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const path = svgEl("path", { class: cls, d: dStr });
      edgesLayer.appendChild(path);
      renderedEdges.push({ edge, el: path });
    }

    // 3. Domain Header Medallions
    for (const dLayout of layout.domainLayouts.values()) {
      const d = dLayout.domain;
      const g = svgEl("g", {
        class: `lc-domain-medallion ${d.unlocked ? "lc-domain-medallion--unlocked" : "lc-domain-medallion--locked"}`,
        transform: `translate(${dLayout.x.toFixed(1)} ${dLayout.y.toFixed(1)})`,
        tabindex: "0",
        role: "button",
        "aria-label": `${d.name}, ${d.unlocked ? "unlocked" : "locked"}`,
      });

      const halfW = MEDALLION_W / 2;
      const halfH = MEDALLION_H / 2;
      g.appendChild(
        svgEl("rect", {
          class: "lc-domain-bg",
          x: -halfW,
          y: -halfH,
          width: MEDALLION_W,
          height: MEDALLION_H,
          rx: 8,
        })
      );

      // Domain icon on left
      const iconG = svgEl("g", {
        class: "lc-domain-icon",
        transform: `translate(${-halfW + 10} -12) scale(0.92)`,
      });
      for (const p of getDomainIconPaths(d.icon)) {
        iconG.appendChild(
          svgEl("path", {
            d: p,
            fill: "none",
            stroke: "currentColor",
            "stroke-width": 1.9,
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
        );
      }
      g.appendChild(iconG);

      // Title & Stats
      const label = d.short_name || d.name || d.id;
      const stats = d.stats || {};
      const total = Number(stats.total) || 0;
      const prof = Number(stats.proficient) || 0;
      const mastered = Number(stats.mastered) || 0;
      const pct = total > 0 ? clamp(prof / total, 0, 1) : 0;

      g.appendChild(
        svgEl("text", { class: "lc-domain-title", x: -halfW + 38, y: -3 }, label.slice(0, 16))
      );
      const metaLabel = d.unlocked
        ? `${prof}/${total}${mastered > 0 ? ` · ${mastered}★` : ""}`
        : "LOCKED";
      g.appendChild(svgEl("text", { class: "lc-domain-meta", x: -halfW + 38, y: 13 }, metaLabel));

      // Progress bar along bottom of medallion
      const barW = MEDALLION_W - 20;
      g.appendChild(
        svgEl("rect", {
          class: "lc-domain-progress-track",
          x: -halfW + 10,
          y: halfH - 6,
          width: barW,
          height: 3,
          rx: 1.5,
        })
      );
      if (pct > 0) {
        g.appendChild(
          svgEl("rect", {
            class: "lc-domain-progress-fill",
            x: -halfW + 10,
            y: halfH - 6,
            width: Math.max(4, barW * pct),
            height: 3,
            rx: 1.5,
          })
        );
      }

      // Subtle Placement Quiz trigger when unlocked & quiz exists
      if (d.unlocked && d.has_quiz) {
        const isPending = Boolean(d.pending_quiz_submission_id);
        const quizBtn = svgEl("g", {
          class: `lc-domain-quiz-btn${isPending ? " lc-domain-quiz-btn--pending" : ""}`,
          transform: `translate(${halfW - 28} 10)`,
          role: "button",
          "aria-label": isPending ? `Quiz pending review for ${d.name}` : `Take placement quiz for ${d.name}`,
        });
        quizBtn.append(
          svgEl("rect", { class: "lc-domain-quiz-pill", x: -22, y: -9, width: 44, height: 18, rx: 9 }),
          svgEl("text", { class: "lc-domain-quiz-text", x: 0, y: 0 }, isPending ? "PEND" : "QUIZ")
        );
        quizBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
        quizBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (Date.now() < suppressClickUntil) return;
          cb.onTakeQuiz?.(d.id);
        });
        g.appendChild(quizBtn);
      }

      // Medallion interactions
      const key = `domain:${d.id}`;
      g.addEventListener("pointerenter", (e) => {
        if (e.pointerType === "mouse") {
          hoveredKey = key;
          updateIllumination();
          showDomainTooltip(dLayout, e);
        }
      });
      g.addEventListener("pointerleave", (e) => {
        if (e.pointerType === "mouse" && hoveredKey === key) {
          hoveredKey = null;
          updateIllumination();
          scheduleHideTooltip();
        }
      });
      g.addEventListener("click", (e) => {
        e.stopPropagation();
        if (Date.now() < suppressClickUntil) return;
        focusDomain(d.id);
        cb.onSelectDomain?.(d.id);
      });
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          focusDomain(d.id);
          cb.onSelectDomain?.(d.id);
        }
      });

      domainsLayer.appendChild(g);
      renderedDomains.set(d.id, { layout: dLayout, el: g });
    }

    // 4. Skill Nodes
    const circ = 2 * Math.PI * NODE_R;
    for (const sLayout of layout.skillLayouts.values()) {
      const s = sLayout.skill;
      const lvl = s.effective_level;
      const ach = s.achieved_level;

      let stateClass = "lc-node--locked";
      if (s.status === "locked_suspended") {
        stateClass = "lc-node--suspended";
      } else if (s.status === "unlocked" || s.status === "mastered") {
        if (lvl >= 4.0) stateClass = "lc-node--mastered";
        else if (lvl >= 3.0) stateClass = "lc-node--proficient";
        else if (lvl > 0) stateClass = "lc-node--progress";
        else stateClass = "lc-node--available";
      }

      const classes = [
        "lc-node",
        stateClass,
        s.is_active ? "lc-node--active" : "",
        s.pending_peer_endorsement ? "lc-node--pending-peer" : "",
      ]
        .filter(Boolean)
        .join(" ");

      const g = svgEl("g", {
        class: classes,
        transform: `translate(${sLayout.x.toFixed(1)} ${sLayout.y.toFixed(1)})`,
        tabindex: "0",
        role: "button",
        "aria-label": buildSkillAriaLabel(s),
      });

      // Invisible >= 68px diameter touch target
      g.appendChild(svgEl("circle", { class: "lc-node-hit", r: HIT_R }));
      g.appendChild(svgEl("circle", { class: "lc-node-hover-halo", r: NODE_R + 7 }));

      // Active / Working On beacon
      if (s.is_active) {
        g.appendChild(svgEl("circle", { class: "lc-node-active-ring", r: NODE_R + 5.5 }));
      }

      // Proficient / Mastered outer rings
      if (stateClass === "lc-node--proficient") {
        g.appendChild(svgEl("circle", { class: "lc-node-outer-ring", r: NODE_R + 3.5 }));
      } else if (stateClass === "lc-node--mastered") {
        g.appendChild(svgEl("circle", { class: "lc-node-master-ring", r: NODE_R + 4.5 }));
      }

      // Main disc
      g.appendChild(svgEl("circle", { class: "lc-node-disc", r: NODE_R }));

      // Radial progress arc for In Progress (0.5 - 2.5)
      if (stateClass === "lc-node--progress") {
        const ratio = clamp(lvl / 4.0, 0.05, 1);
        g.appendChild(
          svgEl("circle", {
            class: "lc-node-progress-arc",
            r: NODE_R,
            transform: "rotate(-90)",
            "stroke-dasharray": `${(circ * ratio).toFixed(2)} ${circ.toFixed(2)}`,
          })
        );
      }

      // Inner emblem or numeric level
      if (stateClass === "lc-node--locked") {
        g.appendChild(
          svgEl("path", {
            class: "lc-node-glyph",
            d: "M -4 -1 V -4 A 4 4 0 0 1 4 -4 V -1 M -6 -1 H 6 V 7 H -6 Z",
          })
        );
      } else if (stateClass === "lc-node--available") {
        g.appendChild(
          svgEl("path", {
            class: "lc-node-glyph",
            d: "M 0 -6 L 4.5 0 L 0 6 L -4.5 0 Z",
          })
        );
      } else if (stateClass === "lc-node--suspended") {
        g.appendChild(svgEl("text", { class: "lc-node-level-text", x: 0, y: 0 }, formatLevel(ach)));
        // Pause emblem at bottom-right
        g.appendChild(svgEl("circle", { class: "lc-node-pause-badge", cx: 16, cy: 15, r: 7 }));
        g.appendChild(
          svgEl("path", {
            d: "M 14.2 12 V 18 M 17.8 12 V 18",
            stroke: "var(--bg-canvas)",
            "stroke-width": 1.8,
            "stroke-linecap": "round",
          })
        );
      } else {
        g.appendChild(svgEl("text", { class: "lc-node-level-text", x: 0, y: 0 }, formatLevel(lvl)));
      }

      // Mastered 4.0 top crown star
      if (stateClass === "lc-node--mastered") {
        g.appendChild(
          svgEl("path", {
            class: "lc-node-master-star",
            d: "M 0 -31 L 2.2 -25.8 L 7.5 -25 L 3.4 -21.4 L 4.5 -16 L 0 -18.8 L -4.5 -16 L -3.4 -21.4 L -7.5 -25 L -2.2 -25.8 Z",
          })
        );
      }

      // Active pin dot at top-right
      if (s.is_active) {
        g.appendChild(svgEl("circle", { class: "lc-node-active-pin", cx: 17, cy: -16, r: 5 }));
      }

      // Pending Peer 1/2 half-filled pip at top-left
      if (s.pending_peer_endorsement) {
        g.appendChild(svgEl("circle", { class: "lc-node-peer-pip-bg", cx: -17, cy: -16, r: 6 }));
        g.appendChild(
          svgEl("path", {
            class: "lc-node-peer-pip-half",
            d: "M -17 -22 A 6 6 0 0 1 -17 -10 Z",
          })
        );
      }

      // Skill Label
      const lines = wrapLabelLines(s.name, 15);
      const labelEl = svgEl("text", { class: "lc-node-label", x: 0, y: NODE_R + 15 });
      lines.forEach((line, idx) => {
        labelEl.appendChild(
          svgEl("tspan", { x: 0, dy: idx === 0 ? 0 : 13 }, line)
        );
      });
      g.appendChild(labelEl);

      // Node Interactions
      const key = `skill:${s.id}`;
      g.addEventListener("pointerenter", (e) => {
        if (e.pointerType === "mouse") {
          hoveredKey = key;
          updateIllumination();
          showSkillTooltip(sLayout, e);
        }
      });
      g.addEventListener("pointerleave", (e) => {
        if (e.pointerType === "mouse" && hoveredKey === key) {
          hoveredKey = null;
          updateIllumination();
          scheduleHideTooltip();
        }
      });
      g.addEventListener("click", (e) => {
        e.stopPropagation();
        if (Date.now() < suppressClickUntil) return;
        selectedSkillId = s.id;
        updateIllumination();
        cb.onSelectSkill?.(s.id);
      });
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectedSkillId = s.id;
          updateIllumination();
          cb.onSelectSkill?.(s.id);
        }
      });

      nodesLayer.appendChild(g);
      renderedNodes.set(s.id, { layout: sLayout, el: g });
    }

    updateIllumination();
  }

  function buildSkillAriaLabel(s) {
    if (s.status === "locked_suspended") {
      return `${s.name}: Paused at level ${formatLevel(s.achieved_level)}, re-verify prerequisite`;
    }
    if (s.status === "locked") {
      return `${s.name}: Locked`;
    }
    const levelDesc = s.effective_level >= 4.0 ? "Mastered 4.0 Peer Mentor" : `Level ${formatLevel(s.effective_level)}`;
    return `${s.name}: ${levelDesc}${s.is_active ? ", Working On" : ""}`;
  }

  function updateIllumination() {
    if (!layout) return;

    const focusKey = hoveredKey || (selectedSkillId ? `skill:${selectedSkillId}` : null);
    let upSet = null;
    let downSet = null;

    if (focusKey) {
      upSet = collectReachable(focusKey, layout.upstreamMap);
      downSet = collectReachable(focusKey, layout.downstreamMap);
    }

    const domainMatchesFilter = (dLayout) => {
      if (focusedDomainId) return dLayout.domain.id === focusedDomainId;
      if (ringFilter !== "all") return dLayout.ring === ringFilter;
      return true;
    };

    // Update Nodes
    for (const [skillId, item] of renderedNodes.entries()) {
      const key = `skill:${skillId}`;
      const isSelected = skillId === selectedSkillId;
      const inFocusWeb = focusKey ? key === focusKey || upSet.has(key) || downSet.has(key) : false;
      const passesFilter = domainMatchesFilter(layout.domainLayouts.get(item.layout.domain.id));

      item.el.classList.toggle("lc-node--selected", isSelected);
      item.el.classList.toggle("lc-node--highlighted", Boolean(focusKey && inFocusWeb && !isSelected));
      item.el.classList.toggle("lc-node--dimmed", Boolean((focusKey && !inFocusWeb) || (!focusKey && !passesFilter)));
    }

    // Update Domain Medallions
    for (const [domainId, item] of renderedDomains.entries()) {
      const key = `domain:${domainId}`;
      const isFocused = domainId === focusedDomainId;
      const inFocusWeb = focusKey ? key === focusKey || upSet.has(key) || downSet.has(key) : false;
      const passesFilter = domainMatchesFilter(item.layout);

      item.el.classList.toggle("lc-domain-medallion--focused", isFocused);
      item.el.classList.toggle("lc-domain-medallion--dimmed", Boolean((focusKey && !inFocusWeb) || (!focusKey && !passesFilter)));
    }

    // Update Edges
    for (const item of renderedEdges) {
      const { fromKey, toKey, satisfied } = item.edge;
      let isUp = false;
      let isDown = false;

      if (focusKey) {
        const toInUp = toKey === focusKey || upSet.has(toKey);
        const fromInUp = fromKey === focusKey || upSet.has(fromKey);
        isUp = toInUp && fromInUp;

        const fromInDown = fromKey === focusKey || downSet.has(fromKey);
        const toInDown = toKey === focusKey || downSet.has(toKey);
        isDown = fromInDown && toInDown && !isUp;
      }

      item.el.classList.toggle("lc-edge--upstream", isUp && satisfied);
      item.el.classList.toggle("lc-edge--upstream-unmet", isUp && !satisfied);
      item.el.classList.toggle("lc-edge--downstream", isDown);
      item.el.classList.toggle("lc-edge--dimmed", Boolean(focusKey && !isUp && !isDown));
    }
  }

  function scheduleHideTooltip() {
    if (hoverHideTimer) clearTimeout(hoverHideTimer);
    hoverHideTimer = setTimeout(() => {
      hideTooltip();
    }, 130);
  }

  function hideTooltip() {
    if (hoverHideTimer) {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = null;
    }
    tooltipEl.classList.remove("is-visible");
  }

  function positionTooltipNearEvent(clientX, clientY) {
    const rect = root.getBoundingClientRect();
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    const tipW = tooltipEl.offsetWidth || 276;
    const tipH = tooltipEl.offsetHeight || 150;

    let left = relX + 18;
    if (left + tipW > rect.width - 12) {
      left = relX - tipW - 18;
    }
    left = clamp(left, 12, Math.max(12, rect.width - tipW - 12));

    let top = relY - 24;
    if (top + tipH > rect.height - 12) {
      top = rect.height - tipH - 12;
    }
    top = clamp(top, 64, Math.max(64, rect.height - tipH - 12));

    tooltipEl.style.left = `${Math.round(left)}px`;
    tooltipEl.style.top = `${Math.round(top)}px`;
  }

  function showSkillTooltip(sLayout, event) {
    if (hoverHideTimer) {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = null;
    }
    const s = sLayout.skill;
    const d = sLayout.domain;
    tooltipEl.innerHTML = "";

    tooltipEl.appendChild(el("div", { class: "lc-tree-tooltip-domain" }, d.name));
    tooltipEl.appendChild(el("div", { class: "lc-tree-tooltip-title" }, s.name));

    let statusText = "Locked";
    let statusClass = "lc-tree-tooltip-status";
    if (s.status === "locked_suspended") {
      statusText = `Paused at Level ${formatLevel(s.achieved_level)} — re-verify prerequisite`;
      statusClass += " lc-tree-tooltip-status--suspended";
    } else if (s.status === "unlocked" || s.status === "mastered") {
      if (s.effective_level >= 4.0) {
        statusText = "Mastered · 4.0 (Peer Mentor)";
        statusClass += " lc-tree-tooltip-status--mastered";
      } else if (s.effective_level >= 3.0) {
        statusText = `Proficient · ${formatLevel(s.effective_level)}`;
        statusClass += " lc-tree-tooltip-status--mastered";
      } else if (s.effective_level > 0) {
        statusText = `In Progress · ${formatLevel(s.effective_level)}`;
      } else {
        statusText = "Available · 0.0";
      }
    }
    tooltipEl.appendChild(el("div", { class: statusClass }, statusText));

    if (s.summary) {
      tooltipEl.appendChild(el("p", { class: "lc-tree-tooltip-summary" }, s.summary));
    }

    if (Array.isArray(s.unmet_requirements) && s.unmet_requirements.length > 0) {
      const reqList = el("ul", { class: "lc-tree-tooltip-reqs" });
      for (const req of s.unmet_requirements.slice(0, 3)) {
        reqList.appendChild(el("li", {}, req));
      }
      tooltipEl.appendChild(reqList);
    }

    if (s.pending_peer_endorsement) {
      const p = s.pending_peer_endorsement;
      tooltipEl.appendChild(
        el(
          "div",
          { class: "lc-tree-tooltip-peer" },
          `${p.count}/${p.required} Level 4 peer sign-offs toward ${formatLevel(p.target_level)}`
        )
      );
    }

    const actions = el("div", { class: "lc-tree-tooltip-actions" });
    if (s.status !== "locked" && cb.onToggleActive) {
      const pinBtn = el(
        "button",
        {
          type: "button",
          class: `lc-tree-tooltip-btn${s.is_active ? " is-active" : ""}`,
        },
        s.is_active ? "★ Working On" : "☆ Pin Active"
      );
      pinBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        cb.onToggleActive(s.id);
      });
      actions.appendChild(pinBtn);
    }
    actions.appendChild(el("span", { class: "lc-tree-tooltip-hint" }, "Click for scale & sign-off"));
    tooltipEl.appendChild(actions);

    tooltipEl.classList.add("is-visible");
    positionTooltipNearEvent(event.clientX, event.clientY);
  }

  function showDomainTooltip(dLayout, event) {
    if (hoverHideTimer) {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = null;
    }
    const d = dLayout.domain;
    tooltipEl.innerHTML = "";
    tooltipEl.appendChild(el("div", { class: "lc-tree-tooltip-domain" }, `Ring ${d.ring} Domain`));
    tooltipEl.appendChild(el("div", { class: "lc-tree-tooltip-title" }, d.name));

    const stats = d.stats || {};
    const statusText = d.unlocked
      ? `${stats.proficient || 0}/${stats.total || 0} Proficient · ${stats.mastered || 0} Mastered`
      : "Locked Domain";
    tooltipEl.appendChild(el("div", { class: "lc-tree-tooltip-status" }, statusText));

    if (d.description) {
      tooltipEl.appendChild(el("p", { class: "lc-tree-tooltip-summary" }, d.description));
    }
    if (!d.unlocked && Array.isArray(d.unmet_requirements) && d.unmet_requirements.length > 0) {
      const reqList = el("ul", { class: "lc-tree-tooltip-reqs" });
      for (const req of d.unmet_requirements.slice(0, 3)) {
        reqList.appendChild(el("li", {}, req));
      }
      tooltipEl.appendChild(reqList);
    }
    tooltipEl.appendChild(el("span", { class: "lc-tree-tooltip-hint" }, "Click to focus domain"));

    tooltipEl.classList.add("is-visible");
    positionTooltipNearEvent(event.clientX, event.clientY);
  }

  // =========================================================================
  // Event Listeners (Pan, Pinch-Zoom, Wheel, Toolbar, Resize)
  // =========================================================================

  function onPointerDown(e) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (e.target.closest(".lc-tree-hud-top, .lc-tree-hud-zoom, .lc-tree-tooltip, .lc-tree-legend")) {
      return;
    }
    legendEl.classList.remove("is-visible");
    btnLegend.classList.remove("is-active");
    hideTooltip();

    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startTx: cam.tx,
        startTy: cam.ty,
        moved: false,
      };
      pinchState = null;
    } else if (activePointers.size === 2) {
      const pts = Array.from(activePointers.values());
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      pinchState = {
        startDist: Math.hypot(dx, dy) || 1,
        startScale: cam.scale,
        lastMidX: (pts[0].x + pts[1].x) / 2,
        lastMidY: (pts[0].y + pts[1].y) / 2,
      };
      dragState = null;
      suppressClickUntil = Date.now() + 260;
    }
  }

  function onPointerMove(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pinchState && activePointers.size >= 2) {
      cancelAnim();
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const rect = svg.getBoundingClientRect();
      const localMidX = midX - rect.left;
      const localMidY = midY - rect.top;

      // Apply pan from midpoint shift
      cam.tx += midX - pinchState.lastMidX;
      cam.ty += midY - pinchState.lastMidY;
      pinchState.lastMidX = midX;
      pinchState.lastMidY = midY;

      // Apply zoom around midpoint
      const targetScale = clamp(pinchState.startScale * (dist / pinchState.startDist), MIN_ZOOM, MAX_ZOOM);
      const ratio = targetScale / cam.scale;
      cam.tx = localMidX - (localMidX - cam.tx) * ratio;
      cam.ty = localMidY - (localMidY - cam.ty) * ratio;
      cam.scale = targetScale;

      applyWorldTransform();
      suppressClickUntil = Date.now() + 260;
      return;
    }

    if (dragState && dragState.pointerId === e.pointerId) {
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        dragState.moved = true;
        svg.classList.add("is-panning");
        cancelAnim();
      }
      if (dragState.moved) {
        cam.tx = dragState.startTx + dx;
        cam.ty = dragState.startTy + dy;
        applyWorldTransform();
        suppressClickUntil = Date.now() + 220;
      }
    }
  }

  function onPointerUp(e) {
    activePointers.delete(e.pointerId);
    if (dragState && dragState.pointerId === e.pointerId) {
      svg.classList.remove("is-panning");
      dragState = null;
    }
    if (activePointers.size < 2) {
      pinchState = null;
    }
  }

  function onWheel(e) {
    e.preventDefault();
    hideTooltip();
    const zoomSpeed = e.ctrlKey ? 0.012 : 0.0022;
    const factor = Math.exp(-e.deltaY * zoomSpeed);
    zoomAroundPoint(factor, e.clientX, e.clientY, false);
  }

  function onSvgClick(e) {
    if (Date.now() < suppressClickUntil) return;
    if (e.target === svg) {
      if (selectedSkillId) {
        selectedSkillId = null;
        updateIllumination();
      }
      hideTooltip();
    }
  }

  function onSvgDblClick(e) {
    if (e.target === svg) {
      resetView();
    }
  }

  function onKeyDown(e) {
    if (e.key === "Escape") {
      legendEl.classList.remove("is-visible");
      btnLegend.classList.remove("is-active");
      hideTooltip();
      if (selectedSkillId || focusedDomainId) {
        selectedSkillId = null;
        focusedDomainId = null;
        updateHudSelection();
        updateIllumination();
      }
    }
  }

  function onZoomInClick() {
    const rect = svg.getBoundingClientRect();
    zoomAroundPoint(1.28, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
  }

  function onZoomOutClick() {
    const rect = svg.getBoundingClientRect();
    zoomAroundPoint(1 / 1.28, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
  }

  function onFitClick() {
    resetView();
  }

  function onLegendClick() {
    const open = legendEl.classList.toggle("is-visible");
    btnLegend.classList.toggle("is-active", open);
  }

  svg.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  svg.addEventListener("wheel", onWheel, { passive: false });
  svg.addEventListener("click", onSvgClick);
  svg.addEventListener("dblclick", onSvgDblClick);
  root.addEventListener("keydown", onKeyDown);

  btnZoomIn.addEventListener("click", onZoomInClick);
  btnZoomOut.addEventListener("click", onZoomOutClick);
  btnFit.addEventListener("click", onFitClick);
  btnLegend.addEventListener("click", onLegendClick);

  let resizeObserver = null;
  let lastViewportSize = { w: containerEl.clientWidth, h: containerEl.clientHeight };

  function handleResize() {
    if (destroyed || !layout) return;
    const w = root.clientWidth || containerEl.clientWidth;
    const h = root.clientHeight || containerEl.clientHeight;
    if (w <= 0 || h <= 0) return;

    if (!hasFittedOnce || (lastViewportSize.w === 0 && w > 0)) {
      fitBounds(
        focusedDomainId && layout.domainLayouts.has(focusedDomainId)
          ? layout.domainLayouts.get(focusedDomainId)
          : ringFilter !== "all" && layout.ringBounds[ringFilter]
            ? layout.ringBounds[ringFilter]
            : getInitialFocusBounds(),
        false,
        44
      );
    } else if (lastViewportSize.w !== w || lastViewportSize.h !== h) {
      // Keep center steady on viewport resize
      cam.tx += (w - lastViewportSize.w) / 2;
      cam.ty += (h - lastViewportSize.h) / 2;
      applyWorldTransform();
    }
    lastViewportSize = { w, h };
  }

  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(root);
    resizeObserver.observe(containerEl);
  }
  window.addEventListener("resize", handleResize);

  // =========================================================================
  // Public Controller API
  // =========================================================================

  function update(state, opts = {}) {
    if (destroyed) return;
    currentState = state || {};
    layout = computeConstellationLayout(currentState);

    if (opts && opts.selectedSkillId !== undefined) {
      selectedSkillId = opts.selectedSkillId;
    }
    if (opts && opts.ringFilter !== undefined) {
      ringFilter = opts.ringFilter;
    }
    if (opts && opts.focusDomainId !== undefined) {
      focusedDomainId = opts.focusDomainId;
    }

    renderDomainQuickBar();
    renderTreeSvg();

    const shouldFit = !hasFittedOnce || (opts && opts.resetView);
    if (shouldFit) {
      if (focusedDomainId && layout.domainLayouts.has(focusedDomainId)) {
        fitBounds(layout.domainLayouts.get(focusedDomainId), false, 56);
      } else if (ringFilter !== "all" && layout.ringBounds[ringFilter]) {
        fitBounds(layout.ringBounds[ringFilter], false, 48);
      } else {
        fitBounds(getInitialFocusBounds(), false, 44);
      }
    } else if (opts && opts.focusDomainId && layout.domainLayouts.has(opts.focusDomainId)) {
      fitBounds(layout.domainLayouts.get(opts.focusDomainId), true, 56);
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelAnim();
    if (hoverHideTimer) clearTimeout(hoverHideTimer);
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    svg.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    svg.removeEventListener("wheel", onWheel);
    svg.removeEventListener("click", onSvgClick);
    svg.removeEventListener("dblclick", onSvgDblClick);
    root.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("resize", handleResize);
    btnZoomIn.removeEventListener("click", onZoomInClick);
    btnZoomOut.removeEventListener("click", onZoomOutClick);
    btnFit.removeEventListener("click", onFitClick);
    btnLegend.removeEventListener("click", onLegendClick);
    activePointers.clear();
    containerEl.innerHTML = "";
  }

  return {
    update,
    focusDomain,
    resetView,
    destroy,
  };
}
