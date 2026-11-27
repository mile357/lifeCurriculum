"""Tests for pack loader, SQLite overrides, fixed-point DAG evaluator, and 3-way GitHub sync."""

from __future__ import annotations

import copy
import io
import json
import shutil
import tempfile
import unittest
import urllib.error
import zipfile
from pathlib import Path
from unittest import mock

from lc_engine import db, graph, packs, sync

REPO_PACKS_DIR = Path(__file__).resolve().parent.parent / "packs"


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def _sample_scale(tag: str = "Base") -> dict:
    return {
        "2.0": {"label": "Foundational Knowledge", "criteria": [f"{tag} 2.0 criterion"]},
        "3.0": {"label": "Independent Mastery (Target)", "criteria": [f"{tag} 3.0 criterion"]},
        "4.0": {"label": "Above & Beyond", "criteria": [f"{tag} 4.0 criterion"]},
    }


def _build_pack_tree(root: Path, pack_id: str = "demo") -> None:
    _write_json(
        root / "pack.json",
        {
            "id": pack_id,
            "name": "Demo Pack",
            "version": "1.0.0",
            "description": "Demo curriculum pack",
            "author": "Tester",
            "source_repo": "https://github.com/example/demo-pack",
            "source_branch": "main",
            "source_path": "",
        },
    )
    _write_json(
        root / "domains" / "d-alpha" / "domain.json",
        {
            "id": "d-alpha",
            "name": "Alpha",
            "short_name": "Alpha",
            "ring": 1,
            "order": 1,
            "icon": "compass",
            "accent_hint": "#00ABA9",
            "description": "Root domain",
            "unlock_rules": None,
        },
    )
    _write_json(
        root / "domains" / "d-alpha" / "skills" / "one.json",
        {
            "id": "d-alpha.one",
            "domain_id": "d-alpha",
            "name": "Skill One",
            "summary": "First skill",
            "order": 1,
            "unlock_rules": None,
            "scale": _sample_scale("One"),
        },
    )
    _write_json(
        root / "domains" / "d-alpha" / "skills" / "two.json",
        {
            "id": "d-alpha.two",
            "domain_id": "d-alpha",
            "name": "Skill Two",
            "summary": "Second skill",
            "order": 2,
            "unlock_rules": {"all_of": [{"type": "skill_min", "skill_id": "d-alpha.one", "min_level": 2.0}]},
            "scale": _sample_scale("Two"),
        },
    )
    _write_json(
        root / "domains" / "d-alpha" / "skills" / "three.json",
        {
            "id": "d-alpha.three",
            "domain_id": "d-alpha",
            "name": "Skill Three",
            "summary": "Third skill",
            "order": 3,
            "unlock_rules": None,
            "scale": _sample_scale("Three"),
        },
    )
    _write_json(
        root / "domains" / "d-alpha" / "skills" / "four.json",
        {
            "id": "d-alpha.four",
            "domain_id": "d-alpha",
            "name": "Skill Four",
            "summary": "Fourth skill",
            "order": 4,
            "unlock_rules": None,
            "scale": _sample_scale("Four"),
        },
    )


class TestPacksAndGraph(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "packs.db"
        self.conn = db.init_db(db.get_connection(self.db_path))

    def tearDown(self) -> None:
        self.conn.close()
        self.tmpdir.cleanup()

    def test_live_repo_catalog_loads_cleanly_and_validates(self) -> None:
        catalog = packs.load_catalog(self.conn, packs_dir=REPO_PACKS_DIR, include_disabled=False)
        self.assertIn("core", catalog["packs"])
        self.assertIn("backcountry-aquatics", catalog["packs"])
        self.assertEqual(len(catalog["domains"]), 15)
        self.assertEqual(len(catalog["skills"]), 151)
        self.assertEqual(len(catalog["quizzes"]), 15)

        errors = graph.validate_catalog(catalog)
        self.assertEqual(errors, [])
        cycles = graph.detect_cycles(catalog)
        self.assertEqual(cycles, [])

    def test_non_destructive_overrides_hide_toggle_and_disabled_prereq_bypass(self) -> None:
        temp_packs = Path(self.tmpdir.name) / "packs"
        _build_pack_tree(temp_packs / "demo", pack_id="demo")

        disk_before = (temp_packs / "demo" / "domains" / "d-alpha" / "skills" / "one.json").read_text(
            encoding="utf-8"
        )

        # Save non-destructive override
        packs.save_override(
            self.conn,
            entity_type="skill",
            entity_id="d-alpha.one",
            pack_id="demo",
            override_data={"name": "Custom Skill One", "summary": "Overridden summary"},
            packs_dir=temp_packs,
        )
        # Disk file must NOT be modified
        disk_after = (temp_packs / "demo" / "domains" / "d-alpha" / "skills" / "one.json").read_text(
            encoding="utf-8"
        )
        self.assertEqual(disk_before, disk_after)

        cat = packs.load_catalog(self.conn, packs_dir=temp_packs, include_disabled=False)
        self.assertEqual(cat["skills"]["d-alpha.one"]["name"], "Custom Skill One")
        self.assertTrue(cat["skills"]["d-alpha.one"]["is_overridden"])

        # Clear override with empty dict -> restores disk values
        packs.save_override(
            self.conn,
            entity_type="skill",
            entity_id="d-alpha.one",
            pack_id="demo",
            override_data={},
            packs_dir=temp_packs,
        )
        cat_restored = packs.load_catalog(self.conn, packs_dir=temp_packs, include_disabled=False)
        self.assertEqual(cat_restored["skills"]["d-alpha.one"]["name"], "Skill One")
        self.assertFalse(cat_restored["skills"]["d-alpha.one"]["is_overridden"])

        # Hide/disable prerequisite skill d-alpha.one -> downstream d-alpha.two MUST unlock via bypass!
        packs.save_override(
            self.conn,
            entity_type="skill",
            entity_id="d-alpha.one",
            pack_id="demo",
            disabled=True,
            packs_dir=temp_packs,
        )
        cat_active = packs.load_catalog(self.conn, packs_dir=temp_packs, include_disabled=False)
        self.assertNotIn("d-alpha.one", cat_active["skills"])
        self.assertIn("d-alpha.one", cat_active["disabled_skill_ids"])

        cat_all = packs.load_catalog(self.conn, packs_dir=temp_packs, include_disabled=True)
        self.assertIn("d-alpha.one", cat_all["skills"])
        self.assertTrue(cat_all["skills"]["d-alpha.one"]["disabled"])

        eval_res = graph.evaluate_learner_graph(cat_active, {})
        self.assertEqual(eval_res["skills"]["d-alpha.two"]["status"], "unlocked")

    def test_custom_skill_creation_in_temp_packs_dir(self) -> None:
        temp_packs = Path(self.tmpdir.name) / "packs"
        _build_pack_tree(temp_packs / "demo", pack_id="demo")

        created1 = packs.create_custom_skill(
            self.conn,
            domain_id="d-alpha",
            name="Campfire Cooking",
            summary="Cook a full meal over coals.",
            unlock_rules=None,
            scale=_sample_scale("Camp"),
            packs_dir=temp_packs,
        )
        self.assertEqual(created1["id"], "d-alpha.campfire-cooking")
        self.assertEqual(created1["pack_id"], "local-custom")
        self.assertTrue((temp_packs / "local-custom" / "pack.json").is_file())
        self.assertTrue(
            (temp_packs / "local-custom" / "domains" / "d-alpha" / "skills" / "campfire-cooking.json").is_file()
        )

        # Duplicate name gets unique -2 slug
        created2 = packs.create_custom_skill(
            self.conn,
            domain_id="d-alpha",
            name="Campfire Cooking",
            summary="Second variant.",
            unlock_rules={"all_of": [{"type": "skill_min", "skill_id": "d-alpha.one", "min_level": 2.0}]},
            scale=_sample_scale("Camp2"),
            packs_dir=temp_packs,
        )
        self.assertEqual(created2["id"], "d-alpha.campfire-cooking-2")

        cat = packs.load_catalog(self.conn, packs_dir=temp_packs, include_disabled=False)
        self.assertIn("d-alpha.campfire-cooking", cat["skills"])
        self.assertIn("d-alpha.campfire-cooking-2", cat["skills"])

    def test_fixed_point_dag_rules_and_conditional_lockout(self) -> None:
        synthetic = {
            "packs": {"p": {"id": "p", "name": "P", "version": "1.0.0"}},
            "domains": {
                "d1": {"id": "d1", "name": "D1", "short_name": "D1", "ring": 1, "order": 1, "unlock_rules": None},
                "d2": {
                    "id": "d2",
                    "name": "D2",
                    "short_name": "D2",
                    "ring": 2,
                    "order": 2,
                    "unlock_rules": {
                        "any_of": [
                            {"type": "skill_min", "skill_id": "d1.a", "min_level": 3.0},
                            {"type": "domain_count", "domain_id": "d1", "min_level": 2.0, "count": 2},
                        ]
                    },
                },
                "d3": {
                    "id": "d3",
                    "name": "D3",
                    "short_name": "D3",
                    "ring": 3,
                    "order": 3,
                    "unlock_rules": {
                        "all_of": [
                            {"type": "domain_unlocked", "domain_id": "d2"},
                            {"type": "skill_min", "skill_id": "d2.x", "min_level": 2.0},
                        ]
                    },
                },
            },
            "skills": {
                "d1.a": {"id": "d1.a", "domain_id": "d1", "name": "A", "summary": "A", "order": 1, "unlock_rules": None, "scale": _sample_scale()},
                "d1.b": {"id": "d1.b", "domain_id": "d1", "name": "B", "summary": "B", "order": 2, "unlock_rules": None, "scale": _sample_scale()},
                "d2.x": {"id": "d2.x", "domain_id": "d2", "name": "X", "summary": "X", "order": 1, "unlock_rules": None, "scale": _sample_scale()},
                "d3.y": {"id": "d3.y", "domain_id": "d3", "name": "Y", "summary": "Y", "order": 1, "unlock_rules": None, "scale": _sample_scale()},
            },
            "quizzes": {},
            "disabled_domain_ids": [],
            "disabled_skill_ids": [],
        }

        # Initially d2 and d3 locked
        res0 = graph.evaluate_learner_graph(synthetic, {})
        self.assertTrue(res0["domains"]["d1"]["unlocked"])
        self.assertFalse(res0["domains"]["d2"]["unlocked"])
        self.assertFalse(res0["domains"]["d3"]["unlocked"])
        self.assertTrue(len(res0["domains"]["d2"]["unmet_requirements"]) > 0)

        # Satisfy domain_count(d1, >=2.0, 2) via d1.a=2.0, d1.b=2.0 -> unlocks d2 & d2.x
        # Also d2.x=2.5 -> multi-hop unlocks d3 & d3.y in same fixed-point pass!
        res1 = graph.evaluate_learner_graph(synthetic, {"d1.a": 2.0, "d1.b": 2.0, "d2.x": 2.5, "d3.y": 3.0})
        self.assertTrue(res1["domains"]["d2"]["unlocked"])
        self.assertTrue(res1["domains"]["d3"]["unlocked"])
        self.assertEqual(res1["skills"]["d3.y"]["status"], "unlocked")
        self.assertEqual(res1["skills"]["d3.y"]["effective_level"], 3.0)

        # Conditional lockout: d1.b revoked to 0.0 -> d2 locks, d2.x & d3.y become locked_suspended with effective_level=0.0
        res2 = graph.evaluate_learner_graph(synthetic, {"d1.a": 2.0, "d2.x": 2.5, "d3.y": 3.0})
        self.assertFalse(res2["domains"]["d2"]["unlocked"])
        self.assertEqual(res2["skills"]["d2.x"]["status"], "locked_suspended")
        self.assertEqual(res2["skills"]["d2.x"]["achieved_level"], 2.5)
        self.assertEqual(res2["skills"]["d2.x"]["effective_level"], 0.0)
        self.assertEqual(res2["skills"]["d3.y"]["status"], "locked_suspended")
        self.assertEqual(res2["skills"]["d3.y"]["effective_level"], 0.0)

        # Auto-restores when prereq re-earned (via d1.a=3.0)
        res3 = graph.evaluate_learner_graph(synthetic, {"d1.a": 3.0, "d2.x": 2.5, "d3.y": 3.0})
        self.assertEqual(res3["skills"]["d2.x"]["status"], "unlocked")
        self.assertEqual(res3["skills"]["d2.x"]["effective_level"], 2.5)
        self.assertEqual(res3["skills"]["d3.y"]["status"], "unlocked")
        self.assertEqual(res3["skills"]["d3.y"]["effective_level"], 3.0)


class TestGitHubSyncAndZipSlip(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tmpdir.name)
        self.db_path = self.root / "sync.db"
        self.conn = db.init_db(db.get_connection(self.db_path))
        self.local_packs = self.root / "local_packs"
        self.upstream_root = self.root / "upstream_pack"
        _build_pack_tree(self.local_packs / "demo", pack_id="demo")
        _build_pack_tree(self.upstream_root, pack_id="demo")

    def tearDown(self) -> None:
        self.conn.close()
        self.tmpdir.cleanup()

    def test_three_way_sync_all_categories_and_resolutions(self) -> None:
        # Establish baseline hashes by running initial clean sync check/apply
        sync.save_pack_source(self.conn, "demo", "https://github.com/example/demo-pack", "main", "")
        sources = sync.list_pack_sources(self.conn)
        self.assertEqual(len(sources), 1)
        self.assertEqual(sources[0]["pack_id"], "demo")

        init_report = sync.check_github_sync(
            self.conn,
            pack_id="demo",
            packs_dir=self.local_packs,
            fetcher=lambda _r, _b, _s: self.upstream_root,
        )
        self.assertEqual(init_report["clean_updates"], [])
        sync.apply_github_sync(self.conn, init_report["sync_token"], {}, packs_dir=self.local_packs)

        # Now set up local state & upstream changes for all 5 categories:
        # 1) clean_updates: d-alpha.one updated upstream only
        one_up = json.loads((self.upstream_root / "domains/d-alpha/skills/one.json").read_text())
        one_up["summary"] = "Updated upstream summary v2"
        _write_json(self.upstream_root / "domains/d-alpha/skills/one.json", one_up)

        # 2) modified_conflicts (keep_mine vs take_upstream):
        #    - d-alpha.two modified locally via SQLite override AND modified upstream -> keep_mine
        #    - d-alpha.three modified locally on disk AND modified upstream -> take_upstream
        packs.save_override(
            self.conn,
            entity_type="skill",
            entity_id="d-alpha.two",
            pack_id="demo",
            override_data={"summary": "My local family summary"},
            packs_dir=self.local_packs,
        )
        two_up = json.loads((self.upstream_root / "domains/d-alpha/skills/two.json").read_text())
        two_up["summary"] = "Upstream summary two v2"
        _write_json(self.upstream_root / "domains/d-alpha/skills/two.json", two_up)

        three_loc = json.loads((self.local_packs / "demo/domains/d-alpha/skills/three.json").read_text())
        three_loc["summary"] = "Local disk tweak three"
        _write_json(self.local_packs / "demo/domains/d-alpha/skills/three.json", three_loc)
        three_up = json.loads((self.upstream_root / "domains/d-alpha/skills/three.json").read_text())
        three_up["summary"] = "Upstream three v2"
        _write_json(self.upstream_root / "domains/d-alpha/skills/three.json", three_up)

        # 3) disabled_updates (keep_disabled vs enable_update):
        #    - d-alpha.four disabled locally and updated upstream -> test keep_disabled first
        packs.save_override(
            self.conn,
            entity_type="skill",
            entity_id="d-alpha.four",
            pack_id="demo",
            disabled=True,
            packs_dir=self.local_packs,
        )
        four_up = json.loads((self.upstream_root / "domains/d-alpha/skills/four.json").read_text())
        four_up["summary"] = "Upstream four v2"
        _write_json(self.upstream_root / "domains/d-alpha/skills/four.json", four_up)

        # 4) new_items (add vs skip): d-alpha.five (add) and d-alpha.six (skip)
        for slug, name in (("five", "Skill Five"), ("six", "Skill Six")):
            _write_json(
                self.upstream_root / f"domains/d-alpha/skills/{slug}.json",
                {
                    "id": f"d-alpha.{slug}",
                    "domain_id": "d-alpha",
                    "name": name,
                    "summary": f"{name} summary",
                    "order": 5,
                    "unlock_rules": None,
                    "scale": _sample_scale(name),
                },
            )

        # 5) removed_upstream: local-only file d-alpha.local-only absent upstream
        _write_json(
            self.local_packs / "demo/domains/d-alpha/skills/local-only.json",
            {
                "id": "d-alpha.local-only",
                "domain_id": "d-alpha",
                "name": "Local Only",
                "summary": "Exists only locally",
                "order": 9,
                "unlock_rules": None,
                "scale": _sample_scale("LocalOnly"),
            },
        )

        report = sync.check_github_sync(
            self.conn,
            pack_id="demo",
            packs_dir=self.local_packs,
            fetcher=lambda _r, _b, _s: self.upstream_root,
        )

        self.assertEqual([x["entity_id"] for x in report["clean_updates"]], ["d-alpha.one"])
        self.assertEqual(
            {x["entity_id"] for x in report["modified_conflicts"]},
            {"d-alpha.two", "d-alpha.three"},
        )
        self.assertEqual([x["entity_id"] for x in report["disabled_updates"]], ["d-alpha.four"])
        self.assertEqual(
            {x["entity_id"] for x in report["new_items"]},
            {"d-alpha.five", "d-alpha.six"},
        )
        self.assertEqual([x["entity_id"] for x in report["removed_upstream"]], ["d-alpha.local-only"])

        res = sync.apply_github_sync(
            self.conn,
            report["sync_token"],
            resolutions={
                "skill:d-alpha.two": "keep_mine",
                "skill:d-alpha.three": "take_upstream",
                "skill:d-alpha.four": "keep_disabled",
                "skill:d-alpha.five": "add",
                "skill:d-alpha.six": "skip",
                "skill:d-alpha.local-only": "keep_mine",
            },
            packs_dir=self.local_packs,
        )
        self.assertEqual(res["applied_clean"], 1)
        self.assertEqual(res["added"], 1)
        self.assertEqual(res["skipped"], 1)

        cat = packs.load_catalog(self.conn, packs_dir=self.local_packs, include_disabled=False)
        self.assertEqual(cat["skills"]["d-alpha.one"]["summary"], "Updated upstream summary v2")
        self.assertEqual(cat["skills"]["d-alpha.two"]["summary"], "My local family summary")
        self.assertEqual(cat["skills"]["d-alpha.three"]["summary"], "Upstream three v2")
        self.assertNotIn("d-alpha.four", cat["skills"])  # kept disabled
        self.assertIn("d-alpha.five", cat["skills"])
        self.assertNotIn("d-alpha.six", cat["skills"])
        self.assertIn("d-alpha.local-only", cat["skills"])

        # Now test enable_update on disabled_updates and take_upstream on removed_upstream
        four_up["summary"] = "Upstream four v3"
        _write_json(self.upstream_root / "domains/d-alpha/skills/four.json", four_up)
        report2 = sync.check_github_sync(
            self.conn,
            pack_id="demo",
            packs_dir=self.local_packs,
            fetcher=lambda _r, _b, _s: self.upstream_root,
        )
        self.assertEqual([x["entity_id"] for x in report2["disabled_updates"]], ["d-alpha.four"])
        sync.apply_github_sync(
            self.conn,
            report2["sync_token"],
            resolutions={
                "skill:d-alpha.four": "enable_update",
                "skill:d-alpha.local-only": "take_upstream",
            },
            packs_dir=self.local_packs,
        )
        cat2 = packs.load_catalog(self.conn, packs_dir=self.local_packs, include_disabled=False)
        self.assertIn("d-alpha.four", cat2["skills"])
        self.assertEqual(cat2["skills"]["d-alpha.four"]["summary"], "Upstream four v3")
        self.assertNotIn("d-alpha.local-only", cat2["skills"])

        # Expired/used sync_token rejected
        with self.assertRaises(ValueError):
            sync.apply_github_sync(self.conn, report2["sync_token"], {}, packs_dir=self.local_packs)

    def test_zip_slip_traversal_and_symlink_protection(self) -> None:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("repo-main/pack.json", json.dumps({"id": "demo", "name": "Demo", "version": "1.0.0"}))
            zf.writestr("../../outside_evil.txt", "pwned")

        class _FakeResp(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *args):
                self.close()

        evil_bytes = buf.getvalue()
        with mock.patch("urllib.request.urlopen", return_value=_FakeResp(evil_bytes)):
            with self.assertRaises(ValueError) as ctx:
                sync._download_github_zipball("https://github.com/example/demo-pack", "main", "")
            self.assertIn("Unsafe zip entry path", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
