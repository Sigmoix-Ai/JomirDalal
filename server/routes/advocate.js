// Advocate: verification queue, property review, findings, final decision and the AI report trigger.
// (Per-document decisions and notarized uploads are in routes/documents.js.)
const express = require('express');
const { one, all, run, tx, getSetting } = require('../db');
const { requireRole } = require('../auth');
const { ah, str, int, oneOf, id, bool, HttpError } = require('../util');
const S = require('../services');
const ai = require('../ai/report');

const r = express.Router();
const staff = requireRole('advocate', 'transcriber', 'admin'); // read access
const advocate = requireRole('advocate');                       // legal decisions: advocates only
const QUEUE = ['submitted', 'under_review', 'requires_correction', 'approved', 'rejected'];

r.get('/advocate/properties', staff, ah(async (req, res) => {
  const status = req.query.status ? oneOf(req.query.status, 'Status', [...QUEUE, 'open', 'requests']) : 'open';
  const filter = status === 'open' ? "p.status IN ('submitted','under_review','requires_correction')"
    : status === 'requests' ? "EXISTS (SELECT 1 FROM reverification_requests q WHERE q.property_id = p.id AND q.status = 'open')" : 'p.status = ?';
  const rows = await all(`SELECT p.id, p.title, p.area, p.property_type, p.price, p.status, p.submitted_at, p.updated_at, p.is_published, p.trust_score, u.name AS seller_name,
                                 (SELECT COUNT(*) FROM verification_findings f WHERE f.property_id = p.id) AS findings,
                                 (SELECT ai_status FROM property_reports pr WHERE pr.property_id = p.id) AS ai_status,
                                 (SELECT COUNT(*) FROM reverification_requests q WHERE q.property_id = p.id AND q.status = 'open') AS open_requests
                            FROM properties p JOIN users u ON u.id = p.seller_id WHERE ${filter} ORDER BY p.submitted_at`, ...(['open', 'requests'].includes(status) ? [] : [status]));
  for (const p of rows) {
    const cl = await S.checklist(p.id);
    const docs = [...cl.items, ...cl.retired].filter((i) => i.document).map((i) => i.document);
    p.documents = cl.summary;
    p.ocr = {
      pending: docs.filter((d) => d.ocr && ['pending', 'processing'].includes(d.ocr.status)).length,
      failed: docs.filter((d) => d.ocr && d.ocr.status === 'failed').length,
    };
  }
  res.json({ properties: rows });
}));

r.get('/advocate/properties/:id', staff, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  const [seller, images, findings, history, checklist, suggested, report, requests] = await Promise.all([
    one('SELECT id, name, email, phone FROM users WHERE id = ?', p.seller_id),
    all('SELECT id FROM property_images WHERE property_id = ? ORDER BY display_order, id', p.id),
    all(`SELECT f.*, t.name AS document_type_name, u.name AS created_by_name FROM verification_findings f
          LEFT JOIN document_types t ON t.id = f.document_type_id JOIN users u ON u.id = f.created_by WHERE f.property_id = ? ORDER BY f.id`, p.id),
    all(`SELECT v.*, u.name AS by_name FROM verification_reviews v JOIN users u ON u.id = v.reviewer_id WHERE v.property_id = ? ORDER BY v.id DESC`, p.id),
    S.checklist(p.id),
    S.suggestedTrustScore(p.id),
    one('SELECT * FROM property_reports WHERE property_id = ?', p.id),
    // Buyers' re-verification requests (sent to the seller; shown here so the advocate can re-check the papers).
    all(`SELECT q.id, q.property_document_id, q.document_type_name, q.message, q.status, q.seller_response, q.responded_at, q.created_at, u.name AS buyer_name
           FROM reverification_requests q JOIN users u ON u.id = q.buyer_id WHERE q.property_id = ? ORDER BY (q.status = 'open') DESC, q.id DESC`, p.id),
  ]);
  res.json({ property: p, seller, images: images.map((i) => `/api/properties/${p.id}/images/${i.id}`), checklist, findings, history,
    suggested_score: suggested, ai_report: ai.shape(report), reverification_requests: requests });
}));

r.post('/advocate/properties/:id/start-review', advocate, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  if (p.status !== 'submitted') throw new HttpError(409, 'Only submitted listings can be moved to review');
  await tx(async () => {
    await run(`UPDATE properties SET status = 'under_review', updated_at = now() WHERE id = ?`, p.id);
    await run('INSERT INTO verification_reviews(property_id, reviewer_id, action) VALUES (?,?,?)', p.id, req.user.id, 'review_started');
  });
  res.json({ ok: true });
}));

// Send the listing back to the seller to upload corrected / missing documents.
r.post('/advocate/properties/:id/request-correction', advocate, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  if (!['submitted', 'under_review'].includes(p.status)) throw new HttpError(409, 'Listing is not under review');
  const notes = str(req.body.notes, 'Message to seller', { required: true, max: 4000 });
  await tx(async () => {
    await run(`UPDATE properties SET status = 'requires_correction', updated_at = now() WHERE id = ?`, p.id);
    await run('INSERT INTO verification_reviews(property_id, reviewer_id, action, notes) VALUES (?,?,?,?)', p.id, req.user.id, 'correction_requested', notes);
  });
  res.json({ ok: true });
}));

r.post('/advocate/properties/:id/findings', advocate, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  const typeId = int(req.body.document_type_id, 'Document type', { min: 1 });
  if (typeId && !(await one('SELECT id FROM document_types WHERE id = ?', typeId))) throw new HttpError(400, 'Unknown document type');
  await run(`INSERT INTO verification_findings(property_id, document_type_id, title, detail, severity, visible_in_report, created_by) VALUES (?,?,?,?,?,?,?)`,
    p.id, typeId, str(req.body.title, 'Finding', { required: true, max: 200 }), str(req.body.detail, 'Detail', { max: 4000 }),
    oneOf(req.body.severity || 'info', 'Severity', ['ok', 'info', 'warning', 'critical']), req.body.visible_in_report === undefined || bool(req.body.visible_in_report), req.user.id);
  res.status(201).json({ ok: true });
}));

r.delete('/advocate/findings/:id', advocate, ah(async (req, res) => {
  const f = await one('SELECT f.*, p.status FROM verification_findings f JOIN properties p ON p.id = f.property_id WHERE f.id = ?', id(req.params.id));
  if (!f) throw new HttpError(404, 'Finding not found');
  if (['approved', 'rejected'].includes(f.status)) throw new HttpError(409, 'Findings of a decided listing are part of the record and cannot be deleted');
  await run('DELETE FROM verification_findings WHERE id = ?', f.id);
  res.json({ ok: true });
}));

// Final decision. Approval requires every active required document to be verified by an advocate AND
// transcribed by the transcription team, and every other uploaded document to have a decision.
// OCR results play no part in this check.
r.post('/advocate/properties/:id/decision', advocate, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  if (!['submitted', 'under_review'].includes(p.status)) throw new HttpError(409, 'Listing is not awaiting a decision');
  const decision = oneOf(req.body.decision, 'Decision', ['approve', 'reject']);
  const notes = str(req.body.notes, 'Notes', { max: 4000 });

  if (decision === 'reject') {
    if (!notes) throw new HttpError(400, 'Explain why the listing is rejected');
    await tx(async () => {
      await run(`UPDATE properties SET status = 'rejected', is_published = FALSE, decided_at = now(), decided_by = ?, updated_at = now() WHERE id = ?`, req.user.id, p.id);
      await run('INSERT INTO verification_reviews(property_id, reviewer_id, action, notes) VALUES (?,?,?,?)', p.id, req.user.id, 'rejected', notes);
    });
    return res.json({ ok: true });
  }

  const cl = await S.checklist(p.id);
  const problems = [];
  for (const i of cl.items) {
    const d = i.document;
    if (i.type.is_required) {
      if (!d) problems.push(`${i.type.name}: not uploaded`);
      else {
        if (d.verification_status !== 'verified') problems.push(`${i.type.name}: ${d.verification_status.replace(/_/g, ' ')}`);
        if (d.transcription_status !== 'completed') problems.push(`${i.type.name}: transcription not completed`);
      }
    } else if (d && ['pending', 'under_review'].includes(d.verification_status)) {
      problems.push(`${i.type.name} (optional): still ${d.verification_status.replace(/_/g, ' ')}`);
    }
  }
  if (problems.length) return res.status(400).json({ error: 'Every required document must be verified and transcribed (and uploaded optional ones decided) before approval', missing: problems });
  if (await one("SELECT id FROM verification_findings WHERE property_id = ? AND severity = 'critical' LIMIT 1", p.id)) {
    throw new HttpError(400, 'There is a critical finding on this listing. Resolve it or reject the listing.');
  }
  const score = req.body.trust_score === undefined || req.body.trust_score === '' ? (await S.suggestedTrustScore(p.id)).score
    : int(req.body.trust_score, 'Trust Score', { min: 0, max: 100 });
  const publish = req.body.publish === undefined ? true : bool(req.body.publish);
  const price = Number(await getSetting('report_price', 1500));
  await tx(async () => {
    await run(`UPDATE properties SET status = 'approved', is_published = ?, trust_score = ?, decided_at = now(), decided_by = ?, updated_at = now() WHERE id = ?`,
      publish, score, req.user.id, p.id);
    await run('INSERT INTO verification_reviews(property_id, reviewer_id, action, notes, trust_score) VALUES (?,?,?,?,?)', p.id, req.user.id, 'approved', notes, score);
    if (publish) await run('INSERT INTO verification_reviews(property_id, reviewer_id, action) VALUES (?,?,?)', p.id, req.user.id, 'published');
    await run(`INSERT INTO property_reports(property_id, price, summary, generated_by) VALUES (?,?,?,?)
               ON CONFLICT (property_id) DO UPDATE SET summary = EXCLUDED.summary, generated_by = EXCLUDED.generated_by, generated_at = now()`,
    p.id, price, notes, req.user.id);
  });
  await ai.request(p.id, req.user.id); // the AI report is (re)built from the final, approved state
  res.json({ ok: true, trust_score: score });
}));

// Generate / regenerate the AI report (also before approval, as a draft for the advocate).
r.post('/advocate/properties/:id/ai-report', requireRole('advocate', 'admin'), ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  if (p.status === 'draft') throw new HttpError(409, 'The listing has not been submitted yet');
  const cl = await S.checklist(p.id);
  if (!cl.summary.uploaded_total) throw new HttpError(409, 'There are no documents to build a report from');
  if (!(await ai.request(p.id, req.user.id))) throw new HttpError(409, 'The AI report is already being generated');
  res.status(202).json({ ok: true });
}));

module.exports = r;
