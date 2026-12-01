"""Retain the two dimensions of a source-verified witness panel as one field."""

import hashlib
import re

from scione.schemas import IngestedDocument
from scione.source_text import citation_contains, citation_text
from scione.specifications.atom_citations import literal_document_spans
from scione.specifications.models import (
    CustomerExtraction,
    CustomerPanelSizeAction,
    RequirementEvidence,
)
from scione.structured.models import AtomicClaim
from scione.structured.planning import planning_quantities

_COUNT = r"(?:\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|a|an)"
_SIZE = r"[1-9]\d{0,4}(?:\.\d{1,4})?\s*[×x]\s*[1-9]\d{0,4}(?:\.\d{1,4})?\s*(?:mm|cm|in)"
_LOT = rf"{_COUNT} (?:(?:independently mixed|production|paint|topcoat|coating) )*(?:lots?|batches)"
_MATERIAL = r"(?:(?:grit-blasted|mild-steel|steel|metal|aluminium|aluminum|coated) )*"
_PANEL = re.compile(
    rf"(?:(?:From each (?:lot|batch),? )?(?:prepare|use|coat|submit|provide) "
    rf"|Each (?:delivery qualification|submission|delivery) (?:shall|must) include {_LOT}"
    rf"(?: on {_MATERIAL}(?:panels|witnesses))?, with )(?:(?:no less than|at least) )?"
    rf"{_COUNT}\s+(?:flat\s+)?(?P<size>{_SIZE})\s+"
    rf"{_MATERIAL}(?:panels?|witness(?:es)?)"
    r"(?: from each (?:lot|batch)| using the same (?:e-coat|basecoat|primer|topcoat)"
    r"(?:(?:, | and )(?:e-coat|basecoat|primer|topcoat))* as the (?:nominated|production) part)?",
    re.I,
)
_SETUP_HEADING = re.compile(
    r"(?:^|\n)[ \t]*\d+(?:\.\d+)*[.)][ \t]+(?:(?:panel|witness|specimen|sample|test) )?"
    r"(?:preparation|setup|build)(?: and lot boundaries)?[ \t]*\n",
    re.I,
)
_OTHER_PAIR = re.compile(r"\d\s*[×x]\s*\d", re.I)


def panel_setup_size(text: str) -> str | None:
    """Nominal, unlabelled sides of a panel to prepare. A minimum panel *count* is fine."""
    clause = citation_text(text).removesuffix(".")
    clause = re.sub(rf"^Submit {_LOT}\. ", "", clause, count=1, flags=re.I)
    instruction, separator, allocation = clause.partition(";")
    if separator and (
        not allocation.strip().casefold().startswith("assign ")
        or not planning_quantities(allocation.strip())
    ):
        return None
    match = _PANEL.fullmatch(instruction)
    return match["size"] if match else None


def _physical_instruction(text, start, end):
    """Recover sentence boundaries if the model quoted only its panel preparation phrase."""
    left = text[:start]
    boundaries = [m.end() for m in _SETUP_HEADING.finditer(left)]
    boundaries.extend(m.end() for m in re.finditer(r"[.!?](?=\s|$)", left))
    start = max(boundaries, default=0)
    while start < end and text[start].isspace():
        start += 1
    if not text[start:end].endswith("."):
        boundary = re.search(r"[.!?](?=\s|$)", text[end:])
        if boundary is None:
            return None
        end += boundary.end()
    instruction = text[start:end]
    size = panel_setup_size(instruction)
    return (start, end, instruction, size) if size else None


def reconcile_panel_dimensions(extraction: CustomerExtraction, document: IngestedDocument):
    """Use a complete owned condition plus its unique physical PDF location on fresh runs."""
    result = extraction
    actions = []
    pages = {p.page_number: p.text for p in document.pages}
    for index, req in enumerate(extraction.requirements):
        if any(
            c.parameter_id
            in {
                "specimen_dimensions",
                "panel_size",
                "panel_width",
                "panel_length",
            }
            for c in req.atomic_claims
        ):
            continue
        candidates = [
            v
            for v in req.conditions
            if _OTHER_PAIR.search(v.raw_value)
            and re.search(r"\b(?:panel|witness)", v.raw_value, re.I)
        ]
        if len(candidates) != 1:
            continue
        condition = candidates[0]
        if condition.unit or condition.context:
            continue
        clause = condition.raw_value.strip()
        other_clauses = [v.raw_value for v in req.conditions if v is not condition]
        other_clauses += [*req.applicability, *req.special_instructions]
        if any(
            _OTHER_PAIR.search(other) and re.search(r"\b(?:panel|witness)", other, re.I)
            for other in other_clauses
        ):
            continue  # Separate or amended panel setups need an explicit context.
        hits = literal_document_spans(pages, clause)
        if len(hits) != 1:
            continue
        hit = hits[0]
        text = pages[hit.page]
        instruction = _physical_instruction(text, hit.start, hit.end)
        if instruction is None:
            continue
        start, end, physical, size = instruction
        if {e.page for e in req.evidence if citation_contains(e.quote, clause)} != {hit.page}:
            continue
        existing = [c for c in req.atomic_claims if c.parameter_id == "panel_dimensions"]
        owners = [
            c
            for c in (existing or req.atomic_claims)
            if c.parameter_id in {"panel_shape", "panel_dimensions"}
            and c.kind == "condition"
            and c.operator == "text"
            and c.stage in {"general", "preparation"}
            and c.availability == "supported"
            and c.normalization_state == "parsed"
            and not (c.configuration or c.sequence or c.source_context or c.values)
            and all(v is None for v in (c.value, c.minimum, c.maximum, c.tolerance))
            and (
                not c.unit
                or (
                    c.parameter_id == "panel_dimensions"
                    and re.search(r"[a-z]+$", size, re.I)[0] == c.unit
                )
            )
            and c.source_pages == [hit.page]
            and citation_contains(clause, c.raw_text)
            and citation_contains(c.raw_text, size)
        ]
        if len(owners) != 1 or len(existing) > 1:
            continue
        owner = owners[0]
        original_value = citation_text(owner.text_value or "")
        if existing and original_value != size:
            continue
        replace = bool(
            existing or re.fullmatch(re.escape(size) + r"\s+panels?", original_value, re.I)
        )
        if not replace and original_value.casefold() not in {
            "flat",
            "flat panel",
            "flat panels",
            "flat_panel",
        }:
            continue
        digest = hashlib.sha256((owner.id + "\n" + clause).encode()).hexdigest()[:12]
        claim_id = owner.id if replace else f"{req.id}_panel_size_{digest}"
        if not replace and any(c.id == claim_id for c in req.atomic_claims):
            continue
        atom = AtomicClaim(
            id=claim_id,
            parameter_id="panel_dimensions",
            label="Panel dimensions",
            kind="condition",
            stage="preparation",
            operator="text",
            text_value=size,
            raw_text=physical,
            source_pages=[hit.page],
        )
        if atom == owner:
            continue
        if result is extraction:
            result = extraction.model_copy(deep=True)
        revised = result.requirements[index]
        atoms = revised.atomic_claims
        if not any(
            e.page == hit.page and citation_contains(e.quote, physical) for e in revised.evidence
        ):
            revised.evidence.append(RequirementEvidence(page=hit.page, quote=physical))
        if replace:
            atoms[req.atomic_claims.index(owner)] = atom
        else:
            atoms.append(atom)
        actions.append(
            CustomerPanelSizeAction(
                action=(
                    "verified_panel_setup"
                    if existing
                    else "corrected_dimension_identity"
                    if replace
                    else "added_panel_dimensions"
                ),
                requirement_id=req.id,
                claim_id=claim_id,
                source_claim_id=owner.id,
                page=hit.page,
                source_start=start,
                source_end=end,
                citation=physical,
            )
        )
    return result, actions
