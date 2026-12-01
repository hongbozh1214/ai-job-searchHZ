#!/usr/bin/env python3
"""Plan Europe keyword and country rotation offline and record observed coverage."""

import argparse
from datetime import date, datetime, timedelta
import hashlib
import json
import os
from pathlib import Path
import tempfile
from zoneinfo import ZoneInfo

from scrape_source_check import MARKET_COUNTRIES
from state_lock import state_write_lock

STATE = Path(__file__).resolve().parents[1] / ".openclaw/europe-search-rotation.json"
COUNTRIES = MARKET_COUNTRIES["europe"]


def term_key(term):
    return hashlib.sha256(" ".join(term.split()).casefold().encode()).hexdigest()


def keywords(values):
    if not isinstance(values, list) or any(not isinstance(s, str) or not s.strip() for s in values):
        raise ValueError("expected a list of nonempty strategy terms")
    terms = {}
    for value in values:
        terms.setdefault(term_key(value), " ".join(value.split()))
    return terms


def read_json(path):
    with path.open(encoding="utf-8") as stream:
        return json.load(stream)


def read_state(path):
    try:
        return read_json(path)
    except FileNotFoundError:
        return {"last_search": None, "sequence": 0, "terms": {}, "indeed": {}, "linkedin": {}, "full_pending": {}}


def plan(strategy, state, today):
    terms = list(keywords(strategy["terms"]).values())
    if not terms:
        raise ValueError("the Europe strategy contains no usable keywords")
    countries = strategy.get("linkedin_countries", [])
    if not isinstance(countries, list) or any(code not in COUNTRIES for code in countries):
        raise ValueError("expected selected European LinkedIn country codes")
    if type(strategy.get("full", False)) is not bool:
        raise ValueError("full must be a boolean")
    last = date.fromisoformat(state["last_search"]) if state["last_search"] else None
    if last and last > today:
        raise ValueError("the saved search date is in the future")

    dates = state["terms"]
    remaining = [term for term in terms if term_key(term) in state["full_pending"]]
    due_date = (today - timedelta(days=7)).isoformat()
    oldest = sorted(terms, key=lambda term: dates.get(term_key(term), ["", 0]))
    if strategy.get("full") or last is None or (today - last).days >= 14:
        mode = "full"
        selected = terms
    elif remaining:
        mode = "catch_up"
        selected = remaining
    else:
        mode = "rotate"
        due = sum(dates.get(term_key(term), [""])[0] < due_date for term in terms)
        selected = oldest[:max((len(terms) + 1) // 2, due)]

    # Keep one Indeed keyword for the existing country batch and one LinkedIn location.
    # Tie breaks use the oldest overall terms and then the strategy's order.
    indeed = min((term for term in oldest if term in selected),
                 key=lambda term: state["indeed"].get(term_key(term), ["", 0]))
    linkedin = min(countries, key=lambda code: state["linkedin"].get(code, ["", 0]), default=None)
    return {"mode": mode, "as_of": today.isoformat(), "last_search": state["last_search"],
            "sequence": state["sequence"],
            "terms": selected, "rotation_deferred": [term for term in terms if term not in selected],
            "indeed_keyword": indeed, "linkedin_country": linkedin}


def record(path, planned, outcome, today):
    day = date.fromisoformat(planned["as_of"])
    if day > today:
        raise ValueError("the plan date is in the future")
    stamp = day.isoformat()
    planned_terms = keywords(planned["terms"])
    covered = keywords(outcome["covered_terms"])
    indeed = outcome.get("indeed_keyword")
    linkedin = outcome.get("linkedin_country")
    mode = planned["mode"]
    sequence = planned["sequence"]
    if type(sequence) is not int or sequence < 0:
        raise ValueError("invalid plan sequence")
    if mode not in {"full", "catch_up", "rotate"} or covered.keys() - planned_terms.keys():
        raise ValueError("outcomes must use the planned terms and mode")
    if indeed is not None and (indeed != planned["indeed_keyword"] or term_key(indeed) not in covered):
        raise ValueError("Indeed outcome must match a covered planned keyword")
    if linkedin is not None and (linkedin not in COUNTRIES or linkedin != planned["linkedin_country"] or not covered):
        raise ValueError("LinkedIn outcome must match the planned country and a covered keyword")

    if covered:
        with state_write_lock(path):
            state = read_state(path)
            if sequence > state["sequence"]:
                raise ValueError("plan sequence is newer than saved history")
            state["last_search"] = max(state["last_search"] or "", stamp)
            state["sequence"] += 1
            observation = [stamp, state["sequence"]]
            dates = state["terms"]
            pending = state["full_pending"]
            for key in covered:
                dates[key] = max(dates.get(key, ["", 0]), observation)
            if mode == "full":
                requested = [stamp, sequence + 1]
                for key in planned_terms:
                    if dates.get(key, ["", 0]) < requested:
                        pending[key] = max(pending.get(key, ["", 0]), requested)
            for key, requested in list(pending.items()):
                if dates.get(key, ["", 0]) >= requested:
                    del pending[key]
            for group, value in (("indeed", term_key(indeed) if indeed is not None else None),
                                 ("linkedin", linkedin)):
                if value is not None:
                    state[group][value] = max(state[group].get(value, ["", 0]), observation)
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as stream:
                temporary = Path(stream.name)
                try:
                    json.dump(state, stream, sort_keys=True)
                    stream.flush()
                    os.fsync(stream.fileno())
                    os.replace(temporary, path)
                finally:
                    temporary.unlink(missing_ok=True)
    return {"recorded": bool(covered), "uncovered": [term for key, term in planned_terms.items()
                                                    if key not in covered]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("plan", "record"))
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--outcomes", type=Path)
    parser.add_argument("--state", type=Path, default=STATE)
    parser.add_argument("--today", type=date.fromisoformat, help="fixed date for isolated tests")
    args = parser.parse_args()
    if args.today and args.state.resolve() == STATE.resolve():
        parser.error("--today requires an isolated --state")
    if (args.outcomes is None) != (args.phase == "plan"):
        parser.error("--outcomes is required only for record")
    try:
        today = args.today or datetime.now(ZoneInfo("Europe/Helsinki")).date()
        data = read_json(args.input)
        result = (plan(data, read_state(args.state), today) if args.phase == "plan"
                  else record(args.state, data, read_json(args.outcomes), today))
    except (KeyError, ValueError, TypeError, OSError) as error:
        # Input files are local and may carry personal terms. Keep them out of errors.
        parser.exit(2, f"Europe rotation failed ({type(error).__name__})\n")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
