require('dotenv').config();
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const { seedPrebuiltAgents } = require('./services/library.service');
const { authRateLimit } = require('./middleware/rateLimit');
const Build = require('./models/Build');

// Boot validation (audit Area 5 F7 / Area 2 F12): the platform cannot
// authenticate anyone without JWT_SECRET and cannot persist anything
// without MONGODB_URI, so a missing one is a named, fatal config error
// at boot — never a "healthy" server that 500s on first use. GEMINI_API_KEY
// and VAULT_ENCRYPTION_KEY stay non-fatal by design: their absence is
// handled gracefully at the call sites (named 503s / fallbacks).
function validateBootConfig() {
  const missing = [];
  if (!process.env.MONGODB_URI) missing.push('MONGODB_URI');
  if (!process.env.JWT_SECRET) missing.push('JWT_SECRET');
  if (missing.length) {
    console.error(
      `Config error: missing required environment variable(s): ${missing.join(', ')}. ` +
        'Set them (see backend/.env.example) and restart — the server will not start without them.'
    );
    process.exit(1);
  }
  if (process.env.JWT_SECRET.length < 16) {
    // A short secret is weak and is named loudly, but it is NOT made
    // fatal here: the project's own e2e harnesses boot the server with
    // short throwaway secrets ('test-secret'), and a hard exit would
    // break every suite. Operators see the warning in the boot log.
    console.error(
      'Config warning: JWT_SECRET is shorter than 16 characters — use a longer random secret in production.'
    );
  }
}
validateBootConfig();

const app = express();
// CORS (audit Area 5 F8 / Area 2 F11): only the frontend's own origin
// may read API responses from a browser. FRONTEND_ORIGIN overrides the
// local dev default.
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || 'http://localhost:5173';
app.use(
  cors({
    // Reflect the origin ONLY when it is the frontend's; any other
    // origin gets no Access-Control-Allow-Origin header at all, so a
    // browser blocks the response outright.
    origin: (origin, callback) => callback(null, origin === FRONTEND_ORIGIN),
  })
);
app.use(express.json({ limit: '1mb' }));

// Health check (used by the runtime + Docker)
app.get('/healthz', (req, res) => res.json({ ok: true }));

// Module 1 routes (auth + workspaces). Modules 2-8 mount here as they land.
// Auth endpoints are rate-limited (audit Area 2 F11): 10 attempts per
// 15 minutes per IP + email.
app.use('/api/auth', authRateLimit, require('./routes/auth.routes'));
app.use('/api/workspaces', require('./routes/workspace.routes'));
app.use('/api/blueprints', require('./routes/blueprint.routes'));
app.use('/api/library', require('./routes/library.routes'));
app.use('/api/agents', require('./routes/agent.routes'));
app.use('/api/chat', require('./routes/chat.routes'));
app.use('/api/connections', require('./routes/connection.routes'));
app.use('/api', require('./routes/build.routes'));
app.use('/api', require('./routes/deployment.routes'));
app.use('/api', require('./routes/version.routes'));
app.use('/api', require('./routes/knowledge.routes'));
app.use('/api', require('./routes/governance.routes'));
app.use('/api', require('./routes/model.routes'));
app.use('/api', require('./routes/audit.routes'));

// Error handler — plain-language errors (NFR-US-02).
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

const PORT = process.env.PORT || 5000;

// Startup sweep (audit Area 1 F11): any build still 'queued' or
// 'running' when this process boots was necessarily started before the
// boot (builds run in this process or on its queue), so it can never
// finish — mark it failed with the reason named instead of leaving it
// stuck forever.
async function sweepStaleBuilds() {
  const reason =
    'Build was interrupted: the server restarted while this build was queued or running (startup sweep). Start a new build to retry.';
  const result = await Build.updateMany(
    { status: { $in: ['queued', 'running'] } },
    { $set: { status: 'failed', error: reason, finishedAt: new Date() } }
  );
  if (result.modifiedCount) {
    console.log(
      `Startup sweep: marked ${result.modifiedCount} stuck build(s) as failed (interrupted by restart).`
    );
  }
}

async function start() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('MongoDB connected');
  try {
    await sweepStaleBuilds();
  } catch (err) {
    console.error('Startup build sweep failed:', err.message);
  }
  try {
    await seedPrebuiltAgents();
  } catch (err) {
    console.error('Failed to seed prebuilt agents:', err.message);
  }
  app.listen(PORT, () => console.log(`Nexora backend on http://localhost:${PORT}`));
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
