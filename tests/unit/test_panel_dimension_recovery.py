from decimal import Decimal

import pytest
from test_conditioning_fact_completion import fixture

from scione.matching.compound import declared_panel_size_check
from scione.specifications.models import (
    CustomerDocumentMetadata,
    CustomerExtraction,
    RequirementEvidence,
)
from scione.specifications.panel_dimensions import reconcile_panel_dimensions
from scione.structured import normalize_requirement
from scione.structured.models import AtomicClaim

CLAUSE = "From each batch, coat four flat 100 × 200 mm steel panels."


def source(clause=CLAUSE, *, physical=None, page=1, shape="flat"):
    req, document = fixture(
        clause, physical=physical, evidence=[RequirementEvidence(quote=clause, page=page)]
    )
    req.atomic_claims = [
        AtomicClaim(
            id="shape",
            label="Panel shape",
            parameter_id="panel_shape",
            text_value=shape,
            raw_text=clause,
            source_pages=[page],
        )
    ]
    return CustomerExtraction(
        schema_version="0.1", document=CustomerDocumentMetadata(), requirements=[req]
    ), document


def limits(length=400, width=400):
    return [
        AtomicClaim(
            id=name,
            label=name,
            parameter_id=f"panel_{name}",
            stage="preparation",
            operator="range",
            minimum=Decimal(50),
            maximum=Decimal(high),
            unit="mm",
            raw_text=f"Rated {name} range.",
        )
        for name, high in (("length", length), ("width", width))
    ]


def test_recovers_complete_rectangle_without_losing_shape_or_editing_machine_response():
    extraction, doc = source(physical=CLAUSE.replace("flat ", "flat\n"))
    before = extraction.model_dump_json()
    derived, [action] = reconcile_panel_dimensions(extraction, doc)
    req = derived.requirements[0]
    assert extraction.model_dump_json() == before
    assert [c.text_value for c in req.atomic_claims] == ["flat", "100 × 200 mm"]
    assert action.citation == doc.pages[0].text[action.source_start : action.source_end]
    assert action.claim_id == req.atomic_claims[-1].id and action.source_claim_id == "shape"
    assert reconcile_panel_dimensions(derived, doc) == (derived, [])
    normalized = normalize_requirement(req, native_first=True)
    claim = next(c for c in normalized.claims if c.parameter_id == "panel_dimensions")
    check = declared_panel_size_check(claim, limits(), source=req, method_status="supported")
    assert check.status == "supported"
    assert check.comparison_basis == "deterministic_exact_fields"
    assert set(check.capability_claim_ids) == {"length", "width"}
    assert not any(
        issue.endswith("Unrepresented source quantity: 200 mm.")
        for issue in normalized.review_issues
    )
    # Here the intentionally incomplete extraction still lacks the required four panels.
    assert any("four flat" in issue for issue in normalized.review_issues)
    assert (
        declared_panel_size_check(
            claim, limits(90, 90), source=req, method_status="supported"
        ).status
        == "gap"
    )
    assert (
        declared_panel_size_check(claim, limits(120, 400), source=req, method_status="supported")
        is None
    )
    assert (
        declared_panel_size_check(claim, limits()[:1], source=req, method_status="supported")
        is None
    )
    assert declared_panel_size_check(claim, limits(), source=req, method_status="unknown") is None
    scoped = limits()
    scoped[1].stage = "measurement"
    assert declared_panel_size_check(claim, scoped, source=req, method_status="supported") is None


def test_size_filed_under_shape_is_corrected_in_place():
    extraction, doc = source(
        "Provide at least four 100 × 150 mm panels from each lot.", shape="100 × 150 mm panels"
    )
    corrected, [action] = reconcile_panel_dimensions(extraction, doc)
    [field] = corrected.requirements[0].atomic_claims
    assert (field.id, field.parameter_id, field.text_value) == (
        "shape",
        "panel_dimensions",
        "100 × 150 mm",
    )
    assert action.action == "corrected_dimension_identity"


@pytest.mark.parametrize("prefix", ["", "Chapter one.\n\n  2. Witness preparation\n\n "])
def test_native_pair_keeps_both_dimensions_when_the_model_proposes_only_one_axis(prefix):
    fragment = "coat four flat 100 × 200 mm steel panels"
    extraction, doc = source(fragment, physical=prefix + CLAUSE, shape="100 × 200 mm")
    native = extraction.requirements[0].atomic_claims[0]
    native.parameter_id, native.label, native.unit = "panel_dimensions", "Panel dimensions", "mm"
    corrected, [action] = reconcile_panel_dimensions(extraction, doc)
    req = corrected.requirements[0]
    [field] = req.atomic_claims
    assert action.action == "verified_panel_setup" and field.id == native.id
    assert field.display_value == "100 × 200 mm"
    assert field.raw_text == CLAUSE
    assert (
        declared_panel_size_check(field, limits(), source=req, method_status="supported").status
        == "supported"
    )
    assert reconcile_panel_dimensions(corrected, doc) == (corrected, [])
    native.unit = "cm"
    assert reconcile_panel_dimensions(extraction, doc) == (extraction, [])


@pytest.mark.parametrize(
    "clause",
    [
        "If requested, use four flat 100 × 200 mm panels.",
        "Operators mustn't use four flat 100 × 200 mm panels.",
        "Historically we would coat four flat 100 × 200 mm panels.",
        "Use four flat 100 × 200 mm panels as a gauge for marking the actual sample.",
        "Prepare four flat 100 × 200 mm panels unless the drawing says otherwise.",
        "Prepare flat panels at least 100 × 200 mm.",
        "Use four flat 100 × 200 mm panels with the long axis parallel to the grain.",
        "Use four flat 100 × 200 × 3 mm panels.",
    ],
)
def test_qualified_or_nonoperating_size_cannot_create_a_nominal_requirement(clause):
    extraction, doc = source(clause)
    assert reconcile_panel_dimensions(extraction, doc) == (extraction, [])


@pytest.mark.parametrize(
    ("physical", "page"),
    [
        (CLAUSE + " " + CLAUSE, 1),
        ("If the supplier approves, " + CLAUSE, 1),
        (CLAUSE.replace("200", "300"), 1),
        (CLAUSE, 2),
    ],
)
def test_ambiguous_missing_clipped_or_wrong_page_fails_closed(physical, page):
    extraction, doc = source(physical=physical, page=page)
    assert reconcile_panel_dimensions(extraction, doc) == (extraction, [])
