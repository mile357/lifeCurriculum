/**
 * LifeCurriculum — Guide Hub: Person & PIN Dialog Helpers
 */

import { apiFetch } from "../api.js?v=32";
import { confirmActionDialog, el, openDialogModal, showToast } from "../ui-kit.js?v=32";

export function confirmDeletePerson(user, onDeleted) {
  confirmActionDialog({
    eyebrow: "Archive Profile",
    title: `Archive ${user.name}?`,
    message: `${user.name} will be hidden from sign-in and active rosters, while all sign-off history stays intact. You can restore them anytime from Archived.`,
    confirmLabel: "Archive Person",
    danger: true,
    onConfirm: async () => {
      await apiFetch(`/api/admin/users/${user.id}`, { method: "DELETE" });
      showToast(`Archived ${user.name}.`);
      if (typeof onDeleted === "function") await onDeleted();
    },
  });
}

export async function restorePerson(user, onRestored) {
  await apiFetch(`/api/admin/users/${user.id}/restore`, { method: "POST" });
  showToast(`Restored ${user.name}.`);
  if (typeof onRestored === "function") await onRestored();
}

export function openPersonDialog(user, onSaved) {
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
              if (typeof onSaved === "function") await onSaved();
            } catch (err) {
              errEl.textContent = err.message;
              errEl.hidden = false;
            }
          },
        })
      );
      requestAnimationFrame(() => nameInput.focus());
    },
  });
}
