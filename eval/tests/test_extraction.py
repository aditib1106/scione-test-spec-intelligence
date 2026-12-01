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
