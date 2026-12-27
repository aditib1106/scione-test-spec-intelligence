# Model configuration

The application sends extraction and comparison requests to **one service selected
by the operator**. The service can run on a local machine, inside the organization's
network or at a hosted provider. The application image contains no model weights.
A team running its own model supplies and maintains the inference server separately.

## Select one service

| What IT has | Setup |
| --- | --- |
| A local model server, an internal gateway or a hosted Chat Completions endpoint | [Configure the compatible profile](#local-models-and-gateways) |
| A model with a different API, an embedded model or special authentication | [Use a gateway or an adapter](#other-protocols) |
| A directly supported API | [OpenAI](#openai), [Azure OpenAI](#azure-openai) or [other supported adapters](#other-supported-adapters) |
| No approved inference service yet | Leave `MODEL_PROVIDER` blank for a lab preview with analysis disabled. |

1. Confirm where PDF text, lab information and responses may be processed and
   retained. Check any upstream routes, logging, region, access and usage limits.
2. Put **one** profile in the server's private runtime settings. Locally, edit
   the corresponding lines in `.env` once. Replace all placeholders and leave
   unrelated keys empty. Restart the service after changes.
3. Run the [connection checks](#verify-the-connection). Keep the previous settings
   for rollback. Opening saved data does not rerun inference or test a new model.

Production uses the selected service for both stages. The compatible profile
also locks the model identifier to the server setting. For other profiles,
maintainers can select a model within the service. SciOne never automatically
switches to another provider. Check for separate fallback rules on your gateway.

## Local models and gateways

`compatible` describes the **Chat Completions HTTP protocol**. It works with an
independent server that implements the contract below. It requires no account
with any particular model vendor.

### Local server

For a local preview with both processes on the same machine, first start the
inference server with an approved instruction model. This example uses the
[Ollama compatibility endpoint](https://docs.ollama.com/api/openai-compatibility).
Use the exact model identifier served by your installation. Choose a model with
enough context for the input, instructions, schema and output together.

```dotenv
MODEL_PROVIDER=compatible
COMPATIBLE_BASE_URL=http://127.0.0.1:11434/v1
COMPATIBLE_MODEL=REPLACE_WITH_LOCAL_MODEL_ID
COMPATIBLE_AUTH=none
COMPATIBLE_OUTPUT_MODE=json_object
COMPATIBLE_TOKEN_FIELD=max_tokens
COMPATIBLE_MAX_OUTPUT_TOKENS=12288
COMPATIBLE_TIMEOUT_SECONDS=300
```

Leave `COMPATIBLE_API_KEY` empty when using `none`. Use an unauthenticated
endpoint only on an isolated network. Verify locally served model weights and
the server's routing and telemetry policies before using confidential data.
The application cannot control what a downstream service forwards.

### Company gateway or hosted API

```dotenv
MODEL_PROVIDER=compatible
COMPATIBLE_BASE_URL=https://gateway.example.org/team/v1
COMPATIBLE_MODEL=REPLACE_WITH_APPROVED_MODEL_ID
COMPATIBLE_AUTH=bearer
COMPATIBLE_API_KEY=REPLACE_WITH_GATEWAY_KEY
COMPATIBLE_OUTPUT_MODE=json_schema
COMPATIBLE_TOKEN_FIELD=max_tokens
COMPATIBLE_MAX_OUTPUT_TOKENS=12288
COMPATIBLE_TIMEOUT_SECONDS=300
```

| Setting | How to choose |
| --- | --- |
| `COMPATIBLE_BASE_URL` | API root including any prefix. SciOne appends `/chat/completions`. Omit credentials, query, fragment and the route itself. Use HTTPS for remote services. |
| `COMPATIBLE_MODEL` | Model ID or deployment alias, up to 200 characters. Use a versioned alias when changing weights. |
| `COMPATIBLE_AUTH` | `bearer` (default) uses Authorization. `api-key` or `x-api-key` uses that header. `none` omits credentials. Only `COMPATIBLE_API_KEY` is used. |
| `COMPATIBLE_OUTPUT_MODE` | Prefer `json_schema` for strict structured output. Use `json_object` for JSON-only support. Choose `prompt` to omit `response_format` if the server rejects it. The full schema stays in the instructions and the application checks results in every mode. |
| `COMPATIBLE_TOKEN_FIELD` | Choose the service's accepted length field, `max_tokens` or `max_completion_tokens`. |
| `COMPATIBLE_MAX_OUTPUT_TOKENS` | Per-request output budget, 512 to 65,536. Check the server's context and generation limits before selecting a value. |
| `COMPATIBLE_TIMEOUT_SECONDS` | Total deadline for each HTTP request. A timeout cannot guarantee the server stopped generating. |
| `COMPATIBLE_CA_FILE` | Optional absolute path to a trusted PEM CA bundle for private HTTPS. Mount read-only in the app container, readable by UID 10001. The path must be valid on every start. |

Requests go directly to the configured root without environment proxy discovery
or redirects. For this profile, a single document's chunks or batches run
sequentially. Independent requests can still overlap. Set capacity limits at
the inference server. The input guards `SCIONE_CUSTOMER_INPUT_CHARACTER_LIMIT`
and `SCIONE_MATCHING_INPUT_CHARACTER_LIMIT` count characters. Measure the actual
token budget with representative inputs before accepting the deployment.

### Container networking

- Inside a container, `127.0.0.1` reaches that container. For a model server on
  [Docker Desktop's host](https://docs.docker.com/desktop/features/networking/networking-how-tos/),
  use `http://host.docker.internal:11434/v1` only if the server is reachable
  from the container and access is restricted to trusted clients.
- For a separate server on the same private Docker network, connect both
  containers to that network and use its service name, for example
  `http://inference:8000/v1`. Do not publish the model port to the internet.
- Those two HTTP patterns require `COMPATIBLE_ALLOW_DOCKER_HTTP=true`. This
  explicit exception allows the Docker host name or a single-label service
  name. It does not verify network isolation. Prefer private HTTPS with
  authentication for shared deployments.
- For a private CA, include a mount such as
  `--mount type=bind,source=/etc/scione/model-ca.pem,target=/etc/scione/model-ca.pem,readonly`
  on every container creation and set `COMPATIBLE_CA_FILE=/etc/scione/model-ca.pem`.

## Other protocols

A model with a native SDK, a different message format, signed requests or
short-lived identity tokens requires a translation layer. The simplest option
is to expose the following contract on an approved internal gateway. The gateway
can call any backend, including a local inference engine. Set `COMPATIBLE_OUTPUT_MODE=prompt`
for the minimal contract, then enable structured output when supported.

**Example request** to `POST <COMPATIBLE_BASE_URL>/chat/completions` with shortened
instructions. Forward the full system and user messages in order, honor the
specified output budget and restrict routing to approved models.

```json
{
  "model": "internal-model-v1",
  "messages": [
    {"role": "system", "content": "Return one JSON object with an integer field named count."},
    {"role": "user", "content": "A lab received three samples. How many did it receive?"}
  ],
  "stream": false,
  "max_tokens": 12288
}
```

**Expected response** with HTTP 200. Return exactly one choice with a JSON
object encoded as text in `message.content`. Omit Markdown and reasoning text.
Use `finish_reason: stop` only for complete output. Report truncation as
`length` and upstream failures with a non-success HTTP status. If available,
include the resolved model name and usage counts for monitoring.

```json
{
  "model": "internal-model-v1",
  "choices": [
    {"message": {"role": "assistant", "content": "{\"count\":3}"}, "finish_reason": "stop"}
  ]
}
```

If a gateway is unsuitable, implement [ModelProvider](../src/scione/providers/base.py)
in Python. Map `StructuredGenerationRequest` to the backend, return
`StructuredGenerationResponse` and raise a sanitized `ProviderError` on failure.
Include the model revision and non-secret options in `generation_settings` so
cache identity follows the deployment. Register the service in
[settings](../src/scione/config.py), the [factory](../src/scione/providers/factory.py)
and [workspace provider list](../src/scione/api/workspace.py). Check the
[API permissions and limits](../src/scione/api/app.py), [preflight](../src/scione/providers/check.py),
deployment variables and maintainer controls. Use the
[offline contract tests](../tests/unit/test_compatible_endpoint.py) and
[matching tests](../tests/integration/test_new_provider_api.py) as examples.
Both paths keep the existing extraction, matching and review logic.

## OpenAI

Use a project API key with access to an approved **Chat Completions** model
supporting **strict JSON Schema Structured Outputs**. Copy the model ID from
the organization's project. See the [API quickstart](https://developers.openai.com/api/docs/quickstart)
and [Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs).

```dotenv
MODEL_PROVIDER=openai
OPENAI_API_KEY=REPLACE_WITH_PROJECT_KEY
OPENAI_MODEL=REPLACE_WITH_APPROVED_MODEL_ID
OPENAI_TIMEOUT_SECONDS=300
OPENAI_MAX_OUTPUT_TOKENS=12288
```

Allow outbound HTTPS to `api.openai.com`. The adapter uses
`POST https://api.openai.com/v1/chat/completions` with a bearer key.

## Azure OpenAI

Use the **resource endpoint**, **deployment name** and **API key** from
the same approved resource. The deployment name may differ from the model ID.
This adapter uses [Azure OpenAI v1](https://learn.microsoft.com/en-us/azure/ai-foundry/openai/api-version-lifecycle)
and requires a deployment supporting [Structured Outputs](https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/structured-outputs).

```dotenv
MODEL_PROVIDER=azure_openai
AZURE_OPENAI_ENDPOINT=https://REPLACE_WITH_RESOURCE_NAME.openai.azure.com
AZURE_OPENAI_DEPLOYMENT=REPLACE_WITH_DEPLOYMENT_NAME
AZURE_OPENAI_API_KEY=REPLACE_WITH_RESOURCE_KEY
AZURE_OPENAI_TIMEOUT_SECONDS=300
AZURE_OPENAI_MAX_OUTPUT_TOKENS=12288
```

Use the HTTPS resource root ending in `.openai.azure.com` or
`.services.ai.azure.com`. A trailing `/openai/v1/` is accepted.
The adapter adds the chat completions route, passes the deployment as
`model` and sends the resource key in the `api-key` header. Omit dated
API versions, query strings and deployment-specific paths. For private
networking, verify that the approved resource hostname resolves and is
reachable from inside the running application.

**Compatibility boundary.** The supplied Azure adapter uses key authentication.
Organizations requiring Microsoft Entra tokens, managed identity for inference,
or custom authentication can use an approved [gateway or adapter](#other-protocols).
For a compatible custom host, configure the [gateway profile](#company-gateway-or-hosted-api).
The client uses direct HTTPS with no environment-proxy discovery or redirects.
Changing an arbitrary base URL cannot redirect credentials.

## Verify the connection

Run these checks in the environment that will serve requests. With Docker,
replace `scione-app` with the running container name. For a local checkout,
use `uv run --locked scione` in place of `docker exec --user 10001:10001 scione-app scione`.

```sh
docker exec --user 10001:10001 scione-app scione check-provider
```

The offline check verifies required configuration, including endpoint syntax
and any configured inference CA bundle. It cannot establish network reachability,
deployment permissions or quota.
The optional live probe may incur charges. It sends one synthetic
sample-count question without reading any uploaded PDF, lab data or report.

```sh
docker exec --user 10001:10001 scione-app scione check-provider --live
```

Expect an exit code of zero and a message confirming the synthetic result.
On error, check network and TLS, key permissions (401/403), model or deployment
name (404), structured output and token support (400), and quota (429).
Then run [CSP-EN-301](samples/CSP-EN-301_demo_spec.pdf) through extraction
and report generation in staging. Verify source quotations, unit and range
interpretation, unresolved items and export. A successful short probe alone
cannot establish accuracy or context capacity.

OpenAI and Azure OpenAI use `max_completion_tokens`, no temperature or reasoning
override, and `store=false`. Provider data-handling agreements still apply.
The structured response uses a compact grammar. The full constraints stay in
the prompt and the application validates results before accepting them.
Choose an output budget supported by the deployment, including reasoning tokens.
Lower concurrency for smaller quotas. If changing models, retain the prior
configuration for rollback and recheck the same authorized sample set.

## Other supported adapters

| MODEL_PROVIDER | Secret | Optional model override |
| --- | --- | --- |
| `fireworks` | `FIREWORKS_API_KEY` | `FIREWORKS_MODEL` |
| `sail` | `SAIL_API_KEY` | `SAIL_MODEL` |
| `groq` | `GROQ_API_KEY` | `GROQ_MODEL` |
| `gemini` | `GEMINI_API_KEY` | `GEMINI_MODEL` |

Existing installations can keep their explicit settings. See [Settings](../src/scione/config.py)
for provider-specific defaults. Set an explicit model for a reproducible deployment.
Historical [benchmark results](../eval/README.md) apply to the recorded model
and inputs. Recheck quality and latency when changing either the model or the service.

## Request limits and progress

For a document that fits in one request, guided extraction makes two calls and
compact extraction makes one.
Complex matching preflights complete-test batches, with at most eight requests and
up to sixteen for workspace PDFs longer than ten pages. The compatible profile
runs each job sequentially. OpenAI, Azure OpenAI, Sail and Fireworks allow
two concurrent batches on shorter documents. For documents over ten pages
`SCIONE_LONG_DOCUMENT_PARALLELISM` controls concurrency for these four profiles
(default four, range one to four).
There is no automatic repair call, retry loop, provider fallback or durable job queue.
Failed analysis preserves the previous accepted result; maintainer artifacts retain
the failed attempt. A retry is a new explicit action.

Accepted analysis and matching continue while navigating between pages. The workspace
banner tracks active work; returning to the document or reloading reconnects to the
server's status rather than starting another model request. Closing a browser does
not cancel work already admitted by the server. This is still a single-worker pilot,
not a durable queue: a server restart can interrupt work. An unfinished saved status
then asks the user to check retained results before explicitly trying again.
The browser submits each analysis once with `Prefer: respond-async`, receives a
202 operation receipt, then reads progress and the saved outcome through short GETs.
It does not keep a single HTTP connection open for the whole model run. Submission
IDs are bound to the lab, document, action and managed settings. At most two jobs
run at once, with one per lab and no waiting queue. Finished receipts are retained
in memory for up to an hour (at most 128); saved business results remain in storage.
Connection loss triggers read-only reconciliation, never an automatic inference retry.
If observation cannot recover, the UI reports completion unknown rather than claiming
that the model failed. A confirmed saved success clears older transport errors.
The progress bar counts returned AI steps against the planned total; it is not a
time estimate. Checking and saving remain visible before the accepted result appears.
Separate timing references use completed runs with comparable workloads.

## Caching and document size

Repeated library reads reuse bounded, per-lab source derivations. Source, review,
facts and policy changes invalidate them; SQL metadata and edit versions remain live.
An additional process-local source-proof cache retains at most eight small-PDF
derivations, keyed by the complete requirement JSON, document JSON and PDF bytes.
It has no lab capability, account or session inputs, returns detached copies, and
writes nothing to disk. Changed source facts cannot reuse an older key.
The browser also keeps a small, session-only navigation cache while revalidating
against the server. Writes invalidate it, and login, logout or lab switching clear
it. Customer contents are not added to persistent browser storage.

Input guards are 60,000 characters for extraction and 120,000 for matching, including
prompts/context/schema. Oversized compact extraction automatically plans bounded
source-page chunks, retaining original page numbers and raw shared conditions/annexes.
Dense multi-page windows are made smaller to reduce completion-token pressure.
Explicit subsection references add exact raw section excerpts when uniquely located.
Primary/shared pages remain whole, and every original page is supplied whole in its
primary window. `SOURCE_VIEW` marks excerpted context; the manifest records original
page numbers and zero-based, half-open character offsets for each unchanged fragment.
Chunk prompts retain every parameter ID/label without repeating vocabulary descriptions.
`PAGE_ROLE` labels distinguish primary from context pages; the prompt requires a
substantive primary test row/request, rather than assigning context rows to a primary
section heading. Continued rows can use context, and explicit additional annex tests
remain eligible. Individual invalid inventory attachments are unused as whole entries
with their original indexes audited; independently valid, source-located tests survive.
If full chunk guidance cannot fit, it tries source-located primary/context names, then
primary names only, then no guide. Guidance evidence must occur in the supplied view,
including its exact excerpts. A requirement quotation located only in omitted context
text fails the chunk's scope check. These hints never alter the planned source view.
For PDFs longer than ten pages, OpenAI, Azure OpenAI, Sail and Fireworks extraction uses the configured
long-document wave width (default four, maximum four); fitting short analysis stays serial.
Every page is covered, and every request is checked before inference. There are at most
eight extraction chunks plus one optional whole-source inventory call. All chunks must
succeed before replacing a saved extraction; failed attempts retain their artifacts.
Matching keeps its 120,000-character request guard and all candidate facts. Repeated
lab claim bodies use lossless references with a verified full round trip. The workspace
allows up to sixteen matching batches for PDFs longer than ten pages; other inputs keep
the eight-batch cap. All batches are preflighted before any matching request is sent.
An indivisible page/shared-context block or a plan exceeding the call budget fails
without silently truncating source. Legacy focused extraction still repeats the full
source. See [PDF input and OCR](architecture/pdf-input.md) for scanned documents. Consult the
[inference policy](architecture/inference_policy.md) for settings, validation,
recovery and shutdown behavior.

## How the comparison works

The shared catalog loads automatically: 99 synthetic test identities, 154 active
methods and a separate searchable index retaining all 32,000 synthetic method-bank
rows. Matching receives bounded, relevant candidates; the bank is not a source of
lab capability or proof that different test methods are interchangeable.

AI extracts atomic requirements with source evidence, preserving parameter identity,
role, stage, operator, values/ranges/tolerances, units, source wording and page. The
source-reading guide is partial, never a hard whitelist or replacement for the PDF.
Older runs can use conservative local parsing; unresolved wording stays available.
Document-verified derived views can exclude an exactly proved foreign-section
inheritance, add a uniquely owned physical table-cell citation, or complete the
three explicit facts in a closed conditioning sentence (duration, temperature and
relative humidity). These steps preserve original records and retain the complete
source/proof actions. Reviewed conflicts, exceptions, ambiguous rows and unproved
quantities remain reviewable; no test-specific value is guessed.
A cached geometric text view can improve legacy PDF reading order without changing
original bytes, saved documents or provider responses. It is not OCR or a guarantee
that every PDF layout is read correctly.

AI matching proposes links to supplied catalog/lab candidates and, where applicable,
wording equivalences. Code validates ownership, source evidence, complete coverage,
units, numeric ranges, stages and context. Decimal arithmetic determines numeric
comparisons; the model does not supply the final numeric verdict. Missing declarations
remain unknown, explicit limitations are gaps, and unfamiliar fields are not certified
from label similarity alone. Sample planning and workflow tasks remain distinct from
capability evidence. AI wording judgments remain fallible and require evaluation.

One narrow comparison proof can reuse a selected capability's unique reviewed CH
exposure mode for its own duration field. It requires the same explicit ISO 6270-2
method, original customer context and matching exposure stage/configuration/sequence.
Only a comparison copy receives the already declared context; durations are unchanged
and remain subject to numeric comparison. A method code alone supplies no setup.

## Stored evidence

Per-lab SQL stores companies, specification families/versions, extraction records,
requirements, atomic claims, lab revisions, comparisons and assessment reviews. Fixed
relationships use relational columns; variable details use JSON. Source files and
artifacts live under the configured workspace root, separated into authenticated
`tenants/<lab_id>/` directories. Lab revisions, model attempts and comparison snapshots
preserve their history. Original responses and raw matching artifacts are available
only to maintainers. See the [storage notes](architecture/structured_archive.md).

The React lab editor imports an existing `lab.json` once into SQL; that file
remains for recovery rather than serving as a second live source. Streamlit retains
older file-based behavior and is not the authenticated hosted interface.
