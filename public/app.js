/**
 * LifeCurriculum — Application Orchestrator & Bootstrap
 */

import {
  THEME_CACHE_KEY,
  applyThemeAndAccent,
  discoverAndLoadThemes,
} from "./theme-engine.js?v=27";
import { createSkillTree } from "./tree.js?v=27";
import { printProficiencyScale } from "./print.js?v=27";
import { renderGuideHub } from "./js/guide/guide-hub.js?v=27";
import { apiFetch, setSessionExpiredHandler } from "./js/api.js?v=27";
import { renderLoginView, renderSetupView } from "./js/auth-views.js?v=27";
import {
  acknowledgeCelebrations,
  renderHomeView,
  toggleActiveSkill,
} from "./js/home-view.js?v=27";
import { openDomainModal, openSkillModal } from "./js/modals.js?v=27";
import { openQuizModal } from "./js/quiz-modal.js?v=27";
import {
  closeSettingsFlyout,
  openSettingsFlyout,
} from "./js/settings-flyout.js?v=27";
import {
  appState,
  isViewingOwnLearnerState,
  registerAppHooks,
  registerSessionResetHook,
  resetSessionState,
  syncThemeFromUser,
} from "./js/state.js?v=27";
import {
  clear,
  closeModal,
  el,
  modalStack,
  showToast,
} from "./js/ui-kit.js?v=27";

void printProficiencyScale;

// ============================================================================
// Learner State & Tree Lifecycle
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
    source_skill_ids:
      Array.isArray(sourceSkillIds) && sourceSkillIds.length > 0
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

function resolveTreesAndScope(state) {
  const rawTrees = Array.isArray(state && state.trees) ? state.trees : [];
  if (rawTrees.length === 0) {
    return { trees: [], activeTree: null, scopedState: state };
  }
  let activeTree = rawTrees.find((t) => t.id === appState.activeTreeId) || rawTrees[0];
  appState.activeTreeId = activeTree.id;

  if (rawTrees.length === 1) {
    return {
      trees: rawTrees,
      activeTree,
      scopedState: {
        ...state,
        ring_titles: activeTree.ring_titles || {},
      },
    };
  }

  const domSet = new Set(activeTree.domain_ids || []);
  const scopedDomains = (state.domains || []).filter((d) => domSet.has(d.id));
  const scopedSkills = (state.skills || []).filter((s) => domSet.has(s.domain_id));
  const scopedActiveIds = (state.active_skill_ids || []).filter((sid) =>
    scopedSkills.some((s) => s.id === sid)
  );
  return {
    trees: rawTrees,
    activeTree,
    scopedState: {
      ...state,
      domains: scopedDomains,
      skills: scopedSkills,
      active_skill_ids: scopedActiveIds,
      ring_titles: activeTree.ring_titles || {},
    },
  };
}

function renderTreeSwitcher(trees, activeTree) {
  const bar = document.getElementById("treeSwitcherBar");
  if (!bar) return;
  clear(bar);

  if (!trees || trees.length === 0) {
    bar.hidden = true;
    return;
  }

  bar.hidden = false;
  if (trees.length === 1) {
    bar.appendChild(
      el("h2", { class: "tree-switcher-title", text: activeTree.name || "Skill Tree" })
    );
    return;
  }

  const pivot = el("nav", {
    class: "tree-switcher-pivot",
    role: "tablist",
    "aria-label": "Skill trees",
  });
  for (const tree of trees) {
    const isActive = activeTree && tree.id === activeTree.id;
    pivot.appendChild(
      el("button", {
        type: "button",
        role: "tab",
        "aria-selected": isActive ? "true" : "false",
        class: `tree-switcher-tab${isActive ? " active" : ""}`,
        text: tree.name || tree.id,
        onClick: () => {
          if (appState.activeTreeId === tree.id) return;
          appState.activeTreeId = tree.id;
          renderTreeView({ resetView: true });
        },
      })
    );
  }
  bar.appendChild(pivot);
}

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
    const users = appState.adminUsers.length
      ? appState.adminUsers
      : state && state.learner
        ? [state.learner]
        : [];
    users.forEach((u) => {
      const opt = el("option", { value: u.id, text: `${u.name} (${u.role === "admin" ? "Guide" : "Learner"})` });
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
        text: "← Back to Guide Hub",
        onClick: () => navigateTo("admin"),
      })
    );
  } else {
    banner.hidden = true;
  }

  const { trees, activeTree, scopedState } = resolveTreesAndScope(state);
  renderTreeSwitcher(trees, activeTree);

  const hasDomains = scopedState && Array.isArray(scopedState.domains) && scopedState.domains.length > 0;
  if (state && !hasDomains) {
    destroyTreeIfMounted();
    clear(mount);
    const isAdmin = appState.user && appState.user.role === "admin";
    mount.appendChild(
      el("div", { class: "metro-slot tree-empty-state" }, [
        el("h3", { class: "slot-title", text: "No Active Curriculum Packs" }),
        el("p", {
          class: "muted-copy",
          text: isAdmin
            ? "Enable an installed pack or install one from GitHub in Guide Hub → Curriculum & Sync."
            : "No curriculum packs are enabled right now. Ask a Guide to enable or install a pack.",
        }),
        isAdmin
          ? el("button", {
              type: "button",
              class: "metro-btn accent",
              text: "Open Curriculum & Sync",
              onClick: () => {
                appState.adminTab = "curriculum";
                navigateTo("admin");
              },
            })
          : null,
      ])
    );
    return;
  }

  if (!appState.treeController) {
    clear(mount);
    const rawCtrl = createSkillTree(mount, {
      onSelectSkill: (skillId) => openSkillModal(skillId),
      onSelectDomain: (domainId) => openDomainModal(domainId),
      onTakeQuiz: (domainId) => openQuizModal(domainId),
      onToggleActive: (skillId) => toggleActiveSkill(skillId),
    });
    const rawFocusDomain = rawCtrl.focusDomain;
    rawCtrl.focusDomain = (domainId) => {
      const fullTrees = (appState.learnerState && appState.learnerState.trees) || [];
      const ownerTree = fullTrees.find((t) => (t.domain_ids || []).includes(domainId));
      if (ownerTree && ownerTree.id !== appState.activeTreeId) {
        appState.activeTreeId = ownerTree.id;
        renderTreeView({ resetView: false });
      }
      return rawFocusDomain(domainId);
    };
    appState.treeController = rawCtrl;
  }
  if (scopedState) {
    appState.treeController.update(scopedState);
    if (opts.resetView && typeof appState.treeController.resetView === "function") {
      appState.treeController.resetView();
    }
    maybePlayMapCelebration(opts.sourceSkillIds || null, opts.replayMap || null);
  }
}

// ============================================================================
// Navigation & Header
// ============================================================================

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
  ctx.textContent = `${appState.user.name} · ${appState.user.role === "admin" ? "Guide" : "Learner"}`;

  if (appState.user.role === "admin") {
    nav.appendChild(
      el("button", {
        type: "button",
        class: `metro-btn sm${appState.view === "admin" ? " active" : " subtle"}`,
        text: "Guide Hub",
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

let navSeq = 0;

async function navigateTo(viewName) {
  const reqId = ++navSeq;
  if (viewName !== "tree") {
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
    try {
      await refreshLearnerState();
      if (reqId !== navSeq) return;
      renderHomeView();
    } catch (err) {
      if (reqId !== navSeq || err.sessionExpired) return;
      showToast(err.message || "Could not load your home view.", "error");
      const homeEl = document.getElementById("homeView");
      if (homeEl) {
        clear(homeEl);
        homeEl.appendChild(
          el("div", { class: "metro-slot" }, [
            el("p", {
              class: "form-error",
              text: err.message || "Could not load your progress right now.",
            }),
          ])
        );
      }
    }
  } else if (viewName === "admin") {
    showSection("admin");
    await renderGuideHub();
  }
}

async function openTreeView(learnerId = null) {
  const reqId = ++navSeq;
  appState.inspectingLearnerId = learnerId;
  showSection("tree");
  try {
    await refreshLearnerState();
    if (reqId !== navSeq) return;
    renderTreeView();
  } catch (err) {
    if (reqId !== navSeq || err.sessionExpired) return;
    showToast(err.message || "Could not load skill tree.", "error");
  }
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
// Wire Hooks, Session Expiry, Chrome Events & Bootstrap
// ============================================================================

registerSessionResetHook(destroyTreeIfMounted);
registerAppHooks({
  navigateTo,
  openTreeView,
  routeAfterAuth,
  refreshLearnerState,
  renderTreeView,
  showSection,
  maybePlayMapCelebration,
  destroyTreeIfMounted,
});

setSessionExpiredHandler(async () => {
  resetSessionState();
  showToast("Session expired — please sign in again.", "error");
  try {
    const status = await apiFetch("/api/auth/bootstrap-status");
    appState.needsSetup = Boolean(status.needs_setup);
    appState.profiles = status.profiles || [];
  } catch {
    // ignore transient offline error
  }
  await navigateTo("login");
});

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
