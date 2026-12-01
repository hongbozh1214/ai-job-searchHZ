"""Offline tests of the planner CLI and its canonical workflow entry points."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "tools/europe_search_rotation.py"
TERMS = ["enzyme", "protein engineering", "fermentation", "LC-MS", "biocatalysis"]
COUNTRIES = ["DK", "GB", "DE", "NL", "BE", "CH"]


class EuropeRotationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.state = self.directory / "history.json"

    def invoke(self, phase, today, value, outcomes=None):
        source = self.directory / "input.json"
        source.write_text(json.dumps(value))
        command = [sys.executable, "-B", str(TOOL), phase, "--state", str(self.state),
                   "--today", today, "--input", str(source)]
        if outcomes is not None:
            output = self.directory / "outcomes.json"
            output.write_text(json.dumps(outcomes))
            command.extend(("--outcomes", str(output)))
        return subprocess.run(command, cwd=ROOT, capture_output=True, text=True)

    def plan(self, today, terms=TERMS, full=False):
        result = self.invoke("plan", today, {"terms": terms, "linkedin_countries": COUNTRIES, "full": full})
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def record(self, plan, covered=None, portals=True):
        outcome = {"covered_terms": plan["terms"] if covered is None else covered}
        if portals:
            outcome.update(indeed_keyword=plan["indeed_keyword"], linkedin_country=plan["linkedin_country"])
        result = self.invoke("record", plan["as_of"], plan, outcome)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_first_run_and_two_week_gap_use_every_keyword(self):
        first = self.plan("2026-11-01", TERMS + ["  ENZYME "])
        self.assertEqual((first["mode"], first["terms"]), ("full", TERMS))
        self.assertFalse(self.state.exists())
        self.record(first)
        self.assertEqual(self.plan("2026-11-14")["mode"], "rotate")
        restart = self.plan("2026-11-15")
        self.assertEqual((restart["mode"], restart["terms"], restart["rotation_deferred"]),
                         ("full", TERMS, []))
        self.assertNotIn("enzyme", self.state.read_text())

    def test_weekly_runs_cover_all_terms_and_rotate_portals(self):
        initial = self.plan("2026-11-01")
        self.record(initial)
        first = self.plan("2026-11-08")
        self.assertEqual((first["mode"], len(first["terms"])), ("rotate", 3))
        self.assertNotEqual(first["indeed_keyword"], initial["indeed_keyword"])
        self.assertEqual(first["linkedin_country"], "GB")
        self.record(first)
        second = self.plan("2026-11-15")
        self.assertEqual((second["mode"], second["linkedin_country"]), ("rotate", "DE"))
        self.assertEqual(set(first["terms"] + second["terms"]), set(TERMS))
        self.assertNotEqual(first["indeed_keyword"], second["indeed_keyword"])

    def test_more_frequent_runs_cover_all_terms(self):
        self.record(self.plan("2026-11-01"))
        first = self.plan("2026-11-04")
        self.record(first)
        second = self.plan("2026-11-06")
        self.assertEqual((first["mode"], second["mode"]), ("rotate", "rotate"))
        self.assertEqual(set(first["terms"] + second["terms"]), set(TERMS))
        self.assertEqual(self.plan("2026-11-06", full=True)["terms"], TERMS)

    def test_separate_runs_on_same_day_can_cover_the_other_terms(self):
        day = "2026-11-01"
        self.record(self.plan(day))
        first = self.plan(day)
        self.record(first)
        second = self.plan(day)
        self.assertEqual(set(first["terms"] + second["terms"]), set(TERMS))
        self.assertNotEqual(first["linkedin_country"], second["linkedin_country"])

    def test_uncovered_full_terms_stay_pending(self):
        first = self.plan("2026-11-01")
        skipped = self.record(first, [], portals=False)
        self.assertEqual(skipped, {"recorded": False, "uncovered": TERMS})
        self.assertFalse(self.state.exists())
        self.record(first, TERMS[:2], portals=False)
        catchup = self.plan("2026-11-08")
        self.assertEqual((catchup["mode"], catchup["terms"]), ("catch_up", TERMS[2:]))
        self.record(catchup)
        self.assertEqual(self.plan("2026-11-15")["mode"], "rotate")

    def test_rejects_unplanned_outcome(self):
        first = self.plan("2026-11-01")
        result = self.invoke("record", first["as_of"], first,
                             {"covered_terms": ["unplanned"]})
        self.assertEqual(result.returncode, 2)
        self.assertFalse(self.state.exists())

    def test_workflow_selects_plan_before_search_and_records_observed_coverage(self):
        text = (ROOT / ".claude/skills/job-scraper/SKILL.md").read_text()
        step1 = text.split("### Step 1: Search", 1)[1].split("#### 1a.", 1)[0]
        for phrase in ("normal, unfocused Europe search",
                       "europe_search_rotation.py plan --input",
                       "europe_search_rotation.py record --input",
                       "fail", "one serial batch covering all eligible", "per-source"):
            self.assertIn(phrase.casefold(), step1.casefold())
        report = text.split("### Step 5: Present Results", 1)[1]
        self.assertIn("actual searched and\nuncovered terms", report)


if __name__ == "__main__":
    unittest.main()
