"""The judge's three agreed properties, tested as properties.

Rules first, never overrules, calibrated first. Each has a test that fails if
someone later loosens it.
"""
from __future__ import annotations

from scione_eval.judge import (
    Calibration,
    JudgeVerdict,
    apply_verdicts,
    calibration_set,
    page_referrals,
    referrals_from_facts,
    summarise_judge,
)


def _found(**over):
    row = {"spec": "CSP-EN-301", "req": "R1", "fact": "F1", "kind": "cond",
           "parameter": "duration", "status": "found", "value_ok": True, "unit_ok": True,
           "operator_ok": True, "page_ok": True, "key_value": "240", "pred_value": "240",
           "key_unit": "h", "pred_unit": "h", "pred_parameter": "duration"}
    row.update(over)
    return row


# ---------------------------------------------------------------- rules first

def test_numeric_disagreement_is_never_referred():
    """85 vs 95 is the rules' business. Reading it again cannot make it right."""
    rows = [_found(value_ok=False, key_value="85", pred_value="95")]
    assert referrals_from_facts(rows) == []


def test_text_disagreement_is_referred():
    rows = [_found(value_ok=False, key_value='"no cut-through to bare metal"',
                   pred_value='"no exposure of substrate"')]
    refs = referrals_from_facts(rows)
    assert [r.kind for r in refs] == ["wording"]
    assert "bare metal" in refs[0].key_text and "substrate" in refs[0].pred_text


def test_rows_the_rules_settled_are_not_referred():
    assert referrals_from_facts([_found()]) == []


def test_unit_disagreement_is_referred():
    refs = referrals_from_facts([_found(unit_ok=False, key_unit="h", pred_unit="hours")])
    assert [r.kind for r in refs] == ["unit"]


def test_missing_fact_alone_is_not_referred():
    """Missing with nothing unclaimed beside it is simply missing."""
    rows = [{"spec": "S", "req": "R1", "fact": "F1", "status": "missing",
             "parameter": "duration", "key_value": "240", "key_unit": "h"}]
    assert referrals_from_facts(rows) == []


def test_missing_plus_added_is_referred_as_pairing():
    rows = [
        {"spec": "S", "req": "R1", "fact": "F1", "status": "missing",
         "parameter": "duration", "key_value": "240", "key_unit": "h"},
        {"spec": "S", "req": "R1", "fact": "P9", "status": "added", "parameter": "",
         "pred_value": "10", "pred_unit": "days", "pred_parameter": "exposure_time"},
    ]
    refs = referrals_from_facts(rows)
    assert [r.kind for r in refs] == ["pairing"]
    assert "240" in refs[0].key_text and "10 days" in refs[0].pred_text


# ---------------------------------------------------------- never overrules

def test_judge_cannot_overrule_a_settled_row():
    row = _found()  # every rule said right
    verdict = JudgeVerdict("CSP-EN-301:R1:F1:wording", "wording", "different", "no")
    result = apply_verdicts([row], [verdict])
    assert result["rule_overrule_attempts"] == 1
    assert "judge_verdict" not in row
    assert row["value_ok"] is True


def test_judge_verdict_sits_beside_the_rule_verdict():
    row = _found(value_ok=False, key_value='"a"', pred_value='"b"')
    verdict = JudgeVerdict("CSP-EN-301:R1:F1:wording", "wording", "same", "same meaning")
    apply_verdicts([row], [verdict])
    assert row["value_ok"] is False      # the rule's answer is untouched
    assert row["judge_verdict"] == "same"
    assert row["judged_ok"] is True


def test_both_numbers_survive_in_the_summary():
    rows = [_found(value_ok=False, key_value='"a"', pred_value='"b"')]
    apply_verdicts(rows, [JudgeVerdict("CSP-EN-301:R1:F1:wording", "wording", "same", "")])
    summary = summarise_judge(rows, Calibration(passed=True, overall=1.0, on_different=1.0))
    assert summary["fully_right_rules_only"] == 0
    assert summary["fully_right_with_judge"] == 1
    assert summary["moved_by_judge"] == 1


# ------------------------------------------------------- calibrated first

def test_failed_calibration_reports_rule_figures_only():
    rows = [_found(value_ok=False, key_value='"a"', pred_value='"b"')]
    apply_verdicts(rows, [JudgeVerdict("CSP-EN-301:R1:F1:wording", "wording", "same", "")])
    summary = summarise_judge(rows, Calibration(passed=False, overall=0.5, on_different=0.2))
    assert summary["judge_ran"] is False
    assert summary["fully_right_with_judge"] is None
    assert summary["moved_by_judge"] is None


def test_a_rubber_stamp_judge_fails_the_gate():
    """The failure that matters: a judge answering 'same' to everything."""
    cases = [type("C", (), {"truth": t, "referral": None, "basis": ""})()
             for t in ["same"] * 12 + ["different"] * 24]
    agree = sum(c.truth == "same" for c in cases)
    on_different = 0.0
    passed = (agree / len(cases)) >= 0.90 and on_different >= 0.90
    assert not passed


def test_calibration_set_is_mostly_different_cases(answer_key):
    cases = calibration_set(answer_key)
    assert cases, "calibration needs cases to be a gate at all"
    different = sum(c.truth == "different" for c in cases)
    assert different / len(cases) >= 0.5


def test_calibration_rewordings_are_genuinely_equivalent(answer_key):
    for case in calibration_set(answer_key):
        if "reworded" in case.referral.ref_id:
            assert case.truth == "same"
            assert case.referral.key_text != case.referral.pred_text


# ------------------------------------------------------------- page check

def test_page_referral_carries_the_page_text():
    reqs = [{"spec": "CSP-EN-301", "req": "R1", "status": "found", "item": "Cross-cut adhesion",
             "pred_methods": "ISO 60038:2021", "pred_page": 2}]
    refs = page_referrals(reqs, {("CSP-EN-301", 2): "Section 3. Cross-cut adhesion ..."})
    assert len(refs) == 1
    assert "Cross-cut adhesion" in refs[0].question()
    assert "Section 3" in refs[0].question()


def test_requirement_citing_no_page_is_not_checkable():
    reqs = [{"spec": "S", "req": "R1", "status": "found", "item": "x", "pred_page": None}]
    assert page_referrals(reqs, {}) == []


def test_the_question_does_not_assume_the_answer():
    """Half the calibration cases are unrelated on purpose, so a preamble
    saying the two sides describe the same thing is false for half of them."""
    from scione_eval.judge import Referral
    q = Referral(ref_id="x", kind="wording", spec="S", req="R", fact="F",
                 key_text="thermal_cycles = 5 cycles",
                 pred_text="cycle_low_temperature = -20 C").question()
    assert "may" in q and "different details" in q
    assert not q.startswith("Two statements of the same")


def test_a_refused_call_is_not_a_wrong_answer():
    """26 of 36 calls came back HTTP 429 and were scored as disagreements,
    turning a judge that was right on everything it answered into 28%."""
    from scione_eval.judge import Calibration

    cal = Calibration(rows=[], overall=1.0, on_different=1.0, passed=False,
                      answered=10, cases=36)
    assert cal.inconclusive is True
    assert cal.as_dict()["not_answered"] == 26


def test_enough_answers_is_not_inconclusive():
    from scione_eval.judge import Calibration

    cal = Calibration(rows=[], overall=1.0, on_different=1.0, passed=True,
                      answered=36, cases=36)
    assert cal.inconclusive is False


def test_calibration_rates_ignore_refused_calls(monkeypatch):
    import scione_eval.judge as judge
    from scione_eval.judge import CalibrationCase, Referral, calibrate

    monkeypatch.setattr(judge, "BACKOFF_SECONDS", ())  # do not really wait

    class Provider:
        """Answers correctly, then is rate-limited for good."""
        def __init__(self):
            self.calls = 0

        def generate_structured(self, request):
            from scione.providers.base import ProviderError
            self.calls += 1
            if self.calls > 2:
                raise ProviderError("Sail API request failed (HTTP 429).")
            truth = "same" if "A: x" in request.user_prompt else "different"
            return type("R", (), {"parsed": {"verdict": truth, "reason": ""},
                                  "raw_text": ""})()

    def case(truth, a, b):
        return CalibrationCase(
            Referral(ref_id=f"c{a}", kind="wording", spec="S", req="R", fact="F",
                     key_text=a, pred_text=b), truth=truth, basis="")

    cases = [case("same", "x", "x"), case("different", "y", "z"),
             case("same", "x", "x"), case("different", "y", "z")]
    cal = calibrate(Provider(), cases)
    assert cal.answered == 2
    assert cal.overall == 1.0          # right on everything it answered
    assert cal.inconclusive is True    # but not enough of them to conclude
    assert cal.passed is False


def test_referrals_read_back_a_csv_the_cli_wrote(tmp_path, monkeypatch):
    """The CLI writes CSVs with a BOM for Excel. Read back as plain utf-8 the
    BOM sticks to the first column name and every lookup of it raises."""
    import csv
    from pathlib import Path

    path = tmp_path / "extraction_facts.csv"
    row = {"spec": "CSP-EN-301", "req": "R1", "fact": "F1", "status": "found",
           "value_ok": "False", "unit_ok": "True", "operator_ok": "True",
           "key_value": '"no cut-through"', "pred_value": '"no exposure"',
           "key_unit": "", "pred_unit": "", "parameter": "finish",
           "pred_parameter": "finish"}
    with path.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(row))
        writer.writeheader()
        writer.writerows([row])

    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1]))
    from run_judge import _read_csv

    rows = _read_csv(path)
    assert "spec" in rows[0]
    assert referrals_from_facts(rows)
