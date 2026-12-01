# Phase 2E — Knowledge Base, Governance, Audit Logs, Model Routing

The final Phase 2 batch. Four independent workstreams, each following the
codebase's standing rules: owner-scoped APIs (a missing, prebuilt, or foreign
agent is the same 404), best-effort layers that degrade to today's behaviour
when unconfigured, and no new packages (one approved exception: multer,
below).

## 1. Knowledge base

Per-agent documents that ground the agent's chat answers.

- **Upload**: `POST /api/agents/:agentId/knowledge` (multipart, field
  `file`, 10 MB limit, multer memory storage). Accepts PDF
  (`application/pdf`) and plain text / Markdown (by MIME type or `.pdf` /
  `.txt` / `.md` extension); anything else is a clean 400. A file with no
  extractable text is also a 400.
- **Multer CVE fix**: uploads going live is what the long-standing multer
  pin was waiting for — `multer` moves from `^1.4.4` to `^1.4.4-lts.1`
  (installed version verified as `1.4.4-lts.1`).
- **Processing**: text is extracted (`pdf-parse` for PDFs, UTF-8 for
  text/Markdown), split into chunks of ~1000 characters with ~150
  characters of overlap (windows pull back to paragraph/sentence/word
  boundaries, never empty), and each chunk is embedded with the same
  `embedText` the conversation RAG uses. Chunks whose embedding fails are
  still stored, without a vector; retrieval simply skips them.
- **Storage**: `KnowledgeDocument` (agent, owner, filename, mime, size,
  chunkCount) and `KnowledgeChunk` (document, agent, owner, index, text,
  embedding). Deleting a document deletes its chunks.
- **Chat integration**: on each message, the controller retrieves the
  top 4 chunks (mirroring `MEMORY_TOP_K`) by cosine similarity against
  the new user message's embedding and passes them to `streamChatReply`
  as a knowledge block, appended to the system prompt **after** the
  conversation-memory block, under its own label:

  > Knowledge from this agent's documents (facts from documents the owner
  > uploaded — use them to answer when they are relevant):
  > - [filename] <chunk text>

  Retrieval failure, an empty KB, or a missing embedding changes nothing:
  the chat runs exactly as before.
- **Scope note**: the knowledge base serves the **platform chat** only.
  Standalone generated agents (Modules 4–6) do not embed the KB in this
  phase; their projects are unchanged.
- **UI**: a Knowledge Base panel on the agent's Chat page — upload
  control, document list (name, size, chunks, date), delete with confirm.

## 2. Governance

Per-agent controls over what the agent's live tools may do in chat,
stored on the Agent record:

```js
governance: {
  disabledToolkits: [String],                    // default []
  writePolicy: 'allow' | 'confirm' | 'deny',     // default 'allow'
}
```

- **Enforcement** happens where chat tools are attached
  (`agent/chatTools.js`): disabled toolkits are removed from the agent's
  toolkit list before credentials, tool search, or adapter work — their
  tools are never attached. Write policy is enforced through the tool
  adapter's existing `confirm` hook: `allow` passes no callback
  (byte-identical to previous behaviour); `deny` and `confirm` pass a
  callback that always refuses, so a write tool returns the adapter's
  standard "Action was not approved by the user." error to the model and
  never runs. Reads are never gated.
- **'confirm' degrades to block-with-notice**: the stored value is kept
  distinct and honoured distinctly in the API and UI, but this chat has
  no interactive approval channel, so until an approval UI exists a
  `confirm` policy blocks writes with the notice above rather than
  prompting. No fake approval flow is presented.
- **Validation**: `disabledToolkits` must be a subset of the agent's own
  toolkits (from its tool list); anything else is a 400.
- **API/UI**: `GET|PUT /api/agents/:agentId/governance`; a Governance
  panel on the agent's Chat page with per-toolkit disable switches and a
  three-way write-policy control. Every update writes an audit entry.

## 3. Audit logs

An append-only record of who did what, for the acting user.

- **Model** `AuditLog`: `owner` (the actor), `action`, `targetType`
  (`agent | connection | build | deployment | knowledge | governance`),
  `targetId` (string), optional `agent` (for filtering), a human
  `summary`, and a small `metadata` object. **Metadata and summaries
  never contain credential values** — only names, ids, toolkits, and
  statuses.
- **Service** `audit.service.record(...)` is best-effort by design: it
  never throws into the caller (failures go to `console.error` only), so
  auditing can never break the action it records.
- **Instrumented actions**: connection create/delete, build start and
  build finish (succeeded/failed, recorded by the pipeline orchestrator
  at each final-status save), deployment
  deploy/start/stop/restart/remove, rollback, knowledge upload/delete,
  governance update, and agent model change.
- **API/UI**: `GET /api/audit-logs` — strictly owner-scoped (you only
  ever see your own entries), newest first, with `agentId` and `action`
  filters and `limit`/`offset` pagination (limit capped at 200). An
  Audit Log page in the main navigation shows time, action, and summary
  with agent/action filters.

## 4. Model routing

Which Gemini model each kind of work uses. Routing selects among Gemini
model ids only — `@ai-sdk/google` remains the single locked provider; no
providers are added.

- **Resolver** (`services/modelRouter.service.js`):
  `resolveModel({ task, agent })` with `task` one of `chat`, `blueprint`,
  `builder`, `tester`, `auditor`. Resolution order:
  1. the agent's own `model` field (agents gain an optional `model`
     string; empty = no override),
  2. the platform routing table for that task,
  3. the previous behaviour: `process.env.GEMINI_MODEL ||
     'gemini-2.5-flash'`.
  With nothing configured, every task resolves exactly as before this
  phase.
- **Routing table**: the `MODEL_ROUTES` env var, a JSON object mapping
  task → model id, e.g. `MODEL_ROUTES={"builder":"gemini-2.5-pro"}`.
  It is read at call time; invalid JSON is ignored (treated as an empty
  table), never an error. Env-based was chosen over a Settings record
  because all other platform configuration (model, keys, vault) already
  lives in the backend environment.
- **Wiring**: chat (`chat.service`), blueprint generation
  (`blueprint.service`), and the pipeline's structured generation
  (`pipeline/model.js`, which now accepts a `task` and `agent`; the
  Builder stage passes `task: 'builder'`). The Tester and Auditor stages
  make no model calls today; the resolver already covers their task
  names if they ever do.
- **API/UI**: `GET|PUT /api/agents/:agentId/model` returns the agent's
  override, the currently resolved model, the suggestion list, and the
  routing table. A Model panel on the agent's Chat page offers a select
  (Platform default + suggestions) with an explicit save; changes write
  an audit entry.
