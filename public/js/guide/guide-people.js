/**
 * LifeCurriculum — Guide Hub: People & PINs
 */

import { apiFetch } from "../api.js?v=19";
import { appHooks, appState } from "../state.js?v=19";
import {
  clear,
  confirmActionDialog,
  el,
  openDialogModal,
  showToast,
} from "../ui-kit.js?v=19";

export async function renderGuidePeopleTab(container, { onRefreshHub } = {}) {
  const users = appState.adminUsers || [];
  clear(container);

  const refresh = async () => {
    if (typeof onRefreshHub === "function") {
      await onRefreshHub();
      return;
    }
    try {
      const userRes = await apiFetch("/api/admin/users");
      appState.adminUsers = userRes.users || [];
    } catch {
      appState.adminUsers = [];
    }
    await renderGuidePeopleTab(container, { onRefreshHub });
  };

  container.appendChild(
    el("div", { class: "admin-toolbar" }, [
      el("span", { class: "muted-copy", text: `${users.length} profile(s) registered` }),
      el("button", {
        type: "button",
        class: "metro-btn accent sm",
        text: "+ Add Person",
        onClick: () => openPersonDialog(null, refresh),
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
                text: u.role === "admin" ? "Guide" : "Learner",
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
            onClick: () => appHooks.openTreeView(u.id),
          }),
          el("button", {
            type: "button",
            class: "metro-btn subtle sm",
            text: "Edit / PIN",
            onClick: () => openPersonDialog(u, refresh),
          }),
          !isSelf
            ? el("button", {
                type: "button",
                class: "metro-btn danger sm",
                text: "Delete",
                onClick: () => {
                  confirmActionDialog({
                    eyebrow: "Delete Profile",
                    title: `Delete ${u.name}?`,
                    message: `This will permanently remove ${u.name}'s profile and progress history. This action cannot be undone.`,
                    confirmLabel: "Delete Person",
                    danger: true,
                    onConfirm: async () => {
                      await apiFetch(`/api/admin/users/${u.id}`, { method: "DELETE" });
                      showToast(`Deleted ${u.name}.`);
                      await refresh();
                    },
                  });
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
    el("option", { value: "admin", text: "Guide (Full Access)" }),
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
    eyebrow: isEdit ? `Profile #${user.id}` : "New Profile",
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
