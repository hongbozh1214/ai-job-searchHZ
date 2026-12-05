"""Start a new editable Word draft from the selected local master."""
import argparse
import shutil
from pathlib import Path
from zipfile import BadZipFile, ZipFile


def start_draft(master: Path, draft: Path):
    if any(path.suffix.lower() != ".docx" for path in (master, draft)):
        raise ValueError("Both paths must have a .docx extension")
    with master.open("rb") as source:
        with ZipFile(source) as package:
            package.getinfo("word/document.xml")
            package.getinfo("[Content_Types].xml")
            if package.testzip():
                raise ValueError("Damaged Word master")
        source.seek(0)
        with draft.open("xb") as target:
            try:
                shutil.copyfileobj(source, target)
                target.flush()
            except OSError:
                draft.unlink()
                raise


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("master", type=Path)
    parser.add_argument("draft", type=Path)
    args = parser.parse_args()
    try:
        start_draft(args.master, args.draft)
    except (OSError, KeyError, ValueError, BadZipFile) as exc:
        parser.exit(1, f"Cannot initialize Word draft: {exc}\n")
