/**
 * LifeCurriculum — First-Time Use Tour & Comprehensive Help Modal
 *
 * Self-contained ES module:
 * - Auto-launches a crisp 4–5 step tour once per signed-in user (tracked in localStorage).
 * - Exposes manual launchers for both Quick Tour and Comprehensive Help from Settings (•••).
 */

import { appState } from "./state.js?v=40";
import { clear, el, modalStack, openDialogModal } from "./ui-kit.js?v=40";

const TOUR_STORAGE_PREFIX = "lc_tour_seen_v1_";

function tourKeyForUser(user) {
  if (!user || user.id === undefined || user.id === null) return null;
  return `${TOUR_STORAGE_PREFIX}${user.id}`;
}

export function hasSeenTour(user) {
  const key = tourKeyForUser(user);
  if (!key) return true;
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return true;
  }
}

export function markTourSeen(user) {
  const key = tourKeyForUser(user);
  if (!key) return;
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    // Ignore private-mode or storage quota errors
  }
}

function buildTourSteps(isGuide) {
  const steps = [
    {
      eyebrow: "Welcome to LifeCurriculum",
      title: "Three Rings & Your Frontier Horizon",
      lead: "Your skill map grows outward in three rings — from everyday foundations to practical independence and advanced mastery.",
      bullets: [
        isGuide
          ? "All navigation lives in the top-right bar: Home (house), Skill Tree (globe), Administration (gear), Switch User (exit door), and Settings / Help (•••)."
          : "All navigation lives in the top-right bar: Home (house), Skill Tree (globe), Switch User (exit door), and Settings / Help (•••).",
        "Start in Ring 1: pick any approachable skill and pin it to your Home Focus.",
        "Frontier mode keeps the map calm by showing what you can work on now plus the next portals ahead — toggle Full Atlas anytime in the map HUD.",
      ],
    },
    {
      eyebrow: "Mastery Scale",
      title: "The 0.0–4.0 Scale (3.0 Is the Goal)",
      lead: "LifeCurriculum tracks real-world capability — not school letter grades.",
      bullets: [
        "2.0 (Basics): You understand core safety, vocabulary, and steps with light guidance.",
        "3.0 (Badge Target): You can do the skill independently and reliably. 3.0 earns the badge — it is NOT a B grade!",
        "4.0 (Optional Mentor): Deep transfer, teaching others, and earning Peer Mentor co-sign authority.",
      ],
    },
    {
      eyebrow: "Two Ways to Level Up",
      title: "Solo Level Checks vs. Calm In-Person Sign-Off",
      lead: "Quick self-checks find your starting point; real-world demonstrations earn your badges.",
      bullets: [
        "Solo 90-Second Level Checks: Optional domain quizzes that suggest starting placement up to 2.0.",
        "In-Person Sign-Off: Show a Guide (or a Peer Mentor pair) what you can do in real life to earn 2.0–4.0.",
        "Every sign-off is saved in a transparent, reversible ledger — progress is never lost.",
      ],
    },
    {
      eyebrow: "Daily Rhythm",
      title: "Home Focus: 2 Domains × 2 Skills",
      lead: "Focus beats overwhelm. Your Home view keeps your active work small and clear.",
      bullets: [
        "Pin up to 2 active domains with up to 2 active skills in each (4 active skills max).",
        "Open any pinned skill to see its 2.0 / 3.0 / 4.0 criteria, practice resources, and printable worksheet.",
        "Swap pinned skills anytime as you earn badges or shift focus.",
      ],
    },
  ];

  if (isGuide) {
    steps.push({
      eyebrow: "For Guides",
      title: "The 3-Bullet Guide Pledge",
      lead: "Your calm presence turns skill-building into intrinsic confidence.",
      bullets: [
        "Keep checks learner-initiated: let the learner choose when they feel ready to demonstrate.",
        "Never tie XP or badges to chores, punishments, or privileges — keep mastery clean and motivating.",
        "When a check is “not yet,” log a warm 2.5, celebrate what went well, and share one specific tip for next time.",
      ],
    });
  }

  return steps;
}

/**
 * Opens the interactive 4–5 step Quick Tour modal.
 * Marks the tour as seen for the signed-in user when dismissed or completed.
 */
export function openTourModal({ user = appState.user, manual = false } = {}) {
  const isGuide = Boolean(user && user.role === "admin");
  const steps = buildTourSteps(isGuide);
  let stepIdx = 0;

  const markIfUser = () => {
    if (user && user.id !== undefined && user.id !== null) {
      markTourSeen(user);
    }
  };

  openDialogModal({
    eyebrow: manual ? "Quick Tour" : "First-Time Tour",
    title: steps[0].title,
    onClose: markIfUser,
    renderBody: (body, close) => {
      const eyebrowEl = document.getElementById("dialogModalEyebrow");
      const titleEl = document.getElementById("dialogModalTitle");

      const renderStep = () => {
        const step = steps[stepIdx];
        const isFirst = stepIdx === 0;
        const isLast = stepIdx === steps.length - 1;

        if (eyebrowEl) {
          eyebrowEl.textContent = `${step.eyebrow} · Step ${stepIdx + 1} of ${steps.length}`;
        }
        if (titleEl) {
          titleEl.textContent = step.title;
        }

        clear(body);

        const dots = el(
          "div",
          { class: "tour-step-dots", role: "tablist", "aria-label": "Tour progress" },
          steps.map((s, idx) =>
            el("button", {
              type: "button",
              role: "tab",
              class: `tour-step-dot${idx === stepIdx ? " is-active" : idx < stepIdx ? " is-done" : ""}`,
              "aria-selected": idx === stepIdx ? "true" : "false",
              "aria-label": `Step ${idx + 1}: ${s.title}`,
              onClick: () => {
                stepIdx = idx;
                renderStep();
              },
            })
          )
        );

        const card = el("div", { class: "tour-card" }, [
          el("p", { class: "tour-lead", text: step.lead }),
          el(
            "ul",
            { class: "tour-bullet-list" },
            step.bullets.map((line) => el("li", { text: line }))
          ),
        ]);

        const skipBtn = el("button", {
          type: "button",
          class: "metro-btn subtle tour-nav-btn",
          text: "Skip",
          onClick: () => {
            markIfUser();
            close();
          },
        });

        const backBtn = el("button", {
          type: "button",
          class: "metro-btn subtle tour-nav-btn",
          text: "← Back",
          disabled: isFirst,
          onClick: () => {
            if (stepIdx > 0) {
              stepIdx -= 1;
              renderStep();
            }
          },
        });

        const nextBtn = el("button", {
          type: "button",
          class: "metro-btn accent tour-nav-btn",
          text: isLast ? "Done" : "Next →",
          onClick: () => {
            if (isLast) {
              markIfUser();
              close();
            } else {
              stepIdx += 1;
              renderStep();
            }
          },
        });

        const footer = el("div", { class: "tour-footer" }, [
          el("div", { class: "tour-footer-left" }, [skipBtn]),
          el("div", { class: "tour-footer-right" }, [backBtn, nextBtn]),
        ]);

        body.appendChild(el("div", { class: "tour-shell" }, [dots, card, footer]));
      };

      renderStep();
    },
  });
}

/**
 * Auto-launches the Quick Tour on a user's first sign-in after login/boot completes.
 * Never interrupts setup, login, or an already-open modal.
 */
export function maybeLaunchFirstTimeTour(user = appState.user) {
  if (!user || user.id === undefined || user.id === null) return false;
  if (appState.needsSetup) return false;
  if (appState.view === "setup" || appState.view === "login" || appState.view === "loading") {
    return false;
  }
  if (modalStack.length > 0) return false;
  if (hasSeenTour(user)) return false;

  requestAnimationFrame(() => {
    if (
      appState.user &&
      Number(appState.user.id) === Number(user.id) &&
      modalStack.length === 0 &&
      !hasSeenTour(user)
    ) {
      openTourModal({ user, manual: false });
    }
  });
  return true;
}

function buildHelpSection(id, heading, children) {
  return el("section", { class: "help-section", id }, [
    el("h3", { class: "help-section-title", text: heading }),
    ...children,
  ]);
}

/**
 * Opens the comprehensive, scannable Help documentation modal.
 */
export function openHelpModal() {
  const isGuide = Boolean(appState.user && appState.user.role === "admin");

  openDialogModal({
    eyebrow: "Reference Guide",
    title: "LifeCurriculum Help",
    renderBody: (body, close) => {
      const sections = [
        { id: "help-scale", label: "0.0–4.0 Scale" },
        { id: "help-rings", label: "Rings & Unlocks" },
        { id: "help-checks", label: "Checks & Sign-Off" },
        { id: "help-peers", label: "Peer Mentors" },
        { id: "help-focus", label: "Home Focus" },
        { id: "help-guides", label: "Guide Practices" },
        { id: "help-packs", label: "Backups & Packs" },
        { id: "help-shortcuts", label: "Shortcuts & Print" },
      ];

      const jumpNav = el(
        "nav",
        { class: "help-jump-nav", "aria-label": "Help topics" },
        sections.map((s) =>
          el("button", {
            type: "button",
            class: "help-jump-pill",
            text: s.label,
            onClick: () => {
              const target = body.querySelector(`#${s.id}`);
              if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
            },
          })
        )
      );

      const content = el("div", { class: "help-doc" }, [
        buildHelpSection("help-scale", "Philosophy & 0.0–4.0 Mastery Scale", [
          el("p", {
            class: "help-copy",
            text: "LifeCurriculum uses a criterion-referenced 0.0–4.0 proficiency scale designed for real-world capability rather than school grades.",
          }),
          el("ul", { class: "help-list" }, [
            el("li", {}, [
              el("strong", { text: "0.5–1.5 (Exploring): " }),
              "Getting started, observing, or trying early steps with support.",
            ]),
            el("li", {}, [
              el("strong", { text: "2.0 (Basics Ready): " }),
              "Foundational vocabulary, safety habits, and guided execution. Unlocks downstream prerequisites.",
            ]),
            el("li", {}, [
              el("strong", { text: "2.5 (Nearly Independent): " }),
              "Strong attempt that needed light coaching — a warm stepping stone before the badge.",
            ]),
            el("li", {}, [
              el("strong", { text: "3.0 (Badge Target — Not a B Grade!): " }),
              "Independent, reliable mastery. Reaching 3.0 earns the skill badge.",
            ]),
            el("li", {}, [
              el("strong", { text: "3.5–4.0 (Optional Stretch & Mentor): " }),
              "Complex transfer, teaching others, and unlocking Peer Mentor co-sign authority at 4.0.",
            ]),
          ]),
        ]),

        buildHelpSection("help-rings", "Rings & Unlocks", [
          el("ul", { class: "help-list" }, [
            el("li", {
              text: "Skills are organized into three concentric rings: Ring 1 (foundations), Ring 2 (applied domains), and Ring 3 (advanced/capstone domains).",
            }),
            el("li", {
              text: "Frontier Mode focuses on unlocked domains and the next portals ahead. Toggle the Globe button in the map HUD to view the Full Map.",
            }),
            el("li", {
              text: "Breadth & Prerequisites: Some outer domains unlock when specific prerequisite skills reach 2.0 or 3.0, or when Ring 1 breadth milestones are met.",
            }),
            el("li", {
              text: "Non-destructive Ledger: If an Admin rolls back a prerequisite, downstream progress is safely suspended rather than deleted, and restores automatically once prerequisites are met again.",
            }),
          ]),
        ]),

        buildHelpSection("help-checks", "Solo Level Checks vs. In-Person Sign-Off", [
          el("ul", { class: "help-list" }, [
            el("li", {}, [
              el("strong", { text: "Solo Level Checks (~90 seconds): " }),
              "Quick, low-stress scenario checks inside a domain. They help estimate where to start and can propose placement up to 2.0 (confirmed by a Guide).",
            ]),
            el("li", {}, [
              el("strong", { text: "In-Person Sign-Off: " }),
              "Real-world demonstration with a Guide (or a Peer Mentor pair). Approvers verify with their 4-digit PIN and record the demonstrated level (0.5–4.0) plus an optional note.",
            ]),
          ]),
        ]),

        buildHelpSection("help-peers", "Peer Mentor (4.0) Pair Authority", [
          el("p", {
            class: "help-copy",
            text: "Learners who earn Level 4.0 in a skill become Peer Mentors for that skill. Two Peer Mentors (a 4.0 pair) can co-sign another learner's demonstration together using both of their PINs — building leadership and community accountability.",
          }),
        ]),

        buildHelpSection("help-focus", "Home Focus (2×2 Work-in-Progress Limit)", [
          el("p", {
            class: "help-copy",
            text: "Your Home view intentionally caps active focus at 2 domains × 2 skills per domain (4 active skills total). Keeping work-in-progress small reduces overwhelm and makes the next practice step obvious.",
          }),
        ]),

        buildHelpSection("help-guides", "Guide Best Practices (The Calm 3.0 Check)", [
          el("ul", { class: "help-list" }, [
            el("li", {
              text: "Keep checks learner-initiated — wait for the learner to ask when they feel ready.",
            }),
            el("li", {
              text: "Observe quietly without interrupting; self-chosen checklists and reference notes are welcome.",
            }),
            el("li", {
              text: "Step in only for safety. If coaching was needed, log a warm 2.5, celebrate what went smoothly, and give one specific tip for next time.",
            }),
            el("li", {
              text: "Never tie XP, badges, or skill levels to chores, punishments, or screen-time privileges.",
            }),
          ]),
        ]),

        buildHelpSection("help-packs", "Backups & Custom Packs (For Guides)", [
          el("ul", { class: "help-list" }, [
            el("li", {}, [
              el("strong", { text: "One-Click Backup: " }),
              isGuide
                ? "In Administration, click “Download Backup (.zip)” in the top toolbar to save a consistent snapshot of the SQLite database and any local custom packs."
                : "Guides can download a full .zip snapshot of progress and custom packs anytime from Administration.",
            ]),
            el("li", {}, [
              el("strong", { text: "Curriculum Packs & Sync: " }),
              "Enable/disable packs, edit skill wording inline, or install additional packs from public GitHub repositories in Administration → Curriculum & Sync.",
            ]),
            el("li", {}, [
              el("strong", { text: "Custom Ring Titles: " }),
              "Packs can define custom ring names and horizon labels in pack.json, automatically updating the skill tree pills and orbit labels.",
            ]),
          ]),
        ]),

        buildHelpSection("help-shortcuts", "Navigation, Keyboard Shortcuts & Printing", [
          el("ul", { class: "help-list" }, [
            el("li", {}, [
              el("strong", { text: "Top-Right Header Bar: " }),
              isGuide
                ? "Switch between Home (house), Skill Tree (globe), and Administration (gear), or tap the exit door to Switch User and ••• for appearance, Quick Tour, and Help."
                : "Switch between Home (house) and Skill Tree (globe), or tap the exit door to Switch User and ••• for appearance, Quick Tour, and Help.",
            ]),
            el("li", {}, [
              el("strong", { text: "Modals & Flyouts: " }),
              "Press Escape to close the active dialog or Settings flyout; Tab / Shift+Tab cycles focus safely inside dialogs.",
            ]),
            el("li", {}, [
              el("strong", { text: "PIN Entry: " }),
              "Type digits 0–9 directly on a keyboard, Backspace to erase, or Enter to submit.",
            ]),
            el("li", {}, [
              el("strong", { text: "Skill Tree: " }),
              "Drag to pan, scroll or pinch to zoom, click ring pills to focus a ring, or open Search to jump directly to any domain or skill.",
            ]),
            el("li", {}, [
              el("strong", { text: "Printable Worksheets: " }),
              "Open any skill card and click Print Scale to generate a clean, ink-friendly 2.0 / 3.0 / 4.0 reference sheet.",
            ]),
          ]),
        ]),
      ]);

      const footer = el("div", { class: "help-footer" }, [
        el("button", {
          type: "button",
          class: "metro-btn subtle",
          text: "Launch Quick Tour",
          onClick: () => {
            close();
            openTourModal({ manual: true });
          },
        }),
        el("button", {
          type: "button",
          class: "metro-btn accent",
          text: "Close",
          onClick: close,
        }),
      ]);

      body.appendChild(el("div", { class: "help-shell" }, [jumpNav, content, footer]));
    },
  });
}
