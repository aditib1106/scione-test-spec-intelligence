"""Evaluate an explicit rectangular dimension pair against two declared axes."""

import re
from decimal import Decimal
from fractions import Fraction

from scione.parameters import normalize_claim
from scione.parameters.units import resolve_unit
from scione.structured.models import ClaimCheck

_PAIR = re.compile(r"\s*(\d+(?:\.\d+)?)\s*[×x*]\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|in)\s*", re.I)


def is_nominal_panel_setup(request, source):
    from scione.source_text import citation_contains
    from scione.specifications.panel_dimensions import panel_setup_size

    return (
        request.parameter_id == "panel_dimensions"
        and request.stage == "preparation"
        and not (request.configuration or request.source_context or request.sequence)
        and bool(request.text_value)
        and panel_setup_size(request.raw_text) == request.text_value
        and any(
            not row.context
            and citation_contains(row.raw_value, request.text_value)
            and (
                citation_contains(row.raw_value, request.raw_text)
                or citation_contains(request.raw_text, row.raw_value)
            )
            for row in source.conditions
        )
    )


def declared_panel_size_check(request, declarations, *, source, method_status):
    """Compare a verified preparation size to the two axes of the selected service."""
    if method_status != "supported" or not is_nominal_panel_setup(request, source):
        return None
    axes = [
        row
        for row in declarations
        if normalize_claim(row).parameter_id in {"panel_length", "panel_width"}
    ]
    if (
        len(axes) != 2
        or len({row.stage for row in axes}) != 1
        or any(
            row.kind != "condition"
            or row.stage not in {"general", "preparation"}
            or row.configuration
            or row.source_context
            or row.sequence is not None
            for row in axes
        )
    ):
        return None
    # No assumption about the loading orientation if the source leaves axes unnamed.
    check = compound_dimensions_check(request, axes, source=source, allow_rotation=False)
    if check:
        check.comparison_basis = "deterministic_exact_fields"
    return check


def compound_dimensions_check(request, declarations, *, source, allow_rotation=True):
    """A label-free rectangle may fit in either orientation; no scientific inference.

    Labels, ranges and source values remain unchanged. Missing/unknown axes and
    conflicting configurations do not produce a verdict. This handles one
    familiar compound value, not arbitrary prose containing unrelated numbers.
    """
    if request.parameter_id not in {"panel_dimensions", "specimen_dimensions"}:
        return None
    if request.normalization_state == "unresolved" or len(declarations) != 2:
        return None
    if request.kind not in {"condition", "scope"} or request.operator not in {"text", "required"}:
        return None
    if not request.text_value or not (match := _PAIR.fullmatch(request.text_value)):
        return None
    if not any(
        tuple(Decimal(found[i]) for i in (1, 2)) == tuple(Decimal(match[i]) for i in (1, 2))
        and resolve_unit(found[3]) == resolve_unit(match[3])
        for found in _PAIR.finditer(request.raw_text)
    ):
        return None
    from scione.source_text import citation_contains

    if not request.source_pages or not set(request.source_pages) <= {
        e.page for e in source.evidence if citation_contains(e.quote, request.raw_text)
    }:
        return None
    axes = {normalize_claim(d).parameter_id: d for d in declarations}
    expected = ({"panel_length", "panel_width"}, {"specimen_length", "specimen_width"})
    if set(axes) not in expected:
        return None
    if len({d.configuration for d in declarations}) != 1:
        return None
    if any(d.configuration and d.configuration != request.configuration for d in declarations):
        return None
    unit = resolve_unit(match[3])
    values = [Fraction(Decimal(match[i])) * unit.factor for i in (1, 2)]
    limits = []
    for d in declarations:
        u = resolve_unit(d.unit)
        if (
            not u
            or u.dimension != "length"
            or d.operator != "range"
            or d.normalization_state == "unresolved"
            or d.availability != "supported"
        ):
            return None
        limits.append(
            (
                Fraction(d.minimum) * u.factor if d.minimum is not None else None,
                Fraction(d.maximum) * u.factor if d.maximum is not None else None,
            )
        )

    def fits(points):
        return all(
            (low is None or low <= p) and (high is None or p <= high)
            for p, (low, high) in zip(points, limits, strict=True)
        )

    orientations = [fits(values), fits(list(reversed(values)))]
    if not allow_rotation and orientations[0] != orientations[1]:
        return None
    supported = any(orientations)
    return ClaimCheck(
        id=request.id,
        parameter_id=request.parameter_id,
        label=request.label,
        kind=request.kind,
        stage=request.stage,
        requested=request.display_value,
        declared="; ".join(f"{d.label}: {d.display_value}" for d in declarations),
        status="supported" if supported else "gap",
        reason="The source rectangular dimensions fit the lab's two explicit axis capacities."
        if supported
        else "The rectangle exceeds the lab's declared axis capacities in either orientation.",
        source_pages=list(request.source_pages),
        requirement_claim=request.model_copy(deep=True),
        capability_claim_ids=[d.id for d in declarations],
        comparison_basis="semantic_alignment",
        comparison_metadata=[{"rule": "rectangular_axis_capacity", "numeric_evaluation": True}],
    )
