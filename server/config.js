// Central configuration. Every value can be overridden with an environment variable.
const path = require('path');
const root = path.resolve(__dirname, '..');
const env = process.env;

module.exports = {
  root,
  port: Number(env.PORT || 3000),

  // Supabase Postgres connection string (Project Settings → Database → Connection string).
  databaseUrl: env.DATABASE_URL,
  dbSsl: env.DATABASE_SSL || 'require',          // "require" (default) or "disable" (local Postgres)
  dbCaCert: env.DATABASE_CA_CERT || null,        // path to Supabase's CA cert to verify the TLS chain
  dbPoolMax: Number(env.DATABASE_POOL_MAX || 10),
  // Optional Postgres schema (default: public). The e2e test uses a throwaway schema.
  dbSchema: env.DATABASE_SCHEMA || null,

  // File storage: "r2" (Cloudflare R2, default) or "local" (data/uploads, offline development only).
  storage: {
    driver: env.STORAGE_DRIVER || 'r2',
    r2: {
      accountId: env.R2_ACCOUNT_ID,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_BUCKET,
      // Optional override, e.g. an EU jurisdiction endpoint: https://<account>.eu.r2.cloudflarestorage.com
      endpoint: env.R2_ENDPOINT || (env.R2_ACCOUNT_ID ? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : undefined),
    },
    localDir: env.UPLOAD_DIR || path.join(root, 'data', 'uploads'),
  },

  // Demo accounts with public passwords (README). Development only: never set this in production.
  seedDemo: env.SEED_DEMO === '1',
  // First admin for a real (non-demo) database. Used only when the users table is empty.
  initialAdmin: { name: env.ADMIN_NAME || 'Admin', email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD },

  // AI report. "claude" calls the Claude API (credentials: ANTHROPIC_API_KEY, or an `ant auth login`
  // profile); "template" builds a rule-based report without AI. Default: "claude" when an Anthropic
  // credential variable is set, otherwise "template".
  ai: {
    mode: env.AI_REPORT || (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE ? 'claude' : 'template'),
    model: env.AI_MODEL || 'claude-opus-5-6',
    effort: env.AI_EFFORT || 'high',
  },

  sessionDays: Number(env.SESSION_DAYS || 7),
  cookieSecure: env.COOKIE_SECURE === '1',

  maxDocumentBytes: Number(env.MAX_DOCUMENT_MB || 15) * 1024 * 1024,
  maxImageBytes: Number(env.MAX_IMAGE_MB || 8) * 1024 * 1024,
  maxImagesPerProperty: 10,

  ocr: {
    // "tesseractjs" (default, pure JS/WASM, no install) or "tesseract-cli" (native `tesseract` binary).
    provider: env.OCR_PROVIDER || 'tesseractjs',
    languages: env.OCR_LANGS || 'ben+eng',
    // Where tesseract.js caches downloaded language models (ben/eng traineddata).
    tessdataCache: env.OCR_TESSDATA_DIR || path.join(root, 'data', 'tessdata'),
    // Optional: a folder that already contains ben.traineddata / eng.traineddata (offline installs).
    langPath: env.OCR_LANG_PATH || undefined,
    pdfDpi: Number(env.OCR_PDF_DPI || 300),
    maxPages: Number(env.OCR_MAX_PAGES || 30),
    pollMs: Number(env.OCR_POLL_MS || 1500),
    pageTimeoutMs: Number(env.OCR_PAGE_TIMEOUT_MS || 180000),
    lowConfidence: Number(env.OCR_LOW_CONFIDENCE || 55),
    pdftoppm: env.PDFTOPPM_PATH || 'pdftoppm',
    pdftotext: env.PDFTOTEXT_PATH || 'pdftotext',
    pdfinfo: env.PDFINFO_PATH || 'pdfinfo',
    tesseractBin: env.TESSERACT_PATH || 'tesseract',
    disabled: env.OCR_DISABLED === '1',
    // A job left in "processing" longer than this (its worker crashed) is put back in the queue on startup.
    staleMinutes: Number(env.OCR_STALE_MINUTES || 15),
  },
};
