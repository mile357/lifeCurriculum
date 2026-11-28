/**
 * LifeCurriculum — Guide Hub Orchestrator & Family Launch Card
 */

import { apiFetch } from "../api.js?v=19";
import { appHooks, appState } from "../state.js?v=19";
import { clear, el } from "../ui-kit.js?v=19";
import { renderGuideAuditTab } from "./guide-audit.js?v=19";
import { renderGuideCurriculumTab } from "./guide-curriculum.js?v=19";
import { renderGuideOverviewTab } from "./guide-overview.js?v=19";
import { renderGuidePeopleTab } from "./guide-people.js?v=19";
import { renderGuidePlacementsTab } from "./guide-placements.js?v=19";
import { renderGuideSignoffTab } from "./guide-signoff.js?v=19";

const LAUNCH_CARD_DISMISSED_KEY = "lc_launch_card_dismissed_v1";

const GUIDE_TABS = [
  ["overview", "Family Overview"],
  ["placements", "Level Checks"],
  ["signoff", "Quick Sign-Off"],
  ["audit", "Audit & Rollback"],
  ["curriculum", "Curriculum & Sync"],
  ["people", "People & PINs"],
];

const VALID_TAB_KEYS = new Set(GUIDE_TABS.map(([k]) => k));

let guideRenderSeq = 0;

function isLaunchCardDismissed() {
  try {
    return window.localStorage.getItem(LAUNCH_CARD_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function dismissLaunchCard() {
  try {
    window.localStorage.setItem(LAUNCH_CARD_DISMISSED_KEY, "1");
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

function buildFamilyLaunchCard(users, switchTab) {
  if (isLaunchCardDismissed()) return null;

  const learners = users.filter((u) => u.role === "learner");
  const hasLearners = learners.length > 0;
  const totalEndorsements = users.reduce(
    (sum, u) => sum + Number(u.endorsements_granted || 0),
    0
  );
  const learnersHaveXp = learners.some((u) => Number(u.total_xp || 0) > 0);
  const hasAnyEndorsement = totalEndorsements > 0 || learnersHaveXp;

  if (hasLearners && hasAnyEndorsement) return null;

  const firstLearner = learners[0] || null;
  let cardEl = null;

  const stepRow = (stepNum, done, title, copy, actionLabel, onAction, primary = false) =>
    el(
      "div",
      {
        class: "metro-list-item",
        style: {
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "12px",
          flexWrap: "wrap",
        },
      },
      [
        el("div", {}, [
          el("div", { class: "chip-list", style: { alignItems: "center" } }, [
            el("span", {
              class: `badge${done ? " success" : " accent"}`,
              text: done ? "Done" : `Step ${stepNum}`,
            }),
            el("strong", { text: title }),
          ]),
          el("div", { class: "muted-copy", text: copy }),
        ]),
        el("button", {
          type: "button",
          class: `metro-btn sm${primary ? " accent" : " subtle"}`,
          text: actionLabel,
          onClick: onAction,
        }),
      ]
    );

  cardEl = el("div", { class: "metro-slot" }, [
    el("div", { class: "slot-header" }, [
      el("div", { class: "slot-title-group" }, [
        el("span", { class: "eyebrow", text: "Getting Started" }),
        el("h3", { class: "slot-title", text: "3-Step Family Launch" }),
      ]),
      el("button", {
        type: "button",
        class: "metro-btn subtle sm",
        style: { minHeight: "44px", minWidth: "44px" },
        text: "Dismiss",
        onClick: () => {
          dismissLaunchCard();
          if (cardEl && cardEl.parentNode) {
            cardEl.remove();
          }
        },
      }),
    ]),
    el("div", { class: "slot-body" }, [
      stepRow(
        1,
        hasLearners,
        "Add a Learner",
        hasLearners
          ? `${learners.length} learner profile${learners.length === 1 ? "" : "s"} ready.`
          : "Create a learner profile with a 4-digit PIN.",
        hasLearners ? "Manage People" : "Add Learner",
        () => switchTab("people"),
        !hasLearners
      ),
      stepRow(
        2,
        false,
        "Pick a 15-Minute First Win Together",
        firstLearner
          ? `Open ${firstLearner.name}'s Skill Tree and pin one approachable Ring 1 skill together.`
          : "Once you add a learner, open their Skill Tree to pick a quick first win together.",
        firstLearner ? `Open ${firstLearner.name}'s Tree` : "Add Learner First",
        () => {
          if (firstLearner) {
            appHooks.openTreeView(firstLearner.id);
          } else {
            switchTab("people");
          }
        },
        hasLearners && !hasAnyEndorsement
      ),
      stepRow(
        3,
        hasAnyEndorsement,
        "Try an In-Person Sign-Off",
        "Watch a real-world demonstration and record your first Guide sign-off.",
        "Open Quick Sign-Off",
        () => switchTab("signoff"),
        false
      ),
      el("p", {
        class: "muted-copy",
        text: "3.0 is the Badge Target (independent mastery) — 4.0 is bonus mastery & peer mentoring.",
      }),
    ]),
  ]);

  return cardEl;
}

export async function renderGuideHub() {
  const reqId = ++guideRenderSeq;
  const container = document.getElementById("adminView");
  if (!container) return;
  clear(container);

  if (!VALID_TAB_KEYS.has(appState.adminTab)) {
    appState.adminTab = "overview";
  }

  // Load user directory quietly so tabs, Launch Card & Inspect Tree have fresh data
  try {
    const userRes = await apiFetch("/api/admin/users");
    if (reqId !== guideRenderSeq) return;
    appState.adminUsers = userRes.users || [];
  } catch {
    if (reqId !== guideRenderSeq) return;
    appState.adminUsers = [];
  }

  const switchTab = (key) => {
    if (!VALID_TAB_KEYS.has(key)) return;
    appState.adminTab = key;
    renderGuideHub();
  };

  const pivotBar = el("div", { class: "sub-pivots", role: "tablist" });
  GUIDE_TABS.forEach(([key, label]) => {
    pivotBar.appendChild(
      el("button", {
        type: "button",
        role: "tab",
        class: `pivot-tab${appState.adminTab === key ? " active" : ""}`,
        "aria-selected": String(appState.adminTab === key),
        text: label,
        onClick: () => switchTab(key),
      })
    );
  });

  const toolbar = el("div", { class: "admin-toolbar" }, [
    el("div", {}, [
      el("span", { class: "eyebrow", text: "Guide Console" }),
      el("h2", { class: "section-title", text: "Guide Hub" }),
    ]),
    el("button", {
      type: "button",
      class: "metro-btn accent sm",
      text: "Inspect Learner Tree",
      onClick: () => {
        const firstLearner =
          appState.adminUsers.find((u) => u.role === "learner") || appState.user;
        appHooks.openTreeView(firstLearner ? firstLearner.id : null);
      },
    }),
  ]);

  const launchCard = buildFamilyLaunchCard(appState.adminUsers, switchTab);
  const tabContent = el("div", { class: "slot-body" });

  container.appendChild(toolbar);
  if (launchCard) {
    container.appendChild(launchCard);
  }
  container.appendChild(pivotBar);
  container.appendChild(tabContent);

  try {
    if (appState.adminTab === "overview") {
      await renderGuideOverviewTab(tabContent, { switchTab });
    } else if (appState.adminTab === "placements") {
      await renderGuidePlacementsTab(tabContent);
    } else if (appState.adminTab === "signoff") {
      await renderGuideSignoffTab(tabContent);
    } else if (appState.adminTab === "audit") {
      await renderGuideAuditTab(tabContent);
    } else if (appState.adminTab === "curriculum") {
      await renderGuideCurriculumTab(tabContent);
    } else if (appState.adminTab === "people") {
      await renderGuidePeopleTab(tabContent, { onRefreshHub: renderGuideHub });
    }
  } catch (err) {
    if (reqId !== guideRenderSeq) return;
    clear(tabContent);
    tabContent.appendChild(
      el("div", { class: "metro-slot" }, [
        el("p", {
          class: "form-error",
          text: err.message || "Could not load this Guide tab.",
        }),
      ])
    );
  }
}

export { renderGuideHub as renderAdminView };
