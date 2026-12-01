"""Run the product's own extraction over the specification PDFs, headlessly.

Produces one `<SPEC-ID>.json` per PDF in the CustomerExtraction shape that
`scione-eval extract` reads, so the extraction step can be scored without
driving the web app by hand.

This calls the configured model provider, so it costs API calls and needs a
working `.env` (MODEL_PROVIDER plus that provider's key). It cannot run in an
environment without network access to the provider.

    py eval/run_extraction.py --pdfs <folder of CSP-EN-*.pdf> --out eval/predictions

Each PDF is run once. Nothing is retried automatically: a failed document is
reported and skipped, so a partial run is visible rather than silently short.
Use --only to redo single specs.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from scione.config import ConfigurationError, Settings
from scione.ingestion import IngestionError, PyMuPDFTextIngestor
from scione.providers.factory import create_configured_provider
from scione.schemas import TextReadingOrder
from scione.specifications import CustomerExtractionError, CustomerRequirementRunner

SPEC_ID = re.compile(r"CSP-EN-\d{3}", re.IGNORECASE)


def spec_id_of(pdf: Path) -> str:
    match = SPEC_ID.search(pdf.name)
    if match is None:
        raise SystemExit(
            f"{pdf.name}: the spec id has to be in the filename, e.g. CSP-EN-301.pdf"
        )
    return match.group(0).upper()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pdfs", required=True, type=Path,
                        help="folder holding the specification PDFs")
    parser.add_argument("--out", required=True, type=Path,
                        help="folder to write one extraction JSON per spec into")
    parser.add_argument("--only", nargs="*", default=None,
                        help="spec ids to run, e.g. --only CSP-EN-301 CSP-EN-305")
    parser.add_argument("--reading-order", default="geometric",
                        choices=[item.value for item in TextReadingOrder])
    args = parser.parse_args(argv)

    pdfs = sorted(p for p in args.pdfs.glob("*.pdf"))
    if args.only:
        wanted = {item.upper() for item in args.only}
        pdfs = [p for p in pdfs if spec_id_of(p) in wanted]
    if not pdfs:
        raise SystemExit(f"No PDFs to run in {args.pdfs}")

    try:
        settings = Settings()
        provider = create_configured_provider(settings)
    except ConfigurationError as error:
        # The provider key is missing or still a placeholder. Say so plainly;
        # there is nothing useful to do without it.
        raise SystemExit(f"Provider not configured: {error}") from error

    args.out.mkdir(parents=True, exist_ok=True)
    ingestor = PyMuPDFTextIngestor(reading_order=TextReadingOrder(args.reading_order))
    written, failed = [], []

    for pdf in pdfs:
        spec = spec_id_of(pdf)
        print(f"{spec}: extracting ...", flush=True)
        try:
            document = ingestor.ingest(pdf)
            run = CustomerRequirementRunner(
                provider, source_pdf_bytes=pdf.read_bytes()
            ).run(document)
        except (IngestionError, CustomerExtractionError, ValueError) as error:
            print(f"{spec}: FAILED - {error}", flush=True)
            failed.append((spec, str(error)))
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

    print(f"\nwrote {len(written)} of {len(pdfs)}: {', '.join(written) or 'none'}")
    if failed:
        print("failed:")
        for spec, error in failed:
            print(f"  {spec}: {error}")
        print("\nRe-run just those with --only " + " ".join(spec for spec, _ in failed))
    return 1 if failed and not written else 0


if __name__ == "__main__":
    sys.exit(main())
