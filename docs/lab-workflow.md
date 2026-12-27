# Lab workflow

For an illustrated walkthrough, open the [lab user guide](guides/SciOne_User_Guide.pdf).
For a worked example of numeric coverage and a reporting gap, see the
[AI workflow](guides/SciOne_AI_Workflow.pdf). Examples show prepared data.
Your installation may start with empty lab and specification lists.

Start with a lab account and a customer PDF with selectable text. The examples in [samples](samples/) use synthetic data. For a first walkthrough, choose CSP-EN-301.

## Access and workspaces

| Role       | Available workflows                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| Lab        | Customer specifications, source review, own lab capability, read-only test catalog, gap reports and exports  |
| Maintainer | Lab workflows plus lab workspace selection, Monitoring, developer tools, model settings and original inference artifacts |

The API enforces roles and lab isolation. Sessions use HttpOnly cookies, CSRF-protected
changes and Secure cookies in production. Login, logout and workspace changes clear
previous browser state, including other open tabs. Ordinary lab users cannot access
developer routes or modify the shared catalog.

## Set up the lab

Lab users can add, edit and delete their own capabilities. Choose a searchable
reference test or create a private test with optional private method codes; enter
conditions and reportable measurements as structured fields. Private identities
remain in that lab's SQL storage and participate in its matching candidates.
Formatting differences such as `TEST-123` and `test123` are recognized for private
codes; distinct methods and standard editions are not treated as equivalent.
Deleting a capability updates future comparisons while retaining saved reports
and versioned declarations. Existing installations receive an additive lab-storage
migration; no shared catalog or previous report is rewritten.

Lab capability forms include optional **Equipment categories** and **Consumables &
materials** fields for the selected test. They record resources without requiring
vendors, models or inventory counts. Supplies are distinct from customer specimen
material; a recorded resource alone does not establish method support. Test catalog
also offers a read-only **Methods** view for identifiers, aliases, editions and
linked test items. Procedure/source files are shown as unrecorded when absent.

A lab can leave a capability unpriced by leaving all three **Reference price**
fields blank. To record a rate, enter the amount, currency and pricing basis
together (for example, 125 USD per sample).

## Save a specification

Use **Add specification** in the Library or **Add PDF** in PDF & review to
select a file. You can replace or remove the selection before clicking
**Save & open PDF**. Start analysis from the review page when ready.

Each lab keeps one saved record per distinct PDF file content. When the same PDF
is uploaded with a different family or specification date, the upload form shows
the existing record so the reviewer can decide how to proceed. To correct a saved
record, open it and choose **Edit details**. To add a customer revision, select
the revised PDF and save it under the existing specification family.
**Analyze again** creates another extraction run for the selected PDF.
Removing a version hides it from the Library and preserves the file and its
historical reports for restoration.

Specification versions are labeled by their printed specification date, separately
from upload time. See [specification date storage and migration](deployment/specification-dates.md).

## Verify the extraction

Choose **Analyze PDF** once. The service sends specification content to the configured model provider.
The progress bar shows completed steps. A longer file can take several minutes.
When the results are saved, use **Pending** to inspect flagged tests or **All** to
check the full list against the PDF.

- Choose **Confirm & next** when the extracted facts reflect the PDF. Use **Keep pending**
  to set aside a test that still needs work.
- Choose **Edit test** to correct the method, conditions, test specification, sample plan
  or evidence. Choose **Save corrected draft**, then check the changed item again.
- In the test panel's **More review actions** menu, choose **Add missing test** or
  **Remove selected test** to correct the list.
- **Document notes** covers instructions that may affect several tests. Check the
  cited page before choosing **Mark checked**. Acknowledging a note does not confirm
  individual tests. A source check in the gap report refers to the extraction.

Source confirmation verifies extracted information; it does not approve lab support.
Corrections save a reviewed-facts revision used by Library and matching, preserving the
original model output. Changed source rows require fresh confirmation. Detailed source
notes, sample plans and applicability are available on demand.

In **PDF & review**, click the selected test name and type a name or method
code to find another test. Search uses the current **Pending** or **All** list.
Select a result to see its requirements. The PDF preview selects the test's
first cited page when one is available.
For a short instruction with just a few measurements, both appear together.
Longer lists have separate tabs. Select **View extraction evidence** below the
test name and method for their PDF references, saved passages and sample
instructions. Select a linked parameter name to locate its passage.
If the parameter cites several pages, select the page you want. **Relocate**
returns to the selected citation after browsing the PDF.

## Compare a test with the lab

**Generate report** from source review starts the configured-model comparison. Browsing,
expanding rows and changing filters never start inference. Progress shows elapsed time
and, when available, a reference from previous completed runs.

After correcting a specification or updating a capability, choose **Check for updates**
in the report. The application can reuse an unchanged comparison. Changed inputs can
require another model run. Download a fresh copy after saving changes. Previously
downloaded files remain unchanged.

Gap report initially shows **Needs attention** when a specification has gaps
or open questions. **All tests** includes the matched items. The report remembers
the filter you choose for each specification in the browser tab.
**Tests** counts whole tests. **Requirement checks** counts individual findings
across those tests. Expand **Condition** or **Test specification** to compare the
customer and lab values. Select **Full wording** for a shortened passage.
On a phone, **Choose test** takes you to the list and selecting a test takes you
back to its comparison.

In a gap report, select the information icon beside a result to see its saved
assessment reason. Short customer and lab values appear side by side. For longer
passages, expand **Comparison & evidence** to read both values and follow the
link to the cited PDF page. Labels identify the source of the reason when known.

A match describes the lab’s ability to perform a test or report a measurement. Only physical testing can determine whether the specimen passes. Pricing and lead times require a separate review.

## Resolve individual findings

For a review meeting, open **Gap report → Open issues**. This lists individual
gaps, requirements to clarify and source checks across the included tests.
In **Comparison**, **View details** opens the one remaining check in place.
When a test has several open checks, **View list** opens its filtered list.
The **Open issues** tab also lets you browse the whole specification. Search by name
or method code, or filter by test item, method and issue type. On a phone, tap
**Filters** to see these choices. Each page lists up to ten entries. When different
tests cite the same wording on the same PDF page and at the same stage, expand
the passage to see each test and its own finding. **Next**,
**Previous** and the page selector are above the list. **Clear filters** returns
to the whole specification. **Review check** opens the saved evidence and available
actions. On a current report, **Record question** opens an editable draft with the
customer’s wording. **Save question** records it under that test’s **Customer
clarifications**. Open the same finding again to see whether a question is
awaiting a reply, record the customer's answer or ask another question about
that requirement. A question opened from a requirement keeps its parameter,
context and requested value even if you rewrite the question. Select its
requirement link to return to the row in the current assessment. Earlier
assessments keep their saved description. Questions entered directly in the test
log are labelled **Whole test**. Older questions without a saved source show
**Origin not recorded**. The lab contacts the customer separately and records the
reply under the original question. Where a lab declaration is relevant, **Review
lab capability** opens it in another tab. For a source check, **Review source PDF**
opens the test in another tab and keeps your list in place. Select the test name
at the top of the finding to open it in **Comparison**. Return to **Open issues** to resume the same filtered
list. Recording a question or accepting a test-level assessment leaves the
underlying finding visible.

After discussing an individual finding, choose **Review check → Record agreed
outcome**. Record what was clarified, waived for this job or accepted as a gap,
and add the agreement note. The finding moves to **Handled**, where you can read
the note, see who recorded it or reopen the follow-up. The technical comparison
still describes the original request. **Export CSV** downloads one row per
finding in the selected queue and filters, including rows on other pages. Use
the Open list to prepare questions and the Handled list to hand off decisions.
The saved PDF and JSON include the decisions recorded for that export.

If a method is missing from the lab, **Add a lab capability** opens a draft with
the requested test in view. Confirm the method and enter the settings or
measurements your lab actually offers before saving. In **Specification library**
you can also search a test name or method code and open the dated version where
it was requested.

## Review a test and export a report

Under **Test review**, choose **Mark test as reviewed** when you have read the
selected test's assessment. Use **Set next step** to record what the lab plans
to do with the whole test, such as contacting the customer or outsourcing it.
You can save a plan while the test is still awaiting review. Choose **Edit next
step** to update the plan. For an agreement about one requirement, open that
finding and choose **Record agreed outcome** under **Requirement follow-up**.
Select **Test reviewed → Return test to review** to revisit the test and retain
its plan and notes. **Review history** shows when the review status, next step
or note changed. To reopen one agreed finding, choose **Reopen follow-up** in
that finding. Reviews belong to the exact saved assessment; changed inputs require a
new review. Remove/restore changes report scope while keeping source data. Review
history is a separate JSON export; the PDF remains an immutable assessment snapshot.
**Review history → Related past reviews** looks up this lab's other documents with
the same test name and recorded method references. It shows the earlier decision
and comparison as context, without applying it to the current report. The lookup
is bounded to recent history and skips oversized snapshots. For a handoff,
open **PDF & download → Review summary & CSV** to see and export the findings,
decisions and customer follow-ups from the same saved snapshot.

Maintainers can access the older mapping/quantity workflow through **Gap report →
Report options → Review test matching**.

## Maintainer tools

Monitoring is an operational view, not a model evaluation. New records measure handler
operation wall time; historical extraction records may contain only summed provider time,
which is displayed separately rather than substituted for missing operation durations.
Historical matching durations use saved run start/end times. Cached reuse is separate
and excluded from operation-duration percentiles. Running or incomplete operations are excluded
from recorded completion ratios, and older failure histories may be incomplete. Saved
matching coverage and review burden are not accuracy. This page uses existing app/MySQL
resources, adds no external monitoring service and makes no model calls.

## Manage accounts

Each lab has a separate file directory and MySQL schema or embedded preview
database. Accounts and sessions live in a central database for that installation.
Multi-lab recommendations, self-registration, email password reset and formal quote
approval are unavailable.

### Hosted installations

Run `scione accounts` inside the application container
with its configured database and storage. See the [self-hosted runbook](deployment/self-hosted.md#5-operate-and-recover)
or [Railway guide](deployment/railway.md#updates-monitoring-and-recovery).

### Local preview

Start the preview once before managing its accounts. The CLI
uses the database configured in your shell or environment files by default.
From the repository root, use the following shell function to direct commands to
the preview. For a custom `--workspace-dir`, change `preview_dir` to the same path.

```sh
preview_dir=local_data/trial-preview
scione_preview_accounts() {
  test -f "$preview_dir/auth.sqlite3" || return 1
  SCIONE_ENVIRONMENT=development SCIONE_AUTH_ENABLED=true \
    SCIONE_WORKSPACE_DIR="$preview_dir" \
    SCIONE_DATABASE_URL="sqlite:///$preview_dir/auth.sqlite3" \
    SCIONE_AUTH_DATABASE_URL="sqlite:///$preview_dir/auth.sqlite3" \
    uv run --locked scione accounts "$@"
}
scione_preview_accounts list
```

Check the usernames and lab IDs before making changes. For example,
`scione_preview_accounts reset-password --username lab1` saves a new password
in the preview's private `account-credentials.json` file. A browser password change
leaves that file unchanged. The preview uses its account database on restart.

The `rename` command preserves the account ID, password and lab records. Update
your private login record after a rename. Both a rename and a password reset
revoke existing sessions. Hosted and preview accounts are independent.
