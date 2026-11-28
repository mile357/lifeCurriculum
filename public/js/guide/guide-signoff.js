/**
 * LifeCurriculum — Guide Hub: Quick Sign-Off
 */

import { apiFetch } from "../api.js?v=20";
import { LEVELS_ALL, formatLevel } from "../constants.js?v=20";
import { openSkillModal } from "../modals.js?v=20";
import { appState } from "../state.js?v=20";
import { buildCalmCheckTip, clear, el, showToast } from "../ui-kit.js?v=20";

export async function renderGuideSignoffTab(container) {
  const users = appState.adminUsers || [];
  if (users.length === 0) {
    container.appendChild(
      el("div", { class: "metro-slot" }, [
        el("p", { class: "muted-copy", text: "Add a learner in People & PINs first." }),
      ])
    );
    return;
  }

  let targetLearnerId = (users.find((u) => u.role === "learner") || users[0]).id;
  let selectedDomainId = "";
  let searchQuery = "";
  let selectedLevel = 3.0;
  let signoffLoadSeq = 0;

  const roleLabel = (role) => (role === "admin" ? "Guide" : "Learner");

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
      const opt = el("option", { value: u.id, text: `${u.name} (${roleLabel(u.role)})` });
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
            renderSkillList();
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

    const statusLabel = (st) =>
      st === "locked_suspended" ? "Paused" : st === "locked" ? "Locked" : "Unlocked";

    filtered.slice(0, 40).forEach((s) => {
      const grantBtn = el("button", {
        type: "button",
        class: "metro-btn accent sm",
        disabled: s.status === "locked",
        text: `Grant ${formatLevel(selectedLevel)}`,
        onClick: async () => {
          grantBtn.disabled = true;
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
            grantBtn.disabled = s.status === "locked";
          }
        },
      });
      skillListWrap.appendChild(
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
              el("strong", { text: s.name }),
              el("div", {
                class: "muted-copy",
                text: `Current: ${formatLevel(s.effective_level)} · Status: ${statusLabel(s.status)}`,
              }),
            ]),
            el("div", { class: "card-actions-row" }, [
              el("button", {
                type: "button",
                class: "metro-btn subtle sm",
                text: "Inspect",
                onClick: () => {
                  appState.inspectingLearnerId = targetLearnerId;
                  appState.learnerState = learnerData;
                  openSkillModal(s.id);
                },
              }),
              grantBtn,
            ]),
          ]
        )
      );
    });
    if (filtered.length > 40) {
      skillListWrap.appendChild(
        el("p", {
          class: "muted-copy",
          text: `Showing first 40 of ${filtered.length} skills — filter by domain or search to narrow the list.`,
        })
      );
    }
  }

  async function loadAndRender() {
    const reqId = ++signoffLoadSeq;
    try {
      const data = await apiFetch(`/api/state?learner_id=${encodeURIComponent(targetLearnerId)}`);
      if (reqId !== signoffLoadSeq) return;
      learnerData = data;
      clear(domainSelect);
      domainSelect.appendChild(el("option", { value: "", text: "All Domains" }));
      (learnerData.domains || []).forEach((d) => {
        const opt = el("option", { value: d.id, text: d.name });
        if (d.id === selectedDomainId) opt.selected = true;
        domainSelect.appendChild(opt);
      });
      renderSkillList();
    } catch (err) {
      if (reqId !== signoffLoadSeq) return;
      clear(skillListWrap);
      skillListWrap.appendChild(
        el("p", { class: "form-error", text: err.message || "Could not load learner skills." })
      );
    }
  }

  renderLevelButtons();
  if (typeof buildCalmCheckTip === "function") {
    container.appendChild(buildCalmCheckTip());
  }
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
          el("span", { class: "field-label", text: "Guide Sign-Off Level" }),
          levelRow,
        ]),
      ]),
    ])
  );
  container.appendChild(skillListWrap);
  await loadAndRender();
}
