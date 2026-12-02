// Conversation store for a generated agent: a tiny append-only
// JSON-file store so the agent can remember earlier turns across
// messages (audit F7). One file, ./data/conversations.json relative to
// the project root, keyed by conversationId; each value is the list of
// turns ({ role: 'user' | 'assistant', content }) in order.
//
// Deliberately dependency-free and defensive: the file is created
// lazily on first append, a missing or corrupt file simply starts
// fresh, and every failure is swallowed — a broken store must never
// take a run down, it just means that run has no history.
const fs = require('fs');
const path = require('path');

const STORE_PATH = path.join(__dirname, '..', 'data', 'conversations.json');

// Cap per conversation so a long-lived agent's file cannot grow
// without bound; the runner only ever reads the last ~10 turns.
const MAX_TURNS_PER_CONVERSATION = 200;

function loadAll() {
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch (err) {
    // Missing or corrupt file: start fresh.
  }
  return {};
}

function saveAll(all) {
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(all));
  } catch (err) {
    // Non-fatal: history is best-effort.
  }
}

function normaliseTurn(turn) {
  if (!turn || typeof turn.content !== 'string') return null;
  return {
    role: turn.role === 'assistant' ? 'assistant' : 'user',
    content: turn.content,
  };
}

// The stored turns for one conversation, oldest first. [] when the
// conversation is unknown or the store cannot be read.
function getHistory(conversationId) {
  if (!conversationId) return [];
  const all = loadAll();
  const turns = Array.isArray(all[conversationId])
    ? all[conversationId]
    : [];
  return turns.map(normaliseTurn).filter(Boolean);
}

// Append one turn. Never throws.
function appendTurn(conversationId, role, content) {
  if (!conversationId || typeof content !== 'string' || !content) return;
  try {
    const all = loadAll();
    const turns = Array.isArray(all[conversationId])
      ? all[conversationId]
      : [];
    turns.push({
      role: role === 'assistant' ? 'assistant' : 'user',
      content,
      at: Date.now(),
    });
    all[conversationId] =
      turns.length > MAX_TURNS_PER_CONVERSATION
        ? turns.slice(-MAX_TURNS_PER_CONVERSATION)
        : turns;
    saveAll(all);
  } catch (err) {
    // Non-fatal: history is best-effort.
  }
}

module.exports = { getHistory, appendTurn, STORE_PATH };
