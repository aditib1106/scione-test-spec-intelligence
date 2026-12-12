"""A named absolute pH interval can omit the scale after the endpoints."""

import re
from decimal import Decimal

from scione.source_text import citation_contains, citation_text
from scione.specifications.atom_citations import literal_document_spans

_RULE = "source_named_absolute_ph_interval"
_N = r"[+-]?\d{1,8}(?:\.\d{1,8})?"
_BOUNDS = rf"(?P<low>{_N})\s*(?:[-–—]|to|and)\s*(?P<high>{_N})"
_ABSOLUTE = re.compile(
    rf"(?:At {_N}(?:\s*±\s*{_N})?\s*°[CF],? )?"
    rf"(?:(?:the )?(?:acceptable|required|permitted) pH (?:interval|range) is |"
    rf"(?:the )?pH (?:must|shall) be (?:between |from )){_BOUNDS}\.?", re.I,
)
_INDEPENDENT_DRIFT = re.compile(
    rf",\s*and the (?:change|drift) between (?:the )?[\w -]{{1,50}}? and "
    rf"(?:the )?[\w -]{{1,50}}? must (?:be no greater than|not exceed) {_N} pH units?\.(?=\s|$)",
    re.I,
)
_LAB_LABEL = re.compile(
    r"(?:(?:water|sample|solution) )?pH(?: (?:measurement|reporting) range)?", re.I
)


def _range_claim(claim, kind):
    return (
        claim.parameter_id == "ph" and claim.kind == kind and claim.operator == "range"
        and claim.availability == "supported" and claim.normalization_state != "unresolved"
        and claim.minimum is not None and claim.maximum is not None and not claim.values
        and claim.value is None and claim.tolerance is None and claim.text_value is None
    )


def ph_interval_actions(requirement, document):
    pages = {page.page_number: page.text for page in document.pages}
    actions = []
    for claim in requirement.atomic_claims:
        if (
            not _range_claim(claim, "criterion") or claim.unit is not None
            or claim.stage not in {"general", "measurement"} or claim.configuration
            or claim.sequence is not None or len(claim.source_pages) != 1
        ):
            continue
        match = _ABSOLUTE.fullmatch(citation_text(claim.raw_text))
        if not match or (Decimal(match["low"]), Decimal(match["high"])) != (
            claim.minimum, claim.maximum,
        ):
            continue
        hits = literal_document_spans(pages, claim.raw_text)
        if len(hits) != 1 or claim.source_pages != [hits[0].page]:
            continue
        hit = hits[0]
        if not any(e.page == hit.page and citation_contains(e.quote, claim.raw_text)
                   for e in requirement.evidence):
            continue
        text = pages[hit.page]
        prefix, remainder = text[:hit.start].rstrip(), text[hit.end:]
        suffix = citation_text(remainder)
        if prefix and prefix[-1] not in ".!?":
            continue
        # Require a complete affirmative physical clause. A following drift limit
        # is a separate quantity and must still receive its own comparison.
        if claim.raw_text.rstrip().endswith("."):
            if remainder and not remainder[0].isspace():
                continue  # A clipped decimal point is not a sentence terminator.
        elif (suffix and not re.match(r"^\.(?:\s|$)", suffix)
              and not _INDEPENDENT_DRIFT.match(suffix)):
            continue
        actions.append({
            "rule": _RULE, "requirement_id": requirement.id, "field": "unit",
            "source_claim_id": claim.id, "source_page": hit.page, "source_start": hit.start,
            "source_end": hit.end, "source_quote": text[hit.start:hit.end],
            "minimum": str(claim.minimum), "maximum": str(claim.maximum), "canonical": "pH",
            "stage": claim.stage, "source_context": claim.source_context,
        })
    return actions


def bound_ph_interval(claim, normalized):
    if (
        not _range_claim(claim, "criterion") or claim.unit is not None
        or claim.configuration or claim.sequence is not None
    ):
        return None
    endpoints = (str(claim.minimum), str(claim.maximum))
    return next((
        a for a in normalized.normalization_actions
        if a.get("rule") == _RULE and a.get("requirement_id") == normalized.requirement_id
        and [a.get("source_page")] == claim.source_pages
        and (a.get("stage"), a.get("source_context")) == (claim.stage, claim.source_context)
        and citation_text(a.get("source_quote", "")) == citation_text(claim.raw_text)
        and (a.get("minimum"), a.get("maximum")) == endpoints
    ), None)


def absolute_ph_declaration(claim):
    if (
        not _range_claim(claim, "reporting") or claim.unit != "pH"
        or claim.stage not in {"general", "measurement"} or not _LAB_LABEL.fullmatch(claim.label)
        or (claim.source_context and re.search(
            r"\b(?:delta|drift|change|difference)\b|Δ", claim.source_context, re.I
        ))
    ):
        return False
    match = re.fullmatch(
        re.escape(claim.label) + rf"\s*:\s*{_BOUNDS}\s*pH"
        + r"(?:\. Offered phase: (?:general|measurement))?\.?", citation_text(claim.raw_text),
    )
    return bool(match and (Decimal(match["low"]), Decimal(match["high"])) == (
        claim.minimum, claim.maximum,
    ))
