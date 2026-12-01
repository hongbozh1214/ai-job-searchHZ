"""Behavioral checks for the read-only workspace doctor."""

import contextlib
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from tools import doctor

DEFAULT = object()


class DoctorTests(unittest.TestCase):
    def test_registry_never_accepts_example_or_invalid_json(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "company_pages.json"
            with patch.dict("os.environ", {}, clear=True):
                self.assertFalse(doctor.registry(root))  # optional before setup
                path.write_text("{", encoding="utf-8")
                self.assertTrue(doctor.registry(root))
                path.write_text(json.dumps([{"name": "Example Employer", "careers_url": "https://example.com", "ats": "generic"}]), encoding="utf-8")
                self.assertTrue(doctor.registry(root))
                path.write_text(json.dumps([{"name": "Acme", "careers_url": "https://careers.acme.test", "ats": "generic"}]), encoding="utf-8")
                self.assertFalse(doctor.registry(root))
                path.write_text(json.dumps([{"name": "Acme", "careers_url": "https://careers.acme.test", "ats": "greenhouse"}]), encoding="utf-8")
                self.assertTrue(doctor.registry(root))
                path.write_text(json.dumps([{"name": "Acme", "careers_url": "https://careers.acme.test", "ats": "greenhouse", "ats_id": "acme"}]), encoding="utf-8")
                self.assertFalse(doctor.registry(root))
                path.write_text(json.dumps([{"name": "Acme", "careers_url": "https://careers.acme.test", "ats": "oracle", "ats_id": "missing-site"}]), encoding="utf-8")
                self.assertTrue(doctor.registry(root))

    def test_registry_accepts_deployed_ats_and_rejects_typos(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            registry = root / "company_pages.json"
            with patch.dict("os.environ", {}, clear=True), contextlib.redirect_stdout(io.StringIO()):
                for ats, token in (("workday", ""), ("ashby", "board"), ("successfactors", "site")):
                    entry = {"name": "Acme", "careers_url": "https://careers.acme.test", "ats": ats, "ats_id": token}
                    registry.write_text(json.dumps([entry]), encoding="utf-8")
                    self.assertFalse(doctor.registry(root), ats)
                entry["ats"] = "work_day"
                registry.write_text(json.dumps([entry]), encoding="utf-8")
                self.assertTrue(doctor.registry(root))

    def test_registry_cannot_point_to_another_candidates_checkout(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root = base / "candidate-1"
            root.mkdir()
            other = base / "candidate-2.json"
            other.write_text('[]', encoding="utf-8")
            with patch.dict("os.environ", {"COMPANY_PAGES_REGISTRY": str(other)}):
                self.assertTrue(doctor.registry(root))
            (root / "company_pages.json").symlink_to(other)
            with patch.dict("os.environ", {}, clear=True):
                self.assertTrue(doctor.registry(root))

    def test_private_symlink_isolation_even_when_leaf_does_not_exist(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root = base / "candidate-1"
            other = base / "candidate-2"
            (root / "documents").mkdir(parents=True)
            (other / "profile").mkdir(parents=True)
            (root / "documents" / "profile").symlink_to(other / "profile", target_is_directory=True)
            self.assertTrue(doctor.private_paths(root))
            (root / "documents" / "profile").unlink()
            (root / "documents" / "profile").mkdir()
            (root / "documents" / "profile" / "candidate.md").symlink_to(other / "profile" / "facts.md")
            self.assertTrue(doctor.private_paths(root))
            (root / "documents" / "profile" / "candidate.md").unlink()
            self.assertFalse(doctor.private_paths(root))

    def test_memory_symlink_to_other_checkout_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root, other = base / "candidate-1", base / "candidate-2"
            (root / "memory").mkdir(parents=True)
            other.mkdir()
            (root / "memory" / "other").symlink_to(other, target_is_directory=True)
            self.assertTrue(doctor.private_paths(root))

    def test_nested_workspace_aliases_keep_their_own_boundary(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory)
            project = workspace / "ai-job-search"
            project.mkdir()
            (workspace / "memory").mkdir()
            (project / "memory").symlink_to("../memory", target_is_directory=True)
            (project / "DREAMS.md").symlink_to("../DREAMS.md")  # May not exist yet.
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertFalse(doctor.private_paths(project, workspace))
                (workspace / "memory" / "foreign").symlink_to("../../other-workspace/memory")
                self.assertTrue(doctor.private_paths(project, workspace))
                (workspace / "memory" / "foreign").unlink()
                (project / "DREAMS.md").unlink()
                (project / "DREAMS.md").symlink_to("../another-file.md")
                self.assertTrue(doctor.private_paths(project, workspace))

    def test_all_personal_output_and_source_dirs_reject_another_checkout(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root, other = base / "candidate-1", base / "candidate-2"
            root.mkdir()
            other.mkdir()
            for folder in ("cv", "cover_letters", "documents/diplomas", "documents/references",
                           "documents/projects", "upskill"):
                with self.subTest(folder=folder):
                    alias = root / folder
                    alias.parent.mkdir(parents=True, exist_ok=True)
                    alias.symlink_to(other, target_is_directory=True)
                    with contextlib.redirect_stdout(io.StringIO()):
                        self.assertTrue(doctor.private_paths(root))
                    alias.unlink()

    def test_git_index_fails_for_force_added_personal_data_but_keeps_examples(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            (root / "documents/profile").mkdir(parents=True)
            (root / "documents/profile/.gitkeep").touch()
            (root / "cv").mkdir()
            (root / "cv/main_example.tex").write_text("neutral template")
            subprocess.run(["git", "add", "documents/profile/.gitkeep", "cv/main_example.tex"], cwd=root, check=True)
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertFalse(doctor.tracked_private_files(root))
            private = root / "company_pages.json"
            private.write_text('[{"name":"Private employer"}]')
            subprocess.run(["git", "add", "company_pages.json"], cwd=root, check=True)
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertTrue(doctor.tracked_private_files(root))
            self.assertNotIn("Private employer", output.getvalue())

    def test_git_index_fails_for_staged_candidate_cv_and_market_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            for name in ("cv/main_acme.tex", "documents/finland/profile/preferences.md",
                         "markets/china/jobs/inbox/acme.md", ".env.production"):
                file = root / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text("private")
            subprocess.run(["git", "add", "-A"], cwd=root, check=True)
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertTrue(doctor.tracked_private_files(root))

    def test_git_index_checks_custom_registry_path(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            (root / "watchlist.json").write_text("[]")
            subprocess.run(["git", "add", "watchlist.json"], cwd=root, check=True)
            with patch.dict("os.environ", {"COMPANY_PAGES_REGISTRY": "watchlist.json"}), \
                    contextlib.redirect_stdout(io.StringIO()):
                self.assertTrue(doctor.tracked_private_files(root))

    def test_outer_git_index_cannot_stand_in_for_the_project_index(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory)
            project = workspace / "ai-job-search"
            project.mkdir()
            subprocess.run(["git", "init", "-q", str(workspace)], check=True)
            with contextlib.redirect_stdout(io.StringIO()) as output:
                self.assertTrue(doctor.tracked_private_files(project))
            self.assertIn("no independent Git index", output.getvalue())

    def test_pdf_and_font_checks_only_warn_when_unavailable(self):
        output = io.StringIO()
        with patch("tools.doctor.importlib.util.find_spec", return_value=None), \
                patch("tools.doctor.shutil.which", return_value=None), \
                contextlib.redirect_stdout(output):
            doctor.optional_dependencies()
        self.assertIn("WARN PDF text extraction", output.getvalue())
        self.assertIn("WARN Chinese fonts", output.getvalue())


class RuntimeIsolationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.root = self.base / "candidate-1"
        self.other = self.base / "candidate-2"
        for root in (self.root, self.other):
            skill = root / "skills/job-search/SKILL.md"
            skill.parent.mkdir(parents=True)
            skill.write_text("---\nname: job-search\n---\n", encoding="utf-8")
        # Match OpenClaw's actual shapes: list includes workspaceDir but omits
        # filePath; info returns the complete individual skill object.
        self.skill = {"name": "job-search", "eligible": True, "disabled": False,
                      "blockedByAllowlist": False, "blockedByAgentFilter": False}
        self.inventory = {"workspaceDir": str(self.root), "skills": [dict(self.skill)]}
        self.detail = {**self.skill, "filePath": str(self.root / "skills/job-search/SKILL.md")}

    def check_runtime(self, inventory=DEFAULT, detail=DEFAULT, error=None):
        responses = [Mock(stdout=json.dumps(self.inventory if inventory is DEFAULT else inventory)),
                     Mock(stdout=json.dumps(self.detail if detail is DEFAULT else detail))]
        output = io.StringIO()
        with patch("tools.doctor.shutil.which", return_value="/bin/openclaw"), \
                patch("tools.doctor.subprocess.run", side_effect=error or responses) as run, \
                contextlib.redirect_stdout(output):
            failed = doctor.runtime_skill("candidate-1", self.root)
        return failed, output.getvalue(), run.call_args_list

    def test_matching_workspace_and_skill_pass_with_only_read_only_commands(self):
        failed, output, calls = self.check_runtime()
        self.assertFalse(failed, output)
        self.assertEqual([call.args[0] for call in calls], [
            ["openclaw", "skills", "list", "--agent", "candidate-1", "--json"],
            ["openclaw", "skills", "info", "job-search", "--agent", "candidate-1", "--json"],
        ])
        self.assertTrue(all(call.kwargs["cwd"] == self.root for call in calls))

    def test_other_candidate_workspace_fails_even_with_same_named_skill(self):
        self.inventory["workspaceDir"] = str(self.other)
        failed, output, calls = self.check_runtime()
        self.assertTrue(failed)
        self.assertIn("workspace does not match", output)
        self.assertEqual(len(calls), 1)

    def test_nested_layout_uses_outer_router_and_inner_private_registry(self):
        project = self.root / "ai-job-search"
        project.mkdir()
        portal = self.root / ".agents/skills/example-search/SKILL.md"
        portal.parent.mkdir(parents=True)
        portal.write_text("---\nname: example-search\nenabled: false\n---\n", encoding="utf-8")
        (project / ".agents").symlink_to("../.agents", target_is_directory=True)
        (project / "skills").symlink_to("../skills", target_is_directory=True)
        (project / "company_pages.json").write_text("[]", encoding="utf-8")
        with patch.dict("os.environ", {}, clear=True), contextlib.redirect_stdout(io.StringIO()) as output:
            workspace = doctor.workspace_root(project)
            self.assertEqual(workspace, self.root)
            self.assertFalse(doctor.local_skills(project, workspace))
            self.assertTrue(doctor.registry(project, workspace))  # The CLI cannot see the unlinked registry.
            (workspace / "company_pages.json").symlink_to("ai-job-search/company_pages.json")
            self.assertFalse(doctor.registry(project, workspace))
            with (
                patch("tools.doctor.shutil.which", return_value="/bin/openclaw"),
                patch("tools.doctor.subprocess.run", side_effect=[
                    Mock(stdout=json.dumps(self.inventory)), Mock(stdout=json.dumps(self.detail))
                ]),
            ):
                self.assertFalse(doctor.runtime_skill("candidate-1", project, workspace))
        self.assertIn("example-search (disabled)", output.getvalue())
        (project / "skills").unlink()
        (project / "skills").symlink_to(self.other / "skills", target_is_directory=True)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertTrue(doctor.local_skills(project, workspace))
        (project / ".agents").unlink()
        (project / ".agents").symlink_to(self.other / ".agents", target_is_directory=True)
        self.assertEqual(doctor.workspace_root(project), project)

    def test_missing_latex_warns_for_search_and_fails_for_pdf_preflight(self):
        output = io.StringIO()
        with patch("tools.doctor.shutil.which", return_value=None), contextlib.redirect_stdout(output):
            self.assertFalse(doctor.executable("lualatex", required=False))
            self.assertTrue(doctor.executable("lualatex", required=True))
        self.assertIn("WARN lualatex", output.getvalue())
        self.assertIn("FAIL lualatex", output.getvalue())

    def test_other_candidate_skill_fails_even_when_workspace_matches(self):
        self.detail["filePath"] = str(self.other / "skills/job-search/SKILL.md")
        failed, output, _ = self.check_runtime()
        self.assertTrue(failed)
        self.assertIn("check skill overrides", output)

    def test_workspace_alias_resolves_to_same_checkout(self):
        alias = self.base / "alias"
        alias.symlink_to(self.root, target_is_directory=True)
        self.inventory["workspaceDir"] = str(alias)
        self.detail["filePath"] = str(alias / "skills/job-search/SKILL.md")
        self.assertFalse(self.check_runtime()[0])

    def test_local_skill_symlink_cannot_escape_checkout(self):
        local = self.root / "skills/job-search/SKILL.md"
        local.unlink()
        local.symlink_to(self.other / "skills/job-search/SKILL.md")
        self.assertTrue(self.check_runtime()[0])

    def test_missing_invalid_or_relative_workspace_does_not_pass(self):
        for payload in ([], None, "invalid", {}, {"skills": [self.skill]},
                        {**self.inventory, "workspaceDir": "candidate-1"},
                        {**self.inventory, "workspaceDir": 123}):
            with self.subTest(payload=payload):
                self.assertTrue(self.check_runtime(inventory=payload)[0])

    def test_missing_duplicate_or_unavailable_skill_fails(self):
        for entries in ([], [self.skill, self.skill], "invalid",
                        [{**self.skill, "eligible": False}],
                        [{"name": "job-search"}]):
            with self.subTest(entries=entries):
                self.assertTrue(self.check_runtime(inventory={**self.inventory, "skills": entries})[0])

    def test_readiness_flags_are_checked_in_inventory_and_detail(self):
        for flag, value in (("disabled", True), ("enabled", False),
                            ("blockedByAllowlist", True), ("blockedByAgentFilter", True),
                            ("eligible", False)):
            with self.subTest(flag=flag):
                self.assertTrue(self.check_runtime(inventory={
                    **self.inventory, "skills": [{**self.skill, flag: value}],
                })[0])
                self.assertTrue(self.check_runtime(detail={**self.detail, flag: value})[0])

    def test_missing_invalid_or_relative_skill_path_does_not_pass(self):
        for path in (None, "", "skills/job-search/SKILL.md", 123, str(self.base / "missing")):
            with self.subTest(path=path):
                self.assertTrue(self.check_runtime(detail={**self.detail, "filePath": path})[0])
        for payload in (None, [], "invalid", {}, {**self.detail, "name": "different"}):
            with self.subTest(payload=payload):
                self.assertTrue(self.check_runtime(detail=payload)[0])

    def test_command_failure_does_not_print_private_cli_output(self):
        error = subprocess.CalledProcessError(1, ["openclaw"], output="PRIVATE", stderr="PRIVATE")
        failed, output, _ = self.check_runtime(error=error)
        self.assertTrue(failed)
        self.assertNotIn("PRIVATE", output)


if __name__ == "__main__":
    unittest.main()
