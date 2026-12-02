// Schedule — Validate cron. Self-contained: only requires cron-parser + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: none — this tool takes no credentials. It only
// parses and describes a cron expression locally.
const { CronExpressionParser } = require('cron-parser');
const { z } = require('zod');

const FIELD_NAMES = ['minute', 'hour', 'dayOfMonth', 'month', 'dayOfWeek'];

function describeField(name, raw) {
  if (raw === '*') return `every ${name}`;
  if (raw.startsWith('*/')) return `every ${raw.slice(2)} (in ${name})`;
  if (raw.includes('/')) return `${name} step pattern ${raw}`;
  if (raw.includes('-') && !raw.includes(',')) return `${name} from ${raw.replace('-', ' to ')}`;
  if (raw.includes(',')) return `${name} at ${raw}`;
  return `${name} ${raw}`;
}

module.exports = {
  toolkit: 'schedule',
  name: 'Validate cron',
  write: false,
  description: 'Validates a cron expression and describes its fields in plain words.',
  input: z.object({
    expression: z.string().min(1, 'A cron expression is required'),
  }),
  run: async (credentials, input) => {
    let parsed;
    try {
      parsed = CronExpressionParser.parse(input.expression);
    } catch (e) {
      return { valid: false, expression: input.expression, error: e.message };
    }
    const parts = input.expression.trim().split(/\s+/);
    const fields = {};
    const phrases = [];
    // cron-parser also accepts 6-field expressions with a leading
    // seconds field; describe those fields instead of dropping them.
    const names = parts.length === 6 ? ['second', ...FIELD_NAMES] : parts.length === 5 ? FIELD_NAMES : [];
    names.forEach((name, i) => {
      fields[name] = parts[i];
      phrases.push(describeField(name, parts[i]));
    });
    return {
      valid: true,
      expression: input.expression,
      normalized: parsed.stringify(),
      fields,
      description: phrases.length ? `Runs at ${phrases.join(', ')}.` : 'Valid cron expression.',
      nextRun: parsed.next().toDate().toISOString(),
    };
  },
};
