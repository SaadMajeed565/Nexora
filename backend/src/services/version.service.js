// Module 8 — versions, rollback, and the agent-level logs surface.
//
// The versioning rule lives HERE and nowhere else (the API and rollback
// both go through this module):
//
//   - A version is a SUCCESSFUL build. Failed, queued, and running
//     builds are not versions and never get a number.
//   - Versions are numbered per agent in completion order: the first
//     successful build to finish is v1, the next v2, and so on.
//     Numbers are DERIVED from the Build records at read time — no
//     version field is stored, so builds that predate Module 8 are
//     numbered by the same rule with no migration.
//   - The ACTIVE version is the build the agent's current deployment
//     runs. When nothing is deployed (no deployment record, or the
//     deployment was removed), the active version is the latest
//     successful build.
//   - A deployment with status 'error' runs NOTHING, so its build is
//     NOT active (audit Area 2, F10): the active version falls back
//     to the latest successful build, and the failed deployment's
//     build is exposed separately as the ATTEMPTED build
//     (attemptedBuildId), so the UI can show what was tried without
//     claiming it is live.
//
// Rollback is a re-deploy of an older successful build through the
// Module 6 runtime flow (runtime.deploy with the chosen build — the
// same path POST /deployment { buildId } uses). It never fakes
// success: when Docker is unavailable the runtime records the intent
// on the Deployment (build = target, status 'error', lastError = the
// reason) and this module lets that error propagate; the versions
// list afterwards reports the target as attemptedBuildId, not as
// the active version. Every rollback is also a fresh deploy, so it
// rotates the per-deployment auth token: the rollback API response
// returns the new plaintext token exactly once, like deploy.
const Build = require('../models/Build');
const Deployment = require('../models/Deployment');
const runtime = require('./runtime.service');

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

// When a build completed: its finish time, falling back to creation
// time for records that carry no finish stamp.
function completionTime(build) {
  return build.finishedAt || build.createdAt;
}

// Successful builds of one agent in completion order (oldest first) —
// the order version numbers are handed out in. Ties break by creation
// time, then by id, so the numbering is total and stable.
async function successfulBuilds(agentId) {
  const builds = await Build.find({ agent: agentId, status: 'succeeded' });
  return builds.sort((a, b) => {
    const byCompletion =
      new Date(completionTime(a)) - new Date(completionTime(b));
    if (byCompletion !== 0) return byCompletion;
    const byCreation = new Date(a.createdAt) - new Date(b.createdAt);
    if (byCreation !== 0) return byCreation;
    return String(a._id).localeCompare(String(b._id));
  });
}

// Tools count for one version: the build manifest's tool list when the
// build carries one, else the agent's own tool list.
function toolsCount(agent, build) {
  if (build.manifest && Array.isArray(build.manifest.tools)) {
    return build.manifest.tools.length;
  }
  return (agent.tools || []).length;
}

// The build id of the agent's active version, per the rule above.
// Returns null when the agent has no successful build. A deployment
// with status 'error' is explicitly NOT active (audit Area 2, F10).
async function getActiveBuildId(agent) {
  const builds = await successfulBuilds(agent._id);
  if (!builds.length) return null;
  const deployment = await Deployment.findOne({ agent: agent._id });
  if (
    deployment &&
    deployment.build &&
    deployment.status !== 'removed' &&
    deployment.status !== 'error' &&
    builds.some((b) => String(b._id) === String(deployment.build))
  ) {
    return deployment.build;
  }
  return builds[builds.length - 1]._id;
}

// The build an ERRORED deployment last tried to run, or null when
// there is no errored deployment pointing at a successful build.
// Kept separate from the active build (audit Area 2, F10) so a
// failed deploy/rollback is visible without being claimed live.
async function getAttemptedBuildId(agent) {
  const deployment = await Deployment.findOne({ agent: agent._id });
  if (!deployment || !deployment.build || deployment.status !== 'error') {
    return null;
  }
  const builds = await successfulBuilds(agent._id);
  return builds.some((b) => String(b._id) === String(deployment.build))
    ? deployment.build
    : null;
}

// All versions of an agent, newest version first. Each entry:
// { version, buildId, status, createdAt, finishedAt, active,
//   toolsCount }. The result also carries attemptedBuildId (the
// build an errored deployment tried to run, or null) alongside
// activeBuildId — additive, so existing consumers that read only
// { versions, activeBuildId } are unaffected.
async function listVersions(agent) {
  const builds = await successfulBuilds(agent._id);
  const activeBuildId = await getActiveBuildId(agent);
  const attemptedBuildId = await getAttemptedBuildId(agent);
  const versions = builds.map((build, index) => ({
    version: index + 1,
    buildId: build._id,
    status: build.status,
    createdAt: build.createdAt,
    finishedAt: build.finishedAt || null,
    active:
      activeBuildId !== null &&
      String(build._id) === String(activeBuildId),
    attempted:
      attemptedBuildId !== null &&
      String(build._id) === String(attemptedBuildId),
    toolsCount: toolsCount(agent, build),
  }));
  versions.reverse();
  return { versions, activeBuildId, attemptedBuildId };
}

// Roll back an agent to one of its successful builds: re-deploy that
// build through the Module 6 flow. `deps` is passed straight through
// to runtime.deploy (tests inject a mocked dockerode and a shortened
// readiness poll). Throws 400 for a build that is not a successful
// build of this agent; Docker failures propagate from the runtime with
// the Deployment record attached (err.deployment), exactly like a
// failed deploy.
async function rollback({ agent, build, ownerId }, deps = {}) {
  if (
    !build ||
    String(build.agent) !== String(agent._id) ||
    build.status !== 'succeeded'
  ) {
    throw badRequest('Only a successful build of this agent can be rolled back to.');
  }
  return runtime.deploy({ agent, build, ownerId }, deps);
}

// Build logs for the agent-level logs surface: the agent's builds,
// newest first, each with its stage results and persisted log lines.
async function getBuildLogs(agent, { limit = 20 } = {}) {
  const builds = await Build.find({ agent: agent._id })
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(Number(limit) || 20, 50)));
  return builds.map((build) => ({
    buildId: build._id,
    status: build.status,
    stage: build.stage,
    stages: build.stages,
    log: build.log || [],
    error: build.error,
    createdAt: build.createdAt,
    finishedAt: build.finishedAt || null,
  }));
}

module.exports = {
  listVersions,
  getActiveBuildId,
  getAttemptedBuildId,
  rollback,
  getBuildLogs,
  // internals, exported for tests
  successfulBuilds,
  completionTime,
};
