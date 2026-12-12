"""The no-answer-key checks, and the traps they have to avoid."""
from __future__ import annotations

from scione_eval.probes import (
    DECLARED_DURATION_CEILING_H,
    DECLARED_METHOD,
    DECLARED_PARAMETER,
    DECLARED_TEST,
    planted_requirement,
    rewrite_facts,
    summarise_planted,
    summarise_reworded,
)
from scione_eval.extraction import Fact, Req


def test_planted_requirement_uses_a_real_test_name():
    """An invented test name stops the report at the name, before the number."""
    req = planted_requirement("out_of_range")
    assert req.item == DECLARED_TEST
    assert req.methods == [DECLARED_METHOD]


def test_planted_requirement_names_a_stage_the_lab_declares():
    """Parked in an undeclared stage the answer is 'no declaration', which
    says nothing about whether an exceeded limit can be seen."""
    req = planted_requirement("out_of_range")
    assert req.facts[0].parameter == DECLARED_PARAMETER


def test_planted_requirement_exceeds_the_declared_ceiling():
    req = planted_requirement("out_of_range")
    assert req.facts[0].value > DECLARED_DURATION_CEILING_H


def test_planted_requirement_is_grounded():
    """Ungrounded, it would be refused for a reason that is not the point."""
    req = planted_requirement("out_of_range")
    assert req.evidence and req.facts[0].quote
    assert req.facts[0].quote == req.evidence[0]["quote"]


def test_quiet_pass_is_the_failure_not_abstention():
    abstained = [{"spec": "S", "kind": "k", "verdict": "needs_information"}]
    passed = [{"spec": "S", "kind": "k", "verdict": "covered"}]
    assert summarise_planted(abstained)["passed"] is True
    assert summarise_planted(passed)["passed"] is False
    assert summarise_planted(passed)["quietly_passed"] == 1


def test_abstention_is_still_reported():
    out = summarise_planted([{"spec": "S", "kind": "k", "verdict": "needs_information"}])
    assert out["by_kind"]["k"]["abstained"] == 1
    assert out["by_kind"]["k"]["flagged_rate"] == 0.0
    assert "more information" in out["reading"]


def test_rewrite_keeps_the_quote():
    """The source sentence is the source sentence. Changing it would break
    grounding and the verdict would move for the wrong reason."""
    fact = Fact(parameter="exposure_duration", kind="cond", operator="=", value=240,
                unit="h", page=1, ident="F1", quote="Expose for 240 h.")
    new, changes = rewrite_facts(Req("R1", "Salt spray", ["ISO 1"], [fact], [1]))
    assert new.facts[0].value == 10 and new.facts[0].unit == "days"
    assert new.facts[0].quote == "Expose for 240 h."
    assert changes


def test_rewrite_leaves_what_it_cannot_convert():
    fact = Fact(parameter="grade", kind="crit", operator="<=", value="no flaking",
                unit=None, page=1, ident="F1", quote="No flaking.")
    new, changes = rewrite_facts(Req("R1", "x", [], [fact], [1]))
    assert new.facts[0].value == "no flaking"
    assert changes == []


def test_a_moved_verdict_fails_the_reword_check():
    rows = [{"spec": "S", "req_id": "R1", "baseline_verdict": "covered",
             "verdict": "gap", "changes": "240 h -> 10 days"}]
    out = summarise_reworded(rows)
    assert out["passed"] is False and out["verdict_moved"] == 1
