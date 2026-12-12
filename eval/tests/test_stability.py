"""Comparing runs must put every run on the same denominator."""
import csv
from pathlib import Path

import pytest

from scione_eval.stability import compare


def _write(folder: Path, specs: list[str], found: int, of: int) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    reqs, facts = [], []
    for spec in specs:
        reqs.append({"spec": spec, "req": f"{spec}-R1", "status": "found",
                     "method_ok": "True"})
        for index in range(of):
            status = "found" if index < found else "missing"
            row = {"spec": spec, "req": f"{spec}-R1", "fact": f"{spec}-F{index}",
                   "status": status}
            if status == "found":
                row.update({"value_ok": "True", "unit_ok": "True",
                            "operator_ok": "True", "page_ok": "True"})
            facts.append(row)
    for name, rows in (("extraction_requirements.csv", reqs),
                       ("extraction_facts.csv", facts)):
        columns: list[str] = []
        for row in rows:
            columns += [c for c in row if c not in columns]
        with (folder / name).open("w", newline="", encoding="utf-8-sig") as handle:
            writer = csv.DictWriter(handle, fieldnames=columns)
            writer.writeheader()
            writer.writerows(rows)


def test_a_spec_missing_from_one_run_is_excluded_from_the_rates(tmp_path):
    """Otherwise the difference between runs is partly a different denominator."""
    _write(tmp_path / "run1", ["A", "B", "C"], found=2, of=4)
    _write(tmp_path / "run2", ["A", "B"], found=1, of=4)
    result = compare([tmp_path / "run1", tmp_path / "run2"])

    assert result["documents"]["always_succeeded"] == ["A", "B"]
    assert result["documents"]["sometimes_succeeded"] == ["C"]
    # Both runs are scored over A and B only: 8 key facts each.
    assert [row["facts_in_key"] for row in result["per_run"]] == [8, 8]
    assert [row["fact_recall"] for row in result["per_run"]] == [0.5, 0.25]
    spread = result["spread_over_common_specs"]["fact_recall"]
    assert (spread["low"], spread["high"], spread["range"]) == (0.25, 0.5, 0.25)


def test_one_run_is_not_a_comparison(tmp_path):
    _write(tmp_path / "only", ["A"], found=1, of=2)
    with pytest.raises(ValueError, match="at least two"):
        compare([tmp_path / "only"])
