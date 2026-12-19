// Individual uploaded documents: file access (streamed from R2), OCR data, corrections and manual verification.
const express = require('express');
const { one, all, run, tx } = require('../db');
const { requireAuth, requireRole } = require('../auth');
const { ah, str, oneOf, id, bool, HttpError, parseJSON } = require('../util');
const files = require('../files');
const ocr = require('../ocr/worker');
const S = require('../services');

const r = express.Router();
const DOC_STATUSES = ['pending', 'under_review', 'verified', 'rejected', 'requires_correction'];

async function loadDoc(docId) {
  const d = await one(`SELECT d.*, p.seller_id, p.status AS property_status, p.title AS property_title
                         FROM property_documents d JOIN properties p ON p.id = d.property_id WHERE d.id = ?`, docId);
  if (!d) throw new HttpError(404, 'Document not found');
  return d;
}
// Original documents: owning seller, trust team and admin only. Buyers never get them.
function assertDocAccess(d, user) {
  if (S.STAFF.includes(user.role)) return;
  if (user.role === 'seller' && d.seller_id === user.id) return;
  throw new HttpError(404, 'Document not found');
}

r.get('/documents/:id/file', requireAuth, ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  assertDocAccess(d, req.user);
  await files.sendFile(res, d.storage_key, d.mime_type, d.original_name, bool(req.query.download));
}));

r.get('/documents/:id', requireAuth, ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  assertDocAccess(d, req.user);
  const type = await one(`SELECT t.id, t.name, t.name_bn, t.description, t.instructions, t.is_required, t.is_active, t.extraction_fields, c.name AS category
                            FROM document_types t LEFT JOIN document_categories c ON c.id = t.category_id WHERE t.id = ?`, d.document_type_id);
  const base = {
    document: { ...d, storage_key: undefined, file_url: `/api/documents/${d.id}/file` },
    type: { ...type, extraction_fields: parseJSON(type.extraction_fields, []) },
  };
  if (req.user.role === 'seller') {
    // Sellers see status + notes + OCR progress, not the extracted-data review workspace.
    return res.json({ ...base, ocr: { job: await S.latestJob(d.id) } });
  }
  const [reviews, versions, reviewer, bundle] = await Promise.all([
    all(`SELECT r.*, u.name AS reviewer_name FROM document_reviews r JOIN users u ON u.id = r.reviewer_id
          WHERE r.property_document_id = ? ORDER BY r.id DESC`, d.id),
    all(`SELECT id, original_name, verification_status, uploaded_at, is_current FROM property_documents
          WHERE property_id = ? AND document_type_id = ? ORDER BY id DESC`, d.property_id, d.document_type_id),
    d.reviewed_by ? one('SELECT name FROM users WHERE id = ?', d.reviewed_by) : null,
    S.ocrBundle(d.id),
  ]);
  res.json({ ...base, reviewer_name: reviewer && reviewer.name, ocr: bundle, reviews, versions });
}));

// Retry / re-run OCR. Creates a new job; earlier results are kept.
r.post('/documents/:id/ocr/retry', requireRole('trust', 'admin'), ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  const job = await S.latestJob(d.id);
  if (job && ['pending', 'processing'].includes(job.status)) throw new HttpError(409, 'OCR is already queued or running for this document');
  const jobId = await ocr.enqueue(d.id, req.user.id);
  ocr.kick();
  res.status(202).json({ job_id: jobId });
}));

// Save corrected field values (and optionally corrected text). The original OCR result is never modified.
r.post('/documents/:id/ocr/corrections', requireRole('trust'), ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  const input = req.body.fields;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'fields must be an object of {key: value}');
  const fields = {};
  for (const [k, v] of Object.entries(input)) {
    const key = String(k).toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 60);
    if (!key) continue;
    fields[key] = v === null ? null : str(v, `Value for ${key}`, { max: 300 });
  }
  const text = str(req.body.corrected_text, 'Corrected text', { max: 200000 });
  const note = str(req.body.note, 'Note', { max: 1000 });
  const result = await one('SELECT id FROM ocr_results WHERE property_document_id = ? ORDER BY id DESC LIMIT 1', d.id);
  await run(`INSERT INTO ocr_corrections(property_document_id, ocr_result_id, corrected_fields, corrected_text, note, corrected_by) VALUES (?,?,?,?,?,?)`,
    d.id, result ? result.id : null, JSON.stringify(fields), text, note, req.user.id);
  res.status(201).json({ ocr: await S.ocrBundle(d.id) });
}));

// Manual verification decision. Only trust team members; OCR status is irrelevant here.
r.post('/documents/:id/review', requireRole('trust'), ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  if (!d.is_current) throw new HttpError(409, 'This is an older version that was replaced by the seller. Review the current version.');
  if (!['submitted', 'under_review'].includes(d.property_status)) throw new HttpError(409, 'Documents can be reviewed only while the listing is submitted or under review');
  const status = oneOf(req.body.status, 'Status', DOC_STATUSES);
  const notes = str(req.body.notes, 'Notes', { max: 4000 });
  if (['rejected', 'requires_correction'].includes(status) && !notes) throw new HttpError(400, 'Please add a note explaining what is wrong, so the seller knows what to fix');
  const document = await tx(async () => {
    const row = await one(`UPDATE property_documents SET verification_status = ?, verification_notes = ?, reviewed_by = ?, reviewed_at = now() WHERE id = ?
                           RETURNING id, verification_status, verification_notes, reviewed_at`, status, notes, req.user.id, d.id);
    await run('INSERT INTO document_reviews(property_document_id, reviewer_id, from_status, to_status, notes) VALUES (?,?,?,?,?)', d.id, req.user.id, d.verification_status, status, notes);
    const moved = await run(`UPDATE properties SET status = 'under_review', updated_at = now() WHERE id = ? AND status = 'submitted'`, d.property_id);
    if (moved.rowCount) await run('INSERT INTO verification_reviews(property_id, reviewer_id, action) VALUES (?,?,?)', d.property_id, req.user.id, 'review_started');
    return row;
  });
  res.json({ document });
}));

module.exports = r;
