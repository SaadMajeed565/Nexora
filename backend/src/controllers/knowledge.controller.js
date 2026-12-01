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

const ACCEPTED_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
]);
const ACCEPTED_EXTENSIONS = ['.pdf', '.txt', '.md', '.markdown'];

function isAcceptedFile(file) {
  const type = String(file.mimetype || '').toLowerCase();
  const name = String(file.originalname || '').toLowerCase();
  return (
    ACCEPTED_MIMES.has(type) ||
    ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext))
  );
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
    const document = await knowledgeService.ingestDocument({
      agent,
      ownerId: req.user._id,
      filename: req.file.originalname,
      mime: req.file.mimetype,
      size: req.file.size,
      buffer: req.file.buffer,
    });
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
