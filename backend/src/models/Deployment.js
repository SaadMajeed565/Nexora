const mongoose = require('mongoose');

// A Module 6 deployment: one built agent running as one Docker
// container on the operator's server. There is at most ONE Deployment
// record per agent — re-deploying replaces the container and updates
// this record in place, and undeploy keeps the record with status
// 'removed' so the agent page can show what happened last.
//
// hostPort comes from a persisted pool (see runtime.service): it is
// stored on the record so a container restart keeps the same port.
const deploymentSchema = new mongoose.Schema(
  {
    agent: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', required: true },
    build: { type: mongoose.Schema.Types.ObjectId, ref: 'Build' },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    containerId: { type: String, default: null },
    imageTag: { type: String, default: null },
    hostPort: { type: Number, default: null },
    status: {
      type: String,
      enum: ['building', 'starting', 'running', 'stopped', 'error', 'removed'],
      default: 'building',
    },
    lastError: { type: String, default: null },
    // Per-deployment auth token (audit Area 5, F11): only the SHA-256
    // hash is ever stored. The plaintext is generated at deploy time,
    // injected into the container as its auth token env var, and
    // returned exactly once in the deploy/rollback API response; it
    // is never persisted and no read endpoint returns it.
    authTokenHash: { type: String, default: null },
    authTokenIssuedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

deploymentSchema.index({ agent: 1 }, { unique: true });

// Unique port ownership (audit Area 2, F9 / Area 1, F13): two live
// deployments must never hold the same host port. This is a sparse
// (partial) unique index — it only indexes records that actually
// hold a port, so any number of records with hostPort null (never
// deployed, or removed) coexist without conflicting.
deploymentSchema.index(
  { hostPort: 1 },
  {
    unique: true,
    partialFilterExpression: { hostPort: { $gt: 0 } },
  }
);

module.exports = mongoose.model('Deployment', deploymentSchema);
