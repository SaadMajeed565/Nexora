import { useEffect, useState } from 'react';
import {
  getDeployment,
  deployAgent,
  startDeployment,
  stopDeployment,
  restartDeployment,
  undeployAgent,
  getDeploymentLogs,
} from '../services/deployment.service';

const DEPLOYMENT_STATUS = {
  building: { word: 'Building', dot: 'bg-signal animate-pulse' },
  starting: { word: 'Starting', dot: 'bg-signal animate-pulse' },
  running: { word: 'Running', dot: 'bg-ok' },
  stopped: { word: 'Stopped', dot: 'bg-ink-muted/50' },
  error: { word: 'Error', dot: 'bg-danger' },
  removed: { word: 'Removed', dot: 'bg-ink-muted/40' },
};

export default function DeploymentPanel({ agentId, refreshSignal, onRefresh }) {
  const [deployment, setDeployment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState('');
  const [error, setError] = useState('');
  const [logsOpen, setLogsOpen] = useState(false);
  const [logs, setLogs] = useState('');
  const [logsError, setLogsError] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);

  // Show the current deployment for this agent, if there is one.
  // F1: refetch when the shared refresh signal changes.
  useEffect(() => {
    let cancelled = false;
    getDeployment(agentId)
      .then((loaded) => {
        if (!cancelled) setDeployment(loaded || null);
      })
      .catch(() => {
        if (!cancelled) setError('Could not load the deployment.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, refreshSignal]);

  // While a deployment is building or starting, poll it every 2 seconds
  // until it settles. The cleanup stops polling when it ends or the panel
  // unmounts.
  const deploymentStatus = deployment?.status;
  useEffect(() => {
    if (deploymentStatus !== 'building' && deploymentStatus !== 'starting') return undefined;
    const timer = setInterval(() => {
      getDeployment(agentId)
        .then((loaded) => setDeployment(loaded || null))
        .catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [agentId, deploymentStatus]);

  const busy = Boolean(action) || deploymentStatus === 'building' || deploymentStatus === 'starting';
  const status = deployment ? DEPLOYMENT_STATUS[deployment.status] || { word: deployment.status, dot: 'bg-ink-muted/50' } : null;
  const isRemoved = deployment?.status === 'removed';
  const showUrl = deployment && (deployment.status === 'running' || deployment.status === 'stopped') && deployment.hostPort;
  const url = showUrl ? `http://localhost:${deployment.hostPort}` : '';

  async function handleDeploy() {
    if (busy) return;
    setAction('deploy');
    setError('');
    try {
      const created = await deployAgent(agentId);
      setDeployment(created || null);
      if (onRefresh) onRefresh();
    } catch (err) {
      // Docker-unavailable (503): the service attaches the error deployment
      // so its status / lastError render like any other deployment.
      if (err.deployment) {
        setDeployment(err.deployment);
      }
      setError(err.response?.data?.error || err.message || 'Could not deploy the agent.');
    } finally {
      setAction('');
    }
  }

  async function runAction(key, fn, fallback) {
    if (busy) return;
    setAction(key);
    setError('');
    try {
      const updated = await fn(agentId);
      setDeployment(updated || null);
      if (onRefresh) onRefresh();
    } catch (err) {
      if (err.deployment) setDeployment(err.deployment);
      setError(err.response?.data?.error || err.message || fallback);
    } finally {
      setAction('');
    }
  }

  async function fetchLogs() {
    setLogsLoading(true);
    setLogsError('');
    try {
      const text = await getDeploymentLogs(agentId, 200);
      setLogs(text || '');
    } catch (err) {
      setLogsError(err.response?.data?.error || err.message || 'Could not load logs.');
    } finally {
      setLogsLoading(false);
    }
  }

  function handleToggleLogs() {
    const next = !logsOpen;
    setLogsOpen(next);
    if (next) fetchLogs();
  }

  return (
    <section className="nx-panel mt-5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="nx-eyebrow">Deployment</p>
          <p className="mt-1 text-sm text-ink-muted">
            Run this agent as its own Docker container on your server.
          </p>
        </div>
        <button type="button" onClick={handleDeploy} className="nx-btn-primary shrink-0" disabled={busy}>
          {action === 'deploy' || deploymentStatus === 'building' || deploymentStatus === 'starting'
            ? 'Deploying…'
            : deployment && !isRemoved
              ? 'Re-deploy'
              : 'Deploy'}
        </button>
      </div>

      {error && <p className="nx-alert-error mt-3">{error}</p>}

      {!loading && !deployment && !error && <p className="mt-3 text-sm text-ink-muted">Not deployed yet.</p>}
      {loading && !deployment && <p className="mt-3 text-sm text-ink-muted">Loading deployment…</p>}

      {deployment && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`} aria-hidden="true" />
            <span className="nx-chip">{status.word}</span>
          </div>

          {deployment.lastError && <p className="nx-alert-error mt-3">{deployment.lastError}</p>}

          {(showUrl || deployment.imageTag || deployment.containerId) && (
            <ul className="mt-3 space-y-2">
              {showUrl && (
                <li className="nx-row">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">Running at</p>
                      <p className="mt-0.5 text-sm text-ink-muted">
                        <a className="nx-link font-mono text-xs" href={url} target="_blank" rel="noreferrer">
                          {url}
                        </a>
                      </p>
                    </div>
                  </div>
                  <span className="nx-chip shrink-0">{deployment.hostPort}</span>
                </li>
              )}
              {deployment.imageTag && (
                <li className="nx-row">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">Image</p>
                      <p className="mt-0.5 break-all font-mono text-xs text-ink-muted">{deployment.imageTag}</p>
                    </div>
                  </div>
                </li>
              )}
              {deployment.containerId && (
                <li className="nx-row">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">Container</p>
                      <p className="mt-0.5 font-mono text-xs text-ink-muted">{String(deployment.containerId).slice(0, 12)}</p>
                    </div>
                  </div>
                </li>
              )}
            </ul>
          )}

          {!isRemoved && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {(deployment.status === 'stopped' || deployment.status === 'error') && (
                <button
                  type="button"
                  onClick={() => runAction('start', startDeployment, 'Could not start the deployment.')}
                  className="nx-btn-secondary shrink-0"
                  disabled={busy}
                >
                  {action === 'start' ? 'Starting…' : 'Start'}
                </button>
              )}
              {deployment.status === 'running' && (
                <button
                  type="button"
                  onClick={() => runAction('stop', stopDeployment, 'Could not stop the deployment.')}
                  className="nx-btn-secondary shrink-0"
                  disabled={busy}
                >
                  {action === 'stop' ? 'Stopping…' : 'Stop'}
                </button>
              )}
              {deployment.status === 'running' && (
                <button
                  type="button"
                  onClick={() => runAction('restart', restartDeployment, 'Could not restart the deployment.')}
                  className="nx-btn-secondary shrink-0"
                  disabled={busy}
                >
                  {action === 'restart' ? 'Restarting…' : 'Restart'}
                </button>
              )}
              <button
                type="button"
                onClick={() => runAction('undeploy', undeployAgent, 'Could not undeploy the agent.')}
                className="nx-btn-secondary shrink-0"
                disabled={busy}
              >
                {action === 'undeploy' ? 'Removing…' : 'Undeploy'}
              </button>
              <button type="button" onClick={handleToggleLogs} className="nx-btn-secondary shrink-0" disabled={busy}>
                {logsOpen ? 'Hide logs' : 'View logs'}
              </button>
            </div>
          )}

          {isRemoved && (
            <div className="mt-4">
              <button type="button" onClick={handleToggleLogs} className="nx-btn-secondary shrink-0" disabled={busy}>
                {logsOpen ? 'Hide logs' : 'View logs'}
              </button>
            </div>
          )}

          {logsOpen && (
            <div className="mt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="nx-label">Container logs</p>
                <button
                  type="button"
                  onClick={fetchLogs}
                  className="nx-btn-secondary shrink-0 !py-1.5 !text-xs"
                  disabled={logsLoading}
                >
                  {logsLoading ? 'Loading…' : 'Refresh logs'}
                </button>
              </div>
              {logsError && <p className="nx-alert-error mt-2">{logsError}</p>}
              {!logsError && (
                <div className="max-h-64 overflow-y-auto border border-line bg-surface-sunken/40 p-3 font-mono text-xs leading-relaxed text-ink">
                  <p className="whitespace-pre-wrap break-words">{logs || (logsLoading ? 'Loading logs…' : 'No logs yet.')}</p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
