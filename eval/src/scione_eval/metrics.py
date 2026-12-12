"""Metrics, including the ones a plain accuracy number would hide.

Three families:

  1. Set metrics — precision / recall / F1, for "did we find the right items".
  2. Agreement metrics — accuracy AND Cohen's kappa, for "did we assign the
     right label". Accuracy alone flatters a skewed label set: on the 24-case
     ground truth the labels run 18 exact / 2 partial / 4 gap, so always
     guessing the majority class scores 75% while knowing nothing.
  3. Selective metrics — coverage and selective accuracy, for a system that
     is allowed to answer "I don't know". The SciOne comparison stage
     abstains by design (`needs_information` / `unknown`), so scoring
     abstentions as errors misrepresents it and ignoring them does too.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from typing import Iterable, Sequence


@dataclass(frozen=True)
class SetMetrics:
    true_positives: int
    false_positives: int
    false_negatives: int

    @property
    def precision(self) -> float | None:
        denominator = self.true_positives + self.false_positives
        return self.true_positives / denominator if denominator else None

    @property
    def recall(self) -> float | None:
        denominator = self.true_positives + self.false_negatives
        return self.true_positives / denominator if denominator else None

    @property
    def f1(self) -> float | None:
        precision, recall = self.precision, self.recall
        if not precision or not recall:
            return None
        return 2 * precision * recall / (precision + recall)

    def as_dict(self) -> dict[str, float | int | None]:
        return {
            "true_positives": self.true_positives,
            "false_positives": self.false_positives,
            "false_negatives": self.false_negatives,
            "precision": self.precision,
            "recall": self.recall,
            "f1": self.f1,
        }


@dataclass
class Agreement:
    labels: list[str]
    confusion: dict[str, Counter] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not self.confusion:
            self.confusion = {label: Counter() for label in self.labels}

    def add(self, expected: str, predicted: str) -> None:
        self.confusion.setdefault(expected, Counter())[predicted] += 1

    @property
    def total(self) -> int:
        return sum(sum(row.values()) for row in self.confusion.values())

    @property
    def correct(self) -> int:
        return sum(row.get(label, 0) for label, row in self.confusion.items())

    @property
    def accuracy(self) -> float | None:
        return self.correct / self.total if self.total else None

    @property
    def cohen_kappa(self) -> float | None:
        """Chance-corrected agreement.

        kappa = (observed - expected) / (1 - expected), where `expected` is
        the agreement two raters would reach by chance given their marginal
        distributions. Returns None when undefined (no data), and 0.0 when
        chance agreement is already perfect, which happens if both sides only
        ever use one label — in that case accuracy of 1.0 means nothing and
        reporting kappa 0.0 is the honest answer.
        """
        total = self.total
        if not total:
            return None
        every_label = sorted(
            set(self.confusion) | {p for row in self.confusion.values() for p in row}
        )
        observed = self.correct / total
        expected = 0.0
        for label in every_label:
            row_total = sum(self.confusion.get(label, Counter()).values())
            column_total = sum(
                row.get(label, 0) for row in self.confusion.values()
            )
            expected += (row_total / total) * (column_total / total)
        if expected >= 1.0:
            return 0.0
        return (observed - expected) / (1 - expected)

    def per_label(self) -> dict[str, dict[str, float | int | None]]:
        every_label = sorted(
            set(self.confusion) | {p for row in self.confusion.values() for p in row}
        )
        out: dict[str, dict[str, float | int | None]] = {}
        for label in every_label:
            support = sum(self.confusion.get(label, Counter()).values())
            hit = self.confusion.get(label, Counter()).get(label, 0)
            predicted_as = sum(row.get(label, 0) for row in self.confusion.values())
            out[label] = {
                "support": support,
                "correct": hit,
                "recall": hit / support if support else None,
                "precision": hit / predicted_as if predicted_as else None,
            }
        return out

    def as_dict(self) -> dict[str, object]:
        return {
            "total": self.total,
            "correct": self.correct,
            "accuracy": self.accuracy,
            "cohen_kappa": self.cohen_kappa,
            "per_label": self.per_label(),
            "confusion": {
                label: dict(row) for label, row in sorted(self.confusion.items())
            },
        }


@dataclass(frozen=True)
class Selective:
    """Coverage and risk for a system permitted to abstain.

    decided_correct / decided_wrong  — it committed and was right / wrong
    over_abstained                   — it abstained where the truth is decidable
    under_abstained                  — it committed where the truth is "unknown"
    """

    decided_correct: int
    decided_wrong: int
    over_abstained: int
    under_abstained: int
    correctly_abstained: int

    @property
    def total(self) -> int:
        return (
            self.decided_correct
            + self.decided_wrong
            + self.over_abstained
            + self.under_abstained
            + self.correctly_abstained
        )

    @property
    def coverage(self) -> float | None:
        """Share of items the system was willing to decide."""
        decided = self.decided_correct + self.decided_wrong + self.under_abstained
        return decided / self.total if self.total else None

    @property
    def selective_accuracy(self) -> float | None:
        """Accuracy among only the items it decided. The number that says
        whether its commitments can be trusted."""
        decided = self.decided_correct + self.decided_wrong + self.under_abstained
        return self.decided_correct / decided if decided else None

    @property
    def over_abstention_rate(self) -> float | None:
        """Share of decidable items it declined to decide. Where the work is."""
        decidable = self.decided_correct + self.decided_wrong + self.over_abstained
        return self.over_abstained / decidable if decidable else None

    def as_dict(self) -> dict[str, float | int | None]:
        return {
            "total": self.total,
            "coverage": self.coverage,
            "selective_accuracy": self.selective_accuracy,
            "over_abstention_rate": self.over_abstention_rate,
            "decided_correct": self.decided_correct,
            "decided_wrong": self.decided_wrong,
            "over_abstained": self.over_abstained,
            "under_abstained": self.under_abstained,
            "correctly_abstained": self.correctly_abstained,
        }


def selective_from_pairs(
    pairs: Iterable[tuple[str, str]], abstain_labels: Sequence[str]
) -> Selective:
    """Build Selective from (expected, predicted) label pairs."""
    abstain = set(abstain_labels)
    decided_correct = decided_wrong = 0
    over = under = correct_abstain = 0
    for expected, predicted in pairs:
        expected_abstains = expected in abstain
        predicted_abstains = predicted in abstain
        if predicted_abstains and expected_abstains:
            correct_abstain += 1
        elif predicted_abstains and not expected_abstains:
            over += 1
        elif not predicted_abstains and expected_abstains:
            under += 1
        elif expected == predicted:
            decided_correct += 1
        else:
            decided_wrong += 1
    return Selective(
        decided_correct=decided_correct,
        decided_wrong=decided_wrong,
        over_abstained=over,
        under_abstained=under,
        correctly_abstained=correct_abstain,
    )


def wilson_interval(successes: int, trials: int, z: float = 1.96) -> tuple[float, float] | None:
    """95% confidence interval for a proportion, Wilson score.

    Included because the eval set is 24 requirements. A point estimate quoted
    to three decimals off that base implies precision we do not have; the
    interval is wide and should be shown rather than hidden.
    """
    if trials <= 0:
        return None
    phat = successes / trials
    denominator = 1 + z**2 / trials
    centre = (phat + z**2 / (2 * trials)) / denominator
    spread = (
        z * ((phat * (1 - phat) / trials + z**2 / (4 * trials**2)) ** 0.5)
    ) / denominator
    return max(0.0, centre - spread), min(1.0, centre + spread)
