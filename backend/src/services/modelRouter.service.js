// Model routing (Phase 2E, Workstream 4): one place decides which
// Gemini model id a given task runs on. Resolution order:
//   (a) the agent's own override (agent.model), when set;
//   (b) the platform routing table (MODEL_ROUTES env var: a JSON object
//       mapping task name -> model id);
//   (c) the platform default: GEMINI_MODEL env var, else
//       'gemini-2.5-flash'.
// When nothing is configured this returns exactly the value the call
// sites used inline before routing existed, so behaviour is unchanged.
// Gemini only: routing selects among Gemini model ids, no providers.

const DEFAULT_MODEL = 'gemini-2.5-flash';

// The routing table is read and parsed AT CALL TIME: tests (and an
// operator restarting with new env) mutate process.env, so nothing is
// cached. Invalid JSON or a non-object value is treated as an empty
// table — routing must never throw.
function getRoutingTable() {
  const raw = process.env.MODEL_ROUTES;
  if (!raw || typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      console.error('MODEL_ROUTES is not a JSON object — ignoring it.');
      return {};
    }
    return parsed;
  } catch (err) {
    console.error('MODEL_ROUTES is not valid JSON — ignoring it.');
    return {};
  }
}

function resolveModel({ task, agent } = {}) {
  if (agent && typeof agent.model === 'string' && agent.model.trim()) {
    return agent.model.trim();
  }
  const table = getRoutingTable();
  const routed = task ? table[task] : undefined;
  if (typeof routed === 'string' && routed.trim()) {
    return routed.trim();
  }
  return process.env.GEMINI_MODEL || DEFAULT_MODEL;
}

// Deduped model id suggestions for the UI: the built-in default first,
// then the platform default, then every model named in the routing
// table. Empties are removed.
function modelOptions() {
  const values = [
    DEFAULT_MODEL,
    process.env.GEMINI_MODEL,
    ...Object.values(getRoutingTable()),
  ];
  const seen = new Set();
  const options = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    options.push(trimmed);
  }
  return options;
}

module.exports = { resolveModel, getRoutingTable, modelOptions };
