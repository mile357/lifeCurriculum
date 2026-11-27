import {
  ThemeRegistry,
  applyThemeAndAccent,
  discoverAndLoadThemes,
  getActiveThemeDef,
  getEffectiveThemeAccent,
  getEffectiveThemeMode,
  getThemeAccents,
} from "./theme-engine.js?v=4";
import { createSkillTree } from "./tree.js?v=4";
import { printProficiencyScale } from "./print.js?v=4";

const LEVELS_ALL = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0];
const QUIZ_LEVELS = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0];

const HALF_STEP_GUIDE = [
  ["4.0", "Independent full mastery of 4.0 advanced criteria."],
  ["3.5", "Independent 3.0 + partial success at 4.0 criteria."],
  ["3.0", "Independent full mastery of 3.0 target criteria."],
  ["2.5", "Independent 2.0 + partial success at 3.0 criteria."],
  ["2.0", "Independent full mastery of 2.0 foundational criteria."],
  ["1.5", "Independent partial success at 2.0 foundational content."],
  ["1.0", "With help, partial success at 2.0 and/or 3.0 content."],
  ["0.5", "With help, partial success at 2.0 basics."],
  ["0.0", "No success yet, even with help."],
];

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
    themeId: "metro",
    theme: "dark",
    accentColor: "#00ABA9",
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
    themeId: user.themeId || user.theme_id || appState.themeSettings.themeId || "metro",
    theme: user.theme || user.theme_mode || appState.themeSettings.theme || "dark",
    accentColor: user.accentColor || user.accent_color || appState.themeSettings.accentColor || "#00ABA9",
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
  ctx.textContent = `${appState.user.name} · ${appState.user.role === "admin" ? "Leader" : "Learner"}`;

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
        text: "Create the first Admin Leader account to set up learners, review placements, and unlock the curriculum.",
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
  let selectedId = profiles.length > 0 ? profiles[0].id : null;

  const selectedLabel = el("p", {
    class: "muted-copy",
    text: selectedId ? `Enter 4-digit PIN for ${profiles[0].name}` : "No profiles found.",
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

  const profileGrid = el("div", { class: "profile-grid" });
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

  for (const p of profiles) {
    const initial = (p.name || "?").trim().charAt(0).toUpperCase();
    const tile = el(
      "button",
      {
        type: "button",
        class: `profile-tile${p.id === selectedId ? " selected" : ""}`,
        onClick: () => selectProfile(p),
      },
      [
        el("span", { class: "profile-avatar", text: initial }),
        el("div", {}, [
          el("div", { class: "profile-name", text: p.name }),
          el("span", {
            class: `badge${p.role === "admin" ? " accent" : ""}`,
            text: p.role === "admin" ? "Leader" : "Learner",
          }),
        ]),
      ]
    );
    tileButtons.push({ id: p.id, btn: tile });
    profileGrid.appendChild(tile);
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
            profileGrid,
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

async function toggleActiveSkill(skillId) {
  if (appState.user && appState.user.role === "admin" && appState.inspectingLearnerId && appState.inspectingLearnerId !== appState.user.id) {
    showToast("Working On pins are controlled by the signed-in learner.", "error");
    return;
  }
  try {
    const res = await apiFetch("/api/active-skills/toggle", {
      method: "POST",
      body: { skill_id: skillId },
    });
    await refreshLearnerState();
    if (appState.view === "home") {
      renderHomeView();
    } else if (appState.view === "tree" && appState.treeController) {
      appState.treeController.update(appState.learnerState);
    }
    const activeSet = new Set(res.active_skill_ids || []);
    showToast(activeSet.has(skillId) ? "Pinned to Working On." : "Removed from Working On.");
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ============================================================================
// Learner Home View
// ============================================================================

function renderHomeView() {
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
  };
  const skills = state.skills || [];
  const domains = state.domains || [];
  const activeIds = new Set(state.active_skill_ids || []);
  const activeSkills = skills.filter((s) => activeIds.has(s.id));
  const proficientCount = skills.filter((s) => s.effective_level >= 3.0).length;
  const masteredCount = skills.filter((s) => s.effective_level >= 4.0).length;
  const unlockedDomains = domains.filter((d) => d.unlocked).length;
  const suspendedCount = skills.filter((s) => s.status === "locked_suspended").length;

  // 1. RPG Progress Hero
  const hero = el("div", { class: "metro-slot" }, [
    el("div", { class: "rpg-hero" }, [
      el("div", { class: "rpg-identity" }, [
        el("span", { class: "eyebrow", text: `${state.learner.name} · Character Progress` }),
        el("div", { class: "rpg-headline" }, [
          el("span", { class: "rpg-level-badge", text: `Lv. ${rpg.level}` }),
          el("span", { class: "rpg-rank-title", text: rpg.rank_title }),
          el("span", { class: "badge accent tabular", text: `${rpg.total_xp} XP` }),
        ]),
        el("div", { class: "xp-bar-track", role: "progressbar", "aria-valuenow": String(rpg.progress_pct || 0), "aria-valuemin": "0", "aria-valuemax": "100" }, [
          el("div", {
            class: "xp-bar-fill",
            style: { width: `${Math.max(2, Math.min(100, Number(rpg.progress_pct || 0)))}%` },
          }),
        ]),
        el("div", { class: "rpg-meta-row tabular" }, [
          el("span", {
            text: `${rpg.xp_into_level} / ${rpg.xp_for_next_level} XP to Level ${rpg.level + 1}`,
          }),
          el("span", {
            text: `${unlockedDomains}/${domains.length} Domains · ${proficientCount} Proficient · ${masteredCount} L4 Mastered`,
          }),
        ]),
      ]),
      el("div", { class: "rpg-actions" }, [
        el("button", {
          type: "button",
          class: "metro-btn accent",
          text: "Open RPG Skill Tree",
          onClick: () => openTreeView(null),
        }),
        suspendedCount > 0
          ? el("span", {
              class: "badge warning",
              text: `${suspendedCount} Paused Skill${suspendedCount > 1 ? "s" : ""}`,
            })
          : null,
      ]),
    ]),
  ]);

  container.appendChild(hero);

  // 2. Active Skills Section
  const activeSectionHead = el("div", { class: "section-header" }, [
    el("div", {}, [
      el("span", { class: "eyebrow", text: "Current Focus" }),
      el("h2", { class: "section-title", text: `Working On (${activeSkills.length})` }),
    ]),
    el("button", {
      type: "button",
      class: "metro-btn subtle sm",
      text: "Browse All Skills in Tree",
      onClick: () => openTreeView(null),
    }),
  ]);
  container.appendChild(activeSectionHead);

  if (activeSkills.length === 0) {
    container.appendChild(
      el("div", { class: "metro-slot" }, [
        el("div", { class: "slot-body" }, [
          el("p", {
            class: "muted-copy",
            text: "No active skills pinned yet. Open the Skill Tree to pick 1–3 skills you're actively working toward.",
          }),
          el("div", { class: "card-actions-row" }, [
            el("button", {
              type: "button",
              class: "metro-btn accent",
              text: "Explore Skill Tree",
              onClick: () => openTreeView(null),
            }),
          ]),
        ]),
      ])
    );
  } else {
    const grid = el("div", { class: "cards-grid" });
    for (const skill of activeSkills) {
      const domain = getDomainById(skill.domain_id);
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
          class: "badge",
          text: (domain && (domain.short_name || domain.name)) || skill.domain_id,
        })
      );
      if (skill.xp_earned > 0) {
        statusBadges.appendChild(el("span", { class: "badge accent tabular", text: `+${skill.xp_earned} XP` }));
      }
      if (skill.status === "locked_suspended") {
        statusBadges.appendChild(
          el("span", {
            class: "badge warning",
            text: `Paused at ${formatLevel(skill.achieved_level)}`,
          })
        );
      } else if (skill.status === "locked") {
        statusBadges.appendChild(el("span", { class: "badge", text: "Locked" }));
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

      const card = el("article", { class: "metro-list-item skill-card" }, [
        el("div", { class: "skill-card-top" }, [
          el("div", {}, [
            statusBadges,
            el("h3", { class: "skill-card-title", text: skill.name }),
            el("p", { class: "muted-copy", text: skill.summary }),
          ]),
          el("div", {
            class: pillClass,
            title: "Current effective Marzano level",
            text: formatLevel(skill.effective_level),
          }),
        ]),
        el("div", { class: "card-actions-row" }, [
          el("button", {
            type: "button",
            class: "metro-btn sm",
            text: "Scale & Details",
            onClick: () => openSkillModal(skill.id),
          }),
          el("button", {
            type: "button",
            class: "metro-btn accent sm",
            text: "Sign Off",
            disabled: skill.status === "locked",
            onClick: () => openSignoffModal(skill.id),
          }),
          el("button", {
            type: "button",
            class: "metro-btn subtle sm",
            text: "Print",
            onClick: () => printProficiencyScale(skill, domain, state.learner.name),
          }),
          el("button", {
            type: "button",
            class: "metro-btn subtle sm",
            text: "Unpin",
            onClick: () => toggleActiveSkill(skill.id),
          }),
        ]),
      ]);
      grid.appendChild(card);
    }
    container.appendChild(grid);
  }

  // 3. Domains & Quick Placement Checks
  container.appendChild(
    el("div", { class: "section-header" }, [
      el("div", {}, [
        el("span", { class: "eyebrow", text: "Curriculum Rings" }),
        el("h2", { class: "section-title", text: "Domains & Placement Checks" }),
      ]),
    ])
  );

  const domainGrid = el("div", { class: "domain-grid" });
  const sortedDomains = [...domains].sort((a, b) => (a.ring - b.ring) || (a.order - b.order));
  for (const d of sortedDomains) {
    const stats = d.stats || { total: 0, unlocked: 0, proficient: 0, mastered: 0 };
    const actions = el("div", { class: "card-actions-row" }, [
      el("button", {
        type: "button",
        class: "metro-btn sm",
        text: "Focus in Tree",
        onClick: async () => {
          await openTreeView(null);
          if (appState.treeController) appState.treeController.focusDomain(d.id);
        },
      }),
    ]);

    if (d.has_quiz && d.unlocked) {
      if (d.pending_quiz_submission_id) {
        actions.appendChild(el("span", { class: "badge info", text: "Placement Pending Review" }));
      } else {
        actions.appendChild(
          el("button", {
            type: "button",
            class: "metro-btn subtle sm",
            text: "Where are you at?",
            onClick: () => openQuizModal(d.id),
          })
        );
      }
    }

    domainGrid.appendChild(
      el("article", { class: `metro-list-item domain-card${d.unlocked ? "" : " locked"}` }, [
        el("div", {}, [
          el("div", { class: "chip-list" }, [
            el("span", { class: "badge", text: `Ring ${d.ring}` }),
            el("span", {
              class: `badge${d.unlocked ? " success" : ""}`,
              text: d.unlocked ? `${stats.proficient}/${stats.total} Proficient` : "Locked",
            }),
          ]),
          el("h3", { class: "skill-card-title", text: d.name }),
          el("p", {
            class: "muted-copy",
            text: d.unlocked
              ? d.description
              : (d.unmet_requirements && d.unmet_requirements.join(" · ")) || d.description,
          }),
        ]),
        actions,
      ])
    );
  }
  container.appendChild(domainGrid);
}

// ============================================================================
// Skill Tree View
// ============================================================================

function renderTreeView() {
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
      onSelectDomain: () => {},
      onTakeQuiz: (domainId) => openQuizModal(domainId),
      onToggleActive: (skillId) => toggleActiveSkill(skillId),
    });
  }
  if (state) {
    appState.treeController.update(state);
  }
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

  const actionRow = el("div", { class: "card-actions-row" }, [
    el("button", {
      type: "button",
      class: "metro-btn accent",
      text: "Sign Off Level",
      disabled: skill.status === "locked",
      onClick: () => openSignoffModal(skill.id),
    }),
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

  body.appendChild(
    el("div", { class: "skill-card-top" }, [
      el("div", {}, [
        el("p", { class: "muted-copy", text: skill.summary }),
        el("div", { class: "chip-list", style: { marginTop: "8px" } }, [
          el("span", { class: "badge accent tabular", text: `${skill.xp_earned || 0} XP Earned` }),
          skill.is_overridden ? el("span", { class: "badge info", text: "Customized" }) : null,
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

  if (skill.pending_peer_endorsement) {
    const p = skill.pending_peer_endorsement;
    const names = (p.approvers || []).map((a) => a.name).join(", ");
    body.appendChild(
      el("div", { class: "callout-banner info" }, [
        el("strong", {
          text: `${p.count} of ${p.required} Level 4 peer sign-offs toward Level ${formatLevel(p.target_level)}`,
        }),
        names
          ? el("span", { class: "muted-copy", text: `Endorsed by: ${names}. One more distinct Level 4 peer (or an Admin) completes this level.` })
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
    ["4.0", "Above & Beyond (Admin Only: 3.5–4.0)"],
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
                  text: e.approver_was_admin ? "Admin" : "L4 Peer",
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
    text: "Levels 3.5 and 4.0 are Admin-only. Levels 0.5–3.0 accept an Admin or two distinct Level 4 peers.",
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
            ? "No Admin leader available for >3.0 sign-off."
            : "No eligible Admin or Level 4 peer mentors available for this skill yet.",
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
          text: `${approver.name} (${approver.role === "admin" ? "Admin" : "L4 Peer"})`,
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
        lvl > 3.0 ? el("small", { text: "Admin Only" }) : el("small", { text: "Peer / Admin" }),
      ]
    );
    levelBtns.set(lvl, b);
    levelGrid.appendChild(b);
  });

  async function submitEndorsement(learnerId, targetSkillId, level, approverId, approverPin) {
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
    if (appState.view === "home") renderHomeView();
    if (appState.view === "tree" && appState.treeController) {
      appState.treeController.update(appState.learnerState);
    }
    if (!document.getElementById("skillModalBackdrop").hidden) {
      openSkillModal(targetSkillId);
    }
    const updatedSkill = res.skill || getSkillById(targetSkillId);
    if (updatedSkill && updatedSkill.pending_peer_endorsement && updatedSkill.effective_level < level) {
      const p = updatedSkill.pending_peer_endorsement;
      showToast(`Recorded ${p.count}/${p.required} L4 peer sign-off for ${formatLevel(p.target_level)}.`);
    } else {
      showToast(`${skill.name} updated to Level ${formatLevel(updatedSkill ? updatedSkill.effective_level : level)}!`);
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
// Domain Placement Quiz Modal ("Where are you at?")
// ============================================================================

async function openQuizModal(domainId) {
  const titleEl = document.getElementById("quizModalTitle");
  const body = document.getElementById("quizModalBody");
  const domain = getDomainById(domainId);
  titleEl.textContent = domain ? `${domain.name} — Where are you at?` : "Placement Check";
  clear(body);
  body.appendChild(el("p", { class: "muted-copy", text: "Loading placement questions…" }));
  openModal("quizModalBackdrop");

  let quiz;
  try {
    quiz = await apiFetch(`/api/domains/${encodeURIComponent(domainId)}/quiz`);
  } catch (err) {
    clear(body);
    body.appendChild(el("p", { class: "form-error", text: err.message }));
    return;
  }

  const questions = Array.isArray(quiz.questions) ? quiz.questions : [];
  if (questions.length === 0) {
    clear(body);
    body.appendChild(el("p", { class: "muted-copy", text: "No placement questions available for this domain." }));
    return;
  }

  const latestSub = quiz.latest_submission && Array.isArray(quiz.latest_submission.proposals)
    ? quiz.latest_submission
    : null;
  const answers = new Map(); // skill_id -> proposed_level (number or null for skip)
  let step = "questions"; // "questions" | "review"

  if (latestSub) {
    for (const q of questions) {
      answers.set(q.skill_id, 0.0);
    }
    for (const p of latestSub.proposals) {
      if (p && p.skill_id) {
        answers.set(p.skill_id, Math.min(3.0, Math.max(0.0, Number(p.proposed_level || 0))));
      }
    }
    step = "review";
  }

  function renderQuizStep() {
    clear(body);
    if (step === "questions") {
      body.appendChild(
        el("p", {
          class: "muted-copy",
          text: quiz.description || "Answer honestly to estimate your starting levels (max 3.0). You can adjust before submitting.",
        })
      );

      questions.forEach((q, idx) => {
        const qCard = el("div", { class: "quiz-question-card" }, [
          el("span", { class: "eyebrow", text: `Question ${idx + 1} of ${questions.length}` }),
          el("strong", { text: q.prompt }),
        ]);
        const optsWrap = el("div", { class: "quiz-options-list" });
        const currentVal = answers.get(q.skill_id);
        (q.options || []).forEach((opt) => {
          const clamped = Math.min(3.0, Math.max(0.0, Number(opt.estimated_level || 0)));
          const btn = el(
            "button",
            {
              type: "button",
              class: `quiz-option-btn${currentVal === clamped ? " selected" : ""}`,
              onClick: () => {
                answers.set(q.skill_id, clamped);
                renderQuizStep();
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

      const answeredCount = questions.filter((q) => answers.has(q.skill_id)).length;
      body.appendChild(
        el("div", { class: "admin-toolbar" }, [
          el("span", {
            class: "muted-copy",
            text: `${answeredCount} of ${questions.length} answered`,
          }),
          el("button", {
            type: "button",
            class: "metro-btn accent",
            text: "Review Estimated Levels →",
            onClick: () => {
              step = "review";
              renderQuizStep();
            },
          }),
        ])
      );
    } else {
      if (latestSub && latestSub.status === "pending") {
        body.appendChild(
          el("div", { class: "banner-info" }, [
            el("strong", { text: "Pending Admin Review" }),
            el("span", {
              text: " — Your latest submission is loaded below. Adjust any level to update it (replaces your previous submission), or start the quiz over.",
            }),
          ])
        );
      } else if (latestSub && latestSub.status === "reviewed") {
        body.appendChild(
          el("div", { class: "banner-info" }, [
            el("strong", { text: "Previous Placement Loaded" }),
            el("span", {
              text: " — Your last submission was already reviewed. Adjust any levels to submit an updated request, or start over.",
            }),
          ])
        );
      } else {
        body.appendChild(
          el("p", {
            class: "muted-copy",
            text: "Review and fine-tune your estimated starting levels before sending to an Admin leader for approval.",
          })
        );
      }

      questions.forEach((q) => {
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
                renderQuizStep();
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
              renderQuizStep();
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

      const leftActions = el("div", { class: "chip-list" }, [
        el("button", {
          type: "button",
          class: "metro-btn subtle",
          text: "← Edit Questions",
          onClick: () => {
            step = "questions";
            renderQuizStep();
          },
        }),
        el("button", {
          type: "button",
          class: "metro-btn subtle",
          text: "Start Over",
          onClick: () => {
            answers.clear();
            step = "questions";
            renderQuizStep();
          },
        }),
      ]);

      body.appendChild(
        el("div", { class: "admin-toolbar" }, [
          leftActions,
          el("button", {
            type: "button",
            class: "metro-btn accent",
            text: latestSub && latestSub.status === "pending" ? "Update Submission" : "Submit for Admin Review",
            onClick: async () => {
              const proposals = [];
              for (const q of questions) {
                const chosen = answers.has(q.skill_id) ? answers.get(q.skill_id) : 0.0;
                if (chosen !== null && chosen > 0) {
                  proposals.push({
                    skill_id: q.skill_id,
                    proposed_level: Math.min(3.0, Number(chosen)),
                  });
                }
              }
              if (proposals.length === 0) {
                showToast("Select at least one skill level > 0.0 or adjust an estimate.", "error");
                return;
              }
              try {
                await apiFetch(`/api/domains/${encodeURIComponent(domainId)}/quiz/submit`, {
                  method: "POST",
                  body: { proposals },
                });
                closeModal("quizModalBackdrop");
                await refreshLearnerState();
                if (appState.view === "home") renderHomeView();
                if (appState.view === "tree" && appState.treeController) {
                  appState.treeController.update(appState.learnerState);
                }
                showToast(
                  latestSub && latestSub.status === "pending"
                    ? "Placement submission updated for Admin review."
                    : "Placement check submitted for Admin review."
                );
              } catch (err) {
                showToast(err.message, "error");
              }
            },
          }),
        ])
      );
    }
  }

  renderQuizStep();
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
    ["placements", "Pending Placements"],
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
  container.appendChild(el("p", { class: "muted-copy", text: "Loading pending placements…" }));
  const data = await apiFetch("/api/admin/placements");
  clear(container);

  const submissions = data.submissions || data.placements || [];
  if (submissions.length === 0) {
    container.appendChild(
      el("div", { class: "metro-slot" }, [
        el("p", { class: "muted-copy", text: "No pending placement quiz submissions right now." }),
      ])
    );
    return;
  }

  submissions.forEach((sub) => {
    const proposals = sub.proposals || [];
    const decisions = new Map(
      proposals.map((p) => [p.skill_id, Number(p.proposed_level || 0)])
    );

    const rowsWrap = el("div", { class: "slot-body" });
    proposals.forEach((p) => {
      const select = el(
        "select",
        {
          class: "metro-select",
          style: { width: "auto", minWidth: "150px" },
          onChange: (evt) => {
            decisions.set(p.skill_id, Number(evt.target.value));
          },
        },
        [0, ...LEVELS_ALL].map((lvl) => {
          const opt = el("option", {
            value: lvl,
            text: lvl === 0 ? "0.0 (Skip / Reject)" : `Approve ${formatLevel(lvl)}`,
          });
          if (Number(lvl) === Number(p.proposed_level)) opt.selected = true;
          return opt;
        })
      );

      rowsWrap.appendChild(
        el("div", {
          class: "metro-list-item",
          style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" },
        }, [
          el("div", {}, [
            el("strong", { text: p.skill_name || p.skill_id }),
            el("div", {
              class: "muted-copy",
              text: `Learner estimated: ${formatLevel(p.proposed_level)}`,
            }),
          ]),
          select,
        ])
      );
    });

    const submitReview = async (useProposed) => {
      const payload = proposals.map((p) => ({
        skill_id: p.skill_id,
        approved_level: useProposed ? Number(p.proposed_level) : Number(decisions.get(p.skill_id) || 0),
      }));
      try {
        await apiFetch(`/api/admin/placements/${sub.id}/review`, {
          method: "POST",
          body: { decisions: payload },
        });
        showToast(`Reviewed placement for ${sub.learner_name || "learner"}.`);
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
  appState.themeSettings = nextSettings;
  applyThemeAndAccent(nextSettings);
  if (appState.user) {
    try {
      await apiFetch("/api/me/preferences", {
        method: "PUT",
        body: nextSettings,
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
  const themes = Array.from(ThemeRegistry.values()).sort((a, b) => (a.order || 99) - (b.order || 99));

  // Mode Toggle
  const allowedModes = Array.isArray(activeTheme.modes) && activeTheme.modes.length ? activeTheme.modes : ["dark", "light"];
  const modeSection = el("div", {}, [
    el("h3", { class: "flyout-section-title", text: "Color Mode" }),
    el(
      "div",
      { class: "card-actions-row" },
      ["dark", "light"].map((mode) => {
        const supported = allowedModes.includes(mode);
        return el("button", {
          type: "button",
          class: `metro-btn sm${effectiveMode === mode ? " active" : " subtle"}`,
          disabled: !supported,
          text: mode === "dark" ? "Dark" : "Light",
          onClick: async () => {
            await persistThemeSettings({ ...appState.themeSettings, theme: mode });
            renderSettingsFlyout();
          },
        });
      })
    ),
  ]);

  // Accent Swatches
  const accents = getThemeAccents(activeTheme);
  const accentGrid = el(
    "div",
    { class: "accent-grid" },
    accents.map((a) => {
      const hex = a.hex || a;
      const isSelected = String(effectiveAccent).toUpperCase() === String(hex).toUpperCase();
      return el("button", {
        type: "button",
        class: `accent-swatch-btn${isSelected ? " selected" : ""}`,
        style: { backgroundColor: hex },
        title: a.name || hex,
        "aria-label": `Accent ${a.name || hex}`,
        onClick: async () => {
          await persistThemeSettings({ ...appState.themeSettings, accentColor: hex });
          renderSettingsFlyout();
        },
      });
    })
  );

  // Theme Picker
  const themeGrid = el(
    "div",
    { class: "theme-picker-grid" },
    themes.map((t) => {
      const preview =
        (t.preview && (t.preview[effectiveMode] || t.preview[t.defaultMode || "dark"] || t.preview.dark || t.preview.light)) ||
        { canvas: "#000000", tile: "#111111", accent: t.defaultAccent || "#00ABA9" };
      const isSelected = t.id === activeTheme.id;
      return el(
        "button",
        {
          type: "button",
          class: `theme-card-btn${isSelected ? " selected" : ""}`,
          title: t.description || t.name,
          onClick: async () => {
            const nextMode =
              Array.isArray(t.modes) && t.modes.includes(appState.themeSettings.theme)
                ? appState.themeSettings.theme
                : t.defaultMode || "dark";
            const nextAccent = t.defaultAccent || appState.themeSettings.accentColor;
            await persistThemeSettings({
              themeId: t.id,
              theme: nextMode,
              accentColor: nextAccent,
            });
            renderSettingsFlyout();
          },
        },
        [
          el("strong", { text: t.name }),
          el("div", { class: "theme-swatch-row" }, [
            el("span", { class: "theme-swatch-chip", style: { backgroundColor: preview.canvas } }),
            el("span", { class: "theme-swatch-chip", style: { backgroundColor: preview.tile } }),
            el("span", { class: "theme-swatch-chip", style: { backgroundColor: preview.accent } }),
          ]),
        ]
      );
    })
  );

  body.appendChild(modeSection);
  body.appendChild(
    el("div", {}, [
      el("h3", { class: "flyout-section-title", text: "Accent Color" }),
      accentGrid,
    ])
  );
  body.appendChild(
    el("div", {}, [
      el("h3", { class: "flyout-section-title", text: `Themes (${themes.length})` }),
      themeGrid,
    ])
  );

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
