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
  },
  { timestamps: true }
);

deploymentSchema.index({ agent: 1 }, { unique: true });

module.exports = mongoose.model('Deployment', deploymentSchema);
