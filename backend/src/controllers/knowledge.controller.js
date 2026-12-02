const multer = require('multer');
const Agent = require('../models/Agent');
const KnowledgeDocument = require('../models/KnowledgeDocument');
const KnowledgeChunk = require('../models/KnowledgeChunk');
const knowledgeService = require('../services/knowledge.service');

// Audit contract (services/audit.service): record({ owner, action,
// targetType, targetId, agent, summary, metadata }) → a Promise that
// never throws. Required lazily so this module still loads if the
// audit service has not landed yet; auditing is best-effort.
let auditRecordFn = null;
try {
  auditRecordFn = require('../services/audit.service').record;
} catch (err) {
  auditRecordFn = null;
}
async function recordAudit(entry) {
  try {
    if (!auditRecordFn) {
      auditRecordFn = require('../services/audit.service').record;
    }
    if (auditRecordFn) await auditRecordFn(entry);
  } catch (err) {
    // Auditing never blocks the request.
  }
}

// Knowledge documents belong to the agent's owner, and to everyone
// else they are invisible: a missing, prebuilt, or foreign agent is
// the same 404, exactly like the agent does not exist (the version
// controller's rule).
async function loadOwnedAgent(req, res) {
  const agent = await Agent.findById(req.params.agentId);
  if (
    !agent ||
    agent.isPrebuilt ||
    !agent.owner ||
    agent.owner.toString() !== req.user._id.toString()
  ) {
    res.status(404).json({ error: 'Agent not found' });
    return null;
  }
  return agent;
}

// File-type agreement (audit Area 2 F13): the client-supplied MIME
// type and the filename extension must AGREE on the file kind — the
// old "either signal matches" check let a non-PDF named *.pdf (or a
// PDF claiming to be text) straight through to the parser. Markdown
// files are commonly served as text/plain, so .md/.markdown accept
// that MIME as their kind too.
function kindFromExtension(name) {
  if (name.endsWith('.pdf')) return 'pdf';
  if (name.endsWith('.txt')) return 'txt';
  if (name.endsWith('.md') || name.endsWith('.markdown')) return 'md';
  return null;
}

function kindFromMime(type) {
  if (type === 'application/pdf') return 'pdf';
  if (type === 'text/plain') return 'txt';
  if (type === 'text/markdown' || type === 'text/x-markdown') return 'md';
  return null;
}

function isAcceptedFile(file) {
  const type = String(file.mimetype || '').toLowerCase();
  const name = String(file.originalname || '').toLowerCase();
  const extKind = kindFromExtension(name);
  const mimeKind = kindFromMime(type);
  if (!extKind || !mimeKind) return false;
  if (extKind === mimeKind) return true;
  // A Markdown file declared as plain text is the same kind in practice.
  return extKind === 'md' && mimeKind === 'txt';
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (isAcceptedFile(file)) return cb(null, true);
    const err = new Error(
      'Unsupported file type. Please upload a PDF, text, or Markdown file.'
    );
    err.status = 400;
    return cb(err);
  },
});

// Multer errors (file too large, wrong type) become clean 400 JSON
// here, not the global 500 handler.
function runUpload(req, res) {
  return new Promise((resolve) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        const message =
          err.code === 'LIMIT_FILE_SIZE'
            ? 'That file is too large. The limit is 10 MB.'
            : err.message || 'That file could not be uploaded.';
        res.status(400).json({ error: message });
        return resolve(false);
      }
      return resolve(true);
    });
  });
}

// POST /api/agents/:agentId/knowledge — upload one document (PDF, text,
// or Markdown, up to 10 MB); its text is chunked and embedded so the
// agent's chats can answer from it.
async function uploadDocument(req, res, next) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const ok = await runUpload(req, res);
    if (!ok) return;
    if (!req.file) {
      return res.status(400).json({ error: 'A file is required.' });
    }
    // PDF magic bytes (audit Area 2 F13): a file claiming to be a PDF
    // must actually start with the %PDF- signature — MIME and extension
    // are both client-controlled, the bytes are not so easily faked.
    const isPdfUpload =
      kindFromExtension(String(req.file.originalname || '').toLowerCase()) ===
      'pdf';
    if (isPdfUpload) {
      const head = req.file.buffer
        ? req.file.buffer.subarray(0, 5).toString('latin1')
        : '';
      if (head !== '%PDF-') {
        return res.status(400).json({
          error:
            'Invalid PDF file: the uploaded file does not start with a PDF signature (%PDF-). Please upload a real PDF.',
        });
      }
    }
    let document;
    try {
      document = await knowledgeService.ingestDocument({
        agent,
        ownerId: req.user._id,
        filename: req.file.originalname,
        mime: req.file.mimetype,
        size: req.file.size,
        buffer: req.file.buffer,
      });
    } catch (err) {
      // A corrupt PDF makes pdf-parse throw an error with no status;
      // that is the uploader's bad file, not a server fault — surface
      // it as a named 400 instead of falling through to the 500
      // handler (audit Area 2 F13).
      if (isPdfUpload && !(err && err.status)) {
        return res.status(400).json({
          error: `Could not parse that PDF file (${err && err.message ? err.message : 'invalid PDF'}). The file may be corrupt or not a real PDF.`,
        });
      }
      throw err;
    }
    await recordAudit({
      owner: req.user._id,
      action: 'knowledge.uploaded',
      targetType: 'knowledge',
      targetId: document._id.toString(),
      agent: agent._id,
      summary: `Uploaded ${document.filename} to agent ${agent.name}'s knowledge base.`,
      metadata: {
        filename: document.filename,
        mime: document.mime,
        size: document.size,
        chunkCount: document.chunkCount,
      },
    });
    return res.status(201).json({ document });
  } catch (err) {
    if (err && err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
}

// GET /api/agents/:agentId/knowledge — the agent's documents (metadata
// only, no chunk text), newest first.
async function listDocuments(req, res, next) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const documents = await KnowledgeDocument.find({ agent: agent._id }).sort({
      createdAt: -1,
    });
    return res.json({ documents });
  } catch (err) {
    return next(err);
  }
}

// DELETE /api/agents/:agentId/knowledge/:docId — remove the document
// and all of its chunks. A document that is not this agent's is a 404.
async function deleteDocument(req, res, next) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const document = await KnowledgeDocument.findOne({
      _id: req.params.docId,
      agent: agent._id,
    });
    if (!document) {
      return res.status(404).json({ error: 'Document not found' });
    }
    await KnowledgeChunk.deleteMany({ document: document._id });
    await document.deleteOne();
    await recordAudit({
      owner: req.user._id,
      action: 'knowledge.deleted',
      targetType: 'knowledge',
      targetId: document._id.toString(),
      agent: agent._id,
      summary: `Deleted ${document.filename} from agent ${agent.name}'s knowledge base.`,
      metadata: { filename: document.filename },
    });
    return res.json({ message: 'Document deleted' });
  } catch (err) {
    return next(err);
  }
}

module.exports = { uploadDocument, listDocuments, deleteDocument };
