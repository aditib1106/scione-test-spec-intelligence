from decimal import Decimal

import pytest
from test_conditioning_fact_completion import fixture

from scione.specifications.models import RequirementEvidence
from scione.specifications.parameter_views import physical_normalized_requirements
from scione.structured.comparison import compare_requirement
from scione.structured.models import AtomicClaim

INTERVAL = "At 20 ± 2 °C the acceptable pH interval is 4.3–5.1"
DRIFT = (
    ", and the change between the first and last shift sample must be no greater than 0.2 pH unit."
)


def source(quote=INTERVAL, physical=None, **edits):
    row, document = fixture(
        quote, physical=physical or quote, evidence=[RequirementEvidence(page=1, quote=quote)]
    )
    row.conditions = []
    row.atomic_claims = [AtomicClaim(**{
        "id": "ph_measurement", "parameter_id": "ph", "label": "pH", "kind": "criterion",
        "stage": "measurement", "operator": "range", "minimum": "4.3", "maximum": "5.1",
        "raw_text": quote, "source_pages": [1], **edits,
    })]
    [normalized] = physical_normalized_requirements([row], document)
    return normalized


def reporting(low="1", high="7", **edits):
    return AtomicClaim(**{
        "id": "reporting", "parameter_id": "ph", "label": "Water pH", "kind": "reporting",
        "stage": "measurement", "operator": "range", "minimum": low, "maximum": high,
        "unit": "pH", "raw_text": f"Water pH: {low}–{high} pH. Offered phase: measurement.", **edits
    })


@pytest.mark.parametrize(("quote", "suffix"), [
    (INTERVAL, DRIFT), ("The permitted pH range is 4.3 to 5.1", "."),
    ("The pH shall be between 4.3 and 5.1.", ""),
])
def test_named_scale_uses_the_original_numeric_containment_policy(quote, suffix):
    normalized = source(quote, "Read the sample. " + quote + suffix)
    [claim] = normalized.claims
    assert claim.unit is None and claim.minimum == Decimal("4.3")
    for declaration, status in [(reporting(), "supported"), (reporting(high="5"), "gap")]:
        check = compare_requirement(normalized, [declaration]).checks[-1]
        assert check.status == status and check.requirement_claim.unit is None
        [proof] = check.comparison_metadata
        assert proof["capability_claim_id"] == declaration.id
        assert proof["source_quote"] == quote and proof["canonical"] == "pH"
    uncertain = compare_requirement(normalized, [reporting()], method_status="unknown")
    assert uncertain.checks[-1].status == "unknown"


@pytest.mark.parametrize(("raw", "printed", "edits"), [
    (INTERVAL, "Do not use " + INTERVAL + ".", {}),
    (INTERVAL, INTERVAL + " only if approved.", {}),
    (INTERVAL, INTERVAL + " or the release interval may instead be 2–9.", {}),
    (INTERVAL, INTERVAL + ".", {"source_pages": [2]}),
    (INTERVAL, INTERVAL + ".", {"maximum": "5"}),
    (INTERVAL, INTERVAL + ".", {"minimum": "2", "maximum": "20"}),
    (INTERVAL, INTERVAL + ".", {"parameter_id": "ph_drift"}),
    ("The required pH range is 4.3 to 5.", "The required pH range is 4.3 to 5.1.",
     {"maximum": "5"}),
    (INTERVAL.replace("pH interval", "pH drift interval"), None, {}),
    ("The permitted temperature range is 4.3 to 5.1.", None, {}),
])
def test_mismatched_or_incomplete_source_stays_unapproved(raw, printed, edits):
    normalized = source(raw, printed, **edits)
    assert all(a["rule"] != "source_named_absolute_ph_interval"
               for a in normalized.normalization_actions)
    assert compare_requirement(normalized, [reporting()]).checks[-1].status == "unknown"


@pytest.mark.parametrize("declaration", [
    reporting(unit="mV"), reporting(raw_text="pH drift reporting range: 1–7 pH."),
    reporting(label="Delta pH", raw_text="Delta pH: 1–7 pH."),
    reporting(raw_text="Water pH: 1–5 pH. Offered phase: measurement."),
    reporting(raw_text="Water pH: 1–7 pH except for release samples."),
])
def test_nominal_scale_requires_a_consistent_absolute_lab_range(declaration):
    assert compare_requirement(source(), [declaration]).checks[-1].status == "unknown"


def test_semantic_projection_cannot_erase_a_drift_qualifier_from_the_lab_record():
    lab = reporting(source_context="pH drift")
    aligned = lab.model_copy(update={"source_context": None})
    check = compare_requirement(
        source(), [aligned], original_declarations={lab.id: lab}
    ).checks[-1]
    assert check.status == "unknown"
    assert not check.comparison_metadata
