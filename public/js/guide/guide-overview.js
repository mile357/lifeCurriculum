/**
 * LifeCurriculum — Guide Hub: Team Overview
 */

import { createBadgeSvg, formatBadgeTitle } from "../../badges.js?v=27";
import { apiFetch } from "../api.js?v=27";
import { formatLevel } from "../constants.js?v=27";
import { openSignoffModal, openSkillModal } from "../modals.js?v=27";
import { appHooks, appState } from "../state.js?v=27";
import { clear, el, openDialogModal } from "../ui-kit.js?v=27";
import { openPlacementReviewModal } from "./guide-placements.js?v=27";

let overviewLoadSeq = 0;

function openQuickSkillPicker(learner, data) {
  const domainsById = new Map((data.domains || []).map((d) => [d.id, d]));
  const unlockedSkills = (data.skills || [])
    .filter((s) => s.status !== "locked")
    .sort((a, b) => {
      if (Boolean(a.is_active) !== Boolean(b.is_active)) return a.is_active ? -1 : 1;
      return String(a.name || a.id).localeCompare(String(b.name || b.id));
    });

  openDialogModal({
    eyebrow: `Sign Off · ${learner.name}`,
    title: "Choose a Skill",
    renderBody: (body, close) => {
      const searchInput = el("input", {
        type: "search",
        class: "metro-input",
        placeholder: "Search unlocked skills or domains…",
      });
      const listWrap = el("div", {
        class: "slot-body",
        style: { padding: "10px 0 0", maxHeight: "52vh", overflowY: "auto" },
      });

      const renderList = () => {
        clear(listWrap);
        const q = searchInput.value.trim().toLowerCase();
        const matches = unlockedSkills.filter((s) => {
          if (!q) return true;
          const dom = domainsById.get(s.domain_id);
          const domName = dom ? dom.name.toLowerCase() : "";
          return (
            String(s.name || "").toLowerCase().includes(q) ||
            domName.includes(q)
          );
        });

        if (matches.length === 0) {
          listWrap.appendChild(
            el("p", {
              class: "muted-copy",
              text: q ? "No matching unlocked skills." : "No unlocked skills available yet.",
            })
          );
          return;
        }

        matches.slice(0, 40).forEach((skill) => {
          const dom = domainsById.get(skill.domain_id);
          listWrap.appendChild(
            el(
              "button",
              {
                type: "button",
                class: "metro-list-item",
                style: {
                  width: "100%",
                  textAlign: "left",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  cursor: "pointer",
                },
                onClick: () => {
                  close();
                  appState.inspectingLearnerId = learner.id;
                  appState.learnerState = data;
                  openSignoffModal(skill.id);
                },
              },
              [
                el("div", {}, [
                  el("div", { class: "chip-list", style: { alignItems: "center" } }, [
                    el("strong", { text: skill.name }),
                    skill.is_active ? el("span", { class: "badge accent", text: "Active" }) : null,
                  ]),
                  el("div", {
                    class: "muted-copy",
                    text: dom ? dom.name : skill.domain_id,
                  }),
                ]),
                el("span", {
                  class: "badge tabular",
                  text: formatLevel(skill.effective_level),
                }),
              ]
            )
          );
        });
      };

      searchInput.addEventListener("input", renderList);
      body.appendChild(searchInput);
      body.appendChild(listWrap);
      renderList();
      requestAnimationFrame(() => searchInput.focus());
    },
  });
}

export async function renderGuideOverviewTab(container, { switchTab } = {}) {
  const reqId = ++overviewLoadSeq;
  const users = appState.adminUsers || [];
  const learners = users.filter((u) => u.role === "learner");

  const goToTab = (tabKey) => {
    if (typeof switchTab === "function") {
      switchTab(tabKey);
    } else {
      appState.adminTab = tabKey;
    }
  };

  clear(container);

  if (learners.length === 0) {
    container.appendChild(
      el("div", { class: "metro-slot" }, [
        el("div", { class: "slot-header" }, [
          el("div", { class: "slot-title-group" }, [
            el("span", { class: "eyebrow", text: "Team Overview" }),
            el("h3", { class: "slot-title", text: "No learners added yet" }),
          ]),
        ]),
        el("div", { class: "slot-body" }, [
          el("p", {
            class: "muted-copy",
            text: "Add your first learner profile to see what they are working on, sign off skills in one tap, and review pending Level Checks here.",
          }),
          el("div", { class: "card-actions-row" }, [
            el("button", {
              type: "button",
              class: "metro-btn accent",
              text: "Add Your First Learner",
              onClick: () => goToTab("people"),
            }),
          ]),
        ]),
      ])
    );
    return;
  }

  container.appendChild(
    el("p", { class: "muted-copy", text: "Loading team overview…" })
  );

  const [placementsRes, ...learnerResults] = await Promise.all([
    apiFetch("/api/admin/placements").catch(() => ({ submissions: [], _failed: true })),
    ...learners.map((learner) =>
      apiFetch(`/api/state?learner_id=${encodeURIComponent(learner.id)}`)
        .then((data) => ({ learner, data, error: null }))
        .catch((error) => ({ learner, data: null, error }))
    ),
  ]);

  if (reqId !== overviewLoadSeq) return;
  clear(container);

  const submissions = placementsRes.submissions || placementsRes.placements || [];
  const pendingByLearnerId = new Map();
  const learnerIdSet = new Set(learners.map((l) => Number(l.id)));
  const otherPending = [];
  submissions.forEach((sub) => {
    const lid = Number(sub.learner_id);
    if (!pendingByLearnerId.has(lid)) pendingByLearnerId.set(lid, []);
    pendingByLearnerId.get(lid).push(sub);
    if (!learnerIdSet.has(lid)) otherPending.push(sub);
  });

  if (otherPending.length > 0) {
    container.appendChild(
      el(
        "div",
        {
          class: "callout-banner info",
          style: {
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            flexWrap: "wrap",
          },
        },
        [
          el("strong", {
            text: `${otherPending.length} pending Level Check${otherPending.length === 1 ? "" : "s"} awaiting review.`,
          }),
          el("button", {
            type: "button",
            class: "metro-btn accent sm",
            text: "Review Now",
            onClick: () =>
              openPlacementReviewModal(otherPending, {
                onReviewed: () => renderGuideOverviewTab(container, { switchTab }),
              }),
          }),
        ]
      )
    );
  }

  const grid = el("div", { class: "cards-grid" });

  learnerResults.forEach(({ learner, data, error }) => {
    const learnerSubs = pendingByLearnerId.get(Number(learner.id)) || [];
    const pendingCount = learnerSubs.length;
    const rpg = (data && data.rpg) || {};
    const level = rpg.level || learner.level || 1;
    const totalXp = rpg.total_xp ?? learner.total_xp ?? 0;
    const rankTitle = rpg.rank_title || "";

    const subtitleParts = [`Lv. ${level}`];
    if (rankTitle) subtitleParts.push(rankTitle);
    subtitleParts.push(`${totalXp} XP`);

    const headerBadges = el("div", { class: "chip-list", style: { alignItems: "center" } }, [
      el("span", { class: "muted-copy tabular", text: subtitleParts.join(" · ") }),
      pendingCount > 0
        ? el("button", {
            type: "button",
            class: "metro-btn accent sm",
            text: `${pendingCount} Level Check${pendingCount === 1 ? "" : "s"} Pending`,
            onClick: () =>
              openPlacementReviewModal(learnerSubs, {
                learnerName: learner.name,
                onReviewed: () => renderGuideOverviewTab(container, { switchTab }),
              }),
          })
        : null,
    ]);

    const bodyNodes = [];

    if (error || !data) {
      bodyNodes.push(
        el("p", {
          class: "form-error",
          text: (error && error.message) || `Could not load progress for ${learner.name}.`,
        })
      );
    } else {
      const skills = Array.isArray(data.skills) ? data.skills : [];
      const skillById = new Map(skills.map((s) => [s.id, s]));

      let activeSkills = [];
      if (Array.isArray(data.active_skill_ids) && data.active_skill_ids.length > 0) {
        activeSkills = data.active_skill_ids
          .map((id) => skillById.get(id))
          .filter(Boolean);
      } else {
        activeSkills = skills.filter((s) => s.is_active);
      }

      const focusSection = el("div", { class: "field-group" }, [
        el("span", { class: "field-label", text: "Currently Working On" }),
      ]);

      if (activeSkills.length === 0) {
        focusSection.appendChild(
          el("p", {
            class: "muted-copy",
            text: "No focus skills pinned yet — open their Skill Tree to pick a first win together.",
          })
        );
      } else {
        const activeList = el("div", { class: "slot-body" });
        activeSkills.forEach((skill) => {
          const isLocked = skill.status === "locked";
          activeList.appendChild(
            el(
              "div",
              {
                class: "metro-list-item",
                style: {
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "10px",
                  flexWrap: "wrap",
                },
              },
              [
                el("div", {}, [
                  el("strong", { text: skill.name }),
                  el("div", {
                    class: "muted-copy tabular",
                    text: `Current: ${formatLevel(skill.effective_level)}`,
                  }),
                ]),
                el("div", { class: "card-actions-row" }, [
                  el("button", {
                    type: "button",
                    class: "metro-btn subtle sm",
                    text: "Inspect",
                    onClick: () => {
                      appState.inspectingLearnerId = learner.id;
                      appState.learnerState = data;
                      openSkillModal(skill.id);
                    },
                  }),
                  el("button", {
                    type: "button",
                    class: "metro-btn accent sm",
                    disabled: isLocked,
                    text: "Sign Off",
                    onClick: () => {
                      appState.inspectingLearnerId = learner.id;
                      appState.learnerState = data;
                      openSignoffModal(skill.id);
                    },
                  }),
                ]),
              ]
            )
          );
        });
        focusSection.appendChild(activeList);
      }
      bodyNodes.push(focusSection);

      const allBadges = Array.isArray(data.badges) ? data.badges : [];
      const recentBadges = allBadges.slice(0, 6);
      if (recentBadges.length > 0) {
        const badgeStrip = el("div", {
          class: "chip-list",
          role: "list",
          "aria-label": `${learner.name}'s recent badges`,
          style: { alignItems: "center", gap: "8px" },
        });
        recentBadges.forEach((b) => {
          const title = formatBadgeTitle(b);
          const badgeBtn = el(
            "button",
            {
              type: "button",
              class: `home-badge-btn home-badge-btn--${b.kind === "domain" ? "domain" : "skill"}`,
              role: "listitem",
              title,
              "aria-label": title,
              onClick: () => {
                if (b.kind !== "domain") {
                  appState.inspectingLearnerId = learner.id;
                  appState.learnerState = data;
                  openSkillModal(b.id);
                } else {
                  appHooks.openTreeView(learner.id);
                }
              },
            },
            [createBadgeSvg(b, { size: b.kind === "domain" ? 36 : 34 })]
          );
          badgeStrip.appendChild(badgeBtn);
        });
        if (allBadges.length > 6) {
          badgeStrip.appendChild(
            el("span", {
              class: "badge tabular",
              text: `+${allBadges.length - 6}`,
            })
          );
        }
        bodyNodes.push(
          el("div", { class: "field-group" }, [
            el("span", { class: "field-label", text: `Recent Badges (${allBadges.length})` }),
            badgeStrip,
          ])
        );
      }
    }

    grid.appendChild(
      el("article", { class: "metro-slot" }, [
        el("div", { class: "slot-header" }, [
          el("div", { class: "slot-title-group" }, [
            el("h3", { class: "slot-title", text: learner.name }),
            headerBadges,
          ]),
          el("div", { class: "card-actions-row" }, [
            data
              ? el("button", {
                  type: "button",
                  class: "metro-btn accent sm",
                  text: "+ Sign Off",
                  onClick: () => openQuickSkillPicker(learner, data),
                })
              : null,
            el("button", {
              type: "button",
              class: "metro-btn subtle sm",
              text: "Open Skill Tree",
              onClick: () => appHooks.openTreeView(learner.id),
            }),
          ]),
        ]),
        el("div", { class: "slot-body" }, bodyNodes),
      ])
    );
  });

  container.appendChild(grid);
}
