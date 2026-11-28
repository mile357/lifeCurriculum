/**
 * LifeCurriculum — Guide Hub: Family Overview
 */

import { createBadgeSvg, formatBadgeTitle } from "../../badges.js?v=19";
import { apiFetch } from "../api.js?v=19";
import { formatLevel } from "../constants.js?v=19";
import { openSignoffModal, openSkillModal } from "../modals.js?v=19";
import { appHooks, appState } from "../state.js?v=19";
import { clear, el } from "../ui-kit.js?v=19";

let overviewLoadSeq = 0;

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
            el("span", { class: "eyebrow", text: "Family Overview" }),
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
    el("p", { class: "muted-copy", text: "Loading family overview…" })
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
  submissions.forEach((sub) => {
    const lid = Number(sub.learner_id);
    pendingByLearnerId.set(lid, (pendingByLearnerId.get(lid) || 0) + 1);
  });

  const grid = el("div", { class: "cards-grid" });

  learnerResults.forEach(({ learner, data, error }) => {
    const pendingCount = pendingByLearnerId.get(Number(learner.id)) || 0;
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
            onClick: () => goToTab("placements"),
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
          el("button", {
            type: "button",
            class: "metro-btn subtle sm",
            text: "Open Skill Tree",
            onClick: () => appHooks.openTreeView(learner.id),
          }),
        ]),
        el("div", { class: "slot-body" }, bodyNodes),
      ])
    );
  });

  container.appendChild(grid);
}
