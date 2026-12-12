"""Prove that a single requested, catalogued method is absent from a lab's list."""

import re

from scione.catalogs.normalization import normalized_name
from scione.ingestion.method_inventory import literal_method_designations
from scione.reports.matching import _parse_method
from scione.source_text import citation_contains, citation_text

_ROUTE_QUALIFIER = re.compile(
    r"\b(?:or|either|may|might|optional|alternativ\w*|substitut\w*|equivalent|"
    r"if|unless|except|instead|subject to|upon approval|pending approval|no|not|never|"
    r"cannot|could|recommend\w*|suggest\w*|without|exclude\w*|avoid|prohibit\w*|"
    r"obsolete|superseded|example|illustrat\w*|"
    r"historical|previous\w*)\b|n['’]t\b",
    re.I,
)
_DIRECTIVE = re.compile(
    r"(?:^|[,;]\s*)(?:use|apply|determine|measure|test|perform|assess|conduct|record)\b|"
    r"\b(?:must|shall)\s+(?:use|apply|measure|test|perform|assess|conduct|record)\b",
    re.I,
)
_METHOD_BINDING = re.compile(
    r"\b(?:use|apply|using|per|for|according to|in accordance with|with reference to)\s*$",
    re.I,
)
_ANCILLARY_REFERENCE = re.compile(
    r"\b(?:calibrat\w*|certifi\w*|train(?:ing|ed)|bibliograph\w*|background|reference"
    r" (?:material|instrument|data)|look[- ]?up table|maintenance|appendix)\b",
    re.I,
)
_SENTENCE = re.compile(r"(?<=[.!?])\s+")
_LIST_DIRECTIVE = re.compile(r"^(?:apply|use) the (?:[\w-]+ )?methods (?:listed|named)\b", re.I)
_SECTION_HEADING = re.compile(
    r"^[ \t]*\d+(?:\.\d+)*[.)]?[ \t]+(?P<title>[A-Za-z][^\n.!?;]{0,90})[ \t]*$", re.M
)
_FOLLOWING_ROUTE = re.compile(
    r"(?:\b(?:alternativ\w*|optional|substitut\w*|equivalent)\b.{0,55}"
    r"\b(?:method|procedure|route|standard)s?\b|\b(?:method|procedure|route|standard)s?"
    r"\b.{0,55}\b(?:optional|approval|substitut\w*|equivalent)\b|"
    r"\b(?:alternativ(?:es?|ely)|equivalents?)\b|"
    r"^\s*(?:it|this|that)(?: method| test)?\s+is\s+(?:optional|not (?:mandatory|required))\b)",
    re.I,
)


def _required_method_quote(requirement, document, test_name, code):
    """Require a row-owned, physically located instruction or explicitly required list entry."""
    pages = {page.page_number: page.text for page in document.pages}
    directed_list = any(
        _LIST_DIRECTIVE.match(text) and any(
            _LIST_DIRECTIVE.match(sentence) and not _ROUTE_QUALIFIER.search(sentence)
            and citation_contains(sentence, text)
            for body in pages.values() for sentence in _SENTENCE.split(citation_text(body))
        )
        for text in requirement.applicability
    )
    heading = re.compile(
        rf"(?:[A-Z]+-\d+\s+)?{re.escape(test_name)}\s*[-:]\s*{re.escape(code)}", re.I
    )
    witnessed = None
    for evidence in requirement.evidence:
        page = pages.get(evidence.page, "")
        quote = citation_text(evidence.quote)
        if not citation_contains(quote, code) or not citation_contains(page, quote):
            continue
        # A clipped quote could omit a negation or an optional route. Read the
        # complete physical sentence around this particular source occurrence.
        body = citation_text(page)
        if body.count(quote) != 1:
            continue
        start = body.index(quote)
        end = start + len(quote)
        at = 0
        sentences = _SENTENCE.split(body)
        for index, sentence in enumerate(sentences):
            stop = at + len(sentence)
            quoted = body[max(start, at) : min(end, stop)] if start < stop and at < end else ""
            at = stop + 1
            if not citation_contains(quoted, code):
                continue
            following = sentences[index + 1] if index + 1 < len(sentences) else ""
            if (
                _ROUTE_QUALIFIER.search(sentence)
                or _FOLLOWING_ROUTE.search(following)
                or (
                    literal_method_designations(following)
                    and re.search(r"\b(?:allow\w*|permit\w*|may|instead)\b", following, re.I)
                )
            ):
                return None
            # The model may quote only "use ISO ...": keep the subject and modal
            # of the physical sentence. A numbered heading on its own PDF line
            # can precede an imperative when page whitespace is flattened.
            prefix = sentence.partition(code)[0]
            imperative = _DIRECTIVE.search(prefix) or any(
                prefix.startswith(title + " ")
                and _DIRECTIVE.match(prefix[len(title) + 1:])
                and len(citation_text(page[:header.end()])) == stop - len(sentence) + len(title)
                for header in _SECTION_HEADING.finditer(page)
                if (title := citation_text(header["title"]))
            )
            if (
                literal_method_designations(sentence) == [code]
                and imperative
                and _METHOD_BINDING.search(prefix)
                and not _ANCILLARY_REFERENCE.search(sentence)
            ):
                witnessed = (evidence.page, sentence)
        if (
            directed_list
            and heading.fullmatch(quote)
            and any(citation_text(line) == quote for line in page.splitlines())
        ):
            witnessed = (evidence.page, quote)
    return witnessed


def unlisted_method_candidate(line, proposal, report):
    """Use the full workspace inventory. An AI shortlist alone cannot prove absence."""
    methods = line.requirement.requested_methods
    if (
        line.mapping_choice is not None
        or line.status != "needs_review"
        or line.canonical_test_id is not None
        or proposal.identity_status != "aligned"
        or proposal.capability_id is not None
        or len(methods) != 1
        or line.unknown_methods
        or len(line.method_ids) != 1
    ):
        return None
    method = methods[0]
    identity = _parse_method(method.code)
    if (
        method.role not in {"primary", "required"}
        or not identity
        or not identity.revision
        or identity.qualifier
        or line.considered_method_codes != [method.code]
    ):
        return None
    method_id = line.method_ids[0]
    catalog_method = report.catalog.method_by_id(method_id)
    owners = [test for test in report.catalog.tests if method_id in test.method_ids]
    if (
        catalog_method.identifier != method.code
        or len(owners) != 1
        or owners[0].id != proposal.canonical_test_id
    ):
        return None
    source_name = normalized_name(line.requirement.original_test_name)
    if any(
        test.id != owners[0].id
        and source_name
        in {normalized_name(test.name), *(normalized_name(a.text) for a in test.aliases)}
        for test in report.catalog.tests
    ):
        return None
    registered_ids = set()
    for cap in report.lab.capabilities:
        if cap.canonical_test_id == owners[0].id and not cap.method_ids:
            return None
        registered_ids.update(cap.method_ids)
    for registered in report.catalog.methods:
        if registered.id not in registered_ids:
            continue
        # A different or unspecified edition needs a reviewer. Also cover a
        # lab-private identifier whose registered alias names the public method.
        if any(
            (parsed := _parse_method(code)) and parsed.key == identity.key
            for code in (registered.identifier, *(alias.text for alias in registered.aliases))
        ):
            return None
    return owners[0], catalog_method


def unlisted_method_proof(line, candidate, document):
    test, method = candidate
    witness = _required_method_quote(line.requirement, document, test.name, method.identifier)
    if witness is None:
        return None
    page, quote = witness
    return {
        "rule": "source_method_not_in_lab_inventory",
        "catalog_method_id": method.id,
        "canonical_test_id": test.id,
        "requested_method": method.identifier,
        "source_page": page,
        "source_quote": quote,
        "establishes_method_equivalence": False,
    }
