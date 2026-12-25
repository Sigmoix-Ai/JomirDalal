// Transcription team: queue of submitted documents waiting for page-by-page transcription.
const express = require('express');
const { all } = require('../db');
const { requireRole } = require('../auth');
const { ah, oneOf } = require('../util');

const r = express.Router();

r.get('/transcription/documents', requireRole('transcriber', 'advocate', 'admin'), ah(async (req, res) => {
  const status = req.query.status ? oneOf(req.query.status, 'Status', ['open', 'pending', 'in_progress', 'completed']) : 'open';
  const filter = status === 'open' ? "d.transcription_status IN ('pending','in_progress')" : 'd.transcription_status = ?';
  const rows = await all(`SELECT d.id, d.document_type_name, d.original_name, d.mime_type, d.transcription_status, d.verification_status, d.uploaded_at,
                                 p.id AS property_id, p.title AS property_title, p.area, p.status AS property_status, p.submitted_at,
                                 j.status AS ocr_status, j.error_message AS ocr_error, res.page_count, res.mean_confidence,
                                 (SELECT u.name FROM document_transcriptions t JOIN users u ON u.id = t.transcribed_by
                                   WHERE t.property_document_id = d.id ORDER BY t.id DESC LIMIT 1) AS last_by,
                                 (SELECT t.created_at FROM document_transcriptions t WHERE t.property_document_id = d.id ORDER BY t.id DESC LIMIT 1) AS last_at
                            FROM property_documents d JOIN properties p ON p.id = d.property_id
                            LEFT JOIN LATERAL (SELECT * FROM ocr_jobs o WHERE o.property_document_id = d.id ORDER BY o.id DESC LIMIT 1) j ON TRUE
                            LEFT JOIN LATERAL (SELECT page_count, mean_confidence FROM ocr_results x WHERE x.property_document_id = d.id ORDER BY x.id DESC LIMIT 1) res ON TRUE
                           WHERE d.is_current AND p.status IN ('submitted','under_review','requires_correction','approved') AND ${filter}
                           ORDER BY p.submitted_at, d.id LIMIT 500`, ...(status === 'open' ? [] : [status]));
  res.json({ documents: rows });
}));

module.exports = r;
