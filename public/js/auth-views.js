/**
 * LifeCurriculum — First-Run Setup, Profile Login & Guide Profile Lookup
 */

import { createBadgeSvg, formatBadgeTitle } from "../badges.js?v=18";
import { apiFetch } from "./api.js?v=18";
import { appHooks, appState, syncThemeFromUser } from "./state.js?v=18";
import { clear, createPinPad, el, showToast } from "./ui-kit.js?v=18";

export async function getGuideProfiles() {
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

export function renderSetupView() {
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
          await appHooks.navigateTo("admin");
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

export function renderLoginView() {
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
      await appHooks.routeAfterAuth(res);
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

