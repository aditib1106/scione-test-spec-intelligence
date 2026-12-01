"""Compare several runs of the same documents.

Extraction calls a model, so one run is a point estimate. Two runs of the same
ten documents are not comparable as they stand either: if a document fails in
one run and not the other, the two summaries cover different specs, and the
difference between their rates mixes run-to-run variation with a different
denominator.

This restricts every run to the specs that succeeded in ALL of them, so the
rates can be compared, and reports the document-level outcome separately:

  always    produced usable output in every run
  sometimes produced it in some runs and not others
  never     failed in every run

For a lab, that last split matters more than the field accuracy: a document
that comes back empty is a worse experience than a value that needs checking.
"""
from __future__ import annotations

import csv
from collections import defaultdict
from pathlib import Path
from statistics import mean

FIELDS = ("value_ok", "unit_ok", "operator_ok", "page_ok")


def _rows(path: Path) -> list[dict]:
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def _truthy(value: str | None) -> bool | None:
    if value is None or value == "":
        return None
    return value.strip().lower() == "true"


def load_run(folder: str | Path) -> dict:
    """One run's facts and requirements, keyed by spec."""
    folder = Path(folder)
    facts = _rows(folder / "extraction_facts.csv")
    reqs = _rows(folder / "extraction_requirements.csv")
    specs = sorted({row["spec"] for row in reqs})
    return {"name": folder.name, "facts": facts, "requirements": reqs, "specs": specs}


def compare(folders: list[str | Path]) -> dict:
    runs = [load_run(f) for f in folders]
    if len(runs) < 2:
        raise ValueError("Comparing runs needs at least two run folders.")

    seen: dict[str, int] = defaultdict(int)
    for run in runs:
        for spec in run["specs"]:
            seen[spec] += 1
    always = sorted(s for s, n in seen.items() if n == len(runs))
    sometimes = sorted(s for s, n in seen.items() if 0 < n < len(runs))

    per_run = []
    for run in runs:
        facts = [r for r in run["facts"] if r["spec"] in always]
        reqs = [r for r in run["requirements"] if r["spec"] in always]
        found = [r for r in facts if r["status"] == "found"]
        in_key = [r for r in facts if r["status"] in {"found", "missing"}]
        reqs_found = [r for r in reqs if r["status"] == "found"]
        reqs_in_key = [r for r in reqs if r["status"] in {"found", "missing"}]
        row = {
            "run": run["name"],
            "specs_scored": len(always),
            "requirements_in_key": len(reqs_in_key),
            "requirement_recall": (len(reqs_found) / len(reqs_in_key)
                                   if reqs_in_key else None),
            "method_right_of_found": (
                sum(_truthy(r.get("method_ok")) is True for r in reqs_found)
                / len(reqs_found) if reqs_found else None),
            "facts_in_key": len(in_key),
            "fact_recall": len(found) / len(in_key) if in_key else None,
        }
        for field in FIELDS:
            judged = [r for r in found if _truthy(r.get(field)) is not None]
            row[field] = (sum(_truthy(r[field]) is True for r in judged) / len(judged)
                          if judged else None)
        per_run.append(row)

    def spread(name: str) -> dict:
        values = [r[name] for r in per_run if r[name] is not None]
        if not values:
            return {"runs": 0}
        return {"runs": len(values), "low": min(values), "high": max(values),
                "mean": mean(values), "range": max(values) - min(values)}

    return {
        "runs": [run["name"] for run in runs],
        "documents": {
            "always_succeeded": always,
            "sometimes_succeeded": sometimes,
            "never_succeeded": sorted(
                {s for run in runs for s in run["specs"]} - set(always) - set(sometimes)),
            "note": ("'never' lists only specs absent from every run's requirements "
                     "file; a spec the runs were never asked for looks the same."),
        },
        "per_run": per_run,
        "spread_over_common_specs": {
            name: spread(name) for name in
            ("requirement_recall", "method_right_of_found", "fact_recall", *FIELDS)
        },
        "reading": ("Rates cover only the specs that succeeded in every run, so they "
                    "are comparable across runs. Document-level success is reported "
                    "on its own above."),
    }
