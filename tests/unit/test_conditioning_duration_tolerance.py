import json
from decimal import Decimal

import pytest
from test_conditioning_fact_completion import fixture

from scione.providers import StaticModelProvider
from scione.specifications.conditioning_facts import reconcile_conditioning_durations
from scione.specifications.extraction import CustomerRequirementRunner
from scione.specifications.models import (
    CustomerDocumentMetadata,
    CustomerDurationToleranceAction,
    CustomerExtraction,
    CustomerExtractionRun,
    RequirementEvidence,
)
from scione.structured.models import AtomicClaim

CLAUSE = (
    "Before testing, condition the fabric for 24 hours "
    "at 20 ± 2 °C and 65 ± 5% relative humidity."
)


def case(clause=CLAUSE, physical=None, **changes):
    requirement, document = fixture(
        clause, physical=physical, evidence=[RequirementEvidence(page=1, quote=clause)]
    )
    fields = dict(
        id="req_conditioning_1", parameter_id="duration", label="Duration", kind="condition",
        stage="conditioning", operator="=", value=24, tolerance=2, unit="h",
        raw_text=clause, source_pages=[1],
    )
    fields.update(changes)
    requirement.atomic_claims = [AtomicClaim(**fields)]
    draft = CustomerExtraction(
        schema_version="0.1", document=CustomerDocumentMetadata(), requirements=[requirement],
    )
    return draft, document


@pytest.mark.parametrize(("clause", "unit", "value"), [
    (CLAUSE, "h", 24),
    ("Condition the specimens for 45 minutes at 70 ± 2 °C.", "min", 45),
])
def test_corrects_only_the_duration_tolerance_with_physical_evidence(clause, unit, value):
    text = "Check the lot. " + clause.replace(" at ", "\nat ") + " Reserve controls."
    draft, doc = case(clause, physical=text, unit=unit, value=value)
    original = draft.model_dump_json()
    corrected, [audit] = reconcile_conditioning_durations(draft, doc)
    assert draft.model_dump_json() == original
    after = corrected.requirements[0].atomic_claims[0]
    before = draft.requirements[0].atomic_claims[0]
    assert after.model_dump(exclude={"tolerance"}) == before.model_dump(exclude={"tolerance"})
    assert after.tolerance is None
    assert audit.previous_tolerance == Decimal(2) and audit.duration_unit == unit
    assert audit.citation == text[audit.source_start:audit.source_end]
    assert CustomerDurationToleranceAction.model_validate_json(audit.model_dump_json()) == audit
    assert reconcile_conditioning_durations(corrected, doc) == (corrected, [])


@pytest.mark.parametrize(("clause", "physical", "changes"), [
    (CLAUSE.replace("24 hours", "24 ± 2 hours"), None, {}),
    (CLAUSE.replace("24 hours", "24 to 48 hours"), None, {}),
    (CLAUSE.replace("24 hours", "at least 24 hours"), None, {}),
    (CLAUSE.replace("fabric", "fabric unless coated"), None, {}),
    (CLAUSE.replace("relative humidity.", "relative humidity except for lot C."), None, {}),
    (CLAUSE, "If approved, " + CLAUSE, {}),
    (CLAUSE, CLAUSE + " " + CLAUSE, {}),
    (CLAUSE, CLAUSE + " A time tolerance applies to every hold.", {}),
    (CLAUSE, CLAUSE + " Apply a limit of 24 h ± 2 to all holds.", {}),
    (CLAUSE, CLAUSE + " The conditioning duration may vary by two hours.", {}),
    (CLAUSE, "A tolerance of 2 h applies to all holds. " + CLAUSE, {}),
    (CLAUSE, CLAUSE.replace("24 hours", "25 hours"), {}),
    (CLAUSE, None, {"source_pages": [2]}),
    (CLAUSE, None, {"normalization_state": "reviewed"}),
    (CLAUSE, None, {"source_context": "heated samples only"}),
    (CLAUSE, None, {"tolerance": 5}),
    (CLAUSE, None, {"unit": "min"}),
    (CLAUSE, None, {"label": "Temperature"}),
])
def test_keeps_conflicting_unlocated_qualified_and_reviewed_claims(clause, physical, changes):
    draft, doc = case(clause, physical, **changes)
    assert reconcile_conditioning_durations(draft, doc) == (draft, [])


def test_another_duration_in_the_same_stage_precludes_repair():
    draft, doc = case()
    atoms = draft.requirements[0].atomic_claims
    atoms.append(atoms[0].model_copy(update={"id": "second_hold", "parameter_id": "local_hold"}))
    assert reconcile_conditioning_durations(draft, doc) == (draft, [])


def test_extraction_runner_saves_source_repair_and_preserves_provider_output():
    draft, doc = case()
    response = draft.model_dump(mode="json")
    run = CustomerRequirementRunner(StaticModelProvider(response)).run(doc)
    saved = CustomerExtractionRun.model_validate_json(run.model_dump_json())
    assert len(saved.calls) == 1
    assert json.loads(saved.calls[0].raw_response) == response
    assert saved.extraction.requirements[0].atomic_claims[0].tolerance is None
    [repair] = [
        a for a in saved.grounding_actions if isinstance(a, CustomerDurationToleranceAction)
    ]
    assert repair.previous_tolerance == 2 and repair.citation == CLAUSE
