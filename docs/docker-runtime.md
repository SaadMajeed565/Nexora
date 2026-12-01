# Nexora Docker Runtime (Module 6)

A built agent (the Module 4/5 pipeline output under
`generated-agents/<slug>/`, which already contains a Dockerfile) can be
deployed from the platform as **one Docker container**: its own host
port, a **512MB memory limit**, and its credentials injected at deploy
time. The agent page shows the deployment's status, its URL when
running, start/stop/restart/undeploy actions, and its logs.

> **Honest deployment note.** Module 6 requires a host with Docker
> running — the daemon is reached through dockerode (the default Unix
> socket, or `DOCKER_HOST` for a TCP/SSH daemon). The environment this
> code was built and verified in has **no Docker at all**, so every
> behaviour is verified against a **mocked dockerode** in
> `nexora-test/e2e-module6.js` (recorded calls: image build arguments,
> create options, lifecycle, logs) plus the real server exercising the
> daemon-down path. Real container runs happen on the user's own
> server, where Docker exists. Nothing in Module 6 was verified
> against a live daemon.

## Pieces

- `backend/src/models/Deployment.js` — one record per agent (unique
  index on `agent`): `agent`, `build`, `owner`, `containerId`,
  `imageTag`, `hostPort`, `status`
  (`building` / `starting` / `running` / `stopped` / `error` /
  `removed`), `lastError`, timestamps.
- `backend/src/services/runtime.service.js` — all Docker work, via
  dockerode. Every operation accepts an optional `deps`
  (`{ docker, healthCheck, pollIntervalMs, pollTimeoutMs, sleep }`) so
  tests can inject a mock and shorten the readiness poll. Module 8
  reuses `syncStatus` and `getLogs` from here.
- `backend/src/controllers/deployment.controller.js` +
  `backend/src/routes/deployment.routes.js` — the authenticated,
  owner-scoped API, mounted at `/api` like the build routes.
- `frontend/src/components/DeploymentPanel.jsx` +
  `frontend/src/services/deployment.service.js` — the deployment
  section on the agent page, next to the build panel.

## API

All routes require auth and are scoped to the agent's owner. Another
user's agent (or a prebuilt library agent) is a 404 — deployments are
invisible to everyone but their owner.

| Route | What it does |
| --- | --- |
| `POST /api/agents/:agentId/deployment` | Deploy the latest successful build, or `{ buildId }` for a specific one. 201 with the deployment. |
| `GET /api/agents/:agentId/deployment` | The deployment (or `null`), status synced against the container's real state. |
| `POST /api/agents/:agentId/deployment/start` | Start the container and wait for readiness. |
| `POST /api/agents/:agentId/deployment/stop` | Stop the container. |
| `POST /api/agents/:agentId/deployment/restart` | Restart the container and wait for readiness. |
| `DELETE /api/agents/:agentId/deployment` | Undeploy: remove the container, free the port. The record stays, status `removed`. |
| `GET /api/agents/:agentId/deployment/logs?tail=200` | Plain-text container logs (tail-capped, length-capped). |

Errors from the runtime carry an HTTP status and, once a Deployment
record exists, the record itself: the response is
`{ error, deployment }`, so the UI can render status `error` with the
recorded `lastError` instead of a bare failure.

## Deploy flow

1. **Replace.** One live deployment per agent: if the record already
   has a container, it is stopped and removed first.
2. **Build.** The image is built from the generated project folder
   (the build's `outputPath`) and tagged per agent + build:
   `nexora/<slug>:<buildId>`. A build error inside the stream fails
   the deploy with the builder's message.
3. **Create.** The container is created with:
   - `HostConfig.Memory = 512 * 1024 * 1024` — the locked 512MB limit.
     (The generated image also sets `NODE_OPTIONS=--max-old-space-size=448`
     so Node stays inside it.)
   - The generated server's port (from the build manifest /
     `agent.config.json`) published to the allocated host port.
   - `Env` — see env injection below.
   - Name `nexora-<slug>`.
4. **Start + readiness.** After start, the runtime polls
   `GET http://127.0.0.1:<hostPort>/healthz` — the generated server's
   health endpoint — every 500ms for up to 30s. Only a healthy answer
   marks the deployment `running`; a timeout marks it `error` with the
   reason recorded (the container is left in place so its logs can be
   read).

Status is also synced lazily: `GET` on the deployment inspects the
container and corrects the record (running ↔ stopped; a container
that vanished outside Nexora becomes `removed` with the reason in
`lastError`). An unreachable daemon during a sync leaves the record
untouched.

## Port pool

Host ports are allocated from a persisted pool starting at **41000**:
the lowest port not held by any Deployment record wins. The port is
stored on the record, so container restarts and re-deploys of the same
agent keep the same port (and the same URL). Undeploy frees the port
for the next deployment.

## Env injection rules

Credentials exist **only** in the Docker create options (`Env`) at
deploy time:

- They are **never written into the generated project folder** (no
  `.env` file is created or modified), **never baked into the image**,
  and **never logged**.
- `PORT` — the container port the generated server listens on.
- The operator's model key: `GEMINI_API_KEY` (and `GEMINI_MODEL` when
  set) from the Nexora backend's own environment — the same vars the
  generated runtime's `src/model.js` reads. Without a key the agent
  still runs, in the runtime's talk-only mode.
- The agent **owner's vault credentials** (`vault.service`
  `getCredentialsByToolkit`, decrypted at deploy time), for the
  toolkits the deployed build actually uses (from the build manifest),
  flattened with the exact names the generated `src/credentials.js`
  reads: `NEXORA_CRED_<TOOLKIT>_<FIELD>` via `credEnvName` in
  `pipeline/assembly.js` (e.g. Slack's `botToken` →
  `NEXORA_CRED_SLACK_BOT_TOKEN`; dotted fields like the email
  toolkit's `smtp.host` → `NEXORA_CRED_EMAIL_SMTP_HOST`). Fields the
  owner never connected are simply absent, and the generated runtime
  treats that toolkit as not configured — the same degradation rule as
  everywhere else in Nexora.

One consequence to know: because credentials are injected at create
time, **rotating a vault credential takes effect on the next deploy
(or undeploy + deploy)** — a running container keeps the env it was
created with, like any Docker container.

## When Docker is not there

dockerode is required lazily, on first use — the Nexora server boots
and serves everything else with no Docker present. A deploy (or
start/stop/restart/logs call) against an unreachable daemon fails
cleanly: the Deployment is recorded with status `error` and the reason
in `lastError` ("Docker is not available on this server (…)"), and the
API answers **503** with `{ error, deployment }`. Undeploying a failed
deployment (no container) works without Docker. Nothing crashes, and
nothing pretends a container exists.

## Verification

`nexora-test/e2e-module6.js` — 31 checks, all against the mocked
dockerode described above: image built from the agent folder with the
expected tag; create options carrying the 512MB limit and the pooled
port binding; env containing the model key and the vault credentials
while **no file in the generated folder contains those values**; two
agents on different ports; re-deploy replacing the old container and
keeping the port; stop/start/restart/logs/status-sync calling through;
undeploy freeing the port; readiness timeout and daemon-down both
recorded as `error` with the reason; and over HTTP — 401
unauthenticated, 404 for another user, 503 with the deployment
attached when the daemon is down.
