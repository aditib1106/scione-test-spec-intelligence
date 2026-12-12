"""Bind voltage and its DC mode to an applied setting and the selected lab range."""

import re
from decimal import Decimal

from scione.schemas import IngestedDocument
from scione.specifications.atom_citations import literal_document_spans
from scione.specifications.models import CustomerRequirement
from scione.structured.models import AtomicClaim, NormalizedRequirement

_RULE = "physical_applied_dc_voltage"
_VOLTAGE_FIELDS = {"voltage", "test_voltage", "applied_voltage"}
_NUMBER = r"(?:0|[1-9]\d{0,11})(?:\.\d{1,10})?"
_SETTING = re.compile(rf"\b[Aa]pply\s+({_NUMBER})\s*V\s+DC(?=\s*[,;.!?]|\s*$)")
_VOLTAGE_QUANTITY = re.compile(
    rf"(?<![\w.]){_NUMBER}\s*(?:[uµμmkMG]?V|(?:micro|milli|kilo|mega)?volts?)\b", re.I,
)
_LABEL = re.compile(r"DC (?:(?:insulation|applied|test|operating) ){0,3}voltage", re.I)
_QUALIFIED = re.compile(
    r"\b(?:if|unless|optional|alternativ\w*|instead|historical|obsolete|example|not|no|or|"
    r"never|only|except\w*|limit|calibrat\w*|ramp\w*|peak|puls\w*|RMS|AC|frequency|"
    r"offset|bias|ripple|superimpos\w*|alternating|at least|at most|"
    r"up to|maximum|minimum)\b|n['’]t\b|[±<>≤≥/~]",
    re.I,
)
_BOUNDARY = re.compile(r"(?<=[.!?])\s+")


def applied_voltage_actions(
    requirement: CustomerRequirement, document: IngestedDocument
) -> list[dict]:
    pages = {p.page_number: p.text for p in document.pages}
    actions = []
    for claim in requirement.atomic_claims:
        if (
            claim.parameter_id not in _VOLTAGE_FIELDS
            or claim.unit != "V DC"
            or claim.kind != "condition"
            or claim.stage != "measurement"
            or claim.operator != "="
            or claim.value is None
            or claim.value <= 0
            or claim.tolerance is not None
            or claim.normalization_state == "unresolved"
            or claim.text_value
            or claim.configuration
            or claim.sequence is not None
        ):
            continue
        settings = list(_SETTING.finditer(claim.raw_text))
        if len(settings) != 1 or Decimal(settings[0][1]) != claim.value:
            continue
        hits = literal_document_spans(pages, claim.raw_text)
        if len(hits) != 1 or set(claim.source_pages) != {hits[0].page}:
            continue
        hit = hits[0]
        text = pages[hit.page]
        if not any(
            parent.start <= hit.start and parent.end >= hit.end
            for e in requirement.evidence
            if e.page == hit.page
            for parent in literal_document_spans({hit.page: text}, e.quote)
        ):
            continue
        prefix = _BOUNDARY.split(text[: hit.start])[-1]
        suffix = (
            _BOUNDARY.split(text[hit.end :], maxsplit=1)[0]
            if (not claim.raw_text.endswith((".", "!", "?")))
            else ""
        )
        sentence = " ".join((prefix + text[hit.start : hit.end] + suffix).split())
        if (
            not re.match(r"^(?:(?:[Cc]onnect|[Aa]ttach)\b[^;.!?]{1,120},\s*)?[Aa]pply\b", sentence)
            or not _SETTING.search(sentence)
            or _QUALIFIED.search(sentence)
            or len(re.findall(r"\bDC\b", sentence)) != 1
            or len(_VOLTAGE_QUANTITY.findall(sentence)) != 1
        ):
            continue
        actions.append(
            {
                "rule": _RULE,
                "requirement_id": requirement.id,
                "value": str(claim.value),
                "source_claim_id": claim.id,
                "source_context": claim.source_context,
                "source_page": hit.page,
                "source_start": hit.start,
                "source_end": hit.end,
                "source_quote": claim.raw_text,
                "unit": claim.unit,
            }
        )
    return actions


def qualify_lab_voltage(
    request: AtomicClaim, declaration: AtomicClaim, normalized: NormalizedRequirement
) -> tuple[AtomicClaim, dict | None]:
    """Qualify a comparison copy only when both source and lab explicitly specify DC."""
    if (
        request.unit != "V DC"
        or request.parameter_id not in _VOLTAGE_FIELDS
        or request not in normalized.claims
        or declaration.unit != "V"
        or declaration.parameter_id not in _VOLTAGE_FIELDS
        or request.kind != declaration.kind
        or request.stage != declaration.stage
        or request.stage != "measurement"
        or declaration.kind != "condition"
        or request.sequence != declaration.sequence
        or request.configuration != declaration.configuration
        or declaration.availability != "supported"
        or declaration.normalization_state == "unresolved"
        or declaration.operator != "range"
        or declaration.minimum is None
        or declaration.maximum is None
        or declaration.text_value
        or declaration.source_context
        or not _LABEL.fullmatch(declaration.label)
    ):
        return declaration, None
    proof = next(
        (
            a
            for a in normalized.normalization_actions
            if a.get("rule") == _RULE
            and a.get("requirement_id") == normalized.requirement_id
            and a.get("source_context") == request.source_context
            and a.get("source_quote") == request.raw_text
            and a.get("unit") == request.unit
            and [a.get("source_page")] == request.source_pages
            and a.get("value") == str(request.value)
        ),
        None,
    )
    if not proof:
        return declaration, None
    extent = re.fullmatch(
        re.escape(declaration.label)
        + rf"\s*:\s*({_NUMBER})\s*(?:[–-]|to)\s*({_NUMBER})\s*V"
        + r"(?:\.\s*Offered phase: measurement)?\.?",
        " ".join(declaration.raw_text.split()),
    )
    if not extent or (Decimal(extent[1]), Decimal(extent[2])) != (
        declaration.minimum,
        declaration.maximum,
    ):
        return declaration, None
    return declaration.model_copy(update={"unit": "V DC"}), {
        **proof,
        "side": "declaration",
        "field": "unit",
        "source": "V",
        "canonical": "V DC",
        "lab_source": declaration.raw_text,
        "capability_claim_id": declaration.id,
    }
