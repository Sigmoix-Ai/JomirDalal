// Buyer: Dolil Report (preview / full), mock payment flow and visit requests.
const express = require('express');
const { one, all, run, getSetting } = require('../db');
const { requireAuth, requireRole } = require('../auth');
const { ah, str, oneOf, id, HttpError, parseJSON } = require('../util');
const S = require('../services');

const r = express.Router();
const buyer = requireRole('buyer');
const PAY_METHODS = ['bkash', 'nagad', 'card', 'bank_transfer'];
const DISCLAIMER = 'This report records what the JomirDalal trust team checked and found in the documents provided. Text extracted by OCR is shown only where a reviewer verified the document; it is a reading aid, not a legal opinion. Consult a lawyer before paying any bayna.';

async function publishedOr404(pid) {
  const p = await S.getProperty(pid);
  if (!p.is_published || p.status !== 'approved') throw new HttpError(404, 'Property not found');
  return p;
}

async function reportAccess(pid, user) {
  if (!user) return { unlocked: false };
  if (S.STAFF.includes(user.role)) return { unlocked: true, staff: true };
  if (user.role !== 'buyer') return { unlocked: false };
  const purchase = await one(`SELECT * FROM report_purchases WHERE property_id = ? AND buyer_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 1`, pid, user.id);
  return { unlocked: !!purchase && purchase.status === 'report_unlocked', purchase };
}

r.get('/properties/:id/report', ah(async (req, res) => {
  const pid = id(req.params.id);
  const access = await reportAccess(pid, req.user);
  const p = access.staff ? await S.getProperty(pid) : await publishedOr404(pid);
  const report = await one('SELECT price, summary, generated_at FROM property_reports WHERE property_id = ?', p.id);
  const cl = await S.checklist(p.id);
  const entries = [...cl.items, ...cl.retired].filter((i) => i.document);
  const findings = await all(`SELECT f.title, f.detail, f.severity, t.name AS document_type FROM verification_findings f
                              LEFT JOIN document_types t ON t.id = f.document_type_id WHERE f.property_id = ? AND f.visible_in_report ORDER BY f.id`, p.id);
  const counts = findings.reduce((a, f) => ({ ...a, [f.severity]: (a[f.severity] || 0) + 1 }), {});
  const typeDefs = new Map((await all('SELECT id, extraction_fields FROM document_types WHERE id = ANY(?::bigint[])', entries.map((i) => i.type.id)))
    .map((t) => [t.id, parseJSON(t.extraction_fields, [])]));

  const base = {
    property: { id: p.id, title: p.title, area: p.area, city: p.city, property_type: p.property_type, size_sqft: p.size_sqft, price: p.price, trust_score: p.trust_score, verified_at: p.decided_at },
    price: report ? report.price : null,
    unlocked: access.unlocked,
    purchase: access.purchase ? { id: access.purchase.id, status: access.purchase.status, amount: access.purchase.amount } : null,
    finding_counts: counts,
    disclaimer: DISCLAIMER,
    // Where to send the money until a payment gateway exists (set by an admin under Settings).
    payment_instructions: access.unlocked ? null : (await getSetting('payment_instructions', '')) || null,
  };

  if (!access.unlocked) {
    // Preview: which documents were checked and their outcome; no extracted values, no finding text.
    return res.json({
      ...base,
      documents: entries.map((i) => ({
        name: i.type.name, category: i.type.category, status: i.document.verification_status,
        includes: i.document.verification_status === 'verified' ? (typeDefs.get(i.type.id) || []).filter((f) => f.in_report).map((f) => f.label) : [],
      })),
    });
  }

  // Full report: only fields the admin marked "in_report", and only from manually verified documents.
  const documents = [];
  for (const i of entries) {
    const d = i.document;
    const allowed = new Map((typeDefs.get(i.type.id) || []).filter((f) => f.in_report).map((f) => [f.key, f.label]));
    const extracted = [];
    if (d.verification_status === 'verified') {
      for (const [k, v] of Object.entries(await S.effectiveFields(d.id))) {
        if (allowed.has(k)) extracted.push({ label: allowed.get(k), value: v.value, corrected_by_reviewer: v.corrected });
      }
    }
    documents.push({ name: i.type.name, category: i.type.category, status: d.verification_status, reviewed_at: d.reviewed_at, extracted });
  }
  res.json({ ...base, summary: report && report.summary, documents, findings });
}));

// ---- purchases (mock / manual payment) ----
r.post('/properties/:id/report/purchase', buyer, ah(async (req, res) => {
  const p = await publishedOr404(id(req.params.id));
  const report = await one('SELECT * FROM property_reports WHERE property_id = ?', p.id);
  if (!report) throw new HttpError(409, 'The report for this property is not available yet');
  const existing = await one(`SELECT * FROM report_purchases WHERE property_id = ? AND buyer_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 1`, p.id, req.user.id);
  if (existing) return res.json({ purchase: existing });
  const purchase = await one('INSERT INTO report_purchases(report_id, property_id, buyer_id, amount) VALUES (?,?,?,?) RETURNING *', report.id, p.id, req.user.id, report.price);
  res.status(201).json({ purchase });
}));

// Buyer reports having paid (e.g. bKash transaction id). An admin confirms it manually.
r.post('/purchases/:id/pay', buyer, ah(async (req, res) => {
  const pu = await one('SELECT * FROM report_purchases WHERE id = ? AND buyer_id = ?', id(req.params.id), req.user.id);
  if (!pu) throw new HttpError(404, 'Purchase not found');
  if (pu.status !== 'unpaid') throw new HttpError(409, `Payment is already ${pu.status.replace('_', ' ')}`);
  const method = oneOf(req.body.payment_method, 'Payment method', PAY_METHODS);
  const ref = str(req.body.transaction_ref, 'Transaction ID', { required: true, max: 100 });
  // One real payment can only unlock one report: refuse a transaction ID already used on another purchase
  // that is pending or paid. (Rejected payments go back to "unpaid" and don't block the ID.)
  const reused = await one(`SELECT id FROM report_purchases WHERE id <> ? AND payment_method = ? AND upper(transaction_ref) = upper(?)
                              AND status IN ('payment_pending','paid','report_unlocked') LIMIT 1`, pu.id, method, ref);
  if (reused) throw new HttpError(409, 'This transaction ID has already been used for another payment. Check the ID from your payment receipt.');
  const purchase = await one(`UPDATE report_purchases SET status = 'payment_pending', payment_method = ?, transaction_ref = ?, updated_at = now() WHERE id = ? RETURNING *`, method, ref, pu.id);
  res.json({ purchase });
}));

r.get('/buyer/purchases', buyer, ah(async (req, res) => {
  res.json({ purchases: await all(`SELECT r.*, p.title, p.area FROM report_purchases r JOIN properties p ON p.id = r.property_id WHERE r.buyer_id = ? ORDER BY r.id DESC`, req.user.id) });
}));

// ---- visits ----
r.post('/properties/:id/visits', buyer, ah(async (req, res) => {
  const p = await publishedOr404(id(req.params.id));
  const date = str(req.body.preferred_date, 'Date', { required: true, max: 10 });
  const time = str(req.body.preferred_time, 'Time', { required: true, max: 5 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new HttpError(400, 'Date must be YYYY-MM-DD');
  if (date < new Date().toISOString().slice(0, 10)) throw new HttpError(400, 'Pick a date from today onwards');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpError(400, 'Time must be HH:MM');
  if (await one(`SELECT id FROM visit_requests WHERE property_id = ? AND buyer_id = ? AND status = 'requested'`, p.id, req.user.id)) {
    throw new HttpError(409, 'You already have a pending visit request for this property');
  }
  const visit = await one('INSERT INTO visit_requests(property_id, buyer_id, preferred_date, preferred_time, message) VALUES (?,?,?,?,?) RETURNING *',
    p.id, req.user.id, date, time, str(req.body.message, 'Message', { max: 1000 }));
  res.status(201).json({ visit });
}));

r.get('/buyer/visits', buyer, ah(async (req, res) => {
  res.json({ visits: await all(`SELECT v.*, p.title, p.area FROM visit_requests v JOIN properties p ON p.id = v.property_id WHERE v.buyer_id = ? ORDER BY v.id DESC`, req.user.id) });
}));

r.post('/visits/:id/cancel', buyer, ah(async (req, res) => {
  const v = await one('SELECT * FROM visit_requests WHERE id = ? AND buyer_id = ?', id(req.params.id), req.user.id);
  if (!v) throw new HttpError(404, 'Visit request not found');
  if (!['requested', 'approved'].includes(v.status)) throw new HttpError(409, 'This visit can no longer be cancelled');
  await run(`UPDATE visit_requests SET status = 'cancelled', updated_at = now() WHERE id = ?`, v.id);
  res.json({ ok: true });
}));

// Seller (own properties) or admin responds to a visit. Buyer phone numbers stay hidden from sellers.
r.get('/seller/visits', requireRole('seller'), ah(async (req, res) => {
  res.json({ visits: await all(`SELECT v.*, p.title, p.area, u.name AS buyer_name FROM visit_requests v JOIN properties p ON p.id = v.property_id
                                 JOIN users u ON u.id = v.buyer_id WHERE p.seller_id = ? ORDER BY v.id DESC`, req.user.id) });
}));

r.put('/visits/:id', requireAuth, ah(async (req, res) => {
  const v = await one('SELECT v.*, p.seller_id FROM visit_requests v JOIN properties p ON p.id = v.property_id WHERE v.id = ?', id(req.params.id));
  if (!v) throw new HttpError(404, 'Visit request not found');
  if (!(req.user.role === 'admin' || (req.user.role === 'seller' && v.seller_id === req.user.id))) throw new HttpError(403, 'Not allowed');
  const status = oneOf(req.body.status, 'Status', ['approved', 'declined', 'completed']);
  const allowed = { requested: ['approved', 'declined'], approved: ['completed', 'declined'] };
  if (!(allowed[v.status] || []).includes(status)) throw new HttpError(409, `Cannot change a ${v.status} visit to ${status}`);
  const visit = await one(`UPDATE visit_requests SET status = ?, response_note = ?, handled_by = ?, updated_at = now() WHERE id = ? RETURNING *`,
    status, str(req.body.response_note, 'Note', { max: 1000 }), req.user.id, v.id);
  res.json({ visit });
}));

module.exports = r;
