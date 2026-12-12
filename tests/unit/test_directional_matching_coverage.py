"""Semantic interpretation cannot bypass scientific numeric/ownership checks."""

from copy import deepcopy
from decimal import Decimal

import pytest

from scione.matching.coverage import coverage_pair
from scione.matching.models import ClaimAlignment
from scione.matching.semantics import SemanticEquivalenceError
from scione.specifications.models import CustomerRequirement, RequirementEvidence
from scione.structured.comparison import compare_requirement
from scione.structured.models import AtomicClaim, NormalizedRequirement


def numeric_pair(value=25, *, parameter="temperature", unit="°C"):
    quote = f"During measurement, set {parameter} to {value} {unit}."
    request = AtomicClaim(
        id="source",
        parameter_id=parameter,
        label=parameter,
        kind="condition",
        stage="measurement",
        operator="=",
        value=value,
        unit=unit,
        raw_text=quote,
        source_context=quote,
        source_pages=[1],
    )
    lab = AtomicClaim(
        id="lab",
        parameter_id=parameter,
        label=parameter,
        kind="condition",
        stage="measurement",
        operator="range",
        minimum=20,
        maximum=70,
        unit=unit,
        raw_text=f"Lab operating range20–70 {unit}",
    )
    source = CustomerRequirement(
        id="req_test",
        original_test_name="Synthetic test",
        atomic_claims=[request],
        evidence=[RequirementEvidence(page=1, quote=quote)],
    )
    link = ClaimAlignment(
        requirement_claim_id="source",
        capability_claim_ids=["lab"],
        relation="same_parameter",
        scope_relation="equivalent",
        reason="The source context repeats the same measured quantity and operating phase.",
    )
    return request, lab, source, link


@pytest.mark.parametrize("value,expected", [(25, "supported"), (70, "supported"), (75, "gap")])
def test_ai_can_align_prose_but_code_decides_containment(value, expected):
    request, lab, source, link = numeric_pair(value)
    before = deepcopy((request.model_dump(), lab.model_dump()))
    projected, actions = coverage_pair(request, lab, link, source=source)
    result = compare_requirement(
        NormalizedRequirement(requirement_id="req_test", test_name="T", claims=[request]),
        [projected],
        method_status="supported",
    )
    assert result.checks[-1].status == expected
    assert actions[0]["semantic_inference"] is True
    assert (request.model_dump(), lab.model_dump()) == before


@pytest.mark.parametrize(
    "change",
    [
        {"stage": "conditioning"},
        {"stage": "exposure"},
        {"sequence": 2, "configuration": "fixture-B"},
        {"availability": "unknown"},
    ],
)
def test_semantic_scope_does_not_certify_incompatible_or_unknown_lab_declarations(change):
    request, lab, source, link = numeric_pair()
    request = request.model_copy(update={"sequence": 1, "configuration": "fixture-A"})
    with pytest.raises(SemanticEquivalenceError):
        coverage_pair(request, lab.model_copy(update=change), link, source=source)


def test_numeric_values_cannot_be_replaced_by_semantic_text_verdict():
    request, lab, source, link = numeric_pair()
    link.value_relation = "covered"
    with pytest.raises(SemanticEquivalenceError, match="numeric"):
        coverage_pair(request, lab, link, source=source)


def test_unlocated_source_cannot_receive_semantic_coverage():
    request, lab, source, link = numeric_pair()
    source.evidence = []
    with pytest.raises(SemanticEquivalenceError, match="grounded"):
        coverage_pair(request, lab, link, source=source)


def test_multilingual_custom_text_can_use_evidence_bound_coverage():
    request, lab, source, link = numeric_pair()
    request = AtomicClaim(
        id="source",
        parameter_id="individual_readings",
        label="结果报告",
        kind="reporting",
        operator="required",
        text_value="逐点提供结果",
        raw_text="逐点提供结果",
        source_pages=[1],
    )
    lab = AtomicClaim(
        id="lab",
        parameter_id="individual_readings",
        label="Reporting service",
        kind="reporting",
        operator="required",
        text_value="Individual readings at every location",
        raw_text="Individual readings at every location",
    )
    source.evidence = [RequirementEvidence(page=1, quote=request.raw_text)]
    link.scope_relation = None
    link.value_relation = "equivalent"
    projected, actions = coverage_pair(request, lab, link, source=source)
    result = compare_requirement(
        NormalizedRequirement(requirement_id="req_test", test_name="T", claims=[request]),
        [projected],
        method_status="supported",
    )
    assert result.checks[-1].status == "supported"
    assert lab.text_value != projected.text_value
    assert actions[0]["rule"] == "semantic_directional_value"


def test_text_coverage_cannot_rename_resource_identifiers():
    request, lab, source, link = numeric_pair()
    request = AtomicClaim(
        id="source",
        parameter_id="fixture",
        label="Fixture",
        kind="condition",
        operator="required",
        text_value="Fixture XQ-11",
        raw_text="Fixture XQ-11",
        source_pages=[1],
    )
    lab = request.model_copy(update={"id": "lab", "text_value": "Fixture XQ-12"})
    source.evidence = [RequirementEvidence(page=1, quote=request.raw_text)]
    link.scope_relation = None
    link.value_relation = "covered"
    with pytest.raises(SemanticEquivalenceError, match="identifier"):
        coverage_pair(request, lab, link, source=source)


def direction_case(quote, *, scope="MD, after the cycle", sentence=None):
    request, lab, source, link = numeric_pair(parameter="dimensional_retention", unit="%")
    request = request.model_copy(update={
        "kind": "criterion", "stage": "after_cycle", "raw_text": quote, "operator": ">=",
        "unit": "%", "value": Decimal(97), "source_context": scope,
    })
    lab = lab.model_copy(update={
        "label": "MD dimensional retention", "kind": "reporting", "stage": "after_cycle",
        "source_context": "machine direction", "minimum": Decimal(80), "maximum": Decimal(120),
        "raw_text": "MD dimensional retention: report 80–120%.",
    })
    source.evidence = [
        RequirementEvidence(page=1, quote=sentence or quote),
        RequirementEvidence(
            page=2, quote="Mark the machine (MD) and transverse (TD) directions on the film."
        ),
    ]
    return request, lab, source, link


def test_defined_direction_aligns_only_the_scope_and_preserves_numeric_limits():
    request, lab, source, link = direction_case("MD retention must be at least 97%.")
    normalized = NormalizedRequirement(requirement_id="req_test", test_name="T", claims=[request])
    for minimum, expected in [(80, "supported"), (98, "gap")]:
        projected, actions = coverage_pair(
            request, lab.model_copy(update={"minimum": Decimal(minimum)}), link, source=source
        )
        assert any(a.get("rule") == "documented_measurement_direction" for a in actions)
        result = compare_requirement(normalized, [projected], method_status="supported")
        assert result.checks[-1].status == expected


def test_both_direction_limit_needs_both_axes_in_its_own_sentence():
    quote = "a value over 102.0% in either direction is also unacceptable"
    request, lab, source, link = direction_case(
        quote, sentence=f"MD retention is at least 97.0% and TD at least 96.0%; {quote}."
    )
    request = request.model_copy(update={"operator": "<=", "value": Decimal(102)})
    _, actions = coverage_pair(request, lab, link, source=source)
    assert any(a.get("rule") == "documented_measurement_direction" for a in actions)
    source.evidence[0].quote = f"MD and TD identify two axes. References are separate; {quote}."
    with pytest.raises(SemanticEquivalenceError, match="identifier"):
        coverage_pair(request, lab, link, source=source)


@pytest.mark.parametrize(
    "lab_axes,expected",
    [
        ([("Warp", -20, 20), ("Weft", -20, 20)], "supported"),
        ([("Warp", -20, 20)], "unknown"),
        ([("Weft", -20, 20)], "unknown"),
        ([("Warp", -20, 20), ("Warp", -30, 30)], "unknown"),
        ([("Warp", -20, 20), ("Weft", -1, 1)], "unknown"),
        ([("Pooled warp and weft", -20, 20)], "unknown"),
        ([("Warp or weft", -20, 20)], "unknown"),
        ([("Warp and weft", -20, 20)], "supported"),
    ],
)
@pytest.mark.parametrize("semantic_projection", [False, True])
def test_joint_numeric_result_needs_original_in_range_declarations_for_each_axis(
    lab_axes, expected, semantic_projection
):
    request = AtomicClaim(
        id="source_field", label="Dimensional change", parameter_id="dimensional_change",
        kind="criterion", stage="after_cycle", operator="range", minimum=-4, maximum=3,
        unit="%", raw_text="Warp and weft must remain within -4% to +3%.", source_pages=[1],
    )
    rows = [
        AtomicClaim(
            id=f"lab_{i}", label=f"{axis} dimensional change", parameter_id="dimensional_change",
            kind="reporting", stage="after_cycle", operator="range", minimum=low, maximum=high,
            unit="%", raw_text=f"{axis} dimensional change: {low} to {high} %.",
        )
        for i, (axis, low, high) in enumerate(lab_axes)
    ]
    fields = rows
    evidence = None
    if semantic_projection:
        # A model can link the fields but cannot add a second direction to a lab record.
        fields = [r.model_copy(update={"label": "Warp and weft dimensional change"}) for r in rows]
        evidence = {r.id: r for r in rows}
    normalized = NormalizedRequirement(requirement_id="req", test_name="Textile", claims=[request])
    check = compare_requirement(normalized, fields, original_declarations=evidence).checks[-1]
    assert check.status == expected
    if expected == "supported":
        assert set(check.capability_claim_ids) == {r.id for r in rows}
    elif len(rows) == 1:
        assert check.declared is None
        assert not check.capability_claim_ids


def test_negative_upper_limit_for_two_axes_cannot_be_certified_by_one_measurement():
    quote = "MD and TD loss must not exceed 5%."
    request, lab, _, _ = direction_case(quote, scope="MD and TD")
    request = request.model_copy(update={"value": Decimal(5), "operator": "<="})
    lab = lab.model_copy(update={"source_context": "MD and TD", "minimum": Decimal(0)})
    actual = lab.model_copy(update={"source_context": "machine direction"})
    normalized = NormalizedRequirement(requirement_id="film", test_name="Film", claims=[request])
    result = compare_requirement(normalized, [lab], original_declarations={lab.id: actual})
    check = result.checks[-1]
    assert check.status == "unknown"
    assert "transverse" in check.reason


@pytest.mark.parametrize("scope_only", [True, False])
def test_combined_lab_heading_cannot_override_a_direction_limited_service(scope_only):
    quote = "Retention must be at least 97%."
    request, lab, _, _ = direction_case(
        quote if scope_only else "MD and TD " + quote, scope="MD and TD"
    )
    lab = lab.model_copy(update={
        "label": "MD and TD retention", "source_context": "MD and TD",
        "raw_text": "MD only: report 80–120%.",
    })
    record = NormalizedRequirement(requirement_id="film", test_name="Film", claims=[request])
    check = compare_requirement(record, [lab]).checks[-1]
    assert check.status == "unknown"
    assert not check.capability_claim_ids


def test_different_spelled_out_film_directions_cannot_be_equated():
    request, lab, source, link = direction_case(
        "Machine direction retention must be at least 97%.", scope="machine direction"
    )
    lab.label = "Transverse direction retention"
    lab.source_context = "transverse direction"
    with pytest.raises(SemanticEquivalenceError, match="material directions"):
        coverage_pair(request, lab, link, source=source)


@pytest.mark.parametrize("change", [
    "wrong_lab_direction", "wrong_source_direction", "pooled", "undefined", "extra_code", "phase",
    "unstated_configuration", "unstated_sequence", "optional_source", "source_qualifier",
    "source_phase_in_context",
])
def test_direction_abbreviation_cannot_bypass_other_source_or_lab_constraints(change):
    request, lab, source, link = direction_case("MD retention must be at least 97%.")
    if change == "wrong_lab_direction":
        lab.source_context = "transverse direction"
    elif change == "wrong_source_direction":
        source.evidence[0].quote = request.raw_text = "TD retention must be at least 97%."
    elif change == "pooled":
        lab.label = "MD and TD combined dimensional retention"
    elif change == "undefined":
        source.evidence.pop()
    elif change == "extra_code":
        request.source_context = "MD, on fixture C10"
    elif change == "unstated_configuration":
        request.configuration = "fixture A"
    elif change == "unstated_sequence":
        request.sequence = 1
    elif change == "optional_source":
        source.evidence[0].quote = f"If a partner certifies the setup, {request.raw_text}"
    elif change == "source_qualifier":
        request.source_context = "MD, for untreated material only"
    elif change == "source_phase_in_context":
        request.source_context = "MD, before exposure"
    else:
        lab.stage = "initial"
    with pytest.raises(SemanticEquivalenceError):
        coverage_pair(request, lab, link, source=source)
