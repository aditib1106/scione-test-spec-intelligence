import json
from decimal import Decimal

import pytest
from test_conditioning_fact_completion import fixture

from scione.providers import StaticModelProvider
from scione.specifications.extraction import CustomerRequirementRunner
from scione.specifications.models import (
    CustomerDocumentMetadata,
    CustomerExtraction,
    CustomerExtractionRun,
    CustomerSubmittedLotsAction,
    RequirementEvidence,
)
from scione.specifications.sample_submission import reconcile_submitted_lot_counts
from scione.structured import compare_requirement, normalize_requirement
from scione.structured.models import AtomicClaim


def example(sentence, physical=None, page=1, context=None):
    condition = sentence + " Record the temperature."
    req, doc = fixture(
        condition,
        physical=physical or condition,
        evidence=[RequirementEvidence(page=page, quote=sentence)],
    )
    req.conditions[0].context = context
    req.atomic_claims = [
        AtomicClaim(
            id="other",
            kind="reporting",
            parameter_id="temperature",
            label="Temperature",
            operator="required",
            text_value="Record the temperature.",
            raw_text="Record the temperature.",
            source_pages=[1],
        )
    ]
    return CustomerExtraction(
        schema_version="0.1", document=CustomerDocumentMetadata(), requirements=[req]
    ), doc


@pytest.mark.parametrize(
    ("sentence", "expected", "heading"),
    [
        (
            "Submit two independently mixed coating lots.",
            2,
            "2. Panel build and lot boundaries\n\n ",
        ),
        ("Provide 4 sample lots.", 4, "Submission requirements\n"),
        ("Submit 3 test lots.", 3, "3.2 Material submission and specimen handling\n"),
        ("Please supply ten lots.", 10, ""),
    ],
)
def test_recovers_only_the_missing_quantity_as_a_planning_record(sentence, expected, heading):
    extraction, doc = example(sentence, physical=heading + sentence.replace(" lots.", "\nlots."))
    original = extraction.model_dump_json()
    recovered, [action] = reconcile_submitted_lot_counts(extraction, doc)
    native = recovered.requirements[0].atomic_claims[-1]
    assert (native.value, native.unit) == (Decimal(expected), "lots")
    assert native.raw_text == doc.pages[0].text[action.source_start : action.source_end]
    assert action.citation == native.raw_text and action.claim_id == native.id
    normalized = normalize_requirement(recovered.requirements[0], native_first=True)
    check = next(
        c
        for c in compare_requirement(normalized, [], method_status="unknown").checks
        if c.parameter_id == "submitted_lot_count"
    )
    assert check.status == "informational" and not check.capability_claim_ids
    assert extraction.model_dump_json() == original
    assert reconcile_submitted_lot_counts(recovered, doc) == (recovered, [])


@pytest.mark.parametrize(
    ("sentence", "physical", "context", "page"),
    [
        ("Submit two lots.", "If needed, submit two lots.", None, 1),
        ("Submit two lots.", "Do not: Submit two lots.", None, 1),
        ("Submit two lots.", "Optional examples. Submit two lots.", None, 1),
        ("Submit two lots.", "Submit two lots. Unless advised otherwise.", None, 1),
        ("Submit two lots.", "Submit two lots after heat treating.", None, 1),
        ("Submit two lots.", "Submit two lots. Submit two lots.", None, 1),
        ("Submit two lots.", "Submit four lots.", None, 1),
        ("Submit two lots.", None, "only after client approval", 1),
        ("Submit two lots.", None, None, 2),
        ("Submit two or four lots.", None, None, 1),
        ("Submit at least two lots.", None, None, 1),
        ("Submit 3 samples per lot.", None, None, 1),
        ("Provide zero test lots.", None, None, 1),
    ],
)
def test_non_nominal_unowned_or_qualified_submission_is_not_inferred(
    sentence,
    physical,
    context,
    page,
):
    extraction, doc = example(sentence, physical, page, context)
    assert reconcile_submitted_lot_counts(extraction, doc) == (extraction, [])


def test_preserves_legacy_fields_and_conflicting_recorded_counts():
    extraction, doc = example("Submit four lots.")
    row = extraction.requirements[0]
    row.atomic_claims.clear()
    assert reconcile_submitted_lot_counts(extraction, doc) == (extraction, [])
    row.atomic_claims.append(
        AtomicClaim(
            id="lots",
            parameter_id="specimen_count",
            label="Number submitted",
            kind="condition",
            operator="=",
            value=6,
            unit="production lots",
            raw_text="Six production lots",
            source_pages=[1],
        )
    )
    assert reconcile_submitted_lot_counts(extraction, doc) == (extraction, [])


def test_new_analysis_records_derivation_and_preserves_model_response():
    draft, doc = example("Provide four sample lots.")
    payload = draft.model_dump(mode="json")
    result = CustomerRequirementRunner(StaticModelProvider(payload)).run(doc)
    saved = CustomerExtractionRun.model_validate_json(result.model_dump_json())
    assert json.loads(saved.calls[0].raw_response) == payload
    [action] = [a for a in saved.grounding_actions if isinstance(a, CustomerSubmittedLotsAction)]
    assert saved.extraction.requirements[0].atomic_claims[-1].id == action.claim_id
