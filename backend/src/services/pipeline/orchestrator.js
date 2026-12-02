// Module 4 — the pipeline orchestrator. One build runs:
//
//   Builder (two-level tool selection + code generation)
//     -> Assembly (Module 5: the standalone project folder)
//       -> Tester (deterministic: syntax, load, install, boot, smoke)
//         -> Auditor (deterministic: secrets, coupling, consistency)
//
// Tester/Auditor findings go back to the Builder for a repair round;
// at most MAX_REPAIR_ROUNDS repairs are attempted, then the build is
// marked failed with the reasons kept on the Build record. A Builder
// failure itself (e.g. the model is not configured) is fatal at once —
// no repair round can fix it.
const Build = require('../../models/Build');
const Agent = require('../../models/Agent');
const builder = require('./builder');
const { assemble } = require('./assembly');
const { runTests } = require('./tester');
const { runAudit } = require('./auditor');
const audit = require('../audit.service');

async function recordBuildFinish(build, agent) {
  const succeeded = build.status === 'succeeded';
  await audit.record({
    owner: build.owner,
    action: succeeded ? 'build.succeeded' : 'build.failed',
    targetType: 'build',
    targetId: String(build._id),
    agent: build.agent,
    summary: `Build for agent ${agent ? agent.name : build.agent} ${succeeded ? 'succeeded' : 'failed'}`,
    metadata: { buildId: String(build._id), status: build.status },
  });
}

const MAX_REPAIR_ROUNDS = 2;

async function runBuild(buildId) {
  // Audit Area 1 F11: the Build/Agent lookups live INSIDE the error
  // handling (the outer try below). Previously they ran before any try
  // block, so a database error there stranded the record in 'queued'
  // forever — no failure was ever recorded.
  let build = null;
  try {
    build = await Build.findById(buildId);
    if (!build) return;
    // Terminal-state guard: BullMQ retries (attempts/backoff in
    // queue.js) and duplicate enqueues must never re-run a build that
    // already finished — its outcome is recorded and final.
    if (build.status === 'succeeded' || build.status === 'failed') return;
    // Per-agent build lock: two builds of one agent share a
    // deterministic projectDir and assembly starts by wiping it, so
    // they must never run at once. The simpler correct behaviour is to
    // fail the newcomer fast with the reason named (rather than queue
    // it invisibly); the user can start it again when the active build
    // finishes. In the in-process fallback the chain is serialized, so
    // this only fires under BullMQ or a genuinely concurrent dispatch.
    const activeBuild = await Build.findOne({
      agent: build.agent,
      status: 'running',
      _id: { $ne: build._id },
    }).select('_id');
    if (activeBuild) {
      build.status = 'failed';
      build.error =
        `Another build (${activeBuild._id}) for this agent is already running. ` +
        'Only one build per agent may run at a time — start this build again once it finishes.';
      build.finishedAt = new Date();
      await build.save();
      return;
    }
    const agent = await Agent.findById(build.agent);
    if (!agent) {
      build.status = 'failed';
      build.error = 'The agent for this build no longer exists.';
      build.finishedAt = new Date();
      await build.save();
      return;
    }

  const log = async (stage, message) => {
    build.log.push({ at: new Date(), stage, message });
    await build.save();
  };
  // Synchronous log collector for the stage functions (they take a plain
  // (stage, message) callback); lines are flushed to the Build record at
  // stage boundaries via saveLog.
  const pending = [];
  const stageLog = (stage, message) => pending.push({ at: new Date(), stage, message });
  const flushLog = async () => {
    if (pending.length) {
      build.log.push(...pending.splice(0));
      await build.save();
    }
  };
  const setStage = async (name, status, detail = '') => {
    build.stage = name;
    build.stages[name] = { status, detail, at: new Date() };
    await build.save();
  };

  build.status = 'running';
  build.startedAt = new Date();
  build.error = null;
  await build.save();
  await log('pipeline', `Build started for agent "${agent.name}".`);

  try {
    // ---- Builder: selection + first generation ----------------------
    await setStage('builder', 'running', 'Selecting tools and generating code');
    let selection;
    let files;
    try {
      const toolkits = await builder.selectToolkits(agent, stageLog);
      selection = await builder.selectTools(agent, toolkits, stageLog);
      files = await builder.generateFiles(agent, selection, stageLog);
    } catch (err) {
      await flushLog();
      await setStage('builder', 'failed', err.message);
      throw err;
    }
    await flushLog();
    await setStage('builder', 'passed', 'Tools selected, code generated');

    // ---- Assembly -> Tester -> Auditor, with repair rounds ----------
    let lastFindings = [];
    for (let round = 0; round <= MAX_REPAIR_ROUNDS; round++) {
      build.rounds = round;
      await build.save();

      await setStage('assembly', 'running', round ? `Re-assembling after repair round ${round}` : 'Assembling the standalone project');
      let assembled;
      try {
        assembled = assemble({
          agent,
          buildId: build._id,
          selection,
          files,
          log: stageLog,
        });
      } catch (err) {
        // An assembly failure (e.g. the Builder never produced a file it
        // promised) is a finding like any other: the Builder can repair
        // it, so it joins the repair loop instead of killing the build.
        await flushLog();
        await setStage('assembly', 'failed', err.message);
        await setStage('tester', 'skipped', 'Not run: assembly failed');
        await setStage('auditor', 'skipped', 'Not run: assembly failed');
        lastFindings = [{ stage: 'assembly', severity: 'error', message: err.message }];
        if (round === MAX_REPAIR_ROUNDS) break;
        await log(
          'pipeline',
          `Assembly failed (${err.message}); sending back to the Builder (repair round ${round + 1} of ${MAX_REPAIR_ROUNDS}).`
        );
        await setStage('builder', 'running', `Repair round ${round + 1}`);
        try {
          files = await builder.repairFiles(agent, selection, files, lastFindings, stageLog);
        } catch (repairErr) {
          await flushLog();
          await setStage('builder', 'failed', repairErr.message);
          throw repairErr;
        }
        await flushLog();
        await setStage('builder', 'passed', `Repair round ${round + 1} generated`);
        continue;
      }
      const { projectDir, manifest } = assembled;
      build.outputPath = projectDir;
      build.manifest = manifest;
      await flushLog();
      await setStage('assembly', 'passed', `${manifest.tools.length} tool(s) packaged`);

      await setStage('tester', 'running', 'Syntax, install, load, boot, smoke');
      const testResult = await runTests({ projectDir, log: stageLog });
      await flushLog();
      await setStage(
        'tester',
        testResult.passed ? 'passed' : 'failed',
        testResult.passed ? 'Project runs' : testResult.findings.map((f) => f.message).join(' | ').slice(0, 500)
      );

      let auditResult = { passed: true, findings: [] };
      if (testResult.passed) {
        await setStage('auditor', 'running', 'Secrets, coupling, consistency');
        auditResult = runAudit({ projectDir, agent, log: stageLog });
        await flushLog();
        await setStage(
          'auditor',
          auditResult.passed ? 'passed' : 'failed',
          auditResult.passed
            ? 'Audit clean'
            : auditResult.findings.filter((f) => f.severity === 'error').map((f) => f.message).join(' | ').slice(0, 500)
        );
      } else {
        await setStage('auditor', 'skipped', 'Not run: the Tester failed');
      }

      if (testResult.passed && auditResult.passed) {
        build.status = 'succeeded';
        build.stage = null;
        build.finishedAt = new Date();
        await build.save();
        await recordBuildFinish(build, agent);
        await log('pipeline', `Build succeeded after ${round} repair round(s). Project: ${projectDir}`);
        return;
      }

      lastFindings = [...testResult.findings, ...auditResult.findings].filter(
        (f) => f.severity === 'error'
      );
      if (round === MAX_REPAIR_ROUNDS) break;

      await log(
        'pipeline',
        `Round ${round} failed with ${lastFindings.length} problem(s); sending back to the Builder (repair round ${round + 1} of ${MAX_REPAIR_ROUNDS}).`
      );
      await setStage('builder', 'running', `Repair round ${round + 1}`);
      try {
        files = await builder.repairFiles(agent, selection, files, lastFindings, stageLog);
      } catch (err) {
        await flushLog();
        await setStage('builder', 'failed', err.message);
        throw err;
      }
      await flushLog();
      await setStage('builder', 'passed', `Repair round ${round + 1} generated`);
    }

    build.status = 'failed';
    build.error =
      `Failed after ${MAX_REPAIR_ROUNDS} repair round(s): ` +
      lastFindings.map((f) => f.message).join(' | ');
    build.finishedAt = new Date();
    await build.save();
    await recordBuildFinish(build, agent);
    await log('pipeline', `Build failed. ${build.error}`);
  } catch (err) {
    build.status = 'failed';
    build.error = err.message;
    build.finishedAt = new Date();
    await build.save();
    await recordBuildFinish(build, agent);
    await log('pipeline', `Build failed: ${err.message}`);
  }
  } catch (outerErr) {
    // The failure happened in the lookup phase (or while recording a
    // failure): best-effort, mark the build failed so it is never left
    // stranded in queued/running (audit Area 1 F11). If even this save
    // fails there is nothing more this process can do — the server's
    // startup sweep will reconcile the record on the next boot.
    try {
      const stuck = build || (await Build.findById(buildId));
      if (stuck && stuck.status !== 'succeeded' && stuck.status !== 'failed') {
        stuck.status = 'failed';
        stuck.error = `Build failed before it could run: ${outerErr.message}`;
        stuck.finishedAt = new Date();
        await stuck.save();
      }
    } catch (markErr) {
      console.error(
        `Could not mark build ${buildId} as failed (${outerErr.message}):`,
        markErr.message
      );
    }
  }
}

module.exports = { runBuild, MAX_REPAIR_ROUNDS };
