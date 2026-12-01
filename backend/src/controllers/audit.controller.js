const audit = require('../services/audit.service');

async function listAuditLogs(req, res, next) {
  try {
    const { agentId, action } = req.query;
    let limit = 50;
    let offset = 0;
    if (req.query.limit !== undefined) {
      const parsed = Number(req.query.limit);
      if (!Number.isInteger(parsed) || parsed < 0) {
        return res.status(400).json({ error: 'limit must be a non-negative integer' });
      }
      limit = Math.min(parsed, 200);
    }
    if (req.query.offset !== undefined) {
      const parsed = Number(req.query.offset);
      if (!Number.isInteger(parsed) || parsed < 0) {
        return res.status(400).json({ error: 'offset must be a non-negative integer' });
      }
      offset = parsed;
    }
    const { logs, total } = await audit.listLogs(req.user._id, {
      agentId: agentId || undefined,
      action: action || undefined,
      limit,
      offset,
    });
    return res.json({ logs, total });
  } catch (err) {
    return next(err);
  }
}

module.exports = { listAuditLogs };
