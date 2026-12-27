# PDF input and the OCR extension point

## Preparing input

Upload a PDF with selectable text. For a scan, use a document tool approved by
your organization to create a searchable PDF, then check the text layer before
uploading it. Compare decimal points, units, tolerances and table headings with
the image. Keep the original file according to the lab's records policy.

The application reads the embedded text layer. It flags pages with no readable
text. If the document has too little text overall, PDF review keeps the original
available and directs the user to upload a searchable copy. A text layer can
pass the readability check even when a table or handwriting was transcribed
incorrectly. Review the source before relying on a comparison.

## Adding an OCR adapter

The current implementation uses [PyMuPDFTextIngestor](../../src/scione/ingestion/pdf_text.py).
The service does not send scans to an OCR provider. A future integration can use
the existing [DocumentIngestor](../../src/scione/ingestion/base.py) contract.

1. Connect the adapter at [FileSpecStore.import_pdf_source](../../src/scione/specifications/store.py).
   The store currently selects the native reader directly. Route pages requiring
   recognition through the approved adapter while preserving native text on other pages.
2. Return an [IngestedDocument](../../src/scione/schemas/documents.py) with ordered
   physical page numbers, page text and character counts, warnings and a text-readiness
   status. Preserve the original PDF bytes, SHA-256 and document identity.
3. Record text provenance and engine version in document metadata. Check the
   [source view rules](../../src/scione/ingestion/source_views.py) so a later native
   re-read cannot overwrite recognized text. Keep existing extractions reproducible.
   A re-upload with identical bytes can reopen the saved record. Plan an explicit
   reprocessing step for archived scans.
4. Provide page coordinates for highlighting or fall back to page-level evidence
   when a passage cannot be located. The current PDF preview locates quotations
   against the PDF text layer. Recognized text alone cannot position a highlight.
5. Test native, mixed, image-only and unreadable PDFs, including duplicate uploads,
   partial OCR failure, and site-specific units or symbols. Confirm that a failed
   attempt preserves prior results and that lab isolation extends to temporary data.
   Review data transfer, retention and cost before enabling any external service.
