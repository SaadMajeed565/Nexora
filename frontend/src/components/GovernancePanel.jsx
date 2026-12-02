import { useEffect, useState } from 'react';
import { getGovernance, updateGovernance } from '../services/governance.service';

const WRITE_POLICIES = [
  { value: 'allow', label: 'Allow writes' },
  {
    value: 'confirm',
    label: 'Confirm (blocks in chat — approval prompt not available yet)',
  },
  { value: 'deny', label: 'Deny writes' },
];

export default function GovernancePanel({ agentId, refreshSignal, onRefresh }) {
  const [toolkits, setToolkits] = useState([]);
  const [disabledToolkits, setDisabledToolkits] = useState([]);
  const [writePolicy, setWritePolicy] = useState('allow');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // F2: Save stays disabled until a GET has succeeded, so a failed
  // load can never overwrite real settings with the defaults below.
  const [loadFailed, setLoadFailed] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getGovernance(agentId)
      .then((loaded) => {
        if (cancelled) return;
        setToolkits(loaded.toolkits || []);
        setDisabledToolkits(loaded.governance?.disabledToolkits || []);
        setWritePolicy(loaded.governance?.writePolicy || 'allow');
        setLoadFailed(false);
        setHasLoaded(true);
      })
      .catch(() => {
        if (!cancelled) {
          setError('Could not load governance.');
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

  function toggleToolkit(toolkit, checked) {
    setNotice('');
    setDisabledToolkits((prev) =>
      checked ? [...new Set([...prev, toolkit])] : prev.filter((t) => t !== toolkit)
    );
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await updateGovernance(agentId, {
        disabledToolkits,
        writePolicy,
      });
      setDisabledToolkits(result.governance?.disabledToolkits || []);
      setWritePolicy(result.governance?.writePolicy || 'allow');
      if (result.toolkits) setToolkits(result.toolkits);
      setNotice('Governance saved.');
      if (onRefresh) onRefresh();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not save governance.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="nx-panel mt-5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="nx-eyebrow">Governance</p>
          <p className="mt-1 text-sm text-ink-muted">
            Control which platforms this agent can use in chat and how its write actions are handled.
          </p>
        </div>
      </div>

      {error && <p className="nx-alert-error mt-3">{error}</p>}
      {notice && !error && <p className="mt-3 text-sm text-ink-muted">{notice}</p>}

      {loading && <p className="mt-3 text-sm text-ink-muted">Loading governance…</p>}

      {!loading && (
        <>
          <div className="mt-4">
            <p className="nx-label">Toolkits</p>
            {!toolkits.length && (
              <p className="mt-2 text-sm text-ink-muted">This agent has no toolkits.</p>
            )}
            {toolkits.length > 0 && (
              <ul className="mt-2 space-y-2">
                {toolkits.map((toolkit) => {
                  const disabled = disabledToolkits.includes(toolkit);
                  return (
                    <li key={toolkit} className="nx-row">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${disabled ? 'bg-danger' : 'bg-ok'}`}
                          aria-hidden="true"
                        />
                        <span className="text-sm font-semibold text-ink">{toolkit}</span>
                      </div>
                      <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm text-ink-muted">
                        <input
                          type="checkbox"
                          checked={disabled}
                          onChange={(e) => toggleToolkit(toolkit, e.target.checked)}
                          disabled={saving}
                        />
                        Disable {toolkit}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="mt-4">
            <p className="nx-label">Write policy</p>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Write policy">
              {WRITE_POLICIES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => {
                    setNotice('');
                    setWritePolicy(option.value);
                  }}
                  disabled={saving}
                  className={writePolicy === option.value ? 'nx-btn-primary shrink-0' : 'nx-btn-secondary shrink-0'}
                  aria-pressed={writePolicy === option.value}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {writePolicy === 'confirm' && (
              <p className="mt-2 text-sm text-ink-muted">
                Confirm blocks writes in chat — an approval prompt is not available yet, so writes are blocked with a notice rather than confirmed.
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
                Save is disabled until governance loads successfully.
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
