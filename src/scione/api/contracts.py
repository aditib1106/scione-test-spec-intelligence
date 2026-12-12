"""HTTP write contracts with explicit consent, edit versions and input fingerprints."""

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from scione.catalogs.models import LabCapability
from scione.specifications.models import CustomerRequirement

ProviderName = Literal["groq", "gemini", "fireworks", "sail"]


class WriteModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class LabExample(WriteModel):
    version: int = Field(ge=1)
    example: Literal["legacy", "csp301", "csp301_typed", "csp301_detailed", "csp301_demo"] = (
        "legacy"
    )
    replace_existing: bool = False
    acknowledged: bool = False


class PrivateTestInput(WriteModel):
    id: str | None = Field(default=None, pattern=r"^labtest_[a-f0-9]{32}$")
    name: str = Field(min_length=1, max_length=300)
    description: str = Field(default="", max_length=4000)
    aliases: list[str] = Field(default_factory=list, max_length=20)


class PrivateMethodInput(WriteModel):
    id: str | None = Field(default=None, pattern=r"^labmethod_[a-f0-9]{32}$")
    name: str = Field(min_length=1, max_length=300)
    identifier: str = Field(default="", max_length=200)
    aliases: list[str] = Field(default_factory=list, max_length=20)


class CapabilityWrite(WriteModel):
    version: int = Field(ge=1)
    capability: LabCapability
    custom_test: PrivateTestInput | None = None
    custom_methods: list[PrivateMethodInput] = Field(default_factory=list, max_length=30)


class CapabilityRemoval(WriteModel):
    version: int = Field(ge=1)


class LibraryMetadata(WriteModel):
    company_name: str | None = Field(default=None, max_length=300)
    specification_id: str | None = Field(default=None, max_length=300)
    title: str | None = Field(default=None, max_length=500)
    revision: str | None = Field(default=None, max_length=300)
    specification_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    family_id: str | None = Field(default=None, max_length=32)
    expected_version: int = Field(default=0, ge=0)

    @field_validator("specification_date")
    @classmethod
    def valid_specification_date(cls, value):
        if value is not None:
            date.fromisoformat(value)
        return value


class LibraryRemoval(WriteModel):
    version: int = Field(ge=0)


class SourceReview(WriteModel):
    run_id: str
    version: int = Field(ge=0)
    requirement_ids: list[str] = Field(min_length=1)
    decision: Literal["confirmed", "excluded", "needs_review"]
    note: str = Field(default="", max_length=4000)
    acknowledged: bool = False
    facts_version: int = Field(default=0, ge=0)


class DocumentNotesReview(WriteModel):
    source_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    expected_version: int = Field(ge=0)
    note_ids: list[str] = Field(min_length=1, max_length=256)
    reviewed: bool


class SourceFactsEdit(WriteModel):
    run_id: str
    expected_version: int = Field(ge=0)
    expected_review_version: int = Field(ge=0)
    requirements: list[CustomerRequirement] = Field(min_length=1, max_length=1000)
    note: str = Field(min_length=1, max_length=4000)


class SourceRequirementAdd(WriteModel):
    run_id: str
    expected_version: int = Field(ge=0)
    expected_review_version: int = Field(ge=0)
    requirement: CustomerRequirement
    note: str = Field(min_length=1, max_length=4000)


class AnalysisRequest(WriteModel):
    provider: ProviderName
    model: str = Field(min_length=1, max_length=500)
    strategy: Literal[
        "inventory_compact_document", "compact_document", "whole_document", "focused_passes"
    ] = "inventory_compact_document"
    output_limit: int = Field(ge=512, le=65536)
    permission: bool = False
    free_tier_confirmed: bool = False
    billing_acknowledged: bool = False


class ReportInput(WriteModel):
    run_id: str
    input_fingerprint: str


class AssessmentReview(WriteModel):
    comparison_id: str = Field(min_length=1, max_length=32)
    input_fingerprint: str = Field(min_length=1, max_length=64)
    requirement_id: str = Field(min_length=1, max_length=100)
    expected_version: int = Field(ge=0)
    review_status: Literal["accepted", "pending"] = "accepted"
    decision: Literal["keep", "clarify_customer", "outsource", "decline"] = "keep"
    note: str = Field(default="", max_length=4000)

    @model_validator(mode="after")
    def explain_followup(self):
        if self.decision != "keep" and not self.note:
            raise ValueError("Add a note explaining the selected follow-up decision.")
        return self


class CheckDisposition(WriteModel):
    comparison_id: str = Field(min_length=1, max_length=32)
    input_fingerprint: str = Field(min_length=1, max_length=64)
    requirement_id: str = Field(min_length=1, max_length=100)
    check_id: str = Field(min_length=1, max_length=256)
    expected_version: int = Field(ge=0)
    client_request_id: UUID
    disposition: Literal["clarified", "agreed_gap", "customer_waived", "reopened"]
    note: str = Field(min_length=1, max_length=2000)


class CustomerClarification(WriteModel):
    comparison_id: str = Field(min_length=1, max_length=32)
    input_fingerprint: str = Field(min_length=1, max_length=64)
    requirement_id: str = Field(min_length=1, max_length=100)
    expected_version: int = Field(ge=0)
    client_request_id: UUID
    event_kind: Literal["question", "customer_reply"]
    text: str = Field(min_length=1, max_length=4000)
    contact: str = Field(default="", max_length=300)
    question_id: UUID | None = None
    origin_scope: Literal["test", "check"] | None = None
    check_id: str | None = Field(default=None, min_length=1, max_length=256)
    check_index: int | None = Field(default=None, ge=0, strict=True)

    @model_validator(mode="after")
    def scoped_reply(self):
        if self.event_kind == "customer_reply" and self.question_id is None:
            raise ValueError("Choose the question this customer reply answers.")
        if self.event_kind == "question" and self.question_id is not None:
            raise ValueError("A new question cannot answer an earlier question.")
        if self.event_kind == "customer_reply" and self.origin_scope is not None:
            raise ValueError("A reply follows the original question.")
        has_check = self.check_id is not None or self.check_index is not None
        if has_check != (self.origin_scope == "check"):
            raise ValueError("Provide a check reference only for a question about a requirement.")
        return self


class MatchingRequest(ReportInput):
    provider: ProviderName
    model: str = Field(min_length=1, max_length=200)
    output_limit: int = Field(default=8000, ge=512, le=65536)
    permission: bool = False
    rerun: bool = False


class ReportEdit(ReportInput):
    version: int = Field(ge=0)


class ExclusionReview(ReportEdit):
    requirement_ids: list[str] = Field(min_length=1)
    excluded: bool
    note: str = Field(default="", max_length=4000)


class ScopeReview(ReportEdit):
    requirement_ids: list[str] = Field(min_length=1)
    supported: bool
    note: str = Field(default="", max_length=4000)
    acknowledged: bool = False


class MappingInput(WriteModel):
    canonical_test_id: str | None = None
    selected_method_codes: list[str] | None = None
    capability_id: str | None = None
    capability_verdict: Literal["unreviewed", "supported", "unsupported"] = "unreviewed"
    note: str = Field(default="", max_length=4000)

    @field_validator("selected_method_codes")
    @classmethod
    def distinct_methods(cls, value: list[str] | None) -> list[str] | None:
        if value is not None and len(value) != len(set(value)):
            raise ValueError("Select each source method only once.")
        return value


class MappingReview(ReportEdit):
    requirement_id: str
    mapping: MappingInput


class MappingReset(ReportEdit):
    requirement_id: str


class QuantityReview(ReportEdit):
    requirement_id: str
    quantity: str | None
    scope_and_basis_confirmed: bool = False
    note: str = Field(default="", max_length=4000)


class ResetRequest(WriteModel):
    acknowledged: Literal[True]
