/**
 * LifeCurriculum — Shared Scale, XP, Resource & Skill-Check Constants/Helpers
 */

export const LEVELS_ALL = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0];
export const QUIZ_LEVELS = [0.0, 0.5, 1.0, 1.5, 2.0];

export const SKILL_XP_BY_LEVEL = {
  "0.0": 0,
  "0.5": 15,
  "1.0": 30,
  "1.5": 50,
  "2.0": 75,
  "2.5": 105,
  "3.0": 150,
  "3.5": 200,
  "4.0": 275,
};

export const HALF_STEP_GUIDE = [
  ["4.0", "Independently meets 4.0 advanced transfer, synthesis, or mentoring criteria (unlocks peer-mentor authority up to 3.0)."],
  ["3.5", "Independently meets all 3.0 criteria + partial success on 4.0 criteria."],
  ["3.0", "Independently meets all 3.0 target criteria with no major errors or omissions (self-chosen checklists/tools allowed)."],
  ["2.5", "Independently meets all 2.0 criteria + partial success on 3.0 (some 3.0 bullets met, minor prompting, or a safety/major error requiring safe re-practice before 3.0)."],
  ["2.0", "Independently meets all 2.0 foundational criteria (Pre-Flight Ready)."],
  ["1.5", "Independently meets some (not all) 2.0 criteria."],
  ["1.0", "With coaching, succeeds on 2.0 foundations and/or completes 3.0 steps with step-by-step guidance."],
  ["0.5", "With coaching, recognizes or completes some 2.0 basics (building initial vocabulary/rules)."],
  ["0.0", "Not started yet, or no success yet even with coaching."],
];

export const HALF_STEP_GUIDE_LEARNER = [
  ["4.0", "Bonus Mastery & Mentor — go deeper, handle a real twist, or coach someone else (unlocks Peer Mentor sign-offs up to 3.0)."],
  ["3.5", "You earned your 3.0 Badge and started tackling 4.0 bonus challenges."],
  ["3.0", "Badge Target — you can do this on your own with no major mistakes (checklists and tools welcome!)."],
  ["2.5", "Solid 2.0 basics plus parts of 3.0 — almost ready for your badge!"],
  ["2.0", "Foundations Ready — you know the key rules and basics on your own (unlocks your badge outline)."],
  ["1.5", "You can do some of the 2.0 basics on your own."],
  ["1.0", "With coaching from a Guide or Mentor, you can work through the steps."],
  ["0.5", "Just getting started — learning the basic ideas and rules with help."],
  ["0.0", "Not started yet — ready whenever you are!"],
];

export const RESOURCE_MODALITY_LABELS = {
  book: "Book",
  video: "Video",
  guide: "Guide",
  interactive: "Interactive",
};

export function formatLevel(val) {
  const num = Number(val || 0);
  return Number.isFinite(num) ? num.toFixed(1) : "0.0";
}

export function formatDate(isoStr) {
  if (!isoStr) return "—";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function clampQuizLevel(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return 0.0;
  const clamped = Math.min(2.0, Math.max(0.0, num));
  return Math.round(clamped * 2) / 2;
}

export function xpForLevel(level) {
  const key = formatLevel(level);
  return SKILL_XP_BY_LEVEL[key] || 0;
}

export function isSafeHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function formatModalityLabel(type) {
  const key = String(type || "").toLowerCase();
  return RESOURCE_MODALITY_LABELS[key] || "Resource";
}

export function formatAgeBand(band) {
  if (!band) return "";
  const str = String(band).trim();
  if (str === "all-ages") return "All ages";
  if (str === "8-12") return "Ages 8–12";
  if (str === "12-18") return "Ages 12–18";
  return str;
}

export function formatCoversLevels(levels) {
  if (!Array.isArray(levels) || levels.length === 0) return "";
  const cleaned = levels
    .map((l) => String(l).trim())
    .filter(Boolean)
    .sort((a, b) => Number(a) - Number(b));
  if (cleaned.length === 0) return "";
  if (cleaned.length === 1) return `Level ${cleaned[0]}`;
  const isContiguous =
    (cleaned.length === 2 && Number(cleaned[1]) - Number(cleaned[0]) <= 1.0) ||
    (cleaned.length === 3 && cleaned[0] === "2.0" && cleaned[1] === "3.0" && cleaned[2] === "4.0");
  return isContiguous ? `${cleaned[0]}–${cleaned[cleaned.length - 1]}` : cleaned.join(", ");
}

export function getQuestionOptionKey(opt, origIdx) {
  if (opt && opt.id != null && String(opt.id) !== "") {
    return String(opt.id);
  }
  return String(origIdx);
}

export function shuffleQuestionOptions(options) {
  const list = Array.isArray(options)
    ? options.map((opt, origIdx) => ({
        ...(opt && typeof opt === "object" ? opt : { label: String(opt || "") }),
        _optKey: getQuestionOptionKey(opt, origIdx),
      }))
    : [];
  const regular = list.filter((opt) => opt.is_unsure !== true);
  const unsure = list.filter((opt) => opt.is_unsure === true);
  for (let i = regular.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = regular[i];
    regular[i] = regular[j];
    regular[j] = tmp;
  }
  return [...regular, ...unsure];
}

export function scoreSkillCheck(questions, selectedOptionByQId) {
  const list = Array.isArray(questions) ? questions : [];
  const total = list.length;
  let correct = 0;
  let safetyReviewRequired = false;

  const items = list.map((q) => {
    const chosenId = selectedOptionByQId.get(q.id);
    const opts = Array.isArray(q.options) ? q.options : [];
    const chosenOpt =
      chosenId != null
        ? opts.find((o, origIdx) => o && getQuestionOptionKey(o, origIdx) === String(chosenId)) || null
        : null;
    const correctOpt = opts.find((o) => o && o.correct === true) || null;
    const isCorrect = Boolean(chosenOpt && chosenOpt.correct === true);
    const isUnsure = Boolean(!chosenOpt || chosenOpt.is_unsure === true);
    if (isCorrect) {
      correct += 1;
    } else if (q.critical_safety === true) {
      safetyReviewRequired = true;
    }
    return {
      question: q,
      chosenOpt,
      correctOpt,
      isCorrect,
      isUnsure,
      criticalSafetyMissed: !isCorrect && q.critical_safety === true,
    };
  });

  let proposed = 0.0;
  if (total === 3) {
    proposed = [0.0, 0.5, 1.5, 2.0][correct] ?? 0.0;
  } else if (total === 4) {
    proposed = [0.0, 0.5, 1.0, 1.5, 2.0][correct] ?? 0.0;
  } else if (total > 0) {
    proposed = Math.min(2.0, Math.round((correct / total) * 4) / 2);
  }

  if (safetyReviewRequired) {
    proposed = Math.min(proposed, 1.0);
  }
  proposed = clampQuizLevel(proposed);

  return {
    correct,
    total,
    score: `${correct}/${total}`,
    proposed_level: proposed,
    safety_review_required: safetyReviewRequired,
    items,
  };
}
