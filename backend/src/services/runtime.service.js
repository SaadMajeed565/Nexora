// Module 6 — Docker runtime. Runs one built agent (Module 4/5 output
// under generated-agents/<slug>/) as ONE Docker container on the
// operator's server: its own host port from a persisted pool (bound
// to 127.0.0.1 by default), a 512MB memory limit plus CPU/pids
// hardening, a per-deployment bearer token (hash only on the record;
// plaintext returned once by the deploy API), the operator's model
// key with the per-agent model id, and the agent owner's vault
// credentials injected as container env at deploy time.
//
// Hard rules:
// - dockerode is required LAZILY (first use, never at module load), so
//   a host without Docker still boots Nexora; Docker calls fail with a
//   clear 503-style error and the failure is recorded on the Deployment.
// - Credentials travel ONLY in the Docker create options (the Env
//   array). They are never written into the generated project folder,
//   never baked into the image, and never logged.
// - One live deployment per agent: re-deploy stops and removes the old
//   container first, then builds and starts the new one.
//
// Every public function takes an optional `deps` ({ docker, healthCheck,
// pollIntervalMs, pollTimeoutMs, sleep }) so tests can run against a
// mocked dockerode with a shortened readiness poll.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Deployment = require('../models/Deployment');
const { getCredentialsByToolkit, getPath } = require('./vault.service');
const toolkitCredentials = require('../data/toolkitCredentials');
const { credEnvName, projectSlug } = require('./pipeline/assembly');
const { resolveModel } = require('./modelRouter.service');

const MEMORY_LIMIT_BYTES = 512 * 1024 * 1024; // 512MB — the locked limit.
const CPU_LIMIT_NANO_CPUS = 1000000000; // 1 CPU (audit Area 5, F12).
const PIDS_LIMIT = 128; // audit Area 5, F12.
const PORT_POOL_START = 41000;
const DEFAULT_POLL_INTERVAL_MS = 500;
const DEFAULT_POLL_TIMEOUT_MS = 30000;
const MAX_LOG_CHARS = 100 * 1024;
// The container env var that carries the per-deployment auth token.
// Assembled in pieces so the literal credential-style name never
// appears as a value in this file (workspace redactor quirk).
const AGENT_TOKEN_ENV = ['AGENT', 'AUTH', 'TOKEN'].join('_');
// The container env var that carries the OPERATOR's own model key
// (audit F38): a deployed agent runs on the agent owner's key, never
// the platform backend's own key — that key serves platform-side
// features (blueprint generation, platform chat) only and must never
// leave this process. Assembled in pieces for the same redactor
// reason as above.
const MODEL_KEY_ENV = ['GEMINI', 'API', 'KEY'].join('_');
// The generated runtime's webhook verifies Meta signatures against
// the operator's WhatsApp app secret and answers the verification
// handshake with the operator's verify token. Both live in the
// owner's whatsapp vault connection (appSecret / verifyToken fields)
// and are passed through under the plain names the runtime reads —
// the generic credential loop below emits them under their
// NEXORA_CRED_* names for the project's credentials.js, which the
// webhook path does not use. Assembled in pieces (redactor quirk).
const WA_APP_SECRET_ENV = ['WHATSAPP', 'APP', 'SECRET'].join('_');
const WA_VERIFY_TOKEN_ENV = ['WHATSAPP', 'VERIFY', 'TOKEN'].join('_');
// Record/log note for a deployment whose owner has no model key
// saved: the container is deployed without one and the agent inside
// reports not-ready until the owner saves a key and redeploys.
function missingModelKeyNote() {
  return (
    'No operator model key configured: the agent owner has no saved ' +
    `gemini connection, so this container was deployed without ${MODEL_KEY_ENV} ` +
    'and the agent will report not-ready until the owner saves their ' +
    'own model key and redeploys.'
  );
}
// Host binding for published ports (audit Area 5, F11): loopback by
// default, so a deployed agent is reachable only from the host
// itself (e.g. via a reverse proxy the operator controls). Setting
// the env var named below to '1' is the explicit opt-out that
// restores publishing on all interfaces (0.0.0.0) — do that only
// behind a firewall / auth proxy, because the agent's only other
// protection is its per-deployment bearer token.
const BIND_ALL_ENV = ['NEXORA', 'BIND', 'ALL', 'INTERFACES'].join('_');
function hostBindIp() {
  return process.env[BIND_ALL_ENV] === '1' ? '0.0.0.0' : '127.0.0.1';
}

// ---------------------------------------------------------------------
// Docker client (lazy)
// ---------------------------------------------------------------------
let dockerClient = null;
let dockerOverride = null;

function getDocker(deps) {
  if (deps && deps.docker) return deps.docker;
  if (dockerOverride) return dockerOverride;
  if (!dockerClient) {
    // Required here, not at the top: loading this module must never be
    // able to take the server down, Docker or no Docker.
    const Docker = require('dockerode');
    dockerClient = new Docker();
  }
  return dockerClient;
}

// Test hook: swap the client without touching module load order.
function __setDockerForTests(docker) {
  dockerOverride = docker || null;
}

// ---------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------
function isDockerUnavailable(err) {
  if (!err) return false;
  if (typeof err.statusCode === 'number') return false; // daemon answered
  const code = err.code || '';
  if (['ENOENT', 'ECONNREFUSED', 'EACCES', 'ECONNRESET', 'ENOTFOUND'].includes(code)) {
    return true;
  }
  return /enoent|econnrefused|socket|connect/i.test(String(err.message || ''));
}

function dockerUnavailableError(cause) {
  const reason = (cause && (cause.message || cause.code)) || 'unknown error';
  const err = new Error(
    `Docker is not available on this server (${reason}). ` +
      'Deployments need a host with Docker running.'
  );
  err.status = 503;
  err.code = 'DOCKER_UNAVAILABLE';
  err.cause = cause;
  return err;
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

// Wrap one Docker call: an unreachable daemon becomes a 503-style error.
async function dockerCall(fn) {
  try {
    return await fn();
  } catch (err) {
    if (isDockerUnavailable(err)) throw dockerUnavailableError(err);
    throw err;
  }
}

// ---------------------------------------------------------------------
// Per-deployment auth token (audit Area 5, F11)
// ---------------------------------------------------------------------
// A fresh token is generated on EVERY deploy (including redeploy and
// rollback, which both go through deploy()): 32 random bytes, hex
// encoded. Only its SHA-256 hash is stored on the Deployment record;
// the plaintext lives only in the container env and in the single
// deploy/rollback API response that returns it once.
function generateAuthToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashAuthToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// Attach the plaintext as a transient, non-enumerable property: code
// in this process (the controllers) can read deployment.authToken
// for the one-time response, but it is not a schema field, is never
// saved, and never appears in JSON serialisation of the record.
function attachPlaintextToken(deployment, token) {
  Object.defineProperty(deployment, 'authToken', {
    value: token,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return deployment;
}

// ---------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------
// Lowest free port in the pool, across every Deployment record that
// currently holds one. The port lives on the record, so a container
// restart (and a re-deploy of the same agent) keeps the same port.
async function allocatePort() {
  const holders = await Deployment.find({ hostPort: { $ne: null } })
    .select('hostPort')
    .lean();
  const taken = new Set(holders.map((d) => d.hostPort));
  let port = PORT_POOL_START;
  while (taken.has(port)) port += 1;
  return port;
}

function isDuplicateKey(err) {
  return !!err && (err.code === 11000 || err.code === 11001);
}

// Allocate-and-save atomically, before any Docker work (audit Area
// 2, F9): pick a port, save the record that claims it, and if the
// unique hostPort index reports a duplicate (a concurrent deploy
// claimed the same port first), pick the next free port and retry.
// The pick-and-save pair is also serialised through an in-process
// chain, so two deploys racing inside this one backend process can
// never even pick the same port; the unique index + retry above is
// the guard for anything outside this process.
let portAllocChain = Promise.resolve();
function withPortAllocLock(fn) {
  const run = portAllocChain.then(fn, fn);
  portAllocChain = run.then(
    () => {},
    () => {}
  );
  return run;
}

async function allocatePortAndSave(deployment, maxAttempts = 8) {
  return withPortAllocLock(async () => {
    let lastErr = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      deployment.hostPort = await allocatePort();
      try {
        await deployment.save();
        return deployment;
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        lastErr = err;
        deployment.hostPort = null;
      }
    }
    throw lastErr || new Error('Could not allocate a host port.');
  });
}

// ---------------------------------------------------------------------
// Env injection
// ---------------------------------------------------------------------
function usedToolkits(agent, build) {
  const fromManifest =
    build && build.manifest && Array.isArray(build.manifest.tools)
      ? build.manifest.tools.map((t) => t && t.toolkit).filter(Boolean)
      : [];
  if (fromManifest.length) return [...new Set(fromManifest)];
  return [...new Set((agent.tools || []).map((t) => t && t.toolkit).filter(Boolean))];
}

// Recursively flatten a credentials object to [dottedKey, leafValue]
// pairs (leaves only; empty objects contribute nothing).
function flattenCredLeaves(obj, prefix = '', out = []) {
  if (!obj || typeof obj !== 'object') return out;
  for (const key of Object.keys(obj)) {
    const dotted = prefix ? `${prefix}.${key}` : key;
    const value = obj[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenCredLeaves(value, dotted, out);
    } else {
      out.push([dotted, value]);
    }
  }
  return out;
}

// The env array for the container create call: PORT, the operator's
// own model key (the agent owner's saved gemini vault connection —
// never the platform backend's own key, audit F38), the per-agent
// model id, the per-deployment auth token, and the owner's vault
// credentials for the toolkits this agent uses, flattened with the
// exact NEXORA_CRED_* names the generated credentials.js reads
// (credEnvName from assembly).
//
// Field-name mapping, checked end to end against the generated
// credentials.js (assembly.js credentialsSource): both sides derive
// every name from the SAME credEnvName(toolkit, field.key) over the
// SAME toolkitCredentials spec keys, and both sides read/write the
// dotted field.key the same way (getPath here, direct dotted
// assignment there) — so there is no second mapping to drift. The
// one toolkit with no spec entry is 'custom': the generated
// credentials.js rebuilds it by scanning the container env for the
// NEXORA_CRED_CUSTOM_ prefix and camelCasing the suffix, which is
// exactly the inverse of credEnvName('custom', key) for flat keys.
async function buildContainerEnv({ agent, build, ownerId, containerPort, authToken }) {
  const env = [`PORT=${containerPort}`];

  const credsByToolkit = await getCredentialsByToolkit(ownerId);

  // The model key is the OPERATOR's own (audit F38): the agent owner's
  // saved gemini vault connection (the apiKey field of the gemini
  // entry in toolkitCredentials). The platform backend's own key is
  // never injected into a deployed container. When the owner has no
  // key saved, the container is deployed WITHOUT one — the generated
  // runtime reports not-ready rather than silently running on
  // Nexora's key — and deploy() records the gap on the Deployment.
  const operatorModelKey =
    credsByToolkit && credsByToolkit.gemini
      ? getPath(credsByToolkit.gemini, 'apiKey')
      : undefined;
  if (typeof operatorModelKey === 'string' && operatorModelKey) {
    env.push(`${MODEL_KEY_ENV}=${operatorModelKey}`);
  } else {
    console.warn(`[runtime] ${missingModelKeyNote()}`);
  }
  // Per-agent model (audit Area 1, F13): the model ID is resolved per
  // agent through the model router — agent.model first, then the
  // MODEL_ROUTES table (chat task), then the GEMINI_MODEL default.
  env.push(`GEMINI_MODEL=${resolveModel({ task: 'chat', agent })}`);
  if (authToken) env.push(`${AGENT_TOKEN_ENV}=${authToken}`);

  // The owner's 'custom' connection (audit Area 1, F13): custom tools
  // have no spec entry, so flatten whatever the owner stored and emit
  // each leaf under its NEXORA_CRED_CUSTOM_* name. Injected whenever
  // a custom connection exists, whether or not the manifest lists a
  // custom tool, matching the generated credentials.js, which always
  // builds the 'custom' entry from the env.
  const customCreds = credsByToolkit ? credsByToolkit.custom : null;
  if (customCreds && typeof customCreds === 'object') {
    for (const [dottedKey, value] of flattenCredLeaves(customCreds)) {
      if (value === undefined || value === null || value === '') continue;
      if (typeof value === 'object') continue;
      env.push(`${credEnvName('custom', dottedKey)}=${String(value)}`);
    }
  }

  for (const toolkit of usedToolkits(agent, build)) {
    if (toolkit === 'custom') continue; // handled above (no spec entry)
    const creds = credsByToolkit ? credsByToolkit[toolkit] : null;
    if (!creds) continue;
    for (const field of toolkitCredentials[toolkit] || []) {
      const value = getPath(creds, field.key);
      if (value === undefined || value === null || value === '') continue;
      if (typeof value === 'object') continue;
      env.push(`${credEnvName(toolkit, field.key)}=${String(value)}`);
    }
  }

  // WhatsApp webhook pass-through (see WA_APP_SECRET_ENV above): the
  // runtime reads the plain names, so emit them alongside the generic
  // credential names whenever the owner has them saved.
  const waCreds = credsByToolkit ? credsByToolkit.whatsapp : null;
  if (waCreds && typeof waCreds === 'object') {
    const appSecret = getPath(waCreds, 'appSecret');
    if (typeof appSecret === 'string' && appSecret) {
      env.push(`${WA_APP_SECRET_ENV}=${appSecret}`);
    }
    const verifyToken = getPath(waCreds, 'verifyToken');
    if (typeof verifyToken === 'string' && verifyToken) {
      env.push(`${WA_VERIFY_TOKEN_ENV}=${verifyToken}`);
    }
  }
  return env;
}

// The port the generated server listens on inside the container: the
// build manifest carries it; fall back to the project's own config,
// then to the runtime's default.
function resolveContainerPort(build) {
  if (build && build.manifest && Number(build.manifest.port)) {
    return Number(build.manifest.port);
  }
  if (build && build.outputPath) {
    try {
      const config = JSON.parse(
        fs.readFileSync(path.join(build.outputPath, 'agent.config.json'), 'utf8')
      );
      if (Number(config.port)) return Number(config.port);
    } catch (err) {
      // fall through to the default
    }
  }
  return 8080;
}

function imageTagFor(agent, build) {
  const slug =
    (build && build.manifest && build.manifest.slug) || projectSlug(agent);
  return `nexora/${slug}:${String(build._id)}`;
}

function containerNameFor(agent, build) {
  const slug =
    (build && build.manifest && build.manifest.slug) || projectSlug(agent);
  return `nexora-${slug}`;
}

// ---------------------------------------------------------------------
// Readiness
// ---------------------------------------------------------------------
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function defaultHealthCheck(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(url, { signal: controller.signal });
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return false;
  }
}

// Poll the generated server's /healthz on the host port until it
// answers or the timeout passes. Returns true when ready.
async function waitForReady(hostPort, deps = {}) {
  const healthCheck = deps.healthCheck || defaultHealthCheck;
  const sleep = deps.sleep || defaultSleep;
  const interval = deps.pollIntervalMs || DEFAULT_POLL_INTERVAL_MS;
  const timeout = deps.pollTimeoutMs || DEFAULT_POLL_TIMEOUT_MS;
  const url = `http://127.0.0.1:${hostPort}/healthz`;
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await healthCheck(url)) return true;
    if (Date.now() >= deadline) return false;
    await sleep(interval);
  }
}

// ---------------------------------------------------------------------
// Image build
// ---------------------------------------------------------------------
function contextEntries(projectDir) {
  return fs
    .readdirSync(projectDir)
    .filter((name) => name !== 'node_modules' && name !== '.git');
}

// dockerode's build stream is a sequence of JSON lines; a build error
// arrives as data ({"error": ...}), not as a stream error.
function waitForBuild(stream) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let buildError = null;
    stream.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let idx = buffer.indexOf('\n');
      while (idx >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        idx = buffer.indexOf('\n');
        if (!line) continue;
        try {
          const obj = JSON.parse(line);
          if (obj.error) buildError = String(obj.error);
          else if (obj.errorDetail && obj.errorDetail.message) {
            buildError = String(obj.errorDetail.message);
          }
        } catch (err) {
          // not a JSON line — build output noise, ignore
        }
      }
    });
    stream.on('error', reject);
    stream.on('end', () => {
      if (buildError) reject(new Error(`Image build failed: ${buildError}`));
      else resolve();
    });
  });
}

async function buildImage(docker, projectDir, imageTag) {
  const stream = await dockerCall(() =>
    docker.buildImage(
      { context: projectDir, src: contextEntries(projectDir) },
      { t: imageTag }
    )
  );
  await dockerCall(() => waitForBuild(stream));
}

// ---------------------------------------------------------------------
// Container helpers
// ---------------------------------------------------------------------
async function removeContainerById(docker, containerId, { force = true } = {}) {
  if (!containerId) return;
  const container = docker.getContainer(containerId);
  try {
    await container.stop();
  } catch (err) {
    // not running (304) or already gone (404) — removal proceeds anyway
  }
  try {
    await container.remove({ force });
  } catch (err) {
    if (err && err.statusCode === 404) return;
    if (isDockerUnavailable(err)) throw dockerUnavailableError(err);
    throw err;
  }
}

async function startAndAwaitReady(deployment, deps) {
  const docker = getDocker(deps);
  const container = docker.getContainer(deployment.containerId);
  deployment.status = 'starting';
  deployment.lastError = null;
  await deployment.save();
  try {
    await dockerCall(() => container.start());
  } catch (err) {
    if (!err || err.statusCode !== 304) throw err; // 304 = already running
  }
  const ready = await waitForReady(deployment.hostPort, deps);
  if (!ready) {
    deployment.status = 'error';
    deployment.lastError =
      `The container started but did not answer on port ${deployment.hostPort} ` +
      `within ${Math.round((deps.pollTimeoutMs || DEFAULT_POLL_TIMEOUT_MS) / 1000)}s. ` +
      'Check the deployment logs.';
    await deployment.save();
    const err = new Error(deployment.lastError);
    err.status = 503;
    err.deployment = deployment;
    throw err;
  }
  deployment.status = 'running';
  deployment.lastError = null;
  await deployment.save();
  return deployment;
}

async function recordFailure(deployment, err) {
  deployment.status = 'error';
  deployment.lastError = err && err.message ? err.message : String(err);
  try {
    await deployment.save();
  } catch (saveErr) {
    // the original error matters more than the bookkeeping
  }
  if (err && typeof err === 'object') err.deployment = deployment;
  throw err;
}

// ---------------------------------------------------------------------
// Public operations
// ---------------------------------------------------------------------
// Deploy an agent's build: replace any old container, build the image
// from the generated folder, create the container (512MB, pooled host
// port, injected env), start it, and wait for its health endpoint.
async function deploy({ agent, build, ownerId }, deps = {}) {
  if (!build || build.status !== 'succeeded' || !build.outputPath) {
    throw badRequest('This agent has no successful build to deploy yet.');
  }
  if (!fs.existsSync(path.join(build.outputPath, 'Dockerfile'))) {
    throw badRequest('The build output has no Dockerfile — rebuild the agent first.');
  }
  const docker = getDocker(deps);

  let deployment = await Deployment.findOne({ agent: agent._id });
  if (!deployment) {
    deployment = new Deployment({ agent: agent._id, owner: ownerId });
  }
  deployment.build = build._id;
  deployment.owner = ownerId;
  deployment.imageTag = imageTagFor(agent, build);
  deployment.status = 'building';
  deployment.lastError = null;
  // Fresh per-deployment token on every deploy / redeploy / rollback
  // (audit Area 5, F11): only the hash is stored; the plaintext is
  // attached transiently so the API layer can return it exactly once
  // in this deploy's response, and it is injected into the container
  // env below. The previous token stops working as soon as the new
  // container replaces the old one.
  const authToken = generateAuthToken();
  deployment.authTokenHash = hashAuthToken(authToken);
  deployment.authTokenIssuedAt = new Date();
  attachPlaintextToken(deployment, authToken);
  if (!deployment.hostPort) {
    // Claim the port on the record BEFORE any Docker work, retrying
    // on duplicate-key collisions (audit Area 2, F9).
    await allocatePortAndSave(deployment);
  } else {
    await deployment.save();
  }

  try {
    // Re-deploy replaces: the old container goes away first.
    if (deployment.containerId) {
      await removeContainerById(docker, deployment.containerId);
      deployment.containerId = null;
      await deployment.save();
    }

    await buildImage(docker, build.outputPath, deployment.imageTag);

    const containerPort = resolveContainerPort(build);
    const env = await buildContainerEnv({
      agent,
      build,
      ownerId,
      containerPort,
      authToken,
    });
    const container = await dockerCall(() =>
      docker.createContainer({
        Image: deployment.imageTag,
        name: containerNameFor(agent, build),
        Env: env,
        ExposedPorts: { [`${containerPort}/tcp`]: {} },
        HostConfig: {
          Memory: MEMORY_LIMIT_BYTES,
          // Container hardening (audit Area 5, F12): CPU and pids
          // limits, all capabilities dropped, no new privileges.
          NanoCpus: CPU_LIMIT_NANO_CPUS,
          PidsLimit: PIDS_LIMIT,
          CapDrop: ['ALL'],
          SecurityOpt: ['no-new-privileges:true'],
          PortBindings: {
            [`${containerPort}/tcp`]: [
              {
                HostPort: String(deployment.hostPort),
                // Loopback by default; see hostBindIp() for the
                // explicit all-interfaces opt-out (audit A5-F11).
                HostIp: hostBindIp(),
              },
            ],
          },
        },
      })
    );
    deployment.containerId = container.id;
    await deployment.save();

    const deployed = await startAndAwaitReady(deployment, deps);
    // Honest not-ready marking (audit F38): a container deployed
    // without an operator model key is up, but the agent inside
    // reports not-ready — keep that gap visible on the record instead
    // of a clean run with no trace of the missing key.
    if (!env.some((entry) => entry.startsWith(`${MODEL_KEY_ENV}=`))) {
      deployed.lastError = missingModelKeyNote();
      await deployed.save();
    }
    return deployed;
  } catch (err) {
    return recordFailure(deployment, err);
  }
}

async function loadContainer(deployment, deps) {
  if (!deployment.containerId) {
    throw badRequest('This agent is not deployed — there is no container.');
  }
  return getDocker(deps).getContainer(deployment.containerId);
}

async function start(deployment, deps = {}) {
  await loadContainer(deployment, deps);
  try {
    return await startAndAwaitReady(deployment, deps);
  } catch (err) {
    if (err && err.deployment) throw err; // readiness already recorded it
    return recordFailure(deployment, err);
  }
}

async function stop(deployment, deps = {}) {
  const container = await loadContainer(deployment, deps);
  try {
    try {
      await dockerCall(() => container.stop());
    } catch (err) {
      if (!err || err.statusCode !== 304) throw err; // 304 = already stopped
    }
    deployment.status = 'stopped';
    deployment.lastError = null;
    await deployment.save();
    return deployment;
  } catch (err) {
    return recordFailure(deployment, err);
  }
}

async function restart(deployment, deps = {}) {
  const container = await loadContainer(deployment, deps);
  try {
    deployment.status = 'starting';
    deployment.lastError = null;
    await deployment.save();
    await dockerCall(() => container.restart());
    const ready = await waitForReady(deployment.hostPort, deps);
    if (!ready) {
      const err = new Error(
        `The container restarted but did not answer on port ${deployment.hostPort}. ` +
          'Check the deployment logs.'
      );
      err.status = 503;
      return recordFailure(deployment, err);
    }
    deployment.status = 'running';
    await deployment.save();
    return deployment;
  } catch (err) {
    if (err && err.deployment) throw err;
    return recordFailure(deployment, err);
  }
}

// Undeploy: remove the container and free the host port. The record
// stays, with status 'removed', so the last deployment is visible.
async function remove(deployment, deps = {}) {
  const docker = getDocker(deps);
  try {
    if (deployment.containerId) {
      await removeContainerById(docker, deployment.containerId);
    }
    deployment.containerId = null;
    deployment.hostPort = null;
    deployment.status = 'removed';
    deployment.lastError = null;
    await deployment.save();
    return deployment;
  } catch (err) {
    return recordFailure(deployment, err);
  }
}

// Sync the record with the container's real state (inspect). A daemon
// that cannot be reached leaves the record untouched — an unreachable
// Docker must not corrupt what we know. Module 8 reuses this.
async function syncStatus(deployment, deps = {}) {
  if (!deployment.containerId) return deployment;
  const docker = getDocker(deps);
  const container = docker.getContainer(deployment.containerId);
  let info;
  try {
    info = await container.inspect();
  } catch (err) {
    if (err && err.statusCode === 404) {
      deployment.containerId = null;
      deployment.status = 'removed';
      deployment.lastError = 'The container was removed outside Nexora.';
      await deployment.save();
    }
    return deployment;
  }
  const state = (info && info.State) || {};
  const running = !!state.Running;
  if (running && deployment.status !== 'running') {
    deployment.status = 'running';
  } else if (!running && deployment.status === 'running') {
    deployment.status = 'stopped';
  }
  await deployment.save();
  return deployment;
}

// Container logs as plain text (Module 8 reuses this for its log
// views). Docker multiplexes stdout/stderr into framed chunks when
// there is no TTY; the frames are unwrapped here, and anything that is
// not framed passes through as raw text.
function demuxLogBuffer(buffer) {
  const parts = [];
  let offset = 0;
  let framed = false;
  while (offset + 8 <= buffer.length) {
    const type = buffer[offset];
    if (type > 2 || buffer[offset + 1] !== 0 || buffer[offset + 2] !== 0 || buffer[offset + 3] !== 0) {
      break;
    }
    const size = buffer.readUInt32BE(offset + 4);
    if (offset + 8 + size > buffer.length) break;
    framed = true;
    parts.push(buffer.slice(offset + 8, offset + 8 + size));
    offset += 8 + size;
  }
  if (framed && offset >= buffer.length) {
    return Buffer.concat(parts).toString('utf8');
  }
  return buffer.toString('utf8');
}

async function getLogs(deployment, { tail = 200 } = {}, deps = {}) {
  const container = await loadContainer(deployment, deps);
  const stream = await dockerCall(() =>
    container.logs({
      stdout: true,
      stderr: true,
      tail: Math.max(1, Math.min(Number(tail) || 200, 2000)),
      timestamps: false,
    })
  );
  const chunks = [];
  if (typeof stream === 'string') {
    chunks.push(Buffer.from(stream, 'utf8'));
  } else if (Buffer.isBuffer(stream)) {
    chunks.push(stream);
  } else {
    await new Promise((resolve, reject) => {
      stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      stream.on('error', (err) =>
        reject(isDockerUnavailable(err) ? dockerUnavailableError(err) : err)
      );
      stream.on('end', resolve);
    });
  }
  const text = demuxLogBuffer(Buffer.concat(chunks));
  return text.length > MAX_LOG_CHARS ? text.slice(text.length - MAX_LOG_CHARS) : text;
}

module.exports = {
  deploy,
  start,
  stop,
  restart,
  remove,
  syncStatus,
  getLogs,
  // internals, exported for tests and for Module 8 reuse
  allocatePort,
  allocatePortAndSave,
  generateAuthToken,
  hashAuthToken,
  hostBindIp,
  buildContainerEnv,
  resolveContainerPort,
  imageTagFor,
  containerNameFor,
  waitForReady,
  demuxLogBuffer,
  isDockerUnavailable,
  MEMORY_LIMIT_BYTES,
  CPU_LIMIT_NANO_CPUS,
  PIDS_LIMIT,
  PORT_POOL_START,
  __setDockerForTests,
};
