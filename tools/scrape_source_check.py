#!/usr/bin/env python3
"""Check the Europe/Finland portal ledger offline; never contacts a source."""

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import re
from urllib.parse import urlsplit


MARKET_COUNTRIES = {"europe": ("GB", "DK", "DE", "NL", "BE", "CH"),
                    "finland": ("FI",)}
SKIP_REASONS = {
    "explicit_exclusion", "disabled", "not_installed",
    "access_denied", "reader_incompatible",
    "dependency_unavailable", "tool_approval_denied", "budget_unconfirmed",
}
DEFER_REASONS = {"prior_country_stop", "tool_approval_pending", "interrupted"}
JD_BLOCKERS = {
    "original_not_found", "access_blocked", "read_error",
    "identity_unconfirmed", "confirmed_mismatch", "incomplete_jd", "not_attempted",
}
SOURCE_LABEL = re.compile(r"[a-z][a-z0-9-]{0,47}")


def no_duplicate_keys(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("duplicate JSON key")
        obj[key] = value
    return obj


def check(phase, countries, ledger):
    expected = ["linkedin", *(f"indeed:{code}" for code in countries)]
    if not isinstance(ledger, dict):
        raise ValueError("ledger must be a JSON object")
    errors = [f"{key}: missing" for key in expected if key not in ledger]
    if set(ledger) - set(expected):
        errors.append("unexpected source or country entries")
    dispositions = {}
    for key in expected:
        if key not in ledger:
            continue
        row = ledger[key]
        if not isinstance(row, dict):
            errors.append(f"{key}: invalid entry")
            continue
        status = row.get("status")
        detail = row.get("evidence")
        evidence = isinstance(detail, str) and bool(detail.strip())
        reason = row.get("reason")
        skip_allowed = isinstance(reason, str) and (
            reason in SKIP_REASONS or (key.startswith("indeed:") and reason in {"missing_indeed_scope", "not_interactive"})
        )
        if status == "skipped" and skip_allowed and evidence:
            dispositions[key] = status
        elif phase == "plan" and status == "planned":
            dispositions[key] = status
        elif phase == "report" and status in ("ran", "failed") and evidence:
            dispositions[key] = status
        elif (phase == "report" and status == "deferred" and isinstance(reason, str)
              and reason in DEFER_REASONS and evidence):
            dispositions[key] = status
        else:
            errors.append(f"{key}: invalid status or missing documented evidence")

    # A stopped Indeed batch must have an earlier, observed failure; a missing
    # result cannot by itself justify deferring the other countries this way.
    failed_indeed = False
    for key in expected[1:]:
        status = dispositions.get(key)
        if status == "deferred" and ledger[key].get("reason") == "prior_country_stop" and not failed_indeed:
            errors.append(f"{key}: no earlier failed Indeed call for prior_country_stop")
        if failed_indeed and status in ("ran", "failed"):
            errors.append(f"{key}: call recorded after a failed Indeed call")
        if status == "failed":
            failed_indeed = True

    return {
        "ok": not errors,
        "expected": expected,
        "errors": errors,
        "uncovered": [key for key in expected if dispositions.get(key) != "ran"]
        if phase == "report" else [],
    }


def source_label(value):
    return isinstance(value, str) and bool(SOURCE_LABEL.fullmatch(value))


def original_key(url, identity):
    if not isinstance(url, str) or not url.strip() or identity != "verified":
        raise ValueError("an original URL requires verified posting identity")
    parsed = urlsplit(url)
    host = parsed.hostname
    if parsed.scheme not in ("http", "https") or not host or parsed.username is not None:
        raise ValueError("invalid original URL")
    if re.search(r"(^|\.)(linkedin\.com|indeed\.[a-z.]+)$", host.rstrip(".")):
        raise ValueError("list portal URL is not an original posting")
    return parsed._replace(netloc=parsed.netloc.lower(), path=parsed.path.rstrip("/"),
                           fragment="").geturl()


def jd_report(ledger, sources_with_results=()):
    """Count evidence stages for a pre-deduplicated, market-local review pool."""
    if not isinstance(ledger, dict):
        raise ValueError("candidate ledger must be a JSON object")
    totals = Counter()
    sources = defaultdict(Counter)
    for label in sources_with_results:
        if not source_label(label):
            raise ValueError("invalid source label")
        sources[label] = Counter()
    canonical_urls = set()
    for row in ledger.values():
        labels = row.get("sources") if isinstance(row, dict) else None
        if not isinstance(labels, list) or not labels or not all(map(source_label, labels)):
            raise ValueError("invalid source labels")
        status = row.get("status")
        # Older ready rows already proved a full JD; older pending rows may
        # have used a provisional body without recording that fact.
        body = row.get("has_body", True if status == "ready" else None)
        if body is not None and not isinstance(body, bool):
            raise ValueError("has_body must be a boolean or null")
        provisional = row.get("provisional_eligible", False)
        if not isinstance(provisional, bool) or (provisional and (body is not True or status != "pending")):
            raise ValueError("provisional eligibility requires a pending candidate with a usable body")
        url = row.get("verified_original_url")
        if url is not None:
            canonical = original_key(url, row.get("identity"))
            if canonical in canonical_urls:
                raise ValueError("duplicate verified original URL")
            canonical_urls.add(canonical)
        stages = [status]
        if status == "ready":
            if body is not True or url is None or row.get("full_jd") is not True:
                raise ValueError("ready requires a verified original and complete JD")
        elif status == "pending":
            reason = row.get("reason")
            if not isinstance(reason, str) or reason not in JD_BLOCKERS:
                raise ValueError("pending requires a known blocker")
            stages.append(reason)
        else:
            raise ValueError("invalid candidate status")
        if body is True:
            stages.append("with_body")
            if url is not None:
                stages.append("original_verified")
        elif body is None:
            stages.append("body_unknown")
        if provisional:
            stages.append("provisional")
        totals.update(stages)
        for label in set(labels):
            sources[label].update(stages)

    def counts(counter):
        return {
            "candidates": counter["ready"] + counter["pending"],
            "with_body": counter["with_body"],
            "original_verified": counter["original_verified"],
            "provisional": counter["provisional"],
            "ready": counter["ready"],
            "pending": counter["pending"],
            "body_unknown": counter["body_unknown"],
            "blockers": {reason: counter[reason] for reason in sorted(JD_BLOCKERS) if counter[reason]},
        }

    return {
        "ok": True,
        **counts(totals),
        "by_source": {label: counts(counter) for label, counter in sorted(sources.items())},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("plan", "report", "jd"))
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--market", required=True, choices=MARKET_COUNTRIES)
    parser.add_argument("--countries", nargs="+", choices=MARKET_COUNTRIES["europe"],
                        help="override only for explicitly narrower Europe runs")
    parser.add_argument("--sources-with-results", nargs="+", default=(),
                        help="for jd only: sources with usable list results, including empty lists")
    args = parser.parse_args()
    if args.sources_with_results and args.phase != "jd":
        parser.error("--sources-with-results requires the jd report")
    countries = MARKET_COUNTRIES[args.market]
    if args.countries:
        if args.phase == "jd" or args.market != "europe" or len(set(args.countries)) != len(args.countries):
            parser.error("country override requires a Europe source ledger and unique countries")
        countries = tuple(code for code in countries if code in args.countries)
    try:
        ledger = json.loads(args.input.read_text(encoding="utf-8"),
                            object_pairs_hook=no_duplicate_keys)
        result = (jd_report(ledger, args.sources_with_results) if args.phase == "jd"
                  else check(args.phase, countries, ledger))
    except (OSError, ValueError):
        # Do not echo input, filenames, evidence, or arbitrary supplied keys.
        result = {"ok": False, "errors": ["missing or invalid ledger"]}
    print(json.dumps({"market": args.market, **result}))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
