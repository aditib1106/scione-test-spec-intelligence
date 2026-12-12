"""Run the product's real gap-report path over answer-key requirements.

This drives scione.reports.matching.build_report — the same function that
produces the report a lab reads — with the requirements taken from the
hand-written answer key instead of from a model. That isolates the comparison
step: anything wrong here is the comparison's own fault, not inherited from
extraction. Pointing `requirements` at real extraction output instead gives
the end-to-end number.

No provider is called: build_report is offline by contract.
Needs the product package importable (pip install -e <repo>).
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path

from scione.catalogs.baseline import development_lab_baseline
from scione.catalogs.seed import load_reference_catalog
from scione.providers import TokenUsage
from scione.reports.matching import build_report, lab_fingerprint
from scione.reports.models import ReportWorkspace
from scione.schemas import (
    DocumentPage,
    IngestedDocument,
    TextExtractionStatus,
    TextReadingOrder,
)
from scione.specifications.models import (
    CustomerDocumentMetadata,
    CustomerExtraction,
    CustomerExtractionRun,
    CustomerRequirement,
)
from scione.specifications.store import RequirementReviewSet, StoredSpecification
from scione.structured import compare_requirement, normalize_capability, normalize_requirement

from .comparison import VerdictKey, direction, score_rows
from .alignment import align
from .extraction import Req, _req_similarity, load_key, load_predictions
from .key_vocabulary import apply as map_parameter

_KIND = {"cond": "condition", "crit": "criterion", "prep": "condition", "rec": "reporting"}

#: The report's own statuses, mapped to the three words the team reports.
VERDICT_OF_STATUS = {
    "in_house": "covered",          # refined below by the operating assessment
    "method_gap": "gap",
    "test_gap": "gap",
    "condition_gap": "gap",
    "needs_review": "needs_information",
    "excluded": "excluded",
}


def _decimal(x: Any) -> Decimal | None:
    """A Decimal, or None when this value is not a number at all."""
    if x is None or isinstance(x, bool):
        return None
    try:
        return Decimal(str(x))
    except (InvalidOperation, ValueError, TypeError):
        return None


def _claims(req: Req) -> list[dict]:  # noqa: C901
    """The key's facts as the extraction contract sees them.

    A fact whose parameter has no registry mapping is still passed through, but
    marked unresolved, which is what the product itself does with a parameter it
    cannot identify. It will be reported as needing a human, and that is honest:
    the product genuinely cannot compare it.
    """
    out = []
    for i, f in enumerate(req.facts, 1):
        if f.state is not None:
            # A fact from a real extraction: the system already chose a
            # registry parameter and a stage and said whether it resolved
            # them. Those are its answer and the thing under test. Running its
            # parameter_id through the answer key's vocabulary -- which maps
            # the key's own wording, not registry names -- resolves nothing
            # and silently marks every claim unresolved.
            pid, stage = f.registry_parameter, f.stage
            grounded = f.state != "unresolved" and bool(pid)
        else:
            pid, stage, mapped = map_parameter(f.parameter)
            grounded = mapped and bool(f.quote)
        c = {"id": f"{req.ident}_c{i}", "parameter_id": pid if grounded else None,
             "label": f.parameter,
             "kind": _KIND.get(f.kind or "cond", "condition"),
             "stage": stage or "general",
             "normalization_state": (f.state if f.state is not None
                                     else ("reviewed" if grounded else "unresolved")),
             "unit": f.unit,
             "source_pages": [f.page] if f.page else [],
             # The source sentence is the claim's own text. Without it the
             # product cannot ground the claim and will refuse to compare it,
             # so a fact with no quote is passed through unresolved rather
             # than given invented text that would never match the page.
             "raw_text": f.quote or (
                 f"{f.parameter} {f.operator} {f.value} {f.unit or ''}".strip())}
        v = f.value
        if f.operator == "between" and isinstance(v, list) and len(v) == 2 \
                and all(_decimal(x) is not None for x in v):
            c.update(operator="range", minimum=_decimal(v[0]), maximum=_decimal(v[1]))
        elif f.operator == "one_of" and isinstance(v, list):
            values = [_decimal(x) for x in v]
            if all(x is not None for x in values):
                c.update(operator="one_of", values=values)
            else:
                c.update(operator="text", text_value=", ".join(str(x) for x in v))
        elif f.operator == "text" or isinstance(v, str):
            c.update(operator="text", text_value=str(v))
        elif _decimal(v) is not None:
            c.update(operator=f.operator, value=_decimal(v))
        else:
            # A real extraction can report a claim with no usable quantity: an
            # operator that wants a number and a value of None, or a list where
            # one was not expected. The answer key never does, which is why
            # this only shows up end-to-end. Passing it through as text keeps
            # the claim visible and lets the product refuse it on its own
            # terms; dropping it here would quietly shrink what we measured.
            c.update(operator="text",
                     text_value=f.quote or f"{f.parameter} (no comparable value reported)")
        out.append(c)
    return out


def build_requirement(req: Req, index: int) -> CustomerRequirement:
    """One answer-key requirement as the extraction contract sees it."""
    # One evidence entry per distinct source sentence. The product grounds a
    # claim by finding its own text inside the requirement's evidence, so a
    # requirement whose facts come from several sentences needs all of them:
    # keeping one quote per page silently ungrounds every other fact.
    seen: set[tuple[int, str]] = set()
    evidence: list[dict] = []
    # An end-to-end run carries the system's own evidence. Rebuilding it from
    # the key's reviewed quotes there would hand the system grounding text it
    # never produced, and the comparison would be measuring the key.
    for e in req.evidence:
        if (e["page"], e["quote"]) not in seen:
            seen.add((e["page"], e["quote"]))
            evidence.append({"page": e["page"], "quote": e["quote"]})
    for f in req.facts:
        if f.quote and f.page and (f.page, f.quote) not in seen:
            seen.add((f.page, f.quote))
            evidence.append({"page": f.page, "quote": f.quote})
    for page in (req.pages or [1]):
        if not any(e["page"] == page for e in evidence):
            evidence.append({"page": page, "quote": req.item})
    return CustomerRequirement.model_validate({
        "id": f"req_{index:03d}",
        "original_test_name": req.item,
        # Every method the document lists is passed through; the report decides
        # identity. Parenthetical reviewer notes in the key are not method text.
        "requested_methods": [{"code": m.split(" (")[0].strip()} for m in req.methods],
        "evidence": evidence,
        "atomic_claims": _claims(req),
    })


def _page_text(pages_dir: Path | None, spec_id: str) -> list[str]:
    """The specification's own page text, or a stub when it is not available.

    The product checks every claim against this text, so the real pages have to
    be supplied for a comparison to mean anything.
    """
    if pages_dir is None:
        return [spec_id]
    path = Path(pages_dir) / f"page_{spec_id[-3:]}.txt"
    if not path.exists():
        return [spec_id]
    raw = path.read_text(encoding="utf-8")
    pages = [re.sub(r"\s+", " ", chunk).strip() for chunk in raw.split("\f")]
    return [p for p in pages if p] or [spec_id]


def _report_inputs(requirements: list[CustomerRequirement], spec_id: str, lab, catalog,
                   pages_dir: Path | None = None):
    doc_id = hashlib.sha256(spec_id.encode()).hexdigest()[:16]
    texts = _page_text(pages_dir, spec_id)
    source = IngestedDocument(
        document_id=doc_id, file_name=f"{spec_id}.pdf",
        sha256=hashlib.sha256(spec_id.encode()).hexdigest(), page_count=len(texts),
        pages=[DocumentPage(page_number=i, text=t, character_count=len(t),
                            non_whitespace_character_count=len(t.replace(" ", "")))
               for i, t in enumerate(texts, 1)],
        text_reading_order=TextReadingOrder.CONTENT_STREAM,
        extraction_status=TextExtractionStatus.READY,
    )
    now = datetime(2026, 12, 1, tzinfo=UTC)
    stored = StoredSpecification(source, f"{spec_id}.pdf", now, Path(f"/unused/{spec_id}.pdf"))
    run = CustomerExtractionRun(
        run_id="answer_key", started_at=now, document_id=doc_id,
        prompt_version="answer_key_v2", schema_version="0.1",
        provider="offline", model="not-called", latency_ms=0, usage=TokenUsage(),
        raw_response="hand-written answer key; no provider was called",
        extraction=CustomerExtraction(schema_version="0.1",
                                      document=CustomerDocumentMetadata(identifier=spec_id),
                                      requirements=requirements),
    )
    return (stored, run,
            RequirementReviewSet(document_id=doc_id, run_id=run.run_id),
            lab, catalog,
            ReportWorkspace(document_id=doc_id, run_id=run.run_id))


def verdict_of(line, comparison=None) -> str:
    """Three words from the report's six statuses plus the claim comparison.

    in_house means the lab lists the method. That is not yet 'covered': every
    requested claim still has to be met, and an unresolved claim is a question
    for a human, not a yes. The claim-level comparison is what the workspace
    shows a user, so it decides here; the report's own `operation_assessment`
    comes from the older typed-limit path and can disagree with it.
    """
    if line.status == "in_house":
        if comparison is None:
            return {"supported": "covered", "gap": "gap",
                    "unknown": "needs_information"}[line.operation_assessment]
        if comparison.gap_count:
            return "gap"
        if comparison.unknown_count:
            return "needs_information"
        return "covered"
    return VERDICT_OF_STATUS[line.status]


def _verdicts(reqs, spec_id, lab, catalog, pages_dir):
    """Run the product's report over these requirements and read off a verdict
    for each. The single place the report is driven, so the probes and the
    scored run cannot drift apart."""
    requirements = [build_requirement(r, i) for i, r in enumerate(reqs, 1)]
    snapshot = build_report(*_report_inputs(requirements, spec_id, lab, catalog, pages_dir))
    out = []
    for req, line in zip(reqs, snapshot.lines):
        method_status = "unknown"
        if line.status in {"test_gap", "method_gap"}:
            method_status = "gap"
        elif line.capability and not line.unknown_methods and line.status != "needs_review":
            method_status = "supported"
        lab_claims = normalize_capability(line.capability) if line.capability else []
        comparison = compare_requirement(
            normalize_requirement(line.requirement, native_first=True),
            lab_claims, method_status)
        out.append((req, line, comparison, method_status, verdict_of(line, comparison)))
    return out


def run_probes(key_path, lab=None, pages_dir=None, kinds=("out_of_range", "unknown_method")):
    """The checks that need no answer key (probes.summarise_* read the rows)."""
    from .probes import planted_requirement, rewrite_facts

    key = load_key(key_path)
    lab = lab or development_lab_baseline()
    catalog = load_reference_catalog()

    planted_rows, reword_rows = [], []
    for spec_id, reqs in key.items():
        baseline = {r.ident: v for r, _l, _c, _m, v in
                    _verdicts(reqs, spec_id, lab, catalog, pages_dir)}

        for kind in kinds:
            extra = planted_requirement(kind)
            results = _verdicts([*reqs, extra], spec_id, lab, catalog, pages_dir)
            req, line, _c, _m, verdict = results[-1]
            assert req.ident == extra.ident, "planted requirement lost its place in the report"
            planted_rows.append({
                "spec": spec_id, "kind": kind, "req_id": extra.ident,
                "verdict": verdict, "report_status": line.status,
                "reasons": " | ".join(line.reasons)})

        rewritten, change_log = [], {}
        for r in reqs:
            new, changes = rewrite_facts(r)
            rewritten.append(new)
            change_log[r.ident] = changes
        for req, line, _c, _m, verdict in _verdicts(rewritten, spec_id, lab, catalog, pages_dir):
            reword_rows.append({
                "spec": spec_id, "req_id": req.ident, "item": req.item,
                "baseline_verdict": baseline.get(req.ident), "verdict": verdict,
                "report_status": line.status,
                "changes": "; ".join(change_log.get(req.ident, []))})
    return planted_rows, reword_rows


def _requirement_source(spec_id, key_reqs, predicted):
    """Which requirements go into the report, and how they map to the key.

    Returns the requirements to report on, a map from each one's id to the key
    requirement it aligns with, and the key requirements nothing aligned to.
    Without predictions this is the identity: the key is the source.
    """
    if predicted is None:
        return key_reqs, {r.ident: r for r in key_reqs}, []
    reported = predicted.get(spec_id, [])
    alignment = align(reported, key_reqs, _req_similarity, minimum=0.4)
    pairing = {p.ident: e for p, e, _ in alignment.pairs}
    return reported, pairing, list(alignment.unmatched_expected)


def run(key_path: str | Path, verdict_key: str | Path | None = None,
        lab=None, pages_dir: str | Path | None = None,
        predictions: str | Path | None = None) -> tuple[dict, list[dict]]:
    """Score the comparison step.

    By default the requirements come from the hand-written answer key, which
    isolates the comparison: anything wrong is the comparison's own fault and
    nothing is inherited from extraction.

    With `predictions`, they come from a real extraction run instead. That is
    the end-to-end number -- real reading feeding real checking -- and it is
    the one a customer experiences. Each reported requirement is aligned to the
    answer key's, by the same rule the extraction scorer uses, so its verdict
    can be compared with the one we decided by hand. A requirement the system
    invented has no expected verdict; one it never reported gets no verdict at
    all, which is its own kind of failure and is counted separately.
    """
    key = load_key(key_path)
    lab = lab or development_lab_baseline()
    catalog = load_reference_catalog()
    vkey = VerdictKey.load(verdict_key)
    predicted = load_predictions(predictions) if predictions else None

    rows: list[dict] = []
    for spec_id, key_reqs in key.items():
        reqs, pairing, unreported = _requirement_source(spec_id, key_reqs, predicted)
        for key_req in unreported:
            rows.append({
                "spec": spec_id, "req_id": key_req.ident, "item": key_req.item,
                "methods": "; ".join(key_req.methods),
                "verdict": "not_reported", "report_status": "not_reported",
                "reasons": "the extraction step did not report this requirement",
                "expected": vkey.expected(key_req.ident),
                "direction": "not_reported",
                "facts_in_key": len(key_req.facts), "checks": [],
                "supported_count": 0, "gap_count": 0, "unknown_count": 0,
            })
        requirements = [build_requirement(r, i) for i, r in enumerate(reqs, 1)]
        snapshot = build_report(
            *_report_inputs(requirements, spec_id, lab, catalog, pages_dir))
        for req, line in zip(reqs, snapshot.lines):
            # The condition-level comparison, as the workspace runs it: method
            # identity first, then each requested claim against the lab's own
            # declarations for the selected capability.
            method_status = "unknown"
            if line.status in {"test_gap", "method_gap"}:
                method_status = "gap"
            elif line.capability and not line.unknown_methods and line.status != "needs_review":
                method_status = "supported"
            lab_claims = normalize_capability(line.capability) if line.capability else []
            comparison = compare_requirement(
                normalize_requirement(line.requirement, native_first=True),
                lab_claims, method_status)
            v = verdict_of(line, comparison)
            key_req = pairing.get(req.ident)
            expected = vkey.expected(key_req.ident) if key_req is not None else None
            rows.append({
                "spec": spec_id, "req_id": req.ident, "item": req.item,
                "key_req_id": key_req.ident if key_req is not None else "",
                "methods": "; ".join(req.methods),
                "verdict": v, "report_status": line.status,
                "operating": line.operation_assessment,
                "operating_disagrees_with_claims": (
                    line.status == "in_house"
                    and line.operation_assessment != {"covered": "supported", "gap": "gap",
                                                      "needs_information": "unknown"}[v]),
                "canonical_test": line.canonical_test_name,
                "lab_methods": "; ".join(line.lab_method_identifiers),
                "unknown_methods": "; ".join(line.unknown_methods),
                "reasons": " | ".join(line.reasons),
                "method_status": method_status,
                "checks": [{"status": c.status, "label": c.label,
                            "parameter_id": c.parameter_id, "kind": c.kind,
                            "requested": c.requested, "declared": c.declared,
                            "reason": c.reason, "basis": c.comparison_basis,
                            "check_id": c.id}
                           for c in comparison.checks],
                "supported_count": comparison.supported_count,
                "gap_count": comparison.gap_count,
                "unknown_count": comparison.unknown_count,
                "expected": expected,
                "direction": ("spurious" if expected is None and predicted is not None
                              else direction(v, expected)),
                "facts_in_key": len(key_req.facts) if key_req is not None else 0,
            })

    summary = score_rows(rows, vkey)
    summary["inputs"] = {
        "lab": lab.id, "lab_fingerprint": lab_fingerprint(lab),
        "catalog_synthetic": catalog.synthetic,
        "answer_key": Path(key_path).name,
        "page_text": "the specification PDFs" if pages_dir else "not supplied",
        "facts_with_a_source_quote": sum(
            1 for reqs in key.values() for r in reqs for f in r.facts if f.quote),
        "requirement_source": (
            f"real extraction output ({Path(predictions).name}) feeding real checking"
            if predictions else
            "hand-written answer key (clean input, no model called)"),
        "end_to_end": bool(predictions),
        "report_path": "scione.reports.matching.build_report",
    }
    return summary, rows
