"""The complete source allocation can prove its workflow role regardless of model vocabulary."""

import pytest
from test_conditioning_fact_completion import fixture

from scione.matching.models import RequirementCandidates
from scione.matching.workflow_roles import compound_sample_plan_proofs
from scione.specifications.models import RequirementEvidence
from scione.specifications.parameter_views import physical_parameter_views
from scione.specifications.review_audits import outstanding_source_issues
from scione.structured import normalize_requirement
from scione.structured.comparison import compare_requirement
from scione.structured.models import AtomicClaim

CLAUSE = "assign one to controls and four to storage"
SETUP = "From each batch, take five specimens; "


def proof_case(*, clause=CLAUSE, physical=None, atom=None):
    source = SETUP + clause + "."
    req, doc = fixture(
        clause + ".",
        physical=source if physical is None else physical,
        evidence=[RequirementEvidence(quote=source, page=1)],
    )
    req.atomic_claims = [
        AtomicClaim.model_validate(
            {
                "id": "source_distribution",
                "parameter_id": "sampling_distribution",
                "label": "Specimen distribution",
                "kind": "condition",
                "operator": "text",
                "stage": "general",
                "raw_text": clause,
                "text_value": clause,
                "source_pages": [1],
                "source_context": "per batch of five specimens",
                **(atom or {}),
            }
        )
    ]
    views, proofs = physical_parameter_views([req], doc)
    normalized = normalize_requirement(
        views[req.id], source_unit_proofs=proofs[req.id], native_first=True
    )
    candidate = RequirementCandidates(requirement=req, normalized=normalized)
    return candidate, doc


def test_model_named_allocation_is_proved_in_matching_and_source_review():
    source, doc = proof_case(physical=SETUP + CLAUSE.replace(" and ", "\n and ") + ".")
    before = source.model_dump_json()
    proofs = compound_sample_plan_proofs(source)
    assert len(proofs) == 1
    [proof] = proofs.values()
    assert [(p["value"], p["source_context"]) for p in proof["allocations"]] == [
        ("1", "controls"),
        ("4", "storage"),
    ]
    assert proof["source_quote"] == doc.pages[0].text[proof["source_start"] : proof["source_end"]]
    assert proof["establishes_lab_support"] is False
    assert outstanding_source_issues(source.requirement, source.normalized, doc) == []
    # Even without the AI link and with an empty lab, the work is retained as planning.
    checks = compare_requirement(source.normalized, []).checks
    [plan] = [r for r in checks if r.parameter_id == "sampling_distribution"]
    assert plan.status == "informational"
    assert not plan.capability_claim_ids
    assert not any("normalization_review" in c.id for c in checks)
    assert source.model_dump_json() == before


@pytest.mark.parametrize(
    "kwargs",
    [
        {"physical": "If needed, " + SETUP + CLAUSE + "."},
        {"physical": SETUP + CLAUSE + " unless material is unavailable."},
        {"physical": SETUP + CLAUSE.replace("four", "three") + "."},
        {"physical": SETUP + CLAUSE + ". " + SETUP + CLAUSE + "."},
        {"atom": {"source_pages": [2]}},
        {"atom": {"source_context": "per lot of five specimens"}},
        {"atom": {"source_context": "per batch of six specimens"}},
        {"atom": {"text_value": CLAUSE.replace("storage", "pressure testing")}},
        {"atom": {"parameter_id": "temperature", "label": "Temperature"}},
        {"atom": {"kind": "criterion"}},
        {"clause": "assign one to controls and four to simultaneous chamber load"},
    ],
)
def test_unproved_or_operating_statement_requires_review(kwargs):
    source, _ = proof_case(**kwargs)
    assert not compound_sample_plan_proofs(source)
    assert not any(
        c.status == "informational" and c.comparison_metadata
        for c in compare_requirement(source.normalized, []).checks
    )


@pytest.mark.parametrize(
    ("inventory", "scope"),
    [
        ("four specimens", "per batch of four specimens"),
        ("technicians", None),
        ("five technicians with labelled specimens", None),
        ("five cycles", None),
    ],
)
def test_unidentified_assignment_subject_or_insufficient_inventory_stays_open(inventory, scope):
    physical = SETUP.replace("five specimens", inventory) + CLAUSE + "."
    req, doc = fixture(
        CLAUSE + ".", physical=physical, evidence=[RequirementEvidence(quote=physical, page=1)]
    )
    req.atomic_claims = [
        AtomicClaim(
            id="allocation",
            parameter_id="distribution",
            label="Distribution",
            kind="scope",
            raw_text=CLAUSE,
            text_value=CLAUSE,
            source_context=scope,
            source_pages=[1],
        )
    ]
    views, proofs = physical_parameter_views([req], doc)
    normalized = normalize_requirement(
        views[req.id], source_unit_proofs=proofs[req.id], native_first=True
    )
    assert not compound_sample_plan_proofs(
        RequirementCandidates(requirement=req, normalized=normalized)
    )


def test_saved_physical_proof_cannot_follow_an_edited_quantity_or_context():
    source, _ = proof_case()
    assert compound_sample_plan_proofs(source)
    source.normalized.claims[0].source_context = "per panel"
    assert not compound_sample_plan_proofs(source)
