"""Compile accepted semantic links into deterministic, source-preserving checks.

The model chooses correspondences, never capability verdicts. In particular an
unknown alignment must not accidentally use another similarly named lab row.
Method identity/edition decisions are supplied by the deterministic caller.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Literal

from scione.matching.compound import (
    compound_dimensions_check,
    declared_panel_size_check,
    is_nominal_panel_setup,
)
from scione.matching.coverage import coverage_pair
from scione.matching.literal_text import literal_comparison_claim
from scione.matching.metadata import canonical_alignment_pair
from scione.matching.models import SemanticMatchingRun
from scione.matching.optional_routes import optional_route_check
from scione.matching.parameter_policy import comparison_pair
from scione.matching.semantics import semantic_pair
from scione.matching.service import (
    _compatible_context,
    source_note_problem,
    validate_matching_output,
)
from scione.matching.workflow_roles import compound_plan_review_issues, compound_sample_plan_proofs
from scione.parameters import normalize_claim, resolve_definition
from scione.source_text import citation_contains
from scione.specifications.voltage_mode import qualify_lab_voltage
from scione.structured.comparison import compare_requirement
from scione.structured.lexical_grounding import grounded_source_numbers
from scione.structured.models import AtomicClaim, ClaimCheck, StructuredComparison
from scione.structured.normalization import known_source_fact_problem

MethodStatus = Literal["supported", "gap", "unknown"]


def _unknown_check(claim: AtomicClaim, reason: str) -> ClaimCheck:
    return ClaimCheck(
        id=claim.id,
        parameter_id=claim.parameter_id,
        label=claim.label,
        kind=claim.kind,
        stage=claim.stage,
        unit=claim.unit,
        requested=claim.display_value,
        status="unknown",
        reason=reason,
        source_pages=list(claim.source_pages),
        requirement_claim=claim.model_copy(deep=True),
    )


def _conditioning_air_request(claim, lab, source):
    """Resolve ambient conditioning only from its owned temperature/RH clause.

    This comparison copy cannot alias water, object/oven temperatures or a
    different phase. Neither the stored source nor the model input changes.
    """
    first = resolve_definition(normalize_claim(claim).parameter_id)
    second = resolve_definition(normalize_claim(lab).parameter_id)
    if not (
        first and first.id == "temperature"
        and second and second.id == "air_temperature"
        and claim.kind == lab.kind == "condition"
        and claim.stage == lab.stage == "conditioning"
        and claim.normalization_state != "unresolved"
        and lab.normalization_state != "unresolved"
        and claim.availability == lab.availability == "supported"
        and claim.source_context is None and lab.source_context is None
        and claim.source_pages
        and re.search(r"\bconditioning\b", claim.raw_text, re.I)
        and re.search(r"%\s*RH\b|\brelative\s+humidity\b", claim.raw_text, re.I)
        and re.search(r"\bconditioning\b", lab.raw_text, re.I)
        and not re.search(
            r"\b(?:water|liquid|oil|metal|object|oven|bath|immersion|immersed|solution|"
            r"fluid|coolant|not|except|unless|without)\b|"
            r"\b(?:specimen|sample|surface)\s+temperature\b",
            " ".join((claim.label, claim.raw_text, lab.label, lab.raw_text)), re.I,
        )
    ):
        return None
    pages = {
        row.page for row in source.evidence
        if citation_contains(row.quote, claim.raw_text)
    }
    numbers = {
        value for value in (claim.value, claim.minimum, claim.maximum, *claim.values)
        if value is not None
    }
    if (
        not set(claim.source_pages) <= pages
        or not numbers
        or numbers != grounded_source_numbers(claim.raw_text, unit=claim.unit)
    ):
        return None
    return claim.model_copy(deep=True, update={"parameter_id": "air_temperature"}), {
        "rule": "owned_conditioning_temperature_and_relative_humidity",
        "field": "parameter_id", "source": claim.parameter_id,
        "canonical": "air_temperature", "side": "requirement",
        "source_pages": list(claim.source_pages), "source_quote": claim.raw_text,
    }


def _exact_field_check(claim, normalized, source, declared, method_status, owner_test_labels=()):
    """A single registered field can be decisive without a model correspondence.

    This never searches another capability or uses names/custom IDs, and never
    overrides source uncertainty, missing scope, conflicting declarations or an
    unresolved method. The raw AI deferral remains stored unchanged.
    """
    if (
        method_status != "supported"
        or claim.normalization_state == "unresolved"
        or len({row.configuration for row in declared.values() if row.configuration}) > 1
        or not (definition := resolve_definition(claim.parameter_id))
        or known_source_fact_problem(claim, source.requirement)
    ):
        return None
    candidates = []
    for lab in declared.values():
        lab_definition = resolve_definition(normalize_claim(lab).parameter_id)
        requested, source_actions = claim, []
        if not lab_definition or lab_definition.id != definition.id:
            proof = _conditioning_air_request(claim, lab, source.requirement)
            if proof is None:
                continue
            requested, action = proof
            source_actions.append(action)
        try:
            request, declaration = comparison_pair(requested, lab)
            request, declaration, actions = canonical_alignment_pair(
                request,
                declaration,
                source.requirement,
                list(declared.values()),
                owner_test_labels=owner_test_labels,
            )
        except ValueError:
            continue
        if _compatible_context(request, declaration) is None:
            candidates.append((request, declaration, [*source_actions, *actions], lab))
    if len(candidates) != 1:
        return None
    request, declaration, actions, original_lab = candidates[0]
    comparison = compare_requirement(
        normalized.model_copy(update={"claims": [request], "review_issues": []}),
        [declaration],
        method_status=method_status,
        original_declarations={original_lab.id: original_lab},
    )
    check = comparison.checks[-1]
    if check.status not in {"supported", "gap"}:
        return None
    check.parameter_id = claim.parameter_id
    check.label = claim.label
    check.kind = claim.kind
    check.requirement_claim = claim.model_copy(deep=True)
    check.comparison_basis = "deterministic_exact_fields"
    check.comparison_metadata = actions
    if any(
        action.get("side") == "declaration" and action.get("field") == "text_value"
        for action in actions
    ):
        check.declared = original_lab.display_value
    return check


def _literal_field_check(
    literal, original, normalized, declared, method_status, source_requirement, owner_test_labels=()
):
    """An exact, complete descriptive declaration needs no invented parameter.

    This is scoped to the already selected test/method. A number, partial
    residual or unlocated quotation cannot reach this function as ``literal``.
    """
    if (
        literal is None
        or method_status != "supported"
        or len({row.configuration for row in declared.values() if row.configuration}) > 1
    ):
        return None
    candidates = []
    for lab in declared.values():
        if (
            lab.normalization_state == "unresolved"
            or lab.operator not in {"text", "required"}
            or not lab.text_value
        ):
            continue
        try:
            request, declaration = comparison_pair(literal, lab)
            request, declaration, actions = canonical_alignment_pair(
                request,
                declaration,
                source_requirement,
                list(declared.values()),
                owner_test_labels=owner_test_labels,
            )
        except ValueError:
            continue
        if (
            request.text_value == declaration.text_value
            and _compatible_context(request, declaration) is None
        ):
            candidates.append((request, declaration, actions, lab))
    if len(candidates) != 1:
        return None
    request, declaration, actions, original_lab = candidates[0]
    result = compare_requirement(
        normalized.model_copy(update={"claims": [request], "review_issues": []}),
        [declaration],
        method_status=method_status,
    )
    check = result.checks[-1]
    if check.status not in {"supported", "gap"}:
        return None
    check.parameter_id = original.parameter_id
    check.label = original.label
    check.requirement_claim = original.model_copy(deep=True)
    check.comparison_basis = "deterministic_literal_text"
    check.declared = original_lab.display_value
    check.comparison_metadata = [
        *actions,
        {
            "rule": "complete_located_nonnumeric_source_text",
            "field": "comparison_type",
            "canonical": "verbatim_source_clause",
        },
    ]
    return check


def compile_matching_run(
    run: SemanticMatchingRun,
    method_status_by_requirement: Mapping[str, MethodStatus],
) -> list[StructuredComparison]:
    """Compare only accepted links against an explicitly supplied method policy.

    Parameters and numeric source data are never rewritten in ``run``. When
    names differ, comparison copies use an existing registered ID from either
    side (or the requested custom ID) solely for that check. Original IDs, values, units,
    contexts, availability and raw text remain unchanged and traceable.

    Every requirement needs a method status from the deterministic caller. An
    AI selection cannot turn a method gap into support. A missing/unresolved AI
    test/capability selection also cannot be certified just because the catalog
    contains a familiar method. This function does not persist human decisions.
    """

    if run.status != "completed" or run.output is None:
        raise ValueError("Only a completed matching run can be compiled.")
    requirements = {row.requirement.id: row for row in run.input_snapshot.requirements}
    if set(method_status_by_requirement) != requirements.keys():
        raise ValueError("Supply exactly one method status for every input requirement.")
    if any(
        status not in {"supported", "gap", "unknown"}
        for status in method_status_by_requirement.values()
    ):
        raise ValueError("Method status must be supported, gap or unknown.")
    # Validate again at the boundary, including persisted/reloaded objects. Never
    # compile the raw proposal or trust a caller-mutated list of claim IDs.
    accepted, _ = validate_matching_output(run.input_snapshot, run.output)
    alignments = {row.requirement_id: row for row in accepted.items}
    capabilities = {row.capability.id: row for row in run.input_snapshot.capabilities}
    comparisons = []
    for identifier, source in requirements.items():
        alignment = alignments[identifier]
        status = method_status_by_requirement[identifier]
        if status == "supported" and (
            alignment.identity_status != "aligned" or alignment.capability_id is None
        ):
            status = "unknown"
        owner_test_labels = ()
        if alignment.identity_status == "aligned" and alignment.canonical_test_id:
            selected_test = run.input_snapshot.catalog.test_by_id(alignment.canonical_test_id)
            owner_test_labels = (selected_test.name, *(a.text for a in selected_test.aliases))
        normalized = source.normalized.model_copy(deep=True)
        sample_plans = compound_sample_plan_proofs(source)
        resolved_plan_issues = compound_plan_review_issues(source, sample_plans)
        normalized.review_issues = [
            issue for issue in normalized.review_issues if issue not in resolved_plan_issues
        ]
        method_comparison = compare_requirement(
            normalized.model_copy(update={"claims": []}), [], method_status=status
        )
        checks = method_comparison.checks
        # Reuse only the established non-capability workflow classification.
        # The complete source is needed to detect mixed operating clauses;
        # no capability, numeric/support judgment or guessed link is borrowed.
        workflow_notes = {
            check.id: check
            for check in compare_requirement(normalized, [], method_status=status).checks
            if check.status == "informational"
        }
        for claim in normalized.claims:
            if proof := sample_plans.get(claim.id):
                workflow_notes[claim.id] = ClaimCheck(
                    id=claim.id, parameter_id=claim.parameter_id, label=claim.label,
                    kind="instruction", stage=claim.stage, requested=claim.display_value,
                    status="informational",
                    reason="The complete source-bound specimen allocation is retained for "
                    "planning and quoting; it does not describe machine operating capacity.",
                    source_pages=list(claim.source_pages),
                    requirement_claim=claim.model_copy(deep=True),
                    comparison_metadata=[proof],
                )
        declared = (
            {row.id: row for row in capabilities[alignment.capability_id].claims}
            if alignment.capability_id is not None
            else {}
        )
        selected_capability = capabilities.get(alignment.capability_id)
        declared_method_codes = tuple(
            run.input_snapshot.catalog.method_by_id(identifier).identifier
            for identifier in selected_capability.capability.method_ids
        ) if selected_capability else ()
        claim_links = {row.requirement_claim_id: row for row in alignment.claim_alignments}
        for claim in normalized.claims:
            link = claim_links[claim.id]
            if link.context_role and source_note_problem(claim, link, source) is None:
                planning = link.context_role == "sample_plan"
                project = link.context_role == "project_workflow"
                checks.append(
                    ClaimCheck(
                        id=claim.id,
                        label=claim.label
                        if planning
                        else "Project deliverable"
                        if project
                        else "Source context",
                        parameter_id=claim.parameter_id if planning else None,
                        kind="instruction",
                        stage=claim.stage,
                        requested=claim.display_value if planning else claim.raw_text,
                        status="informational",
                        reason=(
                            "Sample submission/allocation retained for scheduling and quoting; "
                            "it is not a machine operating limit. "
                            if planning
                            else "Shared project deliverable retained for project review; "
                            "it does not establish another test capability. "
                            if project
                            else "Retained as source context, not a separate capability demand. "
                        )
                        + link.reason,
                        source_pages=list(claim.source_pages),
                        requirement_claim=claim.model_copy(deep=True),
                        comparison_basis="semantic_alignment",
                        comparison_metadata=[
                            {
                                "rule": "guarded_ai_source_context_classification",
                                "context_role": link.context_role,
                                "represented_by_source_ids": list(link.represented_by_source_ids),
                                "establishes_lab_support": False,
                            }
                        ],
                    )
                )
                continue
            route_note = optional_route_check(run, source, claim)
            if route_note is not None:
                checks.append(route_note)
                continue
            if claim.id in workflow_notes:
                checks.append(workflow_notes[claim.id])
                continue
            literal = literal_comparison_claim(claim, source.requirement)
            if (
                claim.normalization_state == "unresolved" or not claim.parameter_id
            ) and literal is None:
                checks.append(
                    _unknown_check(
                        claim,
                        "The source fact has not been normalized reliably; "
                        "semantic correspondence does not repair or replace source facts.",
                    )
                )
                continue
            if is_nominal_panel_setup(claim, source.requirement):
                panel_size = declared_panel_size_check(
                    claim, declared.values(), source=source.requirement, method_status=status
                )
                checks.append(panel_size or _unknown_check(
                    claim, "The selected test needs a confirmed method and compatible length "
                    "and width limits for this panel setup."
                ))
                continue
            if link.relation != "same_parameter":
                proved = _literal_field_check(
                    literal,
                    claim,
                    normalized,
                    declared,
                    status,
                    source.requirement,
                    owner_test_labels,
                )
                proved = proved or _exact_field_check(
                    claim, normalized, source, declared, status, owner_test_labels
                )
                checks.append(proved or _unknown_check(claim, link.reason))
                continue
            compound = compound_dimensions_check(
                claim, [declared[i] for i in link.capability_claim_ids], source=source.requirement
            )
            if compound is not None:
                checks.append(compound)
                continue
            # The accepted link is scoped to one exact input claim. Do not pass
            # the full capability to the comparator, which could silently fall
            # back to an unrelated row sharing the same parameter name.
            policy_pairs = []
            metadata_actions = []
            for lab_id in link.capability_claim_ids:
                declaration = declared[lab_id]
                if status == "supported" and len(link.capability_claim_ids) == 1:
                    declaration, voltage_proof = qualify_lab_voltage(claim, declaration, normalized)
                    if voltage_proof:
                        metadata_actions.append(voltage_proof)
                policy_pairs.append(comparison_pair(literal or claim, declaration))
            projected_pairs = [
                canonical_alignment_pair(
                    request,
                    lab,
                    source.requirement,
                    list(declared.values()),
                    wording_bridge=bool(link.context_equivalence or link.joint_scope_equivalence),
                    owner_test_labels=owner_test_labels,
                    declared_method_codes=declared_method_codes,
                )
                for request, lab in policy_pairs
            ]
            policy_pairs = [(request, lab) for request, lab, _actions in projected_pairs]
            metadata_actions.extend(
                {**action, "capability_claim_id": lab_id}
                for (_request, _lab, actions), lab_id in zip(
                    projected_pairs, link.capability_claim_ids, strict=True
                )
                for action in actions
            )
            # Validation has rejected conflicting registered definitions. All
            # accepted declarations for one request must also share one policy;
            # otherwise an unfamiliar ID could mix unrelated known concepts.
            if len({request.parameter_id for request, _ in policy_pairs}) != 1:
                checks.append(
                    _unknown_check(claim, "Linked declarations use different parameter policies.")
                )
                continue
            comparison_claim = policy_pairs[0][0]
            coverage_pairs = [
                coverage_pair(request, lab, link, source=source.requirement)
                for request, lab in policy_pairs
            ]
            metadata_actions.extend(
                {**action, "capability_claim_id": lab_id}
                for lab_id, (_lab, actions) in zip(
                    link.capability_claim_ids, coverage_pairs, strict=True
                )
                for action in actions
            )
            pairs = [
                semantic_pair(request, lab, link, source=source.requirement)
                for (request, _), (lab, _actions) in zip(policy_pairs, coverage_pairs, strict=True)
            ]
            linked_claims = [pair.declaration for pair in pairs]
            if link.value_relation == "incompatible":
                check = _unknown_check(claim, link.reason)
                check.status = "gap"
                check.declared = "; ".join(
                    declared[i].display_value for i in link.capability_claim_ids
                )
                check.capability_claim_ids = list(link.capability_claim_ids)
                check.comparison_basis = "semantic_alignment"
                check.comparison_metadata = metadata_actions
                checks.append(check)
                continue
            one = compare_requirement(
                # Requirement-wide review is already retained once in the
                # initial method comparison; never duplicate it per claim.
                normalized.model_copy(update={"claims": [comparison_claim], "review_issues": []}),
                linked_claims,
                method_status=status,
                original_declarations=declared,
            )
            for check in one.checks[1:]:
                # Canonical policy selection is not an edit to the customer's
                # stored claim or its displayed source identity.
                check.parameter_id = claim.parameter_id
                check.label = claim.label
                check.kind = claim.kind
                check.requirement_claim = claim.model_copy(deep=True)
                check.comparison_basis = (
                    "literal_descriptive_correspondence" if literal else "semantic_alignment"
                )
                if any(
                    action.get("rule") == "incomplete_measurement_directions"
                    for action in check.comparison_metadata
                ):
                    checks.append(check)
                    continue
                check.comparison_metadata.extend(metadata_actions)
                check.capability_claim_ids = list(link.capability_claim_ids)
                if link.value_relation:
                    check.declared = "; ".join(
                        declared[i].display_value for i in link.capability_claim_ids
                    )
                if link.joint_scope_equivalence:
                    check.comparison_metadata.append(
                        {
                            "field": "joint_scope_wording",
                            "semantic_inference": True,
                            "rule": "source_owned_cross_field_wording",
                            **link.joint_scope_equivalence.model_dump(),
                        }
                    )
                if any(
                    action.get("side") == "declaration" and action.get("field") == "text_value"
                    for action in metadata_actions
                ):
                    check.declared = "; ".join(
                        declared[lab_id].display_value for lab_id in link.capability_claim_ids
                    )
                if any(pair.applied for pair in pairs):
                    check.declared = "; ".join(
                        declared[lab_id].display_value for lab_id in link.capability_claim_ids
                    )
                    check.reason += (
                        " Wording correspondence uses an explicit AI proposal between "
                        "the recorded source and lab fields; original values remain preserved."
                    )
                checks.append(check)
        raw = source.requirement
        if not normalized.claims and any(
            (
                raw.conditions,
                raw.acceptance_criteria,
                raw.applicability,
                raw.special_instructions,
                raw.atomic_claims,
            )
        ):
            checks.append(
                ClaimCheck(
                    id=f"{identifier}_missing_normalized_claims",
                    parameter_id=None,
                    label="Unresolved source requirements",
                    kind="scope",
                    requested="Source-stated requirements retained in the extraction",
                    status="unknown",
                    reason="The source includes requirements but no usable normalized claims. "
                    "A method match alone does not establish that these requirements are covered.",
                    source_pages=sorted({row.page for row in raw.evidence}),
                )
            )
        counts = {
            state: sum(check.status == state for check in checks)
            for state in ("supported", "gap", "unknown")
        }
        if status == "gap":
            overall = "not_matched"
        elif counts["gap"]:
            overall = "partially_matched" if counts["supported"] else "not_matched"
        elif counts["unknown"]:
            overall = "needs_information"
        else:
            overall = "fully_matched"
        comparisons.append(
            StructuredComparison(
                requirement_id=identifier,
                status=overall,
                checks=checks,
                supported_count=counts["supported"],
                gap_count=counts["gap"],
                unknown_count=counts["unknown"],
            )
        )
    return comparisons
