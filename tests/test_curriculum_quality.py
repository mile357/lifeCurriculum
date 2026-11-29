"""Automated Curriculum Quality & Phase 4 Editorial Gate Tests.

Run automatically with `python3 -m unittest discover -s tests` after any curriculum edit
in `packs/` to enforce schema v2 quizzes, 4-lens rubric guardrails, resource coverage,
and zero banned anti-pattern phrasing.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

from lc_engine import graph, packs

ROOT_DIR = Path(__file__).resolve().parent.parent
REAL_PACKS_DIR = ROOT_DIR / "packs"

# Editorial anti-patterns prohibited by resources/04-review-rubric.md
BANNED_CRITERIA_PATTERNS = [
    (re.compile(r"\bwithout prompting\b", re.I), "avoid 'without prompting' (Gordon/neurodiversity gate)"),
    (re.compile(r"\bwithout reminders?\b", re.I), "avoid 'without reminders' (executive-function/compliance gate)"),
    (re.compile(r"\bwithout needing reminders?\b", re.I), "avoid 'without needing reminders'"),
    (re.compile(r"\bwithout arguing\b", re.I), "avoid 'without arguing' (Method I compliance framing)"),
    (re.compile(r"\bwithout sulking\b", re.I), "avoid 'without sulking' (shaming/compliance framing)"),
    (
        re.compile(r"(?<!no forced )(?<!zero forced )\beye contact\b", re.I),
        "avoid requiring 'eye contact' (neurotypical conformity gate)",
    ),
    (re.compile(r"\bactual paystubs?\b", re.I), "avoid 'actual paystubs' without mock/allowance equivalent (age equity)"),
]


class TestCurriculumQualityGates(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.catalog = packs.load_catalog(None, packs_dir=REAL_PACKS_DIR, include_disabled=True)

    def test_strict_v2_schema_and_dag_validation(self) -> None:
        errors = graph.validate_catalog(self.catalog, strict_v2=True)
        self.assertEqual(
            errors,
            [],
            "Curriculum failed strict v2 validation:\n" + "\n".join(errors),
        )
        self.assertEqual(
            self.catalog.get("warnings", []),
            [],
            f"Unexpected pack load warnings: {self.catalog.get('warnings')}",
        )

    def test_all_domains_have_v2_quizzes_covering_every_skill(self) -> None:
        domains = self.catalog["domains"]
        quizzes = self.catalog["quizzes"]
        skills = self.catalog["skills"]

        for did in domains:
            self.assertIn(did, quizzes, f"Domain '{did}' is missing quiz.json")
            quiz = quizzes[did]
            self.assertEqual(
                graph.get_quiz_schema_version(quiz),
                2,
                f"Domain '{did}' quiz.json must use schema_version: 2",
            )
            self.assertLessEqual(float(quiz.get("max_level", 2.0)), 2.0)

            covered = graph.get_quiz_covered_skill_ids(quiz)
            domain_skill_ids = {sid for sid, sk in skills.items() if sk.get("domain_id") == did}
            missing = sorted(domain_skill_ids - covered)
            self.assertEqual(
                missing,
                [],
                f"Domain '{did}' quiz.json does not cover all skills: {missing}",
            )

    def test_all_skills_meet_phase4_rubric_and_resource_gates(self) -> None:
        issues = []
        for sid, sk in sorted(self.catalog["skills"].items()):
            # 1. Explicit skill_type
            stype = sk.get("skill_type")
            if stype not in ("capability", "habit"):
                issues.append(f"{sid}: invalid or missing skill_type ({stype!r})")

            # 2. Verified resources present
            res_list = sk.get("resources")
            if not isinstance(res_list, list) or len(res_list) < 1:
                issues.append(f"{sid}: must include at least 1 verified resource")

            # 3. Consistent 2.0 label and 4.0 tier must clarify "Complete at least one"
            scale = sk.get("scale") or {}
            t2_label = str((scale.get("2.0") or {}).get("label") or "")
            if t2_label != "Foundational Knowledge":
                issues.append(f"{sid}: scale['2.0'].label should be 'Foundational Knowledge' (got {t2_label!r})")
            t4 = scale.get("4.0") or {}
            t4_label = str(t4.get("label") or "")
            if "complete at least one" not in t4_label.lower():
                issues.append(f"{sid}: scale['4.0'].label should include '(Complete at least one)' (got {t4_label!r})")

            # 4. Zero banned anti-pattern phrases across 2.0 / 3.0 / 4.0 criteria
            for lvl in ("2.0", "3.0", "4.0"):
                criteria = (scale.get(lvl) or {}).get("criteria") or []
                for idx, line in enumerate(criteria):
                    txt = str(line or "")
                    for pat, reason in BANNED_CRITERIA_PATTERNS:
                        if pat.search(txt):
                            issues.append(f"{sid} scale[{lvl}][{idx}]: {reason} -> {txt!r}")

        self.assertEqual(
            issues,
            [],
            "Curriculum Phase 4 quality gate failures:\n" + "\n".join(issues),
        )

    def test_quiz_options_have_no_severe_length_bias(self) -> None:
        """Prevent 'pick the longest option' gaming on Level 2.0 placement checks."""
        biased = []
        for did, quiz in sorted(self.catalog["quizzes"].items()):
            for sc in quiz.get("skill_checks") or []:
                for item in sc.get("questions") or []:
                    non_unsure = [o for o in (item.get("options") or []) if not o.get("is_unsure")]
                    correct_opts = [o for o in non_unsure if o.get("correct")]
                    wrong_opts = [o for o in non_unsure if not o.get("correct")]
                    if not correct_opts or not wrong_opts:
                        continue
                    corr_len = len(str(correct_opts[0].get("label") or ""))
                    max_wrong = max(len(str(o.get("label") or "")) for o in wrong_opts)
                    if corr_len > max_wrong * 1.65 and (corr_len - max_wrong) >= 25:
                        biased.append(
                            f"{did}/{item.get('id')}: correct={corr_len} chars vs max_wrong={max_wrong} chars"
                        )
        self.assertEqual(
            biased,
            [],
            "Severe quiz option-length bias detected:\n" + "\n".join(biased),
        )

    def test_no_fractional_unlock_thresholds(self) -> None:
        """All unlock_rules min_level thresholds must be whole numbers (e.g. 2.0 or 3.0)."""
        fractional = []

        def walk(rule, owner: str) -> None:
            if isinstance(rule, dict):
                if "min_level" in rule:
                    ml = float(rule["min_level"])
                    if ml != int(ml):
                        fractional.append(f"{owner}: fractional min_level={ml} in {rule}")
                for v in rule.values():
                    walk(v, owner)
            elif isinstance(rule, list):
                for v in rule:
                    walk(v, owner)

        for did, dom in sorted(self.catalog["domains"].items()):
            walk(dom.get("unlock_rules"), f"domain:{did}")
        for sid, sk in sorted(self.catalog["skills"].items()):
            walk(sk.get("unlock_rules"), f"skill:{sid}")

        self.assertEqual(
            fractional,
            [],
            "Fractional unlock_rules min_level thresholds detected:\n" + "\n".join(fractional),
        )

    def test_all_book_resources_have_valid_isbn13(self) -> None:
        """Every book resource must include a check-digit-valid ISBN-13."""
        bad = []
        for sid, sk in sorted(self.catalog["skills"].items()):
            for res in sk.get("resources") or []:
                if res.get("type") != "book":
                    continue
                isbn = str(res.get("isbn") or "").strip()
                digits = [int(c) for c in isbn if c.isdigit()]
                if len(digits) != 13:
                    bad.append(f"{sid}: book {res.get('title')!r} missing/invalid ISBN-13 ({isbn!r})")
                    continue
                total = sum(d * (1 if i % 2 == 0 else 3) for i, d in enumerate(digits[:12]))
                if (10 - (total % 10)) % 10 != digits[12]:
                    bad.append(f"{sid}: book {res.get('title')!r} failed ISBN-13 check digit ({isbn!r})")
        self.assertEqual(
            bad,
            [],
            "Invalid or missing book ISBN-13 entries:\n" + "\n".join(bad),
        )


if __name__ == "__main__":
    unittest.main()
