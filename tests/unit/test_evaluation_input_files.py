"""Check the optional live runner's file selection without sending documents."""

import runpy
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


def test_live_selection_accepts_the_mixed_sample_folder_and_checks_ids(tmp_path):
    select = runpy.run_path(str(ROOT / "eval/run_extraction.py"))["selected_pdfs"]
    samples = ROOT / "docs/samples"
    assert select(samples, ["csp-en-301"]) == {
        "CSP-EN-301": samples / "CSP-EN-301_demo_spec.pdf"
    }
    with pytest.raises(SystemExit, match="Missing requested PDFs"):
        select(samples, ["CSP-EN-301", "CSP-EN-302"])
    for name in ("CSP-EN-301.pdf", "CSP-EN-301_other.pdf"):
        (tmp_path / name).touch()
    with pytest.raises(SystemExit, match="Multiple PDFs"):
        select(tmp_path, ["CSP-EN-301"])
