# Nexora Tool Catalog (self-hosted, manual)

Decision 2026-11-25: Composio is OUT. No third-party tool platform, no hosted
service, no API key to a tool vendor. Every tool is a small Node.js file in this
project that talks straight to the service's own API, using that service's
official library. All of it runs on our own server. Nango was checked and
rejected: its free self-hosted edition covers Auth + Proxy only — no tool calls.
Tool calls need Enterprise (paid) or Nango Cloud (their server).

Revision 2026-11-25 (user): only the mostly-used services. HubSpot is OUT —
user says it is not good. Leads live in Google Sheets instead. WhatsApp is IN.

Revision 2026-11-27 (user): the catalog grows to the user's full list of 30
services. 25 new toolkits are added (discord, teams, notion, airtable,
outlook, excel, webhook, http, schedule, email, mysql, postgresql, openai,
anthropic, gemini, huggingface, ollama, hubspot, salesforce, pipedrive,
trello, jira, stripe, shopify, woocommerce). HubSpot is back IN — the user's
2026-11-27 list names it explicitly, superseding the 2026-11-25 removal.
Google Docs (added 2026-11-25) stays. New total: 35 toolkits, 88 tools.

Revision 2026-12-01 (user): add the missing mostly-used services. 30 new
toolkits are added (zoom, calendly, asana, clickup, monday, todoist, paypal,
square, quickbooks, xero, mailchimp, sendgrid, zendesk, intercom, freshdesk,
dropbox, onedrive, wordpress, youtube, webflow, twilio, elevenlabs, typeform,
google-forms, zoho, docusign, google-analytics, pdf, s3, google-maps), plus
one tool added to openai (Transcribe audio — Whisper). Most use Node's
built-in fetch (no new SDK); pdf uses pdfkit + pdf-parse, s3 uses the official
AWS SDK v3. New total: 65 toolkits, 194 tools.

Revision 2026-12-02 (Phase E, user): every toolkit expanded to its full
practical action set — 449 tools added across the same 65 toolkits (no new
toolkits), each still one self-contained file under the portability rule
(own SDK/fetch + zod + Node built-ins only, credentials passed in, explicit
write/read flag; a catalog-wide hygiene suite proves no tool file requires
another tool file or reads process.env). Named exclusions with reasons are
listed per toolkit in the Phase E coverage table in
`~/workspace/nexora-review/NEXORA-FIX-REPORT.md`. New total: 65 toolkits,
652 tools.

Each tool = one function the generated agent can call. The Builder (Module 4)
picks tools from this catalog and generates the code that calls them. The
toolkit names below are the exact strings the Blueprint schema, the matching
service, and the 4 prebuilt agents already use — do not rename them, except
`hubspot` is removed and `whatsapp` is added (prebuilt agents + Blueprint
prompt must be updated to match).

## All toolkits — one batch (user: no "next batch", build all of them)

### gmail (`googleapis`)
- Search emails — list inbox messages by query (from, subject, unread)
- Read email — full body of one message
- Send email — send a new email, or reply inside a thread

### google-sheets (`googleapis`)
- Read rows — read a range from a sheet
- Find row — look up a row by a value (e.g. order number -> order status)
- Append row — add a row at the end
- Update row — change a row's cells
- (Also the leads store now that HubSpot is out: leads are rows in a sheet.)

### google-calendar (`googleapis`)
- List events — events in a time range, or free/busy slots
- Create event — book an appointment or demo call
- Update / cancel event — reschedule or cancel

### googledrive (`googleapis`)
- Search files — find files by name or content (the FAQ knowledge base)
- Read file — read a doc's text content

### googledocs (`googleapis`)
- Search documents — find Google Docs by title
- Read document — read a Doc as plain text (capped at 50,000 chars)
- Create document — create a new Doc, optionally with starting text
- Append text — add text to the end of a Doc
- Setup note: same Google OAuth credentials as Gmail, Sheets, Calendar and
  Drive (clientId, clientSecret, refreshToken) — one Google Cloud project
  covers all five Google toolkits.

### whatsapp (WhatsApp Business Cloud API, official Meta API)
- Send message — send a WhatsApp message to a customer
- Read incoming messages — receive replies via webhook
- Setup note: needs a Meta developer account + WhatsApp Business account +
  a phone number. Business-initiated messages need an approved template.
  Meta charges per conversation after the free allowance (1,000 service
  conversations/month free). Unofficial WhatsApp Web libraries are NOT used —
  they break WhatsApp's terms and the number can get banned.

### telegram (`node-telegram-bot-api`)
- Send message — send a message to a chat
- Read messages — receive replies (bot updates)
- Setup note: the easy one — free, just a bot token from BotFather.

### slack (`@slack/web-api`)
- Send message — post to a channel
- Read messages — list recent messages in a channel

### github (`octokit`)
- List issues — open issues in a repo
- Create issue — open a new issue
- Read file — read a file's content from a repo

### mongodb (`mongodb` driver)
- Find documents — find documents in a collection matching a filter (limit capped at 100)
- Insert document — insert one document into a collection
- Update documents — set fields on all documents matching a filter (empty filter rejected)
- Delete documents — delete all documents matching a filter (empty filter rejected)
- Setup note: needs a MongoDB connection string (`uri`) — e.g. a free Atlas
  cluster. This is an agent-facing database tool: it lets a generated agent
  read and write its own data. It is separate from the platform's own
  MongoDB (which stores users, workspaces, blueprints and agents and is
  never exposed as a tool). Safety: `$where` is rejected in any filter (it
  runs arbitrary JavaScript on the server), and update/delete refuse an
  empty filter so an agent cannot wipe or rewrite a whole collection by
  accident.

## Expansion batch (2026-11-27) — 25 new toolkits, 59 new tools

### discord (Discord Bot API, via fetch)
- Send message — post a message to a channel
- Read messages — recent messages in a channel
- Setup note: a bot token from the Discord developer portal; the bot must be
  in the server and have the MESSAGE_CONTENT intent for reading content.

### teams (Microsoft Graph, via fetch)
- Send message — post a message to a Teams channel
- List channels — channels in a team
- Setup note: one Microsoft app registration (clientId, clientSecret) plus a
  refreshToken covers teams, outlook and excel. The getAccessToken helper is
  duplicated in all 7 Microsoft tool files, like the Google getAuth pattern.

### notion (Notion API, via fetch)
- Search pages — pages the integration can see
- Read page — a page as plain text (capped at 50,000 chars)
- Create page — in a database or under another page
- Append text — add a paragraph to a page
- Setup note: an internal integration token; pages must be shared with the
  integration to be visible.

### airtable (Airtable API, via fetch)
- List records — records in a table
- Create record — add a record
- Update record — change fields of one record
- Setup note: a personal access token with access to the base.

### outlook (Microsoft Graph, via fetch)
- Search email — search the mailbox
- Read email — one message in full
- Send email — send from the mailbox
- Setup note: same Microsoft credentials as teams.

### excel (Microsoft Graph workbook API, via fetch)
- Read rows — the used range of a worksheet
- Append row — add a row after the used range
- Setup note: same Microsoft credentials as teams; the workbook is addressed
  by its OneDrive drive item id.

### webhook (outgoing HTTP, via fetch)
- Send webhook — POST a JSON payload to a URL, with an optional
  X-Webhook-Secret header from the stored secret
- Setup note: no account needed; the receiving URL is given per call and
  must be http(s).

### http (any REST API, via fetch)
- Make request — GET/POST/PUT/PATCH/DELETE/HEAD to any http(s) URL, returns
  status + body (capped at 50,000 chars). HTTP error statuses are returned,
  not thrown. In the AI SDK adapter, non-GET requests are confirm-gated as
  writes; plain GETs are reads.

### schedule (cron-parser)
- Next runs — the next N run times (ISO) for a cron expression. Pure
  computation: no credentials, no network.

### email (nodemailer + imapflow)
- Send email — over SMTP
- Read emails — most recent messages from an IMAP mailbox (envelope only)
- Setup note: any mailbox with SMTP + IMAP access; credentials carry both
  an smtp and an imap block.

### mysql (`mysql2`)
- Find rows — rows matching a filter (limit capped at 100)
- Insert row — insert one row
- Update rows — set fields on rows matching a filter (empty filter rejected)
- Delete rows — delete rows matching a filter (empty filter rejected)
- Setup note: same safety posture as mongodb — values are ALWAYS bound as
  ? parameters, never interpolated; table/column names cannot be SQL
  parameters, so they are validated against a strict identifier pattern
  (letters, digits, underscore) instead.

### postgresql (`pg`)
- Find rows / Insert row / Update rows / Delete rows — same four tools and
  the same safety rules as mysql, with $n placeholders and double-quoted
  identifiers.

### openai (`openai`)
- Chat completion — chat with an OpenAI model
- Generate image — generate an image (returns the image URL)
- Create embedding — an embedding vector for text

### anthropic (`@anthropic-ai/sdk`)
- Chat — chat with a Claude model

### gemini (`@google/generative-ai`)
- Chat — chat with a Gemini model (the standalone SDK, separate from the
  platform's own @ai-sdk/google usage)

### huggingface (Inference API, via fetch)
- Generate text — text generation with a hosted model

### ollama (local server, via fetch)
- Chat — chat with a locally served model
- List models — models available on the server
- Setup note: no key; credentials are just an optional baseUrl (default
  http://localhost:11434).

### hubspot (HubSpot CRM API, via fetch)
- Search contacts — search contacts by query
- Create contact — add a contact
- Setup note: a private app token. (Back in the catalog per the user's
  2026-11-27 list; see the revision note at the top.)

### salesforce (Salesforce REST API, via fetch)
- Query records — SOQL query
- Create record — create any object type
- Setup note: credentials are an accessToken + instanceUrl from a connected
  app OAuth flow.

### pipedrive (Pipedrive API, via fetch)
- Search deals — search deals by term
- Create deal — add a deal
- Create person — add a person (contact)

### trello (Trello API, via fetch)
- Get board lists — lists on a board
- Create card — add a card to a list
- Update card — rename, describe, or archive a card

### jira (Jira REST API, via fetch)
- Search issues — JQL search
- Create issue — create an issue (description in Atlassian Document Format)
- Update issue — change summary or description
- Setup note: basic auth with the account email + an API token; baseUrl is
  the Atlassian site, e.g. https://yourteam.atlassian.net.

### stripe (`stripe`)
- Create payment link — product + price + payment link in one call
- List payments — recent payment intents
- Create customer — add a customer
- Setup note: use a restricted secret key where possible.

### shopify (Shopify Admin API, via fetch)
- List products — products in the store
- Create product — add a product
- List orders — orders in the store
- Setup note: a custom app access token; shop is the store's
  *.myshopify.com domain.

### woocommerce (WooCommerce REST API, via fetch)
- List products — products in the store
- Create product — add a product (price as a string, like the API expects)
- List orders — orders in the store
- Setup note: a consumer key/secret pair from WooCommerce settings, sent as
  basic auth over https.

## Packaging into the generated agent (Module 4)

The generated agent must carry the tools it uses — it runs standalone in its
own Docker container, with no dependency on the Nexora backend. The Builder
copies ONLY the tool files that agent uses from `backend/src/tools/` into the
generated project (`generated-agents/<agent-id>/tools/`), and lists only the
npm packages those tools need in that project's package.json.

Hard rule: every toolkit file must be SELF-CONTAINED and COPYABLE. It may only
require its own npm package, zod, and Node built-ins. It must NOT require any
other backend file (no services, models, config, utils). No shared helper
outside `backend/src/tools/`.

Copying is per TOOL, not per toolkit: the Builder copies ONLY the tool files
that agent actually uses — nothing extra. So the catalog is one file per tool
(652 files), grouped in toolkit folders, e.g. backend/src/tools/gmail/ holds
search-emails.js, read-email.js, send-email.js. Each tool file exports one
tool and must be self-contained. The prebuilt agents' tools are catalog tools
too, so they get packaged the same way — e.g. the Customer Support agent uses
Gmail Read + Gmail Send + Order Lookup, so its generated project gets exactly
those three tool files, not the whole Gmail or Sheets set.

## Packaging into the generated agent

Every tool file in `backend/src/tools/` is self-contained and copyable: one
file per tool (652 files), grouped in toolkit folders, each only requiring its
own npm package (googleapis, @slack/web-api, octokit, node-telegram-bot-api, mongodb,
mysql2, pg, openai, @anthropic-ai/sdk, @google/generative-ai, stripe, nodemailer,
imapflow, cron-parser), zod, and Node built-ins (fetch for the REST-API tools).No tool file requires any other
Nexora backend file or a sibling tool file. The Builder (Module 4) copies
ONLY the tool files that agent actually uses into the generated project
(`generated-agents/<agent-id>/tools/`), plus the npm packages those tools need
in that project's `package.json`, so the generated agent runs standalone in
its own Docker container with no dependency on the Nexora backend.

## Security fixes (2026-11-25)

A security review of the catalog found and fixed these. All are covered by
tests in `~/workspace/nexora-test/e2e-tools.js` (4472/4472 as of 2026-12-02 — mocked contract tests: every SDK and `fetch` is a recording mock, so they prove argument shapes, validation and error handling, not live service behaviour; the count before the Phase E expansion was 2130/2130 (with the generic checks then covering 194 tools), at the time of these fixes, 2026-11-25, was 583/583, and 418 before the Google Docs toolkit was added).

1. **Gmail header injection** (`gmail/send-email.js`): header values (`to`,
   `subject`, `inReplyTo`) are interpolated into the raw MIME message. An LLM
   that has just read a malicious email could put `\r\nBcc: attacker@...` in
   a subject and silently copy every message out. Fixed: `safeHeader` rejects
   any value containing CR/LF, subjects are RFC 2047 encoded so non-ASCII
   (e.g. Urdu) arrives intact, and the body is base64 transfer-encoded.
2. **Sheets formula injection** (`google-sheets/append-row.js`,
   `update-row.js`): `valueInputOption` was `'USER_ENTERED'`, which makes
   Sheets evaluate formulas — an injected `=IMPORTDATA(...)` could leak sheet
   data. Both now use `'RAW'` (values are stored as plain text, never
   evaluated as formulas).
3. **Unbounded reads** (`googledrive/read-file.js`, `github/read-file.js`):
   a large file went straight into the model context, and Drive ran
   `String(data)` on binary files (garbage). Fixed: `MAX_CONTENT_CHARS =
   50000` — longer content is truncated with `truncated: true`; binary
   content (a Buffer containing a 0x00 byte) throws a clear "not readable as
   text" error instead of returning garbage.
4. **AI SDK bridge** (`backend/src/agent/toolAdapter.js`): bridges the catalog
   to Vercel AI SDK tools. Derives safe tool ids (`gmail_send_email` — no
   spaces, only lowercase letters/digits/underscore); caps results at 50,000
   chars; returns errors as data (`{ error: ... }`) so the model can recover
   instead of throwing; and a `confirm` hook gates write tools (send/create/
   update/append) behind user approval. The catalog's display names are
   unchanged — the adapter derives the safe ids.
5. **getAuth drift test**: the `getAuth` block is duplicated in the 16 Google
   tool files (deliberate, so files copy verbatim). A test in e2e-tools.js
   extracts the block from every Google file, normalizes the toolkit prefix,
   and asserts all 16 are identical, so the copies cannot drift apart.

**Generated agents need Node >= 22.12.** `require('octokit')` works on
Node >= 22.12 (verified on Node v24.22.1); older Node may fail because recent
octokit releases are ESM-only. The generated agent's Dockerfile must use
Node >= 22.12.

**Telegram webhook caveat.** `telegram/read-messages.js` uses polling
(`getUpdates`). Do NOT set a webhook on that bot — a webhook makes
`getUpdates` fail with a 409 conflict. A webhook-based Telegram receiver is
a Phase 2 runtime consideration, not an LLM tool.

**Google OAuth verification note.** Gmail scopes are restricted/sensitive.
Serving external customers may require Google's app verification and possibly
a security assessment. Check Google's current requirements before promising
Gmail to customers. (Product note, not a code issue.)

**Google OAuth scopes (required per toolkit).** Nexora has no in-app OAuth
flow: the user mints a refresh token with their own Google OAuth client and
pastes it into the connect form. A refresh token only carries the scopes it
was created with, so it must be created with the scopes for its toolkit
below or the tools fail with 403. The authoritative list lives in
`backend/src/data/googleScopes.js` (`GOOGLE_SCOPES`, plus the combined
`ALL_GOOGLE_SCOPES` for one token shared across Google toolkits) and is
mirrored in each toolkit's refresh-token help text in the connect form.
`google-maps` is not listed — it uses an API key, not OAuth.

| Toolkit | Required scopes | Driven by |
| --- | --- | --- |
| gmail | `https://www.googleapis.com/auth/gmail.modify`, `https://mail.google.com/` | modify covers read/send/drafts/labels/trash; permanent delete (`users.messages.delete`, draft delete) requires full access `https://mail.google.com/` |
| googledrive | `https://www.googleapis.com/auth/drive` | files list/get/create/update/delete/copy/export and permissions.create on arbitrary files (`drive.file` only reaches app-created files) |
| google-sheets | `https://www.googleapis.com/auth/spreadsheets` | spreadsheets create/get/batchUpdate, values read/append/update/clear |
| googledocs | `https://www.googleapis.com/auth/documents`, `https://www.googleapis.com/auth/drive` | documents create/get/batchUpdate; delete and search run through the Drive API (files.delete / files.list) |
| google-calendar | `https://www.googleapis.com/auth/calendar` | events list/get/insert/patch/delete, calendarList, freebusy, and creating a secondary calendar |
| google-forms | `https://www.googleapis.com/auth/forms.body`, `https://www.googleapis.com/auth/forms.responses.readonly`, `https://www.googleapis.com/auth/drive` | forms.create/get, responses list/get; create also creates the backing Drive file |
| google-analytics | `https://www.googleapis.com/auth/analytics.readonly` | reporting only (runReport, runRealtimeReport, runPivotReport, batchRunReports, getMetadata) — no write tools |
| youtube | `https://www.googleapis.com/auth/youtube`, `https://www.googleapis.com/auth/youtube.upload`, `https://www.googleapis.com/auth/youtube.force-ssl` | upload needs `youtube.upload`; comments and ratings need `youtube.force-ssl`; update/delete need `youtube` (also accepted via force-ssl) |

**Reconnect note:** a refresh token created before the Phase E tool
expansion must be regenerated once with these widened scopes, or the newer
write tools will fail with 403. Existing connections do not gain scopes
retroactively — regenerate the token in the OAuth client / Playground with
the full set above and re-paste it into the connection.

## Mostly-used expansion (2026-12-01)

### zoom (built-in fetch, Server-to-Server OAuth)
- Create meeting — schedule a meeting
- List meetings — list scheduled meetings
- Get meeting — one meeting's details
- Delete meeting — delete a meeting

### calendly (built-in fetch, API token)
- List event types — the account's booking page types
- List events — scheduled events
- List invitees — who booked an event

### asana (built-in fetch, personal access token)
- List projects — all projects
- List tasks — tasks in a project
- Create task — add a task to a project
- Update task — rename, complete or edit a task

### clickup (built-in fetch, API token)
- List teams — workspaces the token can see
- List tasks — tasks in a list
- Create task — add a task to a list
- Update task — rename or change a task's status

### monday (built-in fetch, GraphQL, API token)
- List boards — all boards
- List items — items on a board
- Create item — add an item to a board

### todoist (built-in fetch, API token)
- List projects — all projects
- List tasks — active tasks, optionally by project
- Create task — add a task
- Close task — mark a task complete

### paypal (built-in fetch, OAuth client credentials)
- Create order — start a checkout order
- Get order — one order's details
- Capture order — capture payment for an approved order
- Refund capture — refund a completed capture

### square (built-in fetch, access token)
- Create payment — charge a payment source
- List payments — recent payments
- Get payment — one payment's details
- Refund payment — refund a payment

### quickbooks (built-in fetch, OAuth access token)
- Get company info — the connected company
- List invoices — query invoices
- Create invoice — invoice a customer
- Create customer — add a customer

### xero (built-in fetch, OAuth access token)
- List contacts — contacts in the organisation
- Create contact — add a contact
- List invoices — invoices in the organisation
- Create invoice — raise an accounts-receivable invoice

### mailchimp (built-in fetch, API key)
- List audiences — mailing lists
- Add subscriber — add a member to an audience
- Create campaign — draft an email campaign
- Send campaign — send a drafted campaign

### sendgrid (built-in fetch, API key)
- Send email — send mail through SendGrid
- Add contact — add a marketing contact
- List lists — marketing lists

### zendesk (built-in fetch, email + API token)
- List tickets — support tickets
- Get ticket — one ticket's details
- Update ticket — change status, priority or assignee
- Reply to ticket — post a public reply

### intercom (built-in fetch, access token)
- List conversations — inbox conversations
- Get conversation — one conversation with its parts
- Reply to conversation — reply as an admin
- Close conversation — close a conversation

### freshdesk (built-in fetch, API key)
- List tickets — support tickets
- Get ticket — one ticket's details
- Reply to ticket — reply on a ticket
- Update ticket — change status or priority

### dropbox (built-in fetch, access token; file contents as base64)
- List files — list a folder
- Upload file — upload a file
- Download file — download a file as base64
- Delete file — delete a file or folder

### onedrive (built-in fetch, Microsoft Graph access token; file contents as base64)
- List files — list drive items
- Upload file — upload a file
- Download file — download a file as base64
- Delete file — delete a drive item

### wordpress (built-in fetch, application password)
- List posts — blog posts
- Create post — publish or draft a post
- Update post — edit a post

### youtube (`googleapis`, Google OAuth)
- List channel videos — the connected channel's videos
- Get video stats — views, likes, comments for a video
- Upload video — upload a video (base64 content)
- Post comment — comment on a video

### webflow (built-in fetch, API token)
- List sites — sites on the account
- List collections — CMS collections of a site
- List items — items in a collection
- Create item — add a CMS item

### twilio (built-in fetch, account SID + auth token)
- Send SMS — send a text message
- List messages — recent messages
- Get message — one message's status and body

### elevenlabs (built-in fetch, API key)
- Text to speech — turn text into spoken audio (returns base64 audio)
- List voices — available voices

### typeform (built-in fetch, personal access token)
- List forms — all forms
- Get form — a form's structure
- List responses — submitted responses

### google-forms (`googleapis`, Google OAuth)
- Get form — a form's structure
- List responses — submitted responses

### zoho (built-in fetch, OAuth access token — Zoho CRM)
- List records — records in a module (Leads, Contacts, Deals, ...)
- Create record — add a record to a module
- Update record — change a record
- Search records — search a module by criteria

### docusign (built-in fetch, OAuth access token)
- Send envelope — send a template for signing
- List envelopes — recent envelopes
- Get envelope — one envelope's status

### google-analytics (`googleapis`, Google OAuth — GA4)
- Run report — sessions and other metrics by dimension over a date range
- Run realtime report — active users and other realtime metrics

### pdf (pdfkit + pdf-parse; no credentials)
- Generate PDF — build a simple PDF from a title and text (returns base64)
- Extract text — pull the text out of a PDF (base64 in)

### s3 (`@aws-sdk/client-s3`, access key + secret; S3-compatible endpoints supported)
- Upload file — put an object (base64 content)
- Download file — get an object as base64
- List files — list objects in a bucket
- Delete file — delete an object
- Signed URL — a temporary download link

### google-maps (built-in fetch, API key)
- Search places — find places by text query
- Place details — address, phone, rating, hours for a place
- Geocode address — turn an address into coordinates

### openai — added 2026-12-01
- Transcribe audio — Whisper speech-to-text (base64 audio in, text out)

## Count

65 toolkits, 652 tools — the original 10 toolkits / 29 tools plus the
2026-11-27 expansion batch (25 toolkits, 59 tools) plus the 2026-12-01
mostly-used batch (30 toolkits, 106 tools) plus the 2026-12-02 Phase E
full-coverage batch (449 tools added inside the same 65 toolkits).
HubSpot was removed on 2026-11-25 (replaced by Google Sheets for leads) and
re-added on 2026-11-27 at the user's word — both statements stay in this doc
as the decision record.
Auth: each service needs its own free developer account (Google Cloud project,
Slack app, GitHub OAuth app, Meta/WhatsApp Business, Telegram bot, MongoDB
Atlas cluster, Discord app, Microsoft app registration, Notion integration,
Airtable token, mail server, MySQL/PostgreSQL server, OpenAI / Anthropic /
Google AI / Hugging Face keys, local Ollama, HubSpot private app, Salesforce
connected app, Pipedrive token, Trello power-up key, Jira API token, Stripe
key, Shopify custom app, WooCommerce keys). Keys live in Nexora's own secrets
store (Phase 2), on our server.
