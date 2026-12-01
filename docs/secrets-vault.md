# Nexora Secrets Vault (per-user connections)

Each user stores their own platform credentials — their Slack bot token,
their GitHub token, their Gmail OAuth set — encrypted in the database. In
chat, the agent runs tools with the conversation owner's credentials
instead of the operator's. Before the vault, live tools in chat could only
use credentials from the backend `.env` file: one operator's accounts,
shared by every user. The `.env` credentials remain as a fallback for
toolkits a user has not connected.

## Storage model

One MongoDB collection, `Connection` (`backend/src/models/Connection.js`):
one document per (owner, toolkit) pair — a unique index on
`{ owner, toolkit }` enforces it, so saving a toolkit again updates the
same document. Each document holds:

- `owner` — the user the credentials belong to. Every API query is scoped
  to the signed-in user; nobody can read or delete another user's
  connection.
- `toolkit` — e.g. `slack`, `github`, `email`.
- `credentials` — the encrypted blob (a string, see below). Plaintext
  values are never stored anywhere.
- `fields` — the flattened field names that were stored, e.g.
  `['botToken']` or `['smtp.host', 'smtp.pass', 'imap.host', ...]`. Field
  names are not secret, so this plaintext list lets the API report what
  is connected without decrypting anything.

## Encryption

AES-256-GCM (`backend/src/utils/vaultCrypto.js`). The stored blob format
is `v1:<iv base64>:<auth tag base64>:<ciphertext base64>`, where the
plaintext is the credentials object as JSON. A fresh random 12-byte IV is
used per save, so saving the same values twice gives different blobs.

The key comes from the environment variable `VAULT_ENCRYPTION_KEY`: a
32-byte key written as a 64-character hex string, or as base64. Generate
one with `openssl rand -hex 32`. It is read at call time, not cached at
load. Losing the key means stored credentials cannot be decrypted — there
is no recovery path; users would have to reconnect their toolkits.

## When the key is missing or malformed

The vault is optional at boot: the server starts normally either way and
never crashes over the key. `POST /api/connections/:toolkit` returns 503
("Secrets vault is not configured on this server."). `GET
/api/connections` still works and reports `vaultAvailable: false`. Chat
silently falls back to the `.env` credentials, exactly as it behaved
before the vault existed.

## API

All endpoints need a signed-in user and only ever touch that user's own
connections.

- `GET /api/connections` → `{ vaultAvailable, toolkits }` — one entry for
  every toolkit in the spec (65), each with the spec `fields`,
  `requiresCredentials`, `connected`, `connectedFields`, and `updatedAt`.
- `POST /api/connections/:toolkit` with `{ credentials: { ... } }` → saves
  (or updates) the connection, returns `{ toolkit, connected: true,
  fields, updatedAt }`. Errors: 404 for an unknown toolkit, 503 when the
  vault is not configured, 400 when the toolkit needs no credentials
  (e.g. `schedule`, `http`, `pdf`) or a required field is missing (the
  error names the missing fields).
- `DELETE /api/connections/:toolkit` → `{ toolkit, connected: false }`,
  or 404 when there is no such connection.

Responses only ever contain field names, never values. A stored token
cannot be read back through the API by anyone, including its owner.

## How chat uses the vault

For each chat message, the controller loads the conversation owner's
credentials (`getCredentialsByToolkit` in
`backend/src/services/vault.service.js`) and passes them through
`streamChatReply` into `buildChatTools` as `credentialsByToolkit`. The
merge is per toolkit: a connected toolkit uses the vault credentials and
wins over the `.env` ones; unconnected toolkits keep the `.env` ones. If
one toolkit's blob fails to decrypt (wrong key, corrupt data), only that
toolkit is skipped — the rest still load, and the lookup never throws, so
a vault problem can never break a chat.

## The credential spec

`backend/src/data/toolkitCredentials.js` lists, per toolkit, every
credential field: `{ key, label, secret, required, help? }`, derived from
the "Expected credentials" header of each tool file in
`backend/src/tools`. The API validates saves against it and the frontend
builds the connect forms from it. Dotted keys mean a nested object: the
email toolkit's `smtp.host` is stored as `{ smtp: { host } }`. Toolkits
that need no credentials (`schedule`, `http`, `pdf`) have an empty list.

## Write-only in the UI

The Connections page is write-only for values: a user can save or replace
a toolkit's credentials and can disconnect it, but the page only ever
shows which fields are connected — never the values themselves, matching
the API rule above.
