# Nexora Versions, Logs & Rollback (Module 8)

Every successful build of an agent is a **version** of that agent, and
any earlier version can be **rolled back to** — the agent's deployment
is re-pointed at that build and redeployed. One logs surface per agent
shows both the build history (stage results + log lines) and the
running container's logs.

> **Honest verification note.** This environment has **no Docker**,
> so — exactly like Module 6 — every behaviour is verified against a
> **mocked dockerode** in `nexora-test/e2e-module8.js` (the fake
> records the image builds, so a rollback provably rebuilds the target
> version's image tag) plus the real server exercising the
> daemon-down path over HTTP. Real container runs happen on the
> user's own server, where Docker exists. Nothing in Module 8 was
> verified against a live daemon.

## Pieces

- `backend/src/services/version.service.js` — the single home of the
  versioning rule (below), rollback, and build-log reads. The API and
  rollback both go through it, so the rule cannot drift.
- `backend/src/controllers/version.controller.js` +
  `backend/src/routes/version.routes.js` — the authenticated,
  owner-scoped API, mounted at `/api` like the build and deployment
  routes. A missing, prebuilt, or foreign agent is the same 404.
- `frontend/src/components/VersionsPanel.jsx` +
  `frontend/src/services/version.service.js` — the versions section on
  the agent page, next to the build and deployment panels: the version
  list with its active badge and rollback buttons, and the logs
  viewers.

## The versioning rule

- A version is a **successful build**. Failed, queued, and running
  builds are not versions and never receive a number.
- Versions are numbered **per agent in completion order**: the first
  successful build to finish is `v1`, the next `v2`, and so on.
  Completion is the build's `finishedAt` (falling back to `createdAt`
  for records without a finish stamp); ties break by creation time,
  then id, so the numbering is total and stable.
- Numbers are **derived from the Build records at read time** — no
  version field is stored on any record. Builds that predate Module 8
  are numbered by the same rule with no migration, and a build that
  later changes state simply takes its place in (or drops out of) the
  sequence.
- The **active version** is the build the agent's current deployment
  runs (`Deployment.build`), except that a deployment with status
  `removed` counts as nothing deployed. When nothing is deployed, the
  active version is the **latest successful build**.

Each version is reported as
`{ version, buildId, status, createdAt, finishedAt, active, toolsCount }`,
where `toolsCount` is the build manifest's tool count when the build
carries a manifest, else the agent's own tool count.

## Rollback

`POST /api/agents/:agentId/rollback { buildId }`

- The target must be a **successful build of the same agent** owned by
  the caller. A build id that does not resolve to one of the agent's
  own builds is a **404**; one of the agent's builds that did not
  succeed is a **400**; a missing `buildId` is a **400**.
- With Docker available, rollback is the Module 6 deploy flow with
  that build (the same path as `POST /deployment { buildId }`): the
  old container is replaced, the target build's image
  (`nexora/<slug>:<buildId>`) is rebuilt from its generated folder,
  and the new container is started on the deployment's existing host
  port. Afterwards the versions list marks the target active, because
  the deployment now runs it.
- **Without Docker**, rollback does not fake success. The runtime
  records the intent on the Deployment — `build` points at the target,
  `status` is `error`, `lastError` carries the reason — and the API
  answers **503** with that deployment attached, exactly like a failed
  deploy. The versions list still marks the target active (the
  deployment points at it), with the deployment's error state showing
  why it is not actually running. Starting the deployment later (once
  Docker exists) brings that same build up.

## The logs surface

`GET /api/agents/:agentId/logs?source=build|runtime&tail=200` — one
endpoint, two explicit sources:

- **`source=build`** (the default): the agent's builds, newest first
  (up to 20), each as
  `{ buildId, status, stage, stages, log, error, createdAt, finishedAt }`
  — the stage results and the log lines persisted on the Build record
  by the pipeline. This is also what the Versions panel's build-log
  viewer renders.
- **`source=runtime`**: the deployment container's logs as plain text,
  via Module 6's `runtime.service.getLogs` (multiplexed Docker frames
  unwrapped, tail-capped: `tail` defaults to 200, clamped to
  1–2000 lines, output capped at 100KB). With no deployment it is a
  **404**; with a deployment that has no container (e.g. after a
  daemon-down deploy) it is a clean **400**; with the daemon down it
  is a **503**, all in the failed-deploy response shape.

An unknown `source` is a 400. Both sources are owner-scoped: another
user's agent is a 404 for logs, versions, and rollback alike.

## API summary

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/agents/:agentId/versions` | `{ versions, activeBuildId }`, newest version first |
| POST | `/api/agents/:agentId/rollback` `{ buildId }` | `201 { deployment, versions, activeBuildId }`; 400 failed/missing target; 404 foreign build or agent; 503 Docker unavailable (deployment attached) |
| GET | `/api/agents/:agentId/logs?source=build` | `{ source: 'build', builds: [...] }` |
| GET | `/api/agents/:agentId/logs?source=runtime&tail=200` | `{ source: 'runtime', logs, tail }`; 404 no deployment; 400 no container |

All three require authentication (`401` without a token).

## Verification

`nexora-test/e2e-module8.js` — 38 checks: version derivation (v1/v2,
failed build excluded, completion-order numbering), the deployment
pinning the active version, rollback re-deploying the target's image
tag (asserted from the fake docker's recorded builds), rejection of
failed/foreign rollback targets, the daemon-down rollback recording
target + `error` + reason while still marking the target active,
build logs returning persisted lines, runtime logs passing through
with `tail` honored, and the full HTTP surface (401/404/400/503
shapes). Regression suites stay green: e2e-module4 (31),
e2e-module6 (43), e2e-tools (2130 mocked contract tests), e2e-vault (48); the frontend
production build passes.
