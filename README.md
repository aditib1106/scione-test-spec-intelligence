# SciOne Test Specification Intelligence

SciOne helps a laboratory review a customer's testing specification. A reviewer can
check extracted requirements against the original PDF, compare them with the lab's
declared capabilities, and record how the lab will handle gaps or open questions.

The React workspace and FastAPI service ship together in a single container.
The lab makes the final decisions about scope, pricing and whether to accept the work.

**PDF guides** &nbsp; [Lab user guide](docs/guides/SciOne_User_Guide.pdf) ·
[AI workflow](docs/guides/SciOne_AI_Workflow.pdf) ·
[Deployment overview](docs/guides/SciOne_Deployment_Overview.pdf)

The guides show a prepared example. A new installation has its own address,
accounts and records. For a walkthrough, use the local preview and the sample PDF below.

## Start here

| Goal | Where to start |
| --- | --- |
| Install on an organization’s server | [Deployment and handoff](#deployment-and-handoff) |
| Run the application on a laptop | [Local preview](#local-preview) |
| Review a specification and generate a report | [Lab workflow](docs/lab-workflow.md) |
| Connect a local model, company gateway or hosted API | [Model configuration](docs/model-configuration.md) |
| Maintain, test or extend the application | [Development guide](docs/development.md) |
| Reproduce the ten-specification benchmark | [Offline evaluation](eval/README.md) |

## Local preview

Install Python 3.11+, uv, Node.js 22 (22.12 or later) and npm. Run these commands from the repository root.

```bash
uv sync --locked
npm --prefix frontend ci
npm --prefix frontend run build
uv run --locked python scripts/serve_trial.py
```

Open [127.0.0.1:8000](http://127.0.0.1:8000). The first launch generates passwords
in `local_data/trial-preview/private/account-credentials.json`. Open it locally and
sign in as `lab1`. The preview uses embedded SQLite databases under
`local_data/trial-preview/`. Restarting the preview reopens that workspace.

| Fresh preview account | Access |
| --- | --- |
| `lab1`, `lab1staff` | The same coatings lab, with 70 synthetic service declarations |
| `lab2` | A separate materials lab with an empty capability list |
| `admin` | Maintainer with workspace switching, model diagnostics and monitoring |

To start a separate preview, append `--workspace-dir local_data/second-preview --port 8001`
to the last command. Use separate browser profiles to sign into different labs at once.
Keep login files, database credentials and API keys private.

### Analyze a first PDF

Browsing and account setup work offline. To analyze documents, choose **one**
[approved model service](docs/model-configuration.md#select-one-service)
and configure its connection on the server. The application can use a
model on your own infrastructure without a cloud inference account.
The application has no default inference provider. Local preview creates its own
accounts and databases using the files in this repository.

For a new checkout, copy `.env.example` to `.env`. Choose the
[local server or gateway profile](docs/model-configuration.md#local-models-and-gateways)
for a Chat Completions endpoint. For another API, see
[other protocols](docs/model-configuration.md#other-protocols) and the list of
dedicated adapters. Run `uv run --locked scione check-provider` to check
settings offline. Restart the preview after making changes.

1. In **Lab capability**, inspect the example declarations. **Test catalog** lists
   shared reference names and methods. Only the lab's own declarations establish coverage.
2. In **Specifications**, choose **Add specification** and upload
   [CSP-EN-301](docs/samples/CSP-EN-301_demo_spec.pdf). Select **Save & open PDF**,
   then **Analyze PDF**. Check the highlighted source and correct any missing details.
3. Choose **Generate report**. Expand a test's conditions and test specifications
   to see which requirements the lab covers. **Open issues** collects individual
   checks that need attention. **PDF & download** exports a saved assessment.

Use a PDF with selectable text, up to 25 MB and 200 pages. These are upload limits.
The analysis also has input and request limits. For scans, [prepare a searchable copy](docs/architecture/pdf-input.md).
The [longer example](docs/samples/MS-PNT-410_demo_spec.pdf) can take several minutes.
See the [sample walkthrough](docs/samples/README.md) for what to check in both examples.
New analysis sends document content or comparison data to the configured provider
and may incur charges. Use data authorized for the selected service.

## Deployment and handoff

The source ZIP and a checkout of the same revision contain the same application
and build inputs. Extract the archive first and run commands from the directory
containing `Dockerfile` and `README.md`. The first build needs access to container
images and dependency registries. No previous hosting account is required.

1. Record the [release revision](docs/development.md#prepare-a-source-handoff).
   For Azure, start with the [Azure provisioning plan](docs/deployment/azure-handoff.md).
   For other Docker hosts, start with the [self-hosted runbook](docs/deployment/self-hosted.md).
2. Provision private MySQL, a persistent file volume and a public HTTPS origin.
   Choose [an empty lab or a separate demonstration installation](docs/deployment/self-hosted.md#2-generate-initial-accounts).
3. Configure the organization's [model service](docs/model-configuration.md).
   Run the [connection checks](docs/model-configuration.md#verify-the-connection).
4. Complete the [acceptance checks](docs/deployment/self-hosted.md#4-accept-the-installation)
   in staging before giving users access. Confirm the backup and restore procedure.

For a Railway environment, see the [Railway runbook](docs/deployment/railway.md).

The root Dockerfile serves the application on port 8080 with one worker and one replica.
The root Compose file starts only the local development database. An installation
needs its own credentials, model access and storage. New specification libraries
start empty. Previous trial accounts, saved reports and presentation workspaces
are outside the source distribution.

## Technical reference

- [Code map and application interfaces](docs/development.md#where-to-make-changes)
- [PDF input and the OCR extension point](docs/architecture/pdf-input.md)
- [Extraction, matching and review policy](docs/architecture/inference_policy.md)
- [Database structure and migrations](docs/architecture/structured_archive.md)
- [Storage, retention and recovery](docs/architecture/storage_lifecycle.md)
- [Version dates](docs/deployment/specification-dates.md)
- [Change history](CHANGELOG.md)

The catalog, lab profiles and evaluation cases use synthetic examples. Confirm the
lab's real methods, ranges and reporting scope before operational use. A match
describes capability to test or report a result. Specimen performance, formal
approval and a final quotation require separate decisions.
