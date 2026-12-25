// Buyer: AI report (preview / full), mock payment flow, and appointments with realtors.
const express = require('express');
const { one, all, run, tx, getSetting } = require('../db');
const { requireAuth, requireRole } = require('../auth');
const { ah, str, oneOf, id, int, HttpError } = require('../util');
const S = require('../services');
const ai = require('../ai/report');
const A = require('../appointments');

const r = express.Router();
const buyer = requireRole('buyer');
const PAY_METHODS = ['bkash', 'nagad', 'card', 'bank_transfer'];
const DISCLAIMER = 'This report is generated from the papers the seller uploaded, as transcribed by the JomirDalal transcription team, and from the advocate\'s decisions. '
  + 'The AI summary and cross-checks are a reading aid: they do not verify anything and are not a legal opinion. Only the advocate\'s "verified" decision means a paper was checked. '
  + 'Consult a lawyer before paying any bayna.';

async function publishedOr404(pid) {
  const p = await S.getProperty(pid);
  if (!p.is_published || p.status !== 'approved') throw new HttpError(404, 'Property not found');
  return p;
}

r.get('/properties/:id/report', ah(async (req, res) => {
  const pid = id(req.params.id);
  const access = await S.buyerAccess(pid, req.user);
  const p = access.staff ? await S.getProperty(pid) : await publishedOr404(pid);
  const reportRow = await one('SELECT * FROM property_reports WHERE property_id = ?', p.id);
  const aiReport = ai.shape(reportRow);
  const cl = await S.checklist(p.id);
  const entries = [...cl.items, ...cl.retired].filter((i) => i.document);
  const findings = await all(`SELECT f.title, f.detail, f.severity, t.name AS document_type FROM verification_findings f
                              LEFT JOIN document_types t ON t.id = f.document_type_id WHERE f.property_id = ? AND f.visible_in_report ORDER BY f.id`, p.id);
  const counts = findings.reduce((a, f) => ({ ...a, [f.severity]: (a[f.severity] || 0) + 1 }), {});
  const rep = aiReport.report;

  const base = {
    property: {
      id: p.id, title: p.title, area: p.area, city: p.city, property_type: p.property_type, size_sqft: p.size_sqft,
      carpet_area_sqft: p.carpet_area_sqft, livable_area_sqft: p.livable_area_sqft, has_parking: p.has_parking,
      price: p.price, trust_score: p.trust_score, verified_at: p.decided_at,
    },
    price: reportRow ? reportRow.price : null,
    unlocked: access.unlocked,
    paywall: access.paywall !== false,
    purchase: access.purchase ? { id: access.purchase.id, status: access.purchase.status, amount: access.purchase.amount } : null,
    finding_counts: counts,
    disclaimer: DISCLAIMER,
    ai: {
      status: aiReport.status, source: aiReport.source, generated_at: aiReport.generated_at,
      model: access.staff ? aiReport.model : undefined, error: access.staff ? aiReport.error : undefined,
      headline: rep ? rep.headline : null,
      counts: rep ? { red_flags: rep.red_flags.length, mismatches: rep.cross_checks.filter((c) => c.status === 'mismatch').length, key_facts: rep.key_facts.length } : null,
    },
    // Where to send the money until a payment gateway exists (set by an admin under Settings).
    payment_instructions: access.unlocked ? null : (await getSetting('payment_instructions', '')) || null,
    documents: entries.map((i) => ({ name: i.type.name, category: i.type.category, status: i.document.verification_status, notarized: i.document.has_notarized })),
  };
  if (!access.unlocked) return res.json(base);
  res.json({ ...base, report: rep, summary: reportRow && reportRow.summary, findings });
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

// ---- appointments with realtors ----
r.get('/properties/:id/realtors', ah(async (req, res) => {
  const p = await publishedOr404(id(req.params.id));
  res.json({ property: { id: p.id, title: p.title, area: p.area }, days_ahead: A.DAYS_AHEAD, realtors: await A.listedRealtors() });
}));

r.post('/properties/:id/appointments', buyer, ah(async (req, res) => {
  const p = await publishedOr404(id(req.params.id));
  const realtorId = int(req.body.realtor_id, 'Realtor', { required: true, min: 1 });
  const message = str(req.body.message, 'Message', { max: 1000 });
  const visit = await tx(async () => {
    await run('SELECT pg_advisory_xact_lock(7351, ?::int)', realtorId); // one booking per realtor at a time
    if (await one(`SELECT id FROM visit_requests WHERE property_id = ? AND buyer_id = ? AND status = ANY(?::text[])`, p.id, req.user.id, A.ACTIVE)) {
      throw new HttpError(409, 'You already have an upcoming appointment for this property. Cancel it first to pick another time.');
    }
    const { profile, iso } = await A.assertBookable(realtorId, req.body.start);
    const { date, time } = A.dhakaParts(iso);
    return one(`INSERT INTO visit_requests(property_id, buyer_id, realtor_id, scheduled_at, duration_minutes, preferred_date, preferred_time, message)
                VALUES (?,?,?,?,?,?,?,?) RETURNING *`, p.id, req.user.id, realtorId, iso, profile.slot_minutes, date, time, message);
  });
  res.status(201).json({ visit });
}));

const VISIT_COLS = `v.*, p.title, p.area, ru.name AS realtor_name`;
r.get('/buyer/visits', buyer, ah(async (req, res) => {
  res.json({ visits: await all(`SELECT ${VISIT_COLS} FROM visit_requests v JOIN properties p ON p.id = v.property_id LEFT JOIN users ru ON ru.id = v.realtor_id
                                 WHERE v.buyer_id = ? ORDER BY v.scheduled_at DESC NULLS LAST, v.id DESC`, req.user.id) });
}));

r.post('/visits/:id/cancel', buyer, ah(async (req, res) => {
  const v = await one('SELECT * FROM visit_requests WHERE id = ? AND buyer_id = ?', id(req.params.id), req.user.id);
  if (!v) throw new HttpError(404, 'Appointment not found');
  if (!A.ACTIVE.includes(v.status)) throw new HttpError(409, 'This appointment can no longer be cancelled');
  await run(`UPDATE visit_requests SET status = 'cancelled', updated_at = now() WHERE id = ?`, v.id);
  res.json({ ok: true });
}));

// Seller: appointments booked on their listings (read-only; the realtor handles them). Buyer contact stays hidden.
r.get('/seller/visits', requireRole('seller'), ah(async (req, res) => {
  res.json({ visits: await all(`SELECT ${VISIT_COLS}, u.name AS buyer_name FROM visit_requests v JOIN properties p ON p.id = v.property_id
                                 JOIN users u ON u.id = v.buyer_id LEFT JOIN users ru ON ru.id = v.realtor_id
                                 WHERE p.seller_id = ? ORDER BY v.scheduled_at DESC NULLS LAST, v.id DESC`, req.user.id) });
}));

// The booked realtor (or an admin) confirms / declines the appointment, then marks it shown or no-show.
// Confirming creates the realtor's lead for the deal. "Shown" counts towards the realtor's showings score.
const FLOW = { requested: ['approved', 'declined'], approved: ['completed', 'no_show', 'declined'] };
r.put('/visits/:id', requireAuth, ah(async (req, res) => {
  const v = await one('SELECT * FROM visit_requests WHERE id = ?', id(req.params.id));
  if (!v) throw new HttpError(404, 'Appointment not found');
  if (!(req.user.role === 'admin' || (req.user.role === 'realtor' && v.realtor_id === req.user.id))) throw new HttpError(403, 'Only the booked realtor or an admin can change this appointment');
  const status = oneOf(req.body.status, 'Status', ['approved', 'declined', 'completed', 'no_show']);
  if (!(FLOW[v.status] || []).includes(status)) throw new HttpError(409, `Cannot change a ${v.status.replace('_', ' ')} appointment to ${status.replace('_', ' ')}`);
  if (['completed', 'no_show'].includes(status) && v.scheduled_at && new Date(v.scheduled_at) > new Date()) {
    throw new HttpError(409, 'The appointment has not happened yet');
  }
  const note = str(req.body.response_note, 'Note', { max: 1000 });
  const visit = await tx(async () => {
    const row = await one(`UPDATE visit_requests SET status = ?, response_note = COALESCE(?, response_note), handled_by = ?, updated_at = now()
                            WHERE id = ? AND status = ? RETURNING *`, status, note, req.user.id, v.id, v.status);
    if (!row) throw new HttpError(409, 'This appointment was just updated. Refresh and try again.');
    if (status === 'approved' && v.realtor_id && !(await one(`SELECT id FROM realtor_leads WHERE visit_request_id = ?`, v.id))) {
      const lead = await one(`INSERT INTO realtor_leads(property_id, buyer_id, visit_request_id, realtor_id, assigned_by, status) VALUES (?,?,?,?,?,'accepted') RETURNING id`,
        v.property_id, v.buyer_id, v.id, v.realtor_id, req.user.id);
      await run('INSERT INTO deal_tracking(lead_id, from_status, to_status, note, updated_by) VALUES (?,?,?,?,?)', lead.id, null, 'accepted', 'Appointment confirmed', req.user.id);
    }
    return row;
  });
  res.json({ visit });
}));

module.exports = r;
