// Individual uploaded documents: original file (streamed from R2), notarized copy, OCR data,
// page-by-page transcription, field corrections and the advocate's verification decision.
const express = require('express');
const { one, all, run, tx } = require('../db');
const { requireAuth, requireRole } = require('../auth');
const { ah, str, int, oneOf, id, bool, HttpError, parseJSON } = require('../util');
const files = require('../files');
const ocr = require('../ocr/worker');
const S = require('../services');

const r = express.Router();
const DOC_STATUSES = ['pending', 'under_review', 'verified', 'rejected', 'requires_correction'];
const WORKING = ['submitted', 'under_review', 'requires_correction', 'approved'];

async function loadDoc(docId) {
  const d = await one(`SELECT d.*, p.seller_id, p.status AS property_status, p.title AS property_title, p.is_published
                         FROM property_documents d JOIN properties p ON p.id = d.property_id WHERE d.id = ?`, docId);
  if (!d) throw new HttpError(404, 'Document not found');
  return d;
}
// Original (seller-uploaded) files: owning seller and staff only. Buyers never get them.
function assertOriginalAccess(d, user) {
  if (S.STAFF.includes(user.role)) return;
  if (user.role === 'seller' && d.seller_id === user.id) return;
  throw new HttpError(404, 'Document not found');
}

r.get('/documents/:id/file', requireAuth, ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  assertOriginalAccess(d, req.user);
  await files.sendFile(res, d.storage_key, d.mime_type, d.original_name, bool(req.query.download));
}));

// Notarized copy: staff and the owner; buyers when the listing is live, the paper is verified and the
// buyer has access (unlocked report, or the paywall is switched off).
r.get('/documents/:id/notarized', requireAuth, ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  if (!d.notarized_storage_key) throw new HttpError(404, 'No notarized copy has been uploaded');
  const u = req.user;
  const isStaffOrOwner = S.STAFF.includes(u.role) || (u.role === 'seller' && d.seller_id === u.id);
  if (!isStaffOrOwner) {
    if (u.role !== 'buyer' || !d.is_published || d.property_status !== 'approved' || !d.is_current || d.verification_status !== 'verified') throw new HttpError(404, 'Document not found');
    const access = await S.buyerAccess(d.property_id, u);
    if (!access.unlocked) throw new HttpError(402, 'Unlock the report for this property to open the notarized documents');
  }
  await files.sendFile(res, d.notarized_storage_key, d.notarized_mime_type, d.notarized_original_name || 'notarized', bool(req.query.download));
}));

r.get('/documents/:id', requireAuth, ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  assertOriginalAccess(d, req.user);
  const type = await one(`SELECT t.id, t.name, t.name_bn, t.description, t.instructions, t.is_required, t.is_active, t.extraction_fields, c.name AS category
                            FROM document_types t LEFT JOIN document_categories c ON c.id = t.category_id WHERE t.id = ?`, d.document_type_id);
  const notarizedBy = d.notarized_by ? await one('SELECT name FROM users WHERE id = ?', d.notarized_by) : null;
  const base = {
    document: {
      ...d, storage_key: undefined, notarized_storage_key: undefined, file_url: `/api/documents/${d.id}/file`,
      has_notarized: !!d.notarized_storage_key, notarized_url: d.notarized_storage_key ? `/api/documents/${d.id}/notarized` : null,
      notarized_by_name: notarizedBy && notarizedBy.name,
    },
    type: { ...type, extraction_fields: parseJSON(type.extraction_fields, []) },
  };
  if (req.user.role === 'seller') {
    // Sellers see status + notes + OCR progress, not the review workspaces.
    return res.json({ ...base, ocr: { job: await S.latestJob(d.id) } });
  }
  const [reviews, versions, reviewer, bundle, transcription, transcriptions] = await Promise.all([
    all(`SELECT r.*, u.name AS reviewer_name FROM document_reviews r JOIN users u ON u.id = r.reviewer_id
          WHERE r.property_document_id = ? ORDER BY r.id DESC`, d.id),
    all(`SELECT id, original_name, verification_status, uploaded_at, is_current FROM property_documents
          WHERE property_id = ? AND document_type_id = ? ORDER BY id DESC`, d.property_id, d.document_type_id),
    d.reviewed_by ? one('SELECT name FROM users WHERE id = ?', d.reviewed_by) : null,
    S.ocrBundle(d.id),
    S.latestTranscription(d.id),
    all(`SELECT t.id, t.is_complete, t.note, t.created_at, u.name AS transcribed_by_name FROM document_transcriptions t
          JOIN users u ON u.id = t.transcribed_by WHERE t.property_document_id = ? ORDER BY t.id DESC`, d.id),
  ]);
  res.json({ ...base, reviewer_name: reviewer && reviewer.name, ocr: bundle, transcription, transcriptions, reviews, versions });
}));

// Retry / re-run OCR. Creates a new job; earlier results are kept.
r.post('/documents/:id/ocr/retry', requireRole('transcriber', 'advocate', 'admin'), ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  const job = await S.latestJob(d.id);
  if (job && ['pending', 'processing'].includes(job.status)) throw new HttpError(409, 'OCR is already queued or running for this document');
  const jobId = await ocr.enqueue(d.id, req.user.id);
  ocr.kick();
  res.status(202).json({ job_id: jobId });
}));

// Transcription team: corrected field values. The original OCR result is never modified.
r.post('/documents/:id/ocr/corrections', requireRole('transcriber'), ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  const input = req.body.fields;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'fields must be an object of {key: value}');
  const fields = {};
  for (const [k, v] of Object.entries(input)) {
    const key = String(k).toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 60);
    if (!key) continue;
    fields[key] = v === null ? null : str(v, `Value for ${key}`, { max: 300 });
  }
  const note = str(req.body.note, 'Note', { max: 1000 });
  const result = await one('SELECT id FROM ocr_results WHERE property_document_id = ? ORDER BY id DESC LIMIT 1', d.id);
  await run(`INSERT INTO ocr_corrections(property_document_id, ocr_result_id, corrected_fields, note, corrected_by) VALUES (?,?,?,?,?)`,
    d.id, result ? result.id : null, JSON.stringify(fields), note, req.user.id);
  res.status(201).json({ ocr: await S.ocrBundle(d.id) });
}));

// Transcription team: save the page-by-page text (draft or complete). Every save is kept.
r.post('/documents/:id/transcription', requireRole('transcriber'), ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  if (!d.is_current) throw new HttpError(409, 'This is an older version that the seller replaced. Transcribe the current version.');
  if (!WORKING.includes(d.property_status)) throw new HttpError(409, 'The listing has not been submitted yet');
  const input = req.body.pages;
  if (!Array.isArray(input) || !input.length || input.length > 100) throw new HttpError(400, 'pages must be a list of 1 to 100 pages');
  const pages = input.map((pg, i) => ({
    page: int(pg && pg.page, `Page number ${i + 1}`, { required: true, min: 1, max: 1000 }),
    text: str(pg && pg.text, `Text of page ${i + 1}`, { max: 100000 }) || '',
  }));
  if (new Set(pages.map((p) => p.page)).size !== pages.length) throw new HttpError(400, 'Each page can appear only once');
  const complete = bool(req.body.complete);
  if (complete && pages.every((p) => !p.text.trim())) throw new HttpError(400, 'Every page is empty. Type the text of the document before marking it complete.');
  const note = str(req.body.note, 'Note', { max: 1000 });
  await tx(async () => {
    await run('INSERT INTO document_transcriptions(property_document_id, pages, is_complete, note, transcribed_by) VALUES (?,?,?,?,?)',
      d.id, JSON.stringify(pages.sort((a, b) => a.page - b.page)), complete, note, req.user.id);
    await run('UPDATE property_documents SET transcription_status = ? WHERE id = ?', complete ? 'completed' : 'in_progress', d.id);
  });
  res.status(201).json({ transcription: await S.latestTranscription(d.id), transcription_status: complete ? 'completed' : 'in_progress' });
}));

// Advocate: upload (or replace) the notarized copy. Stored privately in R2.
r.post('/documents/:id/notarized', requireRole('advocate'), files.documentUpload, ah(async (req, res) => {
  const d = await loadDoc(id(req.params.id));
  if (!d.is_current) throw new HttpError(409, 'This is an older version that the seller replaced. Use the current version.');
  if (!WORKING.includes(d.property_status)) throw new HttpError(409, 'The listing has not been submitted yet');
  if (!req.file) throw new HttpError(400, 'Choose a file to upload');
  const mime = files.sniffMime(req.file.buffer);
  if (!mime) throw new HttpError(400, 'Unsupported file. Please upload a PDF, JPG or PNG.');
  const key = await files.save(req.file.buffer, `notarized/property-${d.property_id}`, mime);
  await tx(async () => {
    await run(`UPDATE property_documents SET notarized_storage_key = ?, notarized_mime_type = ?, notarized_original_name = ?, notarized_file_size = ?,
                      notarized_by = ?, notarized_at = now() WHERE id = ?`, key, mime, req.file.originalname, req.file.size, req.user.id, d.id);
    await run('INSERT INTO document_reviews(property_document_id, reviewer_id, from_status, to_status, notes) VALUES (?,?,?,?,?)',
      d.id, req.user.id, d.verification_status, d.verification_status, `${d.notarized_storage_key ? 'Replaced' : 'Uploaded'} notarized copy: ${req.file.originalname}`);
  });
  res.status(201).json({ ok: true, notarized_url: `/api/documents/${d.id}/notarized` });
}));

// Advocate: manual verification decision. OCR and transcription status are irrelevant here.
r.post('/documents/:id/review', requireRole('advocate'), ah(async (req, res) => {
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
