# Azure handoff: provisioning and acceptance plan

Use this plan with the [self-hosted runbook](self-hosted.md) to provision a new
client-owned installation or restore an authorized backup. The same Docker image
serves React and FastAPI. The local container tests cover MySQL, authentication,
lab isolation and persistence. Azure networking, TLS, file storage and model
access still require acceptance testing in the receiving subscription.

## Choose a hosting path

| Target | How to apply this guide |
| --- | --- |
| Linux VM with Docker | Closest to the tested setup. Use the Docker commands in the self-hosted runbook, a dedicated persistent disk, private MySQL and an HTTPS proxy. |
| App Service for Linux | Use the same image from an approved registry. Configure the correct port, persistent mount, ingress and application settings. Test filesystem behavior before accepting data. |
| Azure Container Apps | Use one active revision and one replica. Configure ingress, managed secrets and persistent storage. Prevent overlapping writers during updates. |

For a first installation with a short timeline, start on a Linux VM if the
receiving team can operate and patch it. For a different Docker host, follow
the [same runbook](self-hosted.md) and replace only the infrastructure choices.

## Ask the client to provide

- An Azure subscription and resource group owned by the client, with a named
  technical contact and agreed region/budget.
- Access for named team members through Azure roles scoped to that resource group,
  or a client operator who can perform the provisioning. Do not share a personal
  Azure password. Confirm any additional permission needed for role assignments.
- The intended Linux container host or server, a private MySQL service, persistent
  application storage, and the final HTTPS hostname. An existing Linux VM behind
  a locally managed reverse proxy is one possible starting point. Managed App
  Service or Container Apps needs its ingress and storage settings verified first.
- A decision about starting fresh or restoring an authorized export. For a
  restore, identify who holds both the SQL and application-file backups, who may
  receive them and where they will be retained.
- An approved model endpoint, credentials if required and document-use
  terms. Hosting access does not include inference credits or model access.

## Current application contract

| Area | Required configuration |
| --- | --- |
| Image | Root Dockerfile; Linux container; pinned source commit and image digest |
| Process | Image default `python -m scione.deployment`; one worker and one replica |
| Network | Container port `8080`, public HTTPS, private database access |
| Public URL | `SCIONE_PUBLIC_URL=https://<client-host>`; correct explicit host/origin allowlists if configured |
| Application storage | Writable persistent workspace, normally `/data`; runtime UID/GID `10001` |
| Database | MySQL-compatible server; central account database plus one `scione_<lab-id>` schema per lab |
| Provisioning | Database principal can create/migrate the intended lab schemas; agree a narrower operator/runtime split before changing privileges |
| Secrets | Server-only environment/secret settings, including database URLs and selected provider key; never image layers or frontend variables |
| Operations | `/api/health` liveness plus authenticated database/file/export checks; backups, storage alerts and a named recovery owner |

The [storage and account inventory](self-hosted.md)
and [storage lifecycle](../architecture/storage_lifecycle.md) describe the data
required for a restore. Account passwords
are stored as hashes; migrate the account database to retain accounts, or explicitly
provision new accounts. Do not copy plaintext trial passwords into this document.

## Linux VM deployment checklist

1. Place the VM and MySQL server on an approved private network. Verify private
   DNS from the container network and restrict MySQL to approved clients. Route
   user traffic through the HTTPS ingress. Keep container port 8080 private.
2. Mount the persistent disk before starting Docker. Use a data volume backed
   by that disk. For a bind mount, create the dedicated directory first and
   replace the data mount in **both** run commands with
   `--mount type=bind,source=/srv/scione/data,target=/data`. Check that the
   disk is mounted at boot before allowing container restarts.
3. Use the root Dockerfile on the target architecture or supply an image for
   that platform from the client registry. Confirm the running image digest.
4. Have the operator prepare the central schema and tenant grants described
   in [Prepare the host](self-hosted.md#1-prepare-the-host). Set `DB_HOST`
   in the example URL to the MySQL server's full certificate hostname.
   Use the [Microsoft TLS connection guide](https://learn.microsoft.com/en-us/azure/mysql/flexible-server/how-to-connect-tls-ssl)
   to obtain the current approved root certificates for the deployment region.
   Assemble the trusted roots as a PEM bundle, mount it read-only, and keep
   `ssl_check_hostname=true`. Plan for [CA rotations](https://learn.microsoft.com/en-us/azure/mysql/security/security-tls).
5. Configure one [model service](../model-configuration.md#select-one-service).
   Hosting the application in Azure places no requirement on the model vendor.
   For an organization-hosted service, verify DNS, network routing and TLS from
   the running container to the approved endpoint. A laptop loopback address
   cannot reach a model from Azure. For [Azure OpenAI](../model-configuration.md#azure-openai),
   obtain the endpoint, deployment name and key from the resource owner. If key
   authentication is disabled, arrange a gateway or identity adapter before rollout.
   Run the [connection checks](../model-configuration.md#verify-the-connection)
   inside the application environment after startup.
6. Follow [initial account creation](self-hosted.md#2-generate-initial-accounts)
   for a **fresh installation only**. For a restore, keep the original central
   lab IDs and corresponding schemas and files. Omit the bootstrap secret.
7. Apply the [runtime settings](self-hosted.md#3-configure-runtime-secrets)
   and the [HTTPS proxy configuration](self-hosted.md#https-ingress).
   Verify the proxy's actual peer IP before trusting forwarded headers.
   Use `SCIONE_TRUSTED_PROXY_IPS` to specify verified addresses or dedicated
   ingress ranges. Do not set Railway-specific variables.
8. Complete the [installation checks](self-hosted.md#4-accept-the-installation)
   and migration sequence below in staging before sharing the URL.

## Managed host differences

- **Storage.** Use an explicit persistent mount. For Linux App Service using
  built-in persistence, enable `WEBSITES_ENABLE_APP_SERVICE_STORAGE=true` and
  set `SCIONE_WORKSPACE_DIR=/home/scione`. For Container Apps, configure a
  [persistent storage mount](https://learn.microsoft.com/en-us/azure/container-apps/storage-mounts).
  Check that the filesystem supports atomic replacement and advisory locking.
  The default startup changes ownership of the workspace root when running as
  root. If the mount rejects `chown`, pre-provision an accessible directory
  and run as UID/GID 10001 where supported. Verify writes to restored files.
  If the host cannot meet these requirements, use a VM with a suitable disk.
- **Port.** Set `PORT=8080` and route ingress to the same container port.
  On [classic App Service](https://learn.microsoft.com/en-us/azure/app-service/configure-custom-container)
  use `WEBSITES_PORT=8080`. On [sidecar-enabled App Service](https://learn.microsoft.com/en-us/azure/app-service/configure-sidecar)
  configure the main container port instead. Leave the image startup command intact.
- **Secrets and ingress.** Supply the same environment names and CA bundle
  through host-managed settings and a readable file mount. Respect the
  platform's secret size limits. Verify the proxy trust boundary and client
  address handling on the chosen host.
- **Availability.** Use one writer. Jobs and admission limits are process-local.
  Stop submissions and let active work finish before replacing a revision.
  Disable scaling to zero and avoid concurrent replicas using the same workspace.

## Migration sequence

1. Freeze an intended release, run local regressions and build the image. Provide
   source, lockfiles, image digest, environment-variable names and operator guides.
2. Provision an isolated Azure staging installation. Verify ingress, TLS, storage
   ownership, migrations and outbound provider access using synthetic data.
3. For staging, provision new accounts and agreed synthetic capabilities.
   Upload a bundled sample PDF. Keep these test records out of production. For a restore, use
   a consistent backup of **all** account/business schemas and their matching
   application workspace. If a source installation is still live, pause writes
   and analysis while taking that backup.
4. Test two independent lab logins, maintainer switching, upload/extract/review,
   capability edit/delete, matching, clarification/history and PDF/JSON download.
   Try one short and one longer text PDF. Restart and verify persistence.
5. Check that unsigned requests and cross-lab file/report requests fail, and that
   public URLs, Secure cookies, CSRF and origin checks work through Azure ingress.
6. Let the client accept the staging copy, switch the hostname, and record the
   deployed image, migration time and recovery instructions. Retain an agreed
   rollback backup; avoid divergent writes to both installations after cutover.

## Acceptance checklist for the receiving team

- Repository and release/image reference, reproducible build and deployment notes.
- A secret-variable inventory, delivered separately through the client's secret
  channel, plus rotation instructions and new owner responsibilities.
- Database and file backups if data retention is approved, with a demonstrated
  restore and a schema/account inventory.
- User guide, known limitations, evaluation artifacts, and release notes separating
  tested local work from actually deployed changes.

No Azure resource, subscription charge, DNS change or trial-data migration is
performed by following this planning document alone.
