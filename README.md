# Nexora — A Secure, Multi-Agent Prompt-to-Agent Platform

Describe an automation agent in plain language. Nexora turns it into a structured
blueprint, matches it against a library of pre-built agents, generates a runnable
Node.js project for it, runs it in its own Docker container, and gives you a chat
UI to talk to it — with your credentials kept in an encrypted vault and every
action written to an audit log.

## What it does

- **Prompt Studio + Blueprint** — a plain-language prompt becomes a structured,
  validated blueprint (with real if/else branches) that you review and edit
  before anything is built. A reviewed blueprint can become your own agent.
- **Library + Matching** — pre-built agents matched to your prompt with a match
  score. Use one as-is, customize it, or build from scratch.
- **Builder pipeline** — Builder, Tester and Auditor stages generate a real
  Node.js project. Tools are picked in two levels (toolkits first, then the
  exact tools), and only the tool files the agent actually uses are copied into
  its project — a generated agent runs standalone, with no dependency on the
  Nexora backend.
- **Tool catalog** — 65 toolkits, 643 tools, all self-hosted: Gmail, Google
  Sheets, Calendar, Drive, Docs, WhatsApp, Telegram, Slack, GitHub, Stripe,
  Notion, HubSpot, Shopify, Zoom, PayPal, Twilio and many more. Each tool is a
  small self-contained file using the service's official library or REST API.
  No third-party tool platform; everything runs on your own server.
- **Docker runtime** — one container per agent, its own port (pool from
  41000), a 512 MB memory limit, health checks, start / stop / restart.
- **Chat with live tools** — talk to any agent; in chat, an agent can use the
  live tools of every platform it works with. Memory is layered: a recent
  message window plus retrieval over the conversation's older messages, and
  tool search keeps large tool sets from flooding the model. An optional
  knowledge base lets an agent answer from documents you upload.
- **Versions + rollback** — every successful build is a version (v1, v2, …).
  The deployed build is the active one; roll back to any earlier version.
- **Secrets vault + connections** — per-user credentials stored AES-256-GCM
  encrypted, with a connect screen per toolkit. The API only ever returns
  field names, never values.
- **Governance** — per-agent rules: disable toolkits, and set a write policy
  (allow / confirm / deny) for tools that change things.
- **Audit logs** — builds, deployments, rollbacks, connections, governance and
  knowledge-base changes recorded as plain sentences. Credential values are
  never written to the log.
- **Model routing** — a per-agent model choice wins over a platform routing
  table, which wins over the environment default.

## Stack

- Frontend: React 18 + Vite + Tailwind CSS 3
- Backend: Node.js + Express 5 + Mongoose (MongoDB)
- AI: Vercel AI SDK (`ai` + `@ai-sdk/google`) + Zod — Gemini models
- Runtime: Dockerode; build queue on BullMQ + Redis (in-process fallback when
  Redis is not configured)
- Auth: JWT + bcryptjs
- Secrets: AES-256-GCM (Node `crypto`), key from the environment
- Live updates: SSE — no Socket.IO

## Structure

```
nexora/
├── frontend/                  # React 18 + Vite + Tailwind
│   └── src/
│       ├── pages/             # Login, Register, Dashboard, PromptStudio,
│       │                      # BlueprintReview, Library, Chat, AuditLog
│       ├── components/        # AgentCard, ExecutionGraph (@xyflow/react),
│       │                      # CodeViewer (Monaco), BuildPanel,
│       │                      # DeploymentPanel, VersionsPanel,
│       │                      # KnowledgeBasePanel, GovernancePanel, ModelPanel
│       └── services/          # one service module per API area
├── backend/                   # Node + Express 5
│   └── src/
│       ├── server.js          # entry point (+ /healthz)
│       ├── models/            # User, Workspace, Agent, Blueprint, Conversation,
│       │                      # Connection, Build, Deployment,
│       │                      # KnowledgeDocument, KnowledgeChunk, AuditLog
│       ├── routes/            # auth, workspace, blueprint, library, agent,
│       │                      # chat, connection, build, deployment, version,
│       │                      # knowledge, governance, audit
│       ├── controllers/       # one controller per route group
│       ├── services/
│       │   ├── blueprint.service.js   # prompt -> JSON blueprint (generateObject + Zod)
│       │   ├── matching.service.js    # match % against library agents
│       │   ├── chat.service.js        # streaming replies, memory, embeddings
│       │   ├── vault.service.js       # encrypted per-user credentials
│       │   ├── pipeline/              # Builder, Tester, Auditor, assembly, queue
│       │   ├── runtime.service.js     # Dockerode: build, run, ports, health, logs
│       │   ├── version.service.js     # versions + rollback
│       │   ├── knowledge.service.js   # document chunking, embeddings, retrieval
│       │   ├── governance.service.js  # per-agent tool + write rules
│       │   ├── audit.service.js       # audit log writes + queries
│       │   └── modelRouter.service.js # which Gemini model each task uses
│       ├── agent/               # chat <-> tool catalog bridge + tool search
│       ├── tools/               # the self-hosted catalog (65 toolkits, 643 tools)
│       └── templates/
│           └── agent-runtime/         # runtime template for generated agents
├── generated-agents/          # output of the Builder pipeline (gitignored)
└── docs/                      # design + module notes
```

## Run it (local dev)

```bash
# 1. Install
cd frontend && npm install
cd ../backend && npm install

# 2. Environment
cp backend/.env.example backend/.env
# fill in MONGODB_URI, GEMINI_API_KEY, JWT_SECRET and VAULT_ENCRYPTION_KEY
# (a 32-byte key, base64 or hex — the vault refuses writes without it)

# 3. Start
cd backend && npm run dev       # http://localhost:5000
cd ../frontend && npm run dev   # http://localhost:5173
```

Redis is optional (builds queue in-process without it). Docker is only needed
to deploy agents — the server boots and everything else works without it.
