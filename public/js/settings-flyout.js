/**
 * LifeCurriculum — Settings & Appearance Flyout
 */

import {
  CANONICAL_THEME_ID,
  applyThemeAndAccent,
  getActiveThemeDef,
  getEffectiveThemeAccent,
  getEffectiveThemeMode,
  getThemeAccents,
} from "../theme-engine.js?v=20";
import { apiFetch } from "./api.js?v=20";
import { renderHomeView } from "./home-view.js?v=20";
import {
  appHooks,
  appState,
  isViewingOwnLearnerState,
  resetSessionState,
} from "./state.js?v=20";
import { clear, el, showToast } from "./ui-kit.js?v=20";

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

export function renderSettingsFlyout() {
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
                appHooks.maybePlayMapCelebration(lastCel.map.source_skill_ids || null, lastCel.map);
              } else if (hasHome) {
                if (appState.view !== "home") {
                  appHooks.destroyTreeIfMounted();
                  appHooks.showSection("home");
                }
                renderHomeView({ replayHome: lastCel.home });
              } else if (hasMap) {
                if (appState.view !== "tree") {
                  appState.inspectingLearnerId = null;
                  appHooks.showSection("tree");
                  appHooks.renderTreeView({
                    sourceSkillIds: lastCel.map.source_skill_ids || null,
                    replayMap: lastCel.map,
                  });
                } else {
                  appHooks.maybePlayMapCelebration(lastCel.map.source_skill_ids || null, lastCel.map);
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
            text: `Signed in as ${appState.user.name} (${appState.user.role === "admin" ? "Guide" : "Learner"}).`,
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
              resetSessionState();
              try {
                const bs = await apiFetch("/api/auth/bootstrap-status");
                appState.profiles = bs.profiles || [];
              } catch (err) {
                showToast(err.message || "Could not refresh profiles.", "error");
              }
              await appHooks.navigateTo("login");
            },
          }),
        ]),
      ])
    );
  }
}

export function openSettingsFlyout() {
  renderSettingsFlyout();
  document.getElementById("settingsBackdrop").hidden = false;
  const flyout = document.getElementById("settingsFlyout");
  flyout.classList.add("open");
  flyout.setAttribute("aria-hidden", "false");
  document.getElementById("settingsToggleBtn").setAttribute("aria-expanded", "true");
}

export function closeSettingsFlyout() {
  document.getElementById("settingsBackdrop").hidden = true;
  const flyout = document.getElementById("settingsFlyout");
  flyout.classList.remove("open");
  flyout.setAttribute("aria-hidden", "true");
  document.getElementById("settingsToggleBtn").setAttribute("aria-expanded", "false");
}
