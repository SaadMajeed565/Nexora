import { useEffect, useState } from 'react';
import { getAgentModel, setAgentModel } from '../services/model.service';

export default function ModelPanel({ agentId }) {
  const [model, setModel] = useState('');
  const [options, setOptions] = useState([]);
  const [resolvedModel, setResolvedModel] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getAgentModel(agentId)
      .then((loaded) => {
        if (cancelled) return;
        setModel(loaded.model || '');
        setOptions(loaded.options || []);
        setResolvedModel(loaded.resolvedModel || '');
      })
      .catch(() => {
        if (!cancelled) setError('Could not load model settings.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await setAgentModel(agentId, model);
      setModel(result.model || '');
      setOptions(result.options || []);
      setResolvedModel(result.resolvedModel || '');
      setNotice('Model saved.');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not save the model.');
    } finally {
      setSaving(false);
    }
  }

  // The agent's current model is always selectable, even when it is
  // not one of the platform suggestions.
  const selectOptions =
    model && !options.includes(model) ? [...options, model] : options;

  return (
    <section className="nx-panel mt-5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="nx-eyebrow">Model</p>
          <p className="mt-1 text-sm text-ink-muted">
            Choose which Gemini model this agent runs on, or leave it on the platform default.
          </p>
        </div>
      </div>

      {error && <p className="nx-alert-error mt-3">{error}</p>}
      {notice && !error && <p className="mt-3 text-sm text-ink-muted">{notice}</p>}

      {loading && <p className="mt-3 text-sm text-ink-muted">Loading model settings…</p>}

      {!loading && (
        <>
          <div className="mt-4">
            <p className="nx-label">Model</p>
            <select
              className="nx-select mt-2"
              value={model}
              onChange={(e) => {
                setNotice('');
                setModel(e.target.value);
              }}
              disabled={saving}
            >
              <option value="">Platform default</option>
              {selectOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            {resolvedModel && (
              <p className="mt-2 text-sm text-ink-muted">
                Currently resolves to: {resolvedModel}
              </p>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSave}
              className="nx-btn-primary shrink-0"
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
