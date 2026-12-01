const crypto = require('crypto');

// AES-256-GCM encryption for the per-user secrets vault.
// Key is read from the environment at call time (not cached at load)
// so tests and runtime config changes can vary it.

function parseKey() {
  const raw = process.env.VAULT_ENCRYPTION_KEY;
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // 64-char hex string -> 32 bytes
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    try {
      const buf = Buffer.from(trimmed, 'hex');
      if (buf.length === 32) return buf;
    } catch (_) {
      return null;
    }
    return null;
  }
  // Otherwise try base64, accept only if exactly 32 bytes
  try {
    const buf = Buffer.from(trimmed, 'base64');
    if (buf.length === 32) return buf;
  } catch (_) {
    return null;
  }
  return null;
}

function isVaultAvailable() {
  return parseKey() !== null;
}

function encryptJson(obj) {
  const key = parseKey();
  if (!key) {
    throw new Error('Secrets vault is not configured: VAULT_ENCRYPTION_KEY is missing or malformed');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
}

function decryptJson(str) {
  const key = parseKey();
  if (!key) {
    throw new Error('Secrets vault is not configured: VAULT_ENCRYPTION_KEY is missing or malformed');
  }
  if (typeof str !== 'string') {
    throw new Error('Invalid encrypted data format');
  }
  const parts = str.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted data format');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const authTag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString('utf8'));
}

module.exports = {
  parseKey,
  isVaultAvailable,
  encryptJson,
  decryptJson,
};
