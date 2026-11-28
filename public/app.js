import {
  CANONICAL_THEME_ID,
  DEFAULT_ACCENT_HEX,
  THEME_CACHE_KEY,
  applyThemeAndAccent,
  discoverAndLoadThemes,
  getActiveThemeDef,
  getEffectiveThemeAccent,
  getEffectiveThemeMode,
  getThemeAccents,
} from "./theme-engine.js?v=16";
import { createSkillTree } from "./tree.js?v=16";
import { printProficiencyScale } from "./print.js?v=16";
import { createBadgeSvg, formatBadgeTitle } from "./badges.js?v=16";

const LEVELS_ALL = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0];
const QUIZ_LEVELS = [0.0, 0.5, 1.0, 1.5, 2.0];
const SKILL_XP_BY_LEVEL = {
  "0.0": 0,
  "0.5": 15,
  "1.0": 30,
  "1.5": 50,
  "2.0": 75,
  "2.5": 105,
  "3.0": 150,
  "3.5": 200,
  "4.0": 275,
};

const HALF_STEP_GUIDE = [
  ["4.0", "Independently meets 4.0 advanced transfer, synthesis, or mentoring criteria (unlocks peer-mentor authority up to 3.0)."],
  ["3.5", "Independently meets all 3.0 criteria + partial success on 4.0 criteria."],
  ["3.0", "Independently meets all 3.0 target criteria with no major errors or omissions (self-chosen checklists/tools allowed)."],
  ["2.5", "Independently meets all 2.0 criteria + partial success on 3.0 (some 3.0 bullets met, minor prompting, or a safety/major error requiring safe re-practice before 3.0)."],
  ["2.0", "Independently meets all 2.0 foundational criteria (Pre-Flight Ready)."],
  ["1.5", "Independently meets some (not all) 2.0 criteria."],
  ["1.0", "With coaching, succeeds on 2.0 foundations and/or completes 3.0 steps with step-by-step guidance."],
  ["0.5", "With coaching, recognizes or completes some 2.0 basics (building initial vocabulary/rules)."],
  ["0.0", "Not started yet, or no success yet even with coaching."],
];

const RESOURCE_MODALITY_LABELS = {
  book: "Book",
  video: "Video",
  guide: "Guide",
  interactive: "Interactive",
};

const appState = {
  user: null,
  profiles: [],
  needsSetup: false,
  view: "loading", // loading | setup | login | home | tree | admin
  adminTab: "placements",
  inspectingLearnerId: null,
  learnerState: null,
  adminUsers: [],
  treeController: null,
  activePinHandler: null,
  themeSettings: {
    themeId: CANONICAL_THEME_ID,
    theme: "dark",
    accentColor: DEFAULT_ACCENT_HEX,
  },
  auditFilters: {
    approver_id: "",
    learner_id: "",
    skill_id: "",
    include_revoked: true,
  },
  rollbackPreview: null,
  syncReport: null,
  syncResolutions: {},
  curriculumData: null,
  syncSources: [],
};

// ============================================================================
// DOM & Formatting Helpers
// ============================================================================

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs || {})) {
    if (val === undefined || val === null || val === false) continue;
    if (key === "class" || key === "className") {
      node.className = String(val);
    } else if (key === "text") {
      node.textContent = String(val);
    } else if (key === "style" && typeof val === "object") {
      Object.assign(node.style, val);
    } else if (key.startsWith("on") && typeof val === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (val === true) {
      node.setAttribute(key, "");
    } else {
      node.setAttribute(key, String(val));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === undefined || child === null || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

function clear(node) {
  if (node) node.replaceChildren();
  return node;
}

function formatLevel(val) {
  const num = Number(val || 0);
  return Number.isFinite(num) ? num.toFixed(1) : "0.0";
}

function formatDate(isoStr) {
  if (!isoStr) return "—";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function clampQuizLevel(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return 0.0;
  const clamped = Math.min(2.0, Math.max(0.0, num));
  return Math.round(clamped * 2) / 2;
}

function xpForLevel(level) {
  const key = formatLevel(level);
  return SKILL_XP_BY_LEVEL[key] || 0;
}

function isSafeHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  return /^https:\/\/\S+$/i.test(trimmed);
}

function formatModalityLabel(type) {
  const key = String(type || "").toLowerCase();
  return RESOURCE_MODALITY_LABELS[key] || "Resource";
}

function formatAgeBand(band) {
  if (!band) return "";
  const str = String(band).trim();
  if (str === "all-ages") return "All ages";
  if (str === "8-12") return "Ages 8–12";
  if (str === "12-18") return "Ages 12–18";
  return str;
}

function formatCoversLevels(levels) {
  if (!Array.isArray(levels) || levels.length === 0) return "";
  const cleaned = levels
    .map((l) => String(l).trim())
    .filter(Boolean)
    .sort((a, b) => Number(a) - Number(b));
  if (cleaned.length === 0) return "";
  if (cleaned.length === 1) return `Level ${cleaned[0]}`;
  const isContiguous =
    (cleaned.length === 2 && Number(cleaned[1]) - Number(cleaned[0]) <= 1.0) ||
    (cleaned.length === 3 && cleaned[0] === "2.0" && cleaned[1] === "3.0" && cleaned[2] === "4.0");
  return isContiguous ? `${cleaned[0]}–${cleaned[cleaned.length - 1]}` : cleaned.join(", ");
}

function getQuestionOptionKey(opt, origIdx) {
  if (opt && opt.id != null && String(opt.id) !== "") {
    return String(opt.id);
  }
  return String(origIdx);
}

function shuffleQuestionOptions(options) {
  const list = Array.isArray(options)
    ? options.map((opt, origIdx) => ({
        ...(opt && typeof opt === "object" ? opt : { label: String(opt || "") }),
        _optKey: getQuestionOptionKey(opt, origIdx),
      }))
    : [];
  const regular = list.filter((opt) => opt.is_unsure !== true);
  const unsure = list.filter((opt) => opt.is_unsure === true);
  for (let i = regular.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = regular[i];
    regular[i] = regular[j];
    regular[j] = tmp;
  }
  return [...regular, ...unsure];
}

function scoreSkillCheck(questions, selectedOptionByQId) {
  const list = Array.isArray(questions) ? questions : [];
  const total = list.length;
  let correct = 0;
  let safetyReviewRequired = false;

  const items = list.map((q) => {
    const chosenId = selectedOptionByQId.get(q.id);
    const opts = Array.isArray(q.options) ? q.options : [];
    const chosenOpt =
      chosenId != null
        ? opts.find((o, origIdx) => o && getQuestionOptionKey(o, origIdx) === String(chosenId)) || null
        : null;
    const correctOpt = opts.find((o) => o && o.correct === true) || null;
    const isCorrect = Boolean(chosenOpt && chosenOpt.correct === true);
    const isUnsure = Boolean(!chosenOpt || chosenOpt.is_unsure === true);
    if (isCorrect) {
      correct += 1;
    } else if (q.critical_safety === true) {
      safetyReviewRequired = true;
    }
    return {
      question: q,
      chosenOpt,
      correctOpt,
      isCorrect,
      isUnsure,
      criticalSafetyMissed: !isCorrect && q.critical_safety === true,
    };
  });

  let proposed = 0.0;
  if (total === 3) {
    proposed = [0.0, 0.5, 1.5, 2.0][correct] ?? 0.0;
  } else if (total === 4) {
    proposed = [0.0, 0.5, 1.0, 1.5, 2.0][correct] ?? 0.0;
  } else if (total > 0) {
    proposed = Math.min(2.0, Math.round((correct / total) * 4) / 2);
  }

  if (safetyReviewRequired) {
    proposed = Math.min(proposed, 1.0);
  }
  proposed = clampQuizLevel(proposed);

  return {
    correct,
    total,
    score: `${correct}/${total}`,
    proposed_level: proposed,
    safety_review_required: safetyReviewRequired,
    items,
  };
}

async function getGuideProfiles() {
  const byId = new Map();
  const addAdmin = (u) => {
    if (u && u.role === "admin" && u.id != null) {
      byId.set(Number(u.id), { id: Number(u.id), name: u.name || `Guide #${u.id}`, role: "admin" });
    }
  };
  (appState.profiles || []).forEach(addAdmin);
  const bySkill = (appState.learnerState && appState.learnerState.eligible_approvers_by_skill) || {};
  Object.values(bySkill).forEach((arr) => {
    if (Array.isArray(arr)) arr.forEach(addAdmin);
  });
  if (byId.size === 0) {
    try {
      const bs = await apiFetch("/api/auth/bootstrap-status");
      if (Array.isArray(bs.profiles)) {
        appState.profiles = bs.profiles;
        bs.profiles.forEach(addAdmin);
      }
    } catch {
      // ignore
    }
  }
  return Array.from(byId.values());
}

function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const banner = el("div", {
    class: `toast-banner${type === "error" ? " error" : ""}`,
    text: message,
  });
  container.appendChild(banner);
  setTimeout(() => {
    banner.remove();
  }, 4200);
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function isViewingOwnLearnerState() {
  return Boolean(
    appState.user &&
      appState.learnerState &&
      appState.learnerState.learner &&
      Number(appState.user.id) === Number(appState.learnerState.learner.id)
  );
}

function badgeKeyFor(b) {
  if (!b) return "";
  return `${b.kind || "skill"}:${b.id || ""}:${b.tier || "solid"}`;
}

async function acknowledgeCelebrations(scope, sourceSkillIds = null) {
  if (!isViewingOwnLearnerState()) return;
  const body = { scope };
  if (Array.isArray(sourceSkillIds) && sourceSkillIds.length > 0) {
    body.source_skill_ids = sourceSkillIds;
  }
  try {
    const res = await apiFetch("/api/me/celebrations/ack", {
      method: "POST",
      body,
    });
    if (res && res.celebrations && appState.learnerState) {
      appState.learnerState.celebrations = res.celebrations;
    }
  } catch {
    // Non-fatal if offline or transient
  }
}

function showShineToast(badgeObj, headline, subline = "") {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const tier = badgeObj?.kind === "domain" ? "domain" : badgeObj?.tier || "solid";
  const banner = el(
    "div",
    {
      class: `toast-banner toast-banner--shine toast-banner--shine-${tier}`,
    },
    [
      badgeObj
        ? el("span", { class: "toast-shine-badge" }, [
            createBadgeSvg(badgeObj, { size: badgeObj.kind === "domain" ? 40 : 36 }),
          ])
        : null,
      el("div", { class: "toast-shine-copy" }, [
        el("strong", { text: headline }),
        subline ? el("span", { class: "muted-copy", text: subline }) : null,
      ]),
    ]
  );
  container.appendChild(banner);
  setTimeout(() => {
    banner.classList.add("is-fading");
    setTimeout(() => banner.remove(), 260);
  }, 4400);
}

function maybePlayMapCelebration(sourceSkillIds = null, replayMap = null) {
  if (!appState.treeController || !appState.learnerState) return;
  const state = appState.learnerState;
  const payload =
    replayMap ||
    (isViewingOwnLearnerState() && state.celebrations?.pending_map?.has_any
      ? state.celebrations.pending_map
      : null);
  if (!payload || !payload.has_any) return;

  const mergedPayload = {
    ...payload,
    source_skill_ids: Array.isArray(sourceSkillIds) && sourceSkillIds.length > 0
      ? Array.from(new Set([...sourceSkillIds, ...(payload.source_skill_ids || [])]))
      : payload.source_skill_ids || [],
  };

  if (!replayMap && state.celebrations?.pending_map) {
    state.celebrations.pending_map.has_any = false;
    acknowledgeCelebrations("map", mergedPayload.source_skill_ids);
  }

  requestAnimationFrame(() => {
    if (appState.treeController && appState.view === "tree") {
      appState.treeController.triggerCelebration(mergedPayload);
    }
  });
}

let homeCelebrationTimers = [];
let homeCelebrationRaf = null;

function clearHomeCelebrationTimers() {
  for (const t of homeCelebrationTimers) clearTimeout(t);
  homeCelebrationTimers = [];
  if (homeCelebrationRaf !== null) {
    cancelAnimationFrame(homeCelebrationRaf);
    homeCelebrationRaf = null;
  }
}

function playHomeCelebration(shine, refs) {
  if (!shine || !refs || !refs.heroSlot) return;
  clearHomeCelebrationTimers();

  const reduced = prefersReducedMotion();
  const fromLevel = Number(shine.from_level || 1);
  const toLevel = Number(shine.to_level || fromLevel);
  const leveledUp = toLevel > fromLevel;
  const rankChanged = Boolean(shine.rank_title_changed);
  const newBadgeKeys = Array.isArray(shine.new_badge_keys) ? shine.new_badge_keys : [];
  const newDomainIds = Array.isArray(shine.new_domain_badge_ids) ? shine.new_domain_badge_ids : [];
  const firstMentorSkill = shine.first_mentor_skill_name || null;
  const hasGold = newBadgeKeys.some((k) => k.endsWith(":gold")) || Boolean(firstMentorSkill);
  const hasDomain = newDomainIds.length > 0;

  const matchedBadgeItems = [];
  if (newBadgeKeys.length > 0 && refs.badgeScrollTrack) {
    for (const key of newBadgeKeys) {
      const btn = refs.badgeBtnByKey.get(key);
      if (btn) matchedBadgeItems.push({ key, btn });
    }
  }
  const hasVisibleBadges = matchedBadgeItems.length > 0;

  // Hold prior level/rank while earned badges animate first so the level-up roll-up lands cleanly after
  if (leveledUp && !reduced) {
    if (refs.levelBadgeEl) refs.levelBadgeEl.textContent = `Lv. ${fromLevel}`;
    if (rankChanged && refs.rankTitleEl && shine.from_rank_title) {
      refs.rankTitleEl.textContent = shine.from_rank_title;
    }
  }

  // Phase 1: Stamp-in animations for newly earned badges FIRST on the Home scrolling rail
  let phase2Delay = 0;
  if (hasVisibleBadges) {
    try {
      refs.badgeScrollTrack.scrollTo({ left: 0, behavior: reduced ? "auto" : "smooth" });
    } catch {
      refs.badgeScrollTrack.scrollLeft = 0;
    }
    const badgeStart = reduced ? 0 : 120;
    let lastBadgeDelay = badgeStart;
    matchedBadgeItems.forEach(({ key, btn }, idx) => {
      const cls = key.startsWith("domain:")
        ? "home-badge-btn--shine-domain"
        : key.endsWith(":gold")
          ? "home-badge-btn--shine-gold"
          : "home-badge-btn--shine-solid";
      const delay = reduced ? 0 : badgeStart + Math.min(idx * 110, 550);
      lastBadgeDelay = delay;
      homeCelebrationTimers.push(
        setTimeout(() => {
          btn.classList.add(cls);
        }, delay)
      );
    });
    // Wait for earned badges to finish stamping in before starting the level-up celebration
    if (leveledUp && !reduced) {
      phase2Delay = lastBadgeDelay + 880;
    }
  }

  const startPhase2 = () => {
    // 1. Highlight the Character Progress frame
    refs.heroSlot.classList.add("rpg-hero-card--celebrating");
    if (hasGold || rankChanged) {
      refs.heroSlot.classList.add("rpg-hero-card--celebrating-gold");
    } else if (hasDomain) {
      refs.heroSlot.classList.add("rpg-hero-card--celebrating-domain");
    }

    // 2. Smooth level roll-up, XP bar sweep, and sustained Lv. # highlight
    const steps = Math.max(1, toLevel - fromLevel);
    const rollupDurationMs = Math.min(2300, Math.max(1200, steps * 600));
    if (leveledUp && refs.levelBadgeEl) {
      if (refs.xpFillEl && !reduced) {
        refs.xpFillEl.classList.add("xp-bar-fill--sweep");
      }
      if (!reduced) {
        const startTime = performance.now();
        let lastShown = fromLevel;
        refs.levelBadgeEl.textContent = `Lv. ${fromLevel}`;
        refs.levelBadgeEl.classList.add("rpg-level-badge--rolling");

        const tick = (now) => {
          const progress = Math.min(1, (now - startTime) / rollupDurationMs);
          const eased = 1 - Math.pow(1 - progress, 3);
          const current = Math.min(toLevel, Math.round(fromLevel + steps * eased));
          if (current !== lastShown) {
            lastShown = current;
            refs.levelBadgeEl.textContent = `Lv. ${current}`;
            refs.levelBadgeEl.classList.remove("rpg-level-badge--tick");
            void refs.levelBadgeEl.offsetWidth;
            refs.levelBadgeEl.classList.add("rpg-level-badge--tick");
          }
          if (progress < 1) {
            homeCelebrationRaf = requestAnimationFrame(tick);
          } else {
            homeCelebrationRaf = null;
            refs.levelBadgeEl.textContent = `Lv. ${toLevel}`;
            refs.levelBadgeEl.classList.remove("rpg-level-badge--rolling", "rpg-level-badge--tick");
            void refs.levelBadgeEl.offsetWidth;
            refs.levelBadgeEl.classList.add("rpg-level-badge--landed");
            if (rankChanged && refs.rankTitleEl) {
              refs.rankTitleEl.textContent = shine.to_rank_title || refs.rankTitleEl.textContent;
              refs.rankTitleEl.classList.add("rpg-rank-title--spotlight");
            }
          }
        };
        homeCelebrationRaf = requestAnimationFrame(tick);
      } else {
        refs.levelBadgeEl.classList.add("rpg-level-badge--landed");
        if (rankChanged && refs.rankTitleEl) {
          refs.rankTitleEl.classList.add("rpg-rank-title--spotlight");
        }
      }
    }

    // 3. Inline self-collapsing Rank Title / Domain Badge / Peer Mentor Spotlight Ribbon
    const showRibbon = Boolean(rankChanged || leveledUp || firstMentorSkill || hasDomain);
    if (showRibbon && refs.shineRibbonWrap) {
      const ribbonItems = [];
      if (rankChanged) {
        ribbonItems.push(
          el("div", { class: "rpg-shine-headline" }, [
            el("span", { class: "rpg-shine-eyebrow", text: "New Rank Earned" }),
            el("strong", { class: "rpg-shine-title", text: shine.to_rank_title || "" }),
            el("span", {
              class: "rpg-shine-sub tabular",
              text: `Lv. ${fromLevel} → Lv. ${toLevel}`,
            }),
          ])
        );
      } else if (leveledUp) {
        ribbonItems.push(
          el("div", { class: "rpg-shine-headline" }, [
            el("span", { class: "rpg-shine-eyebrow", text: "Level Up" }),
            el("strong", {
              class: "rpg-shine-title tabular",
              text: `Lv. ${fromLevel} → Lv. ${toLevel}`,
            }),
            el("span", { class: "rpg-shine-sub", text: shine.to_rank_title || "" }),
          ])
        );
      }

      if (hasDomain) {
        const domNames = newDomainIds
          .map((did) => getDomainById(did)?.name || did)
          .slice(0, 2)
          .join(", ");
        ribbonItems.push(
          el("div", { class: "rpg-shine-note rpg-shine-note--domain" }, [
            el("strong", { text: "Domain Badge Earned" }),
            el("span", { text: domNames }),
          ])
        );
      }

      if (firstMentorSkill) {
        ribbonItems.push(
          el("div", { class: "rpg-shine-note rpg-shine-note--mentor" }, [
            el("strong", { text: "Peer Mentor Unlocked" }),
            el("span", {
              text: `You can now sign off peers up to 3.0 in ${firstMentorSkill}.`,
            }),
          ])
        );
      }

      const inner = el("div", { class: "rpg-shine-ribbon-inner" }, ribbonItems);
      clear(refs.shineRibbonWrap);
      refs.shineRibbonWrap.appendChild(inner);
      refs.shineRibbonWrap.hidden = false;

      const collapseRibbon = () => {
        if (!refs.shineRibbonWrap || refs.shineRibbonWrap.hidden) return;
        refs.shineRibbonWrap.classList.remove("is-open");
        homeCelebrationTimers.push(
          setTimeout(() => {
            refs.shineRibbonWrap.hidden = true;
            clear(refs.shineRibbonWrap);
          }, reduced ? 10 : 420)
        );
      };

      refs.shineRibbonWrap.onclick = collapseRibbon;

      const expandDelay = leveledUp && !reduced ? 300 : 80;
      homeCelebrationTimers.push(
        setTimeout(() => {
          refs.shineRibbonWrap.classList.add("is-open");
        }, expandDelay)
      );

      const holdMs = firstMentorSkill || (rankChanged && hasDomain) ? 3800 : 3200;
      homeCelebrationTimers.push(setTimeout(collapseRibbon, expandDelay + holdMs));
    }

    // 4. Settle hero celebration frame & sustained Lv. # highlight cleanly
    const settleMs = leveledUp ? Math.max(4600, rollupDurationMs + 3200) : 3600;
    homeCelebrationTimers.push(
      setTimeout(() => {
        refs.heroSlot.classList.remove(
          "rpg-hero-card--celebrating",
          "rpg-hero-card--celebrating-gold",
          "rpg-hero-card--celebrating-domain"
        );
        if (refs.levelBadgeEl) {
          refs.levelBadgeEl.classList.remove(
            "rpg-level-badge--rolling",
            "rpg-level-badge--tick",
            "rpg-level-badge--landed"
          );
        }
        if (refs.xpFillEl) refs.xpFillEl.classList.remove("xp-bar-fill--sweep");
        if (refs.rankTitleEl) refs.rankTitleEl.classList.remove("rpg-rank-title--spotlight");
        for (const btn of refs.badgeBtnByKey.values()) {
          btn.classList.remove(
            "home-badge-btn--shine-solid",
            "home-badge-btn--shine-gold",
            "home-badge-btn--shine-domain"
          );
        }
      }, settleMs)
    );
  };

  if (phase2Delay > 0) {
    homeCelebrationTimers.push(setTimeout(startPhase2, phase2Delay));
  } else {
    startPhase2();
  }
}

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body = options.body;
  if (body && typeof body === "object" && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  const res = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    headers,
    body,
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  if (!res.ok) {
    const msg = (data && data.error) || `Request failed (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data || {};
}

function syncThemeFromUser(user) {
  if (!user) return;
  appState.themeSettings = {
    themeId: CANONICAL_THEME_ID,
    theme: user.theme || user.theme_mode || appState.themeSettings.theme || "dark",
    accentColor: user.accentColor || user.accent_color || appState.themeSettings.accentColor || DEFAULT_ACCENT_HEX,
  };
  applyThemeAndAccent(appState.themeSettings);
}

// ============================================================================
// Reusable Touch + Keyboard 4-Digit PIN Pad
// ============================================================================

function createPinPad({ submitLabel = "Unlock", autoSubmit = false, onSubmit, onCancel } = {}) {
  let pin = "";
  const dotsRow = el("div", { class: "pin-dots", "aria-label": "4-digit PIN" });
  const dotEls = [0, 1, 2, 3].map(() => el("span", { class: "pin-dot" }));
  dotEls.forEach((d) => dotsRow.appendChild(d));

  const errorEl = el("p", { class: "form-error", hidden: true });
  let busy = false;

  function renderDots() {
    dotEls.forEach((dot, idx) => {
      dot.classList.toggle("filled", idx < pin.length);
    });
  }

  function setError(msg) {
    errorEl.textContent = msg || "";
    errorEl.hidden = !msg;
  }

  function clearPin() {
    pin = "";
    renderDots();
  }

  async function trySubmit() {
    if (busy) return;
    if (!/^\d{4}$/.test(pin)) {
      setError("Enter a 4-digit PIN.");
      return;
    }
    if (!onSubmit) return;
    busy = true;
    setError("");
    try {
      await onSubmit(pin, { clearPin, setError });
    } catch (err) {
      clearPin();
      setError(err.message || "Invalid PIN.");
    } finally {
      busy = false;
    }
  }

  function pushDigit(d) {
    if (busy || pin.length >= 4) return;
    setError("");
    pin += String(d);
    renderDots();
    if (autoSubmit && pin.length === 4) {
      trySubmit();
    }
  }

  function backspace() {
    if (busy || pin.length === 0) return;
    pin = pin.slice(0, -1);
    renderDots();
  }

  const keysGrid = el("div", { class: "pin-keypad" });
  ["1", "2", "3", "4", "5", "6", "7", "8", "9"].forEach((digit) => {
    keysGrid.appendChild(
      el("button", {
        type: "button",
        class: "pin-key",
        text: digit,
        onClick: () => pushDigit(digit),
      })
    );
  });
  keysGrid.appendChild(
    el("button", {
      type: "button",
      class: "pin-key secondary",
      text: "Clear",
      onClick: () => {
        setError("");
        clearPin();
      },
    })
  );
  keysGrid.appendChild(
    el("button", {
      type: "button",
      class: "pin-key",
      text: "0",
      onClick: () => pushDigit("0"),
    })
  );
  keysGrid.appendChild(
    el("button", {
      type: "button",
      class: "pin-key secondary",
      text: "⌫",
      "aria-label": "Backspace",
      onClick: backspace,
    })
  );

  const actions = el("div", { class: "card-actions-row" });
  if (!autoSubmit) {
    actions.appendChild(
      el("button", {
        type: "button",
        class: "metro-btn accent",
        style: { flex: "1" },
        text: submitLabel,
        onClick: trySubmit,
      })
    );
  }
  if (onCancel) {
    actions.appendChild(
      el("button", {
        type: "button",
        class: "metro-btn subtle",
        text: "Cancel",
        onClick: onCancel,
      })
    );
  }

  const root = el("div", { class: "pin-pad-wrap" }, [
    dotsRow,
    errorEl,
    keysGrid,
    actions.childNodes.length ? actions : null,
  ]);

  const handleKey = (evt) => {
    const tag = evt.target && evt.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (/^\d$/.test(evt.key)) {
      evt.preventDefault();
      pushDigit(evt.key);
    } else if (evt.key === "Backspace") {
      evt.preventDefault();
      backspace();
    } else if (evt.key === "Escape" && !onCancel) {
      clearPin();
    } else if (evt.key === "Enter" && pin.length === 4) {
      evt.preventDefault();
      trySubmit();
    }
  };

  return {
    el: root,
    getPin: () => pin,
    clearPin,
    setError,
    handleKey,
    activate: () => {
      appState.activePinHandler = handleKey;
    },
    deactivate: () => {
      if (appState.activePinHandler === handleKey) {
        appState.activePinHandler = null;
      }
    },
  };
}

// ============================================================================
// Modal & Flyout Management
// ============================================================================

const modalStack = [];

function openModal(backdropId, onClose) {
  const backdrop = document.getElementById(backdropId);
  if (!backdrop) return;
  backdrop.hidden = false;
  if (!modalStack.some((m) => m.backdropId === backdropId)) {
    modalStack.push({ backdropId, onClose });
  }
}

function closeModal(backdropId) {
  const backdrop = document.getElementById(backdropId);
  if (backdrop) backdrop.hidden = true;
  const idx = modalStack.findIndex((m) => m.backdropId === backdropId);
  if (idx !== -1) {
    const entry = modalStack.splice(idx, 1)[0];
    if (entry && typeof entry.onClose === "function") {
      entry.onClose();
    }
  }
}

function openDialogModal({ eyebrow = "", title = "", renderBody, onClose } = {}) {
  const eyebrowEl = document.getElementById("dialogModalEyebrow");
  const titleEl = document.getElementById("dialogModalTitle");
  const bodyEl = document.getElementById("dialogModalBody");
  eyebrowEl.textContent = eyebrow;
  titleEl.textContent = title;
  clear(bodyEl);
  if (typeof renderBody === "function") {
    renderBody(bodyEl, () => closeModal("dialogModalBackdrop"));
  }
  openModal("dialogModalBackdrop", onClose);
}

// ============================================================================
// Navigation & View Switching
// ============================================================================

function destroyTreeIfMounted() {
  if (appState.treeController) {
    try {
      appState.treeController.destroy();
    } catch {
      // ignore
    }
    appState.treeController = null;
  }
  clear(document.getElementById("skillTreeMount"));
}

function renderHeader() {
  const nav = document.getElementById("headerNav");
  const ctx = document.getElementById("headerContext");
  clear(nav);

  if (!appState.user) {
    nav.hidden = true;
    ctx.hidden = true;
    return;
  }

  nav.hidden = false;
  ctx.hidden = false;
  ctx.textContent = `${appState.user.name} · ${appState.user.role === "admin" ? "Guide (Admin)" : "Learner"}`;

  if (appState.user.role === "admin") {
    nav.appendChild(
      el("button", {
        type: "button",
        class: `metro-btn sm${appState.view === "admin" ? " active" : " subtle"}`,
        text: "Admin Hub",
        onClick: () => navigateTo("admin"),
      })
    );
    nav.appendChild(
      el("button", {
        type: "button",
        class: `metro-btn sm${appState.view === "tree" ? " active" : " subtle"}`,
        text: "Inspect Tree",
        onClick: () => openTreeView(appState.inspectingLearnerId || appState.user.id),
      })
    );
  } else {
    nav.appendChild(
      el("button", {
        type: "button",
        class: `metro-btn sm${appState.view === "home" ? " active" : " subtle"}`,
        text: "Home",
        onClick: () => navigateTo("home"),
      })
    );
    nav.appendChild(
      el("button", {
        type: "button",
        class: `metro-btn sm${appState.view === "tree" ? " active" : " subtle"}`,
        text: "Skill Tree",
        onClick: () => openTreeView(null),
      })
    );
  }
}

function showSection(viewName) {
  appState.view = viewName;
  appState.activePinHandler = null;
  const map = {
    loading: "loadingView",
    setup: "setupView",
    login: "loginView",
    home: "homeView",
    tree: "treeView",
    admin: "adminView",
  };
  for (const [key, id] of Object.entries(map)) {
    const node = document.getElementById(id);
    if (node) node.hidden = key !== viewName;
  }
  renderHeader();
}

async function navigateTo(viewName) {
  if (viewName !== "tree") {
    // Keep tree destroyed when leaving tree view to stay lean
    destroyTreeIfMounted();
  }
  if (viewName === "setup") {
    showSection("setup");
    renderSetupView();
  } else if (viewName === "login") {
    showSection("login");
    renderLoginView();
  } else if (viewName === "home") {
    showSection("home");
    await refreshLearnerState();
    renderHomeView();
  } else if (viewName === "admin") {
    showSection("admin");
    await renderAdminView();
  }
}

async function openTreeView(learnerId = null) {
  appState.inspectingLearnerId = learnerId;
  showSection("tree");
  await refreshLearnerState();
  renderTreeView();
}

// ============================================================================
// Setup & Login Views
// ============================================================================

function renderSetupView() {
  const container = document.getElementById("setupView");
  clear(container);

  const nameInput = el("input", {
    type: "text",
    class: "metro-input",
    placeholder: "e.g., Alex or Mom",
    maxlength: "64",
    autocomplete: "off",
  });
  const pinInput = el("input", {
    type: "password",
    class: "metro-input tabular",
    placeholder: "4-digit PIN (e.g., 1234)",
    maxlength: "4",
    inputmode: "numeric",
    pattern: "\\d{4}",
  });
  const errorEl = el("p", { class: "form-error", hidden: true });

  const form = el(
    "form",
    {
      class: "slot-body",
      onSubmit: async (evt) => {
        evt.preventDefault();
        errorEl.hidden = true;
        const name = nameInput.value.trim();
        const pin = pinInput.value.trim();
        if (!name) {
          errorEl.textContent = "Please enter an Admin Leader name.";
          errorEl.hidden = false;
          return;
        }
        if (!/^\d{4}$/.test(pin)) {
          errorEl.textContent = "PIN must be exactly 4 digits.";
          errorEl.hidden = false;
          return;
        }
        try {
          const data = await apiFetch("/api/auth/bootstrap", {
            method: "POST",
            body: { name, pin },
          });
          appState.user = data.user;
          appState.needsSetup = false;
          syncThemeFromUser(data.user);
          showToast(`Welcome, ${data.user.name}!`);
          await navigateTo("admin");
        } catch (err) {
          errorEl.textContent = err.message;
          errorEl.hidden = false;
        }
      },
    },
    [
      el("p", {
        class: "muted-copy",
        text: "Create the first Guide (Admin) account to set up learners, review Level Checks, and unlock the curriculum.",
      }),
      el("div", { class: "field-group" }, [
        el("label", { class: "field-label", text: "Leader Name" }),
        nameInput,
      ]),
      el("div", { class: "field-group" }, [
        el("label", { class: "field-label", text: "4-Digit PIN" }),
        pinInput,
      ]),
      errorEl,
      el("button", {
        type: "submit",
        class: "metro-btn accent",
        text: "Create First Admin Leader",
      }),
    ]
  );

  container.appendChild(
    el("div", { class: "metro-slot setup-card" }, [
      el("div", { class: "slot-header" }, [
        el("div", { class: "slot-title-group" }, [
          el("span", { class: "eyebrow", text: "First-Run Setup" }),
          el("h2", { class: "slot-title", text: "Create First Admin Leader" }),
        ]),
      ]),
      form,
    ])
  );
  nameInput.focus();
}

function renderLoginView() {
  const container = document.getElementById("loginView");
  clear(container);

  const profiles = appState.profiles || [];
  const guideProfiles = profiles.filter((p) => p.role === "admin");
  const learnerProfiles = profiles.filter((p) => p.role !== "admin");
  const defaultProfile = learnerProfiles[0] || guideProfiles[0] || null;
  let selectedId = defaultProfile ? defaultProfile.id : null;

  const selectedLabel = el("p", {
    class: "muted-copy",
    text: defaultProfile ? `Enter 4-digit PIN for ${defaultProfile.name}` : "No profiles found.",
  });

  const pinPad = createPinPad({
    submitLabel: "Sign In",
    autoSubmit: true,
    onSubmit: async (pin) => {
      if (!selectedId) throw new Error("Select a profile first.");
      const res = await apiFetch("/api/auth/login", {
        method: "POST",
        body: { user_id: selectedId, pin },
      });
      appState.user = res.user;
      syncThemeFromUser(res.user);
      pinPad.deactivate();
      await routeAfterAuth(res);
    },
  });

  const profilePickerWrap = el("div", { class: "profile-picker-wrap" });
  const tileButtons = [];

  function selectProfile(p) {
    selectedId = p.id;
    selectedLabel.textContent = `Enter 4-digit PIN for ${p.name}`;
    pinPad.clearPin();
    pinPad.setError("");
    tileButtons.forEach(({ id, btn }) => {
      btn.classList.toggle("selected", id === selectedId);
    });
  }

  if (learnerProfiles.length > 0) {
    const sashGrid = el("div", { class: "profile-sash-grid" });
    for (const p of learnerProfiles) {
      const initial = (p.name || "?").trim().charAt(0).toUpperCase();
      const recentBadges = Array.isArray(p.recent_badges) ? p.recent_badges.slice(0, 12) : [];
      const totalBadgeCount = Number(p.total_badge_count || recentBadges.length);
      const extraCount = Math.max(0, totalBadgeCount - recentBadges.length);

      const sashSlots = el("div", {
        class: `profile-sash-rack${recentBadges.length === 0 ? " profile-sash-rack--empty" : ""}`,
        "aria-label":
          recentBadges.length > 0
            ? `${totalBadgeCount} earned badge${totalBadgeCount === 1 ? "" : "s"}`
            : "No earned badges yet",
      });

      for (const b of recentBadges) {
        const badgeWrap = el("span", {
          class: "profile-sash-badge",
          title: formatBadgeTitle(b),
        });
        badgeWrap.appendChild(createBadgeSvg(b, { size: 28, compact: true }));
        sashSlots.appendChild(badgeWrap);
      }

      const tile = el(
        "button",
        {
          type: "button",
          class: `profile-tile profile-tile--sash${p.id === selectedId ? " selected" : ""}`,
          onClick: () => selectProfile(p),
        },
        [
          el("div", { class: "profile-sash-head" }, [
            el("span", { class: "profile-avatar", text: initial }),
            el("div", { class: "profile-sash-identity" }, [
              el("div", { class: "profile-name", text: p.name }),
              el("div", { class: "profile-sash-sub" }, [
                el("span", { class: "badge", text: "Learner" }),
                extraCount > 0
                  ? el("span", {
                      class: "profile-sash-more tabular",
                      title: `${totalBadgeCount} total badges earned`,
                      text: `+${extraCount}`,
                    })
                  : null,
              ]),
            ]),
          ]),
          el("div", { class: "profile-sash-body" }, [sashSlots]),
        ]
      );
      tileButtons.push({ id: p.id, btn: tile });
      sashGrid.appendChild(tile);
    }
    profilePickerWrap.appendChild(sashGrid);
  }

  if (guideProfiles.length > 0) {
    const guideGrid = el("div", { class: "profile-guide-grid" });
    for (const p of guideProfiles) {
      const initial = (p.name || "?").trim().charAt(0).toUpperCase();
      const tile = el(
        "button",
        {
          type: "button",
          class: `profile-tile profile-tile--guide${p.id === selectedId ? " selected" : ""}`,
          onClick: () => selectProfile(p),
        },
        [
          el("span", { class: "profile-avatar profile-avatar--sm", text: initial }),
          el("div", { class: "profile-guide-meta" }, [
            el("div", { class: "profile-name", text: p.name }),
            el("span", { class: "badge accent", text: "Guide" }),
          ]),
        ]
      );
      tileButtons.push({ id: p.id, btn: tile });
      guideGrid.appendChild(tile);
    }
    profilePickerWrap.appendChild(guideGrid);
  }

  container.appendChild(
    el("div", { class: "metro-slot auth-card" }, [
      el("div", { class: "slot-header" }, [
        el("div", { class: "slot-title-group" }, [
          el("span", { class: "eyebrow", text: "Shared Family & Community Sign-In" }),
          el("h2", { class: "slot-title", text: "Who is learning today?" }),
        ]),
      ]),
      el("div", { class: "slot-body" }, [
        el("div", { class: "login-layout" }, [
          el("div", { class: "field-group" }, [
            el("span", { class: "field-label", text: "Select Profile" }),
            profilePickerWrap,
          ]),
          el("div", { class: "field-group" }, [
            el("span", { class: "field-label", text: "4-Digit PIN" }),
            selectedLabel,
            pinPad.el,
          ]),
        ]),
      ]),
    ])
  );

  pinPad.activate();
}

async function routeAfterAuth(authRes) {
  const user = authRes.user || appState.user;
  if (!user) return navigateTo("login");

  if (user.role === "admin") {
    await navigateTo("admin");
    return;
  }

  // Learner landing rule: active_skill_count > 0 -> Home; == 0 -> Skill Tree
  const defaultView = authRes.default_view;
  const activeCount = Number(authRes.active_skill_count || 0);
  if (defaultView === "home" || activeCount > 0) {
    await navigateTo("home");
  } else {
    await openTreeView(null);
  }
}

// ============================================================================
// Learner State & Shared Skill Lookup
// ============================================================================

async function refreshLearnerState() {
  const query =
    appState.user && appState.user.role === "admin" && appState.inspectingLearnerId
      ? `?learner_id=${encodeURIComponent(appState.inspectingLearnerId)}`
      : "";
  const data = await apiFetch(`/api/state${query}`);
  appState.learnerState = data;
  return data;
}

function getSkillById(skillId) {
  const list = (appState.learnerState && appState.learnerState.skills) || [];
  return list.find((s) => s.id === skillId) || null;
}

function getDomainById(domainId) {
  const list = (appState.learnerState && appState.learnerState.domains) || [];
  return list.find((d) => d.id === domainId) || null;
}

function getDownstreamUnlocks(skillId) {
  const skills = (appState.learnerState && appState.learnerState.skills) || [];
  const matchesRule = (node) => {
    if (!node || typeof node !== "object") return false;
    if (node.type === "skill_min" && node.skill_id === skillId) return true;
    if (Array.isArray(node.all_of) && node.all_of.some(matchesRule)) return true;
    if (Array.isArray(node.any_of) && node.any_of.some(matchesRule)) return true;
    return false;
  };
  return skills.filter((s) => s.id !== skillId && matchesRule(s.unlock_rules));
}

const MAX_FOCUS_DOMAINS = 2;
const MAX_FOCUS_SKILLS_PER_DOMAIN = 2;

async function commitToggleActiveSkill(skillId) {
  return apiFetch("/api/active-skills/toggle", {
    method: "POST",
    body: { skill_id: skillId },
  });
}

async function refreshAfterFocusChange(toastMsg, refreshSkillId = null) {
  await refreshLearnerState();
  if (appState.view === "home") {
    renderHomeView();
  } else if (appState.view === "tree" && appState.treeController) {
    appState.treeController.update(appState.learnerState);
  }
  const skillBackdrop = document.getElementById("skillModalBackdrop");
  if (refreshSkillId && skillBackdrop && !skillBackdrop.hidden) {
    openSkillModal(refreshSkillId);
  }
  if (toastMsg) showToast(toastMsg);
}

async function toggleActiveSkill(skillId) {
  if (
    appState.user &&
    appState.user.role === "admin" &&
    appState.inspectingLearnerId &&
    appState.inspectingLearnerId !== appState.user.id
  ) {
    showToast("Current Focus pins are controlled by the signed-in learner.", "error");
    return;
  }

  const state = appState.learnerState;
  const targetSkill = getSkillById(skillId);
  if (!state || !targetSkill) return;

  // Unpinning always happens immediately with zero friction
  if (targetSkill.is_active) {
    try {
      await commitToggleActiveSkill(skillId);
      await refreshAfterFocusChange("Removed from Current Focus.");
    } catch (err) {
      showToast(err.message, "error");
    }
    return;
  }

  // Enforce WIP = max 2 domains, max 2 skills per domain via a warm 1-tap swap
  const allSkills = state.skills || [];
  const activeIds = new Set(state.active_skill_ids || []);
  const pinnedByDomain = new Map();
  for (const s of allSkills) {
    if (!activeIds.has(s.id)) continue;
    if (!pinnedByDomain.has(s.domain_id)) pinnedByDomain.set(s.domain_id, []);
    pinnedByDomain.get(s.domain_id).push(s);
  }

  const targetDomId = targetSkill.domain_id;
  const targetDom = getDomainById(targetDomId);
  const targetDomName = (targetDom && targetDom.name) || targetDomId;
  const currentInDomain = pinnedByDomain.get(targetDomId) || [];

  // Case 1: Already 2 skills focused in this domain -> 1-tap skill swap
  if (currentInDomain.length >= MAX_FOCUS_SKILLS_PER_DOMAIN) {
    openDialogModal({
      eyebrow: `Current Focus · ${targetDomName}`,
      title: `Swap a skill in ${targetDomName}?`,
      renderBody: (body, close) => {
        body.appendChild(
          el("p", {
            class: "muted-copy",
            text: `Focusing on ${MAX_FOCUS_SKILLS_PER_DOMAIN} skills at a time inside ${targetDomName} makes it easier to finish what you start. Pick one to swap out for “${targetSkill.name}”:`,
          })
        );
        const list = el("div", { class: "slot-body" });
        currentInDomain.forEach((existing) => {
          list.appendChild(
            el(
              "button",
              {
                type: "button",
                class: "metro-btn",
                style: { justifyContent: "space-between", width: "100%" },
                onClick: async () => {
                  try {
                    await commitToggleActiveSkill(existing.id);
                    await commitToggleActiveSkill(skillId);
                    close();
                    await refreshAfterFocusChange(`Swapped in “${targetSkill.name}”.`, skillId);
                  } catch (err) {
                    showToast(err.message, "error");
                  }
                },
              },
              [
                el("span", { text: `Swap out: ${existing.name}` }),
                el("span", { class: "badge tabular", text: `Lv ${formatLevel(existing.effective_level)}` }),
              ]
            )
          );
        });
        body.appendChild(list);
        body.appendChild(
          el("div", { class: "card-actions-row" }, [
            el("button", {
              type: "button",
              class: "metro-btn subtle",
              text: "Keep Current Focus",
              onClick: () => close(),
            }),
          ])
        );
      },
    });
    return;
  }

  // Case 2: New domain while 2 domains are already active -> 1-tap domain swap
  if (!pinnedByDomain.has(targetDomId) && pinnedByDomain.size >= MAX_FOCUS_DOMAINS) {
    openDialogModal({
      eyebrow: `Current Focus · ${MAX_FOCUS_DOMAINS} Active Domains`,
      title: `Focus on ${targetDomName} instead?`,
      renderBody: (body, close) => {
        body.appendChild(
          el("p", {
            class: "muted-copy",
            text: `Keeping focus to ${MAX_FOCUS_DOMAINS} domains at a time helps you make steady progress. Choose a domain to pause while you focus on “${targetSkill.name}”:`,
          })
        );
        const list = el("div", { class: "slot-body" });
        for (const [domId, domSkills] of pinnedByDomain.entries()) {
          const dom = getDomainById(domId);
          const domLabel = (dom && dom.name) || domId;
          const skillNames = domSkills.map((s) => s.name).join(", ");
          list.appendChild(
            el(
              "button",
              {
                type: "button",
                class: "metro-btn",
                style: { justifyContent: "space-between", width: "100%", textAlign: "left" },
                onClick: async () => {
                  try {
                    for (const oldSkill of domSkills) {
                      await commitToggleActiveSkill(oldSkill.id);
                    }
                    await commitToggleActiveSkill(skillId);
                    close();
                    await refreshAfterFocusChange(`Switched focus to ${targetDomName}.`, skillId);
                  } catch (err) {
                    showToast(err.message, "error");
                  }
                },
              },
              [
                el("span", { text: `Pause ${domLabel}` }),
                el("span", { class: "muted-copy", text: skillNames }),
              ]
            )
          );
        }
        body.appendChild(list);
        body.appendChild(
          el("div", { class: "card-actions-row" }, [
            el("button", {
              type: "button",
              class: "metro-btn subtle",
              text: "Keep Current Focus",
              onClick: () => close(),
            }),
          ])
        );
      },
    });
    return;
  }

  // Within WIP limits -> pin directly
  try {
    await commitToggleActiveSkill(skillId);
    await refreshAfterFocusChange("Added to Current Focus.");
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ============================================================================
// Learner Home View (Action-Oriented Focus + Decorative XP Sparkline)
// ============================================================================

function buildDecorativeXpSparkline(xpHistory, totalXp) {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const svgNode = (tag, attrs = {}) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  };

  const w = 220;
  const h = 68;
  const svg = svgNode("svg", {
    class: "xp-sparkline",
    viewBox: `0 0 ${w} ${h}`,
    "aria-hidden": "true",
    focusable: "false",
  });

  const pts = Array.isArray(xpHistory) ? xpHistory.filter((p) => p && Number.isFinite(Number(p.xp))) : [];
  if (pts.length < 2 || Number(totalXp || 0) <= 0) {
    // Calm Day-1 dotted horizon waiting for the learner's first XP climb
    svg.appendChild(
      svgNode("line", {
        class: "xp-sparkline-horizon",
        x1: 8,
        y1: h - 14,
        x2: w - 10,
        y2: h - 14,
      })
    );
    svg.appendChild(svgNode("circle", { class: "xp-sparkline-dot-halo", cx: 12, cy: h - 14, r: 6 }));
    svg.appendChild(svgNode("circle", { class: "xp-sparkline-dot", cx: 12, cy: h - 14, r: 2.8 }));
    return svg;
  }

  const gradId = `xp-spark-fill-${Math.random().toString(36).slice(2, 8)}`;
  const defs = svgNode("defs");
  const grad = svgNode("linearGradient", { id: gradId, x1: "0", y1: "0", x2: "0", y2: "1" });
  grad.appendChild(svgNode("stop", { offset: "0%", "stop-color": "var(--accent)", "stop-opacity": "0.24" }));
  grad.appendChild(svgNode("stop", { offset: "100%", "stop-color": "var(--accent)", "stop-opacity": "0.0" }));
  defs.appendChild(grad);
  svg.appendChild(defs);

  const maxXp = Math.max(75, ...pts.map((p) => Number(p.xp) || 0));
  const padX = 8;
  const padTop = 10;
  const padBottom = 10;
  const plotW = w - padX * 2;
  const plotH = h - padTop - padBottom;

  const coords = pts.map((p, idx) => {
    const t = pts.length === 1 ? 1 : idx / (pts.length - 1);
    const x = padX + t * plotW;
    const y = padTop + plotH * (1 - clampRatio((Number(p.xp) || 0) / maxXp));
    return { x, y };
  });

  function clampRatio(val) {
    return Math.max(0, Math.min(1, val));
  }

  // Smooth monotone-ish path through history points
  let lineD = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 1; i < coords.length; i += 1) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const midX = ((prev.x + curr.x) / 2).toFixed(1);
    lineD += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }

  const last = coords[coords.length - 1];
  const first = coords[0];
  const baseY = (padTop + plotH).toFixed(1);
  const areaD = `${lineD} L ${last.x.toFixed(1)} ${baseY} L ${first.x.toFixed(1)} ${baseY} Z`;

  svg.appendChild(svgNode("path", { d: areaD, fill: `url(#${gradId})` }));
  svg.appendChild(svgNode("path", { class: "xp-sparkline-line", d: lineD }));
  svg.appendChild(svgNode("circle", { class: "xp-sparkline-dot-halo", cx: last.x.toFixed(1), cy: last.y.toFixed(1), r: 6.5 }));
  svg.appendChild(svgNode("circle", { class: "xp-sparkline-dot", cx: last.x.toFixed(1), cy: last.y.toFixed(1), r: 3.2 }));
  return svg;
}

function openRankLadderModal(rpg, rankLadder = []) {
  const ladder = Array.isArray(rankLadder) && rankLadder.length > 0 ? rankLadder : [];
  const currentLvl = Number(rpg.level || 1);
  const currentXp = Number(rpg.total_xp || 0);

  openDialogModal({
    eyebrow: `Current Standing · ${currentXp} XP`,
    title: `Level ${currentLvl} · ${rpg.rank_title || "Initiate"}`,
    renderBody: (body) => {
      body.appendChild(
        el("p", {
          class: "muted-copy",
          text: "Every skill endorsement adds uniform XP toward your next level and rank title.",
        })
      );
      const list = el("div", { class: "rank-ladder-list" });
      ladder.forEach((band) => {
        const isCurrentBand =
          currentLvl >= band.min_level &&
          (band.max_level === null || band.max_level === undefined || currentLvl <= band.max_level);
        const rangeLabel =
          band.max_level === null || band.max_level === undefined
            ? `Lv ${band.min_level}+`
            : `Lv ${band.min_level}–${band.max_level}`;

        const chips = el(
          "div",
          { class: "rank-level-chips" },
          (band.levels || []).map((entry) => {
            const isCurrent = entry.level === currentLvl;
            const isReached = entry.level < currentLvl;
            return el("span", {
              class: `rank-level-chip${isCurrent ? " is-current" : isReached ? " is-reached" : ""}`,
              text: `Lv ${entry.level} · ${entry.xp.toLocaleString()} XP`,
            });
          })
        );

        list.appendChild(
          el("div", { class: `rank-band-card${isCurrentBand ? " is-current" : ""}` }, [
            el("div", { class: "rank-band-head" }, [
              el("strong", { text: band.title }),
              el("span", {
                class: `badge${isCurrentBand ? " accent" : ""} tabular`,
                text: `${rangeLabel} · ${Number(band.unlock_xp || 0).toLocaleString()} XP`,
              }),
            ]),
            chips,
          ])
        );
      });
      body.appendChild(list);
    },
  });
}

function selectHomeFocusGroups(state) {
  const skills = state.skills || [];
  const activeIds = state.active_skill_ids || [];
  const skillById = new Map(skills.map((s) => [s.id, s]));

  // 1. Pinned skills always take precedence (preserving pin order, capped at 2 domains x 2 skills)
  const groupsMap = new Map(); // domain_id -> [{ skill, source: "pinned" | "recent" }]
  const domainOrder = [];

  for (const sid of activeIds) {
    const sk = skillById.get(sid);
    if (!sk) continue;
    const domId = sk.domain_id;
    if (!groupsMap.has(domId)) {
      if (domainOrder.length >= MAX_FOCUS_DOMAINS) continue;
      groupsMap.set(domId, []);
      domainOrder.push(domId);
    }
    const bucket = groupsMap.get(domId);
    if (bucket.length < MAX_FOCUS_SKILLS_PER_DOMAIN) {
      bucket.push({ skill: sk, source: "pinned" });
    }
  }

  // 2. Fallback: fill remaining slots with most recently progressed in-progress skills (< 4.0)
  const usedIds = new Set();
  for (const bucket of groupsMap.values()) {
    bucket.forEach((item) => usedIds.add(item.skill.id));
  }

  const recentCandidates = skills
    .filter((s) => {
      if (usedIds.has(s.id)) return false;
      if (s.status !== "unlocked" && s.status !== "mastered") return false;
      const eff = Number(s.effective_level || 0);
      const prop = Number(s.pending_proposed_level || 0);
      const inProgress = (eff > 0 && eff < 4.0) || prop > eff;
      return inProgress && Boolean(s.last_activity_at);
    })
    .sort((a, b) => String(b.last_activity_at || "").localeCompare(String(a.last_activity_at || "")));

  // First top up already-selected focus domains (up to 2 skills each)
  for (const sk of recentCandidates) {
    const bucket = groupsMap.get(sk.domain_id);
    if (bucket && bucket.length < MAX_FOCUS_SKILLS_PER_DOMAIN) {
      bucket.push({ skill: sk, source: "recent" });
      usedIds.add(sk.id);
    }
  }

  // Then fill any remaining domain slots (up to 2 domains total)
  for (const sk of recentCandidates) {
    if (usedIds.has(sk.id)) continue;
    const domId = sk.domain_id;
    if (!groupsMap.has(domId)) {
      if (domainOrder.length >= MAX_FOCUS_DOMAINS) continue;
      groupsMap.set(domId, []);
      domainOrder.push(domId);
    }
    const bucket = groupsMap.get(domId);
    if (bucket.length < MAX_FOCUS_SKILLS_PER_DOMAIN) {
      bucket.push({ skill: sk, source: "recent" });
      usedIds.add(sk.id);
    }
  }

  return domainOrder
    .map((domId) => ({
      domain: getDomainById(domId),
      domainId: domId,
      items: groupsMap.get(domId) || [],
    }))
    .filter((g) => g.items.length > 0);
}

function getNextTargetInfo(skill) {
  const lvl = Number(skill.effective_level || 0);
  const scale = skill.scale || {};
  const tierCriteria = (key) => {
    const t = scale[key];
    return t && Array.isArray(t.criteria) ? t.criteria.filter(Boolean) : [];
  };

  if (lvl >= 4.0) {
    return {
      isMastered: true,
      targetKey: "4.0",
      heading: "Mastered at 4.0 ★",
      sub: "You can mentor peers up to 3.0 — ready to explore what this unlocks next?",
      criteria: [],
    };
  }
  if (lvl >= 3.0) {
    return {
      isMastered: false,
      targetKey: "4.0",
      heading: `Proficient (${formatLevel(lvl)}) · Next Target: Level 4.0`,
      sub: "Transfer, synthesis, or mentoring",
      criteria: tierCriteria("4.0"),
    };
  }
  if (lvl >= 2.0) {
    return {
      isMastered: false,
      targetKey: "3.0",
      heading: `Foundations Ready (${formatLevel(lvl)}) · Next Target: Level 3.0`,
      sub: "Independent mastery",
      criteria: tierCriteria("3.0"),
    };
  }
  return {
    isMastered: false,
    targetKey: "2.0",
    heading: lvl > 0 ? `In Progress (${formatLevel(lvl)}) · Next Target: Level 2.0` : "Next Target: Level 2.0",
    sub: "Pre-flight foundations",
    criteria: tierCriteria("2.0"),
  };
}

function renderHomeView(opts = {}) {
  clearHomeCelebrationTimers();
  const container = document.getElementById("homeView");
  clear(container);
  const state = appState.learnerState;
  if (!state) return;

  const rpg = state.rpg || {
    total_xp: 0,
    level: 1,
    rank_title: "Initiate",
    xp_into_level: 0,
    xp_for_next_level: 100,
    progress_pct: 0,
    rank_ladder: [],
  };
  const skills = state.skills || [];
  const domains = state.domains || [];
  const proficientCount = skills.filter((s) => s.effective_level >= 3.0).length;
  const masteredCount = skills.filter((s) => s.effective_level >= 4.0).length;
  const unlockedDomains = domains.filter((d) => d.unlocked).length;

  // 1. Character Progress Hero (clickable Rank Ladder + unlabeled decorative XP sparkline)
  const levelBadgeEl = el("span", { class: "rpg-level-badge", text: `Lv. ${rpg.level}` });
  const rankTitleEl = el("span", { class: "rpg-rank-title", text: rpg.rank_title });
  const rankTriggerBtn = el(
    "button",
    {
      type: "button",
      class: "rpg-rank-trigger",
      title: "View all levels and XP unlocks",
      "aria-label": `Level ${rpg.level} ${rpg.rank_title}. Click to view all levels and XP unlocks.`,
      onClick: () => openRankLadderModal(rpg, state.rank_ladder || []),
    },
    [
      levelBadgeEl,
      rankTitleEl,
      el("span", { class: "rpg-rank-chevron", "aria-hidden": "true", text: "▾" }),
    ]
  );

  const xpFillEl = el("div", {
    class: "xp-bar-fill",
    style: { width: `${Math.max(2, Math.min(100, Number(rpg.progress_pct || 0)))}%` },
  });

  const earnedBadges = Array.isArray(state.badges) ? state.badges : [];
  let badgeRail = null;
  let badgeScrollTrack = null;
  const badgeBtnByKey = new Map();
  if (earnedBadges.length > 0) {
    badgeScrollTrack = el("div", {
      class: "home-badge-scroll",
      role: "list",
      "aria-label": `${earnedBadges.length} earned badge${earnedBadges.length === 1 ? "" : "s"}, most recent first`,
    });
    for (const b of earnedBadges) {
      const label = formatBadgeTitle(b);
      const btn = el("button", {
        type: "button",
        class: `home-badge-btn home-badge-btn--${b.kind === "domain" ? "domain" : "skill"}`,
        role: "listitem",
        title: label,
        "aria-label": label,
        onClick: () => {
          if (b.kind === "domain") {
            openDomainModal(b.id);
          } else {
            openSkillModal(b.id);
          }
        },
      });
      btn.appendChild(createBadgeSvg(b, { size: b.kind === "domain" ? 44 : 40 }));
      badgeBtnByKey.set(badgeKeyFor(b), btn);
      badgeScrollTrack.appendChild(btn);
    }
    badgeRail = el("div", { class: "home-badge-rail" }, [badgeScrollTrack]);
  }

  const shineRibbonWrap = el("div", {
    class: "rpg-shine-ribbon",
    role: "status",
    "aria-live": "polite",
    hidden: true,
  });

  const hero = el("div", { class: "metro-slot rpg-hero-card" }, [
    el("div", { class: "rpg-hero" }, [
      el("div", { class: "rpg-identity" }, [
        el("span", { class: "eyebrow", text: `${state.learner.name} · Character Progress` }),
        el("div", { class: "rpg-headline" }, [
          rankTriggerBtn,
          el("span", { class: "badge accent tabular", text: `${rpg.total_xp} XP` }),
        ]),
        el(
          "div",
          {
            class: "xp-bar-track",
            role: "progressbar",
            "aria-valuenow": String(rpg.progress_pct || 0),
            "aria-valuemin": "0",
            "aria-valuemax": "100",
          },
          [xpFillEl]
        ),
        el("div", { class: "rpg-meta-row tabular" }, [
          el("span", {
            text: `${rpg.xp_into_level} / ${rpg.xp_for_next_level} XP to Level ${rpg.level + 1}`,
          }),
          el("span", {
            text: `${unlockedDomains}/${domains.length} Domains · ${proficientCount} Proficient · ${masteredCount} L4 Mastered`,
          }),
        ]),
      ]),
      el("div", { class: "rpg-sparkline-box" }, [
        buildDecorativeXpSparkline(state.xp_history || [], rpg.total_xp),
      ]),
    ]),
    shineRibbonWrap,
    badgeRail,
  ]);

  container.appendChild(hero);

  // Trigger first-visit Home Shine (or explicit 24h Celebrate replay)
  const replayHome = opts && opts.replayHome ? opts.replayHome : null;
  const pendingHome =
    !replayHome && isViewingOwnLearnerState() && state.celebrations?.pending_home?.has_any
      ? state.celebrations.pending_home
      : null;
  const activeShine = replayHome || pendingHome;
  if (activeShine) {
    const shineCopy = { ...activeShine };
    if (pendingHome && state.celebrations?.pending_home) {
      state.celebrations.pending_home.has_any = false;
      acknowledgeCelebrations("home");
    }
    requestAnimationFrame(() => {
      playHomeCelebration(shineCopy, {
        heroSlot: hero,
        levelBadgeEl,
        rankTitleEl,
        xpFillEl,
        shineRibbonWrap,
        badgeScrollTrack,
        badgeBtnByKey,
      });
    });
  }

  // 2. Current Focus (Strict WIP: max 2 domains, max 2 skills per domain, expanded next steps)
  const focusGroups = selectHomeFocusGroups(state);

  if (focusGroups.length === 0) {
    container.appendChild(
      el("div", { class: "metro-slot home-empty-focus" }, [
        el("span", { class: "eyebrow", text: "Ready to Begin" }),
        el("h2", { text: "Choose what you want to work on next" }),
        el("p", {
          class: "muted-copy",
          text: "Explore the Skill Tree to pick up to 2 domains and 2 skills per domain. Once you start, your next steps and learning guides will appear right here.",
        }),
        el("button", {
          type: "button",
          class: "metro-btn accent",
          text: "Explore Skill Tree",
          onClick: () => openTreeView(null),
        }),
      ])
    );
    return;
  }

  const totalFocusSkills = focusGroups.reduce((sum, g) => sum + g.items.length, 0);
  container.appendChild(
    el("div", { class: "section-header" }, [
      el("div", {}, [
        el("span", { class: "eyebrow", text: "Current Focus" }),
        el("h2", {
          class: "section-title",
          text: `Up Next (${totalFocusSkills} skill${totalFocusSkills === 1 ? "" : "s"} across ${focusGroups.length} domain${focusGroups.length === 1 ? "" : "s"})`,
        }),
      ]),
    ])
  );

  // Precompute downstream dependents within each domain for relationship cues
  const downstreamBySkill = new Map();
  for (const s of skills) {
    for (const ref of extractSkillMinRefs(s.unlock_rules)) {
      if (!downstreamBySkill.has(ref.skill_id)) downstreamBySkill.set(ref.skill_id, []);
      downstreamBySkill.get(ref.skill_id).push(s);
    }
  }

  const canPinSelf =
    appState.user &&
    (appState.user.role === "learner" ||
      !appState.inspectingLearnerId ||
      Number(appState.inspectingLearnerId) === Number(appState.user.id));

  function buildFocusSkillCard(entry, { nestedUnderParentId = null } = {}) {
    const { skill, source } = entry;
    const domain = getDomainById(skill.domain_id);
    const nextInfo = getNextTargetInfo(skill);

    const pillClass =
      skill.status === "locked_suspended"
        ? "level-pill suspended"
        : skill.effective_level >= 4.0
          ? "level-pill mastered"
          : skill.effective_level >= 3.0
            ? "level-pill proficient"
            : "level-pill";

    const statusBadges = el("div", { class: "chip-list" });
    statusBadges.appendChild(
      el("span", {
        class: source === "pinned" ? "badge accent" : "badge",
        text: source === "pinned" ? "★ Focused" : "Recent Progress",
      })
    );
    if (skill.status === "locked_suspended") {
      statusBadges.appendChild(
        el("span", { class: "badge warning", text: `Paused at ${formatLevel(skill.achieved_level)}` })
      );
    }
    if (
      (skill.status === "unlocked" || skill.status === "mastered") &&
      Number(skill.pending_proposed_level) > Number(skill.effective_level || 0)
    ) {
      statusBadges.appendChild(
        el("span", {
          class: "badge warning",
          text: `Proposed ${formatLevel(skill.pending_proposed_level)}`,
        })
      );
    }
    if (skill.pending_peer_endorsement) {
      const p = skill.pending_peer_endorsement;
      statusBadges.appendChild(
        el("span", {
          class: "badge info",
          text: `${p.count}/${p.required} Peer → ${formatLevel(p.target_level)}`,
        })
      );
    }

    // Subtle prerequisite / unlock relationship cue
    const prereqRefs = extractSkillMinRefs(skill.unlock_rules).filter(
      (r) => r.skill_id !== nestedUnderParentId
    );
    const downSkills = (downstreamBySkill.get(skill.id) || []).filter(
      (ds) => ds.domain_id === skill.domain_id
    );
    const relParts = [];
    if (prereqRefs.length > 0) {
      const names = prereqRefs.slice(0, 2).map((r) => {
        const pSk = getSkillById(r.skill_id);
        return (pSk && pSk.name) || r.skill_id;
      });
      relParts.push(`Builds on ${names.join(" & ")}`);
    }
    if (downSkills.length > 0) {
      const names = downSkills.slice(0, 2).map((ds) => ds.name);
      const more = downSkills.length > 2 ? ` +${downSkills.length - 2}` : "";
      relParts.push(`Unlocks ${names.join(", ")}${more}`);
    }

    // Auto-expanded Next Target box + inline Learn & Practice resources
    const nextBoxChildren = [
      el("div", { class: "focus-next-head" }, [
        el("span", { class: "focus-next-title", text: nextInfo.heading }),
        el("span", { class: "muted-copy", text: nextInfo.sub }),
      ]),
    ];

    if (nextInfo.criteria.length > 0) {
      nextBoxChildren.push(
        el(
          "ul",
          { class: "focus-next-bullets" },
          nextInfo.criteria.map((line) => el("li", { text: line }))
        )
      );
    }

    // Matching Learn & Practice resources inline (1-tap access)
    const allRes = Array.isArray(skill.resources) ? skill.resources.filter((r) => r && r.title) : [];
    const targetedRes = allRes.filter(
      (r) => Array.isArray(r.covers_levels) && r.covers_levels.includes(nextInfo.targetKey)
    );
    const showRes = (targetedRes.length > 0 ? targetedRes : allRes).slice(0, 4);
    if (showRes.length > 0 && !nextInfo.isMastered) {
      const resRow = el("div", { class: "focus-resources-row" });
      showRes.forEach((res) => {
        const typeLabel = formatModalityLabel(String(res.type || "").toLowerCase());
        const label = typeLabel ? `${typeLabel}: ${res.title}` : res.title;
        if (isSafeHttpsUrl(res.url)) {
          resRow.appendChild(
            el("a", {
              class: "focus-resource-link",
              href: res.url.trim(),
              target: "_blank",
              rel: "noopener noreferrer",
              text: `${label} ↗`,
            })
          );
        } else {
          resRow.appendChild(el("span", { class: "badge", text: label }));
        }
      });
      nextBoxChildren.push(resRow);
    }

    const canLevelCheck =
      Boolean(skill.has_quiz_check) &&
      skill.status === "unlocked" &&
      Number(skill.effective_level || 0) < 2.0;

    const actions = el("div", { class: "card-actions-row" }, [
      !nextInfo.isMastered
        ? el("button", {
            type: "button",
            class: "metro-btn accent sm",
            text: "Sign Off",
            disabled: skill.status === "locked",
            onClick: () => openSignoffModal(skill.id),
          })
        : el("button", {
            type: "button",
            class: "metro-btn accent sm",
            text: "Find Next Skill in Tree",
            onClick: async () => {
              await openTreeView(null);
              if (appState.treeController) appState.treeController.focusDomain(skill.domain_id);
            },
          }),
      canLevelCheck
        ? el("button", {
            type: "button",
            class: "metro-btn subtle sm",
            text: "Level Check",
            onClick: () => openQuizModal(skill.domain_id, { focusSkillId: skill.id }),
          })
        : null,
      el("button", {
        type: "button",
        class: "metro-btn subtle sm",
        text: "Full Scale",
        onClick: () => openSkillModal(skill.id),
      }),
      canPinSelf
        ? el("button", {
            type: "button",
            class: "metro-btn subtle sm",
            text: source === "pinned" ? "Pause" : "★ Pin Focus",
            onClick: () => toggleActiveSkill(skill.id),
          })
        : null,
    ]);

    return el("article", { class: "focus-skill-card" }, [
      el("div", { class: "skill-card-top" }, [
        el("div", {}, [
          statusBadges,
          el("h3", { class: "skill-card-title", text: skill.name }),
          relParts.length > 0
            ? el("div", { class: "focus-relation-line", text: relParts.join(" · ") })
            : null,
        ]),
        el("div", {
          class: pillClass,
          title: "Current effective Marzano level",
          text: formatLevel(skill.effective_level),
        }),
      ]),
      el(
        "div",
        { class: `focus-next-box${nextInfo.isMastered ? " is-mastered" : ""}` },
        nextBoxChildren
      ),
      actions,
    ]);
  }

  const domainsGrid = el("div", { class: "focus-domains-grid" });

  focusGroups.forEach((group) => {
    const d = group.domain;
    const stats = (d && d.stats) || { total: 0, proficient: 0 };
    const domHeader = el("div", { class: "focus-domain-header" }, [
      el(
        "button",
        {
          type: "button",
          class: "focus-domain-title-btn",
          title: `Focus ${(d && d.name) || group.domainId} in Skill Tree`,
          onClick: async () => {
            await openTreeView(null);
            if (appState.treeController) appState.treeController.focusDomain(group.domainId);
          },
        },
        [
          el("span", { text: (d && d.name) || group.domainId }),
        ]
      ),
      el("div", { class: "chip-list" }, [
        d ? el("span", { class: "badge", text: `Ring ${d.ring}` }) : null,
        el("span", {
          class: "badge tabular",
          text: `${stats.proficient || 0}/${stats.total || 0}`,
        }),
      ]),
    ]);

    // Mirror Level Check parent -> child visual connector if one focus skill depends on the other
    const skillList = el("div", { class: "focus-skill-list" });
    if (group.items.length === 2) {
      const [first, second] = group.items;
      const firstRefs = extractSkillMinRefs(first.skill.unlock_rules).map((r) => r.skill_id);
      const secondRefs = extractSkillMinRefs(second.skill.unlock_rules).map((r) => r.skill_id);
      if (secondRefs.includes(first.skill.id)) {
        skillList.appendChild(buildFocusSkillCard(first));
        skillList.appendChild(
          el("div", { class: "focus-branch-children" }, [
            buildFocusSkillCard(second, { nestedUnderParentId: first.skill.id }),
          ])
        );
      } else if (firstRefs.includes(second.skill.id)) {
        skillList.appendChild(buildFocusSkillCard(second));
        skillList.appendChild(
          el("div", { class: "focus-branch-children" }, [
            buildFocusSkillCard(first, { nestedUnderParentId: second.skill.id }),
          ])
        );
      } else {
        skillList.appendChild(buildFocusSkillCard(first));
        skillList.appendChild(buildFocusSkillCard(second));
      }
    } else {
      group.items.forEach((item) => skillList.appendChild(buildFocusSkillCard(item)));
    }

    domainsGrid.appendChild(el("section", { class: "focus-domain-group" }, [domHeader, skillList]));
  });

  container.appendChild(domainsGrid);
}

// ============================================================================
// Skill Tree View
// ============================================================================

function renderTreeView(opts = {}) {
  const banner = document.getElementById("inspectBanner");
  const mount = document.getElementById("skillTreeMount");
  const state = appState.learnerState;
  clear(banner);

  if (appState.user && appState.user.role === "admin") {
    banner.hidden = false;
    const select = el("select", {
      class: "metro-select",
      style: { width: "auto", minWidth: "180px" },
      "aria-label": "Inspect learner",
      onChange: async (evt) => {
        appState.inspectingLearnerId = Number(evt.target.value);
        await refreshLearnerState();
        renderTreeView();
      },
    });
    const users = appState.adminUsers.length ? appState.adminUsers : [state.learner];
    users.forEach((u) => {
      const opt = el("option", { value: u.id, text: `${u.name} (${u.role})` });
      if (state && state.learner && Number(u.id) === Number(state.learner.id)) {
        opt.selected = true;
      }
      select.appendChild(opt);
    });

    banner.appendChild(
      el("div", { class: "chip-list", style: { alignItems: "center" } }, [
        el("span", { class: "badge accent", text: "Inspecting Tree" }),
        select,
      ])
    );
    banner.appendChild(
      el("button", {
        type: "button",
        class: "metro-btn sm",
        text: "← Back to Admin Hub",
        onClick: () => navigateTo("admin"),
      })
    );
  } else {
    banner.hidden = true;
  }

  if (!appState.treeController) {
    clear(mount);
    appState.treeController = createSkillTree(mount, {
      onSelectSkill: (skillId) => openSkillModal(skillId),
      onSelectDomain: (domainId) => openDomainModal(domainId),
      onTakeQuiz: (domainId) => openQuizModal(domainId),
      onToggleActive: (skillId) => toggleActiveSkill(skillId),
    });
  }
  if (state) {
    appState.treeController.update(state);
    maybePlayMapCelebration(opts.sourceSkillIds || null, opts.replayMap || null);
  }
}

function openDomainModal(domainId) {
  const state = appState.learnerState;
  const domain = getDomainById(domainId);
  if (!state || !domain) return;

  const stats = domain.stats || { total: 0, unlocked: 0, proficient: 0, mastered: 0 };
  const domainSkills = (state.skills || [])
    .filter((s) => s.domain_id === domain.id)
    .sort((a, b) => (a.order || 0) - (b.order || 0));

  openDialogModal({
    eyebrow: `Ring ${domain.ring} · ${domain.unlocked ? "Unlocked Domain" : "Domain Portal"}`,
    title: domain.name,
    renderBody: (body, close) => {
      if (domain.badge_earned) {
        const domainBadgeObj = {
          id: domain.id,
          kind: "domain",
          tier: "solid",
          name: domain.name,
          domain_icon: domain.icon,
          badge_icon: domain.badge_icon,
        };
        const badgeBanner = el("div", { class: "modal-badge-banner" }, [
          createBadgeSvg(domainBadgeObj, { size: 46 }),
          el("div", { class: "modal-badge-banner-copy" }, [
            el("strong", { text: "Domain Badge Earned" }),
            el("span", {
              class: "muted-copy",
              text: `All ${stats.total || domainSkills.length} enabled skills in ${domain.name} have reached independent mastery (3.0+).`,
            }),
          ]),
        ]);
        body.appendChild(badgeBanner);
      }

      if (domain.description) {
        body.appendChild(el("p", { class: "muted-copy", text: domain.description }));
      }

      if (!domain.unlocked) {
        const reqs = Array.isArray(domain.unmet_requirements) ? domain.unmet_requirements : [];
        body.appendChild(
          el("div", { class: "callout-banner info" }, [
            el("strong", { text: "How to Unlock This Domain" }),
            reqs.length > 0
              ? el(
                  "ul",
                  { class: "criteria-ul" },
                  reqs.map((r) => el("li", { text: r }))
                )
              : el("span", { class: "muted-copy", text: "Complete prerequisite Ring foundations to open this branch." }),
          ])
        );
        if (domainSkills.length > 0) {
          body.appendChild(
            el("div", { class: "field-group" }, [
              el("span", { class: "section-label", text: `Preview (${domainSkills.length} skills inside)` }),
              el(
                "div",
                { class: "chip-list" },
                domainSkills.slice(0, 6).map((s) => el("span", { class: "badge", text: s.name }))
              ),
            ])
          );
        }
      } else {
        body.appendChild(
          el("div", { class: "chip-list" }, [
            el("span", { class: "badge success", text: `${stats.proficient}/${stats.total} Proficient` }),
            el("span", { class: "badge", text: `${stats.unlocked}/${stats.total} Unlocked` }),
            stats.mastered > 0 ? el("span", { class: "badge accent", text: `${stats.mastered} L4 Mastered` }) : null,
          ])
        );
        const actions = el("div", { class: "card-actions-row" }, [
          appState.treeController
            ? el("button", {
                type: "button",
                class: "metro-btn accent",
                text: "Focus Domain in Tree",
                onClick: () => {
                  close();
                  if (appState.treeController) appState.treeController.focusDomain(domain.id);
                },
              })
            : null,
          domain.has_quiz
            ? el("button", {
                type: "button",
                class: "metro-btn subtle",
                text: domain.pending_quiz_submission_id ? "Level Check Pending" : "Level Check",
                onClick: () => {
                  close();
                  openQuizModal(domain.id);
                },
              })
            : null,
        ]);
        body.appendChild(actions);
      }
    },
  });
}

// ============================================================================
// Skill Detail Modal & Inline Approver Sign-Off Modal
// ============================================================================

function openSkillModal(skillId) {
  const state = appState.learnerState;
  const skill = getSkillById(skillId);
  if (!state || !skill) return;
  const domain = getDomainById(skill.domain_id);

  document.getElementById("skillModalBreadcrumb").textContent = domain
    ? `${domain.name} · Ring ${domain.ring}`
    : skill.domain_id;
  document.getElementById("skillModalTitle").textContent = skill.name;

  const body = document.getElementById("skillModalBody");
  clear(body);

  // Status & Level Header
  const statusPillClass =
    skill.status === "locked_suspended"
      ? "level-pill suspended"
      : skill.effective_level >= 4.0
        ? "level-pill mastered"
        : skill.effective_level >= 3.0
          ? "level-pill proficient"
          : "level-pill";

  const canPinSelf =
    appState.user &&
    (appState.user.role === "learner" ||
      !appState.inspectingLearnerId ||
      Number(appState.inspectingLearnerId) === Number(appState.user.id));

  const canFastForward =
    Boolean(skill.has_quiz_check) &&
    skill.status === "unlocked" &&
    Number(skill.effective_level || 0) < 2.0;

  const actionRow = el("div", { class: "card-actions-row" }, [
    el("button", {
      type: "button",
      class: "metro-btn accent",
      text: "Sign Off Level",
      disabled: skill.status === "locked",
      onClick: () => openSignoffModal(skill.id),
    }),
    canFastForward
      ? el("button", {
          type: "button",
          class: "metro-btn subtle",
          text: "Level Check (90 sec)",
          onClick: () => openQuizModal(skill.domain_id, { focusSkillId: skill.id }),
        })
      : null,
    canPinSelf
      ? el("button", {
          type: "button",
          class: `metro-btn${skill.is_active ? " active" : ""}`,
          text: skill.is_active ? "★ Working On" : "☆ Mark Working On",
          onClick: async () => {
            await toggleActiveSkill(skill.id);
            openSkillModal(skill.id);
          },
        })
      : null,
    el("button", {
      type: "button",
      class: "metro-btn subtle",
      text: "Print Proficiency Scale",
      onClick: () => printProficiencyScale(skill, domain, state.learner.name),
    }),
  ]);

  const skillBadgeNode =
    skill.status !== "locked_suspended" && Number(skill.effective_level || 0) >= 2.0
      ? (() => {
          const tier =
            skill.effective_level >= 4.0
              ? "gold"
              : skill.effective_level >= 3.0
                ? "solid"
                : "preview";
          const badgeObj = {
            id: skill.id,
            kind: "skill",
            tier,
            name: skill.name,
            domain_icon: domain?.icon,
            badge_icon: skill.badge_icon,
          };
          const wrap = el("div", {
            class: "skill-modal-badge-wrap",
            title: formatBadgeTitle(badgeObj),
          });
          wrap.appendChild(createBadgeSvg(badgeObj, { size: 48 }));
          return wrap;
        })()
      : null;

  body.appendChild(
    el("div", { class: "skill-card-top" }, [
      el("div", { class: "skill-modal-summary-row" }, [
        skillBadgeNode,
        el("div", {}, [
          el("p", { class: "muted-copy", text: skill.summary }),
          el("div", { class: "chip-list", style: { marginTop: "8px" } }, [
            el("span", { class: "badge accent tabular", text: `${skill.xp_earned || 0} XP Earned` }),
            skill.skill_type === "habit" ? el("span", { class: "badge", text: "Habit Experiment" }) : null,
            skill.is_overridden ? el("span", { class: "badge info", text: "Customized" }) : null,
          ]),
        ]),
      ]),
      el("div", { class: statusPillClass, text: formatLevel(skill.effective_level) }),
    ])
  );

  // Conditional Lockout / Locked / Pending Peer Callouts
  if (skill.status === "locked_suspended") {
    const reqText = (skill.unmet_requirements || []).join(" · ");
    body.appendChild(
      el("div", { class: "callout-banner warning" }, [
        el("strong", {
          text: `Paused at Level ${formatLevel(skill.achieved_level)} — Prerequisite Missing`,
        }),
        el("span", {
          class: "muted-copy",
          text: `Your achieved progress is safely preserved in the ledger and will resume automatically once unmet prerequisites are re-earned${reqText ? `: ${reqText}` : "."}`,
        }),
      ])
    );
  } else if (skill.status === "locked") {
    const reqText = (skill.unmet_requirements || []).join(" · ") || "Complete prerequisite skills first.";
    body.appendChild(
      el("div", { class: "callout-banner info" }, [
        el("strong", { text: "Skill Locked" }),
        el("span", { class: "muted-copy", text: reqText }),
      ])
    );
  }

  if (
    skill.status !== "locked_suspended" &&
    Number(skill.pending_proposed_level) > Number(skill.effective_level || 0)
  ) {
    body.appendChild(
      el("div", { class: "callout-banner warning" }, [
        el("strong", {
          text: `Level Check Proposed: ${formatLevel(skill.pending_proposed_level)} — Awaiting Guide Confirmation`,
        }),
        el("span", {
          class: "muted-copy",
          text: "Shown as a dotted arc on the map until a Guide confirms or adjusts it.",
        }),
      ])
    );
  }

  if (skill.pending_peer_endorsement) {
    const p = skill.pending_peer_endorsement;
    const names = (p.approvers || []).map((a) => a.name).join(", ");
    body.appendChild(
      el("div", { class: "callout-banner info" }, [
        el("strong", {
          text: `${p.count} of ${p.required} Level 4 peer sign-offs toward Level ${formatLevel(p.target_level)}`,
        }),
        names
          ? el("span", { class: "muted-copy", text: `Endorsed by: ${names}. One more distinct Level 4 peer (or a Guide / Mentor) completes this level.` })
          : null,
      ])
    );
  }

  body.appendChild(actionRow);

  // Prerequisites & Downstream Unlocks
  const downstream = getDownstreamUnlocks(skill.id);
  const prereqChips = el("div", { class: "chip-list" });
  const collectPrereqIds = (node, out = []) => {
    if (!node || typeof node !== "object") return out;
    if (node.type === "skill_min" && node.skill_id) out.push(node.skill_id);
    if (Array.isArray(node.all_of)) node.all_of.forEach((c) => collectPrereqIds(c, out));
    if (Array.isArray(node.any_of)) node.any_of.forEach((c) => collectPrereqIds(c, out));
    return out;
  };
  const prereqIds = [...new Set(collectPrereqIds(skill.unlock_rules))];

  if (prereqIds.length || downstream.length) {
    prereqIds.forEach((pid) => {
      const ps = getSkillById(pid);
      if (ps) {
        prereqChips.appendChild(
          el("button", {
            type: "button",
            class: "chip-btn",
            text: `Req: ${ps.name} (${formatLevel(ps.effective_level)})`,
            onClick: () => openSkillModal(ps.id),
          })
        );
      }
    });
    downstream.forEach((ds) => {
      prereqChips.appendChild(
        el("button", {
          type: "button",
          class: "chip-btn",
          text: `Unlocks: ${ds.name}`,
          onClick: () => openSkillModal(ds.id),
        })
      );
    });
    if (prereqChips.childNodes.length > 0) {
      body.appendChild(
        el("div", { class: "field-group" }, [
          el("span", { class: "section-label", text: "Connections" }),
          prereqChips,
        ])
      );
    }
  }

  // Marzano 2.0 / 3.0 / 4.0 Scale
  const tiersWrap = el("div", { class: "scale-tiers" });
  const scale = skill.scale || {};
  [
    ["4.0", "Above & Beyond (Guide / Admin: 3.5–4.0)"],
    ["3.0", "Independent Mastery (Target)"],
    ["2.0", "Foundational Knowledge"],
  ].forEach(([scoreKey, fallbackTitle]) => {
    const tier = scale[scoreKey] || {};
    const numScore = Number(scoreKey);
    const isCurrent =
      skill.effective_level >= numScore &&
      (scoreKey === "4.0" || skill.effective_level < numScore + 1.0);
    const criteria = Array.isArray(tier.criteria) ? tier.criteria : [];
    tiersWrap.appendChild(
      el("div", { class: `scale-tier${isCurrent ? " current" : ""}` }, [
        el("div", { class: "scale-tier-head" }, [
          el("span", { class: "scale-score-tag", text: scoreKey }),
          el("strong", { text: tier.label || fallbackTitle }),
        ]),
        el(
          "ul",
          { class: "criteria-ul" },
          criteria.length
            ? criteria.map((c) => el("li", { text: c }))
            : [el("li", { text: "No criteria defined." })]
        ),
      ])
    );
  });

  body.appendChild(
    el("div", { class: "field-group" }, [
      el("span", { class: "section-label", text: "Marzano Proficiency Scale" }),
      tiersWrap,
    ])
  );

  // Derived Half-Step Legend (Collapsible via native <details>)
  const halfGrid = el(
    "div",
    { class: "half-step-grid" },
    HALF_STEP_GUIDE.map(([score, desc]) =>
      el("div", { class: "half-step-item" }, [
        el("strong", { class: "tabular", text: `${score}: ` }),
        el("span", { class: "muted-copy", text: desc }),
      ])
    )
  );
  body.appendChild(
    el("details", {}, [
      el("summary", {
        class: "field-label",
        style: { cursor: "pointer", padding: "6px 0" },
        text: "Derived Half-Step Guide (0.0 – 4.0)",
      }),
      halfGrid,
    ])
  );

  // Learn & Practice (Curated Learning Resources)
  if (Array.isArray(skill.resources) && skill.resources.length > 0) {
    const resourceCards = [];
    for (const res of skill.resources) {
      if (!res || typeof res !== "object" || !res.title) continue;
      const typeKey = String(res.type || "").toLowerCase();
      const modalityLabel = formatModalityLabel(typeKey);
      const modalityClass = ["book", "video", "guide", "interactive"].includes(typeKey)
        ? `resource-modality-pill modality-${typeKey}`
        : "resource-modality-pill";

      const titleNode = isSafeHttpsUrl(res.url)
        ? el("a", {
            class: "resource-title-link",
            href: res.url.trim(),
            target: "_blank",
            rel: "noopener noreferrer",
            text: `${res.title} ↗`,
          })
        : el("span", {
            class: "resource-title-text",
            text: res.title,
          });

      const metaChips = el("div", { class: "resource-meta-chips" });
      const ageLabel = formatAgeBand(res.age_band);
      if (ageLabel) {
        metaChips.appendChild(el("span", { class: "resource-meta-chip", text: ageLabel }));
      }
      if (res.duration_or_scope) {
        metaChips.appendChild(el("span", { class: "resource-meta-chip", text: res.duration_or_scope }));
      }
      const coversLabel = formatCoversLevels(res.covers_levels);
      if (coversLabel) {
        metaChips.appendChild(el("span", { class: "resource-meta-chip tabular", text: coversLabel }));
      }
      if (res.isbn) {
        metaChips.appendChild(el("span", { class: "resource-meta-chip tabular", text: `ISBN ${res.isbn}` }));
      }

      resourceCards.push(
        el("article", { class: "resource-card" }, [
          el("div", { class: "resource-card-top" }, [
            el("div", { class: "resource-title-wrap" }, [
              el("span", { class: modalityClass, text: modalityLabel }),
              titleNode,
            ]),
            res.co_review_recommended === true
              ? el("span", { class: "badge warning", text: "Best explored with a Guide" })
              : null,
          ]),
          res.author_or_source
            ? el("div", { class: "resource-author", text: res.author_or_source })
            : null,
          metaChips.childNodes.length > 0 ? metaChips : null,
          res.notes ? el("p", { class: "resource-notes", text: res.notes }) : null,
        ])
      );
    }

    if (resourceCards.length > 0) {
      body.appendChild(
        el("div", { class: "field-group" }, [
          el("span", { class: "section-label", text: "Learn & Practice" }),
          el("div", { class: "resources-list-stack" }, resourceCards),
        ])
      );
    }
  }

  // Endorsement History (Timestamp + Approver Name only)
  const endorsements = skill.endorsements || [];
  const historyList =
    endorsements.length === 0
      ? el("p", { class: "muted-copy", text: "No endorsements recorded yet." })
      : el(
          "div",
          { class: "slot-body" },
          endorsements.map((e) =>
            el("div", { class: "metro-list-item", style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" } }, [
              el("div", {}, [
                el("strong", { class: "tabular", text: `Level ${formatLevel(e.level)}` }),
                el("span", { text: ` · ${e.approver_name || `User #${e.approver_id}`}` }),
                el("span", {
                  class: `badge${e.approver_was_admin ? " accent" : ""}`,
                  style: { marginLeft: "8px" },
                  text: e.approver_was_admin ? "Guide / Admin" : "L4 Peer",
                }),
              ]),
              el("span", { class: "muted-copy tabular", text: formatDate(e.created_at) }),
            ])
          )
        );

  body.appendChild(
    el("div", { class: "field-group" }, [
      el("span", { class: "section-label", text: "Endorsement History" }),
      historyList,
    ])
  );

  openModal("skillModalBackdrop");
}

function openSignoffModal(skillId) {
  const state = appState.learnerState;
  const skill = getSkillById(skillId);
  if (!state || !skill) return;

  const titleEl = document.getElementById("signoffModalTitle");
  const body = document.getElementById("signoffModalBody");
  titleEl.textContent = `Sign Off: ${skill.name}`;
  clear(body);

  const eligibleAll =
    (state.eligible_approvers_by_skill && state.eligible_approvers_by_skill[skill.id]) || [];

  let selectedLevel = Math.min(4.0, Math.max(0.5, Number(skill.effective_level || 0) + 0.5));
  if (selectedLevel > 3.0 && !eligibleAll.some((a) => a.role === "admin")) {
    selectedLevel = 3.0;
  }
  let selectedApproverId = eligibleAll.length ? eligibleAll[0].id : null;

  const adminOnlyHint = el("p", {
    class: "muted-copy",
    text: "Levels 3.5 and 4.0 require a Guide / Mentor (Admin). Levels 0.5–3.0 accept a Guide / Mentor (Admin) or two distinct Level 4 peers.",
  });

  const levelGrid = el("div", { class: "level-grid-8" });
  const levelBtns = new Map();

  const approverGrid = el("div", { class: "chip-list" });
  const pinSection = el("div", { class: "field-group" });
  const loggedInAdminAction = el("div", { class: "card-actions-row" });

  let activePinPad = null;

  function renderApproversForLevel() {
    clear(approverGrid);
    clear(pinSection);
    clear(loggedInAdminAction);

    const requiresAdmin = selectedLevel > 3.0;
    const filtered = eligibleAll.filter((a) => !requiresAdmin || a.role === "admin");

    if (!filtered.some((a) => Number(a.id) === Number(selectedApproverId))) {
      selectedApproverId = filtered.length ? filtered[0].id : null;
    }

    if (filtered.length === 0) {
      approverGrid.appendChild(
        el("p", {
          class: "form-error",
          text: requiresAdmin
            ? "No Guide / Mentor (Admin) available for >3.0 sign-off."
            : "No eligible Guide / Mentor or Level 4 peer mentors available for this skill yet.",
        })
      );
      return;
    }

    filtered.forEach((approver) => {
      const isSelected = Number(approver.id) === Number(selectedApproverId);
      approverGrid.appendChild(
        el("button", {
          type: "button",
          class: `metro-btn sm${isSelected ? " active" : ""}`,
          text: `${approver.name} (${approver.role === "admin" ? "Guide / Admin" : "L4 Peer"})`,
          onClick: () => {
            selectedApproverId = approver.id;
            renderApproversForLevel();
          },
        })
      );
    });

    const chosen = filtered.find((a) => Number(a.id) === Number(selectedApproverId));
    const isLoggedInAdminSelf =
      appState.user &&
      appState.user.role === "admin" &&
      chosen &&
      Number(chosen.id) === Number(appState.user.id);

    if (isLoggedInAdminSelf) {
      loggedInAdminAction.appendChild(
        el("button", {
          type: "button",
          class: "metro-btn accent",
          style: { width: "100%" },
          text: `Approve Level ${formatLevel(selectedLevel)} as ${appState.user.name}`,
          onClick: async () => {
            await submitEndorsement(state.learner.id, skill.id, selectedLevel, appState.user.id, null);
          },
        })
      );
    } else if (chosen) {
      if (activePinPad) activePinPad.deactivate();
      activePinPad = createPinPad({
        submitLabel: `Approve Level ${formatLevel(selectedLevel)}`,
        autoSubmit: true,
        onSubmit: async (pin) => {
          await submitEndorsement(state.learner.id, skill.id, selectedLevel, chosen.id, pin);
        },
      });
      pinSection.appendChild(
        el("span", {
          class: "field-label",
          text: `${chosen.name}'s 4-Digit PIN (Learner stays signed in)`,
        })
      );
      pinSection.appendChild(activePinPad.el);
      activePinPad.activate();
    }
  }

  LEVELS_ALL.forEach((lvl) => {
    const b = el(
      "button",
      {
        type: "button",
        class: `metro-btn level-btn${lvl === selectedLevel ? " active" : ""}`,
        onClick: () => {
          selectedLevel = lvl;
          levelBtns.forEach((btnEl, k) => btnEl.classList.toggle("active", k === selectedLevel));
          renderApproversForLevel();
        },
      },
      [
        el("span", { class: "tabular", text: formatLevel(lvl) }),
        lvl > 3.0 ? el("small", { text: "Guide / Admin" }) : el("small", { text: "Peer / Guide" }),
      ]
    );
    levelBtns.set(lvl, b);
    levelGrid.appendChild(b);
  });

  async function submitEndorsement(learnerId, targetSkillId, level, approverId, approverPin) {
    const prevSkill = getSkillById(targetSkillId);
    const prevLevel = Number(prevSkill?.effective_level || 0);
    const prevDomain = prevSkill ? getDomainById(prevSkill.domain_id) : null;
    const prevDomainEarned = Boolean(prevDomain?.badge_earned);
    const prevHadGold = (appState.learnerState?.badges || []).some(
      (b) => b.kind === "skill" && b.tier === "gold"
    );

    const payload = {
      learner_id: learnerId,
      skill_id: targetSkillId,
      level,
      approver_id: approverId,
    };
    if (approverPin) payload.approver_pin = approverPin;
    const res = await apiFetch("/api/endorsements", {
      method: "POST",
      body: payload,
    });
    if (activePinPad) activePinPad.deactivate();
    closeModal("signoffModalBackdrop");
    await refreshLearnerState();

    const updatedSkill = getSkillById(targetSkillId) || res.skill;
    const newLevel = Number(updatedSkill ? updatedSkill.effective_level : level);
    const updatedDomain = updatedSkill ? getDomainById(updatedSkill.domain_id) : prevDomain;
    const newlyEarnedDomain = Boolean(updatedDomain?.badge_earned && !prevDomainEarned);
    const newlyGold = newLevel >= 4.0 && prevLevel < 4.0;
    const newlySolid = newLevel >= 3.0 && prevLevel < 3.0 && !newlyGold;
    const newlyPreview = newLevel >= 2.0 && prevLevel < 2.0 && !newlySolid && !newlyGold;
    const firstPeerMentor = newlyGold && !prevHadGold;

    if (appState.view === "home") {
      renderHomeView();
    }
    if (appState.view === "tree" && appState.treeController) {
      appState.treeController.update(appState.learnerState);
      if (
        isViewingOwnLearnerState() &&
        (newlyGold || newlySolid || newlyPreview || newlyEarnedDomain || appState.learnerState?.celebrations?.pending_map?.has_any)
      ) {
        if (!document.getElementById("skillModalBackdrop").hidden) {
          closeModal("skillModalBackdrop");
        }
        maybePlayMapCelebration([targetSkillId]);
      }
    }
    if (!document.getElementById("skillModalBackdrop").hidden) {
      openSkillModal(targetSkillId);
    }

    if (updatedSkill && updatedSkill.pending_peer_endorsement && updatedSkill.effective_level < level) {
      const p = updatedSkill.pending_peer_endorsement;
      showToast(`Recorded ${p.count}/${p.required} L4 peer sign-off for ${formatLevel(p.target_level)}.`);
    } else if (newlyEarnedDomain && updatedDomain) {
      showShineToast(
        {
          id: updatedDomain.id,
          kind: "domain",
          tier: "solid",
          name: updatedDomain.name,
          domain_icon: updatedDomain.icon,
          badge_icon: updatedDomain.badge_icon,
        },
        `Domain Badge Earned: ${updatedDomain.name}!`,
        firstPeerMentor
          ? `${skill.name} reached 4.0 · Peer Mentor unlocked!`
          : `All enabled skills in ${updatedDomain.name} reached 3.0+.`
      );
    } else if (newlyGold) {
      showShineToast(
        {
          id: skill.id,
          kind: "skill",
          tier: "gold",
          name: skill.name,
          domain_icon: updatedDomain?.icon,
          badge_icon: updatedSkill?.badge_icon,
        },
        `Mastered 4.0: ${skill.name}`,
        firstPeerMentor
          ? "Peer Mentor unlocked — you can now sign off peers up to 3.0!"
          : "Gold badge earned!"
      );
    } else if (newlySolid) {
      showShineToast(
        {
          id: skill.id,
          kind: "skill",
          tier: "solid",
          name: skill.name,
          domain_icon: updatedDomain?.icon,
          badge_icon: updatedSkill?.badge_icon,
        },
        `Badge Earned: ${skill.name}`,
        `Independent mastery reached at Level ${formatLevel(newLevel)}.`
      );
    } else if (newlyPreview) {
      showShineToast(
        {
          id: skill.id,
          kind: "skill",
          tier: "preview",
          name: skill.name,
          domain_icon: updatedDomain?.icon,
          badge_icon: updatedSkill?.badge_icon,
        },
        `Foundations Ready (2.0): ${skill.name}`,
        "Badge outline unlocked — prove it independently at 3.0 to stamp it solid!"
      );
    } else {
      showToast(`${skill.name} updated to Level ${formatLevel(newLevel)}!`);
    }
  }

  body.appendChild(adminOnlyHint);
  body.appendChild(
    el("div", { class: "field-group" }, [
      el("span", { class: "field-label", text: "1. Select Mastery Level" }),
      levelGrid,
    ])
  );
  body.appendChild(
    el("div", { class: "field-group" }, [
      el("span", { class: "field-label", text: "2. Select Approver" }),
      approverGrid,
    ])
  );
  body.appendChild(loggedInAdminAction);
  body.appendChild(pinSection);

  renderApproversForLevel();
  openModal("signoffModalBackdrop", () => {
    if (activePinPad) activePinPad.deactivate();
  });
}

// ============================================================================
// Domain Placement Check Modal v2 (Max 2.0, Single-Skill & Pre-Screen, Instant Shine)
// ============================================================================

function getShineTierLabel(level) {
  const lvl = clampQuizLevel(level);
  if (lvl >= 2.0) return "Pre-Flight Ready for Level 2.0";
  if (lvl >= 1.5) return "Strong Foundations — Level 1.5";
  if (lvl >= 1.0) return "Developing Foundations — Level 1.0";
  if (lvl >= 0.5) return "Getting Started — Level 0.5";
  return "Fresh Start at Level 0.0";
}

function evaluateSkillUnlockRule(rule, getProjectedLevel) {
  if (!rule || typeof rule !== "object") return true;
  if (Array.isArray(rule.all_of)) {
    return rule.all_of.every((child) => evaluateSkillUnlockRule(child, getProjectedLevel));
  }
  if (Array.isArray(rule.any_of)) {
    if (rule.any_of.length === 0) return true;
    return rule.any_of.some((child) => evaluateSkillUnlockRule(child, getProjectedLevel));
  }
  if (rule.type === "skill_min" && rule.skill_id) {
    const reqLvl = Number(rule.min_level) || 0;
    return Number(getProjectedLevel(rule.skill_id) || 0) >= reqLvl;
  }
  if (rule.type === "domain_unlocked" && rule.domain_id) {
    const dom = getDomainById(rule.domain_id);
    return !dom || Boolean(dom.unlocked);
  }
  if (rule.type === "domain_count" && rule.domain_id) {
    const reqLvl = Number(rule.min_level) || 0;
    const reqCount = Number(rule.count) || 1;
    const skills = (appState.learnerState && appState.learnerState.skills) || [];
    const met = skills.filter(
      (s) => s.domain_id === rule.domain_id && Number(getProjectedLevel(s.id) || 0) >= reqLvl
    ).length;
    return met >= reqCount;
  }
  if (rule.type === "ring_breadth") {
    const rb = appState.learnerState && appState.learnerState.ring_breadth;
    const ringKey = String(rule.ring || 1);
    const info = rb && (rb[ringKey] || rb[Number(ringKey)]);
    return !info || Boolean(info.roots_ready_2);
  }
  return true;
}

function extractSkillMinRefs(rule, out = [], seen = new Set()) {
  if (!rule || typeof rule !== "object") return out;
  if (Array.isArray(rule.all_of)) {
    rule.all_of.forEach((c) => extractSkillMinRefs(c, out, seen));
  }
  if (Array.isArray(rule.any_of)) {
    rule.any_of.forEach((c) => extractSkillMinRefs(c, out, seen));
  }
  if (rule.type === "skill_min" && rule.skill_id && !seen.has(rule.skill_id)) {
    seen.add(rule.skill_id);
    out.push({ skill_id: rule.skill_id, min_level: Number(rule.min_level) || 0 });
  }
  return out;
}

function sortSkillIdsTopologically(skillIds, orderIndexMap) {
  const idSet = new Set(skillIds);
  const inDegree = new Map();
  const dependents = new Map();
  for (const sid of idSet) {
    inDegree.set(sid, 0);
    dependents.set(sid, []);
  }
  for (const sid of idSet) {
    const sk = getSkillById(sid);
    const refs = extractSkillMinRefs(sk && sk.unlock_rules);
    for (const ref of refs) {
      if (ref.skill_id !== sid && idSet.has(ref.skill_id)) {
        inDegree.set(sid, (inDegree.get(sid) || 0) + 1);
        dependents.get(ref.skill_id).push(sid);
      }
    }
  }
  const byOrder = (a, b) => (orderIndexMap.get(a) ?? 9999) - (orderIndexMap.get(b) ?? 9999);
  const ready = Array.from(idSet).filter((sid) => (inDegree.get(sid) || 0) === 0).sort(byOrder);
  const sorted = [];
  while (ready.length > 0) {
    const curr = ready.shift();
    sorted.push(curr);
    for (const dep of dependents.get(curr) || []) {
      const nextDeg = (inDegree.get(dep) || 1) - 1;
      inDegree.set(dep, nextDeg);
      if (nextDeg === 0) {
        ready.push(dep);
        ready.sort(byOrder);
      }
    }
  }
  if (sorted.length < idSet.size) {
    for (const sid of Array.from(idSet).sort(byOrder)) {
      if (!sorted.includes(sid)) sorted.push(sid);
    }
  }
  return sorted;
}

async function openQuizModal(domainId, { focusSkillId = null } = {}) {
  const eyebrowEl = document.getElementById("quizModalEyebrow");
  const titleEl = document.getElementById("quizModalTitle");
  const body = document.getElementById("quizModalBody");
  const domain = getDomainById(domainId);
  const focusSkill = focusSkillId ? getSkillById(focusSkillId) : null;

  if (eyebrowEl) {
    eyebrowEl.textContent = focusSkillId
      ? "Level Check · Up to 2.0 (No Grade)"
      : "Level Check · Find Your Starting Point (Up to 2.0)";
  }
  titleEl.textContent = focusSkill
    ? `${focusSkill.name} — Level Check`
    : domain
      ? `${domain.name} — Level Check`
      : "Level Check";

  let activeQuizPinPad = null;
  function deactivateQuizPinPad() {
    if (activeQuizPinPad) {
      activeQuizPinPad.deactivate();
      activeQuizPinPad = null;
    }
  }

  clear(body);
  body.appendChild(el("p", { class: "muted-copy", text: "Loading check questions…" }));
  openModal("quizModalBackdrop", deactivateQuizPinPad);

  const learnerQuery =
    appState.user && appState.user.role === "admin" && appState.inspectingLearnerId
      ? `?learner_id=${encodeURIComponent(appState.inspectingLearnerId)}`
      : "";

  let quiz;
  try {
    quiz = await apiFetch(`/api/domains/${encodeURIComponent(domainId)}/quiz${learnerQuery}`);
  } catch (err) {
    clear(body);
    body.appendChild(el("p", { class: "form-error", text: err.message }));
    return;
  }

  const latestSub =
    quiz.latest_submission && Array.isArray(quiz.latest_submission.proposals)
      ? quiz.latest_submission
      : null;

  async function refreshAfterQuizAction(toastMsg, { confirmed = false, sourceSkillIds = null } = {}) {
    deactivateQuizPinPad();
    closeModal("quizModalBackdrop");
    await refreshLearnerState();
    if (appState.view === "home") renderHomeView();
    if (appState.view === "tree" && appState.treeController) {
      appState.treeController.update(appState.learnerState);
      if (confirmed && isViewingOwnLearnerState()) {
        if (!document.getElementById("skillModalBackdrop").hidden) {
          closeModal("skillModalBackdrop");
        }
        maybePlayMapCelebration(sourceSkillIds);
      }
    }
    if (focusSkillId && !document.getElementById("skillModalBackdrop").hidden) {
      openSkillModal(focusSkillId);
    }
    showToast(toastMsg);
  }

  async function submitQuizProposals(proposals, { approverId = null, approverPin = null, confirmImmediately = false } = {}) {
    const cleanProposals = proposals
      .filter((p) => p && p.skill_id && clampQuizLevel(p.proposed_level) > 0)
      .map((p) => {
        const item = {
          skill_id: p.skill_id,
          proposed_level: clampQuizLevel(p.proposed_level),
        };
        if (p.score) item.score = String(p.score);
        if (p.safety_review_required === true) item.safety_review_required = true;
        return item;
      });

    if (cleanProposals.length === 0) {
      throw new Error("No skill levels above 0.0 to submit yet.");
    }

    const payload = { proposals: cleanProposals };
    if (appState.user && appState.user.role === "admin" && appState.inspectingLearnerId) {
      payload.learner_id = Number(appState.inspectingLearnerId);
    }
    if (confirmImmediately) {
      payload.confirm_immediately = true;
    } else if (approverId != null && approverPin) {
      payload.approver_id = approverId;
      payload.approver_pin = approverPin;
    }

    const res = await apiFetch(`/api/domains/${encodeURIComponent(domainId)}/quiz/submit`, {
      method: "POST",
      body: payload,
    });

    if (res && res.confirmed) {
      const count = res.endorsed_count || cleanProposals.length;
      await refreshAfterQuizAction(
        `Confirmed! ${count} skill${count === 1 ? "" : "s"} updated — XP awarded!`,
        { confirmed: true, sourceSkillIds: cleanProposals.map((p) => p.skill_id) }
      );
    } else {
      await refreshAfterQuizAction(
        latestSub && latestSub.status === "pending"
          ? "Level Check updated and sent for Guide confirmation."
          : "Level Check sent to your Guide for quick confirmation!"
      );
    }
  }

  function buildInlineConfirmPanel(proposals) {
    const container = el("div", { class: "field-group" });
    const isLoggedInAdmin = Boolean(appState.user && appState.user.role === "admin");

    if (isLoggedInAdmin) {
      container.appendChild(
        el("button", {
          type: "button",
          class: "metro-btn accent",
          text: `Confirm Now as ${appState.user.name} (1-Click)`,
          onClick: async () => {
            try {
              await submitQuizProposals(proposals, { confirmImmediately: true });
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        })
      );
      return container;
    }

    let expanded = false;
    let selectedGuideId = null;
    let guides = [];
    const panelSlot = el("div", {});

    async function renderPinPanel() {
      deactivateQuizPinPad();
      clear(panelSlot);
      if (!expanded) return;

      if (guides.length === 0) {
        panelSlot.appendChild(el("p", { class: "muted-copy", text: "Loading Guides…" }));
        guides = await getGuideProfiles();
        clear(panelSlot);
      }

      if (guides.length === 0) {
        panelSlot.appendChild(
          el("p", {
            class: "form-error",
            text: "No Guide / Mentor (Admin) profiles found. Use Submit for Guide Review instead.",
          })
        );
        return;
      }

      if (!guides.some((g) => Number(g.id) === Number(selectedGuideId))) {
        selectedGuideId = guides[0].id;
      }

      const guideButtons = el(
        "div",
        { class: "chip-list" },
        guides.map((g) =>
          el("button", {
            type: "button",
            class: `metro-btn sm${Number(g.id) === Number(selectedGuideId) ? " active" : " subtle"}`,
            text: `${g.name} (Guide)`,
            onClick: () => {
              selectedGuideId = g.id;
              renderPinPanel();
            },
          })
        )
      );

      const chosen = guides.find((g) => Number(g.id) === Number(selectedGuideId)) || guides[0];
      activeQuizPinPad = createPinPad({
        submitLabel: "Confirm & Award XP",
        autoSubmit: true,
        onSubmit: async (pin) => {
          await submitQuizProposals(proposals, {
            approverId: chosen.id,
            approverPin: pin,
          });
        },
        onCancel: () => {
          expanded = false;
          toggleBtn.textContent = "Confirm Now with Guide PIN";
          renderPinPanel();
        },
      });

      panelSlot.appendChild(
        el("div", { class: "quiz-inline-confirm-box" }, [
          el("div", {}, [
            el("span", { class: "section-label", text: "Instant Guide Confirmation" }),
            el("p", {
              class: "muted-copy",
              text: "Pick a nearby Guide and enter their 4-digit PIN to confirm right now and bloom unlocked skills immediately.",
            }),
          ]),
          guideButtons,
          el("span", {
            class: "field-label",
            text: `${chosen.name}'s 4-Digit PIN (Learner stays signed in)`,
          }),
          activeQuizPinPad.el,
        ])
      );
      activeQuizPinPad.activate();
    }

    const toggleBtn = el("button", {
      type: "button",
      class: "metro-btn accent",
      text: "Confirm Now with Guide PIN",
      onClick: () => {
        expanded = !expanded;
        toggleBtn.textContent = expanded ? "Hide Guide PIN Pad" : "Confirm Now with Guide PIN";
        renderPinPanel();
      },
    });

    container.appendChild(toggleBtn);
    container.appendChild(panelSlot);
    return container;
  }

  // ---- Branch 1: Level Check v2 (`schema_version === 2` / `skill_checks`) ----
  const isV2 = quiz.schema_version === 2 || Array.isArray(quiz.skill_checks);

  if (isV2) {
    const rawChecks = (Array.isArray(quiz.skill_checks) ? quiz.skill_checks : []).filter(
      (sc) => sc && sc.skill_id && Array.isArray(sc.questions) && sc.questions.length > 0
    );

    if (rawChecks.length === 0) {
      clear(body);
      body.appendChild(el("p", { class: "muted-copy", text: "No check questions available for this domain yet." }));
      return;
    }

    const checkById = new Map(rawChecks.map((sc) => [sc.skill_id, sc]));
    const checkOrderMap = new Map(rawChecks.map((sc, idx) => [sc.skill_id, idx]));
    const topoAllIds = sortSkillIdsTopologically(
      rawChecks.map((sc) => sc.skill_id),
      checkOrderMap
    );
    const allChecks = topoAllIds.map((sid) => checkById.get(sid)).filter(Boolean);

    const isSingleSkillMode = Boolean(focusSkillId);
    let selectedSkillIds = new Set();

    if (isSingleSkillMode) {
      const match = checkById.get(focusSkillId);
      if (!match) {
        clear(body);
        body.appendChild(
          el("p", { class: "muted-copy", text: "No Level Check questions found for this skill yet." })
        );
        return;
      }
      selectedSkillIds.add(match.skill_id);
    }

    let step = isSingleSkillMode ? "questions" : "prescreen"; // "prescreen" | "questions" | "results"
    let currentQIdx = 0;
    const answersByQId = new Map();
    const shuffledOptionsByQId = new Map();
    const finalizedSkillIds = new Set();
    let skipBannerMessage = null;

    function getConfirmedLevel(sid) {
      const sk = getSkillById(sid);
      return sk ? Number(sk.effective_level || 0) : 0;
    }

    function makePrescreenProjector(selSet, excludeSkillId = null) {
      return (sid) => {
        const eff = getConfirmedLevel(sid);
        if (sid !== excludeSkillId && selSet.has(sid)) {
          return Math.max(eff, 2.0);
        }
        return eff;
      };
    }

    function isReachableInPrescreen(sid, selSet = selectedSkillIds) {
      const sk = getSkillById(sid);
      if (!sk || !sk.unlock_rules) return true;
      return evaluateSkillUnlockRule(sk.unlock_rules, makePrescreenProjector(selSet, sid));
    }

    function pruneUnreachableSelections() {
      let changed = true;
      while (changed) {
        changed = false;
        for (const sid of Array.from(selectedSkillIds)) {
          if (!isReachableInPrescreen(sid, selectedSkillIds)) {
            selectedSkillIds.delete(sid);
            changed = true;
          }
        }
      }
    }

    function countAdditionalUnlocks(sid) {
      if (selectedSkillIds.has(sid) || getConfirmedLevel(sid) >= 2.0) return 0;
      const before = new Set(
        allChecks.filter((sc) => isReachableInPrescreen(sc.skill_id, selectedSkillIds)).map((sc) => sc.skill_id)
      );
      const nextSel = new Set(selectedSkillIds);
      nextSel.add(sid);
      let added = 0;
      for (const sc of allChecks) {
        if (!before.has(sc.skill_id) && isReachableInPrescreen(sc.skill_id, nextSel)) {
          added += 1;
        }
      }
      return added;
    }

    function getOrderedSelectedChecks() {
      const orderedIds = sortSkillIdsTopologically(Array.from(selectedSkillIds), checkOrderMap);
      return orderedIds.map((sid) => checkById.get(sid)).filter(Boolean);
    }

    function computeLiveQueue() {
      const ordered = getOrderedSelectedChecks();
      const eligibleChecks = [];
      const eligibleIds = new Set();
      const skippedChecks = [];

      const liveLevel = (sid) => {
        const eff = getConfirmedLevel(sid);
        if (finalizedSkillIds.has(sid) && checkById.has(sid)) {
          const sc = checkById.get(sid);
          const scored = scoreSkillCheck(sc.questions, answersByQId);
          return Math.max(eff, scored.proposed_level);
        }
        if (eligibleIds.has(sid)) {
          return Math.max(eff, 2.0);
        }
        return eff;
      };

      for (const sc of ordered) {
        const sid = sc.skill_id;
        const sk = getSkillById(sid);
        const isEligible =
          isSingleSkillMode ||
          !sk ||
          !sk.unlock_rules ||
          evaluateSkillUnlockRule(sk.unlock_rules, (other) => (other === sid ? getConfirmedLevel(sid) : liveLevel(other)));

        if (isEligible) {
          eligibleChecks.push(sc);
          eligibleIds.add(sid);
        } else {
          const refs = extractSkillMinRefs(sk && sk.unlock_rules);
          const unmetNames = refs
            .filter((r) => liveLevel(r.skill_id) < r.min_level)
            .map((r) => {
              const pSk = getSkillById(r.skill_id);
              return (pSk && pSk.name) || r.skill_id;
            });
          skippedChecks.push({ skillCheck: sc, skill: sk, unmetNames });
        }
      }

      return { ordered, eligibleChecks, skippedChecks };
    }

    function prepareAttempt() {
      answersByQId.clear();
      shuffledOptionsByQId.clear();
      finalizedSkillIds.clear();
      skipBannerMessage = null;
      currentQIdx = 0;
      for (const sc of getOrderedSelectedChecks()) {
        for (const q of sc.questions) {
          shuffledOptionsByQId.set(q.id, shuffleQuestionOptions(q.options));
        }
      }
    }

    if (isSingleSkillMode) {
      prepareAttempt();
    }

    function renderV2() {
      deactivateQuizPinPad();
      clear(body);

      // Step 1: Progressive Prerequisite-Gated Pre-Screen Tree
      if (step === "prescreen") {
        pruneUnreachableSelections();

        if (latestSub && latestSub.status === "pending") {
          body.appendChild(
            el("div", { class: "banner-info" }, [
              el("strong", { text: "Pending Guide Confirmation" }),
              el("span", {
                text: " — You have a previous Level Check waiting for Guide confirmation. Completing a new one will update it cleanly.",
              }),
            ])
          );
        }

        const reachableChecks = allChecks.filter((sc) => isReachableInPrescreen(sc.skill_id));
        const reachableIds = new Set(reachableChecks.map((sc) => sc.skill_id));
        const projector = makePrescreenProjector(selectedSkillIds);

        body.appendChild(
          el("p", {
            class: "muted-copy",
            text:
              reachableChecks.length < allChecks.length
                ? "Start with the foundation skills you already know — checking a skill reveals the connected skills that build on it."
                : "Tap any skills you already know a bit about — everything else starts cleanly at 0.0.",
          })
        );

        const activeOrdered = getOrderedSelectedChecks();
        const selectedQuestionTotal = activeOrdered.reduce(
          (sum, sc) => sum + sc.questions.length,
          0
        );

        body.appendChild(
          el("div", { class: "quiz-prescreen-toolbar" }, [
            el("span", {
              class: "muted-copy tabular",
              text:
                selectedSkillIds.size > 0
                  ? `${selectedSkillIds.size} skill${selectedSkillIds.size === 1 ? "" : "s"} selected · ${selectedQuestionTotal} questions`
                  : "No skills selected yet",
            }),
            selectedSkillIds.size > 0
              ? el("div", { class: "chip-list" }, [
                  el("button", {
                    type: "button",
                    class: "quiz-link-btn",
                    text: "Clear",
                    onClick: () => {
                      selectedSkillIds.clear();
                      renderV2();
                    },
                  }),
                ])
              : null,
          ])
        );

        // Build parent -> children map among reachable checks so visual connectors reflect prerequisites
        const childrenByParent = new Map();
        const roots = [];
        const viaLabelBySkill = new Map();

        for (const sc of reachableChecks) {
          const sid = sc.skill_id;
          const sk = getSkillById(sid);
          const refs = extractSkillMinRefs(sk && sk.unlock_rules);
          const qualifyingParents = refs
            .filter(
              (r) =>
                r.skill_id !== sid &&
                reachableIds.has(r.skill_id) &&
                projector(r.skill_id) >= r.min_level
            )
            .map((r) => r.skill_id);

          if (qualifyingParents.length === 0) {
            roots.push(sc);
          } else {
            const isAllOfMulti =
              sk &&
              sk.unlock_rules &&
              Array.isArray(sk.unlock_rules.all_of) &&
              qualifyingParents.length > 1;
            let primaryParentId;
            if (isAllOfMulti) {
              // Place beneath the last prerequisite in topological order
              primaryParentId = qualifyingParents.reduce((best, pid) =>
                (checkOrderMap.get(pid) ?? 0) > (checkOrderMap.get(best) ?? 0) ? pid : best
              );
              const pNames = qualifyingParents.map((pid) => {
                const pSk = getSkillById(pid);
                return (pSk && pSk.name) || pid;
              });
              viaLabelBySkill.set(sid, `Requires ${pNames.join(" + ")}`);
            } else {
              // Prefer an explicitly selected parent, else the first already-earned parent
              primaryParentId =
                qualifyingParents.find((pid) => selectedSkillIds.has(pid)) || qualifyingParents[0];
              if (qualifyingParents.length > 1) {
                const pSk = getSkillById(primaryParentId);
                viaLabelBySkill.set(sid, `Via ${(pSk && pSk.name) || primaryParentId}`);
              }
            }
            if (!childrenByParent.has(primaryParentId)) {
              childrenByParent.set(primaryParentId, []);
            }
            childrenByParent.get(primaryParentId).push(sc);
          }
        }

        function renderPrescreenBranch(sc) {
          const sid = sc.skill_id;
          const sk = getSkillById(sid);
          const lvl = getConfirmedLevel(sid);
          const alreadyReady = lvl >= 2.0;
          const isSelected = selectedSkillIds.has(sid);
          const extraUnlocks = countAdditionalUnlocks(sid);
          const viaLabel = viaLabelBySkill.get(sid);
          const childChecks = childrenByParent.get(sid) || [];

          const badges = [
            el("span", { class: "badge tabular", text: `${sc.questions.length} Qs` }),
            alreadyReady
              ? el("span", { class: "badge success tabular", text: `Already ${formatLevel(lvl)}` })
              : el("span", { class: "badge tabular", text: `Current ${formatLevel(lvl)}` }),
          ];
          if (extraUnlocks > 0) {
            badges.push(
              el("span", {
                class: "badge accent",
                text: `Unlocks ${extraUnlocks} more →`,
              })
            );
          } else if (viaLabel) {
            badges.push(el("span", { class: "badge", text: viaLabel }));
          }

          const cardBtn = el(
            "button",
            {
              type: "button",
              class: `quiz-prescreen-card${isSelected ? " selected" : ""}${alreadyReady ? " already-ready" : ""}`,
              "aria-pressed": String(isSelected),
              onClick: () => {
                if (selectedSkillIds.has(sid)) {
                  selectedSkillIds.delete(sid);
                  pruneUnreachableSelections();
                } else {
                  selectedSkillIds.add(sid);
                }
                renderV2();
              },
            },
            [
              el("div", { class: "quiz-prescreen-card-top" }, [
                el("strong", { text: (sk && sk.name) || sid }),
                el("span", {
                  class: "quiz-prescreen-check",
                  "aria-hidden": "true",
                  text: isSelected ? "✓" : "",
                }),
              ]),
              el("div", { class: "chip-list" }, badges),
            ]
          );

          const itemWrap = el("div", { class: "quiz-branch-item" }, [cardBtn]);
          if (childChecks.length > 0) {
            const branchList = el(
              "div",
              { class: "quiz-branch-children" },
              childChecks.map((childSc) => renderPrescreenBranch(childSc))
            );
            itemWrap.appendChild(branchList);
          }
          return itemWrap;
        }

        const treeWrap = el(
          "div",
          { class: "quiz-prescreen-tree" },
          roots.map((rootSc) =>
            el("div", { class: "quiz-branch-group" }, [renderPrescreenBranch(rootSc)])
          )
        );
        body.appendChild(treeWrap);

        body.appendChild(
          el("div", { class: "admin-toolbar" }, [
            el("span", {
              class: "muted-copy",
              text:
                selectedSkillIds.size === 0
                  ? "Tap at least one skill to check, or close to start fresh at 0.0."
                  : "Short, zero-pressure check — prerequisites are checked first.",
            }),
            el("button", {
              type: "button",
              class: "metro-btn accent",
              disabled: selectedSkillIds.size === 0,
              text: `Start Level Check (${selectedQuestionTotal} Qs) →`,
              onClick: () => {
                prepareAttempt();
                step = "questions";
                renderV2();
              },
            }),
          ])
        );
        return;
      }

      // Step 2: Objective Questions (Topological order + Live Adaptive Skip)
      const { ordered: orderedAllSelected, eligibleChecks, skippedChecks } = computeLiveQueue();
      const flatQuestions = [];
      eligibleChecks.forEach((sc) => {
        const sk = getSkillById(sc.skill_id);
        sc.questions.forEach((q, idx) => {
          flatQuestions.push({
            skillCheck: sc,
            skill: sk,
            question: q,
            skillQIndex: idx,
            skillQTotal: sc.questions.length,
          });
        });
      });

      if (step === "questions") {
        if (flatQuestions.length === 0) {
          step = "prescreen";
          renderV2();
          return;
        }
        if (currentQIdx >= flatQuestions.length) currentQIdx = flatQuestions.length - 1;
        if (currentQIdx < 0) currentQIdx = 0;

        const entry = flatQuestions[currentQIdx];
        const q = entry.question;
        const pct = Math.round(((currentQIdx + 1) / flatQuestions.length) * 100);

        if (skipBannerMessage) {
          body.appendChild(
            el("div", { class: "callout-banner info" }, [
              el("strong", { text: "Skipping follow-up skills for now" }),
              el("span", { class: "muted-copy", text: skipBannerMessage }),
            ])
          );
        }

        body.appendChild(
          el("div", { class: "field-group" }, [
            el("div", { class: "quiz-progress-head" }, [
              el("span", {
                class: "eyebrow tabular",
                text: `Question ${currentQIdx + 1} of ${flatQuestions.length}`,
              }),
              el("div", { class: "chip-list" }, [
                el("span", {
                  class: "badge accent",
                  text: (entry.skill && entry.skill.name) || entry.skillCheck.skill_id,
                }),
                q.critical_safety === true
                  ? el("span", { class: "badge warning", text: "Key Safety Rule" })
                  : null,
              ]),
            ]),
            el("div", { class: "quiz-progress-track", role: "progressbar", "aria-valuenow": String(pct), "aria-valuemin": "0", "aria-valuemax": "100" }, [
              el("div", { class: "quiz-progress-fill", style: { width: `${pct}%` } }),
            ]),
          ])
        );

        const opts = shuffledOptionsByQId.get(q.id) || shuffleQuestionOptions(q.options);
        if (!shuffledOptionsByQId.has(q.id)) shuffledOptionsByQId.set(q.id, opts);

        const chosenId = answersByQId.get(q.id);
        const optsWrap = el("div", { class: "quiz-options-list" });
        opts.forEach((opt, optIdx) => {
          const optKey = opt && opt._optKey != null ? String(opt._optKey) : getQuestionOptionKey(opt, optIdx);
          const isSelected = chosenId != null && String(chosenId) === optKey;
          const isUnsure = opt && opt.is_unsure === true;
          optsWrap.appendChild(
            el(
              "button",
              {
                type: "button",
                class: `quiz-option-btn${isSelected ? " selected" : ""}${isUnsure ? " unsure" : ""}`,
                "aria-pressed": String(isSelected),
                onClick: () => {
                  answersByQId.set(q.id, optKey);
                  renderV2();
                },
              },
              [el("span", { text: opt.label })]
            )
          );
        });

        body.appendChild(
          el("div", { class: "quiz-question-card" }, [
            el("strong", { text: q.prompt }),
            optsWrap,
          ])
        );

        const isLast = currentQIdx === flatQuestions.length - 1;
        const hasAnswer = answersByQId.has(q.id);

        const leftNav = el("div", { class: "chip-list" });
        if (currentQIdx > 0) {
          leftNav.appendChild(
            el("button", {
              type: "button",
              class: "metro-btn subtle",
              text: "← Previous",
              onClick: () => {
                skipBannerMessage = null;
                const prevEntry = flatQuestions[currentQIdx - 1];
                const prevSkillIdx = orderedAllSelected.findIndex(
                  (sc) => sc.skill_id === prevEntry.skillCheck.skill_id
                );
                if (prevSkillIdx >= 0) {
                  for (let i = prevSkillIdx; i < orderedAllSelected.length; i += 1) {
                    finalizedSkillIds.delete(orderedAllSelected[i].skill_id);
                  }
                }
                currentQIdx -= 1;
                renderV2();
              },
            })
          );
        } else if (!isSingleSkillMode) {
          leftNav.appendChild(
            el("button", {
              type: "button",
              class: "metro-btn subtle",
              text: "← Change Skills",
              onClick: () => {
                skipBannerMessage = null;
                finalizedSkillIds.clear();
                step = "prescreen";
                renderV2();
              },
            })
          );
        }

        body.appendChild(
          el("div", { class: "admin-toolbar" }, [
            leftNav,
            el("button", {
              type: "button",
              class: "metro-btn accent",
              disabled: !hasAnswer,
              text: isLast ? "See My Results →" : "Next Question →",
              onClick: () => {
                skipBannerMessage = null;
                const isLastInSkill = entry.skillQIndex === entry.skillQTotal - 1;
                if (isLastInSkill) {
                  const prevSkippedIds = new Set(skippedChecks.map((s) => s.skillCheck.skill_id));
                  finalizedSkillIds.add(entry.skillCheck.skill_id);
                  const updated = computeLiveQueue();
                  const newlySkipped = updated.skippedChecks.filter(
                    (s) => !prevSkippedIds.has(s.skillCheck.skill_id)
                  );
                  if (newlySkipped.length > 0) {
                    const parentName =
                      (entry.skill && entry.skill.name) || entry.skillCheck.skill_id;
                    const scored = scoreSkillCheck(entry.skillCheck.questions, answersByQId);
                    skipBannerMessage = `Nice start on ${parentName} (${formatLevel(scored.proposed_level)}) — reach 2.0 there first and ${newlySkipped.length} connected skill${newlySkipped.length === 1 ? "" : "s"} will open right up!`;
                  }
                  const updatedTotalQs = updated.eligibleChecks.reduce(
                    (sum, sc) => sum + sc.questions.length,
                    0
                  );
                  if (currentQIdx + 1 >= updatedTotalQs) {
                    step = "results";
                  } else {
                    currentQIdx += 1;
                  }
                } else if (isLast) {
                  step = "results";
                } else {
                  currentQIdx += 1;
                }
                renderV2();
              },
            }),
          ])
        );
        return;
      }

      // Step 3: Instant Shine Results + Explanations + Inline Guide PIN Confirm
      const results = eligibleChecks.map((sc) => {
        const sk = getSkillById(sc.skill_id);
        return {
          skillCheck: sc,
          skill: sk,
          ...scoreSkillCheck(sc.questions, answersByQId),
        };
      });

      const readyCount = results.filter((r) => r.proposed_level >= 2.0).length;
      const anyCredit = results.some((r) => r.proposed_level > 0);
      const totalPreviewXp = results.reduce((sum, r) => sum + xpForLevel(r.proposed_level), 0);

      let heroHeadline = "Fresh trail ahead!";
      let heroSub =
        "Review the quick explanations below, explore the Learn & Practice guides, and try again anytime.";
      if (readyCount > 0) {
        heroHeadline =
          results.length === 1
            ? `Pre-Flight Ready for Level 2.0! (+${xpForLevel(2.0)} XP)`
            : `Nice work! Pre-Flight Ready on ${readyCount} of ${results.length} skill${results.length === 1 ? "" : "s"}!`;
        heroSub =
          "Have your Guide confirm now with their PIN for instant XP & branch unlocks, or send it to their review queue.";
      } else if (anyCredit) {
        heroHeadline = `Great foundation! (+${totalPreviewXp} XP ready to confirm)`;
        heroSub =
          "Check the 1-sentence tips below, then confirm with a Guide or try again anytime to push for 2.0.";
      }

      body.appendChild(
        el("div", { class: "quiz-shine-hero" }, [
          el("strong", { text: heroHeadline }),
          el("span", { class: "muted-copy", text: heroSub }),
        ])
      );

      results.forEach((r) => {
        const skillName = (r.skill && r.skill.name) || r.skillCheck.skill_id;
        const xpVal = xpForLevel(r.proposed_level);
        const tierLabel = getShineTierLabel(r.proposed_level);
        const headlineText = `${r.score} — ${tierLabel}${xpVal > 0 ? ` (+${xpVal} XP)` : ""}`;

        const explanationItems = r.items.map((item, idx) => {
          const statusBadge = item.isCorrect
            ? el("span", { class: "badge success", text: "✓ Got It" })
            : item.isUnsure
              ? el("span", { class: "badge info", text: "Unsure" })
              : el("span", { class: "badge warning", text: "Review" });

          const children = [
            el("div", { class: "chip-list" }, [
              statusBadge,
              el("span", { class: "eyebrow", text: `Q${idx + 1}` }),
              item.criticalSafetyMissed
                ? el("span", { class: "badge warning", text: "Safety Rule" })
                : null,
            ]),
            el("strong", { text: item.question.prompt }),
          ];

          if (!item.isCorrect && item.correctOpt) {
            children.push(
              el("div", {
                class: "muted-copy",
                text: `Key answer: ${item.correctOpt.label}`,
              })
            );
          }

          if (item.question.explanation) {
            children.push(el("p", { class: "muted-copy", text: item.question.explanation }));
          }

          return el(
            "div",
            { class: `quiz-explanation-item ${item.isCorrect ? "correct" : "missed"}` },
            children
          );
        });

        const detailsEl = el(
          "details",
          {
            class: "quiz-explanations-details",
            open: r.correct < r.total,
          },
          [
            el("summary", {
              text: `Question Explanations (${r.correct}/${r.total} correct)`,
            }),
            el("div", { class: "quiz-explanation-list" }, explanationItems),
          ]
        );

        const cardChildren = [
          el("div", { class: "quiz-shine-head" }, [
            el("div", {}, [
              el("strong", { text: skillName }),
              el("div", { class: "muted-copy tabular", text: headlineText }),
            ]),
            el("div", { class: "chip-list" }, [
              el("span", {
                class: `badge${r.proposed_level >= 2.0 ? " accent" : ""} tabular`,
                text: `Level ${formatLevel(r.proposed_level)}`,
              }),
              xpVal > 0 ? el("span", { class: "badge success tabular", text: `+${xpVal} XP` }) : null,
            ]),
          ]),
        ];

        if (r.safety_review_required) {
          cardChildren.push(
            el("div", { class: "callout-banner warning" }, [
              el("strong", { text: "Safety Review Recommended" }),
              el("span", {
                class: "muted-copy",
                text: "A key life-safety question was missed or marked unsure, so this skill is capped at Level 1.0 until you and a Guide briefly talk through that safety rule together.",
              }),
            ])
          );
        }

        cardChildren.push(detailsEl);
        body.appendChild(
          el(
            "div",
            { class: `quiz-shine-card${r.proposed_level >= 2.0 ? " ready-2" : ""}` },
            cardChildren
          )
        );
      });

      if (skippedChecks.length > 0) {
        body.appendChild(
          el("div", { class: "quiz-skipped-card" }, [
            el("strong", {
              text: `Paused for Now (${skippedChecks.length} follow-up skill${skippedChecks.length === 1 ? "" : "s"})`,
            }),
            el("p", {
              class: "muted-copy",
              text: "Reach Level 2.0 on the prerequisite foundation first — these skills will unlock right away and you can check them anytime.",
            }),
            el(
              "ul",
              { class: "quiz-skipped-list" },
              skippedChecks.map((item) => {
                const name = (item.skill && item.skill.name) || item.skillCheck.skill_id;
                const reqText =
                  item.unmetNames.length > 0 ? ` (needs ${item.unmetNames.join(" + ")} 2.0)` : "";
                return el("li", { text: `${name}${reqText}` });
              })
            ),
          ])
        );
      }

      const submittableProposals = results
        .filter((r) => r.proposed_level > 0)
        .map((r) => ({
          skill_id: r.skillCheck.skill_id,
          proposed_level: r.proposed_level,
          score: r.score,
          safety_review_required: r.safety_review_required,
        }));

      const retryRow = el("div", { class: "card-actions-row" }, [
        el("button", {
          type: "button",
          class: "metro-btn subtle",
          text: "Try Again Anytime",
          onClick: () => {
            prepareAttempt();
            step = "questions";
            renderV2();
          },
        }),
        !isSingleSkillMode
          ? el("button", {
              type: "button",
              class: "metro-btn subtle",
              text: "Change Skills",
              onClick: () => {
                finalizedSkillIds.clear();
                skipBannerMessage = null;
                step = "prescreen";
                renderV2();
              },
            })
          : null,
        submittableProposals.length > 0
          ? el("button", {
              type: "button",
              class: "metro-btn",
              text: "Submit for Guide Review",
              onClick: async () => {
                try {
                  await submitQuizProposals(submittableProposals);
                } catch (err) {
                  showToast(err.message, "error");
                }
              },
            })
          : null,
      ]);

      body.appendChild(retryRow);

      if (submittableProposals.length > 0) {
        body.appendChild(buildInlineConfirmPanel(submittableProposals));
      }
    }

    renderV2();
    return;
  }

  // ---- Branch 2: Legacy v1 Fallback (`quiz.questions`, strictly clamped <= 2.0) ----
  const rawQuestions = Array.isArray(quiz.questions) ? quiz.questions : [];
  const filteredRaw = focusSkillId
    ? rawQuestions.filter((q) => q && q.skill_id === focusSkillId)
    : rawQuestions.filter((q) => q && q.skill_id);

  if (filteredRaw.length === 0) {
    clear(body);
    body.appendChild(el("p", { class: "muted-copy", text: "No check questions available for this domain yet." }));
    return;
  }

  const qBySkillId = new Map(filteredRaw.map((q) => [q.skill_id, q]));
  const qOrderMap = new Map(filteredRaw.map((q, idx) => [q.skill_id, idx]));
  const questions = sortSkillIdsTopologically(
    filteredRaw.map((q) => q.skill_id),
    qOrderMap
  )
    .map((sid) => qBySkillId.get(sid))
    .filter(Boolean);

  const answers = new Map(); // skill_id -> proposed_level (number <= 2.0 or null for skip)
  const selectedOptIdxBySkill = new Map(); // skill_id -> option index (prevents duplicate highlight when 3.0 clamps to 2.0)
  let step = "questions"; // "questions" | "review"

  function getV1ProjectedLevel(sid, excludeSid = null) {
    const sk = getSkillById(sid);
    const eff = sk ? Number(sk.effective_level || 0) : 0;
    if (sid !== excludeSid && answers.has(sid)) {
      const ans = answers.get(sid);
      if (ans !== null && ans !== undefined) {
        return Math.max(eff, clampQuizLevel(ans));
      }
    }
    return eff;
  }

  function isV1QuestionReachable(q) {
    if (focusSkillId) return true;
    const sk = getSkillById(q.skill_id);
    if (!sk || !sk.unlock_rules) return true;
    return evaluateSkillUnlockRule(sk.unlock_rules, (other) =>
      getV1ProjectedLevel(other, q.skill_id)
    );
  }

  function pruneUnreachableV1Answers() {
    if (focusSkillId) return;
    let changed = true;
    while (changed) {
      changed = false;
      for (const q of questions) {
        if (!isV1QuestionReachable(q)) {
          if (answers.has(q.skill_id) || selectedOptIdxBySkill.has(q.skill_id)) {
            answers.delete(q.skill_id);
            selectedOptIdxBySkill.delete(q.skill_id);
            changed = true;
          }
        }
      }
    }
  }

  if (latestSub && !focusSkillId) {
    for (const p of latestSub.proposals) {
      if (p && p.skill_id) {
        answers.set(p.skill_id, clampQuizLevel(p.proposed_level));
      }
    }
    pruneUnreachableV1Answers();
    step = "review";
  }

  function renderLegacyV1() {
    deactivateQuizPinPad();
    clear(body);
    pruneUnreachableV1Answers();

    const visibleQuestions = questions.filter((q) => isV1QuestionReachable(q));

    if (step === "questions") {
      body.appendChild(
        el("p", {
          class: "muted-copy",
          text:
            visibleQuestions.length < questions.length
              ? "Start with the foundation skills — reaching 2.0 on a foundation unlocks connected follow-up skills below."
              : "See which Level 2.0 foundations you already know (Level Checks cap at Level 2.0; Level 3.0+ is earned through live practice).",
        })
      );

      visibleQuestions.forEach((q, idx) => {
        const sk = getSkillById(q.skill_id);
        const refs = extractSkillMinRefs(sk && sk.unlock_rules).filter((r) => qBySkillId.has(r.skill_id));
        const viaNote =
          refs.length > 0
            ? `Connected to ${refs
                .map((r) => {
                  const pSk = getSkillById(r.skill_id);
                  return (pSk && pSk.name) || r.skill_id;
                })
                .join(" + ")}`
            : null;
        const qCard = el("div", { class: "quiz-question-card" }, [
          el("div", { class: "chip-list" }, [
            el("span", { class: "eyebrow", text: `Question ${idx + 1} of ${visibleQuestions.length}` }),
            viaNote ? el("span", { class: "badge accent", text: viaNote }) : null,
          ]),
          el("strong", { text: q.prompt }),
        ]);
        const optsWrap = el("div", { class: "quiz-options-list" });
        const selectedIdx = selectedOptIdxBySkill.get(q.skill_id);
        (q.options || []).forEach((opt, optIdx) => {
          const clamped = clampQuizLevel(opt.estimated_level);
          const isSelected = selectedIdx === optIdx;
          const btn = el(
            "button",
            {
              type: "button",
              class: `quiz-option-btn${isSelected ? " selected" : ""}`,
              onClick: () => {
                selectedOptIdxBySkill.set(q.skill_id, optIdx);
                answers.set(q.skill_id, clamped);
                pruneUnreachableV1Answers();
                renderLegacyV1();
              },
            },
            [
              el("span", { text: opt.label }),
              el("span", { class: "badge tabular", text: formatLevel(clamped) }),
            ]
          );
          optsWrap.appendChild(btn);
        });
        qCard.appendChild(optsWrap);
        body.appendChild(qCard);
      });

      const answeredCount = visibleQuestions.filter((q) => answers.has(q.skill_id)).length;
      body.appendChild(
        el("div", { class: "admin-toolbar" }, [
          el("span", {
            class: "muted-copy tabular",
            text: `${answeredCount} of ${visibleQuestions.length} answered`,
          }),
          el("button", {
            type: "button",
            class: "metro-btn accent",
            text: "Review Starting Levels →",
            onClick: () => {
              step = "review";
              renderLegacyV1();
            },
          }),
        ])
      );
      return;
    }

    if (latestSub && latestSub.status === "pending") {
      body.appendChild(
        el("div", { class: "banner-info" }, [
          el("strong", { text: "Pending Guide Review" }),
          el("span", {
            text: " — Your latest Level Check is loaded below (capped at 2.0). Adjust any level to update it, or try again anytime.",
          }),
        ])
      );
    } else if (latestSub && latestSub.status === "reviewed") {
      body.appendChild(
        el("div", { class: "banner-info" }, [
          el("strong", { text: "Previous Level Check Loaded" }),
          el("span", {
            text: " — Your last check was confirmed. Adjust any levels up to 2.0 or start fresh anytime.",
          }),
        ])
      );
    } else {
      body.appendChild(
        el("p", {
          class: "muted-copy",
          text: "Review your starting levels (max 2.0) before sending to a Guide or confirming with a Guide PIN.",
        })
      );
    }

    visibleQuestions.forEach((q) => {
      const skill = getSkillById(q.skill_id);
      const val = answers.has(q.skill_id) ? answers.get(q.skill_id) : 0.0;
      const controls = el("div", { class: "chip-list" });

      QUIZ_LEVELS.forEach((lvl) => {
        controls.appendChild(
          el("button", {
            type: "button",
            class: `metro-btn sm${val === lvl ? " active" : " subtle"}`,
            text: formatLevel(lvl),
            onClick: () => {
              answers.set(q.skill_id, lvl);
              pruneUnreachableV1Answers();
              renderLegacyV1();
            },
          })
        );
      });
      controls.appendChild(
        el("button", {
          type: "button",
          class: `metro-btn sm${val === null ? " active" : " subtle"}`,
          text: "Skip",
          onClick: () => {
            answers.set(q.skill_id, null);
            pruneUnreachableV1Answers();
            renderLegacyV1();
          },
        })
      );

      body.appendChild(
        el("div", { class: "quiz-question-card" }, [
          el("strong", { text: (skill && skill.name) || q.skill_id }),
          controls,
        ])
      );
    });

    const proposals = [];
    for (const q of visibleQuestions) {
      const chosen = answers.has(q.skill_id) ? answers.get(q.skill_id) : 0.0;
      if (chosen !== null && clampQuizLevel(chosen) > 0) {
        proposals.push({
          skill_id: q.skill_id,
          proposed_level: clampQuizLevel(chosen),
        });
      }
    }

    const leftActions = el("div", { class: "chip-list" }, [
      el("button", {
        type: "button",
        class: "metro-btn subtle",
        text: "← Edit Questions",
        onClick: () => {
          step = "questions";
          renderLegacyV1();
        },
      }),
      el("button", {
        type: "button",
        class: "metro-btn subtle",
        text: "Try Again Anytime",
        onClick: () => {
          answers.clear();
          selectedOptIdxBySkill.clear();
          step = "questions";
          renderLegacyV1();
        },
      }),
    ]);

    body.appendChild(
      el("div", { class: "admin-toolbar" }, [
        leftActions,
        el("button", {
          type: "button",
          class: "metro-btn",
          disabled: proposals.length === 0,
          text: latestSub && latestSub.status === "pending" ? "Update for Guide Review" : "Submit for Guide Review",
          onClick: async () => {
            try {
              await submitQuizProposals(proposals);
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        }),
      ])
    );

    if (proposals.length > 0) {
      body.appendChild(buildInlineConfirmPanel(proposals));
    }
  }

  renderLegacyV1();
}

// ============================================================================
// Admin Hub (5 Tabs)
// ============================================================================

async function renderAdminView() {
  const container = document.getElementById("adminView");
  clear(container);

  // Load admin user directory quietly so tabs & Inspect Tree have fresh names
  try {
    const userRes = await apiFetch("/api/admin/users");
    appState.adminUsers = userRes.users || [];
  } catch {
    appState.adminUsers = [];
  }

  const tabs = [
    ["placements", "Level Checks"],
    ["signoff", "Quick Sign-Off"],
    ["audit", "Audit & Rollback"],
    ["curriculum", "Curriculum & Sync"],
    ["people", "People & PINs"],
  ];

  const pivotBar = el("div", { class: "sub-pivots", role: "tablist" });
  tabs.forEach(([key, label]) => {
    pivotBar.appendChild(
      el("button", {
        type: "button",
        role: "tab",
        class: `pivot-tab${appState.adminTab === key ? " active" : ""}`,
        "aria-selected": String(appState.adminTab === key),
        text: label,
        onClick: () => {
          appState.adminTab = key;
          renderAdminView();
        },
      })
    );
  });

  const toolbar = el("div", { class: "admin-toolbar" }, [
    el("div", {}, [
      el("span", { class: "eyebrow", text: "Leadership Console" }),
      el("h2", { class: "section-title", text: "Admin Hub" }),
    ]),
    el("button", {
      type: "button",
      class: "metro-btn accent sm",
      text: "Inspect Learner Tree",
      onClick: () => {
        const firstLearner =
          appState.adminUsers.find((u) => u.role === "learner") || appState.user;
        openTreeView(firstLearner ? firstLearner.id : null);
      },
    }),
  ]);

  const tabContent = el("div", { class: "slot-body" });
  container.appendChild(toolbar);
  container.appendChild(pivotBar);
  container.appendChild(tabContent);

  if (appState.adminTab === "placements") {
    await renderAdminPlacementsTab(tabContent);
  } else if (appState.adminTab === "signoff") {
    await renderAdminSignoffTab(tabContent);
  } else if (appState.adminTab === "audit") {
    await renderAdminAuditTab(tabContent);
  } else if (appState.adminTab === "curriculum") {
    await renderAdminCurriculumTab(tabContent);
  } else if (appState.adminTab === "people") {
    await renderAdminPeopleTab(tabContent);
  }
}

// --- Tab 1: Pending Placement Reviews ---

async function renderAdminPlacementsTab(container) {
  container.appendChild(el("p", { class: "muted-copy", text: "Loading pending Level Checks…" }));
  const data = await apiFetch("/api/admin/placements");
  clear(container);

  const submissions = data.submissions || data.placements || [];
  if (submissions.length === 0) {
    container.appendChild(
      el("div", { class: "metro-slot" }, [
        el("p", { class: "muted-copy", text: "No pending Level Check submissions right now." }),
      ])
    );
    return;
  }

  submissions.forEach((sub) => {
    const proposals = sub.proposals || [];
    const decisions = new Map(
      proposals.map((p) => [p.skill_id, clampQuizLevel(p.proposed_level)])
    );

    const rowsWrap = el("div", { class: "slot-body" });
    proposals.forEach((p) => {
      const defaultLvl = clampQuizLevel(p.proposed_level);
      const overrideLevels = LEVELS_ALL.filter((lvl) => lvl > 2.0);
      const placementGroup = el(
        "optgroup",
        { label: "Level Check (0.0 – 2.0)" },
        QUIZ_LEVELS.map((lvl) => {
          const opt = el("option", {
            value: lvl,
            text: lvl === 0 ? "0.0 (Skip / Defer)" : `Approve ${formatLevel(lvl)}`,
          });
          if (Number(lvl) === Number(defaultLvl)) opt.selected = true;
          return opt;
        })
      );
      const overrideGroup = el(
        "optgroup",
        { label: "Direct Guide Override (2.5 – 4.0)" },
        overrideLevels.map((lvl) =>
          el("option", {
            value: lvl,
            text: `Override ${formatLevel(lvl)}`,
          })
        )
      );

      const select = el(
        "select",
        {
          class: "metro-select",
          style: { width: "auto", minWidth: "175px" },
          onChange: (evt) => {
            decisions.set(p.skill_id, Number(evt.target.value));
          },
        },
        [placementGroup, overrideGroup]
      );

      const titleRow = el("div", { class: "chip-list", style: { alignItems: "center" } }, [
        el("strong", { text: p.skill_name || p.skill_id }),
        p.score ? el("span", { class: "badge accent tabular", text: `Score ${p.score}` }) : null,
        p.safety_review_required === true
          ? el("span", { class: "badge warning", text: "Safety Review" })
          : null,
      ]);

      const subNote =
        p.safety_review_required === true
          ? `Proposed: ${formatLevel(defaultLvl)} · Review life-safety rule together before approving above 1.0`
          : `Proposed: ${formatLevel(defaultLvl)}`;

      rowsWrap.appendChild(
        el("div", {
          class: "metro-list-item",
          style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" },
        }, [
          el("div", {}, [
            titleRow,
            el("div", {
              class: "muted-copy",
              text: subNote,
            }),
          ]),
          select,
        ])
      );
    });

    const submitReview = async (useProposed) => {
      const payload = proposals.map((p) => ({
        skill_id: p.skill_id,
        approved_level: useProposed
          ? clampQuizLevel(p.proposed_level)
          : Number(decisions.get(p.skill_id) || 0),
      }));
      try {
        await apiFetch(`/api/admin/placements/${sub.id}/review`, {
          method: "POST",
          body: { decisions: payload },
        });
        showToast(`Reviewed Level Check for ${sub.learner_name || "learner"}.`);
        await renderAdminPlacementsTab(clear(container));
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    container.appendChild(
      el("div", { class: "metro-slot" }, [
        el("div", { class: "slot-header" }, [
          el("div", { class: "slot-title-group" }, [
            el("span", { class: "eyebrow", text: formatDate(sub.created_at) }),
            el("h3", {
              class: "slot-title",
              text: `${sub.learner_name || `Learner #${sub.learner_id}`} · ${sub.domain_name || sub.domain_id}`,
            }),
          ]),
          el("div", { class: "card-actions-row" }, [
            el("button", {
              type: "button",
              class: "metro-btn subtle sm",
              text: "Approve All Proposed",
              onClick: () => submitReview(true),
            }),
            el("button", {
              type: "button",
              class: "metro-btn accent sm",
              text: "Save Decisions",
              onClick: () => submitReview(false),
            }),
          ]),
        ]),
        rowsWrap,
      ])
    );
  });
}

// --- Tab 2: Admin Quick Sign-Off ---

async function renderAdminSignoffTab(container) {
  const users = appState.adminUsers;
  if (users.length === 0) {
    container.appendChild(el("p", { class: "muted-copy", text: "Add a learner in People & PINs first." }));
    return;
  }

  let targetLearnerId =
    (users.find((u) => u.role === "learner") || users[0]).id;
  let selectedDomainId = "";
  let searchQuery = "";
  let selectedSkillId = "";
  let selectedLevel = 3.0;

  const learnerSelect = el(
    "select",
    {
      class: "metro-select",
      onChange: async (evt) => {
        targetLearnerId = Number(evt.target.value);
        await loadAndRender();
      },
    },
    users.map((u) => {
      const opt = el("option", { value: u.id, text: `${u.name} (${u.role})` });
      if (Number(u.id) === Number(targetLearnerId)) opt.selected = true;
      return opt;
    })
  );

  const domainSelect = el("select", {
    class: "metro-select",
    onChange: () => {
      selectedDomainId = domainSelect.value;
      renderSkillList();
    },
  });

  const searchInput = el("input", {
    type: "search",
    class: "metro-input",
    placeholder: "Filter skills by name…",
    onInput: () => {
      searchQuery = searchInput.value.trim().toLowerCase();
      renderSkillList();
    },
  });

  const skillListWrap = el("div", { class: "slot-body" });
  const levelRow = el("div", { class: "chip-list" });
  let learnerData = null;

  function renderLevelButtons() {
    clear(levelRow);
    LEVELS_ALL.forEach((lvl) => {
      levelRow.appendChild(
        el("button", {
          type: "button",
          class: `metro-btn sm${selectedLevel === lvl ? " active" : " subtle"}`,
          text: formatLevel(lvl),
          onClick: () => {
            selectedLevel = lvl;
            renderLevelButtons();
          },
        })
      );
    });
  }

  function renderSkillList() {
    clear(skillListWrap);
    if (!learnerData) return;
    const filtered = (learnerData.skills || []).filter((s) => {
      if (selectedDomainId && s.domain_id !== selectedDomainId) return false;
      if (searchQuery && !s.name.toLowerCase().includes(searchQuery)) return false;
      return true;
    });

    if (!filtered.some((s) => s.id === selectedSkillId) && filtered.length) {
      selectedSkillId = filtered[0].id;
    }

    filtered.slice(0, 40).forEach((s) => {
      const isSelected = s.id === selectedSkillId;
      skillListWrap.appendChild(
        el("div", {
          class: "metro-list-item",
          style: {
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            flexWrap: "wrap",
            borderColor: isSelected ? "var(--accent)" : undefined,
          },
        }, [
          el("div", {}, [
            el("strong", { text: s.name }),
            el("div", {
              class: "muted-copy",
              text: `Current: ${formatLevel(s.effective_level)} · Status: ${s.status}`,
            }),
          ]),
          el("div", { class: "card-actions-row" }, [
            el("button", {
              type: "button",
              class: "metro-btn subtle sm",
              text: "Inspect",
              onClick: async () => {
                appState.inspectingLearnerId = targetLearnerId;
                appState.learnerState = learnerData;
                openSkillModal(s.id);
              },
            }),
            el("button", {
              type: "button",
              class: "metro-btn accent sm",
              disabled: s.status === "locked",
              text: `Grant ${formatLevel(selectedLevel)}`,
              onClick: async () => {
                try {
                  await apiFetch("/api/endorsements", {
                    method: "POST",
                    body: {
                      learner_id: targetLearnerId,
                      skill_id: s.id,
                      level: selectedLevel,
                    },
                  });
                  showToast(`Granted ${formatLevel(selectedLevel)} on ${s.name}.`);
                  await loadAndRender();
                } catch (err) {
                  showToast(err.message, "error");
                }
              },
            }),
          ]),
        ])
      );
    });
  }

  async function loadAndRender() {
    learnerData = await apiFetch(`/api/state?learner_id=${encodeURIComponent(targetLearnerId)}`);
    clear(domainSelect);
    domainSelect.appendChild(el("option", { value: "", text: "All Domains" }));
    (learnerData.domains || []).forEach((d) => {
      const opt = el("option", { value: d.id, text: d.name });
      if (d.id === selectedDomainId) opt.selected = true;
      domainSelect.appendChild(opt);
    });
    renderSkillList();
  }

  renderLevelButtons();
  container.appendChild(
    el("div", { class: "metro-slot" }, [
      el("div", { class: "slot-body" }, [
        el("div", { class: "form-grid" }, [
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Learner" }),
            learnerSelect,
          ]),
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Domain Filter" }),
            domainSelect,
          ]),
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Search Skill" }),
            searchInput,
          ]),
        ]),
        el("div", { class: "field-group" }, [
          el("span", { class: "field-label", text: "Level to Grant" }),
          levelRow,
        ]),
      ]),
    ])
  );
  container.appendChild(skillListWrap);
  await loadAndRender();
}

// --- Tab 3: Audit & Rollbacks ---

async function renderAdminAuditTab(container) {
  const users = appState.adminUsers;
  const f = appState.auditFilters;

  const qs = new URLSearchParams();
  if (f.approver_id) qs.set("approver_id", f.approver_id);
  if (f.learner_id) qs.set("learner_id", f.learner_id);
  if (f.skill_id) qs.set("skill_id", f.skill_id);
  qs.set("include_revoked", f.include_revoked ? "1" : "0");

  const auditData = await apiFetch(`/api/admin/audit?${qs.toString()}`);
  clear(container);

  // Rollback Builder Card
  let mode = "single";
  let approverA = users[0] ? String(users[0].id) : "";
  let approverB = users[1] ? String(users[1].id) : approverA;
  let skillFilter = "";
  let sinceTs = "";
  let untilTs = "";
  let reason = "";

  const previewBox = el("div", { class: "slot-body" });

  const renderPreview = () => {
    clear(previewBox);
    const prev = appState.rollbackPreview;
    if (!prev) return;
    const learners = prev.affected_learners || [];
    const endorsementCount =
      prev.affected_endorsement_count ?? prev.revoked_count ?? prev.affected_endorsements_count ?? 0;
    const totalSuspended =
      prev.total_newly_suspended ??
      learners.reduce((sum, l) => sum + ((l.newly_suspended_skills || []).length), 0);

    const dropItems = [];
    learners.forEach((l) => {
      const drops = l.skill_drops || [];
      const suspended = l.newly_suspended_skills || [];
      drops.forEach((d) => {
        dropItems.push(
          el("li", {
            text: `${l.learner_name || l.learner_id} · ${d.skill_name || d.skill_id}: ${formatLevel(d.before_effective)} → ${formatLevel(d.after_effective)}`,
          })
        );
      });
      suspended.forEach((s) => {
        dropItems.push(
          el("li", {
            text: `${l.learner_name || l.learner_id} · ${s.skill_name || s.skill_id}: paused at ${formatLevel(s.achieved_level)} (missing prerequisite)`,
          })
        );
      });
    });

    previewBox.appendChild(
      el("div", { class: "callout-banner warning" }, [
        el("strong", {
          text: `Dry-Run Preview: ${endorsementCount} endorsement(s) will be revoked`,
        }),
        el("span", {
          class: "muted-copy",
          text: `Affected learners: ${prev.affected_learner_count ?? learners.length}. Skill drops: ${prev.total_skill_drops ?? dropItems.length}. Newly suspended downstream skills: ${totalSuspended}.`,
        }),
        dropItems.length > 0
          ? el("ul", { class: "criteria-ul" }, dropItems.slice(0, 20))
          : null,
      ])
    );
  };

  const approverASelect = el(
    "select",
    { class: "metro-select", onChange: (e) => (approverA = e.target.value) },
    users.map((u) => el("option", { value: u.id, text: `${u.name} (${u.role})` }))
  );
  const approverBSelect = el(
    "select",
    { class: "metro-select", onChange: (e) => (approverB = e.target.value) },
    users.map((u) => el("option", { value: u.id, text: `${u.name} (${u.role})` }))
  );
  if (approverB) approverBSelect.value = approverB;

  const approverBGroup = el("div", { class: "field-group", hidden: true }, [
    el("label", { class: "field-label", text: "Approver B (Colluding Pair)" }),
    approverBSelect,
  ]);

  const modeSingleBtn = el("button", {
    type: "button",
    class: "metro-btn sm active",
    text: "Single Approver",
  });
  const modePairBtn = el("button", {
    type: "button",
    class: "metro-btn sm subtle",
    text: "Colluding Pair",
  });

  const setMode = (next) => {
    mode = next;
    modeSingleBtn.className = `metro-btn sm${mode === "single" ? " active" : " subtle"}`;
    modePairBtn.className = `metro-btn sm${mode === "pair" ? " active" : " subtle"}`;
    approverBGroup.hidden = mode !== "pair";
  };
  modeSingleBtn.addEventListener("click", () => setMode("single"));
  modePairBtn.addEventListener("click", () => setMode("pair"));

  const skillInput = el("input", {
    type: "text",
    class: "metro-input",
    placeholder: "Optional skill_id (e.g., outdoors-wilderness.fire-craft)",
    onInput: (e) => (skillFilter = e.target.value.trim()),
  });
  const sinceInput = el("input", {
    type: "text",
    class: "metro-input",
    placeholder: "Since ISO timestamp (optional)",
    onInput: (e) => (sinceTs = e.target.value.trim()),
  });
  const untilInput = el("input", {
    type: "text",
    class: "metro-input",
    placeholder: "Until ISO timestamp (optional)",
    onInput: (e) => (untilTs = e.target.value.trim()),
  });
  const reasonInput = el("input", {
    type: "text",
    class: "metro-input",
    placeholder: "Audit reason (e.g., Colluding pair sign-off review)",
    onInput: (e) => (reason = e.target.value.trim()),
  });

  const buildRollbackBody = () => {
    const body = {
      mode,
      target_approver_a: Number(approverA),
      reason,
    };
    if (mode === "pair") body.target_approver_b = Number(approverB);
    if (skillFilter) body.skill_id = skillFilter;
    if (sinceTs) body.since_ts = sinceTs;
    if (untilTs) body.until_ts = untilTs;
    return body;
  };

  container.appendChild(
    el("div", { class: "metro-slot" }, [
      el("div", { class: "slot-header" }, [
        el("h3", { class: "slot-title", text: "Audit Rollback Builder" }),
        el("div", { class: "card-actions-row" }, [modeSingleBtn, modePairBtn]),
      ]),
      el("div", { class: "slot-body" }, [
        el("div", { class: "form-grid" }, [
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Approver A" }),
            approverASelect,
          ]),
          approverBGroup,
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Skill ID (optional)" }),
            skillInput,
          ]),
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Since UTC (optional)" }),
            sinceInput,
          ]),
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Until UTC (optional)" }),
            untilInput,
          ]),
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Reason" }),
            reasonInput,
          ]),
        ]),
        el("div", { class: "card-actions-row" }, [
          el("button", {
            type: "button",
            class: "metro-btn",
            text: "Preview Impact (Dry Run)",
            onClick: async () => {
              try {
                appState.rollbackPreview = await apiFetch("/api/admin/rollbacks/preview", {
                  method: "POST",
                  body: buildRollbackBody(),
                });
                renderPreview();
              } catch (err) {
                showToast(err.message, "error");
              }
            },
          }),
          el("button", {
            type: "button",
            class: "metro-btn danger",
            text: "Commit Rollback",
            onClick: async () => {
              try {
                const res = await apiFetch("/api/admin/rollbacks", {
                  method: "POST",
                  body: buildRollbackBody(),
                });
                appState.rollbackPreview = null;
                showToast(`Committed rollback batch #${res.batch ? res.batch.id : ""}.`);
                await renderAdminAuditTab(clear(container));
              } catch (err) {
                showToast(err.message, "error");
              }
            },
          }),
        ]),
        previewBox,
      ]),
    ])
  );
  renderPreview();

  // Rollback History with Undo
  const batches = auditData.revocation_batches || [];
  container.appendChild(
    el("div", { class: "metro-slot" }, [
      el("div", { class: "slot-header" }, [
        el("h3", { class: "slot-title", text: `Rollback Batches (${batches.length})` }),
      ]),
      batches.length === 0
        ? el("p", { class: "muted-copy", text: "No rollbacks executed yet." })
        : el(
            "div",
            { class: "slot-body" },
            batches.map((b) =>
              el("div", {
                class: "metro-list-item",
                style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" },
              }, [
                el("div", {}, [
                  el("strong", {
                    text: `#${b.id} · ${b.mode === "pair" ? "Pair" : "Single"} (${b.target_approver_a_name || b.target_approver_a}${b.target_approver_b ? ` + ${b.target_approver_b_name || b.target_approver_b}` : ""})`,
                  }),
                  el("div", {
                    class: "muted-copy",
                    text: `${formatDate(b.created_at)}${b.reason ? ` · "${b.reason}"` : ""}`,
                  }),
                ]),
                b.undone_at
                  ? el("span", { class: "badge", text: `Undone ${formatDate(b.undone_at)}` })
                  : el("button", {
                      type: "button",
                      class: "metro-btn sm",
                      text: "Undo Rollback",
                      onClick: async () => {
                        try {
                          await apiFetch(`/api/admin/rollbacks/${b.id}/undo`, { method: "POST" });
                          showToast(`Undid rollback batch #${b.id}.`);
                          await renderAdminAuditTab(clear(container));
                        } catch (err) {
                          showToast(err.message, "error");
                        }
                      },
                    }),
              ])
            )
          ),
    ])
  );

  // Filterable Endorsement Ledger
  const filterApprover = el(
    "select",
    {
      class: "metro-select",
      onChange: async (e) => {
        f.approver_id = e.target.value;
        await renderAdminAuditTab(clear(container));
      },
    },
    [
      el("option", { value: "", text: "All Approvers" }),
      ...users.map((u) => {
        const opt = el("option", { value: u.id, text: u.name });
        if (String(u.id) === String(f.approver_id)) opt.selected = true;
        return opt;
      }),
    ]
  );

  const filterLearner = el(
    "select",
    {
      class: "metro-select",
      onChange: async (e) => {
        f.learner_id = e.target.value;
        await renderAdminAuditTab(clear(container));
      },
    },
    [
      el("option", { value: "", text: "All Learners" }),
      ...users.map((u) => {
        const opt = el("option", { value: u.id, text: u.name });
        if (String(u.id) === String(f.learner_id)) opt.selected = true;
        return opt;
      }),
    ]
  );

  const entries = auditData.endorsements || [];
  container.appendChild(
    el("div", { class: "metro-slot" }, [
      el("div", { class: "slot-header" }, [
        el("h3", { class: "slot-title", text: `Endorsement Ledger (${entries.length})` }),
        el("div", { class: "form-grid", style: { minWidth: "340px" } }, [
          filterApprover,
          filterLearner,
        ]),
      ]),
      el("div", { class: "data-table-wrap" }, [
        el("table", { class: "data-table" }, [
          el("thead", {}, [
            el("tr", {}, [
              el("th", { text: "When" }),
              el("th", { text: "Learner" }),
              el("th", { text: "Skill" }),
              el("th", { text: "Level" }),
              el("th", { text: "Approver" }),
              el("th", { text: "Status" }),
            ]),
          ]),
          el(
            "tbody",
            {},
            entries.slice(0, 150).map((row) =>
              el("tr", {}, [
                el("td", { class: "tabular", text: formatDate(row.created_at) }),
                el("td", { text: row.learner_name || row.learner_id }),
                el("td", { text: row.skill_name || row.skill_id }),
                el("td", { class: "tabular", text: formatLevel(row.level) }),
                el("td", {
                  text: `${row.approver_name || row.approver_id} (${row.approver_was_admin ? "Admin" : "L4 Peer"})`,
                }),
                el("td", {}, [
                  row.revoked_by_batch_id
                    ? el("span", { class: "badge danger", text: `Revoked #${row.revoked_by_batch_id}` })
                    : el("span", { class: "badge success", text: "Active" }),
                ]),
              ])
            )
          ),
        ]),
      ]),
    ])
  );
}

// --- Tab 4: Curriculum Customization & 3-Way GitHub Sync ---

async function renderAdminCurriculumTab(container) {
  const [curr, srcData] = await Promise.all([
    apiFetch("/api/admin/curriculum"),
    apiFetch("/api/admin/sync/sources"),
  ]);
  appState.curriculumData = curr;
  appState.syncSources = srcData.sources || [];
  clear(container);

  const packsMap = curr.packs || {};
  const domainsMap = curr.domains || {};
  const skillsMap = curr.skills || {};
  const domainsList = Object.values(domainsMap).sort((a, b) => (a.ring - b.ring) || (a.order - b.order));
  const skillsList = Object.values(skillsMap);

  // 1. GitHub 3-Way Sync Card
  const packIdSelect = el(
    "select",
    { class: "metro-select" },
    Object.values(packsMap).map((p) => el("option", { value: p.id, text: `${p.name} (${p.id})` }))
  );
  const repoInput = el("input", {
    type: "text",
    class: "metro-input",
    placeholder: "https://github.com/owner/repo",
  });
  const branchInput = el("input", { type: "text", class: "metro-input", value: "main" });
  const subpathInput = el("input", {
    type: "text",
    class: "metro-input",
    placeholder: "e.g., packs/core",
  });

  const hydrateSourceInputs = () => {
    const existing = appState.syncSources.find((s) => s.pack_id === packIdSelect.value);
    const pack = packsMap[packIdSelect.value];
    repoInput.value = (existing && existing.repo_url) || (pack && pack.source_repo) || "";
    branchInput.value = (existing && existing.branch) || (pack && pack.source_branch) || "main";
    subpathInput.value = (existing && existing.subpath) || (pack && pack.source_path) || "";
  };
  packIdSelect.addEventListener("change", hydrateSourceInputs);
  if (packIdSelect.value) hydrateSourceInputs();

  const syncResultBox = el("div", { class: "slot-body" });

  function renderSyncReport() {
    clear(syncResultBox);
    const rep = appState.syncReport;
    if (!rep) return;

    const cleanCount = (rep.clean_updates || []).length;
    const modConflicts = rep.modified_conflicts || [];
    const disUpdates = rep.disabled_updates || [];
    const newItems = rep.new_items || [];
    const removed = rep.removed_upstream || [];

    syncResultBox.appendChild(
      el("div", { class: "callout-banner info" }, [
        el("strong", {
          text: `3-Way Diff for "${rep.pack_id}": ${cleanCount} clean update(s), ${modConflicts.length} modified conflict(s), ${disUpdates.length} disabled update(s), ${newItems.length} new item(s), ${removed.length} removed upstream.`,
        }),
      ])
    );

    const makeChoiceRow = (key, label, choices, localData, upstreamData) => {
      if (!appState.syncResolutions[key]) {
        appState.syncResolutions[key] = choices[0][0];
      }
      const btnRow = el("div", { class: "card-actions-row" });
      choices.forEach(([val, text]) => {
        btnRow.appendChild(
          el("button", {
            type: "button",
            class: `metro-btn sm${appState.syncResolutions[key] === val ? " active" : " subtle"}`,
            text,
            onClick: () => {
              appState.syncResolutions[key] = val;
              renderSyncReport();
            },
          })
        );
      });

      const compare =
        localData || upstreamData
          ? el("div", { class: "conflict-compare" }, [
              localData
                ? el("div", { class: "conflict-pane" }, [
                    el("strong", { text: "Local Override" }),
                    el("pre", {
                      style: { whiteSpace: "pre-wrap", margin: "6px 0 0", fontSize: "12px" },
                      text: JSON.stringify(localData, null, 2),
                    }),
                  ])
                : null,
              upstreamData
                ? el("div", { class: "conflict-pane" }, [
                    el("strong", { text: "Upstream Pack" }),
                    el("pre", {
                      style: { whiteSpace: "pre-wrap", margin: "6px 0 0", fontSize: "12px" },
                      text: JSON.stringify(upstreamData, null, 2),
                    }),
                  ])
                : null,
            ])
          : null;

      return el("div", { class: "metro-list-item slot-body" }, [
        el("div", { class: "admin-toolbar" }, [
          el("strong", { text: label }),
          btnRow,
        ]),
        compare,
      ]);
    };

    modConflicts.forEach((c) => {
      const key = `${c.entity_type}:${c.entity_id}`;
      syncResultBox.appendChild(
        makeChoiceRow(
          key,
          `Modified Conflict: ${c.name || key}`,
          [
            ["keep_mine", "Keep Mine"],
            ["take_upstream", "Take Upstream"],
          ],
          c.local_data,
          c.upstream_data
        )
      );
    });

    disUpdates.forEach((c) => {
      const key = `${c.entity_type}:${c.entity_id}`;
      syncResultBox.appendChild(
        makeChoiceRow(
          key,
          `Disabled Item Updated Upstream: ${c.name || key}`,
          [
            ["keep_disabled", "Keep Disabled"],
            ["enable_update", "Enable & Update"],
          ],
          null,
          c.upstream_data
        )
      );
    });

    newItems.forEach((c) => {
      const key = `${c.entity_type}:${c.entity_id}`;
      syncResultBox.appendChild(
        makeChoiceRow(
          key,
          `New Upstream Item: ${c.name || key}`,
          [
            ["add", "Add to Pack"],
            ["skip", "Skip"],
          ],
          null,
          c.upstream_data
        )
      );
    });

    syncResultBox.appendChild(
      el("button", {
        type: "button",
        class: "metro-btn accent",
        text: "Apply Sync & Resolutions",
        onClick: async () => {
          try {
            await apiFetch("/api/admin/sync/apply", {
              method: "POST",
              body: {
                sync_token: rep.sync_token,
                resolutions: appState.syncResolutions,
              },
            });
            appState.syncReport = null;
            appState.syncResolutions = {};
            showToast("GitHub pack sync applied.");
            await renderAdminCurriculumTab(clear(container));
          } catch (err) {
            showToast(err.message, "error");
          }
        },
      })
    );
  }

  container.appendChild(
    el("div", { class: "metro-slot" }, [
      el("div", { class: "slot-header" }, [
        el("h3", { class: "slot-title", text: "GitHub 3-Way Pack Sync" }),
      ]),
      el("div", { class: "slot-body" }, [
        el("div", { class: "form-grid" }, [
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Pack" }),
            packIdSelect,
          ]),
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "GitHub Repo URL" }),
            repoInput,
          ]),
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Branch" }),
            branchInput,
          ]),
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Subpath" }),
            subpathInput,
          ]),
        ]),
        el("div", { class: "card-actions-row" }, [
          el("button", {
            type: "button",
            class: "metro-btn subtle",
            text: "Save Source",
            onClick: async () => {
              try {
                await apiFetch("/api/admin/sync/sources", {
                  method: "POST",
                  body: {
                    pack_id: packIdSelect.value,
                    repo_url: repoInput.value.trim(),
                    branch: branchInput.value.trim() || "main",
                    subpath: subpathInput.value.trim(),
                  },
                });
                showToast("Pack source saved.");
              } catch (err) {
                showToast(err.message, "error");
              }
            },
          }),
          el("button", {
            type: "button",
            class: "metro-btn accent",
            text: "Check for Updates",
            onClick: async () => {
              try {
                appState.syncReport = await apiFetch("/api/admin/sync/check", {
                  method: "POST",
                  body: {
                    pack_id: packIdSelect.value,
                    repo_url: repoInput.value.trim(),
                    branch: branchInput.value.trim() || "main",
                    subpath: subpathInput.value.trim(),
                  },
                });
                appState.syncResolutions = {};
                renderSyncReport();
              } catch (err) {
                showToast(err.message, "error");
              }
            },
          }),
        ]),
        syncResultBox,
      ]),
    ])
  );
  renderSyncReport();

  // 2. Curriculum Browser + Overrides + Custom Skill Creator
  let filterDomainId = domainsList[0] ? domainsList[0].id : "";
  const domainFilterSelect = el(
    "select",
    {
      class: "metro-select",
      style: { width: "auto", minWidth: "240px" },
      onChange: () => {
        filterDomainId = domainFilterSelect.value;
        renderSkillRows();
      },
    },
    domainsList.map((d) => el("option", { value: d.id, text: `Ring ${d.ring} · ${d.name}` }))
  );

  const skillsTableBody = el("div", { class: "slot-body" });

  function renderSkillRows() {
    clear(skillsTableBody);
    const domain = domainsMap[filterDomainId];
    if (domain) {
      skillsTableBody.appendChild(
        el("div", {
          class: "metro-list-item",
          style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" },
        }, [
          el("div", {}, [
            el("strong", { text: `Domain: ${domain.name}` }),
            el("div", { class: "muted-copy", text: domain.description }),
          ]),
          el("button", {
            type: "button",
            class: `metro-btn sm${domain.disabled ? " accent" : " subtle"}`,
            text: domain.disabled ? "Enable Domain" : "Hide Domain",
            onClick: async () => {
              try {
                await apiFetch("/api/admin/curriculum/override", {
                  method: "PUT",
                  body: {
                    entity_type: "domain",
                    entity_id: domain.id,
                    pack_id: domain.pack_id || "core",
                    disabled: !domain.disabled,
                  },
                });
                showToast(domain.disabled ? "Domain enabled." : "Domain hidden.");
                await renderAdminCurriculumTab(clear(container));
              } catch (err) {
                showToast(err.message, "error");
              }
            },
          }),
        ])
      );
    }

    const filtered = skillsList
      .filter((s) => s.domain_id === filterDomainId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));

    filtered.forEach((s) => {
      skillsTableBody.appendChild(
        el("div", {
          class: "metro-list-item",
          style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", opacity: s.disabled ? "0.65" : "1" },
        }, [
          el("div", {}, [
            el("div", { class: "chip-list" }, [
              el("strong", { text: s.name }),
              s.disabled ? el("span", { class: "badge warning", text: "Hidden" }) : null,
              s.is_overridden ? el("span", { class: "badge info", text: "Overridden" }) : null,
              s.pack_id === "local-custom" ? el("span", { class: "badge accent", text: "Custom" }) : null,
            ]),
            el("div", { class: "muted-copy", text: s.summary }),
          ]),
          el("div", { class: "card-actions-row" }, [
            el("button", {
              type: "button",
              class: "metro-btn sm",
              text: "Edit",
              onClick: () => openSkillOverrideDialog(s, async () => renderAdminCurriculumTab(clear(container))),
            }),
            el("button", {
              type: "button",
              class: "metro-btn subtle sm",
              text: s.disabled ? "Enable" : "Hide",
              onClick: async () => {
                try {
                  await apiFetch("/api/admin/curriculum/override", {
                    method: "PUT",
                    body: {
                      entity_type: "skill",
                      entity_id: s.id,
                      pack_id: s.pack_id || "core",
                      disabled: !s.disabled,
                    },
                  });
                  await renderAdminCurriculumTab(clear(container));
                } catch (err) {
                  showToast(err.message, "error");
                }
              },
            }),
          ]),
        ])
      );
    });
  }

  renderSkillRows();

  container.appendChild(
    el("div", { class: "metro-slot" }, [
      el("div", { class: "slot-header" }, [
        el("h3", { class: "slot-title", text: "Customize Curriculum & Family Skills" }),
        el("div", { class: "card-actions-row" }, [
          domainFilterSelect,
          el("button", {
            type: "button",
            class: "metro-btn accent sm",
            text: "+ Custom Skill",
            onClick: () =>
              openCreateCustomSkillDialog(domainsList, filterDomainId, async () =>
                renderAdminCurriculumTab(clear(container))
              ),
          }),
        ]),
      ]),
      skillsTableBody,
    ])
  );
}

function openSkillOverrideDialog(skill, onSaved) {
  const scale = skill.scale || {};
  const nameInput = el("input", { type: "text", class: "metro-input", value: skill.name || "" });
  const summaryInput = el("textarea", { class: "metro-textarea" }, [skill.summary || ""]);
  const c20 = el("textarea", { class: "metro-textarea" }, [((scale["2.0"] && scale["2.0"].criteria) || []).join("\n")]);
  const c30 = el("textarea", { class: "metro-textarea" }, [((scale["3.0"] && scale["3.0"].criteria) || []).join("\n")]);
  const c40 = el("textarea", { class: "metro-textarea" }, [((scale["4.0"] && scale["4.0"].criteria) || []).join("\n")]);

  const toLines = (txt) =>
    txt
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

  openDialogModal({
    eyebrow: `Local Override · ${skill.id}`,
    title: `Customize ${skill.name}`,
    renderBody: (body, close) => {
      body.appendChild(
        el("div", { class: "field-group" }, [
          el("label", { class: "field-label", text: "Skill Name" }),
          nameInput,
        ])
      );
      body.appendChild(
        el("div", { class: "field-group" }, [
          el("label", { class: "field-label", text: "Summary" }),
          summaryInput,
        ])
      );
      body.appendChild(
        el("div", { class: "field-group" }, [
          el("label", { class: "field-label", text: "2.0 Foundational Criteria (one per line)" }),
          c20,
        ])
      );
      body.appendChild(
        el("div", { class: "field-group" }, [
          el("label", { class: "field-label", text: "3.0 Target Mastery Criteria (one per line)" }),
          c30,
        ])
      );
      body.appendChild(
        el("div", { class: "field-group" }, [
          el("label", { class: "field-label", text: "4.0 Above & Beyond Criteria (one per line)" }),
          c40,
        ])
      );
      body.appendChild(
        el("div", { class: "card-actions-row" }, [
          el("button", {
            type: "button",
            class: "metro-btn accent",
            text: "Save Local Override",
            onClick: async () => {
              try {
                await apiFetch("/api/admin/curriculum/override", {
                  method: "PUT",
                  body: {
                    entity_type: "skill",
                    entity_id: skill.id,
                    pack_id: skill.pack_id || "core",
                    override_data: {
                      name: nameInput.value.trim(),
                      summary: summaryInput.value.trim(),
                      scale: {
                        "2.0": { label: (scale["2.0"] && scale["2.0"].label) || "Foundational Knowledge", criteria: toLines(c20.value) },
                        "3.0": { label: (scale["3.0"] && scale["3.0"].label) || "Independent Mastery (Target)", criteria: toLines(c30.value) },
                        "4.0": { label: (scale["4.0"] && scale["4.0"].label) || "Above & Beyond", criteria: toLines(c40.value) },
                      },
                    },
                  },
                });
                close();
                showToast("Curriculum override saved.");
                await onSaved();
              } catch (err) {
                showToast(err.message, "error");
              }
            },
          }),
          skill.is_overridden
            ? el("button", {
                type: "button",
                class: "metro-btn subtle",
                text: "Reset to Pack Default",
                onClick: async () => {
                  try {
                    await apiFetch("/api/admin/curriculum/override", {
                      method: "PUT",
                      body: {
                        entity_type: "skill",
                        entity_id: skill.id,
                        pack_id: skill.pack_id || "core",
                        disabled: false,
                        override_data: {},
                      },
                    });
                    close();
                    showToast("Reset to pack default.");
                    await onSaved();
                  } catch (err) {
                    showToast(err.message, "error");
                  }
                },
              })
            : null,
        ])
      );
    },
  });
}

function openCreateCustomSkillDialog(domainsList, defaultDomainId, onCreated) {
  const domainSelect = el(
    "select",
    { class: "metro-select" },
    domainsList.map((d) => {
      const opt = el("option", { value: d.id, text: d.name });
      if (d.id === defaultDomainId) opt.selected = true;
      return opt;
    })
  );
  const nameInput = el("input", { type: "text", class: "metro-input", placeholder: "e.g., Family Bike Maintenance" });
  const summaryInput = el("input", { type: "text", class: "metro-input", placeholder: "Inspect, clean, and tune a bicycle safely." });
  const c20 = el("textarea", { class: "metro-textarea", placeholder: "One foundational criterion per line" });
  const c30 = el("textarea", { class: "metro-textarea", placeholder: "One target mastery criterion per line" });
  const c40 = el("textarea", { class: "metro-textarea", placeholder: "One above & beyond criterion per line" });

  const toLines = (txt) =>
    txt
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

  openDialogModal({
    eyebrow: "packs/local-custom/",
    title: "Create Custom Family Skill",
    renderBody: (body, close) => {
      body.appendChild(el("div", { class: "field-group" }, [el("label", { class: "field-label", text: "Domain" }), domainSelect]));
      body.appendChild(el("div", { class: "field-group" }, [el("label", { class: "field-label", text: "Skill Name" }), nameInput]));
      body.appendChild(el("div", { class: "field-group" }, [el("label", { class: "field-label", text: "Summary" }), summaryInput]));
      body.appendChild(el("div", { class: "field-group" }, [el("label", { class: "field-label", text: "2.0 Foundational Criteria" }), c20]));
      body.appendChild(el("div", { class: "field-group" }, [el("label", { class: "field-label", text: "3.0 Target Mastery Criteria" }), c30]));
      body.appendChild(el("div", { class: "field-group" }, [el("label", { class: "field-label", text: "4.0 Above & Beyond Criteria" }), c40]));
      body.appendChild(
        el("button", {
          type: "button",
          class: "metro-btn accent",
          text: "Create Custom Skill",
          onClick: async () => {
            try {
              await apiFetch("/api/admin/curriculum/custom-skill", {
                method: "POST",
                body: {
                  domain_id: domainSelect.value,
                  name: nameInput.value.trim(),
                  summary: summaryInput.value.trim(),
                  unlock_rules: null,
                  scale: {
                    "2.0": { label: "Foundational Knowledge", criteria: toLines(c20.value) },
                    "3.0": { label: "Independent Mastery (Target)", criteria: toLines(c30.value) },
                    "4.0": { label: "Above & Beyond", criteria: toLines(c40.value) },
                  },
                },
              });
              close();
              showToast("Custom skill created in local-custom pack.");
              await onCreated();
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        })
      );
    },
  });
}

// --- Tab 5: People & PINs ---

async function renderAdminPeopleTab(container) {
  const users = appState.adminUsers;
  clear(container);

  container.appendChild(
    el("div", { class: "admin-toolbar" }, [
      el("span", { class: "muted-copy", text: `${users.length} profile(s) registered` }),
      el("button", {
        type: "button",
        class: "metro-btn accent sm",
        text: "+ Add Person",
        onClick: () => openPersonDialog(null, async () => renderAdminView()),
      }),
    ])
  );

  const grid = el("div", { class: "cards-grid" });
  users.forEach((u) => {
    const isSelf = appState.user && Number(u.id) === Number(appState.user.id);
    grid.appendChild(
      el("article", { class: "metro-list-item skill-card" }, [
        el("div", { class: "skill-card-top" }, [
          el("div", {}, [
            el("div", { class: "chip-list" }, [
              el("span", {
                class: `badge${u.role === "admin" ? " accent" : ""}`,
                text: u.role === "admin" ? "Admin Leader" : "Learner",
              }),
              isSelf ? el("span", { class: "badge info", text: "You" }) : null,
            ]),
            el("h3", { class: "skill-card-title", text: u.name }),
            el("p", {
              class: "muted-copy tabular",
              text: `Lv. ${u.level || 1} (${u.total_xp || 0} XP) · ${u.l4_count || 0} L4 Masteries · ${u.endorsements_granted || 0} Sign-Offs`,
            }),
          ]),
        ]),
        el("div", { class: "card-actions-row" }, [
          el("button", {
            type: "button",
            class: "metro-btn sm",
            text: "Inspect Tree",
            onClick: () => openTreeView(u.id),
          }),
          el("button", {
            type: "button",
            class: "metro-btn subtle sm",
            text: "Edit / PIN",
            onClick: () => openPersonDialog(u, async () => renderAdminView()),
          }),
          !isSelf
            ? el("button", {
                type: "button",
                class: "metro-btn danger sm",
                text: "Delete",
                onClick: async () => {
                  try {
                    await apiFetch(`/api/admin/users/${u.id}`, { method: "DELETE" });
                    showToast(`Deleted ${u.name}.`);
                    await renderAdminView();
                  } catch (err) {
                    showToast(err.message, "error");
                  }
                },
              })
            : null,
        ]),
      ])
    );
  });
  container.appendChild(grid);
}

function openPersonDialog(user, onSaved) {
  const isEdit = Boolean(user);
  const nameInput = el("input", { type: "text", class: "metro-input", value: (user && user.name) || "" });
  const roleSelect = el("select", { class: "metro-select" }, [
    el("option", { value: "learner", text: "Learner" }),
    el("option", { value: "admin", text: "Admin Leader" }),
  ]);
  if (user && user.role) roleSelect.value = user.role;

  const pinInput = el("input", {
    type: "password",
    class: "metro-input tabular",
    maxlength: "4",
    inputmode: "numeric",
    placeholder: isEdit ? "Leave blank to keep existing PIN" : "4-digit PIN (e.g., 1234)",
  });
  const errEl = el("p", { class: "form-error", hidden: true });

  openDialogModal({
    eyebrow: isEdit ? `User #${user.id}` : "New Profile",
    title: isEdit ? `Edit ${user.name}` : "Add Person",
    renderBody: (body, close) => {
      body.appendChild(el("div", { class: "field-group" }, [el("label", { class: "field-label", text: "Name" }), nameInput]));
      body.appendChild(el("div", { class: "field-group" }, [el("label", { class: "field-label", text: "Role" }), roleSelect]));
      body.appendChild(el("div", { class: "field-group" }, [el("label", { class: "field-label", text: "4-Digit PIN" }), pinInput]));
      body.appendChild(errEl);
      body.appendChild(
        el("button", {
          type: "button",
          class: "metro-btn accent",
          text: isEdit ? "Save Changes" : "Create Profile",
          onClick: async () => {
            errEl.hidden = true;
            const payload = {
              name: nameInput.value.trim(),
              role: roleSelect.value,
            };
            const pin = pinInput.value.trim();
            if (!isEdit || pin) {
              if (!/^\d{4}$/.test(pin)) {
                errEl.textContent = "PIN must be exactly 4 digits.";
                errEl.hidden = false;
                return;
              }
              payload.pin = pin;
            }
            try {
              if (isEdit) {
                await apiFetch(`/api/admin/users/${user.id}`, { method: "PUT", body: payload });
                showToast(`Updated ${payload.name}.`);
              } else {
                await apiFetch("/api/admin/users", { method: "POST", body: payload });
                showToast(`Created ${payload.name}.`);
              }
              close();
              await onSaved();
            } catch (err) {
              errEl.textContent = err.message;
              errEl.hidden = false;
            }
          },
        })
      );
    },
  });
}

// ============================================================================
// Settings & Appearance Flyout
// ============================================================================

async function persistThemeSettings(nextSettings) {
  const normalized = {
    ...nextSettings,
    themeId: CANONICAL_THEME_ID,
  };
  appState.themeSettings = normalized;
  applyThemeAndAccent(normalized);
  if (appState.user) {
    try {
      await apiFetch("/api/me/preferences", {
        method: "PUT",
        body: normalized,
      });
    } catch {
      // Non-fatal if offline or transient
    }
  }
}

function renderSettingsFlyout() {
  const body = document.getElementById("settingsFlyoutBody");
  clear(body);

  const activeTheme = getActiveThemeDef(appState.themeSettings);
  const effectiveMode = getEffectiveThemeMode(appState.themeSettings, activeTheme);
  const effectiveAccent = getEffectiveThemeAccent(appState.themeSettings, activeTheme);

  // Appearance Mode Cards: Field Atlas (Light) & Star Chart (Dark)
  const modeChoices = [
    {
      mode: "light",
      title: "Field Atlas",
      subtitle: "Warm paper & roadmap",
      canvas: "#F4F0E6",
      tile: "#FAF7F0",
    },
    {
      mode: "dark",
      title: "Star Chart",
      subtitle: "Midnight observatory",
      canvas: "#0B111A",
      tile: "#131C2A",
    },
  ];

  const modeSection = el("div", {}, [
    el("h3", { class: "flyout-section-title", text: "Appearance" }),
    el(
      "div",
      { class: "mode-picker-grid", role: "group", "aria-label": "Appearance mode" },
      modeChoices.map((choice) => {
        const isSelected = effectiveMode === choice.mode;
        return el(
          "button",
          {
            type: "button",
            class: `mode-card-btn${isSelected ? " selected" : ""}`,
            "aria-pressed": isSelected ? "true" : "false",
            onClick: async () => {
              await persistThemeSettings({ ...appState.themeSettings, theme: choice.mode });
              renderSettingsFlyout();
            },
          },
          [
            el("div", {}, [
              el("div", { class: "mode-card-title", text: choice.title }),
              el("div", { class: "mode-card-subtitle", text: choice.subtitle }),
            ]),
            el("div", { class: "mode-preview-strip", "aria-hidden": "true" }, [
              el("span", { class: "mode-preview-chip", style: { backgroundColor: choice.canvas } }),
              el("span", { class: "mode-preview-chip", style: { backgroundColor: choice.tile } }),
              el("span", { class: "mode-preview-chip", style: { backgroundColor: effectiveAccent } }),
            ]),
          ]
        );
      })
    ),
  ]);

  // Curated Explorer Accent Swatches
  const accents = getThemeAccents(activeTheme);
  const activeAccentObj = accents.find(
    (a) => String(a.hex || a).toUpperCase() === String(effectiveAccent).toUpperCase()
  );
  const accentGrid = el(
    "div",
    { class: "accent-grid", role: "group", "aria-label": "Accent color" },
    accents.map((a) => {
      const hex = a.hex || a;
      const isSelected = String(effectiveAccent).toUpperCase() === String(hex).toUpperCase();
      return el("button", {
        type: "button",
        class: `accent-swatch-btn${isSelected ? " selected" : ""}`,
        style: { backgroundColor: hex },
        title: a.name || hex,
        "aria-label": `Accent ${a.name || hex}`,
        "aria-pressed": isSelected ? "true" : "false",
        onClick: async () => {
          await persistThemeSettings({ ...appState.themeSettings, accentColor: hex });
          renderSettingsFlyout();
        },
      });
    })
  );

  body.appendChild(modeSection);
  body.appendChild(
    el("div", {}, [
      el("div", { class: "accent-header-row" }, [
        el("h3", { class: "flyout-section-title", text: "Accent Color" }),
        el("span", {
          class: "accent-active-label",
          text: activeAccentObj ? activeAccentObj.name : effectiveAccent,
        }),
      ]),
      accentGrid,
    ])
  );

  if (
    isViewingOwnLearnerState() &&
    appState.learnerState?.celebrations?.replay_available &&
    appState.learnerState?.celebrations?.last_celebration
  ) {
    const lastCel = appState.learnerState.celebrations.last_celebration;
    body.appendChild(
      el("div", {}, [
        el("h3", { class: "flyout-section-title", text: "Recent Win" }),
        el("div", { class: "slot-body" }, [
          el("button", {
            type: "button",
            class: "metro-btn accent",
            text: "Celebrate",
            title: "Replay your most recent celebration",
            onClick: async () => {
              closeSettingsFlyout();
              const hasHome = Boolean(lastCel.home && lastCel.home.has_any);
              const hasMap = Boolean(lastCel.map && lastCel.map.has_any);
              if (appState.view === "tree" && hasMap) {
                maybePlayMapCelebration(lastCel.map.source_skill_ids || null, lastCel.map);
              } else if (hasHome) {
                if (appState.view !== "home") {
                  destroyTreeIfMounted();
                  showSection("home");
                }
                renderHomeView({ replayHome: lastCel.home });
              } else if (hasMap) {
                if (appState.view !== "tree") {
                  appState.inspectingLearnerId = null;
                  showSection("tree");
                  renderTreeView({
                    sourceSkillIds: lastCel.map.source_skill_ids || null,
                    replayMap: lastCel.map,
                  });
                } else {
                  maybePlayMapCelebration(lastCel.map.source_skill_ids || null, lastCel.map);
                }
              }
            },
          }),
          el("p", {
            class: "muted-copy",
            text: "Replay your latest celebration (available for 24 hours).",
          }),
        ]),
      ])
    );
  }

  if (appState.user) {
    body.appendChild(
      el("div", {}, [
        el("h3", { class: "flyout-section-title", text: "Account" }),
        el("div", { class: "slot-body" }, [
          el("p", {
            class: "muted-copy",
            text: `Signed in as ${appState.user.name} (${appState.user.role}).`,
          }),
          el("button", {
            type: "button",
            class: "metro-btn danger",
            text: "Switch User / Lock",
            onClick: async () => {
              closeSettingsFlyout();
              try {
                await apiFetch("/api/auth/logout", { method: "POST" });
              } catch {
                // ignore
              }
              appState.user = null;
              appState.learnerState = null;
              appState.inspectingLearnerId = null;
              destroyTreeIfMounted();
              const bs = await apiFetch("/api/auth/bootstrap-status");
              appState.profiles = bs.profiles || [];
              await navigateTo("login");
            },
          }),
        ]),
      ])
    );
  }
}

function openSettingsFlyout() {
  renderSettingsFlyout();
  document.getElementById("settingsBackdrop").hidden = false;
  const flyout = document.getElementById("settingsFlyout");
  flyout.classList.add("open");
  flyout.setAttribute("aria-hidden", "false");
  document.getElementById("settingsToggleBtn").setAttribute("aria-expanded", "true");
}

function closeSettingsFlyout() {
  document.getElementById("settingsBackdrop").hidden = true;
  const flyout = document.getElementById("settingsFlyout");
  flyout.classList.remove("open");
  flyout.setAttribute("aria-hidden", "true");
  document.getElementById("settingsToggleBtn").setAttribute("aria-expanded", "false");
}

// ============================================================================
// Global Event Bindings & Bootstrap
// ============================================================================

function bindChromeEvents() {
  document.getElementById("settingsToggleBtn").addEventListener("click", () => {
    const flyout = document.getElementById("settingsFlyout");
    if (flyout.classList.contains("open")) closeSettingsFlyout();
    else openSettingsFlyout();
  });
  document.getElementById("settingsCloseBtn").addEventListener("click", closeSettingsFlyout);
  document.getElementById("settingsBackdrop").addEventListener("click", closeSettingsFlyout);

  [
    ["skillModalClose", "skillModalBackdrop"],
    ["signoffModalClose", "signoffModalBackdrop"],
    ["quizModalClose", "quizModalBackdrop"],
    ["dialogModalClose", "dialogModalBackdrop"],
  ].forEach(([closeId, backdropId]) => {
    document.getElementById(closeId).addEventListener("click", () => closeModal(backdropId));
    document.getElementById(backdropId).addEventListener("click", (evt) => {
      if (evt.target.id === backdropId) closeModal(backdropId);
    });
  });

  document.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape") {
      if (document.getElementById("settingsFlyout").classList.contains("open")) {
        closeSettingsFlyout();
        return;
      }
      if (modalStack.length > 0) {
        const top = modalStack[modalStack.length - 1];
        closeModal(top.backdropId);
        return;
      }
    }
    if (typeof appState.activePinHandler === "function") {
      appState.activePinHandler(evt);
    }
  });
}

async function boot() {
  bindChromeEvents();
  try {
    const rawCache = localStorage.getItem(THEME_CACHE_KEY);
    if (rawCache) {
      const cached = JSON.parse(rawCache);
      if (cached && typeof cached === "object") {
        if (cached.mode === "light" || cached.mode === "dark") {
          appState.themeSettings.theme = cached.mode;
        }
        if (cached.accent && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(cached.accent)) {
          appState.themeSettings.accentColor = cached.accent;
        }
      }
    }
  } catch {
    // Ignore storage access errors
  }
  await discoverAndLoadThemes();
  applyThemeAndAccent(appState.themeSettings);

  try {
    const status = await apiFetch("/api/auth/bootstrap-status");
    appState.needsSetup = Boolean(status.needs_setup);
    appState.profiles = status.profiles || [];

    if (appState.needsSetup) {
      await navigateTo("setup");
      return;
    }

    try {
      const me = await apiFetch("/api/auth/me");
      appState.user = me.user || me;
      syncThemeFromUser(appState.user);
      await routeAfterAuth(me);
    } catch {
      await navigateTo("login");
    }
  } catch (err) {
    showSection("loading");
    const loadingCard = document.querySelector("#loadingView .slot-body");
    if (loadingCard) {
      clear(loadingCard);
      loadingCard.appendChild(
        el("p", { class: "form-error", text: `Unable to reach server: ${err.message}` })
      );
    }
  }
}

boot();
