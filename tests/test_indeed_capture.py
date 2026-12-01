import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tools.indeed_capture import inspect


class IndeedCaptureTest(unittest.TestCase):
    def setUp(self):
        project = Path(__file__).resolve().parents[1]
        scratch = project.parent / ".openclaw" / "tmp"
        directory = tempfile.TemporaryDirectory(dir=scratch if scratch.is_dir() else project)
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "indeed-FI.json"
        self.data = {"meta": {"count": 100, "errors": [], "coverage": [
            {"source": "indeed", "country_scope": "FI", "status": "partial", "received_count": 100}]},
            "results": [{"id": str(i), "title": "Example Scientist", "company": "Example",
                         "url": f"https://example.test/{i}", "portal": "indeed", "country": "FI",
                         "description": "Example description. " * 200} for i in range(100)]}

    def save(self):
        self.path.write_text(json.dumps(self.data), encoding="utf-8")

    def test_stdout_capture_and_all_pages(self):
        fixture = self.path.with_name("fixture.json")
        fixture.write_text(json.dumps(self.data), encoding="utf-8")
        # Exercise the same direct-to-file stdout path used by a live command.
        with self.path.open("wb") as output:
            subprocess.run([sys.executable, "-m", "json.tool", str(fixture)], stdout=output, check=True)
        self.assertGreater(self.path.stat().st_size, 65536)
        offset, ids = 0, []
        while offset is not None:
            page = inspect(self.path, "FI", offset)
            self.assertEqual((page["received"], page["emitted"], page["parsed"]), (100, 100, 100))
            self.assertNotIn("description", page["rows"][0])
            ids.extend(row["id"] for row in page["rows"])
            offset = page["next_offset"]
        self.assertEqual(ids, [str(i) for i in range(100)])
        self.assertIn("description", inspect(self.path, "FI", job_id="99")["job"])

    def test_rejects_truncated_file(self):
        self.path.write_text(json.dumps(self.data)[:65536], encoding="utf-8")
        with self.assertRaises(json.JSONDecodeError):
            inspect(self.path, "FI")

    def test_rejects_count_mismatch_or_wrong_country(self):
        self.data["meta"]["count"] = 10
        self.save()
        with self.assertRaisesRegex(ValueError, "do not reconcile"):
            inspect(self.path, "FI")
        with self.assertRaisesRegex(ValueError, "selected Indeed country"):
            inspect(self.path, "GB")

    def test_source_shortfall_is_visible(self):
        self.data["results"].pop()
        self.data["meta"]["count"] = 99
        self.save()
        self.assertEqual(inspect(self.path, "FI")["not_emitted"], 1)

    def test_empty_needs_source_confirmation(self):
        self.data["results"] = []
        self.data["meta"]["count"] = 0
        source = self.data["meta"]["coverage"][0]
        source.update(received_count=0, status="unknown")
        self.save()
        with self.assertRaisesRegex(ValueError, "no usable source coverage"):
            inspect(self.path, "FI")
        source["status"] = "valid_empty"
        self.save()
        self.assertEqual(inspect(self.path, "FI")["rows"], [])


if __name__ == "__main__":
    unittest.main()
