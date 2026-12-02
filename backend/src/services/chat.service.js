const { streamText, embed, stepCountIs } = require('ai');
const { createGoogleGenerativeAI } = require('@ai-sdk/google');
const { buildChatTools } = require('../agent/chatTools');
const { resolveModel } = require('./modelRouter.service');
const { getStickyToolIds } = require('../agent/toolSearch');

// The text tool search ranks against: the last two user messages plus
// the last assistant reply, so a short follow-up ("yes, refund it")
// still carries the topic it refers to. Capped so the embedding input
// stays small.
function buildToolQuery(history) {
  if (!Array.isArray(history)) return '';
  const picked = [];
  let users = 0;
  let assistants = 0;
  for (let i = history.length - 1; i >= 0 && (users < 2 || assistants < 1); i--) {
    const m = history[i];
    if (!m || typeof m.content !== 'string') continue;
    if (m.role === 'user' && users < 2) {
      picked.unshift(m.content);
      users += 1;
    } else if (m.role === 'assistant' && assistants < 1) {
      picked.unshift(m.content);
      assistants += 1;
    }
  }
  return picked.join('\n').slice(0, 1200);
}

// The agent's identity becomes the system prompt: name, description,
// capabilities, tools, workflow, and fallback — in plain sentences. Tool
// descriptions have trailing periods stripped so the sentence never ends
// with "..". The agent's platforms also run LIVE in chat (user decision
// 2026-11-28): every tool of every toolkit the agent uses is attached
// for real — see agent/chatTools.js.
// Every field is read defensively: a legacy or sparse agent record can
// carry nulls (the user's DB predates the current seed), and a missing
// description must degrade to a sane default, never break the chat.
function buildSystemPrompt(agent) {
  const lines = [`You are ${agent.name || 'Assistant'}, an AI agent.`];
  if (agent.description) lines.push(agent.description);
  if (agent.capabilities?.length) {
    lines.push(`You can: ${agent.capabilities.join(', ')}.`);
  }
  if (agent.tools?.length) {
    const toolText = agent.tools
      .map(
        (t) =>
          `${t.name || 'Tool'} (${t.toolkit || 'custom'}) — ${String(t.description ?? '').replace(/\.+$/, '')}`
      )
      .join('; ');
    lines.push(`Tools you use: ${toolText}.`);
  }
  if (agent.workflow?.length) {
    const steps = agent.workflow
      .map((s, i) => `${i + 1}. ${s.name || 'Step'} (${s.type || 'step'})`)
      .join('; ');
    lines.push(`Your workflow: ${steps}. Follow it when helping.`);
  }
  if (agent.fallback) {
    lines.push(`If you cannot complete a task: ${agent.fallback}`);
  }
  lines.push('Answer in character, helpfully and concisely.');
  return lines.join('\n');
}

// --- Layered long-term memory (STRONG RAG over the conversation itself) ---
// The model sees the last RECENT_WINDOW messages verbatim; anything older
// would fall out of view, so earlier messages from the SAME conversation
// are pulled back in as a labelled block. Retrieval is HYBRID, because
// pure cosine search failed in real use: a phone number stated early in a
// long chat slid out of the window, its embedding did not rank it for the
// later "what is my phone number?" question, and the agent denied knowing
// it. Three signals now run over EVERY older message of the conversation
// (never only the embedded ones):
//   1. EXACT match — salient terms extracted from the user's latest
//      message (digit sequences of 5+ digits as typed with +, spaces or
//      dashes; quoted strings; ID-like mixed alphanumeric tokens such as
//      ZX-4815). A stored message containing one is retrieved even with a
//      missing embedding or a poor cosine score, and ranks first.
//   2. LEXICAL word overlap — content-word containment between the latest
//      message and the stored message ("phone number" in the question
//      matches "my phone number is ..." in the stored message even when
//      the embeddings are useless). This is the signal that rescues the
//      buried-number case, where the question carries no digits at all.
//   3. SEMANTIC cosine similarity against the stored embedding, where one
//      exists.
// FULL-SCAN FALLBACK: when the semantic signal is weak — no query
// embedding, no embedded older messages, or a best cosine below
// SEMANTIC_WEAK_THRESHOLD — the exact/lexical pass still runs over the
// whole older conversation (it always does), and embedded messages whose
// only signal is a non-positive cosine no longer fill slots: in that
// regime they are noise, and injecting noise is what made the agent
// confabulate. Memory is best-effort throughout: any failure inside
// retrieval degrades to the recent window alone and never breaks the
// chat, exactly as before this layer existed.
const RECENT_WINDOW = 10;
const MEMORY_TOP_K = 8;
// Best-cosine below this = the semantic signal is not trusted on its own
// (see the fallback note above). 0.5 is a mid-scale cosine for the
// embedding models in use: topical matches normally score well above it,
// while unrelated text clusters near or below it.
const SEMANTIC_WEAK_THRESHOLD = 0.5;

// text-embedding-004 is the first choice, but some keys reject it (not
// found for embedContent) — the first rejection flips the process to
// gemini-embedding-001 for good. EMBEDDING_MODEL pins an exact model and
// disables the fallback.
let embeddingModelId = process.env.EMBEDDING_MODEL || 'text-embedding-004';

async function embedText(text) {
  try {
    if (!process.env.GEMINI_API_KEY || !text || !String(text).trim()) return null;
    const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
    try {
      const { embedding } = await embed({
        model: google.embeddingModel(embeddingModelId),
        value: text,
      });
      return Array.isArray(embedding) && embedding.length ? embedding : null;
    } catch (err) {
      if (process.env.EMBEDDING_MODEL || embeddingModelId === 'gemini-embedding-001') {
        return null;
      }
      embeddingModelId = 'gemini-embedding-001';
      const { embedding } = await embed({
        model: google.embeddingModel(embeddingModelId),
        value: text,
      });
      return Array.isArray(embedding) && embedding.length ? embedding : null;
    }
  } catch (err) {
    return null;
  }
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

// --- Hybrid retrieval helpers ---

// Common words carry no retrieval signal; dropping them keeps the
// lexical score about content ("phone", "number", "order", "code").
const LEXICAL_STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'am',
  'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how',
  'i', 'me', 'my', 'we', 'our', 'you', 'your', 'he', 'she', 'it', 'its',
  'they', 'them', 'their', 'this', 'that', 'these', 'those', 'there',
  'here', 'do', 'does', 'did', 'done', 'can', 'could', 'will', 'would',
  'shall', 'should', 'may', 'might', 'must', 'please', 'tell', 'told',
  'said', 'say', 'says', 'in', 'on', 'at', 'by', 'for', 'from', 'with',
  'without', 'of', 'to', 'and', 'or', 'but', 'if', 'then', 'so', 'as',
  'not', 'no', 'yes', 'ok', 'okay', 'hi', 'hello', 'hey', 'thanks',
  'thank', 'earlier', 'before', 'ago', 'again', 'still', 'just',
  'really', 'very', 'much', 'many', 'any', 'some', 'all', 'about',
  'into', 'over', 'under', 'after', 'between', 'know', 'remember',
  'recall', 'mentioned', 'mention', 'conversation', 'message',
  'messages',
]);

// The content words of a text: lowercase alphanumeric tokens that
// contain at least one letter, length >= 2, minus stopwords. Pure digit
// tokens are excluded here — digit sequences are the exact-match pass's
// job, where their formatting is handled properly.
function contentWords(text) {
  const words = new Set();
  if (typeof text !== 'string' || !text) return words;
  for (const token of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (token.length < 2 || !/[a-z]/.test(token)) continue;
    if (LEXICAL_STOPWORDS.has(token)) continue;
    words.add(token);
  }
  return words;
}

// Lexical score in [0, 1]: the share of the query's content words that
// appear in the stored message. Containment (not Jaccard) because the
// question is short and the stored message is long — what matters is
// whether the stored message covers what the user is asking about.
function lexicalOverlap(queryWords, storedWords) {
  if (!queryWords?.size || !storedWords?.size) return 0;
  let hits = 0;
  for (const word of queryWords) {
    if (storedWords.has(word)) hits += 1;
  }
  return hits / queryWords.size;
}

// Digit sequences as people actually type them: 5+ digits in total,
// allowing a leading + and spaces, dashes, dots or parentheses between
// digits ("+92 328 1912413", "0300-1234567"). Returned digit-only, so a
// stored sequence matches however either side was spaced or dashed.
function extractDigitSequences(text) {
  if (typeof text !== 'string' || !text) return [];
  const sequences = [];
  const matches = text.match(/\+?\d(?:[\s().-]*\d){4,}/g) || [];
  for (const match of matches) {
    const digits = match.replace(/\D/g, '');
    if (digits.length >= 5) sequences.push(digits);
  }
  return sequences;
}

// Salient terms of the user's latest message, for the exact-match pass:
// digit sequences (above), quoted strings, and ID-like tokens — mixed
// letter/digit codes such as ZX-4815 or ABC123, which embeddings rank
// poorly but users ask back verbatim.
function extractSalientTerms(text) {
  const terms = { digits: extractDigitSequences(text), phrases: [], ids: [] };
  if (typeof text !== 'string' || !text) return terms;
  const quoted = text.match(/["“”]([^"“”]{3,})["“”]|['‘’]([^'‘’]{3,})['‘’]/g) || [];
  for (const q of quoted) {
    const inner = q.slice(1, -1).trim().toLowerCase();
    if (inner) terms.phrases.push(inner);
  }
  const idTokens =
    text.match(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9][A-Za-z0-9_-]{2,}\b/g) ||
    [];
  for (const token of idTokens) terms.ids.push(token.toLowerCase());
  return terms;
}

// Does a stored message contain one of the query's salient terms?
// Digit terms compare digit-only, with containment either way, so a
// number retyped with different spacing (or quoted back in part) still
// matches; phrases and IDs compare case-insensitively as substrings.
function hasExactMatch(content, contentDigits, terms) {
  if (!terms) return false;
  for (const queryDigits of terms.digits || []) {
    for (const storedDigits of contentDigits || []) {
      if (
        storedDigits === queryDigits ||
        storedDigits.includes(queryDigits) ||
        queryDigits.includes(storedDigits)
      ) {
        return true;
      }
    }
  }
  if (typeof content !== 'string' || !content) return false;
  const lower = content.toLowerCase();
  for (const phrase of terms.phrases || []) {
    if (phrase && lower.includes(phrase)) return true;
  }
  for (const id of terms.ids || []) {
    if (id && lower.includes(id)) return true;
  }
  return false;
}

// The text the exact/lexical passes rank against. In the controller flow
// the new user message has just been pushed onto the conversation, so it
// IS the last user message of the list; an explicit queryText (tests,
// other callers) always wins.
function defaultQueryText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.role === 'user' && typeof m.content === 'string' && m.content) {
      return m.content;
    }
  }
  const last = messages[messages.length - 1];
  return last && typeof last.content === 'string' ? last.content : '';
}

// Hybrid retrieval over one conversation's messages OLDER than the
// recent window; returns up to topK messages in chronological order.
// Exact matches rank first; the remaining slots fill by combined score
// (cosine, where an embedding exists, plus lexical overlap). The
// exact/lexical passes cover messages WITHOUT embeddings in every path —
// a missing embedding never makes a message invisible. When the semantic
// signal is weak (see SEMANTIC_WEAK_THRESHOLD), an embedded message with
// a non-positive cosine and no exact/lexical signal is not eligible: it
// is noise, not memory. Retrieval never crosses conversations: the
// caller passes only this conversation's messages, and only objects from
// that list are ever returned. Failure-safe: any error returns [] and
// the chat runs on the recent window alone.
function retrieveRelevantMessages(
  messages,
  queryEmbedding,
  { window = RECENT_WINDOW, topK = MEMORY_TOP_K, queryText } = {}
) {
  try {
    if (!messages?.length) return [];
    const older = messages.slice(0, Math.max(0, messages.length - window));
    if (!older.length) return [];

    const effectiveQueryText =
      typeof queryText === 'string' ? queryText : defaultQueryText(messages);
    const terms = extractSalientTerms(effectiveQueryText);
    const queryWords = contentWords(effectiveQueryText);
    const hasEmbedding = Array.isArray(queryEmbedding) && queryEmbedding.length > 0;

    const entries = older.map((message, index) => {
      const content = typeof message?.content === 'string' ? message.content : '';
      const rawCosine =
        hasEmbedding && Array.isArray(message?.embedding) && message.embedding.length
          ? cosineSimilarity(queryEmbedding, message.embedding)
          : null;
      // A corrupt stored vector (NaNs, wrong shape) reads as "no
      // semantic signal", never as a score that poisons the ranking.
      const cosine = Number.isFinite(rawCosine) ? rawCosine : null;
      const lexical = lexicalOverlap(queryWords, contentWords(content));
      const exact = hasExactMatch(content, extractDigitSequences(content), terms);
      return {
        message,
        index,
        cosine,
        lexical,
        exact,
        combined: (cosine ?? 0) + lexical,
      };
    });

    const scoredCosines = entries
      .map((entry) => entry.cosine)
      .filter((score) => typeof score === 'number');
    const bestCosine = scoredCosines.length ? Math.max(...scoredCosines) : null;
    const weakSemantic =
      !hasEmbedding || bestCosine === null || bestCosine < SEMANTIC_WEAK_THRESHOLD;

    const eligible = entries.filter((entry) => {
      if (entry.exact || entry.lexical > 0) return true;
      if (entry.cosine === null) return false;
      // Semantic-only candidate: trusted when the semantic signal is
      // strong (legacy behaviour), or when its own cosine is positive.
      return !weakSemantic || entry.cosine > 0;
    });

    return eligible
      .sort(
        (a, b) =>
          Number(b.exact) - Number(a.exact) ||
          b.combined - a.combined ||
          a.index - b.index
      )
      .slice(0, Math.max(0, topK))
      .sort((a, b) => a.index - b.index)
      .map((entry) => entry.message);
  } catch (err) {
    return [];
  }
}

// The retrieved earlier messages as a labelled block, appended to the
// system prompt so the model can use facts from earlier in this
// conversation that have fallen out of the recent window. The framing
// states plainly that these are real messages from THIS conversation —
// without it, models tend to deny remembering anything said earlier.
function buildMemoryBlock(messages) {
  if (!messages?.length) return '';
  const lines = messages.map((m) => `- ${m.role}: ${m.content}`);
  return (
    'Relevant earlier messages from this conversation ' +
    '(said before the recent messages below — treat them as part of this conversation and use them to answer):\n' +
    lines.join('\n')
  );
}

// UC-16: stream a reply from the agent. Returns the streamText result;
// the caller reads result.fullStream and saves the full text afterwards.
// memoryBlock (optional) is the retrieved long-term memory, appended to
// the system prompt. When the agent has a runnable platform, its tools
// are attached for real and the model may call them over several steps;
// tool failures degrade to talk-only, never break the chat.
async function streamChatReply(agent, history, memoryBlock = '', options = {}) {
  if (!process.env.GEMINI_API_KEY) {
    const err = new Error('AI service not configured: set GEMINI_API_KEY in backend/.env');
    err.status = 503;
    throw err;
  }
  const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
  const model = resolveModel({ task: 'chat', agent });
  let system = memoryBlock
    ? `${buildSystemPrompt(agent)}\n\n${memoryBlock}`
    : buildSystemPrompt(agent);
  // Knowledge base (Phase 2E): chunks retrieved from the agent's
  // uploaded documents, appended after the memory block. An empty or
  // absent block leaves the system prompt byte-identical to before.
  if (typeof options.knowledgeBlock === 'string' && options.knowledgeBlock) {
    system += '\n\n' + options.knowledgeBlock;
  }
  let tools = {};
  try {
    tools = await buildChatTools(agent, {
      query: buildToolQuery(history),
      stickyIds: options.conversationId
        ? getStickyToolIds(options.conversationId)
        : [],
      embedFn: options.embedFn,
      credentialsByToolkit: options.credentialsByToolkit,
    });
  } catch (err) {
    tools = {};
  }
  const hasTools = Object.keys(tools).length > 0;
  if (hasTools) {
    system +=
      '\nYou have real tools available. Use them when you need to look something up or take an action. Do not say you are searching or checking something unless you used a tool for it.';
  }
  return streamText({
    model: google(model),
    system,
    messages: history,
    ...(hasTools ? { tools, stopWhen: stepCountIs(8) } : {}),
  });
}

module.exports = {
  buildSystemPrompt,
  buildToolQuery,
  streamChatReply,
  embedText,
  cosineSimilarity,
  retrieveRelevantMessages,
  buildMemoryBlock,
  RECENT_WINDOW,
  MEMORY_TOP_K,
  SEMANTIC_WEAK_THRESHOLD,
  extractSalientTerms,
};
