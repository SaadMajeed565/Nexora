// Conversation + dedupe store for a generated agent.
//
// One JSON file (data/conversations.json under the project root, or
// AGENT_DATA_DIR when set) holding two keyspaces:
//   conversations: { [sender]: [{ role, content, at }] }  — per-sender
//     history, keyed ONLY by a verified/caller-supplied sender identity
//     (the server refuses sender-less runs, so there is no shared
//     bucket). Bounded to the last 50 turns per conversation.
//   seen: { [messageId]: { at, outcome } } — provider message ids that
//     have already been processed, so a redelivered WhatsApp message
//     (Meta delivers at-least-once) never re-runs the agent or re-sends.
//
// Writes are atomic (write a temp file, then rename over the target) so
// a crash mid-write cannot corrupt the store, and the parsed state is
// cached in memory so a run does not re-read/rewrite the whole file per
// message. A missing or corrupt file starts fresh. The store never
// throws into a run: history is best-effort, but dedupe reads fail
// closed in the caller (see server.js) only for webhook redeliveries.
//
// The on-disk shape is versioned ({ version: 2, conversations, seen });
// the pre-loop shape (a bare { conversationId: [turns] } map) is still
// read and migrated in memory.
const fs = require('fs');
const path = require('path');

const DATA_DIR =
  process.env.AGENT_DATA_DIR || path.join(__dirname, '..', 'data');
const STORE_PATH = path.join(DATA_DIR, 'conversations.json');

const MAX_TURNS_PER_CONVERSATION = 50;
const MAX_SEEN_IDS = 5000;

let cache = null;

function emptyState() {
  return { version: 2, conversations: {}, seen: {} };
}

function loadAll() {
  if (cache) return cache;
  let state = emptyState();
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      if (parsed.conversations && typeof parsed.conversations === 'object') {
        state.conversations = parsed.conversations;
        if (parsed.seen && typeof parsed.seen === 'object') {
          state.seen = parsed.seen;
        }
      } else {
        // Legacy shape: the whole object was the conversation map.
        state.conversations = parsed;
      }
    }
  } catch (err) {
    // Missing or corrupt file: start fresh.
  }
  cache = state;
  return cache;
}

function saveAll() {
  const state = loadAll();
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    const tmp = `${STORE_PATH}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, STORE_PATH);
  } catch (err) {
    // Non-fatal: persistence is best-effort.
  }
}

function normaliseTurn(turn) {
  if (!turn || typeof turn.content !== 'string') return null;
  return {
    role: turn.role === 'assistant' ? 'assistant' : 'user',
    content: turn.content,
  };
}

// The stored turns for one sender, oldest first. [] when unknown.
function getHistory(conversationId) {
  if (!conversationId) return [];
  const all = loadAll();
  const turns = Array.isArray(all.conversations[conversationId])
    ? all.conversations[conversationId]
    : [];
  return turns.map(normaliseTurn).filter(Boolean);
}

// Append one turn for one sender. Never throws.
function appendTurn(conversationId, role, content) {
  if (!conversationId || typeof content !== 'string' || !content) return;
  try {
    const all = loadAll();
    const turns = Array.isArray(all.conversations[conversationId])
      ? all.conversations[conversationId]
      : [];
    turns.push({
      role: role === 'assistant' ? 'assistant' : 'user',
      content,
      at: Date.now(),
    });
    all.conversations[conversationId] =
      turns.length > MAX_TURNS_PER_CONVERSATION
        ? turns.slice(-MAX_TURNS_PER_CONVERSATION)
        : turns;
    saveAll();
  } catch (err) {
    // Non-fatal: history is best-effort.
  }
}

// --- Message-id dedupe -------------------------------------------------

function hasSeen(messageId) {
  if (!messageId) return false;
  const all = loadAll();
  return Object.prototype.hasOwnProperty.call(all.seen, String(messageId));
}

function getSeen(messageId) {
  if (!messageId) return null;
  const all = loadAll();
  return all.seen[String(messageId)] || null;
}

// Record a provider message id as processed. Prunes the oldest entries
// once the set grows past MAX_SEEN_IDS so the file stays bounded.
function markSeen(messageId, outcome) {
  if (!messageId) return;
  try {
    const all = loadAll();
    all.seen[String(messageId)] = {
      at: Date.now(),
      outcome: outcome || 'completed',
    };
    const ids = Object.keys(all.seen);
    if (ids.length > MAX_SEEN_IDS) {
      ids
        .sort((a, b) => (all.seen[a].at || 0) - (all.seen[b].at || 0))
        .slice(0, ids.length - MAX_SEEN_IDS)
        .forEach((id) => delete all.seen[id]);
    }
    saveAll();
  } catch (err) {
    // Non-fatal in-process (the in-memory cache still holds the id for
    // this process lifetime, which covers in-flight redeliveries).
  }
}

module.exports = {
  getHistory,
  appendTurn,
  hasSeen,
  getSeen,
  markSeen,
  STORE_PATH,
};
