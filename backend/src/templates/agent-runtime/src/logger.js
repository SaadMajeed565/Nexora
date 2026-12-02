// Structured logger for a generated agent: one JSON object per line
// ({ ts, level, event, ...fields }) so container logs stay machine-
// readable. Fields are passed through a redactor first: any value
// whose KEY looks sensitive (token, secret, key, authorization,
// password — case-insensitive, substring match) is replaced with a
// fixed marker, and long strings are truncated, so a log line can
// never carry a credential or a raw payload dump. Redaction is by key
// name at any nesting depth; arrays and nested objects are walked.
const SENSITIVE_KEY = /token|secret|key|authorization|password/i;
const MAX_STRING = 500;
const MAX_DEPTH = 5;

function redactValue(value, depth) {
  if (value == null) return value;
  if (typeof value === 'string') {
    return value.length > MAX_STRING
      ? `${value.slice(0, MAX_STRING)}…[truncated]`
      : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    if (depth >= MAX_DEPTH) return '[truncated]';
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (depth >= MAX_DEPTH) return '[truncated]';
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key)
        ? '[redacted]'
        : redactValue(item, depth + 1);
    }
    return out;
  }
  return String(value);
}

function emit(level, event, fields) {
  let line;
  try {
    line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      event,
      ...redactValue(fields || {}, 0),
    });
  } catch (err) {
    line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      event,
      logError: 'fields were not serialisable',
    });
  }
  if (level === 'error') process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
}

module.exports = {
  info: (event, fields) => emit('info', event, fields),
  warn: (event, fields) => emit('warn', event, fields),
  error: (event, fields) => emit('error', event, fields),
  log: emit,
  redact: (fields) => redactValue(fields || {}, 0),
};
