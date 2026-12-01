"""scione-eval extract --key KEY.json --pred DIR_OR_FILE --out OUTDIR"""
from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

from .extraction import load_key, load_predictions, score_all


def _write_csv(path: Path, rows: list[dict]) -> None:
    cols: list[str] = []
    for r in rows:
        cols += [c for c in r if c not in cols]
    with path.open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=cols)
        w.writeheader()
        w.writerows(rows)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="scione-eval")
    sub = ap.add_subparsers(dest="cmd", required=True)
    ex = sub.add_parser("extract", help="score extraction output against the answer key")
    ex.add_argument("--key", required=True)
    ex.add_argument("--pred", required=True)
    ex.add_argument("--out", required=True)
    cm = sub.add_parser("compare", help="run the product's gap report and score the verdicts")
    cm.add_argument("--key", required=True)
    cm.add_argument("--verdict-key", default=None)
    cm.add_argument("--pages", default=None,
                    help="folder of page_<nnn>.txt files from the specification PDFs")
    cm.add_argument("--pred", default=None,
                    help="folder of real extraction output. Without it the requirements "
                         "come from the answer key, which isolates the comparison; with "
                         "it you get the end-to-end number, real reading feeding real "
                         "checking.")
    cm.add_argument("--out", required=True)
    cv = sub.add_parser("coverage", help="can the product's registry express the key at all?")
    cv.add_argument("--key", required=True)
    cv.add_argument("--out", required=True)
    pr = sub.add_parser("probe", help="checks that need no answer key: plant a gap, reword a value")
    pr.add_argument("--key", required=True)
    pr.add_argument("--pages", default=None)
    pr.add_argument("--out", required=True)
    st = sub.add_parser("stability", help="compare several runs of the same documents")
    st.add_argument("--runs", required=True, nargs="+",
                    help="two or more result folders from `extract`")
    st.add_argument("--out", required=True)

    a = ap.parse_args(argv)
    if a.cmd == "compare":
        from .run_comparison import run as run_comparison
        summary, rows = run_comparison(a.key, a.verdict_key, pages_dir=a.pages,
                                       predictions=a.pred)
        out = Path(a.out)
        out.mkdir(parents=True, exist_ok=True)
        (out / "comparison_summary.json").write_text(
            json.dumps(summary, indent=2, ensure_ascii=False))
        _write_csv(out / "comparison_requirements.csv",
                   [{k: v for k, v in r.items() if k != "checks"} for r in rows])
        _write_csv(out / "comparison_checks.csv",
                   [{"spec": r["spec"], "req_id": r["req_id"], **c}
                    for r in rows for c in r["checks"]])
        print(json.dumps(summary, indent=2, ensure_ascii=False))
        return 0
    if a.cmd == "probe":
        from .probes import summarise_planted, summarise_reworded
        from .run_comparison import run_probes
        planted, reworded = run_probes(a.key, pages_dir=a.pages)
        summary = {"planted_gap": summarise_planted(planted),
                   "reworded": summarise_reworded(reworded)}
        out = Path(a.out)
        out.mkdir(parents=True, exist_ok=True)
        (out / "probe_summary.json").write_text(
            json.dumps(summary, indent=2, ensure_ascii=False))
        _write_csv(out / "probe_planted.csv", planted)
        _write_csv(out / "probe_reworded.csv", reworded)
        print(json.dumps(summary, indent=2, ensure_ascii=False))
        return 0
    if a.cmd == "stability":
        from .stability import compare
        summary = compare(a.runs)
        out = Path(a.out)
        out.mkdir(parents=True, exist_ok=True)
        (out / "stability_summary.json").write_text(
            json.dumps(summary, indent=2, ensure_ascii=False))
        _write_csv(out / "stability_per_run.csv", summary["per_run"])
        print(json.dumps(summary, indent=2, ensure_ascii=False))
        return 0
    if a.cmd == "coverage":
        from .registry_coverage import classify
        summary, rows = classify(a.key)
        out = Path(a.out)
        out.mkdir(parents=True, exist_ok=True)
        (out / "registry_coverage_summary.json").write_text(
            json.dumps(summary, indent=2, ensure_ascii=False))
        _write_csv(out / "registry_coverage_facts.csv", rows)
        print(json.dumps(summary, indent=2, ensure_ascii=False))
        return 0

    key, preds = load_key(a.key), load_predictions(a.pred)
    summary, results = score_all(key, preds)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "extraction_summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False))
    _write_csv(out / "extraction_requirements.csv", [r for x in results for r in x.req_rows])
    _write_csv(out / "extraction_facts.csv", [r for x in results for r in x.fact_rows])
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
