"""Check that a directional result covers each requested orientation."""

import re

from scione.structured.models import AtomicClaim

_AXES = {
    "warp": re.compile(r"\bwarp\b", re.I),
    "weft": re.compile(r"\bweft\b", re.I),
    "machine": re.compile(r"\bmachine[ -]direction\b|\bMD\b", re.I),
    "transverse": re.compile(r"\btransverse[ -]direction\b|\bTD\b", re.I),
}
_PAIRS = ({"warp", "weft"}, {"machine", "transverse"})
_COLLECTIVE = re.compile(r"\b(?:both\s+(?:material\s+)?directions|each\s+direction)\b", re.I)
_ALTERNATIVE = re.compile(
    r"\b(?:or|except|combined|pooled|averaged|only one|unknown|unavailable|excluding|not)\b",
    re.I,
)


def _axes(text: str) -> set[str]:
    return {axis for axis, pattern in _AXES.items() if pattern.search(text)}


def directional_coverage(
    request: AtomicClaim, assessments: list[tuple[AtomicClaim, str]]
) -> tuple[bool, list[str]] | None:
    """Return whether the original lab fields prove every axis of a numeric result."""
    if request.kind not in {"criterion", "reporting"} or request.operator in {"text", "required"}:
        return None
    raw_axes = _axes(request.raw_text)
    scope = request.source_context or ""
    requested = raw_axes | _axes(scope)
    collective = _COLLECTIVE.search(request.raw_text)
    if not collective and requested not in _PAIRS:
        return None
    if re.search(r"\b(?:or|except|excluding|combined|pooled|averaged)\b",
                 f"{request.raw_text} {scope}", re.I):
        return False, []
    if requested not in _PAIRS:
        return False, []
    proved = set()
    for lab, status in assessments:
        if status != "supported" or lab.availability != "supported":
            continue
        label, context = lab.label, lab.source_context or ""
        label_axes, context_axes = _axes(label), _axes(context)
        if label_axes and context_axes and label_axes != context_axes:
            continue
        declared = label_axes | context_axes
        wording_axes = _axes(lab.raw_text)
        if wording_axes and wording_axes != declared:
            continue
        if _ALTERNATIVE.search(" ".join((label, context, lab.raw_text))):
            continue
        proved.update(declared)
    return requested <= proved, sorted(requested - proved)
