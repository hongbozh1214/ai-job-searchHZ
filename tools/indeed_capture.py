#!/usr/bin/env python3
"""Check saved Indeed first-page JSON without using logs or making requests."""
import argparse
import json
import sys
from pathlib import Path


FIELDS = ("id", "title", "company", "location", "date", "url", "description_status")


def inspect(path, country, offset=0, job_id=None):
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("expected a JSON object")
    meta, rows = data.get("meta"), data.get("results")
    if not isinstance(meta, dict) or not isinstance(rows, list):
        raise ValueError("missing meta or results array")
    coverage = meta.get("coverage")
    if not isinstance(coverage, list) or len(coverage) != 1:
        raise ValueError("expected exactly one country coverage row")
    source = coverage[0]
    if (not isinstance(source, dict) or source.get("source") != "indeed"
            or source.get("country_scope") != country):
        raise ValueError("capture is not for the selected Indeed country")
    received, emitted = source.get("received_count"), meta.get("count")
    errors = meta.get("errors")
    if not isinstance(errors, list):
        raise ValueError("missing source error array")
    counts = {"received": received, "emitted": emitted, "parsed": len(rows)}
    status = source.get("status")
    if (any(type(n) is not int for n in counts.values()) or received < emitted
            or emitted != len(rows)):
        raise ValueError(f"counts do not reconcile: {counts}; coverage={status}")
    if status not in {"partial", "complete", "valid_empty"}:
        raise ValueError(f"no usable source coverage: {status}")
    if status == "valid_empty" and received:
        raise ValueError("empty coverage conflicts with parsed records")
    for row in rows:
        if (not isinstance(row, dict) or row.get("country") != country
                or row.get("portal") != "indeed"
                or any(not isinstance(row.get(k), str) or not row[k].strip()
                       for k in ("id", "title", "url"))):
            raise ValueError("capture has a record with missing identity or wrong source")
    result = {"country": country, **counts, "not_emitted": received - emitted,
              "coverage": status, "error_count": len(errors)}
    if job_id is not None:
        matching = [row for row in rows if row["id"] == job_id]
        if len(matching) != 1:
            raise ValueError("selected job ID is missing or ambiguous")
        result["job"] = matching[0]
    else:
        end = min(offset + 20, len(rows))
        result["rows"] = [{k: row[k] for k in FIELDS if k in row} for row in rows[offset:end]]
        result["next_offset"] = end if end < len(rows) else None
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("--country", required=True)
    views = parser.add_mutually_exclusive_group()
    views.add_argument("--offset", type=int, default=0)
    views.add_argument("--job-id")
    args = parser.parse_args()
    if args.offset < 0:
        parser.error("offset must be nonnegative")
    try:
        result = inspect(args.path, args.country.upper(), args.offset, args.job_id)
    except (ValueError, OSError) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
