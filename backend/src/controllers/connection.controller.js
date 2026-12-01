const vaultService = require('../services/vault.service');
const { isVaultAvailable } = require('../utils/vaultCrypto');
const audit = require('../services/audit.service');

function getSpec() {
  if (typeof vaultService.getSpec === 'function') return vaultService.getSpec();
  try {
    return require('../data/toolkitCredentials');
  } catch (_) {
    return {};
  }
}

function isPlainObject(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

async function listConnections(req, res, next) {
  try {
    const spec = getSpec();
    const stored = await vaultService.listConnections(req.user._id);
    const byToolkit = new Map();
    for (const conn of stored) {
      byToolkit.set(conn.toolkit, conn);
    }
    const toolkits = Object.keys(spec)
      .sort()
      .map((toolkit) => {
        const fields = spec[toolkit] || [];
        const conn = byToolkit.get(toolkit);
        return {
          toolkit,
          fields,
          requiresCredentials: fields.length > 0,
          connected: !!conn,
          connectedFields: conn ? conn.fields || [] : [],
          updatedAt: conn ? (conn.updatedAt ? new Date(conn.updatedAt).toISOString() : null) : null,
        };
      });
    res.status(200).json({
      vaultAvailable: isVaultAvailable(),
      toolkits,
    });
  } catch (err) {
    next(err);
  }
}

async function upsertConnection(req, res, next) {
  try {
    const { toolkit } = req.params;
    const spec = getSpec();
    if (!Object.prototype.hasOwnProperty.call(spec, toolkit)) {
      return res.status(404).json({ error: 'Unknown toolkit' });
    }
    if (!isVaultAvailable()) {
      return res.status(503).json({ error: 'Secrets vault is not configured on this server.' });
    }
    const credentials = req.body ? req.body.credentials : undefined;
    if (!isPlainObject(credentials)) {
      return res.status(400).json({ error: 'Credentials are required and must be an object.' });
    }
    const specFields = spec[toolkit] || [];
    if (!specFields.length) {
      return res.status(400).json({ error: 'This toolkit needs no credentials.' });
    }
    const missing = vaultService.missingRequiredFields(toolkit, credentials);
    if (missing.length) {
      return res.status(400).json({ error: `Missing required fields: ${missing.join(', ')}` });
    }
    const doc = await vaultService.upsertConnection(req.user._id, toolkit, credentials);
    await audit.record({
      owner: req.user._id,
      action: 'connection.created',
      targetType: 'connection',
      targetId: toolkit,
      summary: `Connected ${toolkit}`,
      metadata: { toolkit },
    });
    return res.status(200).json({
      toolkit,
      connected: true,
      fields: doc.fields || vaultService.flattenFieldNames(credentials),
      updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
    });
  } catch (err) {
    // Vault unavailable thrown from service should map to 503
    if (err && err.message && err.message.includes('Secrets vault is not configured')) {
      return res.status(503).json({ error: 'Secrets vault is not configured on this server.' });
    }
    return next(err);
  }
}

async function deleteConnection(req, res, next) {
  try {
    const { toolkit } = req.params;
    const spec = getSpec();
    if (!Object.prototype.hasOwnProperty.call(spec, toolkit)) {
      return res.status(404).json({ error: 'Unknown toolkit' });
    }
    const deleted = await vaultService.deleteConnection(req.user._id, toolkit);
    if (!deleted) {
      return res.status(404).json({ error: 'Connection not found' });
    }
    await audit.record({
      owner: req.user._id,
      action: 'connection.deleted',
      targetType: 'connection',
      targetId: toolkit,
      summary: `Disconnected ${toolkit}`,
      metadata: { toolkit },
    });
    return res.status(200).json({ toolkit, connected: false });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listConnections,
  upsertConnection,
  deleteConnection,
};
