"""Resolve frozen source citations against the files distributed with the app."""

from pathlib import Path

import pytest


@pytest.fixture
def source_pdf_path():
    root = Path(__file__).resolve().parents[2]

    def resolve(relative_path: str) -> Path:
        if relative_path == "docs/Generated Customer Spec/CSP-EN-301.pdf":
            sample = root / "docs/samples/CSP-EN-301_demo_spec.pdf"
            assert sample.is_file(), "The distributed CSP-EN-301 source is missing."
            return sample
        return root / relative_path

    return resolve
