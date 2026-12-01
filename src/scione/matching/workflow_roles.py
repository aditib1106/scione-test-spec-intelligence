"""Separate source-backed sample/project obligations from machine capability."""

import re
from collections import defaultdict

from scione.parameters.units import resolve_unit
from scione.source_text import citation_contains
from scione.structured.allocation_proofs import (
    compound_allocation_proofs,
    represented_allocation_issues,
)


def compound_sample_plan_proofs(source):
    return compound_allocation_proofs(source.requirement, source.normalized)


def compound_plan_review_issues(source, proofs):
    return represented_allocation_issues(source.requirement.id, source.normalized, proofs)


def planning_role_problem(claim, source):
    from scione.structured.normalization import known_source_fact_problem

    if claim.normalization_state == "unresolved" or claim.kind not in {
        "condition",
        "scope",
        "instruction",
    }:
        return "Only usable specimen-submission/allocation facts can be sample planning."
    text = " ".join(
        (claim.label, claim.parameter_id or "", claim.raw_text, claim.source_context or "")
    )
    unit = resolve_unit(claim.unit)
    count = bool(unit and unit.dimension in {"panels", "specimens"}) or claim.unit in {
        "lots",
        "batches",
    }
    if not count or not re.search(
        r"lot|batch|panel|specimen|sample|coupon|批|试样|样品|试板", text, re.I
    ):
        return "This quantity is not a specimen or lot count."
    values = [
        v for v in (claim.value, claim.minimum, claim.maximum, *claim.values) if v is not None
    ]
    if not values or any(v < 0 or v != v.to_integral_value() for v in values):
        return "Sample planning needs an explicit whole-number source count."
    if not re.search(
        r"submit|suppl|from each|per lot|assign|allocat|reserv|retention|customer|lots?|batches?|"
        r"提交|提供|每批|留样|试件",
        text,
        re.I,
    ):
        return "The source does not identify submission or allocation planning."
    if re.search(
        r"simultaneous|concurrent|at once|chamber load|holder capacity|per cycle|"
        r"同时|容量|单次负载",
        text,
        re.I,
    ):
        return "An execution or simultaneous-load limit must remain a capability comparison."
    pages = {
        e.page for e in source.requirement.evidence if citation_contains(e.quote, claim.raw_text)
    }
    if not claim.source_pages or not set(claim.source_pages) <= pages:
        return "Sample planning needs the complete located customer quotation."
    if known_source_fact_problem(claim, source.requirement):
        return "Sample planning must retain the source quantity, unit and operator."
    return None


def mark_project_obligations(requirements):
    """A repeated complete delivery instruction belongs to the project once.

    No numeric/execution fact is reclassified. All originals stay stored, and
    this marker never establishes that the lab can perform another test.
    """
    groups = defaultdict(list)
    for row in requirements:
        for claim in row.normalized.claims:
            if (
                claim.kind not in {"instruction", "reporting"}
                or claim.operator not in {"text", "required"}
                or claim.normalization_state == "unresolved"
                or re.search(r"\d|[°±≤≥]", claim.raw_text)
                or not re.match(
                    r"\s*(?:report|record|provide|submit|deliver)\b", claim.raw_text, re.I
                )
            ):
                continue
            pages = {
                e.page
                for e in row.requirement.evidence
                if citation_contains(e.quote, claim.raw_text)
            }
            if claim.source_pages and set(claim.source_pages) <= pages:
                groups[" ".join(claim.raw_text.split())].append((row, claim))
    for text, owners in groups.items():
        if len({row.requirement.id for row, _ in owners}) < 2:
            continue
        for row, claim in owners:
            row.normalized.normalization_actions.append(
                {
                    "rule": "shared_project_delivery_instruction",
                    "claim_id": claim.id,
                    "source_quote": text,
                    "source_pages": list(claim.source_pages),
                    "owner_requirement_ids": sorted({r.requirement.id for r, _ in owners}),
                    "establishes_lab_support": False,
                }
            )
