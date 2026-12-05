import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from tools.word_draft import start_draft


class WordDraftTests(unittest.TestCase):
    def test_exact_copy_preserves_master_and_existing_drafts(self):
        with tempfile.TemporaryDirectory() as tmp:
            master = Path(tmp, "master.docx")
            draft = Path(tmp, "draft.docx")
            with ZipFile(master, "w") as package:
                package.writestr("[Content_Types].xml", "<Types/>")
                package.writestr("word/document.xml", "<document/>")
            original = master.read_bytes()
            start_draft(master, draft)
            self.assertEqual(draft.read_bytes(), original)
            draft.write_bytes(b"edited")
            for target in (master, draft):
                with self.assertRaises(FileExistsError):
                    start_draft(master, target)
            self.assertEqual(draft.read_bytes(), b"edited")
            self.assertEqual(master.read_bytes(), original)

    def test_unusable_master_leaves_no_draft(self):
        with tempfile.TemporaryDirectory() as tmp:
            master = Path(tmp, "master.docx")
            with ZipFile(master, "w") as package:
                package.writestr("other.xml", "<data/>")
            draft = Path(tmp, "draft.docx")
            with self.assertRaises(KeyError):
                start_draft(master, draft)
            self.assertFalse(draft.exists())
