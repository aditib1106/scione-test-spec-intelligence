"""Align predicted items to expected items when neither side is ordered.

The system emits a list of claims per requirement, and the ground truth
holds a list too, but nothing guarantees they are in the same order or the
same length. Scoring position-by-position would punish a correct extraction
that simply listed things differently.

This solves the assignment problem: pair each prediction with at most one
expectation so that total similarity is maximised. Unpaired expectations are
misses (recall), unpaired predictions are spurious (precision) — the same
accounting ExtractBench uses for unordered record lists.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Generic, Sequence, TypeVar

L = TypeVar("L")
R = TypeVar("R")

try:  # pragma: no cover - exercised by whichever branch the host provides
    from scipy.optimize import linear_sum_assignment  # type: ignore

    _HAVE_SCIPY = True
except ImportError:  # pragma: no cover
    _HAVE_SCIPY = False


@dataclass
class Alignment(Generic[L, R]):
    pairs: list[tuple[L, R, float]]
    unmatched_predicted: list[L]
    unmatched_expected: list[R]
    #: True when an exact optimal assignment was computed, False if greedy.
    optimal: bool

    @property
    def true_positives(self) -> int:
        return len(self.pairs)

    @property
    def false_positives(self) -> int:
        return len(self.unmatched_predicted)

    @property
    def false_negatives(self) -> int:
        return len(self.unmatched_expected)


def _greedy(
    predicted: Sequence[L],
    expected: Sequence[R],
    scores: list[list[float]],
    minimum: float,
) -> list[tuple[int, int]]:
    candidates = sorted(
        (
            (scores[i][j], i, j)
            for i in range(len(predicted))
            for j in range(len(expected))
            if scores[i][j] >= minimum
        ),
        key=lambda triple: -triple[0],
    )
    used_left: set[int] = set()
    used_right: set[int] = set()
    chosen: list[tuple[int, int]] = []
    for _, i, j in candidates:
        if i in used_left or j in used_right:
            continue
        used_left.add(i)
        used_right.add(j)
        chosen.append((i, j))
    return chosen


def align(
    predicted: Sequence[L],
    expected: Sequence[R],
    similarity: Callable[[L, R], float],
    minimum: float = 0.5,
) -> Alignment[L, R]:
    """Pair predictions with expectations one-to-one, maximising similarity.

    `similarity` returns 0.0 to 1.0. Pairs scoring below `minimum` are never
    formed — it is better to record a miss and a spurious item than to claim
    a match between two unrelated things, which would silently inflate recall.
    """
    if not predicted or not expected:
        return Alignment([], list(predicted), list(expected), optimal=True)

    scores = [[float(similarity(left, right)) for right in expected] for left in predicted]

    if _HAVE_SCIPY:
        import numpy as np

        # Maximise similarity == minimise its negation. Pairs below the
        # threshold are made unattractive rather than impossible, then
        # filtered after assignment, which keeps the matrix rectangular.
        cost = np.array([[-value for value in row] for row in scores], dtype=float)
        rows, cols = linear_sum_assignment(cost)
        chosen = [
            (int(i), int(j)) for i, j in zip(rows, cols) if scores[int(i)][int(j)] >= minimum
        ]
        optimal = True
    else:
        chosen = _greedy(predicted, expected, scores, minimum)
        optimal = False

    paired_left = {i for i, _ in chosen}
    paired_right = {j for _, j in chosen}
    return Alignment(
        pairs=[(predicted[i], expected[j], scores[i][j]) for i, j in chosen],
        unmatched_predicted=[
            item for i, item in enumerate(predicted) if i not in paired_left
        ],
        unmatched_expected=[
            item for j, item in enumerate(expected) if j not in paired_right
        ],
        optimal=optimal,
    )
