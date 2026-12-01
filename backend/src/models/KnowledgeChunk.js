const mongoose = require('mongoose');

// One text chunk of a KnowledgeDocument, with its embedding vector for
// retrieval. Chunks whose embedding failed are still stored (embedding
// absent/empty) — retrieval skips them.
const knowledgeChunkSchema = new mongoose.Schema(
  {
    document: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'KnowledgeDocument',
      required: true,
    },
    agent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Agent',
      required: true,
      index: true,
    },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    index: { type: Number },
    text: { type: String, required: true },
    embedding: { type: [Number], default: undefined },
  },
  { timestamps: true }
);

module.exports = mongoose.model('KnowledgeChunk', knowledgeChunkSchema);
