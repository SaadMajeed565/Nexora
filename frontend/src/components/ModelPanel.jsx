import { useEffect, useState } from 'react';
import { getAgentModel, setAgentModel } from '../services/model.service';

export default function ModelPanel({ agentId, refreshSignal, onRefresh }) {
  const [model, setModel] = useState('');
  const [options, setOptions] = useState([]);
  const [resolvedModel, setResolvedModel] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // F2: track whether a GET has ever succeeded. Save stays disabled
  // until then, so a failed load can never overwrite real settings
  // with the form's defaults ('' would clear the override server-side).
  const [loadFailed, setLoadFailed] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getAgentModel(agentId)
      .then((loaded) => {
        if (cancelled) return;
        setModel(loaded.model || '');
        setOptions(loaded.options || []);
        setResolvedModel(loaded.resolvedModel || '');
        setLoadFailed(false);
        setHasLoaded(true);
      })
      .catch(() => {
        if (!cancelled) {
          setError('Could not load model settings.');
          setLoadFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, refreshSignal]);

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
      if (onRefresh) onRefresh();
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
              disabled={saving || loadFailed || !hasLoaded}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
            {loadFailed && (
              <span className="text-sm text-ink-muted">
                Save is disabled until model settings load successfully.
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
