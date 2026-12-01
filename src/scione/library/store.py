"""Small relational archive; original PDFs/model responses remain immutable files.

SQLite is an embedded development/test default. The same schema supports MySQL
through SCIONE_DATABASE_URL. No connection is opened by construction/import.
"""

from __future__ import annotations

import hashlib
import json
import threading
from collections.abc import Callable
from contextlib import contextmanager
from copy import deepcopy
from datetime import UTC, date, datetime
from pathlib import Path
from uuid import uuid4

from pydantic import ValidationError
from sqlalchemy import (
    JSON,
    Column,
    ForeignKey,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Table,
    UniqueConstraint,
    create_engine,
    delete,
    event,
    insert,
    inspect,
    select,
    text,
    update,
)
from sqlalchemy.dialects.mysql import LONGBLOB
from sqlalchemy.engine import Connection, Engine, RowMapping, make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.pool import StaticPool

from scione.specifications.models import CustomerExtraction


class LibraryStoreError(RuntimeError):
    """A database operation failed, without exposing connection credentials."""


class LibraryConflict(LibraryStoreError):
    """The saved record changed or a revision relationship is inconsistent."""


metadata = MetaData()
schema_versions = Table(
    "schema_versions",
    metadata,
    Column("component", String(64), primary_key=True),
    Column("version", Integer, nullable=False),
)
companies = Table(
    "companies",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("lookup_key", String(64), unique=True, nullable=False),
    Column("name", String(300), nullable=False),
)
families = Table(
    "specification_families",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("company_id", String(32), ForeignKey("companies.id")),
    Column("specification_id", String(300)),
    Column("title", String(500)),
)
documents = Table(
    "specification_versions",
    metadata,
    Column("document_id", String(16), primary_key=True),
    Column("family_id", String(32), ForeignKey("specification_families.id"), nullable=False),
    Column("original_name", String(500), nullable=False),
    Column("revision", String(300)),
    Column("specification_date", String(10)),
    Column("created_at", String(40), nullable=False),
    Column("updated_at", String(40), nullable=False),
    Column("version", Integer, nullable=False, default=0),
)
runs = Table(
    "extraction_records",
    metadata,
    Column("run_id", String(500), primary_key=True),
    Column(
        "document_id", String(16), ForeignKey("specification_versions.document_id"), nullable=False
    ),
    Column("normalizer_version", String(100), nullable=False),
    Column("created_at", String(40), nullable=False),
    Column("source", JSON, nullable=False),
)
document_archives = Table(
    "specification_archives",
    metadata,
    Column(
        "document_id",
        String(16),
        ForeignKey("specification_versions.document_id"),
        primary_key=True,
    ),
    Column("archived_at", String(40), nullable=False),
)
requirements = Table(
    "requirements",
    metadata,
    Column("key", String(64), primary_key=True),
    Column("run_id", String(500), ForeignKey("extraction_records.run_id"), nullable=False),
    Column("requirement_id", String(100), nullable=False),
    Column("position", Integer, nullable=False),
    Column("test_name", String(500), nullable=False),
    Column("methods", JSON, nullable=False),
    Column("raw", JSON, nullable=False),
    UniqueConstraint("run_id", "requirement_id", name="uq_requirements_run_requirement"),
)
claims = Table(
    "requirement_claims",
    metadata,
    Column("key", String(64), primary_key=True),
    Column("requirement_key", String(64), ForeignKey("requirements.key"), nullable=False),
    Column("position", Integer, nullable=False),
    Column("parameter_id", String(200)),
    Column("kind", String(50), nullable=False),
    Column("stage", String(200)),
    Column("unit", String(60)),
    Column("payload", JSON, nullable=False),
)
capabilities = Table(
    "capability_revisions",
    metadata,
    Column("fingerprint", String(64), primary_key=True),
    Column("lab_id", String(200), nullable=False),
    Column("lab_version", Integer, nullable=False),
    Column("created_at", String(40), nullable=False),
    Column("payload", JSON, nullable=False),
)
comparisons = Table(
    "comparison_runs",
    metadata,
    Column("comparison_id", String(32), primary_key=True),
    Column(
        "document_id", String(16), ForeignKey("specification_versions.document_id"), nullable=False
    ),
    Column("input_fingerprint", String(64), nullable=False, unique=True),
    Column("created_at", String(40), nullable=False),
    Column("payload", JSON, nullable=False),
    Column("pdf", LargeBinary().with_variant(LONGBLOB(), "mysql")),
)

# Storage-only representation. Public callers always receive the reconstructed
# immutable snapshot, never this envelope or the small monitoring projection.
_EXPORT_REFERENCE = "_scione_comparison_export_reference"
_EXPORT_REFERENCE_VERSION = 1
_COMPARISON_IDENTITY = frozenset({"comparison_id", "created_at"})
_EXPORT_OVERLAYS = frozenset({
    "machine_comparison_id", "assessment_reviews", "customer_clarifications", "check_dispositions",
    "export_format_version",
})


def _export_monitoring_projection(payload: dict) -> dict:
    """Keep the existing SQL summary/source-review readers losslessly useful."""
    return {
        "summary": deepcopy(payload.get("summary")),
        "requirements": [
            {"source_review_state": row.get("source_review_state")}
            for row in payload["requirements"]
        ],
    }


def now() -> str:
    return datetime.now(UTC).isoformat()


def digest(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False, default=str).encode()
    ).hexdigest()


def _same_extraction_source(archived: object, current: dict) -> bool:
    """Allow additive contract defaults without replacing historical source JSON.

    Older archives can omit newly introduced optional fields, such as an atom's
    source_context. Revalidate that snapshot through the current strict contract
    for comparison only. Unknown fields, invalid records and actual source edits
    still conflict; no normalized content is written back to the source archive.
    """
    if archived == current:
        return True
    try:
        compatible = CustomerExtraction.model_validate(archived).model_dump(mode="json")
    except ValidationError:
        return False
    return compatible == current


def specification_date(value: object) -> str | None:
    """A customer-document date, never inferred from its upload timestamp."""
    if value is None or value == "":
        return None
    if not isinstance(value, str) or len(value) != 10:
        raise LibraryStoreError("Use a specification date in YYYY-MM-DD format.")
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        raise LibraryStoreError("Use a valid specification date in YYYY-MM-DD format.") from None
    if parsed.isoformat() != value:
        raise LibraryStoreError("Use a specification date in YYYY-MM-DD format.")
    return value


def _upgrade_library_schema(engine) -> None:
    """Add the nullable version date while preserving original revision labels."""
    with engine.connect() as connection:
        version = connection.execute(
            select(schema_versions.c.version).where(schema_versions.c.component == "library")
        ).scalar_one_or_none()
    if version not in {None, 1, 2}:
        raise LibraryStoreError("This database schema needs a compatible application version.")
    columns = {item["name"] for item in inspect(engine).get_columns(documents.name)}
    if "specification_date" not in columns:
        try:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE specification_versions "
                        "ADD COLUMN specification_date VARCHAR(10) NULL"
                    )
                )
        except SQLAlchemyError:
            if "specification_date" not in {
                item["name"] for item in inspect(engine).get_columns(documents.name)
            }:
                raise
    with engine.begin() as connection:
        if version is None:
            connection.execute(insert(schema_versions).values(component="library", version=2))
        elif version == 1:
            connection.execute(
                update(schema_versions)
                .where(
                    schema_versions.c.component == "library",
                    schema_versions.c.version == 1,
                )
                .values(version=2)
            )


class LibraryStore:
    def __init__(self, root: Path, database_url: str | None = None):
        self.root = Path(root).absolute()
        self.url = database_url
        self._engine: Engine | None = None
        self._lock = threading.RLock()

    @property
    def backend(self) -> str:
        return make_url(self.url).get_backend_name() if self.url else "sqlite"

    @property
    def engine(self) -> Engine:
        """The shared SQL connection pool, initialized lazily and without exposing its URL."""
        return self._db()

    @contextmanager
    def schema_upgrade(self):
        """Serialize this process's lazy schema initialization across requests.

        Cloud releases execute database-upgrade before web/worker start. This
        also protects the local app's concurrent first-use requests.
        """
        with self._lock:
            yield self._db()

    def _db(self) -> Engine:
        with self._lock:
            if self._engine is None:
                url = self.url
                if not url:
                    path = self.root / "library.sqlite3"
                    if path.is_symlink() or any(
                        p.is_symlink() for p in [self.root, *self.root.parents]
                    ):
                        raise LibraryStoreError("Database storage must not traverse a symlink.")
                    self.root.mkdir(parents=True, exist_ok=True)
                    url = f"sqlite:///{path}"
                engine = None
                try:
                    options = (
                        {"connect_args": {"check_same_thread": False, "timeout": 15}}
                        if make_url(url).get_backend_name() == "sqlite"
                        else {
                            "pool_pre_ping": True,
                            "pool_recycle": 1800,
                            "connect_args": {"connect_timeout": 5},
                        }
                    )
                    sqlite = make_url(url).get_backend_name() == "sqlite"
                    if sqlite and make_url(url).database in {None, "", ":memory:"}:
                        options["poolclass"] = StaticPool
                    engine = create_engine(url, **options)
                    if sqlite:

                        @event.listens_for(engine, "connect")
                        def sqlite_constraints(dbapi_connection, _record):
                            cursor = dbapi_connection.cursor()
                            cursor.execute("PRAGMA foreign_keys=ON")
                            cursor.close()

                    metadata.create_all(engine)
                    _upgrade_library_schema(engine)
                    self._engine = engine
                except (SQLAlchemyError, ValueError) as exc:
                    if engine is not None:
                        engine.dispose()
                    raise LibraryStoreError(
                        "The specification database is unavailable. Start the project database "
                        "and check its connection settings. Existing files have been preserved."
                    ) from exc
                except LibraryStoreError:
                    if engine is not None:
                        engine.dispose()
                    raise
            return self._engine

    def close(self) -> None:
        with self._lock:
            if self._engine:
                self._engine.dispose()
                self._engine = None

    def ensure_document(self, stored, source_metadata=None) -> None:
        """Index old file-backed documents lazily; never guess their company."""
        with self._lock, self._db().begin() as connection:
            existing = (
                connection.execute(
                    select(documents).where(documents.c.document_id == stored.document_id)
                )
                .mappings()
                .first()
            )
            if existing:
                indexed = connection.execute(
                    select(runs.c.run_id).where(runs.c.document_id == stored.document_id).limit(1)
                ).first()
                if source_metadata is not None and indexed is None:
                    family = (
                        connection.execute(
                            select(families).where(families.c.id == existing["family_id"])
                        )
                        .mappings()
                        .one()
                    )
                    additions = {
                        key: value
                        for key, value in {
                            "specification_id": source_metadata.identifier,
                            "title": source_metadata.title,
                        }.items()
                        if value and not family[key]
                    }
                    family_indexed = connection.execute(
                        select(runs.c.run_id)
                        .join(documents, runs.c.document_id == documents.c.document_id)
                        .where(documents.c.family_id == existing["family_id"])
                        .limit(1)
                    ).first()
                    if family_indexed is not None:
                        # A later revision cannot refill shared details that
                        # someone may have cleared after an earlier analysis.
                        additions = {}
                    if additions:
                        connection.execute(
                            update(families)
                            .where(families.c.id == existing["family_id"])
                            .values(**additions)
                        )
                        # Source metadata can become available after the user
                        # has supplied only a company. Fill blank fields without
                        # replacing entered values, and invalidate open editors
                        # of every version sharing those family details.
                        connection.execute(
                            update(documents)
                            .where(documents.c.family_id == existing["family_id"])
                            .values(version=documents.c.version + 1, updated_at=now())
                        )
                    if not existing["revision"] and source_metadata.revision:
                        changes = {"revision": source_metadata.revision, "updated_at": now()}
                        if not additions:
                            changes["version"] = documents.c.version + 1
                        result = connection.execute(
                            update(documents)
                            .where(
                                documents.c.document_id == stored.document_id,
                                documents.c.version == existing["version"] + bool(additions),
                            )
                            .values(**changes)
                        )
                        if result.rowcount != 1:
                            raise LibraryConflict(
                                "Specification details changed while indexing source metadata."
                            )
                return
            family_id = uuid4().hex
            connection.execute(
                insert(families).values(
                    id=family_id,
                    specification_id=source_metadata.identifier if source_metadata else None,
                    title=source_metadata.title if source_metadata else None,
                )
            )
            connection.execute(
                insert(documents).values(
                    document_id=stored.document_id,
                    family_id=family_id,
                    original_name=stored.original_name,
                    revision=source_metadata.revision if source_metadata else None,
                    created_at=stored.created_at.isoformat(),
                    updated_at=now(),
                    version=0,
                )
            )

    def document(self, document_id: str) -> dict:
        query = (
            select(
                documents,
                families.c.company_id,
                families.c.specification_id,
                families.c.title,
                companies.c.name.label("company_name"),
            )
            .join(families, documents.c.family_id == families.c.id)
            .outerjoin(companies, families.c.company_id == companies.c.id)
        )
        with self._db().connect() as connection:
            row = (
                connection.execute(query.where(documents.c.document_id == document_id))
                .mappings()
                .first()
            )
        if row is None:
            raise LibraryStoreError("This specification has not been saved to the library.")
        return dict(row)

    def archived_document_ids(self) -> set[str]:
        """Hide archived versions without removing their source or report history."""
        with self._db().connect() as connection:
            return set(connection.execute(select(document_archives.c.document_id)).scalars())

    def set_document_archived(
        self, document_id: str, *, archived: bool, expected_version: int
    ) -> dict:
        with self._lock, self._db().begin() as connection:
            current = connection.execute(
                select(documents.c.version).where(documents.c.document_id == document_id)
            ).scalar_one_or_none()
            if current is None:
                raise LibraryStoreError("This specification has not been saved to the library.")
            if current != expected_version:
                raise LibraryConflict("The specification changed. Reload before removing it.")
            changed = connection.execute(
                update(documents)
                .where(
                    documents.c.document_id == document_id,
                    documents.c.version == expected_version,
                )
                .values(version=expected_version + 1, updated_at=now())
            )
            if changed.rowcount != 1:
                raise LibraryConflict("The specification changed. Reload before removing it.")
            connection.execute(
                delete(document_archives).where(document_archives.c.document_id == document_id)
            )
            if archived:
                connection.execute(
                    insert(document_archives).values(document_id=document_id, archived_at=now())
                )
        return {"document_id": document_id, "archived": archived, "version": expected_version + 1}

    def edit_metadata(self, document_id: str, values: dict, expected_version: int) -> None:
        with self._lock, self._db().begin() as connection:
            current = (
                connection.execute(select(documents).where(documents.c.document_id == document_id))
                .mappings()
                .first()
            )
            if current is None or current["version"] != expected_version:
                raise LibraryConflict("Specification details changed. Reload before saving.")
            company_name = (values.get("company_name") or "").strip()
            company_id = None
            if company_name:
                lookup = digest(company_name.casefold())
                company_id = connection.execute(
                    select(companies.c.id).where(companies.c.lookup_key == lookup)
                ).scalar_one_or_none()
                if company_id is None:
                    company_id = uuid4().hex
                    connection.execute(
                        insert(companies).values(
                            id=company_id, name=company_name, lookup_key=lookup
                        )
                    )
            target = values.get("family_id") or current["family_id"]
            family = (
                connection.execute(select(families).where(families.c.id == target))
                .mappings()
                .first()
            )
            if family is None:
                raise LibraryConflict(
                    "Choose an existing specification or create a separate record."
                )
            if target != current["family_id"] and family["company_id"] != company_id:
                raise LibraryConflict("Choose a specification from the same customer company.")
            siblings = connection.execute(
                select(documents.c.document_id).where(
                    documents.c.family_id == target, documents.c.document_id != document_id
                )
            ).all()
            if target == current["family_id"] and siblings and family["company_id"] != company_id:
                raise LibraryConflict(
                    "A version must stay with its specification's customer company."
                )
            if target != current["family_id"]:
                # The existing family's identity belongs to all of its versions.
                # Linking an upload must not rename their specification or erase
                # its title because the new file has different/absent metadata.
                requested_id = values.get("specification_id") or None
                if (
                    requested_id
                    and family["specification_id"]
                    and (requested_id != family["specification_id"])
                ):
                    raise LibraryConflict(
                        "This version has a different specification number. "
                        "Choose the matching specification or save it separately."
                    )
            else:
                family_values = {
                    "company_id": company_id,
                    "specification_id": values.get("specification_id") or None,
                    "title": values.get("title") or None,
                }
                changed = any(family[key] != value for key, value in family_values.items())
                connection.execute(
                    update(families).where(families.c.id == target).values(**family_values)
                )
                if changed and siblings:
                    # Metadata is shared; invalidate sibling editors as well as
                    # the current editor when shared details are changed.
                    connection.execute(
                        update(documents)
                        .where(
                            documents.c.family_id == target,
                            documents.c.document_id != document_id,
                        )
                        .values(version=documents.c.version + 1, updated_at=now())
                    )
            result = connection.execute(
                update(documents)
                .where(
                    documents.c.document_id == document_id, documents.c.version == expected_version
                )
                .values(
                    family_id=target,
                    revision=values.get("revision") or None,
                    specification_date=(
                        specification_date(values["specification_date"])
                        if "specification_date" in values
                        else current["specification_date"]
                    ),
                    updated_at=now(),
                    version=expected_version + 1,
                )
            )
            if result.rowcount != 1:
                raise LibraryConflict("Specification details changed. Reload before saving.")

    def save_requirements(self, run, normalized: list) -> None:
        raw_ids = [item.id for item in run.extraction.requirements]
        normalized_by_id = {item.requirement_id: item for item in normalized}
        if len(normalized_by_id) != len(normalized) or set(normalized_by_id) != set(raw_ids):
            raise LibraryConflict("Structured requirements do not match this extraction run.")
        versions = {item.normalizer_version for item in normalized}
        normalizer_version = normalized[0].normalizer_version if normalized else "none"
        if len(versions) > 1:
            # One document can contain native atoms alongside an older raw-only
            # requirement. Native-first deliberately leaves that older row's
            # parsing unchanged; both rows still use this one software policy.
            # This is not permission to combine unrelated normalizer versions.
            ordered = sorted(versions, key=len)
            if len(ordered) == 2 and ordered[1] == ordered[0] + "_native_first":
                normalizer_version = ordered[1]
            else:
                raise LibraryConflict(
                    "Structured requirements must use the same normalization version."
                )
        source = run.extraction.model_dump(mode="json")
        with self._lock, self._db().begin() as connection:
            previous = (
                connection.execute(select(runs).where(runs.c.run_id == run.run_id))
                .mappings()
                .first()
            )
            if previous and (
                previous["document_id"] != run.document_id
                or not _same_extraction_source(previous["source"], source)
            ):
                raise LibraryConflict(
                    "An extraction run cannot be replaced with different source data."
                )
            if previous and previous["normalizer_version"] == normalizer_version:
                return
            if previous:
                keys = select(requirements.c.key).where(requirements.c.run_id == run.run_id)
                connection.execute(delete(claims).where(claims.c.requirement_key.in_(keys)))
                connection.execute(delete(requirements).where(requirements.c.run_id == run.run_id))
                connection.execute(
                    update(runs)
                    .where(runs.c.run_id == run.run_id)
                    .values(normalizer_version=normalizer_version)
                )
            else:
                connection.execute(
                    insert(runs).values(
                        run_id=run.run_id,
                        document_id=run.document_id,
                        normalizer_version=normalizer_version,
                        created_at=run.started_at.isoformat(),
                        source=source,
                    )
                )
            for position, raw in enumerate(run.extraction.requirements):
                item = normalized_by_id[raw.id]
                key = digest([run.document_id, run.run_id, raw.id])
                connection.execute(
                    insert(requirements).values(
                        key=key,
                        run_id=run.run_id,
                        requirement_id=raw.id,
                        position=position,
                        test_name=raw.original_test_name,
                        methods=[m.code for m in raw.requested_methods],
                        raw=raw.model_dump(mode="json"),
                    )
                )
                for index, claim in enumerate(item.claims):
                    connection.execute(
                        insert(claims).values(
                            key=digest([key, index]),
                            requirement_key=key,
                            position=index,
                            parameter_id=claim.parameter_id,
                            kind=claim.kind,
                            stage=claim.stage,
                            unit=claim.unit,
                            payload=claim.model_dump(mode="json"),
                        )
                    )

    def load_requirements(self, run_id: str) -> list[dict]:
        with self._db().connect() as connection:
            rows = (
                connection.execute(
                    select(requirements)
                    .where(requirements.c.run_id == run_id)
                    .order_by(requirements.c.position)
                )
                .mappings()
                .all()
            )
            result = []
            for row in rows:
                atoms = (
                    connection.execute(
                        select(claims.c.payload)
                        .where(claims.c.requirement_key == row["key"])
                        .order_by(claims.c.position)
                    )
                    .scalars()
                    .all()
                )
                result.append(
                    {
                        "requirement_id": row["requirement_id"],
                        "test_name": row["test_name"],
                        "methods": row["methods"],
                        "claims": list(atoms),
                    }
                )
            return result

    def save_capability_revision(self, lab, fingerprint: str) -> None:
        with self._lock, self._db().begin() as connection:
            previous = connection.execute(
                select(capabilities.c.payload).where(capabilities.c.fingerprint == fingerprint)
            ).scalar_one_or_none()
            if previous is not None and previous != lab.model_dump(mode="json"):
                raise LibraryConflict(
                    "A capability snapshot cannot be replaced with different data."
                )
            if previous is None:
                connection.execute(
                    insert(capabilities).values(
                        fingerprint=fingerprint,
                        lab_id=lab.id,
                        lab_version=lab.version,
                        created_at=now(),
                        payload=lab.model_dump(mode="json"),
                    )
                )

    def save_comparison(self, input_fingerprint: str, payload: dict) -> dict:
        if _EXPORT_REFERENCE in payload:
            raise LibraryConflict("Internal comparison storage metadata is not an assessment.")
        with self._lock, self._db().begin() as connection:
            existing_row = (
                connection.execute(
                    select(
                        comparisons.c.comparison_id, comparisons.c.document_id,
                        comparisons.c.created_at, comparisons.c.payload,
                    ).where(comparisons.c.input_fingerprint == input_fingerprint)
                )
                .mappings()
                .first()
            )
            if existing_row is not None:
                existing = self._resolve_comparison(connection, existing_row)
                original = {
                    key: value
                    for key, value in existing.items()
                    if key not in {"comparison_id", "created_at"}
                }
                supplied = {
                    key: value
                    for key, value in payload.items()
                    if key not in {"comparison_id", "created_at"}
                }
                if original != supplied:
                    raise LibraryConflict(
                        "Comparison inputs changed. Refresh before creating a new assessment."
                    )
                return existing
            saved = {**deepcopy(payload), "comparison_id": uuid4().hex, "created_at": now()}
            stored = self._compact_comparison_export(connection, saved)
            connection.execute(
                insert(comparisons).values(
                    comparison_id=saved["comparison_id"],
                    document_id=saved["document"]["document_id"],
                    input_fingerprint=input_fingerprint,
                    created_at=saved["created_at"],
                    payload=stored,
                )
            )
            return saved

    @staticmethod
    def _comparison_row(connection: Connection, comparison_id: str) -> RowMapping | None:
        return (
            connection.execute(
                select(
                    comparisons.c.comparison_id, comparisons.c.document_id,
                    comparisons.c.created_at, comparisons.c.payload,
                ).where(comparisons.c.comparison_id == comparison_id)
            )
            .mappings()
            .first()
        )

    def _compact_comparison_export(self, connection: Connection, saved: dict) -> dict:
        """Reference an exact machine body; unknown export changes stay full.

        This affects only new SQL rows. Existing snapshots and their first-rendered
        PDF bytes remain untouched. A reference is deliberately one hop, in this
        store's own database, and must belong to the same document.
        """
        if "machine_comparison_id" not in saved:
            return saved
        base_id = saved["machine_comparison_id"]
        if not isinstance(base_id, str) or not base_id:
            raise LibraryConflict("An export needs its original machine comparison.")
        base_row = self._comparison_row(connection, base_id)
        if base_row is None:
            raise LibraryConflict("The export's original machine comparison was not found.")
        base = base_row["payload"]
        if (
            not isinstance(base, dict)
            or _EXPORT_REFERENCE in base
            or "machine_comparison_id" in base
            or base.get("comparison_id") != base_id
            or base.get("created_at") != base_row["created_at"]
            or base_row["document_id"] != saved["document"]["document_id"]
            or not isinstance(base.get("document"), dict)
            or base["document"].get("document_id") != base_row["document_id"]
        ):
            raise LibraryConflict(
                "An export must reference the same document's machine comparison."
            )
        original_body = {
            key: value for key, value in base.items() if key not in _COMPARISON_IDENTITY
        }
        export_body = {
            key: value for key, value in saved.items()
            if key not in _COMPARISON_IDENTITY | _EXPORT_OVERLAYS
        }
        rows = saved.get("requirements")
        if (
            digest(original_body) != digest(export_body)
            or not isinstance(rows, list)
            or any(not isinstance(row, dict) for row in rows)
        ):
            # A generic caller can legitimately supply a different full body.
            # Preserve it in full rather than dropping or guessing any field.
            return saved
        overlays = {
            key: deepcopy(saved[key]) for key in _COMPARISON_IDENTITY | _EXPORT_OVERLAYS
            if key in saved
        }
        return {
            _EXPORT_REFERENCE: {
                "version": _EXPORT_REFERENCE_VERSION,
                "machine_comparison_id": base_id,
                "machine_digest": digest(base),
                "snapshot_digest": digest(saved),
                "overlays": overlays,
            },
            **_export_monitoring_projection(saved),
        }

    def _resolve_comparison(self, connection: Connection, row: RowMapping) -> dict:
        payload = row["payload"]
        if not isinstance(payload, dict):
            raise LibraryStoreError("This saved comparison has an invalid stored snapshot.")
        if _EXPORT_REFERENCE not in payload:
            return deepcopy(payload)
        reference = payload[_EXPORT_REFERENCE]
        reference_keys = {
            "version", "machine_comparison_id", "machine_digest", "snapshot_digest", "overlays",
        }
        if (
            set(payload) != {_EXPORT_REFERENCE, "summary", "requirements"}
            or not isinstance(reference, dict)
            or set(reference) != reference_keys
            or type(reference["version"]) is not int
            or reference["version"] != _EXPORT_REFERENCE_VERSION
            or not isinstance(reference["machine_comparison_id"], str)
            or not isinstance(reference["overlays"], dict)
            or not {"comparison_id", "created_at", "machine_comparison_id"}
                <= reference["overlays"].keys()
            or not reference["overlays"].keys() <= _COMPARISON_IDENTITY | _EXPORT_OVERLAYS
            or reference["overlays"]["comparison_id"] != row["comparison_id"]
            or reference["overlays"]["created_at"] != row["created_at"]
            or reference["overlays"]["machine_comparison_id"]
                != reference["machine_comparison_id"]
        ):
            raise LibraryStoreError("This saved comparison has an invalid export reference.")
        base_id = reference["machine_comparison_id"]
        base_row = self._comparison_row(connection, base_id)
        base = base_row["payload"] if base_row is not None else None
        if (
            not isinstance(base, dict)
            or _EXPORT_REFERENCE in base
            or "machine_comparison_id" in base
            or base_row["document_id"] != row["document_id"]
            or not isinstance(base.get("document"), dict)
            or base["document"].get("document_id") != row["document_id"]
            or base.get("comparison_id") != base_id
            or base.get("created_at") != base_row["created_at"]
            or digest(base) != reference["machine_digest"]
        ):
            raise LibraryStoreError(
                "The saved export's original machine evidence is unavailable or changed."
            )
        resolved = {**deepcopy(base), **deepcopy(reference["overlays"])}
        if (
            digest(resolved) != reference["snapshot_digest"]
            or digest(_export_monitoring_projection(resolved))
                != digest({key: payload[key] for key in ("summary", "requirements")})
        ):
            raise LibraryStoreError("This saved export does not match its frozen snapshot.")
        return resolved

    def comparison(self, comparison_id: str) -> dict:
        with self._db().connect() as connection:
            row = self._comparison_row(connection, comparison_id)
            if row is None:
                raise LibraryStoreError("This saved comparison was not found.")
            return self._resolve_comparison(connection, row)

    def comparison_pdf(self, comparison_id: str, renderer: Callable[[dict], bytes]) -> bytes:
        """Freeze the first successful PDF export with its immutable JSON snapshot.

        Concurrent renderers may both prepare bytes, but only the first saved
        artifact wins. All callers return the stored bytes, even after a layout
        update, so a downloaded historical report never silently changes.
        """

        with self._db().connect() as connection:
            row = (
                connection.execute(
                    select(
                        comparisons.c.comparison_id, comparisons.c.document_id,
                        comparisons.c.created_at, comparisons.c.payload, comparisons.c.pdf,
                    ).where(
                        comparisons.c.comparison_id == comparison_id
                    )
                )
                .mappings()
                .first()
            )
            if row is None:
                raise LibraryStoreError("This saved comparison was not found.")
            payload = self._resolve_comparison(connection, row)
        if row["pdf"] is not None:
            return bytes(row["pdf"])
        rendered = renderer(payload)
        if not isinstance(rendered, bytes) or not rendered.startswith(b"%PDF-"):
            raise LibraryStoreError("The report renderer did not return a valid PDF artifact.")
        with self._lock, self._db().begin() as connection:
            connection.execute(
                update(comparisons)
                .where(
                    comparisons.c.comparison_id == comparison_id,
                    comparisons.c.pdf.is_(None),
                )
                .values(pdf=rendered)
            )
            stored = connection.execute(
                select(comparisons.c.pdf).where(comparisons.c.comparison_id == comparison_id)
            ).scalar_one_or_none()
        if stored is None:
            raise LibraryConflict("The saved comparison changed while creating its PDF.")
        return bytes(stored)

    def clear(self) -> None:
        """Used only by the explicit recoverable workspace reset."""
        with self._lock, self._db().begin() as connection:
            for table in reversed(metadata.sorted_tables):
                if table is not schema_versions:
                    connection.execute(delete(table))
