"""Prove the complete counts and destinations in an explicitly retained sample allocation."""

import re
from decimal import Decimal

from scione.parameters.registry import resolve_definition
from scione.source_text import citation_contains, citation_text
from scione.structured.models import AtomicClaim
from scione.structured.planning import planning_quantities

PHYSICAL_ALLOCATION_RULE = "physical_sample_allocation"


def allocation_contents(claim):
    """Only a complete allocation instruction qualifies; retain every count/destination."""
    if (
        claim.kind not in {"condition", "instruction", "scope"}
        or claim.operator not in {"text", "required"}
        or claim.normalization_state == "unresolved" or claim.availability != "supported"
        or claim.stage != "general" or claim.configuration or claim.sequence is not None
        or claim.unit or claim.values or not claim.text_value or not claim.source_pages
        or any(v is not None for v in (claim.value, claim.minimum, claim.maximum, claim.tolerance))
        or citation_text(claim.raw_text) != citation_text(claim.text_value)
    ):
        return None
    # Do not reinterpret an explicitly identified measurement or resource as planning.
    if resolve_definition(claim.parameter_id) or resolve_definition(claim.label):
        return None
    allocations = planning_quantities(claim.raw_text)
    if len(allocations) < 2 or any(
        item["parameter_id"] != "sample_allocation" for item in allocations
    ):
        return None
    return [{**item, "value": str(item["value"])} for item in allocations]


def bound_physical_allocations(normalized):
    """The normalizer may renumber source atoms. Rebind only unchanged physical statements."""
    proofs = [
        p for p in normalized.normalization_actions
        if p.get("rule") == PHYSICAL_ALLOCATION_RULE
        and p.get("requirement_id") == normalized.requirement_id
    ]
    result = {}
    if not proofs:
        return result
    for claim in normalized.claims:
        if not (allocations := allocation_contents(claim)):
            continue
        eligible = [
            p for p in proofs if p.get("source_pages") == claim.source_pages
            and p.get("allocations") == allocations
            and p.get("source_context") == claim.source_context
            and citation_text(p.get("source_quote") or "") == citation_text(
                claim.raw_text.strip().rstrip(".;")
            )
        ]
        if len(eligible) == 1:
            result[claim.id] = eligible[0]
    return result


def compound_allocation_proofs(requirement, normalized):
    """Prefer PDF-backed plans, retaining the historical proof for saved snapshots."""
    result = bound_physical_allocations(normalized)
    for claim in normalized.claims:
        if claim.id in result or claim.parameter_id not in {
            "panel_allocation", "sample_allocation"
        }:
            continue
        allocations = allocation_contents(claim)
        if not allocations:
            continue
        pages = {e.page for e in requirement.evidence if citation_contains(e.quote, claim.raw_text)}
        if set(claim.source_pages) <= pages:
            result[claim.id] = {
                "rule": "source_bound_compound_sample_allocation", "source_quote": claim.raw_text,
                "source_pages": list(claim.source_pages), "allocations": allocations,
                "establishes_lab_support": False,
            }
    return result


def represented_allocation_issues(requirement_id, normalized, proofs):
    """Identify only quantity-audit issues proved by those same full clauses.

    This does not clear a requirement-wide warning, infer an omitted number or
    suppress any other audit. Original source facts and original audits stay in
    the immutable matching snapshot.
    """
    resolved = set()
    for action in normalized.normalization_actions:
        if action.get("rule") != "native_source_clause_audit":
            continue
        clause = action.get("source_clause", "").strip().rstrip(".;")
        matching = [
            proof for proof in proofs.values()
            if set(action.get("source_pages", [])) <= set(proof["source_pages"])
            and citation_contains(clause, proof["source_quote"].strip().rstrip(".;"))
            and citation_contains(proof["source_quote"].strip().rstrip(".;"), clause)
        ]
        if len(matching) != 1:
            continue
        proof = matching[0]
        expected = [
            (Decimal(row["value"]), row["source_context"]) for row in proof["allocations"]
        ]
        try:
            proposed = [AtomicClaim.model_validate(row) for row in action["parser_proposals"]]
        except (KeyError, ValueError, TypeError):
            continue
        if (
            len(proposed) != len(expected)
            or any(row.parameter_id != "sample_allocation" or row.operator != "="
                   or row.unit is not None for row in proposed)
            or [(row.value, row.source_context) for row in proposed] != expected
        ):
            continue
        values = {value for value, _scope in expected}
        audit_issues = [
            re.fullmatch(r"Unrepresented source quantity: (\d+(?:\.\d+)?)\.", issue)
            for issue in action.get("issues", [])
        ]
        if any(issue is None or Decimal(issue[1]) not in values for issue in audit_issues):
            continue
        prefix = f"{requirement_id} {action.get('audit_id')}: "
        for issue in normalized.review_issues:
            if not issue.startswith(prefix):
                continue
            quantity = re.fullmatch(r"Unrepresented source quantity: (\d+(?:\.\d+)?)\.",
                                    issue[len(prefix):])
            if (quantity and Decimal(quantity[1]) in values
                    and issue[len(prefix):] in action.get("issues", [])):
                resolved.add(issue)
    return resolved
