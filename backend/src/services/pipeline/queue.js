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
        bullState.queue.add('build', { buildId: String(buildId) }).catch((err) => {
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
