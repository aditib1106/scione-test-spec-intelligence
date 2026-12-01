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


def test_a_claim_with_no_usable_number_does_not_crash():
    """A real extraction reports claims the answer key never does: an operator
    wanting a number with a value of None, or a list where one was not
    expected. Both used to raise InvalidOperation and stop an end-to-end run."""
    from scione_eval.extraction import Fact, Req
    from scione_eval.run_comparison import _claims

    facts = [
        Fact(parameter="duration", kind="cond", operator="=", value=None,
             unit="h", page=1, ident="F1", quote="Hold the specimen."),
        Fact(parameter="grade", kind="crit", operator="one_of", value=["a", "b"],
             unit=None, page=1, ident="F2", quote="Grade a or b."),
    ]
    claims = _claims(Req("R1", "t", ["M"], facts, [1]))
    assert [c["operator"] for c in claims] == ["text", "text"]
    assert claims[0]["text_value"] == "Hold the specimen."


def test_end_to_end_rows_score_against_the_key_requirement_id():
    """A reported requirement carries its own generated id. The verdict key is
    keyed by the answer key's ids, so scoring has to follow key_req_id."""
    from scione_eval.comparison import VerdictKey, score_rows

    key = VerdictKey({"CSP-EN-301-R1": {"reviewed": True, "verdict": "covered"}})
    rows = [{"req_id": "model_generated_7a3f", "key_req_id": "CSP-EN-301-R1",
             "verdict": "covered", "direction": "agree", "checks": []}]
    out = score_rows(rows, key)
    assert out["requirements_scored"] == 1
    assert out["requirements_unreviewed"] == 0
    assert out["agreement"]["right"] == 1


def test_a_requirement_never_reported_shows_in_the_verdict_mix():
    from scione_eval.comparison import VerdictKey, score_rows

    key = VerdictKey({"CSP-EN-301-R1": {"reviewed": True, "verdict": "covered"}})
    rows = [{"req_id": "CSP-EN-301-R1", "verdict": "not_reported",
             "direction": "not_reported", "checks": []}]
    out = score_rows(rows, key)
    assert out["verdict_mix"]["not_reported"] == 1
    assert sum(out["verdict_mix"].values()) == out["requirements_seen"]


def test_a_system_fact_keeps_the_parameter_the_system_chose():
    """The system's parameter_id is its answer and the thing under test.
    Mapping it through the answer key's vocabulary -- which maps the key's own
    wording, not registry names -- resolves nothing and marks every claim
    unresolved, which is what turned the first end-to-end run into noise."""
    from scione_eval.extraction import Fact, Req
    from scione_eval.run_comparison import _claims

    fact = Fact(parameter="duration", kind="cond", operator="=", value=240, unit="h",
                page=1, ident="c1", quote="Expose for 240 h.",
                registry_parameter="duration", stage="exposure", state="reviewed")
    claim = _claims(Req("R1", "Salt spray", ["ISO 1"], [fact], [1]))[0]
    assert claim["parameter_id"] == "duration"
    assert claim["stage"] == "exposure"
    assert claim["normalization_state"] == "reviewed"


def test_an_unresolved_system_fact_stays_unresolved():
    from scione_eval.extraction import Fact, Req
    from scione_eval.run_comparison import _claims

    fact = Fact(parameter="odd_thing", kind="cond", operator="=", value=1, unit="x",
                page=1, ident="c1", quote="Odd thing 1 x.",
                registry_parameter=None, stage=None, state="unresolved")
    claim = _claims(Req("R1", "t", [], [fact], [1]))[0]
    assert claim["parameter_id"] is None
    assert claim["normalization_state"] == "unresolved"


def test_an_answer_key_fact_is_still_mapped():
    """Key facts carry the key's wording and must go through the vocabulary."""
    from scione_eval.extraction import Fact, Req
    from scione_eval.run_comparison import _claims

    fact = Fact(parameter="exposure_duration", kind="cond", operator="=", value=240,
                unit="h", page=1, ident="c1", quote="Expose for 240 h.")
    claim = _claims(Req("R1", "Salt spray", ["ISO 1"], [fact], [1]))[0]
    assert claim["parameter_id"] == "duration"
    assert claim["normalization_state"] == "reviewed"
