import pytest
from test_conditioning_fact_completion import fixture

from scione.specifications.customer_signoff import customer_signoff_actions
from scione.specifications.models import RequirementEvidence
from scione.specifications.parameter_views import physical_normalized_requirements
from scione.structured.comparison import compare_requirement
from scione.structured.models import AtomicClaim, NormalizedRequirement

VALUE = "Pre-production qualification / customer sign-off required"
HEADER = f"Acceptance status\n{VALUE}"
GATE = "Water may be released only when our receiving engineer countersigns the batch report."
DOCUMENT = f"Customer owner\nExample Customer\n{HEADER}\n1. Release process\nRead notes. {GATE}"


def specimen(quote, *, physical=DOCUMENT, field="release_approval", **fields):
    requirement, document = fixture(quote, physical=physical,
                                    evidence=[RequirementEvidence(page=1, quote=quote)])
    requirement.conditions = []
    requirement.atomic_claims = [AtomicClaim(**{
        "id": "approval", "parameter_id": field, "label": "Release approval",
        "kind": "instruction", "stage": "general", "operator": "required",
        "text_value": quote, "raw_text": quote, "source_pages": [1], **fields,
    })]
    return requirement, document


@pytest.mark.parametrize("quote,kind,value", [
    (GATE, "instruction", GATE), (HEADER, "scope", VALUE),
])
def test_customer_release_note_requires_physical_proof_and_never_establishes_capability(
    quote, kind, value
):
    requirement, document = specimen(quote, kind=kind, text_value=value)
    before = requirement.model_dump_json()
    [normalized] = physical_normalized_requirements([requirement], document)
    assert requirement.model_dump_json() == before
    report = compare_requirement(normalized, [], method_status="gap")
    check = next(row for row in report.checks if row.requirement_claim is not None)
    assert check.status == "informational" and check.requirement_claim.raw_text == quote
    assert report.supported_count == 0 and report.gap_count == 1
    [proof] = check.comparison_metadata
    assert not proof["establishes_lab_support"] and proof["source_page"] == 1
    span = slice(proof["source_start"], proof["source_end"])
    assert proof["source_quote"] == document.pages[0].text[span]
    assert not check.capability_claim_ids and check.declared is None


@pytest.mark.parametrize("quote,physical,fields", [
    (GATE, GATE, {}),  # 'Our engineer' is ambiguous without independent buyer ownership.
    (GATE, DOCUMENT + "\n" + GATE, {}),  # Repeated evidence is not uniquely located.
    (GATE, DOCUMENT.replace(GATE, "If compliance requires it, " + GATE), {}),
    (GATE, DOCUMENT, {"source_pages": [2]}),
    (GATE, DOCUMENT, {"kind": "criterion"}),
    (GATE, DOCUMENT, {"source_context": "and supplier verification"}),
    (HEADER, DOCUMENT.replace(VALUE, VALUE + " and lab testing at 50 °C"), {}),
    (HEADER, DOCUMENT.replace(VALUE, VALUE + "\nand lab approval is also required"), {}),
    ("The lab must countersign the batch report.", DOCUMENT, {}),
    ("Customer sign-off is required after the lab performs a side-by-side pilot.", None, {}),
    ("Request customer sign-off and record each burst pressure at 50 °C.", None, {}),
])
def test_ambiguous_or_mixed_obligations_remain_unresolved(quote, physical, fields):
    requirement, document = specimen(quote, physical=physical or quote, **fields)
    assert customer_signoff_actions(requirement, document) == []
    unchecked = NormalizedRequirement(requirement_id=requirement.id, test_name="Example",
                                      claims=requirement.atomic_claims)
    check = compare_requirement(unchecked, []).checks[-1]
    assert check.status == "unknown"


def test_modified_claim_cannot_inherit_an_earlier_signoff_proof():
    requirement, document = specimen(GATE)
    [normalized] = physical_normalized_requirements([requirement], document)
    [claim] = normalized.claims
    claim.raw_text = claim.text_value = "The lab must countersign the batch report."
    assert compare_requirement(normalized, []).checks[-1].status == "unknown"


@pytest.mark.parametrize(("owner", "expected"), [
    ("Precision Surface Cleaning Operations", "informational"), ("Unknown", "unknown"),
    ("", "unknown"),
])
def test_customer_owner_and_status_in_indented_geometric_table_rows(owner, expected):
    text = (
        f"    Customer owner              {owner}\n\n\n"
        "    Covered supply              Treated process-water samples\n\n\n"
        f"    Acceptance status            {VALUE}\n\n\n\n  1. Service expectation\n"
        " Keep records. Water may be released only when our receiving engineer countersigns "
        "the batch\n\n  report."
    )
    requirement, document = specimen(GATE, physical=text)
    [normalized] = physical_normalized_requirements([requirement], document)
    report = compare_requirement(normalized, [], method_status="gap")
    check = next(c for c in report.checks if c.requirement_claim)
    assert check.status == expected and report.gap_count == 1 and not check.capability_claim_ids


def test_missing_owner_cannot_borrow_value_from_the_next_table_field():
    text = DOCUMENT.replace("Example Customer", "Covered supply              Clean water")
    requirement, document = specimen(GATE, physical=text)
    assert customer_signoff_actions(requirement, document) == []


@pytest.mark.parametrize(
    ("gate", "value"),
    [
        (
            "Final release requires approval from the purchaser's quality director.",
            "approval from the purchaser's quality director",
        ),
        (
            "Lot release requires written approval from the buyer.",
            "Lot release requires written approval from the buyer.",
        ),
        (
            "Release requires written approval from Customer Product Engineering.",
            "written approval from Customer Product Engineering",
        ),
    ],
)
def test_explicit_customer_approval_preserves_its_owned_decision_as_workflow(gate, value):
    physical = "The lab shall record all readings. " + gate + " Retain the measurements."
    physical = physical.replace("approval from", "approval\n from")
    req, doc = specimen(gate, physical=physical, kind="scope", text_value=value)
    [normalized] = physical_normalized_requirements([req], doc)
    check = compare_requirement(normalized, [], method_status="gap").checks[-1]
    assert check.status == "informational" and check.requested == value
    [evidence] = check.comparison_metadata
    span = slice(evidence["source_start"], evidence["source_end"])
    assert evidence["source_quote"] == physical[span]
    assert not evidence["establishes_lab_support"] and check.declared is None


@pytest.mark.parametrize(
    ("gate", "physical", "value", "kind"),
    [
        (
            "Release requires written approval from the customer and a fatigue test.",
            None,
            None,
            "instruction",
        ),
        (
            "Release requires written approval from the customer and the testing laboratory.",
            None,
            None,
            "instruction",
        ),
        ("Release requires written approval from the quality manager.", None, None, "scope"),
        (
            "Release requires written approval from the customer.",
            None,
            "approval from the lab",
            "scope",
        ),
        (
            "Release requires written approval from the customer.",
            "Unless registered, Release requires written approval from the customer.",
            None,
            "scope",
        ),
        (
            "Release requires written approval from the customer.",
            "Release requires written approval from the customer and thermal verification.",
            None,
            "scope",
        ),
        (
            "Release requires written approval from the customer's quality director.",
            None,
            None,
            "criterion",
        ),
        (
            "Record a strength of 50 MPa and obtain written approval from the customer.",
            None,
            None,
            "instruction",
        ),
    ],
)
def test_written_approval_cannot_erase_lab_work_or_unknown_authority(gate, physical, value, kind):
    req, doc = specimen(gate, physical=physical or gate, kind=kind, text_value=value or gate)
    assert not customer_signoff_actions(req, doc)
    [normalized] = physical_normalized_requirements([req], doc)
    check = next(c for c in compare_requirement(normalized, []).checks if c.requirement_claim)
    assert check.status != "informational"
