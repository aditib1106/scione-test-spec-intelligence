"""Run the product's own extraction over the specification PDFs, headlessly.

Produces one `<SPEC-ID>.json` per PDF in the CustomerExtraction shape that
`scione-eval extract` reads, so the extraction step can be scored without
driving the web app by hand.

Requires a reachable model service configured as in docs/model-configuration.md.
Hosted inference may incur charges.

    python eval/run_extraction.py --pdfs /path/to/specs --out local_data/evaluation/fresh-predictions

Each PDF runs once. The script reports and skips failed documents.
Use --only to retry individual specifications.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from pydantic import ValidationError

from scione.config import ConfigurationError, Settings
from scione.ingestion import IngestionError, PyMuPDFTextIngestor
from scione.providers.factory import create_configured_provider
from scione.schemas import TextReadingOrder
from scione.specifications import CustomerExtractionError, CustomerRequirementRunner

SPEC_ID = re.compile(r"CSP-EN-\d{3}(?!\d)", re.IGNORECASE)


def selected_pdfs(folder: Path, only: list[str] | None) -> dict[str, Path]:
    """Validate the whole selection before making any billable provider calls."""
    wanted = {item.upper() for item in only or []}
    selected = {}
    for pdf in sorted(folder.glob("*.pdf")):
        if not pdf.is_file():
            continue
        ids = {s.upper() for s in SPEC_ID.findall(pdf.name)}
        if wanted and not wanted.intersection(ids):
            continue
        if len(ids) != 1:
            raise SystemExit(f"{pdf.name}: expected one spec ID, e.g. CSP-EN-301.pdf")
        spec = ids.pop()
        if spec in selected:
            raise SystemExit(f"Multiple PDFs for {spec}. Select a directory with one per ID.")
        selected[spec] = pdf
    if missing := wanted.difference(selected):
        raise SystemExit(f"Missing requested PDFs: {', '.join(sorted(missing))}")
    if not selected:
        raise SystemExit(f"No PDFs to run in {folder}")
    return selected


def _record_failure(out: Path, spec: str, error: BaseException) -> None:
    """Write down exactly why a document failed, not just that it did.

    "4 validation errors" is not actionable. The product keeps the offending
    model output on the exception for inspection, and the ValidationError it
    was raised from names every field that was wrong, so both are saved here.
    That turns a failure into something the extraction team can fix.

    The file holds raw model output, so it is written beside the predictions
    and should not be committed.
    """
    detail: dict = {"spec_id": spec, "error": str(error),
                    "error_type": type(error).__name__}
    code = getattr(error, "error_code", None)
    if code:
        detail["error_code"] = code

    cause = error.__cause__
    if isinstance(cause, ValidationError):
        detail["validation_errors"] = [
            {"field": ".".join(str(part) for part in item.get("loc", ())),
             "problem": item.get("msg"), "type": item.get("type"),
             "received": repr(item.get("input"))[:300]}
            for item in cause.errors()
        ]

    raw = getattr(error, "raw_response", None)
    if raw:
        detail["raw_response"] = raw

    path = out / f"{spec}.failure.json"
    try:
        out.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(detail, indent=1, ensure_ascii=False),
                        encoding="utf-8")
        print(f"{spec}: wrote the failure detail to {path}", flush=True)
    except OSError as problem:
        # A diagnostic that cannot be saved must not mask the real failure.
        print(f"{spec}: could not save the failure detail ({problem})", flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--pdfs", required=True, type=Path,
                        help="folder holding the specification PDFs")
    parser.add_argument("--out", required=True, type=Path,
                        help="folder to write one extraction JSON per spec into")
    parser.add_argument("--only", nargs="*", default=None,
                        help="spec ids to run, e.g. --only CSP-EN-301 CSP-EN-305")
    parser.add_argument("--reading-order", default="geometric",
                        choices=[item.value for item in TextReadingOrder])
    # The web app runs "inventory_compact_document" (see api/app.py), and the
    # compact wire format resolves a claim with no parameter_id to
    # normalization_state="unresolved" on the way in. The whole_document
    # strategy makes the model set that field itself, and a document whose
    # quantities have no registry parameter then fails schema validation for a
    # reason the product never hits in production. Measure what ships.
    parser.add_argument("--strategy", default="inventory_compact_document",
                        choices=["inventory_compact_document", "compact_document",
                                 "whole_document", "focused_passes"],
                        help="defaults to what the web app uses")
    args = parser.parse_args(argv)

    pdfs = selected_pdfs(args.pdfs, args.only)

    try:
        settings = Settings()
        provider = create_configured_provider(settings)
    except ConfigurationError as error:
        raise SystemExit(f"Provider not configured: {error}") from error

    args.out.mkdir(parents=True, exist_ok=True)
    ingestor = PyMuPDFTextIngestor(reading_order=TextReadingOrder(args.reading_order))
    written, failed = [], []

    for spec, pdf in pdfs.items():
        print(f"{spec}: extracting ...", flush=True)
        try:
            document = ingestor.ingest(pdf)
            run = CustomerRequirementRunner(
                provider, source_pdf_bytes=pdf.read_bytes(),
                max_input_characters=settings.scione_customer_input_character_limit,
            ).run(document, strategy=args.strategy)
        except (IngestionError, CustomerExtractionError, ValueError) as error:
            print(f"{spec}: FAILED - {error}", flush=True)
            failed.append((spec, str(error)))
            _record_failure(args.out, spec, error)
            continue

        destination = args.out / f"{spec}.json"
        destination.write_text(
            json.dumps(run.extraction.model_dump(mode="json"), indent=1, ensure_ascii=False),
            encoding="utf-8",
        )
        # The run's own metadata, kept beside the extraction so a score can be
        # tied to the model and prompt that produced it.
        (args.out / f"{spec}.run.json").write_text(
            json.dumps({
                "spec_id": spec, "run_id": run.run_id, "provider": run.provider,
                "model": run.model, "prompt_version": run.prompt_version,
                "strategy": args.strategy,
                "schema_version": run.schema_version,
                "started_at": run.started_at.isoformat(),
                "latency_ms": run.latency_ms,
                "requirements": len(run.extraction.requirements),
                "review_issues": run.extraction.review_issues,
            }, indent=1, ensure_ascii=False),
            encoding="utf-8",
        )
        print(f"{spec}: {len(run.extraction.requirements)} requirements -> {destination}",
              flush=True)
        written.append(spec)

    print(f"\nstrategy: {args.strategy}")
    print(f"wrote {len(written)} of {len(pdfs)}: {', '.join(written) or 'none'}")
    if failed:
        print("failed:")
        for spec, error in failed:
            print(f"  {spec}: {error}")
        print("\nRe-run just those with --only " + " ".join(spec for spec, _ in failed))
        print(f"See {args.out / '<SPEC>.failure.json'} for validation details.")
    return 1 if failed and not written else 0


if __name__ == "__main__":
    sys.exit(main())
