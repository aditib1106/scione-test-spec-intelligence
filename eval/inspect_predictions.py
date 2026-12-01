"""What did the extraction step actually say about its own claims?

Offline, no model calls. Reads a folder of extraction output and counts how
each claim arrived: did the system resolve it to a registry parameter, or did
it hand it over unresolved? A comparison can only compare resolved claims, so
this number bounds everything the comparison step can possibly do, and it is
the system's own verdict on its own output rather than anything this harness
decided.

    py eval\\inspect_predictions.py --pred eval\\predictions-sail2
"""
from __future__ import annotations

import argparse
import collections
import json
from pathlib import Path

SIDECARS = ("run", "failure")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--pred", type=Path, required=True)
    args = ap.parse_args()

    files = sorted(f for f in args.pred.glob("*.json")
                   if not any(f.name.endswith(f".{k}.json") for k in SIDECARS))
    states: collections.Counter = collections.Counter()
    with_parameter = without_parameter = 0
    with_raw_text = 0
    total = 0
    per_spec: dict[str, dict] = {}
    unresolved_labels: collections.Counter = collections.Counter()

    for path in files:
        doc = json.loads(path.read_text(encoding="utf-8"))
        spec = path.stem
        counts = {"claims": 0, "resolved": 0}
        for req in doc.get("requirements", []):
            for claim in req.get("atomic_claims", []):
                total += 1
                counts["claims"] += 1
                state = claim.get("normalization_state") or "(absent)"
                states[state] += 1
                if claim.get("parameter_id"):
                    with_parameter += 1
                else:
                    without_parameter += 1
                    unresolved_labels[claim.get("label") or "(no label)"] += 1
                if claim.get("raw_text"):
                    with_raw_text += 1
                if state == "reviewed" and claim.get("parameter_id"):
                    counts["resolved"] += 1
        per_spec[spec] = counts

    print(f"{len(files)} extraction files, {total} claims\n")
    print("normalization_state, as the system reported it:")
    for state, n in states.most_common():
        print(f"  {state:14} {n:5}  {n / total:5.1%}")
    print(f"\nclaims with a registry parameter_id: {with_parameter} ({with_parameter/total:.1%})")
    print(f"claims with none:                    {without_parameter} ({without_parameter/total:.1%})")
    print(f"claims carrying raw_text:            {with_raw_text} ({with_raw_text/total:.1%})")
    print("\nper spec (resolved = reviewed and has a parameter_id):")
    for spec, counts in sorted(per_spec.items()):
        print(f"  {spec:28} {counts['resolved']:4} of {counts['claims']:4}")
    print("\nmost common labels the system could not resolve:")
    for label, n in unresolved_labels.most_common(15):
        print(f"  {n:4}  {label}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
