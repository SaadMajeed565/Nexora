const Connection = require('../models/Connection');
const { encryptJson, decryptJson, isVaultAvailable } = require('../utils/vaultCrypto');

// The credential spec: toolkit -> [{ key, label, secret, required, help? }].
// Derived from the tool files' "Expected credentials" headers (see
// src/data/toolkitCredentials.js). A toolkit absent from the spec is unknown.
const spec = require('../data/toolkitCredentials');

function getSpec() {
  return spec;
}

function flattenFieldNames(obj, prefix = '') {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
  const out = [];
  for (const key of Object.keys(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const val = obj[key];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const nested = flattenFieldNames(val, path);
      if (nested.length) out.push(...nested);
      else out.push(path);
    } else {
      out.push(path);
    }
  }
  return out;
}

function getPath(obj, dottedKey) {
  if (!obj || typeof obj !== 'object') return undefined;
  const parts = String(dottedKey).split('.');
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function missingRequiredFields(toolkit, credentials) {
  const s = getSpec();
  const fields = s[toolkit] || [];
  const missing = [];
  for (const field of fields) {
    if (!field.required) continue;
    const val = getPath(credentials, field.key);
    if (val === undefined || val === null || val === '') {
      missing.push(field.key);
    }
  }
  return missing;
}

async function listConnections(ownerId) {
  return Connection.find({ owner: ownerId }).select('-credentials').lean();
}

async function upsertConnection(ownerId, toolkit, credentials) {
  if (!isVaultAvailable()) {
    throw new Error('Secrets vault is not configured on this server.');
  }
  const blob = encryptJson(credentials);
  const fields = flattenFieldNames(credentials);
  const doc = await Connection.findOneAndUpdate(
    { owner: ownerId, toolkit },
    { credentials: blob, fields },
    { upsert: true, new: true }
  );
  return doc;
}

async function deleteConnection(ownerId, toolkit) {
  return Connection.findOneAndDelete({ owner: ownerId, toolkit });
}

async function getCredentialsByToolkit(ownerId) {
  try {
    if (!isVaultAvailable()) return {};
    let connections;
    try {
      connections = await Connection.find({ owner: ownerId }).lean();
    } catch (err) {
      console.error('Failed to load vault connections:', err.message);
      return {};
    }
    const result = {};
    for (const conn of connections) {
      try {
        const creds = decryptJson(conn.credentials);
        result[conn.toolkit] = creds;
      } catch (err) {
        console.error(`Failed to decrypt credentials for toolkit ${conn.toolkit}:`, err.message);
        // Skip this toolkit only
      }
    }
    return result;
  } catch (err) {
    console.error('getCredentialsByToolkit failed:', err.message);
    return {};
  }
}

module.exports = {
  flattenFieldNames,
  getPath,
  missingRequiredFields,
  listConnections,
  upsertConnection,
  deleteConnection,
  getCredentialsByToolkit,
  isVaultAvailable,
  getSpec,
};
