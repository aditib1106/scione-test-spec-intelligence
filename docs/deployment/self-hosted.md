# Self-hosted installation

The [deployment overview](../guides/SciOne_Deployment_Overview.pdf) summarizes
this runbook for the receiving operator. Start from the root of an extracted
source archive or a checkout of the approved revision.

This runbook covers an authenticated installation on a Linux Docker host. Use the
[Azure plan](azure-handoff.md) for Azure-specific decisions or the
[Railway guide](railway.md) for Railway-managed services. The code and reference
data travel with the release. Credentials and customer records belong to the
installation.

## 1. Prepare the host

| Resource | What to provision |
| --- | --- |
| Application | One container, one Uvicorn worker, internal port 8080. The image includes the React build and FastAPI. |
| Access | An HTTPS hostname and reverse proxy serving the app and `/api` at the same origin. Allow multipart uploads up to 25 MB plus form overhead. |
| Database | A private MySQL server, an empty central account database and a principal able to create and migrate the lab schemas. Use a database address reachable **from the container**. |
| Files | A persistent filesystem at `/data` with writable files for UID/GID 10001, atomic renames and advisory locking. |
| Inference | An approved model service reachable from the app container. Confirm permission to process document content and lab data there. Keep any required credentials on the server. |

The app keeps accounts and sessions in the central database. It provisions a separate
`scione_<lab-id>` schema for each lab and stores PDFs and run artifacts under
`/data/tenants/<lab-id>`. A lab ID is an internal identifier. Preserve those IDs
during recovery. The default Compose file provisions only a local development database.

Have the database operator create an empty central database such as
`scione_accounts` with `utf8mb4` and a dedicated application principal.
Bootstrap connects to the same server without selecting a schema, creates
`scione_<32 hex digits>` databases and migrates them. This process uses the
same principal as the application. Grants confined to the central database
will fail. Scope database creation, schema migrations (including tables,
indexes and foreign keys) and read/write privileges to the intended databases.
Check [MySQL privileges](https://dev.mysql.com/doc/refman/8.4/en/privileges-provided.html)
with the database operator. If the host prohibits tenant database creation,
resolve provisioning with the operator before onboarding labs.

Use a clean checkout. Record its commit and the resulting image ID. The build needs
access to the pinned dependencies and base images. Use a distinct image tag for
each release.

```sh
docker build -t scione-workspace:pilot .
docker image inspect scione-workspace:pilot --format '{{.Id}}'
docker volume create scione-workspace-data
```

## 2. Generate initial accounts

On a trusted setup machine with Python 3.11+ and uv, run from a clean checkout.
For a new organization, replace the example lab name before running the command.

```sh
uv run --locked python scripts/prepare_deployment.py --accounts-only --lab-name "Example Materials Lab"
```

The command creates `local_data/deployment/private/organization/account-credentials.json`
with a maintainer (`admin`) and a lab user (`reviewer`) in the same lab. Each gets
a different generated password. The specification library and capability list
start empty. The shared reference catalog includes synthetic entries. Review
them with the lab before operational use. A catalog entry never establishes
that the lab offers a test.

Use a fresh checkout for each independent installation. Repeating the command
for the same lab reuses its file. Changing a lab name in the command cannot
rename an existing account or workspace. Use `scione accounts --help` for
ongoing account administration.

**Optional multi-lab trial.** For an isolated demonstration run
`uv run --locked python scripts/prepare_deployment.py --accounts-only` without
a lab name. It writes a separate file under
`local_data/deployment/private/self-hosted/account-credentials.json`. It creates
`admin` and `lab1` through `lab4` across four labs, each with 70 synthetic
capabilities. For this trial only, substitute that file in the first launch
command below. Use separate storage for demonstration and operational data.

Provide the entire JSON array as the initial `SCIONE_BOOTSTRAP_ACCOUNTS` secret.
Distribute only each recipient's assigned login through a private channel. Keep
maintainer credentials with the operator. The initial file is a provisioning
record. Password changes on the server do not update it.

## 3. Configure runtime secrets

Use the host's secret manager or a private Docker environment file outside the
repository. For the commands below, prepare `/etc/scione/runtime.env` on the host,
readable only by the operator. Replace the example values. Use single-line
`NAME=value` entries without shell quotes. Keep secrets out of image layers, Git,
shell history and diagnostic output.

```dotenv
SCIONE_ENVIRONMENT=production
SCIONE_AUTH_ENABLED=true
SCIONE_PUBLIC_URL=https://lab.example.org
SCIONE_WORKSPACE_DIR=/data
SCIONE_DATABASE_URL=mysql+pymysql://USER:PASSWORD@DB_HOST:3306/scione_accounts?ssl_ca=/etc/scione/mysql-ca.pem&ssl_check_hostname=true
PORT=8080
SCIONE_SINGLE_ATTEMPT_MODE=true
# Append one model service profile from the model configuration guide.
```

Use the exact public HTTPS origin with no path. URL-encode special characters in
the database credentials. Replace `DB_HOST` with the private DNS name covered
by the server certificate. Require encrypted connections on the database server.
Save the approved PEM root CA bundle at `/etc/scione/mysql-ca.pem` on the host.
The app user (UID 10001) must be able to read the mounted file. The same TLS
settings apply to tenant connections. Use a dedicated data volume per installation.
Do not put the bootstrap JSON in `runtime.env`.

When using a reverse proxy, set `SCIONE_TRUSTED_PROXY_IPS` in `runtime.env`
to the verified address of the proxy as seen by the container. See
[HTTPS ingress](#https-ingress) before exposing the service.

**Before starting the container**, append one [model service profile](../model-configuration.md#select-one-service)
to the same environment file. Set `MODEL_PROVIDER` explicitly to enable inference.
For a [local model server or gateway](../model-configuration.md#local-models-and-gateways),
check the address from the container's network. If the service needs a private CA
file or a dedicated Docker network, include its mount or network option in
both the initial and subsequent run commands. The image contains no model weights.

For the first start only, pass the private JSON through the secret manager.
For a local Docker engine on the setup machine, the following example reads it
into an environment variable and passes its name to Docker. Run it in a shell
with command tracing disabled.

```sh
SCIONE_BOOTSTRAP_ACCOUNTS="$(tr -d '\n' < local_data/deployment/private/organization/account-credentials.json)"
: "${SCIONE_BOOTSTRAP_ACCOUNTS:?Missing initial accounts}"
export SCIONE_BOOTSTRAP_ACCOUNTS
docker run -d --name scione-app \
  --env-file /etc/scione/runtime.env --env SCIONE_BOOTSTRAP_ACCOUNTS \
  --mount type=bind,source=/etc/scione/mysql-ca.pem,target=/etc/scione/mysql-ca.pem,readonly \
  --mount source=scione-workspace-data,target=/data \
  -p 127.0.0.1:8080:8080 scione-workspace:pilot
unset SCIONE_BOOTSTRAP_ACCOUNTS
```

The default startup command prepares the mount, drops privileges, applies additive
migrations, provisions missing accounts and then starts the web process. Check
`docker logs --tail 30 scione-app` for successful startup, then run
`docker exec scione-app scione accounts list`. Confirm the expected accounts
before continuing. If startup fails, inspect the logs and correct the configuration.
Keep the original data volume and all schemas. Once successful,
remove the bootstrap secret from the host's service configuration and **recreate**
the container with the same database and volume. For the fresh Docker example,
before accepting user traffic:

```sh
docker stop scione-app
docker rm scione-app
docker run -d --name scione-app --restart unless-stopped \
  --env-file /etc/scione/runtime.env \
  --mount type=bind,source=/etc/scione/mysql-ca.pem,target=/etc/scione/mysql-ca.pem,readonly \
  --mount source=scione-workspace-data,target=/data \
  -p 127.0.0.1:8080:8080 scione-workspace:pilot
```

### HTTPS ingress

For the Docker commands above, route HTTPS through a reverse proxy on the host
to `127.0.0.1:8080`. Restrict direct container access. The default trusted
proxy on a self-hosted server is `127.0.0.1`. A Docker bridge can present a
different peer. With access restricted to the proxy, request `/api/health`
and compare the application access log with the proxy's actual address.
If necessary, configure the exact trusted peer or a comma-separated list of
dedicated ingress IPs or CIDRs in `SCIONE_TRUSTED_PROXY_IPS`, then recreate
the container. Never trust a network shared with untrusted clients.
See [Uvicorn's proxy settings](https://www.uvicorn.org/settings/).

For example, inside an existing [NGINX](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)
HTTPS virtual host that receives user traffic directly, use a single upstream
for both the UI and API. Overwrite any incoming proxy headers.

```nginx
location / {
    client_max_body_size 27m;
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

For a load balancer in front of NGINX, establish the trusted client address
at the edge first. Test two different client addresses in the application
logs. Incorrect forwarding can cause unrelated users to share a login rate limit.

### Troubleshooting first startup

| Symptom | Check first |
| --- | --- |
| Startup stops during account migrations | Check private DNS, the CA mount, credentials, tenant schema grants and the initial maintainer account. |
| Startup stops during storage preparation | Use a dedicated, writable directory. Check the mount path and UID/GID 10001 for restored files. |
| Health succeeds but login fails | Verify HTTPS, the public origin and host header, then check the account list. |
| An upload fails before reaching the app | Check the ingress request size limit and form overhead. The application accepts PDFs up to 25 MB. |
| Login works but analysis fails | Check the selected model, provider permissions, quota and outbound network access. Review the saved attempt before retrying. |

## 4. Accept the installation

Run `docker exec --user 10001:10001 scione-app scione check-provider` after the final restart.
The offline check requires no database access or model calls. Follow the
[connection checks](../model-configuration.md#verify-the-connection) for the optional
billable probe. Use authorized synthetic inputs for the following checks.

1. Check `/api/health` over HTTPS, then sign in as a lab. This second check tests
   the database, cookie and origin configuration. For a new organization, expect
   an empty list. In staging, add a known capability with a method, conditions and
   reporting limits before evaluating matching. Skip this step in a pre-seeded trial.
2. Upload [CSP-EN-301](../samples/CSP-EN-301_demo_spec.pdf). Choose **Analyze PDF**,
   check a highlighted passage, then **Generate report**. These two actions can
   incur model charges. Check a finding, open **Open issues** and download the PDF.
3. Reload the page. Confirm that the report reopens. Use a separate browser profile
   for another lab and verify that the first lab's upload is absent. The two
   accounts in the single-lab setup intentionally share data. Test isolation with
   a separately provisioned lab or the multi-lab trial.
4. Wait for running jobs to finish. Restart with the same data mount and MySQL
   databases. Verify the first lab's upload, review records and report again.
5. Record the tested commit, image, URL, provider/model, storage locations and
   support contact. Keep secrets in the client's credential store.

For an external demonstration, prepare the sample in the exact lab the presenter
will use. A fresh account in another lab has its own library.

## 5. Operate and recover

- Use **Monitoring** as a maintainer for job completion, elapsed time and report
  coverage. Monitor both database disk and file storage separately. Check available
  space and request failures before a client trial.
- Run `docker exec scione-app scione accounts --help` for account management.
  Password resets revoke existing sessions. Protect the generated credentials file.
- Before upgrading, stop new submissions, let active jobs finish and pause writes.
  Take a coordinated backup of the central database, all lab schemas and the
  matching data volume. Retain the previous image. See the [storage lifecycle](../architecture/storage_lifecycle.md).
- Restore into an isolated installation first. Verify lab identities, a source PDF,
  reviews and a saved export. If rollback requires an earlier schema, restore the
  matching databases and files as a set. Avoid running two writers against shared storage.
- Running jobs live in one process. After an interruption, inspect the saved result
  and current job state before retrying. A retry may incur a second provider charge.
