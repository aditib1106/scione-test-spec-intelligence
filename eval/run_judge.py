"""Run the judge over what the scorer could not settle.

The scorer must have run first: this reads its output rather than re-deciding
anything, which is what keeps the rules' verdicts final.

    py -m pip install -e .            # once, in the repo
    py eval/run_judge.py --results eval/results --key eval/answer_key_extraction_v3.json \
        --pages eval/pages --out eval/results

This calls the configured model provider, so it costs API calls and needs a
working `.env` (MODEL_PROVIDER plus that provider's key). It cannot run in an
environment without network access to the provider.

Calibration runs first, every time. If the judge does not clear the gate it
does not grade a single real referral, and the run exits saying so. That is
the agreed behaviour, not a failure of this script.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

from scione.config import ConfigurationError, Settings
from scione.providers.factory import create_configured_provider

from scione_eval.extraction import load_key
from scione_eval.judge import (
    JUDGE_PROMPT_VERSION,
    apply_verdicts,
    ask,
    calibrate,
    calibration_set,
    page_referrals,
    referrals_from_facts,
    summarise_judge,
)


def _read_csv(path: Path) -> list[dict]:
    if not path.exists():
        sys.exit(f"Not found: {path}\nRun `scione-eval extract` first; the judge only "
                 f"grades what the scorer left open.")
    # The CLI writes these with a BOM so Excel opens them cleanly, so they
    # have to be read back the same way. Read as plain utf-8 the BOM sticks to
    # the first column name and every lookup of it raises KeyError.
    with path.open(newline="", encoding="utf-8-sig") as handle:
        rows = list(csv.DictReader(handle))
    for row in rows:
        for field in ("value_ok", "unit_ok", "operator_ok", "page_ok", "method_ok"):
            if field in row:
                row[field] = {"True": True, "False": False, "": None}.get(row[field])
        if row.get("pred_page") in {"", None}:
            row["pred_page"] = None
    return rows


def _write_csv(path: Path, rows: list[dict]) -> None:
    if not rows:
        return
    columns: list[str] = []
    for row in rows:
        for key in row:
            if key not in columns:
                columns.append(key)
    with path.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns)
        writer.writeheader()
        writer.writerows(rows)


def _load_pages(folder: Path) -> dict[tuple[str, int], str]:
    """`page_<nnn>.txt`, pages separated by form feeds, as the ingestor emits."""
    pages: dict[tuple[str, int], str] = {}
    for path in sorted(folder.glob("page_*.txt")):
        spec = f"CSP-EN-{path.stem.split('_')[1]}"
        parts = [p.strip() for p in path.read_text(encoding="utf-8").split("\f")]
        for number, text in enumerate(parts, start=1):
            if text:
                pages[(spec, number)] = text
    return pages


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--results", type=Path, required=True,
                        help="folder holding extraction_facts.csv and extraction_requirements.csv")
    parser.add_argument("--key", type=Path, required=True)
    parser.add_argument("--pages", type=Path, default=None,
                        help="folder of page text; enables the page-citation check")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--limit", type=int, default=0,
                        help="grade at most this many referrals (0 = all); for a cheap trial run")
    parser.add_argument("--pause", type=float, default=0.5,
                        help="seconds to wait between calls. The provider rate-limits "
                             "a fast loop; a refused call is not a verdict.")
    parser.add_argument("--skip-calibration", action="store_true",
                        help=argparse.SUPPRESS)  # for tests only; never for a reported run
    args = parser.parse_args()

    args.out.mkdir(parents=True, exist_ok=True)
    facts = _read_csv(args.results / "extraction_facts.csv")
    reqs = _read_csv(args.results / "extraction_requirements.csv")
    key = load_key(args.key)

    try:
        provider = create_configured_provider(Settings())
    except ConfigurationError as exc:
        sys.exit(f"Provider not configured: {exc}\nSet MODEL_PROVIDER and that provider's "
                 f"key in .env, the same way the extraction run needs them.")

    print(f"judge {JUDGE_PROMPT_VERSION} on {provider.provider_name}/{provider.model_name}")

    cases = calibration_set(key)
    print(f"calibrating on {len(cases)} known answers "
          f"({sum(c.truth == 'different' for c in cases)} of them 'different')...")
    calibration = calibrate(provider, cases, pause=args.pause)
    (args.out / "judge_calibration.json").write_text(
        json.dumps(calibration.as_dict(), indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"  answered {calibration.answered} of {calibration.cases}; "
          f"overall {calibration.overall:.0%}, on 'different' {calibration.on_different:.0%} "
          f"-> {'INCONCLUSIVE' if calibration.inconclusive else 'PASS' if calibration.passed else 'FAIL'}")

    if not calibration.passed and not args.skip_calibration:
        summary = summarise_judge(facts, calibration)
        (args.out / "judge_summary.json").write_text(
            json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
        if calibration.inconclusive:
            print(f"\nOnly {calibration.answered} of {calibration.cases} calibration calls "
                  f"were answered; the rest were refused by the provider.\n"
                  "That is not a verdict on the judge. Re-run with a longer --pause, or "
                  "wait for the rate limit to clear.")
            return 3
        print("\nThe judge did not clear calibration, so it has not graded anything.\n"
              "Rule-only figures stand. See judge_calibration.json for which cases it "
              "got wrong.")
        return 2

    referrals = referrals_from_facts(facts)
    if args.pages:
        referrals += page_referrals(reqs, _load_pages(args.pages))
    if args.limit:
        referrals = referrals[: args.limit]

    kinds: dict[str, int] = {}
    for referral in referrals:
        kinds[referral.kind] = kinds.get(referral.kind, 0) + 1
    print(f"\n{len(referrals)} referrals the rules could not settle: "
          + ", ".join(f"{n} {k}" for k, n in sorted(kinds.items())))

    verdicts = []
    for index, referral in enumerate(referrals, start=1):
        verdicts.append(ask(provider, referral, pause=args.pause))
        if index % 10 == 0 or index == len(referrals):
            print(f"  {index}/{len(referrals)}")

    applied = apply_verdicts(facts, verdicts)
    summary = summarise_judge(facts, calibration)
    summary["referrals"] = {"total": len(referrals), "by_kind": kinds, **applied}
    summary["page_check"] = {
        verdict: sum(v.verdict == verdict for v in verdicts if v.kind == "page")
        for verdict in ("present", "absent", "unclear", "error")}
    summary["judge"] = {"version": JUDGE_PROMPT_VERSION,
                        "provider": provider.provider_name, "model": provider.model_name}

    _write_csv(args.out / "judge_verdicts.csv",
               [{"ref_id": v.ref_id, "kind": v.kind, "verdict": v.verdict,
                 "reason": v.reason, "error": v.error} for v in verdicts])
    _write_csv(args.out / "extraction_facts_judged.csv", facts)
    (args.out / "judge_summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    print("\n" + json.dumps(summary, indent=2, ensure_ascii=False)[:2000])

    if applied["rule_overrule_attempts"]:
        print(f"\nWARNING: {applied['rule_overrule_attempts']} judge verdicts landed on rows "
              f"the rules had settled and were discarded. Referral selection is wrong.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
