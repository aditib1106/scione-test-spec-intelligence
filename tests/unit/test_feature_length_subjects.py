"""The PDF determines which object a length describes, independently of lab data."""

import json

import pytest
from test_conditioning_fact_completion import fixture

from scione.parameters import evaluate_pair, resolve_definition
from scione.providers import StaticModelProvider
from scione.specifications.extraction import CustomerRequirementRunner
from scione.specifications.feature_lengths import reconcile_feature_lengths
from scione.specifications.models import (
    CustomerDocumentMetadata,
    CustomerExtraction,
    CustomerExtractionRun,
    CustomerFeatureLengthAction,
    RequirementEvidence,
)
from scione.specifications.parameter_views import physical_parameter_views
from scione.structured.models import AtomicClaim

SCRIBE = "A single straight through-film cut, 80 ± 5 mm long, is required on four panels."
RETAIN = "Preserve a matching 300 mm section for thickness mapping."


def case(raw=SCRIBE, *, physical=None, evidence=None, **changes):
    req, doc = fixture(raw, physical=physical, evidence=evidence)
    atom = dict(id="cut", parameter_id="specimen_length", label="Specimen Length",
                kind="condition", stage="preparation", operator="=", value=80, tolerance=5,
                unit="mm", raw_text=raw, source_pages=[1])
    req.atomic_claims = [AtomicClaim.model_validate({**atom, **changes})]
    return CustomerExtraction(schema_version="0.1", document=CustomerDocumentMetadata(),
                              requirements=[req]), doc


@pytest.mark.parametrize(("clause", "value", "tolerance", "target"), [
    (SCRIBE, 80, 5, "scribe_length"),
    (SCRIBE.replace("on four panels", "on the centreline of four panels per batch"),
     80, 5, "scribe_length"),
    ("Scribe length: 37 mm.", 37, None, "scribe_length"),
    ("Make a 37 mm long scribe on each coupon.", 37, None, "scribe_length"),
    (RETAIN, 300, None, "mapping_section_length"),
])
def test_assigns_source_owned_subject_without_changing_value_or_other_fields(clause, value,
                                                                            tolerance, target):
    source = clause.replace(" mm ", " mm\n")
    draft, doc = case(clause, physical=source, value=value, tolerance=tolerance)
    corrected, [action] = reconcile_feature_lengths(draft, doc)
    before = draft.requirements[0].atomic_claims[0]
    after = corrected.requirements[0].atomic_claims[0]
    assert after.parameter_id == target and after.label == resolve_definition(target).label
    assert before.parameter_id == action.previous_parameter_id == "specimen_length"
    assert after.model_dump(exclude={"label", "parameter_id"}) == before.model_dump(
        exclude={"label", "parameter_id"})
    assert action.citation == source[action.source_start:action.source_end]
    assert reconcile_feature_lengths(corrected, doc) == (corrected, [])
    # An available specimen length is not a capacity for its scribe or retained section.
    wrong = before.model_copy(update={"id": "lab", "raw_text": "Allowed specimen length"})
    assert evaluate_pair(after, wrong).status == "unknown"


@pytest.mark.parametrize(("quote", "physical", "changes"), [
    ("Cut a specimen 80 ± 5 mm long and mark a scribe on the panel.", None, {}),
    ("The through-film cut is 80 ± 5 mm wide.", None, {}),
    ("A straight through-film cut 80 ± 5 mm long and 1 mm wide is required.", None, {}),
    (SCRIBE, "If approved, " + SCRIBE, {}),
    ("Make a 37 mm long scribe", "Make a 37 mm long scribe unless the customer objects.",
     {"value": 37, "tolerance": None}),
    ("Scribe length: 80 mm.", "Obsolete limit. Scribe length: 80 mm.\n"
     "Scribe length: 80 mm.", {"value": 80, "tolerance": None}),
    ("Use a 37 mm long scribe to mark the panel.", None, {"value": 37, "tolerance": None}),
    ("Scribe length: 37 mm maximum.", None, {"value": 37, "tolerance": None}),
    ("Scribe length: 37 mm is forbidden.", None, {"value": 37, "tolerance": None}),
    ("Preserve a matching 300 mm section for thickness mapping only on replacement lots.",
     None, {"value": 300, "tolerance": None}),
    ("Make a 37 mm long scribe.", "The retired instruction was to Make a 37 mm long scribe.",
     {"value": 37, "tolerance": None}),
    (SCRIBE, SCRIBE + " " + SCRIBE, {}),
    (SCRIBE, "The purchaser requires a cut of another length.", {}),
    (SCRIBE, None, {"value": 85}), (SCRIBE, None, {"tolerance": None}),
    (SCRIBE, None, {"source_context": "Panel length"}),
    (SCRIBE, None, {"text_value": "Entire specimen"}),
    (SCRIBE, None, {"unit": "cm"}), (SCRIBE, None, {"source_pages": [2]}),
    (SCRIBE, None, {"normalization_state": "reviewed"}),
    (SCRIBE, None, {"kind": "criterion"}),
])
def test_ambiguous_unverified_and_manual_claims_remain_unchanged(quote, physical, changes):
    draft, doc = case(quote, physical=physical, **changes)
    assert reconcile_feature_lengths(draft, doc) == (draft, [])


def test_pdf_occurrence_without_an_owned_source_quote_does_not_relabel():
    draft, doc = case(evidence=[RequirementEvidence(page=1, quote="A different instruction.")])
    assert reconcile_feature_lengths(draft, doc) == (draft, [])


def test_fresh_extraction_and_reading_saved_machine_atoms_produce_same_subject():
    draft, doc = case()
    response = draft.model_dump(mode="json")
    run = CustomerRequirementRunner(StaticModelProvider(response)).run(doc)
    saved = CustomerExtractionRun.model_validate_json(run.model_dump_json())
    assert json.loads(saved.calls[0].raw_response) == response
    assert sum(isinstance(a, CustomerFeatureLengthAction) for a in saved.grounding_actions) == 1
    req = draft.requirements[0]
    views, proofs = physical_parameter_views([req], doc)
    assert views[req.id].atomic_claims == saved.extraction.requirements[0].atomic_claims
    assert proofs[req.id]["__source_derivations__"]["actions"][0]["parameter_id"] == "scribe_length"
    assert req.atomic_claims[0].parameter_id == "specimen_length"
