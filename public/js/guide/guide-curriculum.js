/**
 * LifeCurriculum — Guide Hub: Curriculum Customization & 3-Way GitHub Sync
 */

import { apiFetch } from "../api.js?v=19";
import { appState } from "../state.js?v=19";
import { clear, el, openDialogModal, showToast } from "../ui-kit.js?v=19";

export async function renderGuideCurriculumTab(container) {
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
            await renderGuideCurriculumTab(clear(container));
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
                  await renderGuideCurriculumTab(clear(container));
                } catch (err) {
                  showToast(err.message, "error");
                }
              },
            }),
          ]
        )
      );
    }

    const filtered = skillsList
      .filter((s) => s.domain_id === filterDomainId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));

    filtered.forEach((s) => {
      skillsTableBody.appendChild(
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
              opacity: s.disabled ? "0.65" : "1",
            },
          },
          [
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
                onClick: () => openSkillOverrideDialog(s, async () => renderGuideCurriculumTab(clear(container))),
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
                    await renderGuideCurriculumTab(clear(container));
                  } catch (err) {
                    showToast(err.message, "error");
                  }
                },
              }),
            ]),
          ]
        )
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
                renderGuideCurriculumTab(clear(container))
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
