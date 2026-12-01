const mongoose = require('mongoose');

// A per-user stored connection: encrypted credentials for one toolkit.
// `credentials` holds the vault-encrypted blob (see utils/vaultCrypto);
// `fields` lists the flattened dotted leaf paths that were stored,
// so the API can report what is connected without decrypting.
const connectionSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    toolkit: { type: String, required: true },
    credentials: { type: String, required: true },
    fields: { type: [String], default: [] },
  },
  { timestamps: true }
);

connectionSchema.index({ owner: 1, toolkit: 1 }, { unique: true });

module.exports = mongoose.model('Connection', connectionSchema);
