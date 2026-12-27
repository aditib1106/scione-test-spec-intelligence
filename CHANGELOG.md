# Changelog

Changes are recorded here separately from setup and usage instructions in the README.
An entry under **Unreleased** describes repository changes, not the currently hosted
version. On deployment, move verified changes into a dated release entry and record
the deployed commit and environment. Do not include credentials or private account data.

## Unreleased

### Preparing a new installation

- Added an illustrated lab guide, an AI workflow with a worked comparison and
  an installation overview for the receiving team under `docs/guides/`.
- Set `MODEL_PROVIDER` explicitly on upgrade. The `compatible` profile connects
  extraction and matching to a local Chat Completions server, a company gateway
  or a hosted endpoint. Dedicated OpenAI and Azure OpenAI v1 profiles are also
  available. Run `scione check-provider` to check configuration
  offline. The optional `--live` flag sends a synthetic probe.
- The organization bootstrap option creates a named, empty lab with two roles.
  A separate multi-lab sample setup remains available for staging.
- An authenticated local preview keeps existing account changes on restart.
  The web application hides local reset controls when external SQL is configured.
- The hosted startup command accepts `SCIONE_TRUSTED_PROXY_IPS` for a verified
  ingress address or dedicated network. The self-hosted and Azure guides cover
  proxy configuration, database TLS verification and persistent volume setup.
- Tests check source quotations against the distributed CSP-EN-301 PDF.
  The evaluation runner validates selected PDF identifiers before provider calls.
- A [self-hosted runbook](docs/deployment/self-hosted.md) covers the shared container,
  authentication, persistence and acceptance. `scripts/prepare_deployment.py --accounts-only`
  generates a separate set of credentials without requiring a model key.
- Streamlit is an optional dependency for the older file-backed interface.
  Use the [development guide](docs/development.md) for its launch command.
- PDF review directs users to supply searchable text when a scan has too little
  readable content for analysis. [OCR integration notes](docs/architecture/pdf-input.md)
  describe the input contract.
- Catalog builds use reviewed method IDs and lab declarations in
  `docs/reference-data/`. The runtime excerpt and frozen lab baseline are byte-identical.
- The Railway guide now refers to operator-managed infrastructure. The retired
  pilot's project and volume definition has been removed from the repository.
- The [evaluation guide](eval/README.md) records the input and scoring provenance
  of the historical runs. Duplicate extraction outputs have been consolidated.

### Operator handoff

- Reapplying a synthetic capability profile with `--merge-existing` skips the
  database write when the lab already has every entry.
- On installations without the example PDFs, the maintainer's example-import
  endpoints return an upload prompt and HTTP 404.

### Reviewing a specification with the customer

- **Open issues** groups identical wording shared by different tests on the
  same page and at the same stage. Expand a passage to review each finding.
  CSV export includes every filtered finding across all pages.
- Finding details show the assessment reason first. Short values stay side by
  side. Expand the evidence to read longer comparisons and open the cited PDF
  page. The latest follow-up groups the decision, note and reviewer together.
  Links to the customer conversation and lab record sit below the outcome action.
- **Test review** records who reviewed a test and the lab's next step for it.
  Staff can save a next step while the test is still awaiting review. Within
  a finding, **Requirement follow-up** records questions and agreements about
  just that requirement.
- Questions logged from a finding keep its parameter and context in the test's
  clarification log. Selecting the requirement returns to its row in the same
  assessment. Reopening the finding gives access to its own questions and
  replies. Questions from the test's log show **Whole test**.
- **Review history** identifies changes to the test's status, plan and note.
  **Test reviewed → Return test to review** reopens the test review with its
  existing plan and individual agreements intact.
- Review history shows the current decision first. Customer clarifications lists
  unanswered questions first, keeps replies with their questions, and offers
  author, time and contact information under **Record details**.
- A reviewer can record a customer's waiver, an agreed gap or a clarification
  for one finding. Recording and reopening an outcome now use a dialog with
  the save and cancel actions in its footer. The Handled list, reopening, reviewer history and saved
  exports keep that outcome tied to the assessment it came from. Technical
  results and earlier exports retain their original meaning.
- A missing method in the report can open a lab capability draft. Staff can
  confirm the method and add the lab's actual conditions before saving.
- Specification library search now includes extracted test names and method
  codes. A match in an earlier version opens that version and test.

### Specification uploads and capability forms

- When a duplicate PDF has different details from those entered under **Save
  under**, the form identifies the saved record and offers a choice. Its date,
  version group, and previous reviews are preserved.
- Lab capability validates a reference rate as one entry. Entering just a
  currency or pricing basis now highlights the missing fields and keeps the
  draft available for correction.
- The PDF review editor now labels the customer requirement type **Test
  specification**, matching the wording in the comparison.

### PDF review reading space

- The test selector searches the current review list by name or method code.
  Selecting a result locates that test in the PDF.
- Library and PDF review share the top navigation. The desktop sidebar is
  narrower and can still collapse. Short test instructions and their acceptance
  values can be read together, with the review buttons directly below them.
- Longer tests retain the Conditions and Test specification tabs. Stage headings
  group related measurements, and selecting a linked parameter locates its PDF
  passage. Test name and method references are available under **View extraction evidence**.

### Lab review dialogs and open issues

- Open issues shows the visible range and page count, with Previous, Next and
  direct page selection. In Comparison a single open finding opens its evidence
  in place. Several open findings lead to that test’s filtered list.
  A reviewer can record a question from the evidence panel and follow it up
  in the test’s customer conversation. The saved comparison retains its findings.
- Document notes link back to the cited PDF page. A failed test removal shows
  the error in the dialog and keeps the draft available for retry.
- The decision editor separates the follow-up plan from marking the assessment
  reviewed. Customer questions and replies have a focused writing view with
  the conversation available alongside the draft.
- On phones, lab capability and catalog details show full values and context.
  The removal confirmation identifies the method and rate of the selected entry.

### Review meeting workflow

- **Gap report → Open issues** brings gaps, clarification items and PDF checks
  from all included tests into a filterable list. Open a finding to inspect the
  saved customer requirement, lab declaration and reason, or jump to its exact
  row in the comparison. Browsing the list uses the current report snapshot.
- In PDF review, a linked parameter name locates its source passage. Multi-page
  citations offer a page choice, and quoted passages from one page share one
  page link. **Relocate** returns to the last selected citation.

### Lab workspace usability — 2026-11-30

- PDF review shows the selected test and method together. Within a test,
  consecutive requirements from the same stage share a heading. Page links
  stay beside each requirement, including on narrow screens.
- The gap report labels whole-test totals separately from individual checks.
  Customer and lab values line up in each expanded section. Long passages
  can be opened in place. On a phone, **Choose test** opens the list and a
  selection returns the reader to the comparison.
- Recording a customer clarification focuses the question when the form opens.
  Reviewers can move straight to the contact field and enter a name there.
- Both specification entry points use the same PDF selection and version form.
  Users can replace or remove a file before saving. Leaving the page during a
  save keeps the destination they chose.
- A new gap report opens on items needing attention when there are any.
  Reviewers can show all tests, keep their own filter, and find the saved review
  summary and CSV in the download tab. On narrow screens the summary keeps each
  test's finding and follow-up together.
- Lab capability places the inventory counts beside the list and keeps methods,
  rates and actions within reach on smaller screens. Method searches across the
  lab, editors, catalog and reports recognize spacing and typographic dash
  variants in identifiers.

### Evidence used in automatic comparisons — 2026-11-30

- Check the full PDF instruction before reporting that a required method is
  missing from the lab. A method permitted for a supplier can be optional.
  A single DC range cannot establish support for a second voltage or
  superimposed excitation. A direction-specific lab restriction takes
  precedence over a broader measurement label. Limits and prohibitions on a
  scribe length stay available for review.
- Recover a missing submitted-lot count from its quoted PDF instruction and
  retain a verified customer release decision as a workflow note. Replaying
  four identical model responses for one new CSP-EN-301 run moved the colour
  test to fully matched. Its technical checks already passed. The gloss gap
  remained visible.
- Recognize signed intervals with repeated units. A result required in both
  material directions now needs a covering lab range for each direction.
  The report also checks explicitly declared DC voltage ranges and absolute
  pH ranges whose scale is named in the specification.
- A separate replay of the ten saved English specifications with the same
  lab and catalog yielded three additional supported checks, one each in
  CSP-EN-305, 306 and 307. Checks needing information fell from 300 to 297.
  The nine gaps and all 27 overall test classifications were preserved.

### English specification extraction and capability comparison — 2026-11-30

- Match a physically verified panel size against both dimensions of the selected
  lab service. Preserve independent shape and material requirements. Distinguish
  a through-film scribe or a section reserved for thickness mapping from specimen
  length. Compare separately reported machine and transverse direction ranges
  only when the source defines the axes and the measurements have the same scope.
- Identify a required, revision-specific method missing from the lab's complete
  inventory when the PDF and catalog establish the method and its owner. The
  result describes what the lab has registered. Unspecified revisions, uncertain
  alternatives and incomplete declarations still need review.
- Retain verified customer sign-off as a workflow note. Avoid asking a reviewer
  to resolve a sample allocation already preserved with all its counts and
  destinations in the source.
- In a paired report replay using the ten English CSP-EN-301–310 PDFs, the same
  lab and catalog, and the saved model proposals, matched checks rose from 175
  to 186 and checks requiring clarification fell from 324 to 300. Of 27 test
  items, one became fully matched, four remained partial, and five had a
  documented method gap. Seventeen still required information. These are
  observed pilot outcomes; accuracy requires independent ground truth.

### Conditioning duration and lab workspace navigation — 2026-11-30

- Correct a time tolerance copied from a neighboring temperature when the PDF
  explicitly gives a single conditioning time. Record the original tolerance
  and source location. In a paired replay of ten English specifications,
  three time values were corrected. Two checks moved from needing information
  to matched against a recorded lab range. The third still needed lab evidence.
- The specification library shows one upload action on first use, a clear way
  to reset an empty search, and a retry action if the saved library fails to load.
  On phones, the file identity, review status and actions fit together, including
  after closing the version or removal dialog.
- Report links direct the reviewer to the source PDF for a source question and
  to the lab record for a capability question. Search accepts compact method
  codes and typographic dashes. The document and report menus handle opening
  the page while its saved data is still loading.

### Source-backed humidity comparisons and report review — 2026-11-30

- Recognize a conditioning setting written as `65 ± 5% relative humidity` when
  the cited passage supports the complete value, unit and tolerance. The lab's
  declared range must cover the full tolerance. In a replay of 530 saved checks
  from CSP-EN-301 through 310, the same shared condition on two CSP-EN-305 tests
  changed from needing information to matched. All 528 other checks retained
  their results, including four gaps.
- In the report's **Needs attention** view, expanding a group shows its gaps and
  open questions first. Reviewers can reveal the other checks in place or switch
  to **All tests** to see the full comparison.

### Library layout, saved review updates and capability chronology — 2026-11-24

Local implementation; not deployed. Hosted accounts and records are unchanged.
These are interface and persistence changes, not a new AI accuracy result.

- Let short specification lists and collapsed report details use their content
  height. Paginate specification families, retain searchable older versions, and
  keep expanded report comparisons scrollable without displacing review actions.
- Route form errors to the relevant inputs and retain unsaved drafts. Preserve
  the existing validation, explicit cancellation and save-locking behavior.
  Clear a corrected local validation message without hiding unresolved validation
  or backend save errors.
- Guard delayed review and clarification save responses by assessment identity
  and manual-record versions. Reload the complete saved snapshot when needed;
  do not combine unrelated manual overlays under one export reference.
  A completed review save still updates the report after selecting another test;
  obsolete responses after leaving the document are ignored.
- Record a readable reviewer name on new assessment reviews, using the authenticated
  server identity. Preserve older events and carried-forward names; related history
  and review summaries use the stored name when available.
- Add display-only capability creation metadata in the independent
  `lab_capability_creation=1` schema component. New additions appear newest first;
  edits do not reset dates. Imported/older records keep unknown dates and their
  relative order. This does not reorder or extend the saved lab declaration,
  alter matching fingerprints, or rewrite historical lab revisions.
- Save creation metadata inside the existing version-checked lab transaction.
  Keep first-known dates, or undated legacy markers, across deletion/restoration.
  No historical-date backfill, account reset or storage purge is performed.

### Resource declarations, method search and past-review references — 2026-11-24

Local implementation; not deployed. Existing client workspaces and cloud data are
unchanged. No new database schema, provider, model prompt or capability seed.

- Add optional equipment-category and consumables/materials fields to capability
  forms, with a compact read-only resource section. Reuse existing atomic claims;
  preserve legacy/context-specific fields and remove only explicitly cleared
  shortcut entries. Supplies remain distinct from specimen material. Resource
  presence alone does not establish method support.
- Add a read-only **Methods** catalog view with search, visibility filters,
  pagination and linked tests. Preserve shared/private boundaries. This is method
  metadata browsing, not a procedure/source-file library or equivalence engine.
- Add **Related past reviews** inside Review history. Read only same-lab,
  nonarchived earlier documents with the same test name and recorded method set.
  Show earlier findings and notes, flag different customers/lab revisions, and
  never apply an old decision to new inputs. Bound candidate/payload reads and
  skip oversized historical snapshots without truncating their findings.
- Correct date-only labels in that new view so a specification date does not
  move back one day in time zones west of UTC.
- Narrowly route a source-proved regional-annex child-window warning to its
  explicit method-owning tests while keeping the document note and unresolved
  scientific questions. One historical 55-item replay has 11 fewer unrelated
  row flags; a second long run and CSP301–310 are unchanged. This is not an AI
  accuracy measurement or an achieved human-review target.
  If method-owner spelling, edition or coverage is uncertain, retain the original
  global review warning rather than silently omit a potentially affected test.
- Stamp chunk-warning diagnostics separately in derived caches and assessments.
  Preserve immutable old exports and unchanged reviews; changed checks, source
  states, notes, other policies or inputs still require a new review.
- Add an [Azure provisioning/handoff plan](docs/deployment/azure-handoff.md),
  including proxy, persistent-storage, TLS, backup and client ownership checks.
  No Azure provisioning or migration has been performed.

### Saved review summaries and source-backed additions — 2026-11-24

Local implementation; not deployed. No database schema, model prompt, matching
policy or authentication change.

- Add **Review summary** under the gap report's **Report options** menu. It reads
  one saved export snapshot and lists all tests, comparison findings, current
  review decisions, follow-up notes and customer-clarification counts.
- Keep included/excluded and reviewed/not-reviewed counts separate. A recorded
  reply does not resolve a gap, and this summary is not a final approval.
- Export a CSV with business-facing columns and a saved-report reference. It
  includes all snapshot rows regardless of page filters, escapes multiline text,
  and neutralizes spreadsheet formulas. Opening/downloading runs no model.
- Keep an open summary frozen; when a newer saved review becomes available, ask
  the user to close and reopen it rather than silently mixing versions.
- Show the current source PDF page immediately on **Add missing test → Test &
  method**, beside the input on desktop and stacked on narrow screens. Default
  to width fitting so the page can be read and scrolled; the existing evidence
  and save checks are unchanged.
- Verify that a source-backed custom test can reach review and the report without
  adding a lab capability or modifying the reference catalog.
- Validated 42 distinct affected desktop/narrow browser cases; four explicit
  laptop cases are inapplicable on narrow screens and skipped. The final rerun
  covers original upload, edit/confirm, report generation and PDF/JSON export.
  Production build, formatting and diff checks pass; fixtures forbid live models.

### Compact report actions and clearer records — 2026-11-24

Local implementation; not deployed. No additional API, schema, model or
comparison-policy change.

- Move report-only removal/restoration to the selected test's **More test actions**
  menu. Open confirmation directly instead of expanding a full-width scope row.
  Source exclusions still require source review; removal does not delete extraction.
- Make the reviewed state compact and keep the decision buttons separate from
  the secondary record links.
- Present review history as a timeline with decisions, notes, authors and times.
  Keep prior events and the downloadable history unchanged.
- Put **Record question** directly inside Customer clarifications. Explicit question
  and reply actions scroll to and focus the form, including long conversations.
  This records email/phone exchanges manually; it sends no messages and does not
  change comparison findings.
- Validated 63 desktop/narrow browser cases; nine viewport-specific cases were
  inapplicable and skipped. Production build and formatting passed. Local fixtures
  prohibit live model calls; hosted accounts remain unchanged.

### Focused review workspaces and related specification versions — 2026-11-24

Local implementation; not deployed. This continues the client-feedback work without
changing model prompts, comparison policy, tenant permissions or database schemas.

- Move report comparison content higher and give it more horizontal space. Keep review
  decisions in a stable action strip while the selected test's detailed comparison scrolls.
- Open **Review history** and **Customer clarifications** in separate, clearly titled
  dialogs. Their content no longer expands into the report. Preserve lazy reads,
  conflict handling, draft retention and idempotent clarification saves.
- Keep document-note counts visible in a compact **Document notes** trigger. Checking
  and reopening notes happens in a scrollable dialog without moving the workbench.
- Fit the PDF review's two main columns to the available laptop viewport, retaining
  independent detail scrolling, source highlighting and reachable confirmation/edit
  actions. Move **Generate report** to the header; keep secondary analysis controls
  available through **Document actions**.
- Compact repeated identity labels and inline source references in PDF review without
  shrinking the text. Short-laptop checks require a readable first parameter before
  scrolling, not merely a larger container. Other reference buttons retain their sizing.
- Make related specification versions discoverable through a **Versions** list ordered
  by the customer specification date. Searching an older filename/date finds its family.
  The list uses the existing family/version records; it does not replace old PDFs,
  extraction, review or report history. Removing one version retains the others.
- Version dates and **Viewing** identify chronology/current navigation only. This does
  not introduce an approved active version, formal sign-off or cross-version gap analysis.
- Verified 82 affected desktop/narrow browser cases, with six viewport-specific cases
  skipped where inapplicable; the final compact source layout passed a further 26
  affected-case reruns. All 73 targeted backend checks, production build and formatting
  checks passed. Tests use disposable data and forbid live model calls; user visual
  acceptance is pending and no new accuracy measurement is claimed.

### Customer clarification records and storage efficiency — 2026-11-24

Local implementation; not deployed. Existing hosted accounts and data are unchanged.

- Add a collapsed **Customer clarifications** section under a test's existing report
  review area. Lab users can record questions and replies, with author, time and optional
  contact. These are manual records; the system sends no messages and does not change
  matching findings or approve source facts when a reply is saved.
- Store clarification events in an additive SQL table with tenant/source/test scope,
  optimistic versions and idempotent save requests. Reassessment of the same extraction
  retains the conversation; re-extraction starts a separate thread. Current export
  JSON/PDF includes the applicable records while older snapshots stay frozen.
- Update only changed current lab entries/claims during a save, keeping complete lab
  revision history and transactional version checks.
- Store new review-only exports as lossless references to the immutable machine
  assessment plus frozen manual overlays. Existing full exports remain readable.
  This reduces future duplicate JSON writes; it does not reclaim existing volume
  space. See [storage lifecycle and rollback boundaries](docs/architecture/storage_lifecycle.md).
- Correct a literal source-quantity audit that could flag already preserved phrases
  such as "three readings" or "five-cycle" after prematurely normalizing number words.
  Frozen CSP301–310 source replay removes five false warnings without changing any of
  the 480 normalized claim payloads. This is not a new end-to-end accuracy score or an
  achieved human-review target; prompts, models, thresholds and capability seeds are
  unchanged. A separate source-audit policy stamp preserves comparison provenance
  without invalidating every semantic input.

### Capability forms and specification actions — 2026-11-24

Local implementation; not deployed.

- Keep **Read PDF & review** and **Gap report** prominent in saved specification
  details. Move metadata editing and removal to **Specification actions**, retaining
  version checks and explicit removal confirmation.
- Remove the duplicate analysis link from an empty specification and replace the
  upload dialog's disabled OCR button with a concise availability note.
- Show saved capability fields as compact value/context summaries, with editing
  available on expansion. New fields open immediately; collapsing retains drafts.
- Reopen invalid fields on every failed save, including repeated identical errors.
  Existing field validation, normalization, saved values and save locking are unchanged.
- Report review history continues to use the existing SQL event store; this update
  adds no backend API, schema, authentication, model or deployment change.
- Validated 56 affected desktop/narrow browser cases across the regression and final
  reruns, plus two existing SQL review-persistence checks. Final production build and
  formatting passed. Screenshots use disposable fixtures; user acceptance is pending.

### Review workspace and decision history — 2026-11-24

Local implementation; not deployed. This is a first acceptance slice of the client
feedback, not a formal approval or customer-communication workflow.

- Keep confirmation and editing prominent in PDF review; move rerun, OCR,
  missing-test, batch-review and remove/restore operations into secondary menus.
- Combine source evidence and review reasons in one compact expandable area.
  Keep the review status visible and retain all recorded reasons.
- Use a compact PDF toolbar in source review. Other PDF viewers keep their existing
  controls and fitting behavior.
- Add direct **Needs attention / All tests** views in the current gap report.
  Detailed status filters and ordering remain available on demand. A reviewed gap
  still belongs in Needs attention; no machine outcome is changed.
- Show existing saved review decisions, notes, authors and timestamps through an
  expandable **Review history** view for the current test/assessment. Reads are lazy,
  stale responses are rejected, and viewing history does not run a model.
- Keep pending review saves locked and preserve drafts against accidental backdrop
  clicks. Consume secondary-action requests so cancelled dialogs do not reopen after
  switching documents.
- Verified 160 desktop/narrow browser checks across the regression and affected-case
  rerun; eight desktop-only layout checks were skipped on narrow screens. Production
  build and changed-file formatting passed. Browser fixtures prohibit live model calls;
  these checks do not measure AI accuracy. User visual acceptance is still pending.

### Client feedback refinements — 2026-11-24

Deployment status: implemented and validated locally; not deployed. The existing
hosted pilot and its lab workspaces have not been changed by this update.

### Changed

- Use **Test specification** for customer requirements and **Measurements & reporting**
  for lab output declarations. Internal JSON/API field names remain compatible.
- Make saved-specification selectors searchable in PDF review and Gap report.
- Add Previous/Next pending navigation beside the test selector, with queue position
  and a completion state when no tests remain to review.
- Show the actual source PDF page in the correction/add-missing-test editor, with
  zoom controls and an original-PDF fallback when a preview cannot be displayed.
- Clarify PDF selection, selected/uploaded state, and Replace/Remove actions before
  upload. Preserve entered customer and specification details when changing a file.
- Group capability form errors, focus the first invalid field, show conditional
  required-field labels, and confirm successful saves with a notification.
- Protect drafts from accidental backdrop clicks and lock controls during saves.

### Fixed

- Pending/All filtering no longer retains a confirmed item in the pending queue or
  silently switches back to All when the queue is empty.
- Cancelled document navigation no longer prevents Pending/All selection after
  returning to the original document with the browser Back button.
- Removing or replacing custom method rows clears obsolete row-number errors.
- Single- and multi-item batch reviews prevent duplicate submissions and preserve
  failed-save drafts for an explicit retry.
- Extraction and matching views avoid duplicate progress for the same task while
  retaining background tracking and connection warnings.

### Validation and scope

- Validated desktop and narrow-screen upload, editing, navigation, source review,
  report/export and authenticated lab-isolation workflows. The final cross-review
  rerun passed 44 affected browser checks; 32 PDF unit tests also passed.
- TypeScript/Vite production build, changed-file formatting and static checks passed.
  Browser fixtures prohibit live model calls; these checks do not measure AI accuracy.
- No extraction prompt, matching policy, database schema, authentication policy or
  deployment configuration change. Historical PDF snapshots are not rewritten.
- Normal **Save under** selection is tested. The originally reported unresponsive
  interaction has not been reproduced, so its root cause is not claimed as fixed.
- At this initial checkpoint, full review-layout redesign, global cross-spec worklists,
  creation-time sorting, method-library expansion, approvals and historical-review reuse
  remained separate work. Later Unreleased entries record the subsequent slices.
