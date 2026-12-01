from pathlib import Path

import pytest

from scione_eval.extraction import load_key

KEY = Path(__file__).parent / "fixtures" / "answer_key.json"


@pytest.fixture(scope="session")
def answer_key():
    return load_key(KEY)
