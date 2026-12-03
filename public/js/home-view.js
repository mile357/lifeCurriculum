/**
 * LifeCurriculum — Learner Home Dashboard, Focus Slots & Celebrations
 */

import { createBadgeSvg, formatBadgeTitle } from "../badges.js?v=41";
import { apiFetch } from "./api.js?v=41";
import { formatLevel, formatModalityLabel, isSafeHttpsUrl } from "./constants.js?v=41";
import { openDomainModal, openSignoffModal, openSkillModal } from "./modals.js?v=41";
import { extractSkillMinRefs, openQuizModal } from "./quiz-modal.js?v=41";
import {
  appHooks,
  appState,
  badgeKeyFor,
  getDomainById,
  getSkillById,
  isViewingOwnLearnerState,
  prefersReducedMotion,
  registerSessionResetHook,
} from "./state.js?v=41";
import { clear, el, openDialogModal, showToast } from "./ui-kit.js?v=41";

export async function acknowledgeCelebrations(scope, sourceSkillIds = null) {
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

export function showShineToast(badgeObj, headline, subline = "") {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const tier = badgeObj?.kind === "domain" ? "domain" : badgeObj?.tier || "solid";
  const banner = el(
    "div",
    {
      class: `toast-banner toast-banner--shine toast-banner--shine-${tier}`,
      role: "status",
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

let homeCelebrationTimers = [];
let homeCelebrationRaf = null;

export function clearHomeCelebrationTimers() {
  for (const t of homeCelebrationTimers) clearTimeout(t);
  homeCelebrationTimers = [];
  if (homeCelebrationRaf !== null) {
    cancelAnimationFrame(homeCelebrationRaf);
    homeCelebrationRaf = null;
  }
}

export function playHomeCelebration(shine, refs) {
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

      refs.shineRibbonWrap.addEventListener("click", collapseRibbon, { once: true });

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

const MAX_FOCUS_DOMAINS = 2;
const MAX_FOCUS_SKILLS_PER_DOMAIN = 2;

async function commitToggleActiveSkill(skillId) {
  return apiFetch("/api/active-skills/toggle", {
    method: "POST",
    body: { skill_id: skillId },
  });
}

async function refreshAfterFocusChange(toastMsg, refreshSkillId = null) {
  await appHooks.refreshLearnerState();
  if (appState.view === "home") {
    renderHomeView();
  } else if (appState.view === "tree" && appState.treeController) {
    appHooks.renderTreeView();
  }
  const skillBackdrop = document.getElementById("skillModalBackdrop");
  if (refreshSkillId && skillBackdrop && !skillBackdrop.hidden) {
    openSkillModal(refreshSkillId);
  }
  if (toastMsg) showToast(toastMsg);
}

export async function toggleActiveSkill(skillId) {
  if (
    appState.user &&
    appState.user.role === "admin" &&
    appState.inspectingLearnerId &&
    Number(appState.inspectingLearnerId) !== Number(appState.user.id)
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
      await refreshAfterFocusChange("Removed from Current Focus.", skillId);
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
        let swapping = false;
        const swapBtns = [];
        currentInDomain.forEach((existing) => {
          const btn = el(
            "button",
            {
              type: "button",
              class: "metro-btn",
              style: { justifyContent: "space-between", width: "100%" },
              onClick: async () => {
                if (swapping) return;
                swapping = true;
                swapBtns.forEach((b) => {
                  b.disabled = true;
                });
                try {
                  await commitToggleActiveSkill(existing.id);
                  await commitToggleActiveSkill(skillId);
                  close();
                  await refreshAfterFocusChange(`Swapped in “${targetSkill.name}”.`, skillId);
                } catch (err) {
                  swapping = false;
                  swapBtns.forEach((b) => {
                    b.disabled = false;
                  });
                  showToast(err.message, "error");
                }
              },
            },
            [
              el("span", { text: `Swap out: ${existing.name}` }),
              el("span", { class: "badge tabular", text: `Lv ${formatLevel(existing.effective_level)}` }),
            ]
          );
          swapBtns.push(btn);
          list.appendChild(btn);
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
        let swapping = false;
        const swapBtns = [];
        for (const [domId, domSkills] of pinnedByDomain.entries()) {
          const dom = getDomainById(domId);
          const domLabel = (dom && dom.name) || domId;
          const skillNames = domSkills.map((s) => s.name).join(", ");
          const btn = el(
            "button",
            {
              type: "button",
              class: "metro-btn",
              style: { justifyContent: "space-between", width: "100%", textAlign: "left" },
              onClick: async () => {
                if (swapping) return;
                swapping = true;
                swapBtns.forEach((b) => {
                  b.disabled = true;
                });
                try {
                  for (const oldSkill of domSkills) {
                    await commitToggleActiveSkill(oldSkill.id);
                  }
                  await commitToggleActiveSkill(skillId);
                  close();
                  await refreshAfterFocusChange(`Switched focus to ${targetDomName}.`, skillId);
                } catch (err) {
                  swapping = false;
                  swapBtns.forEach((b) => {
                    b.disabled = false;
                  });
                  showToast(err.message, "error");
                }
              },
            },
            [
              el("span", { text: `Pause ${domLabel}` }),
              el("span", { class: "muted-copy", text: skillNames }),
            ]
          );
          swapBtns.push(btn);
          list.appendChild(btn);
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
    await refreshAfterFocusChange("Added to Current Focus.", skillId);
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ============================================================================
// Learner Home View (Action-Oriented Focus + Decorative XP Sparkline)
// ============================================================================

export function buildDecorativeXpSparkline(xpHistory, totalXp) {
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

export function openRankLadderModal(rpg, rankLadder = []) {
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
          text: "Every skill sign-off adds uniform XP toward your next level and rank title.",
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

function getVisibleDomainIdSet(state) {
  const trees = Array.isArray(state && state.trees) ? state.trees : [];
  if (trees.length === 0) return null;
  let visibleTrees = trees.filter((t) => t.visible !== false);
  if (visibleTrees.length === 0) visibleTrees = [trees[0]];
  const set = new Set();
  for (const t of visibleTrees) {
    for (const did of t.domain_ids || []) set.add(did);
  }
  return set;
}

export function selectHomeFocusGroups(state) {
  const skills = state.skills || [];
  const activeIds = state.active_skill_ids || [];
  const visibleDomainIds = getVisibleDomainIdSet(state);
  const skillById = new Map(skills.map((s) => [s.id, s]));

  // 1. Pinned skills always take precedence (preserving pin order, capped at 2 domains x 2 skills)
  const groupsMap = new Map(); // domain_id -> [{ skill, source: "pinned" | "recent" }]
  const domainOrder = [];

  for (const sid of activeIds) {
    const sk = skillById.get(sid);
    if (!sk) continue;
    if (visibleDomainIds && !visibleDomainIds.has(sk.domain_id)) continue;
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
      if (visibleDomainIds && !visibleDomainIds.has(s.domain_id)) return false;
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

export function getNextTargetInfo(skill) {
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

export function renderHomeView(opts = {}) {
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
  const visibleDomainIds = getVisibleDomainIdSet(state);
  const visibleDomains = visibleDomainIds
    ? domains.filter((d) => visibleDomainIds.has(d.id))
    : domains;
  const proficientCount = skills.filter((s) => s.effective_level >= 3.0).length;
  const masteredCount = skills.filter((s) => s.effective_level >= 4.0).length;
  const unlockedDomains = visibleDomains.filter((d) => d.unlocked).length;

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
            text: `${unlockedDomains}/${visibleDomains.length} Domains · ${proficientCount} Badges · ${masteredCount} Mentor`,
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
          onClick: () => appHooks.openTreeView(null),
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
              await appHooks.openTreeView(null);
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
          title: "Current level",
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
            await appHooks.openTreeView(null);
            if (appState.treeController) appState.treeController.focusDomain(group.domainId);
          },
        },
        [
          el("span", { text: (d && d.name) || group.domainId }),
          el("span", { class: "focus-domain-arrow", "aria-hidden": "true", text: "→" }),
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

registerSessionResetHook(clearHomeCelebrationTimers);
