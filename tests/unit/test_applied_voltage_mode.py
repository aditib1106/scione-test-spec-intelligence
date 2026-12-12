"""A voltage range carries DC mode only when both independent records say so."""

from decimal import Decimal

import pytest

from scione.matching.parameter_policy import comparison_pair
from scione.schemas import DocumentPage, IngestedDocument
from scione.specifications.models import CustomerRequirement, RequirementEvidence
from scione.specifications.parameter_views import physical_parameter_views
from scione.specifications.voltage_mode import applied_voltage_actions, qualify_lab_voltage
from scione.structured import compare_requirement, normalize_requirement
from scione.structured.models import AtomicClaim


def example(value=250, *, physical=None, quote=None):
    quote = quote or f"apply {value} V DC, and read after 15 s"
    text = physical or f"Use the insulation tester. Connect the terminals, {quote}."
    document = IngestedDocument(
        document_id="electrical",
        sha256="d" * 64,
        file_name="electrical.pdf",
        page_count=1,
        extraction_status="ready",
        text_reading_order="geometric",
        pages=[
            DocumentPage(
                page_number=1,
                text=text,
                character_count=len(text),
                non_whitespace_character_count=len("".join(text.split())),
            )
        ],
    )
    claim = AtomicClaim(
        id="setting",
        parameter_id="voltage",
        label="Voltage",
        kind="condition",
        stage="measurement",
        operator="=",
        value=Decimal(value),
        unit="V DC",
        source_pages=[1],
        raw_text=quote,
    )
    req = CustomerRequirement(
        id="req_insulation",
        original_test_name="Insulation",
        atomic_claims=[claim],
        evidence=[RequirementEvidence(page=1, quote=quote)],
    )
    lab = AtomicClaim(
        id="declared_range",
        parameter_id="test_voltage",
        label="DC insulation test voltage",
        kind="condition",
        stage="measurement",
        operator="range",
        minimum=100,
        maximum=300,
        unit="V",
        raw_text="DC insulation test voltage: 100–300 V. Offered phase: measurement.",
    )
    return req, document, lab


@pytest.mark.parametrize("value,expected", [(100, "supported"), (250, "supported"), (325, "gap")])
def test_apply_numeric_range_only_for_physically_grounded_dc_and_original_lab_document(
    value, expected
):
    req, document, lab = example(value)
    views, proofs = physical_parameter_views([req], document)
    normalized = normalize_requirement(
        views[req.id], native_first=True, source_unit_proofs=proofs[req.id]
    )
    claim = normalized.claims[0]
    projection, action = qualify_lab_voltage(claim, lab, normalized)
    assert action["source_claim_id"] == req.atomic_claims[0].id
    assert document.pages[0].text[action["source_start"] : action["source_end"]] == claim.raw_text
    assert action["lab_source"] == lab.raw_text and action["capability_claim_id"] == lab.id
    assert lab.unit == "V" and projection.unit == "V DC"
    proposed, selected = comparison_pair(claim, projection)
    result = compare_requirement(normalized.model_copy(update={"claims": [proposed]}), [selected])
    assert result.checks[-1].status == expected


@pytest.mark.parametrize(
    "text",
    [
        "If the customer requests it, apply 250 V DC.",
        "For calibration, apply 250 V DC.",
        "Do not apply 250 V DC.",
        "Apply 250 V DC or 300 V AC.",
        "Apply 250 V DC offset.",
        "Apply 250 V DC/cm.",
        "Apply 250 V DC, unless the site requests more.",
        "Apply 250 V DC, peak pulses only.",
        "Apply 250 V DC, then increase to 450 V for the measurement.",
        "Apply 250 V DC, with a superimposed 20 V excitation.",
        "Apply 250 V DC, with an alternating excitation.",
        "Apply 250 V DC. Apply 250 V DC.",
        "Apply 225 V DC.",
    ],
)
def test_physical_sentence_must_corroborate_an_unambiguous_operating_voltage(text):
    req, document, _ = example(physical=text, quote="Apply 250 V DC")
    # PDF evidence may quote only the apparent setting even when the surrounding
    # sentence qualifies or negates it.
    req.atomic_claims[0].raw_text = "apply 250 V DC" if "apply" in text else "Apply 250 V DC"
    req.evidence[0].quote = req.atomic_claims[0].raw_text
    assert not applied_voltage_actions(req, document)


@pytest.mark.parametrize(
    "field,wrong",
    [
        ("source_pages", [2]),
        ("unit", "V AC"),
        ("tolerance", Decimal(5)),
        ("kind", "criterion"),
        ("value", Decimal(249)),
        ("stage", "conditioning"),
        ("parameter_id", "equipment_power_supply"),
        ("configuration", "other fixture"),
    ],
)
def test_bad_source_ownership_or_different_quantity_cannot_supply_mode_proof(field, wrong):
    req, document, _ = example()
    req.atomic_claims[0] = req.atomic_claims[0].model_copy(update={field: wrong})
    assert not applied_voltage_actions(req, document)


@pytest.mark.parametrize(
    "changes",
    [
        {"label": "Voltage", "raw_text": "Voltage: 100–300 V."},
        {"label": "AC test voltage", "raw_text": "AC test voltage: 100–300 V."},
        {"label": "Input supply voltage", "raw_text": "Input supply voltage: 100–300 V."},
        {"raw_text": "DC insulation test voltage: 100–300 V OR 50 V AC."},
        {"raw_text": "DC insulation test voltage: 100–300 V for calibration only."},
        {"source_context": "AC equipment configuration"},
        {"maximum": Decimal(900)},
        {"unit": "kV"},
        {"stage": "general"},
        {"kind": "reporting"},
        {"configuration": "fixture B"},
        {"availability": "unsupported"},
        {"parameter_id": "breakdown_voltage"},
    ],
)
def test_missing_incompatible_or_contradictory_lab_information_leaves_report_unknown(changes):
    req, document, lab = example()
    views, proofs = physical_parameter_views([req], document)
    normalized = normalize_requirement(
        views[req.id], native_first=True, source_unit_proofs=proofs[req.id]
    )
    changed = lab.model_copy(update=changes)
    assert qualify_lab_voltage(normalized.claims[0], changed, normalized) == (changed, None)


def test_proof_cannot_be_reused_across_fields_or_without_the_document():
    req, doc, lab = example()
    views, proofs = physical_parameter_views([req], doc)
    normalized = normalize_requirement(
        views[req.id], native_first=True, source_unit_proofs=proofs[req.id]
    )
    claim = normalized.claims[0]
    assert qualify_lab_voltage(claim.model_copy(update={"id": "other"}), lab, normalized) == (
        lab,
        None,
    )
    no_proofs = normalized.model_copy(update={"normalization_actions": []})
    assert qualify_lab_voltage(claim, lab, no_proofs) == (lab, None)
