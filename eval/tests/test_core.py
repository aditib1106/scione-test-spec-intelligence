"""Tests for the evaluator's own logic.

These check the EVALUATOR, not the system under test. A scorer with a bug
produces confident wrong numbers, which is worse than no scorer at all, so
the arithmetic is pinned against hand-computed values.
"""
from __future__ import annotations

from decimal import Decimal

from scione_eval import comparators as c
from scione_eval.alignment import align
from scione_eval.metrics import (
    Agreement,
    SetMetrics,
    selective_from_pairs,
    wilson_interval,
)
from scione_eval.units import canonical_unit, comparable, parse_quantity, to_base


# --------------------------------------------------------------- units
def test_duration_conversion_across_units():
    assert to_base(Decimal(240), canonical_unit("h")) == Decimal(240)
    assert to_base(Decimal(10), canonical_unit("days")) == Decimal(240)


def test_fahrenheit_is_affine_not_a_factor():
    # 85 °C == 185 °F. A scale-only table (like the system's) cannot do this.
    celsius = to_base(Decimal(85), canonical_unit("°C"))
    fahrenheit = to_base(Decimal(185), canonical_unit("°F"))
    assert abs(celsius - fahrenheit) < Decimal("0.0001")


def test_bare_number_is_not_a_physical_quantity():
    assert not comparable(None, canonical_unit("h"))
    # but a bare count is fine: "3" vs "3 cycles"
    assert comparable(None, canonical_unit("cycles"))


def test_thousands_separator_parses():
    parsed = parse_quantity("1,000 h")
    assert parsed is not None
    assert parsed[0] == Decimal(1000)


# --------------------------------------------------- comparator behaviour
def test_numeric_matches_across_units_where_token_overlap_fails():
    predicted, expected = "10 days", "240 h"
    assert c.numeric(predicted, expected).matched
    # The documented weakness of the old scorer, pinned so it stays visible.
    assert not c.token_overlap(predicted, expected).matched


def test_numeric_refuses_cross_dimension_comparison():
    verdict = c.numeric("240 h", "240 mm")
    assert verdict.score == 0.0
    assert "different dimensions" in verdict.reason


def test_numeric_rejects_missing_unit():
    assert not c.numeric("240", "240 h").matched


def test_quantity_set_is_order_independent():
    assert c.quantity_set("240 h, 85 °C", "85 C; 240 hours").matched


def test_quantity_set_scores_dropped_values_as_partial():
    verdict = c.quantity_set("85 °C", "85 °C, 240 h")
    assert verdict.score == 0.5


def test_quantity_set_penalises_invented_values():
    verdict = c.quantity_set("85 °C, 240 h, 50 %", "85 °C, 240 h")
    assert verdict.score == 0.0


def test_normalized_ignores_case_and_punctuation():
    assert c.normalized("Cross-Cut Adhesion", "cross cut adhesion").matched


def test_exact_is_strictest():
    assert not c.exact("Cross-Cut Adhesion", "cross cut adhesion").matched


def test_best_of_keeps_winning_method():
    verdict = c.best_of(c.exact("10 days", "240 h"), c.numeric("10 days", "240 h"))
    assert verdict.matched
    assert verdict.method == "numeric"


# ------------------------------------------------------------ alignment
def test_alignment_is_order_independent():
    predicted = ["duration 240 h", "temperature 85 C"]
    expected = ["temperature 85 C", "duration 240 h"]

    def similarity(left: str, right: str) -> float:
        return c.token_overlap(left, right).score

    result = align(predicted, expected, similarity)
    assert result.true_positives == 2
    assert result.false_positives == 0
    assert result.false_negatives == 0


def test_alignment_refuses_unrelated_pairs():
    result = align(["salt spray"], ["dielectric breakdown"], lambda a, b: 0.0)
    assert result.true_positives == 0
    assert result.false_positives == 1
    assert result.false_negatives == 1


def test_alignment_accounts_for_extra_and_missing():
    predicted = ["a", "b", "c"]
    expected = ["a", "b"]
    result = align(predicted, expected, lambda x, y: 1.0 if x == y else 0.0)
    assert (result.true_positives, result.false_positives, result.false_negatives) == (
        2,
        1,
        0,
    )


# -------------------------------------------------------------- metrics
def test_set_metrics_arithmetic():
    metrics = SetMetrics(true_positives=12, false_positives=13, false_negatives=12)
    assert abs(metrics.precision - 12 / 25) < 1e-9
    assert abs(metrics.recall - 0.5) < 1e-9
    assert abs(metrics.f1 - (2 * (12 / 25) * 0.5) / ((12 / 25) + 0.5)) < 1e-9


def test_cohen_kappa_against_hand_computed_value():
    # 2x2: both-yes 20, expected-yes/pred-no 5, expected-no/pred-yes 10,
    # both-no 15. po = 0.70, pe = 0.50, kappa = 0.40.
    agreement = Agreement(labels=["yes", "no"])
    for _ in range(20):
        agreement.add("yes", "yes")
    for _ in range(5):
        agreement.add("yes", "no")
    for _ in range(10):
        agreement.add("no", "yes")
    for _ in range(15):
        agreement.add("no", "no")
    assert abs(agreement.accuracy - 0.70) < 1e-9
    assert abs(agreement.cohen_kappa - 0.40) < 1e-9


def test_kappa_is_zero_when_only_one_label_is_ever_used():
    # Perfect accuracy, zero information. This is the case raw accuracy hides.
    agreement = Agreement(labels=["exact_match"])
    for _ in range(18):
        agreement.add("exact_match", "exact_match")
    assert agreement.accuracy == 1.0
    assert agreement.cohen_kappa == 0.0


def test_majority_class_guessing_looks_good_on_accuracy_but_not_kappa():
    # Mirrors the real label skew: 18 exact / 2 partial / 4 gap, predicting
    # "exact_match" every time.
    agreement = Agreement(labels=["exact_match", "partial_match", "gap"])
    for _ in range(18):
        agreement.add("exact_match", "exact_match")
    for _ in range(2):
        agreement.add("partial_match", "exact_match")
    for _ in range(4):
        agreement.add("gap", "exact_match")
    assert abs(agreement.accuracy - 0.75) < 1e-9
    assert agreement.cohen_kappa == 0.0


def test_selective_separates_abstention_from_error():
    pairs = [
        ("gap", "gap"),                      # decided, right
        ("gap", "in_house"),                 # decided, wrong
        ("gap", "needs_information"),        # over-abstained
        ("needs_information", "gap"),        # under-abstained
        ("needs_information", "needs_information"),  # correctly abstained
    ]
    selective = selective_from_pairs(pairs, abstain_labels=["needs_information"])
    assert selective.decided_correct == 1
    assert selective.decided_wrong == 1
    assert selective.over_abstained == 1
    assert selective.under_abstained == 1
    assert selective.correctly_abstained == 1
    # 3 of 5 items were decided (two correctly-or-wrongly plus the under-abstain)
    assert abs(selective.coverage - 3 / 5) < 1e-9
    assert abs(selective.selective_accuracy - 1 / 3) < 1e-9
    assert abs(selective.over_abstention_rate - 1 / 3) < 1e-9


def test_high_coverage_low_accuracy_is_distinguishable_from_the_reverse():
    eager = selective_from_pairs(
        [("gap", "gap")] * 7 + [("gap", "in_house")] * 3, abstain_labels=["unknown"]
    )
    cautious = selective_from_pairs(
        [("gap", "gap")] * 5 + [("gap", "unknown")] * 5, abstain_labels=["unknown"]
    )
    assert eager.coverage == 1.0
    assert abs(eager.selective_accuracy - 0.7) < 1e-9
    assert abs(cautious.coverage - 0.5) < 1e-9
    assert cautious.selective_accuracy == 1.0


def test_wilson_interval_is_wide_on_small_samples():
    low, high = wilson_interval(18, 24)
    assert low < 0.75 < high
    assert high - low > 0.25  # a 24-case base cannot support three decimals
