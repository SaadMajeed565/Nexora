import { useCallback, useEffect, useState } from 'react';
import { listAuditLogs, listAgentsForFilter } from '../services/audit.service';

const ACTIONS = [
  'connection.created',
  'connection.deleted',
  'build.started',
  'build.succeeded',
  'build.failed',
  'deployment.deployed',
  'deployment.started',
  'deployment.stopped',
  'deployment.restarted',
  'deployment.removed',
  'rollback.performed',
  'knowledge.uploaded',
  'knowledge.deleted',
  'governance.updated',
  'model.updated',
];

const PAGE_SIZE = 50;

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export default function AuditLog() {
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [agents, setAgents] = useState([]);
  const [agentId, setAgentId] = useState('');
  const [action, setAction] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const fetchLogs = useCallback(async ({ offset = 0, append = false } = {}) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    try {
      const data = await listAuditLogs({
        agentId: agentId || undefined,
        action: action || undefined,
        limit: PAGE_SIZE,
        offset,
      });
      const nextLogs = Array.isArray(data.logs) ? data.logs : [];
      setLogs((prev) => (append ? [...prev, ...nextLogs] : nextLogs));
      setTotal(typeof data.total === 'number' ? data.total : nextLogs.length);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load audit logs.');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [agentId, action]);

  useEffect(() => {
    let cancelled = false;
    listAgentsForFilter()
      .then((list) => {
        if (!cancelled) setAgents(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) setAgents([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    fetchLogs({ offset: 0, append: false });
  }, [fetchLogs]);

  function handleLoadMore() {
    fetchLogs({ offset: logs.length, append: true });
  }

  const hasMore = logs.length < total;

  return (
    <div className="nx-page">
      <header>
        <p className="nx-eyebrow">Activity</p>
        <h1 className="nx-title mt-2">Audit Log</h1>
        <p className="nx-subtitle">
          A record of important actions on your account — connections, builds, deployments, and more.
        </p>
      </header>

      {error && <p className="nx-alert-error mt-6">{error}</p>}

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <div>
          <label className="nx-label" htmlFor="audit-agent-filter">
            Agent
          </label>
          <select
            id="audit-agent-filter"
            className="nx-select"
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
          >
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a._id} value={a._id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="nx-label" htmlFor="audit-action-filter">
            Action
          </label>
          <select
            id="audit-action-filter"
            className="nx-select"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          >
            <option value="">All actions</option>
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <p className="mt-8 text-sm text-ink-muted">Loading audit logs…</p>
      ) : (
        <div className="mt-8">
          <div className="mb-4 flex items-center justify-between gap-4">
            <span className="nx-chip">{total} entries</span>
          </div>

          {logs.length === 0 ? (
            <p className="border border-dashed border-line px-4 py-10 text-center text-sm text-ink-muted">
              No audit entries yet.
            </p>
          ) : (
            <div className="nx-panel overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-line/70">
                      <th className="px-4 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-ink-muted">
                        Time
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-ink-muted">
                        Action
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-ink-muted">
                        Summary
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log) => (
                      <tr key={log._id} className="border-b border-line/50 last:border-0">
                        <td className="whitespace-nowrap px-4 py-3 text-ink-muted">
                          {formatTime(log.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className="nx-chip">{log.action}</span>
                        </td>
                        <td className="px-4 py-3 text-ink">{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {hasMore && (
            <div className="mt-6 text-center">
              <button
                type="button"
                className="nx-btn-secondary"
                onClick={handleLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
