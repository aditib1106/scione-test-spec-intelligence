# Development and verification

Use the [local preview](../README.md#local-preview) for an authenticated session. Run the commands below from the repository root.

## Where to make changes

| Area | Start here |
| --- | --- |
| Service startup and migrations | [Container startup](../src/scione/deployment.py), [tenant databases and workspace paths](../src/scione/api/tenancy.py) |
| Web application | [React pages](../frontend/src/pages/), [browser requests](../frontend/src/api.ts), [API routes](../src/scione/api/app.py) and [request contracts](../src/scione/api/contracts.py) |
| Accounts and access | [Session routes](../src/scione/auth/router.py), [account operations](../src/scione/auth/accounts_cli.py) |
| PDF ingestion and extraction | [Input contract](architecture/pdf-input.md), [extraction](../src/scione/specifications/extraction.py) and [prompts](../src/scione/prompts/) |
| AI provider | [Provider selection](../src/scione/providers/factory.py), [configuration](model-configuration.md) |
| Comparison and follow-up | [Matching](../src/scione/matching/), [review records](../src/scione/library/), [report generation](../src/scione/reports/) |

The browser uses a same-origin, session-authenticated API. Authenticate through
`/api/auth/login`. Keep the session cookie and use the current session's
`X-CSRF-Token` for writes. Follow the browser client's session handling on
sign-out or a lab change. Keep these routes behind the application's access
controls. An external integration needs its own access and data-sharing review.

To trace a request, start at `POST /api/specifications` (multipart field
`file`). The resulting document ID identifies the analysis and matching
routes under `/api/specifications/{document_id}/`. A new analysis or match
can incur provider charges. Read the saved comparison at
`GET /api/comparisons/{document_id}`. For an existing assessment, the PDF and
JSON endpoints use its comparison ID under `/api/comparison-snapshots/{comparison_id}/`.

## Tests

```bash
uv sync --locked --extra dev
uv run --locked --extra dev pytest
uv run --locked --extra dev ruff check src scripts tests
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix frontend run format:check
```

For browser tests, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an installed Chromium executable or run `npx playwright install chromium` from `frontend/`. With the default virtual environment, run the two suites in order from the repository root.

```bash
export SCIONE_TEST_PYTHON="$PWD/.venv/bin/python"
npm --prefix frontend run test:e2e
npm --prefix frontend run test:auth
```

`npm --prefix frontend run test:e2e` starts disposable browser fixture servers.
`npm --prefix frontend run test:auth` checks real cookie login, two-lab isolation,
cross-tab account/workspace changes, report review and PDF export in a separate fixture.
Run browser suites sequentially because they share the test-output directory. Neither
suite uses your `.env`, keys or local workspace or calls a model. Set
`SCIONE_TEST_PYTHON` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE` when needed. On macOS,
temporary test paths must be canonical, without symlink traversal.

## Prepare a source handoff

1. Select the reviewed commit on the delivery branch. Run the checks above in a
   clean checkout. Record the commit ID, test results, known limitations and
   any environment-specific checks still pending.
2. Confirm that the recipient may receive the sample PDFs and synthetic
   evaluation materials. Review the tracked file list, including hidden files.
   Check the repository history separately before granting Git access.
3. Create a source ZIP from that commit. The commands below assume that
   `HEAD` points to the approved revision. A Git archive contains committed
   files only. Verify that any new documentation and build inputs were committed.

```sh
git status --short --branch
git rev-parse HEAD
mkdir -p handoff
git archive --format=zip --prefix=scione/ --output=handoff/SciOne-source.zip HEAD
python3 -m zipfile -t handoff/SciOne-source.zip
python3 -m zipfile -l handoff/SciOne-source.zip
```

4. Extract the ZIP into a new directory. Follow the [local preview](../README.md#local-preview)
   and verify a fresh login. Have the receiving operator complete the
   [deployment checks](deployment/self-hosted.md#4-accept-the-installation) on the target host.
5. Supply the commit ID and source archive, the matching user documentation and
   the receiving team's deployment plan. The source ZIP requires dependency
   downloads at build time. For an offline environment, arrange a tested image
   transfer with the operator. Transfer any authorized backups separately.
   Generate new accounts and provider credentials for the receiving installation.

### Files for the recipient

Use the three PDFs from `docs/guides/` **inside the approved archive** for email
attachments. This keeps the screenshots and instructions aligned with the code.
Share a versioned source link or transfer the source ZIP via an approved channel.
The [deployment overview](guides/SciOne_Deployment_Overview.pdf) directs IT to
the installation, migration and verification steps inside the package.
The [lab guide](guides/SciOne_User_Guide.pdf) and [workflow](guides/SciOne_AI_Workflow.pdf)
show prepared examples. The two test PDFs are under `docs/samples/`.
Exclude trial passwords, account exports, databases and private environment files.

## Offline evaluation

For the ten-specification benchmark, follow the [evaluation guide](../eval/README.md). Install its optional dependencies in a separate environment. The application and container build run independently of that package.

Internal frozen-reference checks and successful walkthroughs are **not client-validated
accuracy claims**. Broad corpus matching still contains source-normalization, method-role
and missing-information issues. Model-authored reference annotations are development
aids, not independent production ground truth. See the [fixture guide](../tests/fixtures/README.md)
for extraction/matching evaluation protocols and limitations.

The offline semantic evaluator can replay saved attempts:

```bash
uv run python scripts/evaluate_semantic_matching.py \
  --run saved_batch_a.run.json saved_batch_b.run.json \
  --output local_data/experiments/semantic-replay
```

This is `CURRENT_POLICY_RECOMPILE`, not a reconstruction of historical verdicts.
For original artifacts use `scripts/evaluate_capability.py --artifacts` with independently
aligned labels. Without saved model runs, manual reference alignments test comparison
policy rather than model performance. Keep original attempts and score files unchanged.

## Rebuild the reference data

The runtime catalog combines the curated seed with an excerpt of the 32,000-row synthetic method bank. The source CSV is packaged losslessly in `src/scione/catalogs/data/`. The reviewed [method identifiers](reference-data/method_ids.csv) and [lab declarations](reference-data/lab_capability.csv) are the only additional inputs for selecting that excerpt. The identifiers came from the original audit workbook’s **Test document ID** column. References to custom procedures do not create new bank entries.

Rebuild into a scratch directory, compare the result with the packaged data and run the reproducibility tests before accepting changes.

```bash
mkdir -p local_data/catalog-check
gzip -dc src/scione/catalogs/data/synthetic_method_bank_v1.csv.gz > local_data/catalog-check/test_methods.csv
uv run --locked python -m scione.catalogs.build_bank \
  --source local_data/catalog-check/test_methods.csv \
  --audit docs/reference-data/method_ids.csv \
  --lab-csv docs/reference-data/lab_capability.csv \
  --output local_data/catalog-check
cmp local_data/catalog-check/runtime_bank_excerpt_v1.json src/scione/catalogs/data/runtime_bank_excerpt_v1.json
uv run --locked --extra dev pytest tests/unit/test_method_bank.py tests/unit/test_corpus_lab_reference.py
```

The lab rebuild test constructs the service declarations in memory from the lab CSV and the frozen policy in `src/scione/catalogs/data/`. The baseline preserves its historical `source_csv` label for checksum verification. The current input is [lab_capability.csv](reference-data/lab_capability.csv). Running `scripts/build_development_lab.py` directly overwrites the packaged baseline. Reserve that command for an intentional baseline update.

## Optional coatings profile

For the original MS-PNT-410 PDF, a separate fixed profile contains twelve fictional
coatings services with intentional matches, range gaps and unknown declarations.
For the default local preview, run this from the repository root after first
sign-in setup. The explicit settings direct the initializer to that preview even
if the shell or `.env` also contains a MySQL connection.

```bash
SCIONE_ENVIRONMENT=development SCIONE_AUTH_ENABLED=true \
  SCIONE_WORKSPACE_DIR=local_data/trial-preview \
  SCIONE_DATABASE_URL=sqlite:///local_data/trial-preview/auth.sqlite3 \
  SCIONE_AUTH_DATABASE_URL=sqlite:///local_data/trial-preview/auth.sqlite3 \
  uv run python scripts/initialize_lab.py --profile ms-pnt-410 --lab-user lab1 --merge-existing
```

The command uses the configured workspace/database. `--merge-existing` appends missing
capability IDs and preserves existing services, including CSP-EN-301 declarations and
user edits. Reapplying an already-present profile keeps the current lab revision.
This optional profile is added only to the selected lab. The profile's
capabilities and prices are synthetic, not client data or validated evaluation truth.

## Local development modes

`uv run scione serve` is the **legacy loopback development server** and uses no login
by default. Keep that mode local. Use `scripts/serve_trial.py` for account/isolation
checks and the deployment guide for external hosting. Build the frontend before
starting the server. For frontend development, run `npm --prefix frontend run dev`
in another terminal; port 5173 proxies `/api` to port 8000.

### Legacy Streamlit interface

The optional file-backed interface supports earlier workflows. Run it on loopback with a separate workspace. Use the React preview for authentication, tenant isolation and SQL-backed reviews.

```bash
SCIONE_WORKSPACE_DIR=local_data/legacy-streamlit uv run --locked --extra streamlit streamlit run src/scione/web/app.py --server.address 127.0.0.1
```

### Legacy local development with MySQL in Docker

This uses existing single-workspace development data; it does not create trial accounts
or migrate that data into an authenticated lab. Open Docker Desktop yourself, then:

```bash
uv run python scripts/setup_database.py
docker compose --env-file .env.database up -d --wait
uv run scione database-upgrade
uv run scione serve
```

The setup script creates a private, ignored `.env.database`, preserves an existing file,
and leaves `.env` unchanged. The app reads both env files. MySQL listens on
`127.0.0.1:3307`; no host MySQL service is needed. Open **http://127.0.0.1:8000**.
Stop Python with Ctrl+C. To remove the database container while retaining its volume:

```bash
docker compose --env-file .env.database down
```

The volume and image remain. `--volumes` permanently deletes database data; export
needed records first. A system-wide Docker prune is unnecessary. Without
`SCIONE_DATABASE_URL`, legacy development uses `local_data/library.sqlite3`.
Changing a connection URL does not migrate existing records.

To initialize the synthetic lab in a **legacy development workspace** deliberately:

```bash
uv run python scripts/initialize_lab.py
```

Normal startup preserves declarations. Replacement requires `--replace-existing` and
preserves prior SQL revisions. The frozen development lab has 70 exact-method services,
1,681 structured fields and explicit unavailable outputs. Its limits are independently
authored synthetic capability data, not customer acceptance values copied into the lab.
There are no sample-loading buttons in the user workflow.

Legacy embedded development supports **Developer Tools → Workspace maintenance → Reset**,
or `uv run scione reset-demo --yes` with the app stopped. This moves local lab/spec/report
files and the embedded database to private `.demo-backups/`. An external/MySQL database
blocks reset before changing data. Use a separate workspace/database for a fresh demo;
do not reset an authenticated client installation as a shortcut.
