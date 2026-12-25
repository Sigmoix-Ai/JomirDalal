const path = require('path');
const express = require('express');
const config = require('./config');
const db = require('./db');
const { seed } = require('./seed');
const { storage } = require('./storage');
const { loadUser, csrfGuard } = require('./auth');
const ocrWorker = require('./ocr/worker');
const aiReport = require('./ai/report');
const docTypes = require('./routes/documentTypes');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

const api = express.Router();
api.use(loadUser, csrfGuard);
api.use('/auth', require('./routes/auth'));
api.use(docTypes.pub);
api.use('/admin', docTypes.admin);
api.use('/admin', require('./routes/admin'));
api.use(require('./routes/properties'));
api.use(require('./routes/documents'));
api.use(require('./routes/advocate'));
api.use(require('./routes/transcription'));
api.use(require('./routes/buyer'));
api.use(require('./routes/reverification'));
api.use(require('./routes/realtor'));
api.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use('/api', api);

app.use(express.static(path.join(config.root, 'public'), { index: 'index.html' }));
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(config.root, 'public', 'index.html')));

// Errors: known HttpErrors return their message; anything else is logged and hidden from the client.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server' });
});

async function main() {
  await db.migrate();                 // applies supabase/migrations/*.sql (idempotent)
  await seed();
  await aiReport.recover();
  const store = storage();
  await store.check();                // fail fast if the R2 bucket / credentials are wrong
  console.log(`[db] connected to Postgres · [storage] ${store.name === 'r2' ? `Cloudflare R2 bucket "${config.storage.r2.bucket}"` : `local folder ${config.storage.localDir} (development only)`}`);
  app.listen(config.port, () => {
    console.log(`JomirDalal running at http://localhost:${config.port}`);
    console.log(`[ai-report] ${config.ai.mode === 'claude' ? `Claude (${config.ai.model})` : 'rule-based template (no Claude credentials; set ANTHROPIC_API_KEY or AI_REPORT=claude)'}`);
    ocrWorker.start().catch((e) => console.error('[ocr] failed to start:', e.message));
  });
}

main().catch((e) => {
  console.error(`\nStartup failed: ${e.message}\n`);
  process.exit(1);
});
