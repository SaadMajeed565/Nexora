const AuditLog = require('../models/AuditLog');

// Audit logging is fire-and-forget from the caller's perspective:
// record() never throws — a logging failure must never break the
// action it describes. Failures are only written to the console.
async function record({ owner, action, targetType, targetId, agent, summary, metadata } = {}) {
  try {
    if (!owner || !action || !summary) return;
    await AuditLog.create({
      owner,
      action,
      targetType,
      targetId: targetId != null ? String(targetId) : undefined,
      agent: agent || undefined,
      summary,
      metadata: metadata || {},
    });
  } catch (err) {
    console.error('Audit log failed:', err);
  }
}

async function listLogs(ownerId, { agentId, action, limit = 50, offset = 0 } = {}) {
  const filter = { owner: ownerId };
  if (agentId) filter.agent = agentId;
  if (action) filter.action = action;
  const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const [logs, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(safeOffset).limit(safeLimit),
    AuditLog.countDocuments(filter),
  ]);
  return { logs, total };
}

module.exports = { record, listLogs };
