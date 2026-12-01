"""Recover a submitted-lot count when an owned condition retains its whole instruction."""

import re
from hashlib import sha256

from scione.schemas import IngestedDocument
from scione.source_text import citation_contains, citation_text
from scione.specifications.atom_citations import literal_document_spans
from scione.specifications.models import CustomerExtraction, CustomerSubmittedLotsAction
from scione.structured.models import AtomicClaim
from scione.structured.planning import planning_quantities

_END = re.compile(r"(?<=[.!?])(?=\s|$)")
_SUBMIT = re.compile(r"\b(?:submit|provide|supply)\b", re.I)
_PLAN_TOPIC = (
    r"(?:sample|specimen|panel|batch|lot|material) "
    r"(?:build|submission|preparation|plan|boundaries|allocation|handling)"
)
_PLAN_HEADING = re.compile(
    rf"(?:^|\n)[ \t]*(?:\d+(?:\.\d+)*[.)]?[ \t]+)?(?:"
    rf"{_PLAN_TOPIC}(?: and {_PLAN_TOPIC})?|submission requirements)[ \t]*\n\s*\Z",
    re.I,
)
_CONDITIONAL = re.compile(
    r"\b(?:if|unless|where|example|optional|provisional|illustrat\w*|except\w*|historical|"
    r"obsolete|superseded|formerly|instead|alternative|only|subject to)\b",
    re.I,
)


def _submission_sentence(requirement):
    """Use an owned, unconditional nominal lot count, without inferring unassigned test scope."""
    statements = set()
    for field in requirement.conditions:
        if not _SUBMIT.search(field.raw_value) or not re.search(
            r"\blots?\b", field.raw_value, re.I
        ):
            continue
        if field.context or field.unit or _CONDITIONAL.search(field.raw_value):
            return None
        for sentence in _END.split(field.raw_value):
            sentence = sentence.strip()
            if not _SUBMIT.search(sentence):
                continue
            # Competing or qualified lot submissions defeat a single nominal count.
            if not re.search(r"\blots?\b", sentence, re.I):
                continue
            parsed = planning_quantities(sentence)
            if (
                not sentence.endswith(".")
                or len(parsed) != 1
                or parsed[0]["parameter_id"] != "submitted_lot_count"
                or parsed[0]["value"] <= 0
            ):
                return None
            statements.add(sentence)
    return statements.pop() if len(statements) == 1 else None


def _standalone_submission(pages, requirement, sentence):
    hits = literal_document_spans(pages, sentence)
    if len(hits) != 1:
        return None
    hit = hits[0]
    page = pages[hit.page]
    # No clipped negation/conditional before the imperative, or immediate exception after it.
    before = page[: hit.start]
    if before.strip() and not _PLAN_HEADING.search(before):
        previous = before.rstrip()
        if previous[-1] not in ".!?" or _CONDITIONAL.search(_END.split(previous)[-2]):
            return None
    following = _END.split(page[hit.end :].strip(), maxsplit=1)[0]
    if _CONDITIONAL.search(following):
        return None
    owners = [e for e in requirement.evidence if citation_contains(e.quote, sentence)]
    if {e.page for e in owners} != {hit.page} or not any(
        parent.start <= hit.start and hit.end <= parent.end
        for e in owners
        for parent in literal_document_spans({hit.page: page}, e.quote)
    ):
        return None
    return hit


def reconcile_submitted_lot_counts(
    extraction: CustomerExtraction,
    document: IngestedDocument,
) -> tuple[CustomerExtraction, list[CustomerSubmittedLotsAction]]:
    """Add only a missing planning atom on a fresh machine extraction with native fields."""
    result = extraction
    actions = []
    pages = {p.page_number: p.text for p in document.pages}
    for index, req in enumerate(extraction.requirements):
        if not req.atomic_claims or not (sentence := _submission_sentence(req)):
            continue
        if any(
            claim.normalization_state == "reviewed"
            or re.search(r"\b(?:lots?|batches|batch)\b", claim.unit or "", re.I)
            or re.search(
                r"(?:lot|batch).*(?:count|number|quantity)|(?:count|number|quantity).*"
                r"(?:lot|batch)",
                claim.parameter_id or "",
            )
            or citation_text(claim.raw_text).rstrip(".") == citation_text(sentence).rstrip(".")
            for claim in req.atomic_claims
        ):
            continue
        location = _standalone_submission(pages, req, sentence)
        if location is None:
            continue
        page, start, end = location.page, location.start, location.end
        quote = pages[page][start:end]
        [fact] = planning_quantities(sentence)
        digest = sha256(f"{page}\n{citation_text(quote)}".encode()).hexdigest()[:12]
        claim_id = f"{req.id}_submitted_lots_{digest}"
        if any(c.id == claim_id for c in req.atomic_claims):
            continue
        if result is extraction:
            result = extraction.model_copy(deep=True)
        result.requirements[index].atomic_claims.append(
            AtomicClaim(
                id=claim_id,
                kind="condition",
                operator="=",
                raw_text=quote,
                source_pages=[page],
                **fact,
            )
        )
        actions.append(
            CustomerSubmittedLotsAction(
                requirement_id=req.id,
                claim_id=claim_id,
                page=page,
                source_start=start,
                source_end=end,
                citation=quote,
            )
        )
    return result, actions
