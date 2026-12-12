"""The judge: a model that settles only what the scorer's rules could not.

The evaluation framework agreed with SciOne (Evaluation Framework, slides 7,
10 and 11) fixes three properties, and this module is built so that breaking
any of them takes a code change rather than a configuration mistake:

  Rules first.      A referral is created ONLY from a scorer row the rules
                    left unsettled. `referrals_from_facts` reads the scorer's
                    own output; it cannot invent work.

  Never overrules.  `apply_verdicts` refuses to touch a row whose rule verdict
                    is settled. A judge verdict on a settled row is dropped and
                    counted as a protocol violation, not silently applied.

  Calibrated first. `calibrate` grades items whose answer we already know. If
                    the judge does not clear the gate it does not run at all,
                    and the evaluation reports rule-only numbers.

Both verdicts are retained side by side on every row, so a reader can see
where the rule and the judge split, and recompute either number alone.

This module calls a model provider and therefore cannot run in an environment
without network access to one. `eval/run_judge.py` is the runner.
"""
from __future__ import annotations

import json
import random
import re
from dataclasses import asdict, dataclass, field
from typing import Any, Literal

# ---------------------------------------------------------------- referrals

#: Why a row reached the judge. Each kind states what the rules could not do.
ReferralKind = Literal["wording", "unit", "pairing", "page"]

#: Rule outcomes that are FINAL. A row carrying one of these never reaches the
#: judge, and a judge verdict against one is discarded by `apply_verdicts`.
SETTLED = ("rule_right", "rule_wrong_numeric", "rule_absent")


@dataclass
class Referral:
    """One question the rules could not settle, with the answer key alongside."""

    ref_id: str
    kind: ReferralKind
    spec: str
    req: str
    fact: str
    #: What the hand-written answer key says. Empty for `page`, which needs none.
    key_text: str = ""
    #: What the system produced.
    pred_text: str = ""
    #: Page text, for `page` referrals only.
    page_text: str = ""
    page: int | None = None
    parameter: str = ""

    def question(self) -> str:
        if self.kind == "page":
            return (
                f"The report cites page {self.page} for this requirement:\n"
                f"  {self.pred_text}\n\n"
                f"Page {self.page} reads:\n---\n{self.page_text}\n---\n\n"
                "Is that requirement actually stated on this page?"
            )
        # The framing must not assume an answer. An earlier version opened
        # "Two statements of the same requirement detail", which tells the
        # reader they match and then asks whether they match. Half the cases
        # here are deliberately unrelated, so that preamble was false for half
        # of them and the verdicts came back near-random.
        return (
            "Compare two statements taken from a test specification. They may "
            "describe the same detail or different details.\n\n"
            f"  A: {self.key_text}\n"
            f"  B: {self.pred_text}\n\n"
            "Do A and B state the same requirement detail? Answer 'same' only "
            "if a test engineer would treat them as one and the same "
            "requirement."
        )


# A value is numeric when the rules can compare it arithmetically. Numeric
# disagreements are the rules' own business and are never referred: 85 vs 95
# is wrong, and no amount of reading makes it right.
_NUMERIC = re.compile(r"^\s*\[?\s*-?\d+(\.\d+)?")


def _is_numeric(raw: str) -> bool:
    return bool(_NUMERIC.match(raw or ""))


def referrals_from_facts(fact_rows: list[dict]) -> list[Referral]:
    """Select the scorer rows the rules could not settle.

    wording  a paired fact whose values disagree and where at least one side is
             free text: the rules compare text by word overlap, which is blunt.
    unit     a paired fact whose units disagree and do not resolve to a common
             base, so the rules cannot tell a different quantity from a
             different spelling of the same one.
    pairing  a key fact reported missing while an unclaimed system fact sits in
             the same requirement. The rules could not pair them; they may be
             the same fact worded differently.
    """
    out: list[Referral] = []
    by_req: dict[tuple[str, str], list[dict]] = {}
    for row in fact_rows:
        by_req.setdefault((row["spec"], row["req"]), []).append(row)

    for (spec, req), rows in by_req.items():
        for row in rows:
            if row.get("status") != "found":
                continue
            kv, pv = row.get("key_value", ""), row.get("pred_value", "")
            if row.get("value_ok") is False and not (_is_numeric(kv) and _is_numeric(pv)):
                out.append(Referral(
                    ref_id=f"{spec}:{req}:{row['fact']}:wording", kind="wording",
                    spec=spec, req=req, fact=row["fact"], parameter=row.get("parameter", ""),
                    key_text=f"{row.get('parameter','')} = {kv} {row.get('key_unit') or ''}".strip(),
                    pred_text=f"{row.get('pred_parameter','')} = {pv} "
                              f"{row.get('pred_unit') or ''}".strip()))
            elif row.get("unit_ok") is False:
                out.append(Referral(
                    ref_id=f"{spec}:{req}:{row['fact']}:unit", kind="unit",
                    spec=spec, req=req, fact=row["fact"], parameter=row.get("parameter", ""),
                    key_text=f"{kv} {row.get('key_unit') or '(no unit)'}",
                    pred_text=f"{pv} {row.get('pred_unit') or '(no unit)'}"))

        missing = [r for r in rows if r.get("status") == "missing"]
        added = [r for r in rows if r.get("status") == "added"]
        # Only ask where an answer is possible: a missing fact with nothing
        # unclaimed beside it is simply missing, and the rules settled that.
        for m in missing:
            for a in added:
                out.append(Referral(
                    ref_id=f"{spec}:{req}:{m['fact']}:pairing:{a['fact']}", kind="pairing",
                    spec=spec, req=req, fact=m["fact"], parameter=m.get("parameter", ""),
                    key_text=f"{m.get('parameter','')} = {m.get('key_value','')} "
                             f"{m.get('key_unit') or ''}".strip(),
                    pred_text=f"{a.get('pred_parameter','')} = {a.get('pred_value','')} "
                              f"{a.get('pred_unit') or ''}".strip()))
    return out


def page_referrals(req_rows: list[dict], pages: dict[tuple[str, int], str]) -> list[Referral]:
    """Slide 10's second job: is the requirement on the page the report cites?

    This needs no answer key, so it runs on every spec, including ones nobody
    has written a key for.
    """
    out: list[Referral] = []
    for row in req_rows:
        if row.get("status") not in {"found", "added"}:
            continue
        page = row.get("pred_page")
        if page is None:
            continue
        text = pages.get((row["spec"], int(page)))
        if not text:
            continue
        out.append(Referral(
            ref_id=f"{row['spec']}:{row['req']}:page", kind="page",
            spec=row["spec"], req=row["req"], fact="", page=int(page), page_text=text,
            pred_text=f"{row.get('item','')} by method {row.get('pred_methods','')}".strip()))
    return out


# ---------------------------------------------------------------- the call

SYSTEM_PROMPT = (
    "You settle questions that automated rules could not. You are the second "
    "step in an evaluation: a rule already ran and could not decide. Answer "
    "only the question asked.\n\n"
    "Judge meaning, not spelling. '240 h' and '10 days' are the same duration. "
    "'eighty-five degrees' and '85 C' are the same temperature. "
    "'cross-cut adhesion' and 'crosshatch adhesion' are the same test.\n\n"
    "Judge differences as differences. A different quantity is different, even "
    "by a little: 600 hours is not 720 hours. A different stage, medium, "
    "material or specimen configuration is different. A limit is not the same "
    "as the condition it is measured under. If one side states something the "
    "other does not, they are not the same.\n\n"
    "Answer 'unclear' when you cannot tell. 'unclear' is a real answer and is "
    "preferred to a guess. Do not resolve a question by assuming the two sides "
    "were meant to agree."
)

EQUIVALENCE_SCHEMA: dict[str, Any] = {
    "type": "object", "additionalProperties": False,
    "required": ["verdict", "reason"],
    "properties": {
        "verdict": {"type": "string", "enum": ["same", "different", "unclear"]},
        "reason": {"type": "string", "maxLength": 300},
    },
}

PAGE_SCHEMA: dict[str, Any] = {
    "type": "object", "additionalProperties": False,
    "required": ["verdict", "reason"],
    "properties": {
        "verdict": {"type": "string", "enum": ["present", "absent", "unclear"]},
        "reason": {"type": "string", "maxLength": 300},
    },
}

#: Bumped whenever the prompt or either schema changes, so a stored run says
#: which judge produced it.
JUDGE_PROMPT_VERSION = "judge-v3"


@dataclass
class JudgeVerdict:
    ref_id: str
    kind: ReferralKind
    verdict: str
    reason: str
    error: str | None = None


#: Seconds to wait before re-sending a request the provider rate-limited.
#: Retrying a 429 re-sends an identical request after a transport refusal, so
#: it does not weaken reproducibility the way retrying a model answer would.
#: The product deliberately does not retry extraction; this is the harness.
BACKOFF_SECONDS = (2, 8, 20)


def ask(provider: Any, referral: Referral, pause: float = 0.0) -> JudgeVerdict:
    """One question, one answer, with a wait and retry when rate-limited.

    A refused call is not a wrong answer and must never be scored as one. The
    first calibration run lost 26 of 36 cases to HTTP 429 and reported 28%
    agreement, which read as a judge that could not tell requirements apart.
    It had answered every case it was allowed to answer correctly.
    """
    import time

    from scione.providers.base import ProviderError, StructuredGenerationRequest

    schema = PAGE_SCHEMA if referral.kind == "page" else EQUIVALENCE_SCHEMA
    request = StructuredGenerationRequest(
        system_prompt=SYSTEM_PROMPT,
        user_prompt=referral.question(),
        schema_name="judge_verdict",
        json_schema=schema,
    )
    if pause:
        time.sleep(pause)
    last = ""
    for attempt, wait in enumerate((*BACKOFF_SECONDS, None)):
        try:
            response = provider.generate_structured(request)
            break
        except ProviderError as exc:
            last = str(exc)
            rate_limited = getattr(exc, "http_status", None) == 429 or "429" in last
            if not rate_limited or wait is None:
                return JudgeVerdict(referral.ref_id, referral.kind, "error", "", last)
            time.sleep(wait)
    else:  # pragma: no cover - the loop always breaks or returns
        return JudgeVerdict(referral.ref_id, referral.kind, "error", "", last)
    parsed = response.parsed or {}
    verdict = parsed.get("verdict")
    if not verdict:
        # The call succeeded but the structured output did not carry a verdict.
        # Keep the raw text: without it a calibration failure looks the same
        # whether the judge disagreed or never answered at all.
        return JudgeVerdict(referral.ref_id, referral.kind, "error", "",
                            f"no verdict in response: {response.raw_text[:200]}")
    return JudgeVerdict(referral.ref_id, referral.kind,
                        str(verdict), str(parsed.get("reason", "")))


# ---------------------------------------------------------------- calibration

@dataclass
class CalibrationCase:
    referral: Referral
    truth: str  # "same" or "different"
    basis: str  # why we know


def calibration_set(key: dict[str, list[Any]], seed: int = 11) -> list[CalibrationCase]:
    """Items whose answer we already know, because we wrote the key.

    Three kinds, deliberately including cases designed to catch a judge that
    agrees with everything:

      reworded     the key's own fact, restated in equivalent words. Truth: same.
      near_miss    the key's own fact with one quantity changed. Truth: different.
      unrelated    two different facts from the same requirement. Truth: different.

    Most of the set is 'different' on purpose. A judge that rubber-stamps would
    raise every score in this evaluation, so that is the failure the gate has
    to catch, and it cannot be caught by cases that are all 'same'.
    """
    rng = random.Random(seed)
    cases: list[CalibrationCase] = []
    facts = [(spec_id, r, f) for spec_id, reqs in key.items() for r in reqs for f in r.facts]
    numeric = [(sid, r, f) for sid, r, f in facts
               if isinstance(f.value, (int, float)) and f.unit]

    for sid, r, f in rng.sample(numeric, min(12, len(numeric))):
        restated = _reword(f.value, f.unit)
        if restated is None:
            continue
        cases.append(CalibrationCase(
            Referral(ref_id=f"cal:reworded:{sid}:{f.ident}", kind="wording", spec=sid,
                     req=r.ident, fact=f.ident, parameter=f.parameter,
                     key_text=f"{f.parameter} = {f.value} {f.unit}",
                     pred_text=f"{f.parameter} = {restated}"),
            truth="same", basis=f"same quantity restated as {restated}"))

    for sid, r, f in rng.sample(numeric, min(12, len(numeric))):
        changed = _shift(f.value)
        cases.append(CalibrationCase(
            Referral(ref_id=f"cal:near_miss:{sid}:{f.ident}", kind="wording", spec=sid,
                     req=r.ident, fact=f.ident, parameter=f.parameter,
                     key_text=f"{f.parameter} = {f.value} {f.unit}",
                     pred_text=f"{f.parameter} = {changed} {f.unit}"),
            truth="different", basis=f"quantity changed from {f.value} to {changed}"))

    pairs = [(sid, r) for sid, r, _ in facts if len(r.facts) >= 2]
    seen: set[str] = set()
    for sid, r in pairs:
        if r.ident in seen:
            continue
        seen.add(r.ident)
        a, b = r.facts[0], r.facts[1]
        if a.parameter == b.parameter:
            continue
        cases.append(CalibrationCase(
            Referral(ref_id=f"cal:unrelated:{sid}:{a.ident}", kind="wording", spec=sid,
                     req=r.ident, fact=a.ident, parameter=a.parameter,
                     key_text=f"{a.parameter} = {a.value} {a.unit or ''}".strip(),
                     pred_text=f"{b.parameter} = {b.value} {b.unit or ''}".strip()),
            truth="different", basis="two different facts of the same requirement"))
        if len(cases) >= 36:
            break
    return cases


_WORDS = {1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven",
          8: "eight", 9: "nine", 10: "ten", 12: "twelve", 15: "fifteen", 20: "twenty",
          24: "twenty-four", 25: "twenty-five", 30: "thirty", 48: "forty-eight",
          60: "sixty", 85: "eighty-five", 100: "one hundred"}


def _reword(value: Any, unit: str) -> str | None:
    """Restate a quantity in equivalent words. None when we have no safe form."""
    u = (unit or "").lower()
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    if u in {"h", "hr", "hour", "hours"} and n >= 24 and n % 24 == 0:
        days = int(n // 24)
        return f"{days} days" if days != 1 else "1 day"
    if u in {"min", "minute", "minutes"} and n >= 60 and n % 60 == 0:
        return f"{int(n // 60)} hours"
    long_unit = {"c": "degrees Celsius", "°c": "degrees Celsius", "h": "hours",
                 "hr": "hours", "mm": "millimetres", "um": "micrometres",
                 "µm": "micrometres", "n": "newtons", "v": "volts", "g": "grams",
                 "kg": "kilograms", "s": "seconds", "min": "minutes",
                 "%": "percent", "mpa": "megapascals", "kpa": "kilopascals"}.get(u)
    if long_unit and n == 1 and long_unit.endswith("s"):
        long_unit = long_unit[:-1]  # "one minute", not "one minutes"
    if n == int(n) and int(n) in _WORDS:
        return f"{_WORDS[int(n)]} {long_unit or unit}"
    if long_unit:
        # Same number, the unit spelled out. Still a wording difference the
        # rules can trip on, and unambiguously the same quantity.
        return f"{value} {long_unit}"
    return None


def _shift(value: Any) -> Any:
    """A materially different quantity: the kind of miss a lab would care about.

    A whole number stays whole. '3 sites' becomes '4 sites', not '3.6 sites' --
    a nonsensical quantity would be a different question from the one we mean
    to ask, and the judge could be right to call it unclear.
    """
    try:
        n = float(value)
    except (TypeError, ValueError):
        return value
    if not n:
        return 1
    if float(n).is_integer():
        return int(n) + max(1, round(abs(n) * 0.2))
    return round(n * 1.2, 2)


#: The gate. Overall agreement, and separately agreement on the cases whose
#: truth is 'different'. The second number is the one that matters: a judge
#: that says 'same' to everything scores well on half the set and would
#: inflate every figure downstream.
GATE_OVERALL = 0.90
GATE_DIFFERENT = 0.90


#: A calibration needs most of its cases to have been answered at all. Below
#: this the run is inconclusive, which is a different fact from a judge that
#: disagrees, and is reported as such.
MINIMUM_ANSWERED = 0.80


@dataclass
class Calibration:
    rows: list[dict] = field(default_factory=list)
    overall: float = 0.0
    on_different: float = 0.0
    passed: bool = False
    answered: int = 0
    cases: int = 0
    gate_overall: float = GATE_OVERALL
    gate_different: float = GATE_DIFFERENT

    @property
    def inconclusive(self) -> bool:
        return not self.cases or self.answered < MINIMUM_ANSWERED * self.cases

    def as_dict(self) -> dict:
        return {"gate": {"overall": self.gate_overall,
                         "on_different": self.gate_different,
                         "minimum_answered": MINIMUM_ANSWERED},
                "overall": self.overall, "on_different": self.on_different,
                "passed": self.passed, "inconclusive": self.inconclusive,
                "cases": self.cases or len(self.rows), "answered": self.answered,
                "not_answered": (self.cases or len(self.rows)) - self.answered,
                "rates_are_over": "answered cases only",
                "rows": self.rows}


def calibrate(provider: Any, cases: list[CalibrationCase],
              pause: float = 0.0) -> Calibration:
    """Grade the judge on known answers.

    Rates are over cases the judge actually answered. A call the provider
    refused is not a wrong answer: counting it as one turned a judge that was
    right on all ten cases it reached into a reported 28% agreement. 'unclear'
    is a real answer and does count as a disagreement.
    """
    rows, agree, answered, diff_total, diff_agree = [], 0, 0, 0, 0
    for case in cases:
        verdict = ask(provider, case.referral, pause=pause)
        errored = verdict.verdict == "error"
        ok = (not errored) and verdict.verdict == case.truth
        if not errored:
            answered += 1
            agree += ok
            if case.truth == "different":
                diff_total += 1
                diff_agree += ok
        rows.append({"ref_id": case.referral.ref_id, "truth": case.truth,
                     "judge": verdict.verdict, "answered": not errored,
                     "agreed": ok, "basis": case.basis,
                     "reason": verdict.reason, "error": verdict.error})
    overall = agree / answered if answered else 0.0
    on_diff = diff_agree / diff_total if diff_total else 0.0
    calibration = Calibration(rows, overall, on_diff, False, answered, len(cases))
    calibration.passed = (not calibration.inconclusive
                          and overall >= GATE_OVERALL and on_diff >= GATE_DIFFERENT)
    return calibration


# ---------------------------------------------------------------- applying

def apply_verdicts(fact_rows: list[dict], verdicts: list[JudgeVerdict]) -> dict:
    """Write judge verdicts beside the rule verdicts. Never over them.

    A row the rules settled keeps its result whatever the judge said. The
    return value counts any such attempt: it should always be zero, and a
    non-zero count means the referral step is selecting rows it should not.
    """
    by_id = {v.ref_id: v for v in verdicts}
    overruled_attempts = 0
    upgraded = 0
    for row in fact_rows:
        for kind in ("wording", "unit"):
            key = f"{row['spec']}:{row['req']}:{row.get('fact','')}:{kind}"
            verdict = by_id.get(key)
            if verdict is None:
                continue
            settled = not (row.get("value_ok") is False or row.get("unit_ok") is False)
            if settled:
                overruled_attempts += 1
                continue
            row["judge_verdict"] = verdict.verdict
            row["judge_reason"] = verdict.reason
            # The rule verdict stays in value_ok / unit_ok untouched. The
            # judged outcome is a separate column, so both numbers survive.
            row["judged_ok"] = (verdict.verdict == "same")
            upgraded += verdict.verdict == "same"
    return {"rows_judged": sum("judge_verdict" in r for r in fact_rows),
            "rule_overrule_attempts": overruled_attempts,
            "rule_wrong_but_judge_same": upgraded}


def summarise_judge(fact_rows: list[dict], calibration: Calibration) -> dict:
    """Rule-only and rule-plus-judge figures, side by side."""
    found = [f for f in fact_rows if f.get("status") == "found"]
    key_facts = [f for f in fact_rows if f.get("status") in {"found", "missing"}]

    def right(row: dict, with_judge: bool) -> bool:
        if with_judge and "judged_ok" in row:
            return bool(row["judged_ok"]) and row.get("operator_ok", False)
        return bool(row.get("value_ok") and row.get("unit_ok") and row.get("operator_ok"))

    rule_right = sum(right(f, False) for f in found)
    judge_right = sum(right(f, True) for f in found)
    return {
        "calibration": calibration.as_dict(),
        "judge_ran": calibration.passed,
        "in_key": len(key_facts),
        "found": len(found),
        "fully_right_rules_only": rule_right,
        "fully_right_with_judge": judge_right if calibration.passed else None,
        "moved_by_judge": (judge_right - rule_right) if calibration.passed else None,
        "note": (
            "Calibration could not be completed: too many calls were refused by "
            "the provider to judge anything from them. This says nothing about "
            "whether the judge is any good." if calibration.inconclusive else
            "The judge did not clear calibration, so it did not run and only "
            "rule figures are reported." if not calibration.passed else
            "Rule verdicts are unchanged; the judge only settled rows the rules "
            "left open."),
    }


def dump(obj: Any) -> str:
    return json.dumps(obj, indent=2, default=lambda o: asdict(o) if hasattr(o, "__dataclass_fields__") else str(o))
