// src/agent/toolSearch.js
// Tool search for chat: keeps the model's tool list small no matter how
// large the catalog grows. Handing the model every tool of every platform
// an agent uses costs thousands of schema tokens per call and makes tool
// choice worse, so when an agent's runnable set is large, each chat turn
// first ranks the tools against the conversation and attaches only the
// best few (plus any tool already used in this conversation, so chained
// work keeps its tools across turns).
//
// Ranking = the same embedding cosine similarity the chat memory (RAG)
// uses, with a plain word-overlap score as a boost and as the fallback
// when embeddings are unavailable (no key, quota, network). Selection is
// failure-safe throughout: any error, or a ranking with no signal at
// all, returns the full set — exactly the pre-tool-search behaviour.
// Agents whose runnable set is at or under the threshold are untouched.
const { toolId } = require('./toolAdapter');

const TOOL_SEARCH_THRESHOLD = 12;
const TOOL_SEARCH_TOP_K = 10;
const MAX_STICKY_PER_CONVERSATION = 24;
const MAX_STICKY_CONVERSATIONS = 500;

// Tool embeddings never change at runtime (the catalog is static), so
// they are computed once per tool and cached for the process lifetime.
// Only successes are cached; a failed embedding is retried next turn.
const embeddingCache = new Map();

// Tools a conversation has already used, per conversation. In-memory on
// purpose: losing it on a restart only means one turn re-ranks from the
// message alone, which the ranking already handles.
const stickyByConversation = new Map();

function noteToolsUsed(conversationId, ids) {
  if (!conversationId || !Array.isArray(ids) || !ids.length) return;
  let set = stickyByConversation.get(conversationId);
  if (!set) {
    if (stickyByConversation.size >= MAX_STICKY_CONVERSATIONS) {
      stickyByConversation.delete(stickyByConversation.keys().next().value);
    }
    set = new Set();
    stickyByConversation.set(conversationId, set);
  }
  for (const id of ids) {
    if (typeof id !== 'string' || !id) continue;
    set.delete(id);
    set.add(id);
  }
  while (set.size > MAX_STICKY_PER_CONVERSATION) {
    set.delete(set.values().next().value);
  }
}

function getStickyToolIds(conversationId) {
  const set = conversationId ? stickyByConversation.get(conversationId) : null;
  return set ? [...set] : [];
}

// embedText lives in chat.service, which (through chatTools) loads this
// file — requiring it lazily at call time gets the finished module and
// keeps the load order acyclic.
async function defaultEmbed(text) {
  const { embedText } = require('../services/chat.service');
  return embedText(text);
}

function cosineSimilarity(a, b) {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function tokenize(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2)
  );
}

// Share of the query's words that appear in the tool's own text. Crude,
// free, and deterministic — a boost on top of the embedding score, and
// the whole ranking when embeddings are unavailable.
function lexicalScore(queryTokens, tool) {
  if (!queryTokens.size) return 0;
  const text = `${tool.toolkit} ${tool.name} ${tool.description}`.toLowerCase();
  let hits = 0;
  for (const token of queryTokens) {
    if (text.includes(token)) hits += 1;
  }
  return hits / queryTokens.size;
}

function toolText(tool) {
  return `${tool.toolkit} — ${tool.name}: ${tool.description}`;
}

async function embedTool(tool, embedFn) {
  const id = toolId(tool);
  if (embeddingCache.has(id)) return embeddingCache.get(id);
  const vector = await embedFn(toolText(tool));
  if (Array.isArray(vector) && vector.length) {
    embeddingCache.set(id, vector);
    return vector;
  }
  return null;
}

// Pick the tools one chat turn should see. Returns the input array
// unchanged when the set is small, when there is no query signal, or on
// any failure; otherwise the top-K ranked tools plus the conversation's
// sticky tools.
async function selectToolsForChat({
  tools,
  query,
  stickyIds = [],
  topK = TOOL_SEARCH_TOP_K,
  threshold = TOOL_SEARCH_THRESHOLD,
  embedFn,
} = {}) {
  if (!Array.isArray(tools) || tools.length <= threshold) return tools || [];
  try {
    const embed = embedFn || defaultEmbed;
    const queryVector = query ? await embed(query) : null;
    const queryTokens = tokenize(query);
    const scored = [];
    for (const tool of tools) {
      let score = lexicalScore(queryTokens, tool) * 0.5;
      if (queryVector) {
        const vector = await embedTool(tool, embed);
        if (vector) score += cosineSimilarity(queryVector, vector);
      }
      scored.push({ tool, score });
    }
    scored.sort((a, b) => b.score - a.score);
    if (!scored.length || scored[0].score <= 0) return tools;
    const picked = new Map();
    for (const entry of scored.slice(0, topK)) {
      picked.set(toolId(entry.tool), entry.tool);
    }
    const sticky = new Set(stickyIds);
    for (const tool of tools) {
      if (sticky.has(toolId(tool))) picked.set(toolId(tool), tool);
    }
    return [...picked.values()];
  } catch (err) {
    return tools;
  }
}

function __clearForTests() {
  embeddingCache.clear();
  stickyByConversation.clear();
}

module.exports = {
  selectToolsForChat,
  noteToolsUsed,
  getStickyToolIds,
  TOOL_SEARCH_THRESHOLD,
  TOOL_SEARCH_TOP_K,
  __clearForTests,
};
