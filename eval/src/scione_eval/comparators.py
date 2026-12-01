"""Ways of deciding whether a predicted field equals the expected one.

Every comparator returns a Verdict, never a bare bool, because "why did
this not match" is the question anyone reading the report will ask, and
reconstructing it later from a boolean is impossible.

The comparators are the evaluation METHODS under test. Running several over
the same data and reporting where they disagree is a deliberate feature:
on 2026-11-06 the free-text fields scored 0.0% under word-overlap matching,
and the open question was whether the extraction was wrong or the scorer
was. Disagreement between comparators answers that.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
import re
import unicodedata

from scione_eval.units import comparable, parse_quantity, to_base

# score is 1.0 match / 0.5 partial / 0.0 mismatch. Partial exists because
# "85 C for 240 h" vs "85 C" is not a match but is not nothing either, and
# collapsing it to 0 overstates failure.
Score = float


@dataclass(frozen=True)
class Verdict:
    score: Score
    method: str
    reason: str
    detail: dict[str, str] = field(default_factory=dict)

    @property
    def matched(self) -> bool:
        return self.score >= 1.0


_FILLER = {
    "test", "tests", "testing", "method", "methods", "determination",
    "measurement", "assessment", "analysis", "of", "the", "for", "by",
    "a", "an", "at", "to", "and", "per", "approximately", "approx",
    "about", "min", "max",
}


def normalize_text(value: str | None) -> str:
    """Casefold, strip accents and punctuation, collapse whitespace."""
    if not value:
        return ""
    decomposed = unicodedata.normalize("NFKD", value)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    lowered = stripped.casefold()
    cleaned = re.sub(r"[^\w\s%°±/.]", " ", lowered)  # hyphens act as spaces
    return re.sub(r"\s+", " ", cleaned).strip()


def content_tokens(value: str | None) -> set[str]:
    return {t for t in normalize_text(value).split() if t and t not in _FILLER}


def exact(predicted: str | None, expected: str | None) -> Verdict:
    """Byte-for-byte equality. The strictest baseline; included so reports
    can show how much of a score is an artifact of strictness."""
    same = (predicted or "") == (expected or "")
    return Verdict(
        1.0 if same else 0.0,
        "exact",
        "Identical strings." if same else "Strings differ in at least one character.",
    )


def normalized(predicted: str | None, expected: str | None) -> Verdict:
    """Equality after case, accent, punctuation and whitespace normalization."""
    left, right = normalize_text(predicted), normalize_text(expected)
    same = left == right
    return Verdict(
        1.0 if same else 0.0,
        "normalized",
        "Equal after normalization." if same else "Differ after normalization.",
        {"predicted": left, "expected": right},
    )


def token_overlap(
    predicted: str | None, expected: str | None, threshold: float = 0.6
) -> Verdict:
    """Jaccard overlap of content words.

    This reproduces what evaluate.py used for condition/acceptance_criteria,
    so the report can show its numbers next to the others. Known weakness:
    a correct unit conversion ("240 h" vs "10 days") shares no tokens and
    scores 0, which is a scorer artifact rather than an extraction error.
    """
    left, right = content_tokens(predicted), content_tokens(expected)
    if not left and not right:
        return Verdict(1.0, "token_overlap", "Both empty.")
    if not left or not right:
        return Verdict(0.0, "token_overlap", "One side is empty.")
    jaccard = len(left & right) / len(left | right)
    score = 1.0 if jaccard >= threshold else (0.5 if jaccard >= threshold / 2 else 0.0)
    return Verdict(
        score,
        "token_overlap",
        f"Jaccard {jaccard:.2f} against threshold {threshold:.2f}.",
        {"shared": " ".join(sorted(left & right)) or "(none)"},
    )


def numeric(
    predicted: str | None,
    expected: str | None,
    relative_tolerance: Decimal = Decimal("0.001"),
) -> Verdict:
    """Unit-aware numeric equality.

    Converts both sides to their dimension's base unit before comparing, so
    240 h == 10 days and 85 °C == 185 °F. Refuses to compare across
    dimensions, and refuses to call a bare number equal to a physical
    quantity — "240" is not "240 h", because the unit is the thing under test.
    """
    left = parse_quantity(predicted)
    right = parse_quantity(expected)
    if left is None or right is None:
        return Verdict(
            0.0,
            "numeric",
            "At least one side has no parseable number.",
            {"predicted": predicted or "", "expected": expected or ""},
        )
    left_value, left_unit = left
    right_value, right_unit = right
    if not comparable(left_unit, right_unit):
        return Verdict(
            0.0,
            "numeric",
            "Units belong to different dimensions, so no comparison is valid.",
            {
                "predicted_unit": left_unit.dimension if left_unit else "(none)",
                "expected_unit": right_unit.dimension if right_unit else "(none)",
            },
        )
    left_base = to_base(left_value, left_unit)
    right_base = to_base(right_value, right_unit)
    if right_base == 0:
        same = left_base == 0
    else:
        same = abs(left_base - right_base) / abs(right_base) <= relative_tolerance
    return Verdict(
        1.0 if same else 0.0,
        "numeric",
        (
            "Equal after unit conversion."
            if same
            else "Numerically different after unit conversion."
        ),
        {"predicted_base": str(left_base), "expected_base": str(right_base)},
    )


def quantity_set(predicted: str | None, expected: str | None) -> Verdict:
    """Compare every quantity mentioned on each side, order-independently.

    A condition is often a compound clause ("85 °C, 240 h, 50 % RH"), and
    whether the system restated it in a different order is not an error.
    Scores 1.0 when the multisets of base-unit quantities agree, 0.5 when
    one side is a strict subset (something was dropped, nothing invented).
    """
    def quantities(text: str | None) -> list[tuple[str, Decimal]]:
        found: list[tuple[str, Decimal]] = []
        for raw in re.split(r"[;,/]| and ", text or ""):
            parsed = parse_quantity(raw)
            if parsed is None:
                continue
            value, unit = parsed
            dimension = unit.dimension if unit else "(bare)"
            found.append((dimension, to_base(value, unit)))
        return sorted(found)

    left, right = quantities(predicted), quantities(expected)
    if not left and not right:
        return Verdict(1.0, "quantity_set", "Neither side states a quantity.")
    if not left or not right:
        return Verdict(0.0, "quantity_set", "One side states no quantity at all.")
    left_set, right_set = set(left), set(right)
    if left_set == right_set:
        return Verdict(1.0, "quantity_set", f"All {len(right_set)} quantities agree.")
    if right_set and left_set < right_set:
        missing = len(right_set - left_set)
        return Verdict(
            0.5,
            "quantity_set",
            f"{missing} expected quantity/quantities missing; none invented.",
        )
    invented = len(left_set - right_set)
    return Verdict(
        0.0,
        "quantity_set",
        f"{invented} quantity/quantities present that the source does not support.",
    )


def best_of(*verdicts: Verdict) -> Verdict:
    """Take the most favourable verdict, keeping which method produced it.

    Used where several deterministic methods are each valid for a field —
    a numeric match and a normalized-text match are both correct answers,
    and whichever fires is the one worth reporting.
    """
    return max(verdicts, key=lambda verdict: verdict.score)


#: Comparators that take (predicted, expected) and need no model call.
DETERMINISTIC: dict[str, object] = {
    "exact": exact,
    "normalized": normalized,
    "token_overlap": token_overlap,
    "numeric": numeric,
    "quantity_set": quantity_set,
}
