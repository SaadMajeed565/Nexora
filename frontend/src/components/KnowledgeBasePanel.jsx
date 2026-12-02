import { useEffect, useRef, useState } from 'react';
import {
  uploadDocument,
  listDocuments,
  deleteDocument,
} from '../services/knowledge.service';

function formatDateTime(at) {
  if (!at) return '';
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? String(at) : date.toLocaleString();
}

function formatSize(bytes) {
  if (bytes === null || bytes === undefined || Number.isNaN(Number(bytes))) return '';
  const size = Number(bytes);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function KnowledgeBasePanel({ agentId, refreshSignal, onRefresh }) {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const fileInputRef = useRef(null);

  // F1: refetch when the shared refresh signal changes.
  useEffect(() => {
    let cancelled = false;
    listDocuments(agentId)
      .then((loaded) => {
        if (!cancelled) setDocuments(loaded || []);
      })
      .catch(() => {
        if (!cancelled) setError('Could not load documents.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, refreshSignal]);

  async function handleUpload() {
    if (uploading) return;
    if (!file) {
      setError('Choose a file to upload first.');
      return;
    }
    setUploading(true);
    setError('');
    setNotice('');
    try {
      const document = await uploadDocument(agentId, file);
      setDocuments((current) => [document, ...current]);
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setNotice(`Uploaded ${document.filename} — this agent can now answer from it.`);
      if (onRefresh) onRefresh();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not upload that file.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(doc) {
    if (deletingId) return;
    if (!window.confirm(`Delete ${doc.filename}? The agent will no longer answer from it.`)) {
      return;
    }
    setDeletingId(doc._id);
    setError('');
    setNotice('');
    try {
      await deleteDocument(agentId, doc._id);
      setDocuments((current) => current.filter((d) => d._id !== doc._id));
      setNotice(`Deleted ${doc.filename}.`);
      if (onRefresh) onRefresh();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not delete that document.');
    } finally {
      setDeletingId('');
    }
  }

  return (
    <section className="nx-panel mt-5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="nx-eyebrow">Knowledge base</p>
          <p className="mt-1 text-sm text-ink-muted">
            Upload documents and this agent will use them to ground its chat
            answers. PDF, text, or Markdown, up to 10 MB each.
          </p>
        </div>
      </div>

      {error && <p className="nx-alert-error mt-3">{error}</p>}
      {notice && !error && <p className="mt-3 text-sm text-ink-muted">{notice}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.txt,.md,.markdown"
          onChange={(e) => {
            setError('');
            setNotice('');
            setFile(e.target.files?.[0] || null);
          }}
          className="text-sm text-ink"
        />
        <button
          type="button"
          onClick={handleUpload}
          className="nx-btn-primary shrink-0"
          disabled={uploading || !file}
        >
          {uploading ? 'Uploading…' : 'Upload'}
        </button>
      </div>

      {loading && <p className="mt-3 text-sm text-ink-muted">Loading documents…</p>}
      {!loading && !documents.length && !error && (
        <p className="mt-3 text-sm text-ink-muted">
          No documents yet — upload one and this agent can answer from it.
        </p>
      )}

      {documents.length > 0 && (
        <ul className="mt-4 space-y-2">
          {documents.map((doc) => (
            <li key={doc._id} className="nx-row">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">{doc.filename}</p>
                <p className="mt-0.5 text-sm text-ink-muted">
                  {[
                    formatSize(doc.size),
                    `${doc.chunkCount || 0} chunk${doc.chunkCount === 1 ? '' : 's'}`,
                    formatDateTime(doc.createdAt),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(doc)}
                className="nx-btn-secondary shrink-0"
                disabled={Boolean(deletingId)}
              >
                {deletingId === doc._id ? 'Deleting…' : 'Delete'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
