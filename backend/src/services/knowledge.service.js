const pdfParse = require('pdf-parse');
const KnowledgeDocument = require('../models/KnowledgeDocument');
const KnowledgeChunk = require('../models/KnowledgeChunk');
const { embedText, cosineSimilarity } = require('./chat.service');

// --- Knowledge base (Phase 2E, Workstream 1) ---
// Owners upload documents (PDF / text / Markdown) to an agent; the text
// is chunked and embedded, and at chat time the most relevant chunks are
// retrieved by embedding cosine similarity and appended to the system
// prompt as a labelled block — the same layered-RAG pattern chat.service
// uses for conversation memory. Everything here is best-effort at read
// time: retrieval never throws into the chat path.

const CHUNK_SIZE = 1000;
const CHUNK_OVERLAP = 150;

// Split text into ~CHUNK_SIZE character windows with ~CHUNK_OVERLAP
// characters shared between neighbours. When a window does not reach
// the end of the text, its end is pulled back to the last paragraph,
// sentence, or word boundary in the back half of the window when one is
// cheap to find. Never produces empty chunks.
function chunkText(text) {
  const clean = String(text || '').replace(/\r\n/g, '\n');
  if (!clean.trim()) return [];
  const chunks = [];
  let start = 0;
  while (start < clean.length) {
    // Skip leading whitespace so no chunk starts blank.
    while (start < clean.length && /\s/.test(clean[start])) start += 1;
    if (start >= clean.length) break;
    let end = Math.min(start + CHUNK_SIZE, clean.length);
    if (end < clean.length) {
      const floor = start + Math.floor(CHUNK_SIZE / 2);
      const tail = clean.slice(floor, end);
      let breakAt = tail.lastIndexOf('\n\n');
      if (breakAt === -1) breakAt = tail.lastIndexOf('\n');
      if (breakAt === -1) {
        // Last sentence end followed by whitespace.
        const sentence = Math.max(
          tail.lastIndexOf('. '),
          tail.lastIndexOf('! '),
          tail.lastIndexOf('? ')
        );
        breakAt = sentence === -1 ? -1 : sentence + 1;
      }
      if (breakAt === -1) breakAt = tail.lastIndexOf(' ');
      if (breakAt > 0) end = floor + breakAt;
    }
    const chunk = clean.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= clean.length) break;
    const next = end - CHUNK_OVERLAP;
    start = next > start ? next : end;
  }
  return chunks;
}

// Extract readable text from an uploaded file buffer. PDF goes through
// pdf-parse; plain text and Markdown are decoded as UTF-8. Anything
// else is a clean 400 — the caller surfaces it as a user-facing error.
async function extractText(buffer, { mime, filename } = {}) {
  const type = String(mime || '').toLowerCase();
  const name = String(filename || '').toLowerCase();
  if (type === 'application/pdf' || name.endsWith('.pdf')) {
    // pdf-parse's bundled pdf.js misreads pooled Node Buffers: small
    // uploads are slices of a shared slab with a non-zero byteOffset,
    // and pdf.js reads the wrong bytes ("bad XRef entry"). Hand it an
    // exact Uint8Array copy of the upload instead.
    const { text } = await pdfParse(new Uint8Array(buffer));
    return text || '';
  }
  if (
    type === 'text/plain' ||
    type === 'text/markdown' ||
    type === 'text/x-markdown' ||
    name.endsWith('.txt') ||
    name.endsWith('.md') ||
    name.endsWith('.markdown')
  ) {
    return buffer.toString('utf8');
  }
  const err = new Error(
    'Unsupported file type. Please upload a PDF, text, or Markdown file.'
  );
  err.status = 400;
  throw err;
}

// Ingest one uploaded file: extract its text, chunk it, embed each
// chunk, and store the document + chunk records. `embedFn` is
// injectable (tests pass a fake embedder); it defaults to chat.service's
// embedText. A chunk whose embedding comes back null is still stored,
// without an embedding — retrieval simply skips it. A file with no
// readable text is a 400.
async function ingestDocument({ agent, ownerId, filename, mime, size, buffer, embedFn }) {
  const text = await extractText(buffer, { mime, filename });
  if (!text || !text.trim()) {
    const err = new Error('No readable text found in that file.');
    err.status = 400;
    throw err;
  }
  const agentId = agent && agent._id ? agent._id : agent;
  const embed = typeof embedFn === 'function' ? embedFn : embedText;
  const pieces = chunkText(text);

  const document = await KnowledgeDocument.create({
    agent: agentId,
    owner: ownerId,
    filename,
    mime,
    size,
    chunkCount: 0,
  });

  const chunkDocs = [];
  for (let i = 0; i < pieces.length; i += 1) {
    let embedding = null;
    try {
      embedding = await embed(pieces[i]);
    } catch (err) {
      embedding = null;
    }
    chunkDocs.push({
      document: document._id,
      agent: agentId,
      owner: ownerId,
      index: i,
      text: pieces[i],
      ...(Array.isArray(embedding) && embedding.length ? { embedding } : {}),
    });
  }
  if (chunkDocs.length) await KnowledgeChunk.insertMany(chunkDocs);
  document.chunkCount = chunkDocs.length;
  await document.save();
  return document;
}

// Normalise the owner argument (A2-F2): callers may pass a bare user
// id (string/ObjectId) or an options-shaped { ownerId } / { owner }.
function normaliseOwnerId(ownerArg) {
  if (!ownerArg) return null;
  if (
    typeof ownerArg === 'object' &&
    !(ownerArg instanceof require('mongoose').Types.ObjectId) &&
    ('ownerId' in ownerArg || 'owner' in ownerArg)
  ) {
    return ownerArg.ownerId || ownerArg.owner || null;
  }
  return ownerArg;
}

// Score one agent's embedded chunks against the query embedding and
// return the top-K, best first. Each returned chunk carries its
// document's filename (populated, and also joined onto `filename`).
// A2-F2: when an owner is supplied (the chat path passes the
// requester's id), retrieval is scoped to chunks THAT user owns — one
// user's documents never surface in another user's chat. Callers that
// pass no owner keep the previous agent-only behaviour.
async function retrieveRelevantChunks(agentId, queryEmbedding, topK = 4, ownerArg = null) {
  if (!agentId || !queryEmbedding?.length) return [];
  const filter = { agent: agentId };
  const ownerId = normaliseOwnerId(ownerArg);
  if (ownerId) filter.owner = ownerId;
  const chunks = await KnowledgeChunk.find(filter).populate(
    'document',
    'filename'
  );
  return chunks
    .filter((chunk) => chunk.embedding?.length)
    .map((chunk) => ({
      chunk,
      score: cosineSimilarity(queryEmbedding, chunk.embedding),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map(({ chunk }) => {
      if (chunk.document && chunk.document.filename) {
        chunk.filename = chunk.document.filename;
      }
      return chunk;
    });
}

// The retrieved chunks as a labelled block for the system prompt. The
// framing states plainly that these are facts from documents the owner
// uploaded, so the model treats them as grounding for its answers.
function buildKnowledgeBlock(chunks) {
  if (!chunks?.length) return '';
  const lines = chunks.map((chunk) => {
    const filename =
      chunk.filename ||
      (chunk.document && typeof chunk.document === 'object'
        ? chunk.document.filename
        : '') ||
      'document';
    return `- [${filename}] ${chunk.text}`;
  });
  return (
    "Knowledge from this agent's documents (facts from documents the owner uploaded — use them to answer when they are relevant):\n" +
    lines.join('\n')
  );
}

// Chat-path helper: resolve an embedding (the caller's, or one computed
// from the message via embedFn/embedText), retrieve, and build the
// block. NEVER throws — any failure returns '' and the chat runs
// without the knowledge base, exactly as before.
async function retrieveKnowledgeBlock({
  agentId,
  message,
  queryEmbedding,
  embedFn,
  topK = 4,
  ownerId = null,
  owner = null,
} = {}) {
  try {
    let embedding = queryEmbedding;
    if (!embedding?.length) {
      const embed = typeof embedFn === 'function' ? embedFn : embedText;
      embedding = await embed(message);
    }
    if (!embedding?.length) return '';
    const chunks = await retrieveRelevantChunks(
      agentId,
      embedding,
      topK,
      ownerId || owner || null
    );
    return buildKnowledgeBlock(chunks);
  } catch (err) {
    return '';
  }
}

module.exports = {
  CHUNK_SIZE,
  CHUNK_OVERLAP,
  chunkText,
  extractText,
  ingestDocument,
  retrieveRelevantChunks,
  buildKnowledgeBlock,
  retrieveKnowledgeBlock,
};
