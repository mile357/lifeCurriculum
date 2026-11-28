/**
 * LifeCurriculum — Guide / Admin Hub (Placements, Sign-Offs, Audit, Curriculum, People)
 */

import { apiFetch } from "./api.js?v=18";
import {
  LEVELS_ALL,
  QUIZ_LEVELS,
  clampQuizLevel,
  formatDate,
  formatLevel,
} from "./constants.js?v=18";
import { openSkillModal } from "./modals.js?v=18";
import { appHooks, appState } from "./state.js?v=18";
import {
  clear,
  confirmActionDialog,
  el,
  openDialogModal,
  showToast,
} from "./ui-kit.js?v=18";

let adminRenderSeq = 0;

export async function renderAdminView() {
  const reqId = ++adminRenderSeq;
  const container = document.getElementById("adminView");
  clear(container);

  // Load admin user directory quietly so tabs & Inspect Tree have fresh names
  try {
    const userRes = await apiFetch("/api/admin/users");
    if (reqId !== adminRenderSeq) return;
    appState.adminUsers = userRes.users || [];
  } catch {
    if (reqId !== adminRenderSeq) return;
    appState.adminUsers = [];
  }

  const tabs = [
    ["placements", "Level Checks"],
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
        appHooks.openTreeView(firstLearner ? firstLearner.id : null);
      },
    }),
  ]);

  const tabContent = el("div", { class: "slot-body" });
  container.appendChild(toolbar);
  container.appendChild(pivotBar);
  container.appendChild(tabContent);

  try {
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
  } catch (err) {
    if (reqId !== adminRenderSeq) return;
    clear(tabContent);
    tabContent.appendChild(
      el("div", { class: "metro-slot" }, [
        el("p", { class: "form-error", text: err.message || "Could not load this Admin tab." }),
      ])
    );
  }
}

// --- Tab 1: Pending Placement Reviews ---

async function renderAdminPlacementsTab(container) {
  container.appendChild(el("p", { class: "muted-copy", text: "Loading pending Level Checks…" }));
  const data = await apiFetch("/api/admin/placements");
  clear(container);

  const submissions = data.submissions || data.placements || [];
  if (submissions.length === 0) {
    container.appendChild(
      el("div", { class: "metro-slot" }, [
        el("p", { class: "muted-copy", text: "No pending Level Check submissions right now." }),
      ])
    );
    return;
  }

  submissions.forEach((sub) => {
    const proposals = sub.proposals || [];
    const decisions = new Map(
      proposals.map((p) => [p.skill_id, clampQuizLevel(p.proposed_level)])
    );

    const rowsWrap = el("div", { class: "slot-body" });
    proposals.forEach((p) => {
      const defaultLvl = clampQuizLevel(p.proposed_level);
      const overrideLevels = LEVELS_ALL.filter((lvl) => lvl > 2.0);
      const placementGroup = el(
        "optgroup",
        { label: "Level Check (0.0 – 2.0)" },
        QUIZ_LEVELS.map((lvl) => {
          const opt = el("option", {
            value: lvl,
            text: lvl === 0 ? "0.0 (Skip / Defer)" : `Approve ${formatLevel(lvl)}`,
          });
          if (Number(lvl) === Number(defaultLvl)) opt.selected = true;
          return opt;
        })
      );
      const overrideGroup = el(
        "optgroup",
        { label: "Direct Guide Override (2.5 – 4.0)" },
        overrideLevels.map((lvl) =>
          el("option", {
            value: lvl,
            text: `Override ${formatLevel(lvl)}`,
          })
        )
      );

      const select = el(
        "select",
        {
          class: "metro-select",
          style: { width: "auto", minWidth: "175px" },
          onChange: (evt) => {
            decisions.set(p.skill_id, Number(evt.target.value));
          },
        },
        [placementGroup, overrideGroup]
      );

      const titleRow = el("div", { class: "chip-list", style: { alignItems: "center" } }, [
        el("strong", { text: p.skill_name || p.skill_id }),
        p.score ? el("span", { class: "badge accent tabular", text: `Score ${p.score}` }) : null,
        p.safety_review_required === true
          ? el("span", { class: "badge warning", text: "Safety Review" })
          : null,
      ]);

      const subNote =
        p.safety_review_required === true
          ? `Proposed: ${formatLevel(defaultLvl)} · Review life-safety rule together before approving above 1.0`
          : `Proposed: ${formatLevel(defaultLvl)}`;

      rowsWrap.appendChild(
        el("div", {
          class: "metro-list-item",
          style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" },
        }, [
          el("div", {}, [
            titleRow,
            el("div", {
              class: "muted-copy",
              text: subNote,
            }),
          ]),
          select,
        ])
      );
    });

    const submitReview = async (useProposed) => {
      const payload = proposals.map((p) => ({
        skill_id: p.skill_id,
        approved_level: useProposed
          ? clampQuizLevel(p.proposed_level)
          : Number(decisions.get(p.skill_id) || 0),
      }));
      try {
        await apiFetch(`/api/admin/placements/${sub.id}/review`, {
          method: "POST",
          body: { decisions: payload },
        });
        showToast(`Reviewed Level Check for ${sub.learner_name || "learner"}.`);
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
  let selectedLevel = 3.0;
  let signoffLoadSeq = 0;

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
        el("div", {
          class: "metro-list-item",
          style: {
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            flexWrap: "wrap",
          },
        }, [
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
              onClick: async () => {
                appState.inspectingLearnerId = targetLearnerId;
                appState.learnerState = learnerData;
                openSkillModal(s.id);
              },
            }),
            grantBtn,
          ]),
        ])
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

  const [auditData, currData] = await Promise.all([
    apiFetch(`/api/admin/audit?${qs.toString()}`),
    appState.curriculumData
      ? Promise.resolve(appState.curriculumData)
      : apiFetch("/api/admin/curriculum").catch(() => null),
  ]);
  if (currData && !appState.curriculumData) {
    appState.curriculumData = currData;
  }
  clear(container);

  const currDomains = (appState.curriculumData && appState.curriculumData.domains) || {};
  const currSkillsList = Object.values((appState.curriculumData && appState.curriculumData.skills) || {}).sort(
    (a, b) => {
      const domA = (currDomains[a.domain_id] && currDomains[a.domain_id].name) || a.domain_id || "";
      const domB = (currDomains[b.domain_id] && currDomains[b.domain_id].name) || b.domain_id || "";
      return domA.localeCompare(domB) || (a.name || a.id).localeCompare(b.name || b.id);
    }
  );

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

  const skillSelect = el(
    "select",
    {
      class: "metro-select",
      onChange: (e) => (skillFilter = e.target.value),
    },
    [
      el("option", { value: "", text: "All Skills (optional)" }),
      ...currSkillsList.map((s) => {
        const domName = (currDomains[s.domain_id] && currDomains[s.domain_id].name) || s.domain_id || "";
        return el("option", {
          value: s.id,
          text: domName ? `${domName} · ${s.name}` : s.name || s.id,
        });
      }),
    ]
  );
  const sinceInput = el("input", {
    type: "datetime-local",
    class: "metro-input",
    onInput: (e) => (sinceTs = e.target.value.trim()),
  });
  const untilInput = el("input", {
    type: "datetime-local",
    class: "metro-input",
    onInput: (e) => (untilTs = e.target.value.trim()),
  });
  const reasonInput = el("input", {
    type: "text",
    class: "metro-input",
    placeholder: "Audit reason (e.g., Colluding pair sign-off review)",
    onInput: (e) => (reason = e.target.value.trim()),
  });

  const toUtcIsoOrEmpty = (localVal) => {
    if (!localVal) return "";
    const parsed = new Date(localVal);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
  };

  const buildRollbackBody = () => {
    const body = {
      mode,
      target_approver_a: Number(approverA),
      reason,
    };
    if (mode === "pair") body.target_approver_b = Number(approverB);
    if (skillFilter) body.skill_id = skillFilter;
    const sinceIso = toUtcIsoOrEmpty(sinceTs);
    const untilIso = toUtcIsoOrEmpty(untilTs);
    if (sinceIso) body.since_ts = sinceIso;
    if (untilIso) body.until_ts = untilIso;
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
            el("label", { class: "field-label", text: "Skill (optional)" }),
            skillSelect,
          ]),
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Since (local time, optional)" }),
            sinceInput,
          ]),
          el("div", { class: "field-group" }, [
            el("label", { class: "field-label", text: "Until (local time, optional)" }),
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
            onClick: () => {
              const payload = buildRollbackBody();
              confirmActionDialog({
                eyebrow: "Commit Audit Rollback",
                title: "Revoke matching endorsements?",
                message: `This will revoke all matching endorsements${mode === "pair" ? " for the selected colluding pair" : " for the selected approver"}. You can undo the batch later from Rollback Batches.`,
                confirmLabel: "Commit Rollback",
                danger: true,
                onConfirm: async () => {
                  const res = await apiFetch("/api/admin/rollbacks", {
                    method: "POST",
                    body: payload,
                  });
                  appState.rollbackPreview = null;
                  showToast(`Committed rollback batch #${res.batch ? res.batch.id : ""}.`);
                  await renderAdminAuditTab(clear(container));
                },
              });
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
        entries.length > 150
          ? el("p", {
              class: "muted-copy",
              style: { marginTop: "10px" },
              text: `Showing most recent 150 of ${entries.length} ledger entries — use filters above to narrow results.`,
            })
          : null,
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

  const packWarnings = Array.isArray(curr.warnings) ? curr.warnings.filter(Boolean) : [];
  if (packWarnings.length > 0) {
    container.appendChild(
      el("div", { class: "callout-banner warning" }, [
        el("strong", {
          text: `Curriculum Pack Warnings (${packWarnings.length})`,
        }),
        el(
          "ul",
          { class: "criteria-ul" },
          packWarnings.map((w) =>
            el("li", {
              text: typeof w === "string" ? w : (w.message || JSON.stringify(w)),
            })
          )
        ),
      ])
    );
  }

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
  let filterDomainId =
    appState.adminCurriculumDomainId && domainsMap[appState.adminCurriculumDomainId]
      ? appState.adminCurriculumDomainId
      : domainsList[0]
        ? domainsList[0].id
        : "";
  appState.adminCurriculumDomainId = filterDomainId;
  const domainFilterSelect = el(
    "select",
    {
      class: "metro-select",
      style: { width: "auto", minWidth: "240px" },
      onChange: () => {
        filterDomainId = domainFilterSelect.value;
        appState.adminCurriculumDomainId = filterDomainId;
        renderSkillRows();
      },
    },
    domainsList.map((d) => {
      const opt = el("option", { value: d.id, text: `Ring ${d.ring} · ${d.name}` });
      if (d.id === filterDomainId) opt.selected = true;
      return opt;
    })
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
            onClick: () => appHooks.openTreeView(u.id),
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
                      await renderAdminView();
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

