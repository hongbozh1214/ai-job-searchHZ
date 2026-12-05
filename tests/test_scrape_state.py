"""The compact /scrape helpers must preserve history and reject ambiguous writes."""

import csv
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import portal_catalog  # noqa: E402
import scrape_state  # noqa: E402
from state_lock import state_write_lock  # noqa: E402


class ScrapeStateTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.state = self.root / "job_scraper/seen_jobs.json"
        self.tracker = self.root / "job_search_tracker.csv"

    def entry(self, url, title="Engineer", market="europe"):
        return {"company": "Acme", "title": title, "url": url, "market": market,
                "status": "new", "source": "websearch", "portal": "company-careers",
                "first_seen": "2026-09-27"}

    def test_lookup_and_add_only_emit_compact_results_and_preserve_rankings(self):
        original = self.entry("https://example.test/1")
        original.update(status="ranked", rank_score=93, gaps=["SQL"])
        self.state.parent.mkdir()
        self.state.write_text(json.dumps({"seen": {"legacy-name": original}, "extra": {"x": 1}}))
        found = scrape_state.run_lookup([self.entry("https://example.test/1", "Engineer (Remote)")],
                                         {"legacy-name": original}, {})
        self.assertEqual(found[0]["decision"], "seen_url")
        self.assertEqual(found[0]["key"], "legacy-name")
        self.assertNotIn("gaps", found[0])
        self.assertNotIn("rank_score", found[0])

        new = self.entry("https://example.test/2")
        selected = scrape_state.run_lookup([new], {"legacy-name": original}, {})[0]
        self.assertEqual(selected["decision"], "new")
        new["key"] = selected["key"]
        self.assertEqual(scrape_state.run_add([new], self.state, self.tracker), [selected["key"]])
        saved = json.loads(self.state.read_text())
        self.assertEqual(saved["seen"]["legacy-name"], original)
        self.assertEqual(saved["extra"], {"x": 1})
        self.assertEqual(scrape_state.run_lookup([new], saved["seen"], {})[0]["decision"], "seen_url")

    def test_batch_conflict_aborts_before_writing(self):
        a = self.entry("https://example.test/1")
        b = self.entry("https://example.test/1", "Renamed Engineer")
        with self.assertRaisesRegex(ValueError, "seen_url"):
            scrape_state.run_add([a, b], self.state, self.tracker)
        self.assertFalse(self.state.exists())

    def test_concurrent_adds_both_persist(self):
        first = self.entry("https://example.test/1", "First Engineer")
        second = self.entry("https://example.test/2", "Second Engineer")
        at_save = threading.Event()
        let_save = threading.Event()
        second_started = threading.Event()
        save = scrape_state.save_state

        def pause_first_write(path, doc):
            if list(doc["seen"].values()) == [first]:
                at_save.set()
                if not let_save.wait(5):
                    raise TimeoutError("first write did not resume")
            save(path, doc)

        def add_second():
            second_started.set()
            return scrape_state.run_add([second], self.state, self.tracker)

        with patch.object(scrape_state, "save_state", side_effect=pause_first_write):
            with ThreadPoolExecutor(max_workers=2) as workers:
                pending_first = workers.submit(scrape_state.run_add, [first], self.state, self.tracker)
                try:
                    self.assertTrue(at_save.wait(5))
                    pending_second = workers.submit(add_second)
                    self.assertTrue(second_started.wait(5))
                    with self.assertRaises(TimeoutError):
                        pending_second.result(timeout=0.25)
                finally:
                    let_save.set()
                first_key, = pending_first.result(timeout=5)
                second_key, = pending_second.result(timeout=5)
        saved = json.loads(self.state.read_text())
        self.assertEqual(saved["seen"], {first_key: first, second_key: second})

    def test_rank_expiry_waits_and_reads_the_new_state(self):
        old = {**self.entry("https://example.test/old"), "status": "ranked", "deadline": "2026-09-30"}
        new = self.entry("https://example.test/new", "New Engineer")
        self.state.parent.mkdir(exist_ok=True)
        scrape_state.save_state(self.state, {"seen": {"old": old}})
        tool = Path(scrape_state.__file__).with_name("rank_state.py")
        command = [sys.executable, "-B", str(tool), "sweep", "--write", "--market", "europe",
                   "--state", str(self.state), "--today", "2026-10-01"]

        def expire():
            return subprocess.run(command, capture_output=True, text=True, timeout=10)

        with ThreadPoolExecutor(max_workers=1) as workers:
            with state_write_lock(self.state):
                pending = workers.submit(expire)
                with self.assertRaises(TimeoutError):
                    pending.result(timeout=0.25)
                scrape_state.save_state(self.state, {"seen": {"old": old, "new": new}})
            result = pending.result(timeout=5)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(json.loads(result.stdout)["written"])
        self.assertEqual(json.loads(self.state.read_text())["seen"],
                         {"old": {**old, "status": "expired"}, "new": new})

    def test_distinct_known_urls_same_title_get_different_keys(self):
        first = self.entry("https://example.test/1")
        key1 = scrape_state.run_lookup([first], {}, {})[0]["key"]
        scrape_state.run_add([first], self.state, self.tracker)
        second = self.entry("https://example.test/2")
        saved = json.loads(self.state.read_text())["seen"]
        key2 = scrape_state.run_lookup([second], saved, {})[0]["key"]
        self.assertNotEqual(key1, key2)
        self.assertEqual(scrape_state.run_add([second], self.state, self.tracker), [key2])

    def test_tracker_url_or_missing_url_prevents_duplicate(self):
        with self.tracker.open("w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=["company", "role", "source"])
            writer.writeheader()
            writer.writerow({"company": "Acme", "role": "Engineer", "source": "https://example.test/1/"})
        pair = scrape_state.tracker_pairs(self.tracker)
        self.assertEqual(scrape_state.run_lookup([self.entry("https://example.test/1")], {}, pair)[0]["decision"], "tracked")
        self.assertEqual(scrape_state.run_lookup([self.entry("https://example.test/2")], {}, pair)[0]["decision"], "new")
        self.assertEqual(scrape_state.run_lookup([self.entry("")], {}, pair)[0]["decision"], "tracked")

    def test_lookup_retains_review_label_without_duplicate_add(self):
        self.tracker.write_text("company,role,source,status\nAcme,Engineer,https://example.test/1,drafted\n")
        tracked = scrape_state.tracker_pairs(self.tracker)
        exact, uncertain = self.entry("https://example.test/1"), self.entry("")
        rows = scrape_state.run_lookup([exact, uncertain], {}, tracked)
        self.assertEqual([(r["decision"], r["review"]) for r in rows],
                         [("tracked", "drafted"), ("tracked", "possible_duplicate")])
        self.assertEqual(scrape_state.run_lookup([exact], {"k": exact}, tracked)[0]["review"], "drafted")
        with self.assertRaises(ValueError):
            scrape_state.run_add([exact], self.state, self.tracker)
        self.assertFalse(self.state.exists())

    def test_portal_history_uses_legacy_hostname_without_emitting_entries(self):
        seen = {"old": {"url": "https://jobs.example.test/role", "company": "Private"}}
        self.assertTrue(scrape_state.portal_history(seen, "example-search", "example.test"))
        self.assertFalse(scrape_state.portal_history(seen, "other", "another.test"))


class PortalCatalogTests(unittest.TestCase):
    def test_only_frontmatter_controls_toggle(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / ".agents/skills/demo"
            folder.mkdir(parents=True)
            (folder / "SKILL.md").write_text(
                "---\nname: demo\nenabled: false # intentionally disabled\n---\n"
                + "Long body with enabled: true\n" * 1000)
            self.assertEqual(portal_catalog.catalog(root), [
                {"name": "demo", "path": ".agents/skills/demo/SKILL.md", "enabled": False}])


if __name__ == "__main__":
    unittest.main()
