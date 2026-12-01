import copy
from pathlib import Path

from scione_eval.extraction import Req, Fact, load_key, score_all, method_ok

KEY = Path(__file__).parent / "fixtures" / "answer_key.json"


def test_key_echo_scores_perfect():
    key = load_key(KEY)
    summary, _ = score_all(key, copy.deepcopy(key))
    assert summary["requirements"]["recall"] == 1.0
    assert summary["overall_fact_correct"]["found_and_right"]["rate"] == 1.0


def test_wrong_value_and_dropped_fact_are_counted():
    key = load_key(KEY)
    pred = copy.deepcopy(key)
    spec = next(iter(pred))
    f = pred[spec][0].facts
    dropped = f.pop()
    victim = next(x for x in f if isinstance(x.value, (int, float)))
    victim.value = victim.value + 5
    summary, _ = score_all(key, pred)
    assert summary["facts"]["false_negatives"] == 1
    assert summary["facts"]["value_right_of_found"]["right"] == summary["facts"]["value_right_of_found"]["of"] - 1


def test_unit_conversion_is_not_an_error():
    key = {"S": [Req("r", "Cross-cut adhesion", ["ISO 60038:2021"],
                     [Fact("dwell", "cond", "=", 2, "h", 1, "f1")])]}
    pred = {"S": [Req("p", "Cross cut adhesion", ["ISO 60038"],
                      [Fact("dwell", "cond", "=", 120, "min", 1, "c1")])]}
    s, _ = score_all(key, pred)
    assert s["facts"]["value_right_of_found"]["rate"] == 1.0
    assert s["facts"]["unit_right_of_found"]["rate"] == 1.0


def test_either_listed_method_is_accepted():
    assert method_ok(["ISO 60357:2021"], ["ASTM E1353-17", "ISO 60357:2021"])
    assert method_ok(["ASTM E1353-17"], ["ASTM E1353-17", "ISO 60357:2021"])
    assert not method_ok(["ASTM D1037-20"], ["ASTM E1353-17", "ISO 60357:2021"])


def test_missing_spec_is_listed_not_scored_zero():
    key = load_key(KEY)
    only = {k: v for k, v in list(key.items())[:1]}
    summary, _ = score_all(key, only)
    assert len(summary["specs_without_prediction"]) == len(key) - 1


def test_run_metadata_beside_an_extraction_is_not_read_as_a_prediction(tmp_path):
    """`<SPEC>.run.json` records the model, not requirements. Skip it."""
    import json

    from scione_eval.extraction import load_predictions

    (tmp_path / "CSP-EN-301.json").write_text(json.dumps({
        "schema_version": "0.1", "document": {"identifier": "CSP-EN-301"},
        "requirements": [{
            "id": "req_001", "original_test_name": "Cross-cut adhesion",
            "requested_methods": [{"code": "ISO 60038:2021"}],
            "evidence": [{"page": 2, "quote": "x"}], "atomic_claims": [],
        }],
    }))
    # Its "requirements" is a count, which used to be fed in as a list.
    (tmp_path / "CSP-EN-301.run.json").write_text(json.dumps(
        {"spec_id": "CSP-EN-301", "requirements": 4, "model": "gemini"}))

    loaded = load_predictions(tmp_path)
    assert list(loaded) == ["CSP-EN-301"]
    assert len(loaded["CSP-EN-301"]) == 1


def test_a_file_that_is_not_an_extraction_says_so(tmp_path):
    import json

    import pytest

    from scione_eval.extraction import load_predictions

    (tmp_path / "CSP-EN-302.json").write_text(json.dumps({"requirements": 7}))
    with pytest.raises(ValueError, match="no list of requirements"):
        load_predictions(tmp_path)


def test_a_failure_sidecar_is_not_read_as_a_prediction(tmp_path):
    """A failed document writes <SPEC>.failure.json beside the predictions."""
    import json

    from scione_eval.extraction import load_predictions

    (tmp_path / "CSP-EN-301.json").write_text(json.dumps({
        "schema_version": "0.1", "document": {"identifier": "CSP-EN-301"},
        "requirements": [{
            "id": "req_001", "original_test_name": "Cross-cut adhesion",
            "requested_methods": [{"code": "ISO 60038:2021"}],
            "evidence": [{"page": 2, "quote": "x"}], "atomic_claims": [],
        }],
    }))
    (tmp_path / "CSP-EN-302.failure.json").write_text(json.dumps(
        {"spec_id": "CSP-EN-302", "error": "provider said no",
         "validation_errors": [{"field": "page", "problem": "nope"}]}))
    assert list(load_predictions(tmp_path)) == ["CSP-EN-301"]


def test_a_folder_of_nothing_but_failures_says_so(tmp_path):
    import json

    import pytest

    from scione_eval.extraction import load_predictions

    (tmp_path / "CSP-EN-301.failure.json").write_text(json.dumps({"error": "x"}))
    with pytest.raises(ValueError, match="Every document failed to extract"):
        load_predictions(tmp_path)
