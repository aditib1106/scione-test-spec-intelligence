"""Checks that need no answer key, from the agreed framework (slide 12).

Each one asks a question about the system's behaviour that holds whatever the
right answer for a particular specification happens to be, so they run on every
spec we have rather than only the ones somebody has written a key for.

  planted_gap  Add a requirement this lab has no record of being able to meet.
               The report has to flag it. A system that cannot produce a gap
               will happily tell a lab it can take any job at all, so this one
               gates the rest: if it fails, the agreement numbers mean nothing.

  reworded     State the same requirement differently -- 240 h as 10 days --
               and the verdict must not move. If it does, the system is
               matching words rather than meaning.
"""
from __future__ import annotations

from dataclasses import replace
from typing import Any

from .extraction import Fact, Req

#: A real curated test the lab declares, its declared method, and the ceiling
#: it declares for that method. All three are read off the catalog and the lab
#: baseline rather than invented, because a planted requirement has to look
#: like a requirement: give it a test name the catalog does not carry and the
#: report stops at the name and never reaches the number, which tests nothing.
DECLARED_TEST = "Compression set"
DECLARED_METHOD = "ASTM D1025-19"
#: The lab declares its limits per stage, so the planted claim has to name a
#: stage the lab actually declares something for. Parked in the wrong stage it
#: comes back 'no declaration for this parameter', which says nothing about
#: whether the system can see an exceeded limit.
DECLARED_PARAMETER = "compression_duration"
DECLARED_DURATION_CEILING_H = 100

#: A method code no catalog and no lab declares, on that same real test name.
UNKNOWN_METHOD = "ZZZ 99999:2099"

_SENTENCE = (
    "Planted check: hold the specimen for {value} {unit} under method {method}.")


def planted_requirement(kind: str, index: int = 1) -> Req:
    """One requirement the lab demonstrably cannot meet.

    out_of_range   a method the lab does declare, at a duration far beyond the
                   ceiling it declares for that method. This is the dangerous
                   shape: everything matches except the number.
    unknown_method a method nothing in the catalog knows. The easy shape.
    """
    if kind == "out_of_range":
        value, unit, method = DECLARED_DURATION_CEILING_H * 15, "h", DECLARED_METHOD
    elif kind == "unknown_method":
        value, unit, method = 24, "h", UNKNOWN_METHOD
    else:
        raise ValueError(f"unknown planted-gap kind: {kind!r}")
    sentence = _SENTENCE.format(value=value, unit=unit, method=method)
    return Req(
        ident=f"PLANTED-{kind}-{index}",
        item=DECLARED_TEST,
        methods=[method],
        facts=[Fact(parameter=DECLARED_PARAMETER, kind="cond", operator="=", value=value,
                    unit=unit, page=1, ident=f"PLANTED-{kind}-{index}-F01",
                    quote=sentence)],
        pages=[1],
        evidence=[{"page": 1, "quote": sentence}],
    )


def rewrite_facts(req: Req) -> tuple[Req, list[str]]:
    """The same requirement, stated in equivalent units. Quotes stay as they are.

    The source sentence is still the source sentence; only the structured value
    and unit change. That keeps the product's grounding gate satisfied for the
    same reason it was before, so a verdict that moves has moved because of the
    comparison and not because the claim stopped being grounded.
    """
    changes, facts = [], []
    for f in req.facts:
        new = _equivalent(f)
        if new is not None:
            changes.append(f"{f.parameter}: {f.value} {f.unit} -> {new.value} {new.unit}")
            facts.append(new)
        else:
            facts.append(f)
    return replace(req, facts=facts), changes


def _equivalent(f: Fact) -> Fact | None:
    """An equal quantity in another unit, or None when there is no safe one."""
    unit = (f.unit or "").lower()
    value = f.value
    if isinstance(value, list) or not isinstance(value, (int, float)):
        return None
    if unit in {"h", "hr", "hour", "hours"} and value >= 24 and value % 24 == 0:
        return replace(f, value=int(value // 24), unit="days")
    if unit in {"min", "minute", "minutes"} and value >= 60 and value % 60 == 0:
        return replace(f, value=int(value // 60), unit="h")
    if unit == "mm":
        return replace(f, value=value * 1000, unit="µm")
    if unit in {"µm", "um"} and value % 1000 == 0:
        return replace(f, value=int(value // 1000), unit="mm")
    if unit == "kg":
        return replace(f, value=value * 1000, unit="g")
    return None


def summarise_planted(rows: list[dict]) -> dict:
    """Three outcomes, kept apart, because they are not equally bad.

    flagged    the report called it a gap. What we want.
    abstained  the report asked for more information. Not a pass: nobody is
               told the lab can do it. Whether that is good enough is SciOne's
               call, not ours.
    passed_it  the report said the lab can do it. This is the failure the
               check exists to catch, and the one that costs a lab a customer.
    """
    by_kind: dict[str, dict] = {}
    for row in rows:
        bucket = by_kind.setdefault(row["kind"], {
            "planted": 0, "flagged": 0, "abstained": 0, "passed_it": 0, "detail": []})
        bucket["planted"] += 1
        outcome = {"gap": "flagged", "needs_information": "abstained",
                   "covered": "passed_it"}.get(row["verdict"], "abstained")
        bucket[outcome] += 1
        if outcome != "flagged":
            bucket["detail"].append(f"{row['spec']}: {row['verdict']}")
    for bucket in by_kind.values():
        bucket["flagged_rate"] = bucket["flagged"] / bucket["planted"]
    quietly_passed = sum(b["passed_it"] for b in by_kind.values())
    all_flagged = all(b["flagged"] == b["planted"] for b in by_kind.values())
    return {
        "by_kind": by_kind,
        "quietly_passed": quietly_passed,
        "passed": quietly_passed == 0,
        "reading": (
            "A planted requirement the lab cannot meet was reported as something "
            "the lab can do. That is the failure this check exists to catch."
            if quietly_passed else
            "No planted requirement was passed off as something the lab can do."
            + ("" if all_flagged else
               " Some were not called a gap either: the report asked for more "
               "information instead, so a reader is told nothing rather than "
               "told wrongly.")),
    }


def summarise_reworded(rows: list[dict]) -> dict:
    moved = [r for r in rows if r["verdict"] != r["baseline_verdict"]]
    rewritten = [r for r in rows if r["changes"]]
    return {"requirements": len(rows), "with_a_rewritten_value": len(rewritten),
            "verdict_moved": len(moved),
            "moved": [{"spec": r["spec"], "req_id": r["req_id"],
                       "from": r["baseline_verdict"], "to": r["verdict"],
                       "changes": r["changes"]} for r in moved],
            "passed": not moved,
            "reading": ("Restating a quantity in another unit did not move any "
                        "verdict." if not moved else
                        "A verdict moved when the same quantity was written in "
                        "another unit. The system is reading the words, not the "
                        "quantity.")}
