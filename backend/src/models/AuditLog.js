const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    action: { type: String, required: true },
    targetType: {
      type: String,
      enum: ['agent', 'connection', 'build', 'deployment', 'knowledge', 'governance'],
    },
    targetId: { type: String },
    agent: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', index: true },
    summary: { type: String, required: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AuditLog', auditLogSchema);
