"""Locate a customer's own release sign-off, separately from the lab's test obligations."""

import re

from scione.source_text import citation_contains, citation_text
from scione.specifications.atom_citations import literal_document_spans

RULE = "physical_customer_release_signoff"
_STATUS_VALUE = r"(?:pre[- ]production qualification\s*/\s*)?customer sign[- ]off required"
_HEADER = re.compile(rf"acceptance status\s*:?\s+(?P<value>{_STATUS_VALUE})\.?", re.I)
_RELEASE = re.compile(
    r"(?:the )?(?:water|material|batch|lot|shipment|product|parts) may be released only "
    r"(?:when|after) (?P<owner>our receiving engineer|the (?:customer|purchaser)['’]s "
    r"(?:receiving engineer|quality manager|representative)) (?:counter)?signs the "
    r"(?:batch|release|inspection|test) report\.", re.I,
)
_CUSTOMER_ACTOR = (
    r"(?:the )?(?:customer|buyer|purchaser)(?:['’]s)?"
    r"(?: (?:materials?|product|quality|assurance|engineering|engineer|manager|"
    r"director|representative|department|team|group)){0,4}"
)
_WRITTEN_RELEASE = re.compile(
    r"(?:final |lot |batch |product )?release requires (?P<approval>(?:written )?approval "
    rf"from (?P<owner>{_CUSTOMER_ACTOR}))\.", re.I,
)
_NEXT_SECTION = re.compile(r"^\d+(?:\.\d+)*[.)]?\s+[A-Z][\w -]{2,}", re.ASCII)
_CUSTOMER_HEADER = re.compile(
    rf"^[ \t]*acceptance status[ \t]*:?[ \t]*(?:\n[ \t]*)?{_STATUS_VALUE}\.?(?=[ \t]*\n)",
    re.I | re.M,
)
_CUSTOMER_OWNER = re.compile(
    r"^[ \t]*customer owner(?:[ \t]*:[ \t]+|[ \t]{2,}|[ \t]*\n[ \t]*)"
    r"(?P<name>[^\s][^\n]{0,179})$", re.I | re.M,
)


def _approval_type(claim):
    if (
        claim.kind not in {"scope", "instruction"}
        or claim.normalization_state == "unresolved" or claim.availability != "supported"
        or claim.operator not in {"text", "required"} or len(claim.source_pages) != 1
        or claim.stage != "general"
        or claim.unit or claim.values or claim.source_context or claim.configuration
        or any(v is not None for v in (
            claim.value, claim.minimum, claim.maximum, claim.tolerance, claim.sequence,
        ))
    ):
        return None
    raw, value = citation_text(claim.raw_text), citation_text(claim.text_value or "")
    header = _HEADER.fullmatch(raw)
    if header and value in {raw, header["value"]}:
        return "status"
    release = _RELEASE.fullmatch(raw)
    if release and value == raw:
        return release["owner"].casefold()
    written = _WRITTEN_RELEASE.fullmatch(raw)
    if written and value in {raw, written["approval"]}:
        return written["owner"].casefold()
    return None


def legacy_approval_task(claim):
    """Raw-only historical drafts can retain complete paperwork tasks as instructions."""
    raw = citation_text(claim.raw_text)
    return bool(
        re.fullmatch(r"obtain written approval before testing\.", raw, re.I)
        or (claim.parameter_id is None and _WRITTEN_RELEASE.fullmatch(raw)
            and citation_text(claim.text_value or "") == raw)
    )


def _has_customer_header(pages):
    for text in pages.values():
        for match in _CUSTOMER_HEADER.finditer(text):
            owners = _CUSTOMER_OWNER.findall(text[:match.start()])
            if len(owners) != 1 or not _NEXT_SECTION.match(text[match.end():].lstrip()):
                continue
            name = owners[0].strip().casefold()
            next_field = re.match(r"(?:covered supply|acceptance status|issued|document)"
                                  r"(?:$|[ \t]{2,}|[ \t]*:)", name)
            if not next_field and name[0].isalnum() and name not in {
                "n/a", "none", "unknown", "tbd", "not specified", "unassigned",
            }:
                return True
    return False


def customer_signoff_actions(requirement, document):
    pages = {p.page_number: p.text for p in document.pages}
    actions = []
    for claim in requirement.atomic_claims:
        actor = _approval_type(claim)
        if actor is None:
            continue
        page = claim.source_pages[0]
        if not any(
            e.page == page and citation_contains(e.quote, claim.raw_text)
            for e in requirement.evidence
        ):
            continue
        spans = literal_document_spans(pages, claim.raw_text)
        if len(spans) != 1 or spans[0].page != page:
            continue
        span = spans[0]
        text = pages[page]
        before, after = text[:span.start], text[span.end:]
        if actor == "status":
            if (
                before.rsplit("\n", 1)[-1].strip() or not re.match(r"^[ \t]*\n", after)
                or not _NEXT_SECTION.match(after.lstrip())
            ):
                continue
        else:
            if before.strip() and before.rstrip()[-1] not in ".!?":
                continue
            if re.match(r"\s*(?:and|or|unless|except|provided|subject to|if)\b", after, re.I):
                continue
            # 'Our engineer' alone does not establish whose approval is being recorded.
            if actor == "our receiving engineer" and not _has_customer_header(pages):
                continue
        actions.append({
            "rule": RULE, "requirement_id": requirement.id, "claim_id": claim.id,
            "source_page": page, "source_start": span.start, "source_end": span.end,
            "source_quote": text[span.start:span.end], "establishes_lab_support": False,
        })
    return actions


def bound_customer_signoff(claim, proofs):
    """The normalizer can renumber atoms; bind to the original physical quotation and page."""
    if not proofs or _approval_type(claim) is None:
        return None
    return next((
        proof for proof in proofs if claim.source_pages == [proof.get("source_page")]
        and citation_text(claim.raw_text) == citation_text(proof.get("source_quote", ""))
    ), None)
