/**
 * LifeCurriculum — Domain, Skill Detail & Sign-Off Modals
 */

import { createBadgeSvg, formatBadgeTitle } from "../badges.js?v=40";
import { printProficiencyScale } from "../print.js?v=40";
import { apiFetch } from "./api.js?v=40";
import {
  HALF_STEP_GUIDE_LEARNER,
  LEVELS_ALL,
  formatAgeBand,
  formatCoversLevels,
  formatDate,
  formatLevel,
  formatModalityLabel,
  isSafeHttpsUrl,
} from "./constants.js?v=40";
import { renderHomeView, showShineToast, toggleActiveSkill } from "./home-view.js?v=40";
import { openQuizModal } from "./quiz-modal.js?v=40";
import {
  appHooks,
  appState,
  getDomainById,
  getDownstreamUnlocks,
  getSkillById,
  isViewingOwnLearnerState,
} from "./state.js?v=40";
import {
  buildCalmCheckTip,
  clear,
  closeModal,
  createPinPad,
  el,
  openDialogModal,
  openModal,
  showToast,
} from "./ui-kit.js?v=40";

export function openDomainModal(domainId) {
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
            stats.mastered > 0
              ? el("span", {
                  class: "badge accent",
                  text: `${stats.mastered} Mentor ${stats.mastered === 1 ? "Badge" : "Badges"}`,
                })
              : null,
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

export function openSkillModal(skillId) {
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
          "aria-pressed": String(Boolean(skill.is_active)),
          text: skill.is_active ? "★ Working On" : "☆ Mark Working On",
          onClick: async () => {
            // refreshAfterFocusChange refreshes this modal if it stays open (avoids clobbering modalStack on WIP swap)
            await toggleActiveSkill(skill.id);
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
          ? el("span", { class: "muted-copy", text: `Signed off by: ${names}. One more distinct Peer Mentor (or a Guide) completes this level.` })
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

  // 2.0 / 3.0 / 4.0 Skill Scale
  const tiersWrap = el("div", { class: "scale-tiers" });
  const scale = skill.scale || {};
  [
    ["4.0", "4.0 · Bonus Mastery & Mentor", "Go deeper or coach someone else (Guide sign-off)"],
    ["3.0", "3.0 · Badge Target", "Independent Mastery — earn your badge"],
    ["2.0", "2.0 · Foundations Ready", "Foundational Knowledge"],
  ].forEach(([scoreKey, scoreTagLabel, fallbackTitle]) => {
    const tier = scale[scoreKey] || {};
    const numScore = Number(scoreKey);
    const isCurrent =
      skill.effective_level >= numScore &&
      (scoreKey === "4.0" || skill.effective_level < numScore + 1.0);
    const criteria = Array.isArray(tier.criteria) ? tier.criteria : [];
    tiersWrap.appendChild(
      el("div", { class: `scale-tier${isCurrent ? " current" : ""}` }, [
        el("div", { class: "scale-tier-head" }, [
          el("span", { class: "scale-score-tag", text: scoreTagLabel }),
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
      el("span", { class: "section-label", text: "Skill Scale" }),
      tiersWrap,
    ])
  );

  // Derived Half-Step Reference (Collapsible via native <details>)
  const halfGrid = el(
    "div",
    { class: "half-step-grid" },
    HALF_STEP_GUIDE_LEARNER.map(([score, desc]) =>
      el("div", { class: "half-step-item" }, [
        el("strong", { class: "tabular", text: `${score}: ` }),
        el("span", { class: "muted-copy", text: desc }),
      ])
    )
  );
  body.appendChild(
    el("details", {}, [
      el("summary", {
        class: "field-label half-step-summary",
        text: "What do the levels mean? (0.0 – 4.0)",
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

  // Sign-Off History (Timestamp + Approver Name only)
  const endorsements = skill.endorsements || [];
  const historyList =
    endorsements.length === 0
      ? el("p", { class: "muted-copy", text: "No sign-offs recorded yet." })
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
                  text: e.approver_was_admin ? "Guide" : "Peer Mentor",
                }),
              ]),
              el("span", { class: "muted-copy tabular", text: formatDate(e.created_at) }),
            ])
          )
        );

  body.appendChild(
    el("div", { class: "field-group" }, [
      el("span", { class: "section-label", text: "Sign-Off History" }),
      historyList,
    ])
  );

  openModal("skillModalBackdrop");
}

export function openSignoffModal(skillId) {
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
    text: "Levels 3.5 and 4.0 require a Guide. Levels 0.5–3.0 accept a Guide or two distinct Peer Mentors.",
  });

  const levelGrid = el("div", { class: "level-grid-8" });
  const levelBtns = new Map();

  const approverGrid = el("div", { class: "chip-list" });
  const pinSection = el("div", { class: "field-group" });
  const loggedInAdminAction = el("div", { class: "card-actions-row" });

  let activePinPad = null;

  function renderApproversForLevel() {
    // Always deactivate any previous PIN handler before rebuilding approver UI
    if (activePinPad) {
      activePinPad.deactivate();
      activePinPad = null;
    }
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
          role: "alert",
          text: requiresAdmin
            ? "No Guide available for >3.0 sign-off."
            : "No eligible Guide or Peer Mentors available for this skill yet.",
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
          "aria-pressed": String(isSelected),
          text: `${approver.name} (${approver.role === "admin" ? "Guide" : "Peer Mentor"})`,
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
      const approveBtn = el("button", {
        type: "button",
        class: "metro-btn accent",
        style: { width: "100%" },
        text: `Approve Level ${formatLevel(selectedLevel)} as ${appState.user.name}`,
        onClick: async () => {
          approveBtn.disabled = true;
          try {
            await submitEndorsement(state.learner.id, skill.id, selectedLevel, appState.user.id, null);
          } catch (err) {
            showToast(err.message || "Could not record sign-off.", "error");
          } finally {
            approveBtn.disabled = false;
          }
        },
      });
      loggedInAdminAction.appendChild(approveBtn);
    } else if (chosen) {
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

  const LEVEL_SUBTAGS = {
    0.5: "Starting",
    1.0: "With Help",
    1.5: "Building",
    2.0: "Basics",
    2.5: "Almost 3.0",
    3.0: "Badge Target",
    3.5: "Beyond · Guide",
    4.0: "Mentor · Guide",
  };

  LEVELS_ALL.forEach((lvl) => {
    const b = el(
      "button",
      {
        type: "button",
        class: `metro-btn level-btn${lvl === selectedLevel ? " active" : ""}${lvl === 3.0 ? " level-btn-target" : ""}`,
        "aria-pressed": String(lvl === selectedLevel),
        onClick: () => {
          selectedLevel = lvl;
          levelBtns.forEach((btnEl, k) => {
            const active = k === selectedLevel;
            btnEl.classList.toggle("active", active);
            btnEl.setAttribute("aria-pressed", String(active));
          });
          renderApproversForLevel();
        },
      },
      [
        el("span", { class: "tabular", text: formatLevel(lvl) }),
        el("small", { text: LEVEL_SUBTAGS[lvl] || (lvl > 3.0 ? "Guide" : "Peer / Guide") }),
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
    await appHooks.refreshLearnerState();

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
    } else if (appState.view === "admin" && appState.adminTab === "overview") {
      appHooks.refreshGuideHub();
    }
    if (appState.view === "tree" && appState.treeController) {
      appHooks.renderTreeView();
      if (
        isViewingOwnLearnerState() &&
        (newlyGold || newlySolid || newlyPreview || newlyEarnedDomain || appState.learnerState?.celebrations?.pending_map?.has_any)
      ) {
        if (!document.getElementById("skillModalBackdrop").hidden) {
          closeModal("skillModalBackdrop");
        }
        appHooks.maybePlayMapCelebration([targetSkillId]);
      }
    }
    if (!document.getElementById("skillModalBackdrop").hidden) {
      openSkillModal(targetSkillId);
    }

    if (updatedSkill && updatedSkill.pending_peer_endorsement && updatedSkill.effective_level < level) {
      const p = updatedSkill.pending_peer_endorsement;
      showToast(`Recorded ${p.count}/${p.required} Peer Mentor sign-off for ${formatLevel(p.target_level)}.`);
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
  body.appendChild(buildCalmCheckTip());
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

