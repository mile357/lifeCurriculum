/**
 * LifeCurriculum — Guide Hub: Audit Ledger & Rollback Builder
 */

import { apiFetch } from "../api.js?v=20";
import { formatDate, formatLevel } from "../constants.js?v=20";
import { appState } from "../state.js?v=20";
import { clear, confirmActionDialog, el, showToast } from "../ui-kit.js?v=20";

export async function renderGuideAuditTab(container) {
  const users = appState.adminUsers || [];
  const f = appState.auditFilters;
  const roleLabel = (role) => (role === "admin" ? "Guide" : "Learner");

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
    users.map((u) => el("option", { value: u.id, text: `${u.name} (${roleLabel(u.role)})` }))
  );
  const approverBSelect = el(
    "select",
    { class: "metro-select", onChange: (e) => (approverB = e.target.value) },
    users.map((u) => el("option", { value: u.id, text: `${u.name} (${roleLabel(u.role)})` }))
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
                  await renderGuideAuditTab(clear(container));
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
                            await renderGuideAuditTab(clear(container));
                          } catch (err) {
                            showToast(err.message, "error");
                          }
                        },
                      }),
                ]
              )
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
        await renderGuideAuditTab(clear(container));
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
        await renderGuideAuditTab(clear(container));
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
                  text: `${row.approver_name || row.approver_id} (${row.approver_was_admin ? "Guide" : "Mentor"})`,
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
