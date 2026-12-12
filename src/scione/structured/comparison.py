"""Compare explicit atomic claims; AI is not called and missing facts stay unknown."""

from __future__ import annotations

import re
from decimal import Decimal
from fractions import Fraction
from typing import Literal

from scione.parameters import (
    contexts_match,
    evaluate_pair,
    generic_reporting_unavailable,
    normalize_claim,
    normalize_claims,
)
from scione.parameters.engine import exact_text_identity, unavailability_applies
from scione.specifications.customer_signoff import RULE as CUSTOMER_SIGNOFF_RULE
from scione.specifications.customer_signoff import bound_customer_signoff, legacy_approval_task
from scione.specifications.ph_interval import absolute_ph_declaration, bound_ph_interval
from scione.structured.allocation_proofs import (
    bound_physical_allocations,
    represented_allocation_issues,
)
from scione.structured.material_directions import directional_coverage
from scione.structured.models import (
    AtomicClaim,
    ClaimCheck,
    NormalizedRequirement,
    StructuredComparison,
)
from scione.structured.planning import is_planning_instruction

_UNIT_FACTORS = {
    "°C": ("temperature", Decimal(1)),
    "h": ("duration", Fraction(1)),
    "min": ("duration", Fraction(1, 60)),
    "s": ("duration", Fraction(1, 3600)),
    "days": ("duration", Fraction(24)),
    "day": ("duration", Fraction(24)),
    "minutes": ("duration", Fraction(1, 60)),
    "hours": ("duration", Fraction(1)),
    "µm": ("length", Decimal(1)),
    "μm": ("length", Decimal(1)),
    "mm": ("length", Decimal(1000)),
    "cm": ("length", Decimal(10000)),
}


def _explicit_absence_of_acceptance_limit(claim: AtomicClaim) -> bool:
    """A source declaring no acceptance limit creates no lab demand.

    This is a complete, closed statement about missing customer criteria. It
    does not apply to prohibitions, an unstated lab capability, or a clause
    containing any additional constraint. The source note remains inspectable.
    """
    return not any(
        value is not None for value in (claim.value, claim.minimum, claim.maximum)
    ) and bool(
        re.fullmatch(
            r"\s*no\s+(?:(?:specimen|customer|test)\s+)?"
            r"(?:acceptance\s+(?:limit|criterion|criteria)|acceptance\s+requirement)"
            r"\s+(?:is|are)\s+(?:specified|stated|provided)"
            r"(?:\s+in\s+(?:this|the)\s+"
            r"(?:specification|document|request|section|example|demonstration))?\s*[.;]?\s*",
            claim.raw_text,
            re.I,
        )
    )


def _context_matches(request: AtomicClaim, declaration: AtomicClaim) -> bool:
    return contexts_match(request, declaration)


def _factor(request: AtomicClaim, declaration: AtomicClaim) -> Fraction | None:
    from scione.parameters.units import resolve_unit

    if request.unit is not None and request.unit == declaration.unit:
        return Fraction(1)
    # Counts can be expressed without repeating the parameter's own count label.
    # This does not make a missing physical unit (such as hours) comparable.
    count_units = {
        "cycles": {None, "cycle", "cycles"},
        "measurement_locations": {None, "location", "locations"},
        "specimen_count": {None, "specimen", "specimens", "sample", "samples"},
        "panel_count": {None, "panel", "panels"},
    }
    units = count_units.get(request.parameter_id)
    if (
        request.parameter_id == declaration.parameter_id
        and units is not None
        and request.unit in units
        and declaration.unit in units
    ):
        return Fraction(1)
    first = resolve_unit(request.unit)
    second = resolve_unit(declaration.unit)
    # A multiplicative fallback cannot apply affine temperature offsets. The
    # registered temperature policy handles those explicitly. Unknown custom
    # units still compare only by exact literal identity above.
    if (
        first is not None
        and second is not None
        and first.dimension == second.dimension
        and first.offset == second.offset == 0
    ):
        return first.factor / second.factor
    return None


def _points(claim: AtomicClaim) -> tuple[Decimal | None, Decimal | None]:
    if claim.operator == "one_of":
        return min(claim.values), max(claim.values)
    if claim.minimum is not None or claim.maximum is not None:
        return claim.minimum, claim.maximum
    if claim.value is not None:
        tolerance = claim.tolerance or Decimal(0)
        return claim.value - tolerance, claim.value + tolerance
    return None, None


def _one(request: AtomicClaim, declaration: AtomicClaim) -> tuple[str, str]:
    if (
        request.kind == "criterion"
        and request.operator in {"required", "text"}
        and declaration.kind == "reporting"
    ):
        return (
            "unknown",
            "A qualitative acceptance requirement needs an explicit assessment policy; "
            "a reporting declaration alone does not establish that it can be assessed "
            "or that the specimen passes.",
        )
    typed = evaluate_pair(request, declaration)
    if typed is not None:
        return typed.status, typed.reason
    if declaration.availability == "unknown" or declaration.normalization_state == "unresolved":
        return "unknown", "The lab has not declared a usable value for this requirement."
    if declaration.availability == "unsupported":
        if unavailability_applies(request, declaration):
            return "gap", "The lab explicitly declares this output or condition unavailable."
        return (
            "unknown",
            "The unavailable declaration does not establish unavailability "
            "of the requested value or resource.",
        )
    if request.operator == "required":
        if (
            request.kind == "reporting"
            and declaration.kind == "reporting"
            and declaration.operator not in {"required", "text"}
        ):
            return "supported", "The lab explicitly declares this measurable/reportable output."
        if declaration.operator in {"required", "text"}:
            left = exact_text_identity(request.text_value)
            right = exact_text_identity(declaration.text_value)
            if left and left == right:
                return (
                    "supported",
                    "The requested item is explicitly included in the lab declaration.",
                )
        return (
            "unknown",
            "The declaration does not establish the requested item in the same context.",
        )
    if request.operator == "text":
        left = exact_text_identity(request.text_value or request.raw_text)
        right = exact_text_identity(declaration.text_value or declaration.raw_text)
        if left == right:
            return "supported", "The requested value matches the lab's explicit declaration."
        return "unknown", "The wording differs; a matching declaration has not been established."
    if declaration.operator in {"required", "text"}:
        return "unknown", "A numeric operating range or reportable output range is not recorded."
    if declaration.operator == "=" and declaration.tolerance and declaration.kind == "condition":
        return "unknown", "A nominal setting with tolerance does not establish a selectable range."
    factor = _factor(request, declaration)
    if factor is None:
        return "unknown", "The units or measurement scales do not establish a valid comparison."
    if request.operator in {"<", ">"}:
        return (
            "unknown",
            "A strict boundary needs the lab's measurement resolution or a reviewed limit.",
        )
    if request.operator in {"<=", ">="} and request.kind == "condition":
        return (
            "unknown",
            "The operational inequality does not specify a complete requested operating range.",
        )
    low, high = _points(request)
    low = Fraction(low) * factor if low is not None else None
    high = Fraction(high) * factor if high is not None else None
    cap_low, cap_high = _points(declaration)
    if low is None or high is None:
        return "unknown", "The requested range has an unspecified boundary."
    if cap_low is None and cap_high is None:
        return "unknown", "No comparable lab range is recorded."
    if declaration.operator == "range" and (cap_low is None or cap_high is None):
        if (cap_low is not None and low < cap_low) or (cap_high is not None and high > cap_high):
            return "gap", "The request exceeds a recorded lab range boundary."
        return "unknown", "One boundary of the lab's range is not recorded."
    if declaration.operator == "one_of":
        request_points = (
            [Fraction(value) * factor for value in request.values]
            if request.operator == "one_of"
            else [low, high]
        )
        covered = low == high or request.operator == "one_of"
        covered = covered and all(value in declaration.values for value in request_points)
    elif declaration.operator in {"<=", "<", ">=", ">"}:
        return (
            "unknown",
            "The lab's open-ended declaration needs a reviewed operating/reporting range.",
        )
    else:
        covered = (cap_low is None or low >= cap_low) and (cap_high is None or high <= cap_high)
    if covered:
        if request.kind == "criterion":
            return (
                "supported",
                "The lab can measure/report the requested threshold or scale; "
                "specimen pass/fail is not predicted.",
            )
        return (
            "supported",
            "The requested value or range is covered by this lab declaration in the same stage.",
        )
    return "gap", "The requested value or range lies outside the lab's declared capability."


def compare_requirement(
    normalized: NormalizedRequirement,
    capability_claims: list[AtomicClaim],
    method_status: Literal["supported", "gap", "unknown"] = "supported",
    *,
    original_declarations: dict[str, AtomicClaim] | None = None,
) -> StructuredComparison:
    """Compare one test without borrowing limits from incompatible configurations.

    Callers must choose a single capability configuration. If claims carry
    different configuration IDs, each requested claim must be satisfied within
    one common configuration, rather than mixing useful limits across setups.
    """
    method_reasons = {
        "supported": "The requested test/method is present in the selected lab declaration.",
        "gap": "The requested test/method is not listed by this lab.",
        "unknown": "The requested test/method still needs an identity decision.",
    }
    checks = [
        ClaimCheck(
            id=f"{normalized.requirement_id}_method",
            parameter_id="test_method",
            label="Test / method",
            kind="method",
            requested=normalized.test_name,
            status=method_status,
            reason=method_reasons[method_status],
        )
    ]
    allocation_proofs = bound_physical_allocations(normalized)
    covered_issues = represented_allocation_issues(
        normalized.requirement_id, normalized, allocation_proofs
    ) if allocation_proofs else set()
    if any(issue not in covered_issues for issue in normalized.review_issues):
        checks.append(
            ClaimCheck(
                id=f"{normalized.requirement_id}_normalization_review",
                parameter_id=None,
                label="Source association needs review",
                kind="scope",
                requested="Confirm source stage, context and applicability",
                status="unknown",
                reason=(
                    "Some source quantities need their stage, context or applicability checked. "
                    "Review the source before confirming lab support."
                ),
                source_pages=sorted(
                    {page for claim in normalized.claims for page in claim.source_pages}
                ),
            )
        )
    # Work on canonical copies. Exported requirement/source claims retain their
    # original names, units and values for provenance and extraction evaluation.
    if original_declarations is None:
        original_declarations = {item.id: item for item in capability_claims}
    capability_claims = normalize_claims(capability_claims)
    selected_configs = {claim.configuration for claim in capability_claims if claim.configuration}
    operating_clauses = {
        claim.raw_text
        for claim in normalized.claims
        if claim.parameter_id in {"temperature", "duration", "relative_humidity", "cycles"}
        and claim.operator not in {"text", "required"}
    }
    approval_proofs = [
        action for action in normalized.normalization_actions
        if action.get("rule") == CUSTOMER_SIGNOFF_RULE
        and action.get("requirement_id") == normalized.requirement_id
    ]
    for source_claim in normalized.claims:
        claim = normalize_claim(source_claim)
        check = ClaimCheck(
            id=claim.id,
            parameter_id=claim.parameter_id,
            label=claim.label,
            kind=claim.kind,
            stage=claim.stage,
            unit=claim.unit,
            requested=claim.display_value,
            status="unknown",
            reason="The lab has no declaration for this parameter in the requested stage.",
            source_pages=claim.source_pages,
            requirement_claim=source_claim,
        )
        if proof := bound_customer_signoff(source_claim, approval_proofs):
            check.status = "informational"
            check.reason = (
                "Customer sign-off is required for release. "
                "The lab's test results and capability checks are assessed separately."
            )
            check.comparison_metadata = [proof]
            checks.append(check)
            continue
        if proof := allocation_proofs.get(source_claim.id):
            check.status = "informational"
            check.kind = "instruction"
            check.reason = (
                "The specification assigns specimens to groups. Keep these counts for planning."
            )
            check.comparison_metadata = [proof]
            checks.append(check)
            continue
        no_acceptance_limit = _explicit_absence_of_acceptance_limit(claim)
        workflow = (
            no_acceptance_limit
            or is_planning_instruction(claim)
            or (
                claim.kind == "instruction"
                and not any(
                    value is not None
                    for value in (claim.value, claim.minimum, claim.maximum, claim.tolerance)
                )
                and not claim.values
                and claim.raw_text not in operating_clauses
                and (legacy_approval_task(claim) or re.search(
                    r"deviations? before testing|"
                    r"retain.*raw observations|report panel.level|photos? of the grids|"
                    r"conceal.*failed panel|submit.*topcoat lots|from each lot.*coat|"
                    r"repeatable.*position map|"
                    r"assign.*baseline checks|dispute retention|may request.*ASTM|"
                    r"not declaring.*interchangeable|ASTM route.*approved|"
                    r"corresponding acceptance class",
                    claim.raw_text,
                    re.I,
                ))
            )
        )
        if workflow:
            check.status = "informational"
            check.reason = (
                (
                    "The customer states that no acceptance limit is specified; "
                    "this note does not require a separate lab capability."
                )
                if no_acceptance_limit
                else (
                    "Preparation, evidence or approval task retained for the lab's workflow; "
                    "this is not an automatic capability judgement."
                )
            )
            checks.append(check)
            continue
        if claim.normalization_state == "unresolved" or not claim.parameter_id:
            check.reason = (
                "This source clause has been retained but has not been normalized reliably."
            )
            checks.append(check)
            continue
        candidates = [
            item
            for item in capability_claims
            if item.parameter_id == claim.parameter_id
            and _context_matches(claim, item)
            and (
                item.kind == claim.kind or (claim.kind == "criterion" and item.kind == "reporting")
            )
        ]
        if claim.configuration:
            candidates = [
                item
                for item in candidates
                if item.configuration == claim.configuration
                or generic_reporting_unavailable(claim, item)
            ]
        elif len(selected_configs) > 1:
            check.reason = (
                "Several lab configurations are present. Select one configuration before comparing."
            )
            checks.append(check)
            continue
        if candidates:
            scale_proof = (
                bound_ph_interval(claim, normalized) if method_status == "supported" else None
            )
            assessments = []
            ph_scale_ids = set()
            for item in candidates:
                request = claim
                original = original_declarations.get(item.id)
                if (
                    scale_proof and original and absolute_ph_declaration(original)
                    and absolute_ph_declaration(item)
                ):
                    request = claim.model_copy(update={"unit": "pH"})
                    ph_scale_ids.add(item.id)
                assessments.append((item, *_one(request, item)))
            # Contradictory declarations need review, not a convenient positive.
            states = {state for _, state, _ in assessments}
            if "supported" in states and "gap" in states:
                check.status = "unknown"
                check.reason = "Lab declarations conflict for the same parameter and stage."
                check.declared = "; ".join(item.display_value for item, _, _ in assessments)
                check.capability_claim_ids = [item.id for item, _, _ in assessments]
            else:
                priority = {"supported": 0, "gap": 1, "unknown": 2}
                item, status, reason = min(assessments, key=lambda result: priority[result[1]])
                check.status = status
                check.reason = reason
                check.declared = item.display_value
                check.capability_claim_ids = [item.id]
                if item.id in ph_scale_ids:
                    check.comparison_metadata = [{**scale_proof, "capability_claim_id": item.id}]
            if check.status == "supported":
                fields = [
                    (original_declarations[item.id], state)
                    for item, state, _ in assessments if item.id in original_declarations
                ]
                coverage = directional_coverage(source_claim, fields)
                if coverage is not None:
                    complete, missing = coverage
                    if complete:
                        check.capability_claim_ids = [
                            field.id for field, state in fields if state == "supported"
                        ]
                    else:
                        check.status = "unknown"
                        directions = " and ".join(missing) or "each requested direction"
                        check.reason = f"Confirm the lab's reporting range for {directions}."
                        check.capability_claim_ids = []
                        check.declared = None
                        check.comparison_metadata.append({
                            "rule": "incomplete_measurement_directions",
                            "missing_directions": missing,
                        })
        checks.append(check)
    counts = {
        state: sum(item.status == state for item in checks)
        for state in ("supported", "gap", "unknown")
    }
    if method_status == "gap":
        status = "not_matched"
    elif counts["gap"]:
        status = "partially_matched" if counts["supported"] else "not_matched"
    elif counts["unknown"]:
        status = "needs_information"
    else:
        status = "fully_matched"
    return StructuredComparison(
        requirement_id=normalized.requirement_id,
        status=status,
        checks=checks,
        supported_count=counts["supported"],
        gap_count=counts["gap"],
        unknown_count=counts["unknown"],
    )
