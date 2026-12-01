"""An exact source method can prove a catalog gap without guessing missing lab capabilities."""

from types import SimpleNamespace

import pytest

from scione.catalogs.models import CanonicalTest, LabCapability, LabProfile, ReferenceCatalog
from scione.catalogs.models import TestMethod as Method
from scione.matching.method_inventory import unlisted_method_candidate, unlisted_method_proof
from scione.matching.models import ItemAlignment, MatchingInput, RequirementCandidates
from scione.matching.service import SemanticMatchingRunner
from scione.matching.workspace import MatchingWorkspace
from scione.providers.static import StaticModelProvider
from scione.reports.matching import _line
from scione.reports.models import MappingChoice
from scione.specifications.models import CustomerRequirement, RequestedMethod, RequirementEvidence
from scione.specifications.review import RequirementAssessment
from scione.structured.models import NormalizedRequirement

CODE = "ISO 8500:2024"
QUOTE = "Use ISO 8500:2024 for the abrasion test."


def method_case(
    *,
    body=QUOTE,
    quote=QUOTE,
    code=CODE,
    role="primary",
    second=False,
    declared=None,
    edition="2024",
    duplicate=False,
    choice=None,
    selected="abrasion",
    applicability=(),
    page=1,
):
    method = Method(id="abr_method", identifier=CODE, name="Abrasion procedure", edition=edition)
    other = Method(
        id="other_method", identifier="ISO 8501:2024", name="Different method", edition="2024"
    )
    old = Method(
        id="prev_method", identifier="ISO 8500:2020", name="Previous method", edition="2020"
    )
    catalog = ReferenceCatalog(
        id="catalog",
        name="Reference",
        version=1,
        source_note="Synthetic",
        methods=[method, other, old],
        tests=[
            CanonicalTest(
                id="abrasion",
                name="Abrasion",
                description="Abrasion tests",
                method_ids=["abr_method", "other_method", "prev_method"],
            )
        ],
    )
    if duplicate:
        catalog.tests.append(
            CanonicalTest(
                id="other_test", name="Other test", description="Other", method_ids=["abr_method"]
            )
        )
    row = CustomerRequirement(
        id="req_1",
        original_test_name="Surface abrasion of cured material",
        requested_methods=[RequestedMethod(code=code, role=role)],
        applicability=list(applicability),
        evidence=[RequirementEvidence(page=page, quote=quote)],
    )
    if second:
        row.requested_methods.append(RequestedMethod(code="ISO 8501:2024", role="alternative"))
    lab = LabProfile(
        id="our_lab",
        name="Materials laboratory",
        capabilities=[]
        if declared is None
        else [LabCapability(id="service", canonical_test_id="abrasion", method_ids=declared)],
    )
    line = _line(row, RequirementAssessment("needs_attention"), catalog, lab, choice)
    proposal = ItemAlignment(
        requirement_id=row.id,
        identity_status="aligned",
        canonical_test_id=selected,
        capability_id=None,
        reason="The test family is identified but no service was selected.",
    )
    document = SimpleNamespace(sha256="a" * 64, pages=[SimpleNamespace(page_number=1, text=body)])
    report = SimpleNamespace(
        document_id="doc", document_sha256=document.sha256, lines=[line], catalog=catalog, lab=lab
    )
    return line, proposal, report, document


def evaluate(**options):
    line, proposal, report, document = method_case(**options)
    candidate = unlisted_method_candidate(line, proposal, report)
    if candidate is None:
        return None
    return unlisted_method_proof(line, candidate, document)


@pytest.mark.parametrize("current_document_matches", [True, False])
def test_compiled_method_gap_requires_the_captured_document(current_document_matches):
    line, proposal, report, document = method_case()
    row = line.requirement
    data = MatchingInput(
        lab_id=report.lab.id,
        extraction_run_id="run",
        catalog_revision="1",
        capability_revision="1",
        catalog=report.catalog,
        requirements=[
            RequirementCandidates(
                requirement=row,
                normalized=NormalizedRequirement(
                    requirement_id=row.id, test_name=row.original_test_name
                ),
                catalog_test_ids=["abrasion"],
            )
        ],
    )
    provider = StaticModelProvider(
        {"schema_version": "0.1", "items": [proposal.model_dump(mode="json")], "review_issues": []}
    )
    run = SemanticMatchingRunner(provider).run(data)
    if not current_document_matches:
        document.sha256 = "b" * 64
    view = MatchingWorkspace.__new__(MatchingWorkspace)
    view.workspace = SimpleNamespace(
        current_document=lambda _id: SimpleNamespace(document=document)
    )
    comparisons, _ = view._compile(report, run)
    assert comparisons[0].status == (
        "not_matched" if current_document_matches else "needs_information"
    )
    check = comparisons[0].checks[0]
    if current_document_matches:
        assert check.source_pages == [1] and CODE in check.reason
        assert check.comparison_metadata[0]["source_quote"] == QUOTE


@pytest.mark.parametrize("registered", [None, ["other_method"]])
def test_exact_revision_and_source_instruction_with_no_offered_service(registered):
    proof = evaluate(declared=registered)
    assert proof["rule"] == "source_method_not_in_lab_inventory"
    assert proof["requested_method"] == CODE and proof["source_quote"] == QUOTE
    assert proof["source_page"] == 1 and not proof["establishes_method_equivalence"]


@pytest.mark.parametrize(
    "options",
    [
        {"declared": ["abr_method"]},
        {"declared": []},
        {"declared": ["prev_method"]},
        {"duplicate": True},
        {"code": "ISO 8500"},
        {"edition": "2023"},
        {"role": "alternative"},
        {"second": True},
        {"selected": "other"},
        {"page": 2},
        {"choice": MappingChoice(note="A reviewer left the identity unresolved.")},
        {
            "body": "It is optional to use ISO 8500:2024 for the abrasion test.",
            "quote": "use ISO 8500:2024 for the abrasion test.",
        },
        {"body": QUOTE + " Alternative methods may also be used."},
        {"body": QUOTE + " It is optional."},
        {"body": QUOTE + " This method is not required."},
        {
            "body": f"Other laboratories use {CODE} for the abrasion test.",
            "quote": f"use {CODE} for the abrasion test.",
        },
        {
            "body": f"1. Other laboratories\nRecord the operator. Other laboratories use {CODE}.",
            "quote": f"use {CODE}.",
        },
        {
            "body": f"The supplier can use {CODE} for the abrasion test.",
            "quote": f"use {CODE} for the abrasion test.",
        },
        {"body": QUOTE + " ASTM E156-20 may also be used instead."},
        {
            "body": "We recommend using ISO 8500:2024 for the abrasion test.",
            "quote": "We recommend using ISO 8500:2024 for the abrasion test.",
        },
        {
            "body": "Our lab cannot use ISO 8500:2024 for the abrasion test.",
            "quote": "use ISO 8500:2024 for the abrasion test.",
        },
        {
            "body": "Do not use ISO 8500:2024 for the abrasion test.",
            "quote": "use ISO 8500:2024 for the abrasion test.",
        },
        {"body": "Use ISO 8500:20240 for the abrasion test."},
        {"body": "Reference tables mention ISO 8500:2024.", "quote": "ISO 8500:2024"},
        {
            "body": "Use an instrument calibrated according to ISO 8500:2024.",
            "quote": "Use an instrument calibrated according to ISO 8500:2024.",
        },
        {
            "body": "Record the calibration certificate for ISO 8500:2024.",
            "quote": "Record the calibration certificate for ISO 8500:2024.",
        },
    ],
)
def test_absence_requires_a_unique_mandatory_source_method_and_full_lab_inventory(options):
    assert evaluate(**options) is None


def test_required_method_list_needs_both_the_exact_test_heading_and_the_physical_directive():
    directive = "Apply the listed methods to the tested materials."
    heading = f"MAT-01 Abrasion - {CODE}"
    assert evaluate(body=heading, quote=heading, applicability=[directive]) is None
    directive = "Use the methods named in this list for the required tests."
    body = f"{directive}\n{heading}"
    assert evaluate(body=body, quote=heading, applicability=[directive])["requested_method"] == CODE
    assert evaluate(body="Do not " + body, quote=heading, applicability=[directive]) is None


def test_mandatory_method_after_a_numbered_section_heading_is_still_reported():
    body = f"4. Abrasion of the coating\n{QUOTE}"
    assert evaluate(body=body, quote=QUOTE)["requested_method"] == CODE
