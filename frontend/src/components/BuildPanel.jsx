import { useEffect, useRef, useState } from 'react';
import { startBuild, listBuilds, getBuild } from '../services/build.service';

const STAGES = [
  { key: 'builder', label: 'Builder' },
  { key: 'assembly', label: 'Assembly' },
  { key: 'tester', label: 'Tester' },
  { key: 'auditor', label: 'Auditor' },
];

const STAGE_STATUS = {
  pending: { word: 'Pending', dot: 'bg-ink-muted/40' },
  running: { word: 'Running', dot: 'bg-signal animate-pulse' },
  passed: { word: 'Passed', dot: 'bg-ok' },
  failed: { word: 'Failed', dot: 'bg-danger' },
  skipped: { word: 'Skipped', dot: 'bg-ink-muted/50' },
};

const BUILD_STATUS = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
};

function formatTime(at) {
  if (!at) return '';
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? String(at) : date.toLocaleTimeString();
}

export default function BuildPanel({ agentId, refreshSignal, onRefresh }) {
  const [build, setBuild] = useState(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const logRef = useRef(null);
  const prevStatusRef = useRef(null);

  // Show the latest build for this agent, if there is one.
  // F1: refetch when the shared refresh signal changes.
  useEffect(() => {
    let cancelled = false;
    listBuilds(agentId)
      .then((builds) => {
        if (!cancelled) setBuild(builds?.[0] || null);
      })
      .catch(() => {
        if (!cancelled) setError('Could not load builds.');
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, refreshSignal]);

  // While a build is queued or running, poll it every 2 seconds until it
  // finishes. The cleanup stops polling when it ends or the panel unmounts.
  const buildId = build?._id;
  const buildStatus = build?.status;
  useEffect(() => {
    if (!buildId || (buildStatus !== 'queued' && buildStatus !== 'running')) return undefined;
    const timer = setInterval(() => {
      getBuild(buildId)
        .then((updated) => {
          setBuild(updated);
          // F1: when a build reaches a terminal state, bump the shared
          // signal so Versions/Deployment (and the other panels) refetch.
          if (
            updated &&
            (updated.status === 'succeeded' || updated.status === 'failed') &&
            prevStatusRef.current !== updated.status
          ) {
            prevStatusRef.current = updated.status;
            if (onRefresh) onRefresh();
          }
        })
        .catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [buildId, buildStatus, onRefresh]);

  // Keep the log scrolled to the newest line.
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [build?.log]);

  const active = starting || buildStatus === 'queued' || buildStatus === 'running';

  async function handleBuild() {
    if (active) return;
    setStarting(true);
    setError('');
    try {
      const created = await startBuild(agentId);
      setBuild(created);
      if (onRefresh) onRefresh();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not start the build.');
    } finally {
      setStarting(false);
    }
  }

  return (
    <section className="nx-panel mt-5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="nx-eyebrow">Standalone project</p>
          <p className="mt-1 text-sm text-ink-muted">
            Build a standalone copy of this agent that you can run on its own.
          </p>
        </div>
        <button type="button" onClick={handleBuild} className="nx-btn-primary shrink-0" disabled={active}>
          {active ? 'Building…' : 'Build standalone project'}
        </button>
      </div>

      {error && <p className="nx-alert-error mt-3">{error}</p>}

      {!build && !error && <p className="mt-3 text-sm text-ink-muted">No builds yet.</p>}

      {build && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="nx-chip">{BUILD_STATUS[build.status] || build.status}</span>
            {build.rounds > 0 && <span className="text-sm text-ink-muted">Repair round {build.rounds}</span>}
          </div>

          <ul className="mt-3 space-y-2">
            {STAGES.map(({ key, label }) => {
              const entry = build.stages?.[key];
              const status = STAGE_STATUS[entry?.status] || STAGE_STATUS.pending;
              return (
                <li key={key} className="nx-row">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`} aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">{label}</p>
                      {entry?.detail && <p className="mt-0.5 text-sm text-ink-muted">{entry.detail}</p>}
                    </div>
                  </div>
                  <span className="nx-chip shrink-0">{status.word}</span>
                </li>
              );
            })}
          </ul>

          {build.status === 'failed' && build.error && <p className="nx-alert-error mt-3">{build.error}</p>}

          {build.status === 'succeeded' && build.outputPath && (
            <p className="mt-3 break-all text-sm text-ink">
              <span className="font-semibold">Project folder</span>
              <span className="text-ink-muted">: </span>
              <span className="font-mono text-xs">{build.outputPath}</span>
            </p>
          )}

          {build.log?.length > 0 && (
            <div className="mt-4">
              <p className="nx-label">Build log</p>
              <div
                ref={logRef}
                className="max-h-48 overflow-y-auto border border-line bg-surface-sunken/40 p-3 font-mono text-xs leading-relaxed text-ink"
              >
                {build.log.map((line, i) => (
                  <p key={i} className="whitespace-pre-wrap break-words">
                    <span className="text-ink-muted">{formatTime(line.at)}</span>
                    {line.stage && <span className="text-ink-muted"> [{line.stage}]</span>} {line.message}
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
