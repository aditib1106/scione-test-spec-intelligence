"""Human agreements about individual findings on one frozen machine assessment."""

from __future__ import annotations

from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import (
    JSON,
    Column,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    UniqueConstraint,
    func,
    insert,
    select,
)
from sqlalchemy.exc import IntegrityError

from scione.api.public_views import current_actor
from scione.auth.models import current_principal
from scione.library.store import (
    LibraryConflict,
    LibraryStore,
    LibraryStoreError,
    digest,
    now,
    schema_versions,
)

_COMPONENT = "check_dispositions"
metadata = MetaData()
events = Table(
    "check_disposition_events",
    metadata,
    Column("workspace_id", String(100), primary_key=True),
    Column("client_request_id", String(36), primary_key=True),
    Column("request_fingerprint", String(64), nullable=False),
    Column("comparison_id", String(32), nullable=False),
    # Hash the exact test/check IDs so MySQL's default case-insensitive collation
    # cannot merge distinct checks. Preserve the original identifiers in the payload.
    Column("thread_key", String(64), nullable=False),
    Column("version", Integer, nullable=False),
    Column("payload", JSON, nullable=False),
    UniqueConstraint("thread_key", "version", name="uq_check_disposition_thread_version"),
    Index("ix_check_disposition_report", "workspace_id", "comparison_id", "thread_key", "version"),
)


def upgrade_check_dispositions_schema(store: LibraryStore) -> None:
    with store.schema_upgrade() as engine:
        version_query = select(schema_versions.c.version).where(
            schema_versions.c.component == _COMPONENT
        )
        with engine.connect() as connection:
            version = connection.scalar(version_query)
        if version is None:
            metadata.create_all(engine)
            try:
                with engine.begin() as connection:
                    connection.execute(
                        insert(schema_versions).values(component=_COMPONENT, version=1)
                    )
                return
            except IntegrityError:
                with engine.connect() as connection:
                    version = connection.scalar(version_query)
        if version != 1:
            raise LibraryStoreError("The check decision schema needs a compatible application.")


def actionable_check(assessment: dict, requirement_id: str, check_id: str) -> dict:
    rows = [r for r in assessment["requirements"] if r.get("requirement_id") == requirement_id]
    if len(rows) != 1:
        raise HTTPException(400, "Select a test from this assessment.")
    row = rows[0]
    comparison = row["comparison"]
    if (
        comparison.get("status") == "excluded"
        or row.get("source_review_state") == "excluded"
        or row.get("report_scope_exclusion")
    ):
        raise HTTPException(400, "Restore this test before recording a check decision.")
    checks = [c for c in comparison["checks"] if c.get("id") == check_id]
    if (
        not check_id.strip()
        or check_id != check_id.strip()
        or len(check_id) > 256
        or len(checks) != 1
        or checks[0].get("status") not in {"gap", "unknown"}
    ):
        raise HTTPException(
            400, "Select an identifiable gap or unclear check from this assessment."
        )
    return checks[0]


class CheckDispositions:
    def __init__(self, store: LibraryStore, workspace_id: str):
        self.store, self.workspace_id = store, workspace_id

    def _thread(self, comparison_id: str, requirement_id: str, check_id: str) -> str:
        return digest([self.workspace_id, comparison_id, requirement_id, check_id])

    def latest(self, comparison_id: str) -> dict:
        upgrade_check_dispositions_schema(self.store)
        c = events.c
        versions = (
            select(c.thread_key, func.max(c.version).label("version"))
            .where(c.workspace_id == self.workspace_id, c.comparison_id == comparison_id)
            .group_by(c.thread_key)
            .subquery()
        )
        query = select(c.payload).join(
            versions, (c.thread_key == versions.c.thread_key) & (c.version == versions.c.version)
        )
        latest: dict[str, dict] = {}
        with self.store.engine.connect() as connection:
            for event in connection.scalars(query):
                latest.setdefault(event["requirement_id"], {})[event["check_id"]] = event
        return latest

    def history(
        self, comparison_id: str, requirement_id: str, check_id: str, *, through_version: int
    ) -> list[dict]:
        upgrade_check_dispositions_schema(self.store)
        with self.store.engine.connect() as connection:
            return list(
                connection.scalars(
                    select(events.c.payload)
                    .where(
                        events.c.thread_key
                        == self._thread(comparison_id, requirement_id, check_id),
                        events.c.version <= through_version,
                    )
                    .order_by(events.c.version)
                )
            )

    def save(self, assessment: dict, check: dict, body) -> None:
        upgrade_check_dispositions_schema(self.store)
        thread = self._thread(body.comparison_id, body.requirement_id, body.check_id)
        actor = current_actor()
        principal = current_principal()
        actor_label = "Local reviewer"
        if principal is not None and principal.user_id != "local":
            actor_label = principal.display_name.strip() or principal.username.strip() or "Lab user"
        request_id = str(body.client_request_id)
        request_hash = digest([actor, body.model_dump(mode="json")])
        request_query = select(events.c.request_fingerprint).where(
            events.c.workspace_id == self.workspace_id, events.c.client_request_id == request_id
        )
        event = {
            "event_id": str(uuid4()),
            "document_id": assessment["document"]["document_id"],
            "comparison_id": body.comparison_id,
            "input_fingerprint": body.input_fingerprint,
            "requirement_id": body.requirement_id,
            "check_id": body.check_id,
            "version": body.expected_version + 1,
            "machine_status": check["status"],
            "disposition": body.disposition,
            "note": body.note,
            "actor": actor,
            "actor_label": actor_label,
            "created_at": now(),
        }

        def replay(connection):
            prior = connection.scalar(request_query)
            if prior is not None and prior != request_hash:
                raise LibraryConflict(
                    "This save request was already used for a different decision."
                )
            return prior is not None

        conflict = "This check decision changed. Refresh before saving."
        try:
            with self.store.engine.begin() as connection:
                if replay(connection):
                    return
                prior = connection.scalar(
                    select(events.c.payload)
                    .where(events.c.thread_key == thread)
                    .order_by(events.c.version.desc())
                    .limit(1)
                )
                if (prior["version"] if prior else 0) != body.expected_version:
                    raise LibraryConflict(conflict)
                if body.disposition == "reopened" and (
                    prior is None or prior["disposition"] == "reopened"
                ):
                    raise LibraryConflict("This check is already open.")
                connection.execute(
                    insert(events).values(
                        workspace_id=self.workspace_id,
                        client_request_id=request_id,
                        request_fingerprint=request_hash,
                        comparison_id=body.comparison_id,
                        thread_key=thread,
                        version=event["version"],
                        payload=event,
                    )
                )
        except IntegrityError:
            with self.store.engine.connect() as connection:
                if replay(connection):
                    return
            raise LibraryConflict(conflict) from None
