const mongoose = require('mongoose');

// One pipeline stage's outcome. Stages: builder, assembly, tester,
// auditor (Module 4/5). A stage that was never reached stays 'pending';
// a stage that does not apply (e.g. auditor after a tester failure in
// the same round still runs, so this is mostly for early exits) can be
// 'skipped'.
const stageResultSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['pending', 'running', 'passed', 'failed', 'skipped'],
      default: 'pending',
    },
    detail: { type: String, default: '' },
    at: { type: Date },
  },
  { _id: false }
);

const logLineSchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    stage: { type: String, default: 'pipeline' },
    message: { type: String, required: true },
  },
  { _id: false }
);

// A Module 4 build: one run of the Builder -> Assembly -> Tester ->
// Auditor pipeline for one agent, producing a standalone project under
// generated-agents/<slug>/ (Module 5). The full stage results and log
// are kept on the record so a failed build explains itself.
const buildSchema = new mongoose.Schema(
  {
    agent: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', required: true },
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace' },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: {
      type: String,
      enum: ['queued', 'running', 'succeeded', 'failed'],
      default: 'queued',
    },
    // Name of the stage currently running (or last run).
    stage: { type: String, default: null },
    // Repair rounds used so far (0 = the first generation).
    rounds: { type: Number, default: 0 },
    stages: {
      builder: { type: stageResultSchema, default: () => ({}) },
      assembly: { type: stageResultSchema, default: () => ({}) },
      tester: { type: stageResultSchema, default: () => ({}) },
      auditor: { type: stageResultSchema, default: () => ({}) },
    },
    log: [logLineSchema],
    // Absolute path of the generated project (set once assembly ran).
    outputPath: { type: String, default: null },
    // The assembly manifest (also written as manifest.json in the project).
    manifest: { type: mongoose.Schema.Types.Mixed, default: null },
    error: { type: String, default: null },
    startedAt: { type: Date },
    finishedAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Build', buildSchema);
