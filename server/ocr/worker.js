// Background OCR queue. Jobs live in the ocr_jobs table (Postgres), so they survive restarts. Jobs are
// claimed with FOR UPDATE SKIP LOCKED, so several app instances can share the queue safely.
// The original file is downloaded from R2 to a temp folder for processing and is never modified.
// OCR never changes a document's verification_status.
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../config');
const { one, run } = require('../db');
const { getBuffer } = require('../storage');
const pdf = require('./pdf');
const { extractStructured } = require('./extract');

const providers = {
  tesseractjs: () => require('./providers/tesseractjs'),
  'tesseract-cli': () => require('./providers/tesseractCli'),
};
function provider() {
  const make = providers[config.ocr.provider];
  if (!make) throw new Error(`Unknown OCR_PROVIDER "${config.ocr.provider}". Use one of: ${Object.keys(providers).join(', ')}`);
  return make();
}

// Inserts a job (may run inside the caller's transaction). Call kick() after the transaction commits.
async function enqueue(documentId, requestedBy) {
  const row = await one(`INSERT INTO ocr_jobs(property_document_id, requested_by, attempt)
                         VALUES (?, ?, (SELECT COALESCE(MAX(attempt), 0) + 1 FROM ocr_jobs WHERE property_document_id = ?)) RETURNING id`,
  documentId, requestedBy || null, documentId);
  return row.id;
}
const kick = () => setImmediate(() => tick().catch((e) => console.error('[ocr]', e.message)));

function withTimeout(promise, ms, label) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms); }),
  ]);
}

async function processJob(job) {
  const p = provider();
  const doc = await one(`SELECT d.*, t.extraction_fields FROM property_documents d JOIN document_types t ON t.id = d.document_type_id WHERE d.id = ?`, job.property_document_id);
  if (!doc) throw new Error('Document record no longer exists');
  const pages = [];
  const warnings = [];
  const setProgress = (msg) => run('UPDATE ocr_jobs SET progress = ? WHERE id = ?', msg, job.id);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-ocr-'));
  let providerUsed = p.name;

  try {
    await setProgress('downloading original');
    const buf = await getBuffer(doc.storage_key);
    if (!buf) throw new Error('The original file is missing from storage');
    const file = path.join(tmp, `original${doc.mime_type === 'application/pdf' ? '.pdf' : doc.mime_type === 'image/png' ? '.png' : '.jpg'}`);
    fs.writeFileSync(file, buf);

    if (doc.mime_type === 'application/pdf') {
      let total = await pdf.pageCount(file);
      if (total > config.ocr.maxPages) {
        warnings.push(`Document has ${total} pages; only the first ${config.ocr.maxPages} were processed.`);
        total = config.ocr.maxPages;
      }
      let usedTextLayer = false;
      for (let n = 1; n <= total; n++) {
        await setProgress(`page ${n} of ${total}`);
        try {
          const layer = await pdf.textLayer(file, n);
          if (pdf.usableTextLayer(layer)) {
            usedTextLayer = true;
            pages.push({ page: n, text: layer, confidence: null, source: 'pdf-text-layer' });
            continue;
          }
          const img = await pdf.renderPage(file, n, tmp);
          const r = await withTimeout(p.recognizeImage(img), config.ocr.pageTimeoutMs, `Page ${n}`);
          pages.push({ page: n, text: r.text, confidence: r.confidence, source: 'ocr' });
          fs.rmSync(img, { force: true });
        } catch (e) {
          if (/timed out/.test(e.message)) await p.reset();
          pages.push({ page: n, text: '', confidence: null, source: 'error', error: e.message });
        }
      }
      if (usedTextLayer) providerUsed = `${p.name} + pdf-text-layer`;
    } else if (['image/jpeg', 'image/png'].includes(doc.mime_type)) {
      await setProgress('page 1 of 1');
      const r = await withTimeout(p.recognizeImage(file), config.ocr.pageTimeoutMs, 'OCR');
      pages.push({ page: 1, text: r.text, confidence: r.confidence, source: 'ocr' });
    } else {
      throw new Error(`Unsupported file type for OCR: ${doc.mime_type}`);
    }
  } catch (e) {
    if (/timed out/.test(e.message)) await p.reset();
    throw e;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const failedPages = pages.filter((pg) => pg.error);
  if (pages.length && failedPages.length === pages.length) {
    throw new Error(`All ${pages.length} page(s) failed: ${failedPages[0].error}`);
  }
  if (failedPages.length) warnings.push(`Pages ${failedPages.map((x) => x.page).join(', ')} could not be processed.`);

  const rawText = pages.filter((pg) => pg.text).map((pg) => (pages.length > 1 ? `--- Page ${pg.page} ---\n` : '') + pg.text.trim()).join('\n\n');
  const meaningful = rawText.replace(/---\s*Page\s*\d+\s*---/g, '').replace(/[\s\p{P}\p{S}]/gu, '');
  if (meaningful.length < 5) {
    throw new Error('No readable text was found. The scan may be blank, too blurry, too dark or too low-resolution. Ask the seller for a clearer copy, or review the original manually.');
  }

  const confs = pages.map((pg) => pg.confidence).filter((c) => typeof c === 'number');
  const meanConfidence = confs.length ? Math.round((confs.reduce((a, b) => a + b, 0) / confs.length) * 10) / 10 : null;
  if (meanConfidence !== null && meanConfidence < config.ocr.lowConfidence) {
    warnings.push(`Low OCR confidence (${meanConfidence}%). The image may be low quality; check extracted text carefully against the original.`);
  }

  const fieldDefs = Array.isArray(doc.extraction_fields) ? doc.extraction_fields : [];
  const { structured, unclassified } = extractStructured(rawText, fieldDefs);
  if (fieldDefs.length && !Object.keys(structured.fields).length) {
    warnings.push('Text was extracted but none of the expected fields were recognised. See the full text and unclassified lines.');
  }

  await run(`INSERT INTO ocr_results(ocr_job_id, property_document_id, provider, languages, page_count, raw_text, pages, structured_data, unclassified_lines, mean_confidence, warnings)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  job.id, doc.id, providerUsed, p.languages, pages.length, rawText, JSON.stringify(pages), JSON.stringify(structured), JSON.stringify(unclassified), meanConfidence, JSON.stringify(warnings));
  await run(`UPDATE ocr_jobs SET status = 'completed', provider = ?, progress = NULL, completed_at = now() WHERE id = ?`, providerUsed, job.id);
}

// Atomically claims the oldest pending job.
function claim() {
  return one(`UPDATE ocr_jobs SET status = 'processing', started_at = now(), provider = ?, error_message = NULL
               WHERE id = (SELECT id FROM ocr_jobs WHERE status = 'pending' ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
           RETURNING *`, config.ocr.provider);
}

let busy = false;
async function tick() {
  if (busy || config.ocr.disabled) return;
  busy = true;
  try {
    for (;;) {
      const job = await claim();
      if (!job) break;
      const t0 = Date.now();
      try {
        await processJob(job);
        console.log(`[ocr] job ${job.id} (doc ${job.property_document_id}) completed in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      } catch (e) {
        console.warn(`[ocr] job ${job.id} failed: ${e.message}`);
        await run(`UPDATE ocr_jobs SET status = 'failed', error_message = ?, progress = NULL, completed_at = now() WHERE id = ?`, String(e.message).slice(0, 1000), job.id);
      }
    }
  } finally {
    busy = false;
  }
}

async function start() {
  // Crash recovery: jobs stuck in "processing" for a long time (their worker died) go back to the queue.
  await run(`UPDATE ocr_jobs SET status = 'pending', progress = NULL WHERE status = 'processing' AND started_at < now() - make_interval(mins => ?)`, config.ocr.staleMinutes);
  if (config.ocr.disabled) return console.log('[ocr] worker disabled (OCR_DISABLED=1)');
  setInterval(() => tick().catch((e) => console.error('[ocr] poll error:', e.message)), config.ocr.pollMs).unref();
  kick();
  console.log(`[ocr] worker started (provider: ${config.ocr.provider}, languages: ${config.ocr.languages})`);
}

module.exports = { start, enqueue, kick, tick };
