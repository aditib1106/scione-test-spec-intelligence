"""Extraction review and matching agree when a complete sample plan is in the PDF."""

import pytest
from test_conditioning_fact_completion import fixture
from test_spec_review import _run

from scione.specifications.models import RequestedMethod, RequirementEvidence
from scione.specifications.review import assess_requirements
from scione.specifications.review_audits import outstanding_source_issues
from scione.structured import normalize_requirement
from scione.structured.models import AtomicClaim

PLAN = 'assign three to baseline checks, three to thermal cycling and three to dispute retention'
SETUP = 'From each lot, coat nine flat steel panels; '


def example(physical=None, *, atom_text=PLAN, evidence=None, changes=None):
    raw = PLAN + '.'
    source = physical or SETUP + raw
    req, doc = fixture(raw, physical=source, evidence=[RequirementEvidence(
        page=1, quote=evidence or raw,
    )])
    req.id = 'req_001'
    req.requested_methods = [RequestedMethod(code='ISO 60038:2021')]
    req.atomic_claims = [AtomicClaim.model_validate({
        'id': 'alloc', 'parameter_id': 'panel_allocation', 'label': 'Panel allocation',
        'kind': 'condition', 'stage': 'general', 'operator': 'text', 'text_value': atom_text,
        'raw_text': PLAN, 'source_pages': [1], 'source_context': 'per lot of nine panels',
        **(changes or {}),
    })]
    return req, doc, normalize_requirement(req, native_first=True)


def test_count_already_retained_in_each_destination_no_longer_sends_staff_to_pdf():
    req, doc, normalized = example(
        physical=SETUP + PLAN.replace('thermal cycling', 'thermal\ncycling') + '.'
    )
    original = normalized.model_dump_json()
    [issue] = normalized.review_issues
    assert issue.endswith('Unrepresented source quantity: 3.')
    normalized.review_issues.append('req_001 another_audit: Unrepresented source quantity: 3.')
    assert outstanding_source_issues(req, normalized, doc) == [normalized.review_issues[-1]]
    normalized.review_issues.pop()
    assert normalized.model_dump_json() == original
    run = _run(rows=[req])
    run.document_id = doc.document_id
    assessment = assess_requirements(run, doc)[req.id]
    assert issue not in assessment.reasons
    assert assessment.state == 'ready'
    # An independent model caution still blocks the same test.
    run.extraction.review_issues.append('req_001: Customer must select a test method.')
    assert assess_requirements(run, doc)[req.id].state == 'needs_attention'


@pytest.mark.parametrize(('physical', 'text', 'quote', 'changes'), [
    (SETUP + PLAN.replace('three to thermal', 'two to thermal') + '.', PLAN, None, {}),
    (PLAN + '. ' + PLAN + '.', PLAN, None, {}),
    ('Unless waived, ' + PLAN + '.', PLAN, None, {}),
    ('If instructed, prepare the panels; ' + PLAN + '.', PLAN, None, {}),
    (PLAN + ' and two to pressure testing.', PLAN, None, {}),
    (PLAN + ' unless cold.', PLAN, None, {}),
    (PLAN + '.', PLAN.replace('three to thermal', 'two to thermal'), None, {}),
    (PLAN + '.', PLAN, 'Elsewhere on this page, ' + PLAN + '.', {}),
    (PLAN + '.', PLAN, None, {'source_pages': [2]}),
    (SETUP + PLAN + '.', PLAN, None, {'source_context': 'per panel'}),
    (SETUP + PLAN + '.', PLAN, None, {'source_context': 'per lot of ten panels'}),
    (SETUP + PLAN + '.', PLAN, None, {'availability': 'unknown'}),
    (PLAN + '.', PLAN, None, {'normalization_state': 'unresolved', 'parameter_id': None}),
])
def test_ambiguous_unlocated_changed_or_partial_plans_preserve_all_audits(
    physical, text, quote, changes,
):
    req, doc, normalized = example(physical, atom_text=text, evidence=quote, changes=changes)
    assert normalized.review_issues
    assert outstanding_source_issues(req, normalized, doc) == normalized.review_issues
