/**
 * LifeCurriculum — Guide Hub Orchestrator & Team Launch Card
 */

import { apiFetch } from "../api.js?v=41";
import { appHooks, appState } from "../state.js?v=41";
import { clear, el, showToast } from "../ui-kit.js?v=41";
import { renderGuideAuditTab } from "./guide-audit.js?v=41";
import { renderGuideCurriculumTab } from "./guide-curriculum.js?v=41";
import { renderGuideOverviewTab } from "./guide-overview.js?v=41";
import { openPersonDialog } from "./guide-people.js?v=41";

async function downloadAdminBackup(btn) {
  if (!btn || btn.disabled) return;
  const origText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Preparing Backup…";
  try {
    const res = await fetch("/api/admin/backup", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) {
      let msg = `Backup failed (${res.status})`;
      try {
        const errData = await res.json();
        if (errData && errData.error) msg = errData.error;
      } catch {
        // non-JSON error body
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const disp = res.headers.get("Content-Disposition") || "";
    const match = disp.match(/filename="?([^";]+)"?/i);
    const filename = (match && match[1]) || "lifecurriculum-backup.zip";
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showToast(`Downloaded ${filename}`, "info");
  } catch (err) {
    showToast((err && err.message) || "Could not download backup.", "error");
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
}

const LAUNCH_CARD_DISMISSED_KEY = "lc_launch_card_dismissed_v1";

const GUIDE_TABS = [
  ["overview", "Team Overview"],
  ["audit", "Audit & Rollback"],
  ["curriculum", "Curriculum & Sync"],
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

function buildTeamLaunchCard(users, switchTab, onRefreshHub) {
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
        el("h3", { class: "slot-title", text: "3-Step Team Launch" }),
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
        hasLearners ? "+ Add Person" : "Add Learner",
        () => openPersonDialog(null, onRefreshHub),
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
            openPersonDialog(null, onRefreshHub);
          }
        },
        hasLearners && !hasAnyEndorsement
      ),
      stepRow(
        3,
        hasAnyEndorsement,
        "Try an In-Person Sign-Off",
        "Watch a real-world demonstration and record your first Guide sign-off from Team Overview.",
        "Go to Team Overview",
        () => switchTab("overview"),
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

  const isAdmin = Boolean(appState.user && appState.user.role === "admin");
  const backupBtn = isAdmin
    ? el("button", {
        type: "button",
        class: "metro-btn subtle sm",
        style: { minHeight: "44px" },
        text: "Download Backup (.zip)",
        title: "Download a snapshot of the database and local custom packs",
        onClick: (evt) => downloadAdminBackup(evt.currentTarget),
      })
    : null;

  const toolbar = el("div", { class: "admin-toolbar" }, [
    el("h2", { class: "section-title", text: "Administration" }),
    backupBtn,
  ]);

  const activeUsers = (appState.adminUsers || []).filter((u) => !u.archived_at);
  const launchCard = buildTeamLaunchCard(activeUsers, switchTab, renderGuideHub);
  const tabContent = el("div", { class: "slot-body" });

  container.appendChild(toolbar);
  if (launchCard) {
    container.appendChild(launchCard);
  }
  container.appendChild(pivotBar);
  container.appendChild(tabContent);

  try {
    if (appState.adminTab === "overview") {
      await renderGuideOverviewTab(tabContent, { switchTab, onRefreshHub: renderGuideHub });
    } else if (appState.adminTab === "audit") {
      await renderGuideAuditTab(tabContent);
    } else if (appState.adminTab === "curriculum") {
      await renderGuideCurriculumTab(tabContent);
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
