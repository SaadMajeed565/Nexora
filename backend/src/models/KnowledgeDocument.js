const mongoose = require('mongoose');

// One uploaded knowledge-base document for an agent. The document's
// text lives in KnowledgeChunk records (chunked + embedded for RAG);
// this record is the metadata the UI lists.
const knowledgeDocumentSchema = new mongoose.Schema(
  {
    agent: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', required: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    filename: { type: String, required: true },
    mime: { type: String },
    size: { type: Number },
    chunkCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('KnowledgeDocument', knowledgeDocumentSchema);
