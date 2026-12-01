"""The comparison scorer's own arithmetic, with no product import needed."""
from scione_eval.comparison import VerdictKey, direction, score_rows


def _rows():
    return [
        {"req_id": "A", "verdict": "covered", "checks":
            [{"status": "supported"}, {"status": "supported"}]},
        {"req_id": "B", "verdict": "gap", "checks": [{"status": "gap"}]},
        {"req_id": "C", "verdict": "needs_information", "checks": [{"status": "unknown"}]},
        {"req_id": "D", "verdict": "covered", "checks": [{"status": "supported"}]},
    ]


def _key(**verdicts):
    return VerdictKey({k: {"req_id": k, "verdict": v, "reviewed": True}
                       for k, v in verdicts.items()})


def test_false_supported_is_separated_from_false_gap():
    assert direction("covered", "gap") == "false_supported"
    assert direction("gap", "covered") == "false_gap"
    assert direction("needs_information", "covered") == "abstained"
    assert direction("gap", "gap") == "agree"


def test_unreviewed_rows_are_not_scored_as_agreement():
    rows = _rows()
    for r in rows:
        r["direction"] = direction(r["verdict"], None)
    s = score_rows(rows, VerdictKey({}))
    assert s["requirements_scored"] == 0
    assert s["requirements_unreviewed"] == 4
    assert s["agreement"]["rate"] is None


def test_review_burden_counts_every_row_key_or_not():
    rows = _rows()
    key = _key(A="covered", B="gap")
    for r in rows:
        r["direction"] = direction(r["verdict"], key.expected(r["req_id"]))
    s = score_rows(rows, key)
    # 5 checks in total: 3 supported, 1 gap, 1 unknown -> 2 flagged.
    assert s["review_burden"] == {"checks": 5, "flagged_for_a_human": 2,
                                  "rate": 2 / 5, "asserted_without_review": 3}
    assert s["requirements_scored"] == 2
    assert s["agreement"]["rate"] == 1.0


def test_a_dangerous_error_is_reported_on_its_own():
    rows = _rows()
    key = _key(A="gap")           # system said covered, a human says gap
    for r in rows:
        r["direction"] = direction(r["verdict"], key.expected(r["req_id"]))
    s = score_rows(rows, key)
    assert s["error_directions"]["false_supported"] == 1
    assert s["error_directions"]["false_gap"] == 0
    assert s["agreement"]["rate"] == 0.0


def test_verdict_comes_from_the_claim_counts_not_the_typed_limit_field():
    """A method listed in-house is only 'covered' once every claim is met."""
    from types import SimpleNamespace

    import pytest

    # This is the one test that needs the product package, because verdict_of
    # follows the report's own statuses. Everything else here is arithmetic and
    # runs without it, so skip rather than fail where the product is absent.
    pytest.importorskip("scione", reason="the product package is not installed")
    from scione_eval.run_comparison import verdict_of

    line = SimpleNamespace(status="in_house", operation_assessment="unknown")
    met = SimpleNamespace(supported_count=3, gap_count=0, unknown_count=0)
    unmet = SimpleNamespace(supported_count=1, gap_count=0, unknown_count=2)
    broken = SimpleNamespace(supported_count=1, gap_count=1, unknown_count=0)
    assert verdict_of(line, met) == "covered"
    assert verdict_of(line, unmet) == "needs_information"
    assert verdict_of(line, broken) == "gap"
    # A gap on method identity never depends on the claim counts.
    assert verdict_of(SimpleNamespace(status="test_gap", operation_assessment="unknown"),
                      met) == "gap"
