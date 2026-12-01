"""Resolve which object owns a length when a generic specimen label contradicts the PDF."""

import re

from scione.parameters import resolve_definition
from scione.parameters.units import canonical_unit_name, resolve_unit
from scione.schemas import IngestedDocument
from scione.specifications.atom_citations import literal_document_spans
from scione.specifications.models import (
    CustomerExtraction,
    CustomerFeatureLengthAction,
)
from scione.structured.lexical_grounding import source_quantities
from scione.structured.models import AtomicClaim

_SCRIBE = r"(?:through[ -]film\s+(?:cut|scribe)|scribe)"
_ARTICLE = r"(?:a|one)\s+(?:single\s+)?(?:straight\s+)?"
_PANEL_LOCATION = (
    r"(?:\s+on\s+(?:the\s+cent(?:re|er)line\s+of\s+)?"
    r"(?:(?:each|every|all|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+)?"
    r"(?:panels?|specimens?|coupons?|witness(?:es)?)(?:\s+per\s+(?:lot|batch))?)?"
)
_SCRIBE_LENGTH = re.compile(
    rf"(?:{_ARTICLE}{_SCRIBE}\s*,?\s*<length>\s+long\s*,?\s+is\s+required|"
    rf"{_SCRIBE}\s+length\s*[:=]\s*<length>|"
    rf"(?:make|create)\s+{_ARTICLE}(?:<length>\s+long\s+{_SCRIBE}|"
    rf"{_SCRIBE}\s*,?\s*<length>\s+long)){_PANEL_LOCATION}\.?", re.I,
)
_MAPPING_SECTION = re.compile(
    r"\b(?:retain|preserve|reserve)\s+(?:a\s+)?(?:matching\s+)?<length>\s+"
    r"section\s+for\s+thickness\s+mapping\.?", re.I,
)
_QUALIFIER = re.compile(
    r"\b(?:not|no|except|unless|instead|optional|if|alternatively|or|estimated|"
    r"approximately|example|illustrative|obsolete|previously|formerly|only if|where|"
    r"excepting|prohibited|historical)\b|n['’]t\b", re.I,
)
_SENTENCE_END = re.compile(r"(?<=[.!?])(?:\s+|$)|\n\s*\n")


def _feature(claim: AtomicClaim) -> str | None:
    label = resolve_definition(claim.label)
    if (claim.parameter_id != "specimen_length" or not label or label.id != claim.parameter_id
            or claim.kind != "condition" or claim.stage not in {"general", "preparation"}
            or claim.normalization_state != "parsed" or claim.availability != "supported"
            or claim.operator != "=" or claim.value is None or claim.value <= 0
            or claim.minimum is not None or claim.maximum is not None or claim.values
            or claim.configuration or claim.sequence is not None
            or len(set(claim.source_pages)) != 1):
        return None
    if not re.search(r"\b(?:scribe|cut|mapping)\b", claim.raw_text, re.I):
        return None
    text = " ".join(claim.raw_text.split())
    if (claim.text_value and " ".join(claim.text_value.split()) not in text) or re.search(
        r"\b(?:panel|specimen|coupon) (?:length|width)\b", claim.source_context or "", re.I
    ):
        return None
    lengths = [q for q in source_quantities(text) if resolve_unit(q.unit, dimension="length")]
    if (len({q.expression_span for q in lengths}) != 1
            or any(q.ambiguity or q.operator_ambiguity or q.operator not in {None, "="}
                   or q.unit != canonical_unit_name(claim.unit) for q in lengths)):
        return None
    fields = [(q.role, q.value) for q in lengths]
    expected = [("value", claim.value)]
    if claim.tolerance is not None:
        expected.append(("tolerance", claim.tolerance))
    if fields != expected:
        return None
    start, end = lengths[0].expression_span
    masked = text[:start] + "<length>" + text[end:]
    if _SCRIBE_LENGTH.fullmatch(masked):
        return "scribe_length"
    if _MAPPING_SECTION.fullmatch(masked):
        return "mapping_section_length"
    return None


def reconcile_feature_lengths(
    extraction: CustomerExtraction, document: IngestedDocument,
) -> tuple[CustomerExtraction, list[CustomerFeatureLengthAction]]:
    """Relabel only source-located, numerically unchanged machine claims."""
    pages = {page.page_number: page.text for page in document.pages}
    actions = []
    result = extraction
    for requirement_index, requirement in enumerate(extraction.requirements):
        for claim_index, claim in enumerate(requirement.atomic_claims):
            target = _feature(claim)
            if not target or any(c.parameter_id == target for c in requirement.atomic_claims):
                continue
            hits = literal_document_spans(pages, claim.raw_text)
            if len(hits) != 1 or set(claim.source_pages) != {hits[0].page}:
                continue
            hit = hits[0]
            text = pages[hit.page]
            citation = text[hit.start:hit.end]
            # Check the whole physical sentence, including qualifying text the model omitted.
            before = _SENTENCE_END.split(text[:hit.start])[-1]
            after = "" if citation.rstrip().endswith((".", "!", "?")) else (
                _SENTENCE_END.split(text[hit.end:], maxsplit=1)[0]
            )
            # One retained section may be the second imperative of a coordinated
            # sentence. Other prefixes or clipped numerical phrases cannot prove a
            # new instruction. Retain the original when the model omitted a suffix.
            coordinated = target == "mapping_section_length" and re.search(
                r",\s*and\s*$", before, re.I
            )
            if ((before.strip() and not coordinated) or after.strip() not in {"", ".", "!", "?"}
                    or _QUALIFIER.search(before + citation + after)
                    or _QUALIFIER.search(claim.source_context or "")):
                continue
            if not any(
                parent.start <= hit.start and parent.end >= hit.end
                for evidence in requirement.evidence if evidence.page == hit.page
                for parent in literal_document_spans({hit.page: text}, evidence.quote)
            ):
                continue
            if result is extraction:
                result = extraction.model_copy(deep=True)
            fixed = result.requirements[requirement_index].atomic_claims[claim_index]
            fixed.parameter_id, fixed.label = target, resolve_definition(target).label
            actions.append(CustomerFeatureLengthAction(
                requirement_id=requirement.id, claim_id=claim.id, previous_label=claim.label,
                parameter_id=target, page=hit.page, citation=citation,
                source_start=hit.start, source_end=hit.end,
            ))
    return result, actions
