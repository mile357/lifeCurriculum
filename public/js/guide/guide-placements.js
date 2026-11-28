/**
 * LifeCurriculum — Guide Hub: Pending Level Checks (Placement Reviews)
 */

import { apiFetch } from "../api.js?v=19";
import {
  LEVELS_ALL,
  QUIZ_LEVELS,
  clampQuizLevel,
  formatDate,
  formatLevel,
} from "../constants.js?v=19";
import { clear, el, showToast } from "../ui-kit.js?v=19";

export async function renderGuidePlacementsTab(container) {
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
              titleRow,
              el("div", {
                class: "muted-copy",
                text: subNote,
              }),
            ]),
            select,
          ]
        )
      );
    });

    const approveAllBtn = el("button", {
      type: "button",
      class: "metro-btn subtle sm",
      text: "Approve All Proposed",
    });
    const saveBtn = el("button", {
      type: "button",
      class: "metro-btn accent sm",
      text: "Save Decisions",
    });

    const submitReview = async (useProposed) => {
      approveAllBtn.disabled = true;
      saveBtn.disabled = true;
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
        await renderGuidePlacementsTab(clear(container));
      } catch (err) {
        showToast(err.message, "error");
        approveAllBtn.disabled = false;
        saveBtn.disabled = false;
      }
    };

    approveAllBtn.addEventListener("click", () => submitReview(true));
    saveBtn.addEventListener("click", () => submitReview(false));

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
          el("div", { class: "card-actions-row" }, [approveAllBtn, saveBtn]),
        ]),
        rowsWrap,
      ])
    );
  });
}
