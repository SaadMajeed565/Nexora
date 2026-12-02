import { useEffect, useState } from 'react';
import {
  getVersions,
  rollbackAgent,
  getBuildLogs,
  getRuntimeLogs,
} from '../services/version.service';

const STAGE_STATUS = {
  pending: { word: 'Pending', dot: 'bg-ink-muted/40' },
  running: { word: 'Running', dot: 'bg-signal animate-pulse' },
  passed: { word: 'Passed', dot: 'bg-ok' },
  failed: { word: 'Failed', dot: 'bg-danger' },
  skipped: { word: 'Skipped', dot: 'bg-ink-muted/50' },
};

const STAGES = [
  { key: 'builder', label: 'Builder' },
  { key: 'assembly', label: 'Assembly' },
  { key: 'tester', label: 'Tester' },
  { key: 'auditor', label: 'Auditor' },
];

function formatDateTime(at) {
  if (!at) return '';
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? String(at) : date.toLocaleString();
}

function formatTime(at) {
  if (!at) return '';
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? String(at) : date.toLocaleTimeString();
}

export default function VersionsPanel({ agentId, refreshSignal, onRefresh }) {
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState('');
  const [action, setAction] = useState('');

  const [logsSource, setLogsSource] = useState('');
  const [buildLogs, setBuildLogs] = useState([]);
  const [selectedBuildId, setSelectedBuildId] = useState('');
  const [runtimeLogs, setRuntimeLogs] = useState('');
  const [logsError, setLogsError] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);

  // F1: refetch when the shared refresh signal changes.
  useEffect(() => {
    let cancelled = false;
    getVersions(agentId)
      .then((loaded) => {
        if (!cancelled) setVersions(loaded.versions || []);
      })
      .catch(() => {
        if (!cancelled) setError('Could not load versions.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, refreshSignal]);

  async function refreshVersions() {
    try {
      const loaded = await getVersions(agentId);
      setVersions(loaded.versions || []);
    } catch (err) {
      // the rollback result itself already carries the outcome
    }
  }

  async function handleRollback(version) {
    if (action) return;
    setAction('rollback');
    setError('');
    setNotice('');
    try {
      const result = await rollbackAgent(agentId, version.buildId);
      setVersions(result.versions || []);
      setConfirming('');
      setNotice(`Rolled back to v${version.version} — the deployment now runs that build.`);
      if (onRefresh) onRefresh();
    } catch (err) {
      if (err.deployment) {
        // Docker unavailable: the rollback intent is recorded on the
        // deployment (target build, status 'error') and the target is
        // now the active version — refresh the list so that shows.
        setConfirming('');
        await refreshVersions();
        if (onRefresh) onRefresh();
      }
      setError(err.response?.data?.error || err.message || 'Could not roll back the agent.');
    } finally {
      setAction('');
    }
  }

  async function fetchBuildLogs() {
    setLogsLoading(true);
    setLogsError('');
    try {
      const builds = await getBuildLogs(agentId);
      setBuildLogs(builds);
      if (builds.length && !builds.some((b) => b.buildId === selectedBuildId)) {
        setSelectedBuildId(builds[0].buildId);
      }
    } catch (err) {
      setLogsError(err.response?.data?.error || err.message || 'Could not load build logs.');
    } finally {
      setLogsLoading(false);
    }
  }

  async function fetchRuntimeLogs() {
    setLogsLoading(true);
    setLogsError('');
    try {
      const text = await getRuntimeLogs(agentId, 200);
      setRuntimeLogs(text || '');
    } catch (err) {
      setLogsError(err.response?.data?.error || err.message || 'Could not load runtime logs.');
    } finally {
      setLogsLoading(false);
    }
  }

  function openLogs(source) {
    if (logsSource === source) {
      setLogsSource('');
      return;
    }
    setLogsSource(source);
    if (source === 'build') fetchBuildLogs();
    if (source === 'runtime') fetchRuntimeLogs();
  }

  const selectedBuild =
    buildLogs.find((b) => b.buildId === selectedBuildId) || buildLogs[0] || null;
  const busy = Boolean(action);

  return (
    <section className="nx-panel mt-5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="nx-eyebrow">Versions</p>
          <p className="mt-1 text-sm text-ink-muted">
            Every successful build is a version. Roll back to redeploy an older one.
          </p>
        </div>
      </div>

      {error && <p className="nx-alert-error mt-3">{error}</p>}
      {notice && !error && <p className="mt-3 text-sm text-ink-muted">{notice}</p>}

      {loading && <p className="mt-3 text-sm text-ink-muted">Loading versions…</p>}
      {!loading && !versions.length && !error && (
        <p className="mt-3 text-sm text-ink-muted">No versions yet — a successful build becomes v1.</p>
      )}

      {versions.length > 0 && (
        <ul className="mt-4 space-y-2">
          {versions.map((v) => (
            <li key={v.buildId} className="nx-row">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${v.active ? 'bg-ok' : 'bg-ink-muted/40'}`}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">
                    v{v.version}
                    <span className="font-normal text-ink-muted"> · {formatDateTime(v.createdAt)}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    {v.toolsCount} tool{v.toolsCount === 1 ? '' : 's'}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {v.active && <span className="nx-chip">Active</span>}
                {!v.active && confirming !== v.buildId && (
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setNotice('');
                      setConfirming(v.buildId);
                    }}
                    className="nx-btn-secondary shrink-0"
                    disabled={busy}
                  >
                    Roll back
                  </button>
                )}
                {!v.active && confirming === v.buildId && (
                  <>
                    <span className="text-sm text-ink-muted">Roll back to v{v.version}?</span>
                    <button
                      type="button"
                      onClick={() => handleRollback(v)}
                      className="nx-btn-primary shrink-0"
                      disabled={busy}
                    >
                      {action === 'rollback' ? 'Rolling back…' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirming('')}
                      className="nx-btn-secondary shrink-0"
                      disabled={busy}
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => openLogs('build')}
          className="nx-btn-secondary shrink-0"
        >
          {logsSource === 'build' ? 'Hide build logs' : 'Build logs'}
        </button>
        <button
          type="button"
          onClick={() => openLogs('runtime')}
          className="nx-btn-secondary shrink-0"
        >
          {logsSource === 'runtime' ? 'Hide runtime logs' : 'Runtime logs'}
        </button>
      </div>

      {logsSource === 'build' && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="nx-label">Build logs</p>
            <button
              type="button"
              onClick={fetchBuildLogs}
              className="nx-btn-secondary shrink-0 !py-1.5 !text-xs"
              disabled={logsLoading}
            >
              {logsLoading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
          {logsError && <p className="nx-alert-error mt-2">{logsError}</p>}
          {!logsError && !buildLogs.length && (
            <p className="mt-2 text-sm text-ink-muted">{logsLoading ? 'Loading logs…' : 'No builds yet.'}</p>
          )}
          {!logsError && buildLogs.length > 0 && (
            <>
              <select
                className="nx-select mt-2"
                value={selectedBuild ? selectedBuild.buildId : ''}
                onChange={(e) => setSelectedBuildId(e.target.value)}
              >
                {buildLogs.map((b) => (
                  <option key={b.buildId} value={b.buildId}>
                    {formatDateTime(b.createdAt)} — {b.status}
                  </option>
                ))}
              </select>
              {selectedBuild && (
                <>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {STAGES.map(({ key, label }) => {
                      const entry = selectedBuild.stages?.[key];
                      const status = STAGE_STATUS[entry?.status] || STAGE_STATUS.pending;
                      return (
                        <span key={key} className="nx-chip">
                          {label}: {status.word}
                        </span>
                      );
                    })}
                  </div>
                  {selectedBuild.error && <p className="nx-alert-error mt-3">{selectedBuild.error}</p>}
                  <div className="mt-3 max-h-48 overflow-y-auto border border-line bg-surface-sunken/40 p-3 font-mono text-xs leading-relaxed text-ink">
                    {selectedBuild.log?.length ? (
                      selectedBuild.log.map((line, i) => (
                        <p key={i} className="whitespace-pre-wrap break-words">
                          <span className="text-ink-muted">{formatTime(line.at)}</span>
                          {line.stage && <span className="text-ink-muted"> [{line.stage}]</span>} {line.message}
                        </p>
                      ))
                    ) : (
                      <p className="whitespace-pre-wrap break-words">No log lines recorded.</p>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {logsSource === 'runtime' && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="nx-label">Runtime logs</p>
            <button
              type="button"
              onClick={fetchRuntimeLogs}
              className="nx-btn-secondary shrink-0 !py-1.5 !text-xs"
              disabled={logsLoading}
            >
              {logsLoading ? 'Loading…' : 'Refresh logs'}
            </button>
          </div>
          {logsError && <p className="nx-alert-error mt-2">{logsError}</p>}
          {!logsError && (
            <div className="mt-2 max-h-64 overflow-y-auto border border-line bg-surface-sunken/40 p-3 font-mono text-xs leading-relaxed text-ink">
              <p className="whitespace-pre-wrap break-words">
                {runtimeLogs || (logsLoading ? 'Loading logs…' : 'No logs yet.')}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
