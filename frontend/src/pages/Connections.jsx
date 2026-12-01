import { useEffect, useState } from 'react';
import { getConnections, connectToolkit, disconnectToolkit } from '../services/connection.service';

const SPECIAL_NAMES = {
  gmail: 'Gmail',
  s3: 'S3',
  'google-sheets': 'Google Sheets',
  'google-calendar': 'Google Calendar',
  'google-drive': 'Google Drive',
  googledrive: 'Google Drive',
  googlecalendar: 'Google Calendar',
  googlesheets: 'Google Sheets',
  whatsapp: 'WhatsApp',
  github: 'GitHub',
  openai: 'OpenAI',
};

function prettifyToolkit(toolkit) {
  if (!toolkit) return '';
  const lower = toolkit.toLowerCase();
  if (SPECIAL_NAMES[lower]) return SPECIAL_NAMES[lower];
  return toolkit
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => {
      if (/^[a-z]\d+$/i.test(word) || /^\d+[a-z]$/i.test(word)) return word.toUpperCase();
      if (word.length <= 2 && /^[a-z]+$/i.test(word)) {
        // Keep short acronym-like tokens uppercased only if originally all caps handling is not needed;
        // title-case otherwise is fine, but for safety title-case.
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function isSelectField(field) {
  return field.key === 'sandbox' || field.key.endsWith('.secure');
}

function isNumberField(field) {
  return field.key.endsWith('.port');
}

function setNestedValue(obj, dottedKey, value) {
  const parts = dottedKey.split('.');
  let current = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    if (!current[part] || typeof current[part] !== 'object') {
      current[part] = {};
    }
    current = current[part];
  }
  current[parts[parts.length - 1]] = value;
}

function buildCredentials(toolkit, values) {
  const credentials = {};
  for (const field of toolkit.fields || []) {
    const raw = values[field.key];
    if (raw === undefined || raw === null) continue;
    if (typeof raw === 'string' && raw.trim() === '') continue;
    if (raw === '') continue;

    let value = raw;
    if (isSelectField(field)) {
      if (raw === 'true') value = true;
      else if (raw === 'false') value = false;
      else continue;
    } else if (isNumberField(field)) {
      const num = Number(raw);
      if (Number.isNaN(num)) continue;
      value = num;
    }

    setNestedValue(credentials, field.key, value);
  }
  return credentials;
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export default function Connections() {
  const [vaultAvailable, setVaultAvailable] = useState(true);
  const [toolkits, setToolkits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [formValues, setFormValues] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(null);

  async function loadConnections() {
    setLoading(true);
    try {
      const data = await getConnections();
      setVaultAvailable(Boolean(data.vaultAvailable));
      setToolkits(Array.isArray(data.toolkits) ? data.toolkits : []);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load connections.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getConnections()
      .then((data) => {
        if (cancelled) return;
        setVaultAvailable(Boolean(data.vaultAvailable));
        setToolkits(Array.isArray(data.toolkits) ? data.toolkits : []);
        setError('');
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.response?.data?.error || 'Could not load connections.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function handleToggle(toolkit) {
    if (expanded === toolkit.toolkit) {
      setExpanded(null);
      setFormError('');
    } else {
      setExpanded(toolkit.toolkit);
      setFormError('');
      setFormValues((prev) => {
        if (prev[toolkit.toolkit]) return prev;
        const initial = {};
        for (const field of toolkit.fields || []) {
          initial[field.key] = '';
        }
        return { ...prev, [toolkit.toolkit]: initial };
      });
    }
  }

  function handleFieldChange(toolkitId, fieldKey, value) {
    setFormValues((prev) => ({
      ...prev,
      [toolkitId]: {
        ...(prev[toolkitId] || {}),
        [fieldKey]: value,
      },
    }));
  }

  async function handleSubmit(e, toolkit) {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);
    try {
      const values = formValues[toolkit.toolkit] || {};
      const credentials = buildCredentials(toolkit, values);
      await connectToolkit(toolkit.toolkit, credentials);
      setExpanded(null);
      setFormValues((prev) => ({ ...prev, [toolkit.toolkit]: {} }));
      await loadConnections();
    } catch (err) {
      setFormError(err.response?.data?.error || 'Could not save connection.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDisconnect(toolkit) {
    const name = prettifyToolkit(toolkit.toolkit);
    const confirmed = window.confirm(
      `Disconnect ${name}? Agents will no longer be able to use it with your credentials.`
    );
    if (!confirmed) return;
    setDisconnecting(toolkit.toolkit);
    setError('');
    try {
      await disconnectToolkit(toolkit.toolkit);
      if (expanded === toolkit.toolkit) setExpanded(null);
      await loadConnections();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not disconnect.');
    } finally {
      setDisconnecting(null);
    }
  }

  return (
    <div className="nx-page">
      <header>
        <p className="nx-eyebrow">Integrations</p>
        <h1 className="nx-title mt-2">Connections</h1>
        <p className="nx-subtitle">
          Connect your own accounts so agents can use them. Credentials are stored encrypted in the
          server vault — they are never shown back here.
        </p>
      </header>

      {error && <p className="nx-alert-error mt-6">{error}</p>}

      {!loading && !vaultAvailable && (
        <div className="nx-alert-error mt-6" role="alert">
          Connections are unavailable because the server has no vault key configured. Ask the server
          operator to configure the vault key, then try again.
        </div>
      )}

      {loading ? (
        <p className="mt-8 text-sm text-ink-muted">Loading connections…</p>
      ) : (
        <div className="mt-8 space-y-3">
          {toolkits.map((toolkit) => {
            const name = prettifyToolkit(toolkit.toolkit);
            const isExpanded = expanded === toolkit.toolkit;
            const values = formValues[toolkit.toolkit] || {};
            const showFormError = isExpanded && formError;

            return (
              <section key={toolkit.toolkit} className="nx-panel p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <h2 className="font-display text-xl font-bold tracking-tight text-ink">{name}</h2>
                      <span className="nx-chip">{toolkit.connected ? 'Connected' : 'Not connected'}</span>
                    </div>

                    {toolkit.connected && toolkit.updatedAt && (
                      <p className="mt-2 text-sm text-ink-muted">
                        Connected · Updated {formatDate(toolkit.updatedAt)}
                      </p>
                    )}

                    {!toolkit.requiresCredentials && (
                      <p className="mt-2 text-sm text-ink-muted">No credentials needed</p>
                    )}

                    {toolkit.connected &&
                      Array.isArray(toolkit.connectedFields) &&
                      toolkit.connectedFields.length > 0 && (
                        <div className="mt-3">
                          <p className="nx-label">Stored fields</p>
                          <div className="flex flex-wrap gap-2">
                            {toolkit.connectedFields.map((fieldName) => (
                              <span key={fieldName} className="nx-chip">
                                {fieldName}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>

                  {toolkit.requiresCredentials && (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <button
                        type="button"
                        className="nx-btn-secondary !py-2 !text-xs uppercase tracking-[0.12em]"
                        onClick={() => handleToggle(toolkit)}
                        disabled={!vaultAvailable}
                      >
                        {isExpanded ? 'Cancel' : toolkit.connected ? 'Edit' : 'Connect'}
                      </button>
                      {toolkit.connected && (
                        <button
                          type="button"
                          className="nx-btn-danger !py-2 !text-xs uppercase tracking-[0.12em]"
                          onClick={() => handleDisconnect(toolkit)}
                          disabled={disconnecting === toolkit.toolkit}
                        >
                          {disconnecting === toolkit.toolkit ? 'Disconnecting…' : 'Disconnect'}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {toolkit.requiresCredentials && isExpanded && (
                  <form onSubmit={(e) => handleSubmit(e, toolkit)} className="mt-6 border-t border-line/70 pt-5">
                    {toolkit.connected && (
                      <p className="nx-alert mb-4 border border-line bg-surface-sunken/60 text-sm text-ink-muted">
                        Saving replaces the stored credentials — enter the full set again.
                      </p>
                    )}

                    {showFormError && <p className="nx-alert-error mb-4">{formError}</p>}

                    <div className="space-y-4">
                      {(toolkit.fields || []).map((field) => {
                        const inputId = `conn-${toolkit.toolkit}-${field.key}`;
                        const value = values[field.key] ?? '';

                        return (
                          <div key={field.key}>
                            <label className="nx-label" htmlFor={inputId}>
                              {field.label || field.key}
                              {field.required && (
                                <span className="ml-1 text-[var(--danger)]" aria-hidden="true">
                                  *
                                </span>
                              )}
                              {field.required && <span className="sr-only"> (required)</span>}
                            </label>

                            {isSelectField(field) ? (
                              <select
                                id={inputId}
                                className="nx-select"
                                value={value}
                                onChange={(e) => handleFieldChange(toolkit.toolkit, field.key, e.target.value)}
                                required={false}
                              >
                                <option value="">Unset</option>
                                <option value="true">True</option>
                                <option value="false">False</option>
                              </select>
                            ) : isNumberField(field) ? (
                              <input
                                id={inputId}
                                className="nx-input"
                                type="number"
                                value={value}
                                onChange={(e) => handleFieldChange(toolkit.toolkit, field.key, e.target.value)}
                                autoComplete="off"
                              />
                            ) : field.secret ? (
                              <input
                                id={inputId}
                                className="nx-input"
                                type="password"
                                value={value}
                                onChange={(e) => handleFieldChange(toolkit.toolkit, field.key, e.target.value)}
                                autoComplete="new-password"
                              />
                            ) : (
                              <input
                                id={inputId}
                                className="nx-input"
                                type="text"
                                value={value}
                                onChange={(e) => handleFieldChange(toolkit.toolkit, field.key, e.target.value)}
                                autoComplete="off"
                              />
                            )}

                            {field.help && <p className="mt-1.5 text-sm text-ink-muted">{field.help}</p>}
                          </div>
                        );
                      })}
                    </div>

                    <div className="mt-6 flex flex-wrap gap-3">
                      <button type="submit" className="nx-btn-primary" disabled={submitting || !vaultAvailable}>
                        {submitting ? 'Saving…' : toolkit.connected ? 'Save credentials' : 'Connect'}
                      </button>
                      <button
                        type="button"
                        className="nx-btn-secondary"
                        onClick={() => handleToggle(toolkit)}
                        disabled={submitting}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </section>
            );
          })}

          {toolkits.length === 0 && (
            <p className="border border-dashed border-line px-4 py-10 text-center text-sm text-ink-muted">
              No toolkits available.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
