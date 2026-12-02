// Build dispatch. When REDIS_URL is configured AND a Redis actually
// answers, builds run on a BullMQ queue (a worker in this process
// consumes them; a separate worker process could too, since the job
// only carries the build id). When Redis is absent or unreachable —
// including a REDIS_URL left in .env with no server behind it — the
// same pipeline runs in-process on a serialized promise chain. The
// reachability probe matters: without it, BullMQ's offline queue would
// swallow jobs silently and builds would sit at "queued" forever.
const { runBuild } = require('./orchestrator');

let mode = null; // 'bull' | 'process', decided once by the probe
let modePromise = null;
let bullState = null;
let chain = Promise.resolve();

function enqueueInProcess(buildId) {
  chain = chain
    .then(() => runBuild(buildId))
    .catch((err) => console.error('Build run failed:', err.message));
}

async function decideMode() {
  if (!process.env.REDIS_URL) return 'process';
  const IORedis = require('ioredis');
  const probe = new IORedis(process.env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    retryStrategy: () => null,
  });
  probe.on('error', () => {});
  try {
    await Promise.race([
      probe.ping(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Redis probe timed out')), 2500)
      ),
    ]);
  } catch (err) {
    probe.disconnect();
    console.error(
      `Build queue: REDIS_URL is set but Redis did not answer (${err.message}) — running builds in-process.`
    );
    return 'process';
  }
  probe.disconnect();
  const { Queue, Worker } = require('bullmq');
  const connection = new IORedis(process.env.REDIS_URL, {
    maxRetriesPerRequest: null,
  });
  connection.on('error', (err) =>
    console.error('Build queue Redis error:', err.message)
  );
  const queue = new Queue('nexora-builds', { connection });
  const worker = new Worker(
    'nexora-builds',
    async (job) => {
      await runBuild(job.data.buildId);
    },
    { connection }
  );
  worker.on('failed', (job, err) => {
    console.error(`Build job ${job && job.id} failed:`, err.message);
    // Last resort (audit Area 1 F11): when every attempt is exhausted
    // and the orchestrator never managed to record the failure itself
    // (e.g. the database was unreachable), mark the Build failed here
    // so it cannot sit at queued/running forever. Best-effort only.
    if (job && job.data && job.data.buildId && job.attemptsMade >= (job.opts.attempts || 1)) {
      const Build = require('../../models/Build');
      Build.findById(job.data.buildId)
        .then((build) => {
          if (build && (build.status === 'queued' || build.status === 'running')) {
            build.status = 'failed';
            build.error = `Build job failed after ${job.attemptsMade} attempt(s): ${err.message}`;
            build.finishedAt = new Date();
            return build.save();
          }
          return null;
        })
        .catch(() => {});
    }
  });
  bullState = { queue, worker };
  console.log('Build queue: BullMQ (Redis connected).');
  return 'bull';
}

function enqueueBuild(buildId) {
  if (!modePromise) modePromise = decideMode().catch(() => 'process');
  modePromise
    .then((m) => {
      mode = m;
      if (m === 'bull' && bullState) {
        // Audit Area 1 F11: a stable jobId (= the build id) makes a
        // duplicate enqueue for the same build a no-op instead of a
        // second concurrent run, and attempts + exponential backoff
        // give transient failures (e.g. a DB blip in the orchestrator's
        // lookups) a retry instead of a build stuck at "queued". The
        // orchestrator ignores jobs for builds already in a terminal
        // state, so a retry after a recorded failure is harmless.
        bullState.queue
          .add(
            'build',
            { buildId: String(buildId) },
            {
              jobId: String(buildId),
              attempts: 3,
              backoff: { type: 'exponential', delay: 1000 },
            }
          )
          .catch((err) => {
            console.error('BullMQ enqueue failed, running in-process:', err.message);
            enqueueInProcess(buildId);
          });
      } else {
        enqueueInProcess(buildId);
      }
    })
    .catch(() => enqueueInProcess(buildId));
}

module.exports = { enqueueBuild };
