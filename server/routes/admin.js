const express = require('express');
const { one, all, run, tx, getSetting, setSetting } = require('../db');
const { requireRole, hashPassword } = require('../auth');
const { ah, str, int, oneOf, id, bool, HttpError } = require('../util');
const S = require('../services');
const config = require('../config');

const r = express.Router();
r.use(requireRole('admin'));
const ROLES = ['admin', 'seller', 'buyer', 'realtor', 'advocate', 'transcriber'];
const LATEST_JOB = 'j.id = (SELECT MAX(id) FROM ocr_jobs x WHERE x.property_document_id = j.property_document_id)';

r.get('/stats', ah(async (req, res) => {
  const s = await one(`SELECT
      (SELECT COUNT(*) FROM properties) AS total_properties,
      (SELECT COUNT(*) FROM properties WHERE status = 'draft') AS drafts,
      (SELECT COUNT(*) FROM properties WHERE status IN ('submitted','under_review')) AS pending_verifications,
      (SELECT COUNT(*) FROM properties WHERE status = 'requires_correction') AS awaiting_seller,
      (SELECT COUNT(*) FROM properties WHERE status = 'approved') AS verified_properties,
      (SELECT COUNT(*) FROM properties WHERE is_published) AS published_properties,
      (SELECT COUNT(*) FROM properties WHERE status = 'rejected') AS rejected_properties,
      (SELECT COUNT(*) FROM users) AS registered_users,
      (SELECT COUNT(*) FROM visit_requests WHERE status = 'requested') AS pending_visits,
      (SELECT COUNT(*) FROM visit_requests WHERE status = 'approved' AND scheduled_at > now()) AS upcoming_visits,
      (SELECT COUNT(*) FROM property_documents d JOIN properties p ON p.id = d.property_id
        WHERE d.is_current AND d.transcription_status <> 'completed' AND p.status IN ('submitted','under_review','requires_correction','approved')) AS pending_transcriptions,
      (SELECT COUNT(*) FROM property_reports WHERE ai_status = 'ready') AS ai_reports_ready,
      (SELECT COUNT(*) FROM property_reports WHERE ai_status = 'failed') AS ai_reports_failed,
      (SELECT COUNT(*) FROM ocr_jobs j WHERE status IN ('pending','processing') AND ${LATEST_JOB}) AS pending_ocr,
      (SELECT COUNT(*) FROM ocr_jobs j WHERE status = 'failed' AND ${LATEST_JOB}) AS failed_ocr,
      (SELECT COUNT(*) FROM report_purchases WHERE status IN ('payment_pending','paid')) AS payments_to_confirm,
      (SELECT COUNT(*) FROM realtor_leads WHERE status NOT IN ('rejected','closed','cancelled')) AS active_leads`);
  s.users_by_role = await all('SELECT role, COUNT(*) AS n FROM users GROUP BY role ORDER BY role');
  res.json(s);
}));

// ---- users ----
r.get('/users', ah(async (req, res) => {
  res.json({ users: await all('SELECT id, name, email, phone, role, is_active, created_at FROM users ORDER BY id DESC'), roles: ROLES });
}));

r.post('/users', ah(async (req, res) => {
  const email = str(req.body.email, 'Email', { required: true, max: 200 }).toLowerCase();
  if (await one('SELECT id FROM users WHERE lower(email) = ?', email)) throw new HttpError(409, 'Email already registered');
  const user = await one('INSERT INTO users(name, email, phone, role, password_hash) VALUES (?,?,?,?,?) RETURNING id, name, email, role, is_active',
    str(req.body.name, 'Name', { required: true, max: 100 }), email, str(req.body.phone, 'Phone', { max: 30 }),
    oneOf(req.body.role, 'Role', ROLES), hashPassword(str(req.body.password, 'Password', { required: true, min: 6, max: 200 })));
  res.status(201).json({ user });
}));

r.put('/users/:id', ah(async (req, res) => {
  const uid = id(req.params.id);
  const u = await one('SELECT * FROM users WHERE id = ?', uid);
  if (!u) throw new HttpError(404, 'User not found');
  const role = req.body.role !== undefined ? oneOf(req.body.role, 'Role', ROLES) : u.role;
  const active = req.body.is_active !== undefined ? bool(req.body.is_active) : u.is_active;
  if (uid === req.user.id && (role !== 'admin' || !active)) throw new HttpError(400, 'You cannot remove your own admin access');
  const user = await tx(async () => {
    if (!active || role !== u.role) await run('DELETE FROM sessions WHERE user_id = ?', uid); // force re-login
    return one('UPDATE users SET role = ?, is_active = ?, updated_at = now() WHERE id = ? RETURNING id, name, email, role, is_active', role, active, uid);
  });
  res.json({ user });
}));

// ---- properties ----
r.get('/properties', ah(async (req, res) => {
  const rows = await all(`SELECT p.id, p.title, p.area, p.property_type, p.price, p.status, p.is_published, p.trust_score, p.created_at, p.updated_at, u.name AS seller_name,
                                 pr.ai_status, pr.ai_source
                            FROM properties p JOIN users u ON u.id = p.seller_id LEFT JOIN property_reports pr ON pr.property_id = p.id ORDER BY p.updated_at DESC`);
  for (const p of rows) p.documents = (await S.checklist(p.id)).summary;
  res.json({ properties: rows });
}));

// Only approved properties can be published (publishing never bypasses verification).
r.post('/properties/:id/publish', ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  const publish = bool(req.body.published);
  if (publish && p.status !== 'approved') throw new HttpError(409, 'Only properties approved by an advocate can be published');
  await tx(async () => {
    await run('UPDATE properties SET is_published = ?, updated_at = now() WHERE id = ?', publish, p.id);
    await run('INSERT INTO verification_reviews(property_id, reviewer_id, action, notes) VALUES (?,?,?,?)', p.id, req.user.id, publish ? 'published' : 'unpublished', str(req.body.notes, 'Notes', { max: 1000 }));
  });
  res.json({ ok: true });
}));

// ---- OCR monitoring ----
r.get('/ocr-jobs', ah(async (req, res) => {
  const status = req.query.status ? oneOf(req.query.status, 'Status', ['pending', 'processing', 'completed', 'failed']) : null;
  const rows = await all(`SELECT j.id, j.status, j.provider, j.attempt, j.progress, j.error_message, j.queued_at, j.started_at, j.completed_at,
                                 d.id AS document_id, d.document_type_name, d.original_name, d.verification_status, p.id AS property_id, p.title AS property_title,
                                 (${LATEST_JOB}) AS is_latest, r.mean_confidence, r.page_count
                            FROM ocr_jobs j JOIN property_documents d ON d.id = j.property_document_id JOIN properties p ON p.id = d.property_id
                            LEFT JOIN ocr_results r ON r.ocr_job_id = j.id
                           ${status ? 'WHERE j.status = ?' : ''} ORDER BY j.id DESC LIMIT 300`, ...(status ? [status] : []));
  res.json({ jobs: rows });
}));

// ---- reports & payments ----
r.get('/purchases', ah(async (req, res) => {
  // duplicate_ref_count: other purchases that used the same payment method + transaction ID (possible reuse of one payment).
  res.json({ purchases: await all(`SELECT r.*, p.title, u.name AS buyer_name, u.email AS buyer_email, c.name AS confirmed_by_name,
                                          (SELECT COUNT(*) FROM report_purchases o WHERE o.id <> r.id AND r.transaction_ref IS NOT NULL
                                              AND o.payment_method = r.payment_method AND upper(o.transaction_ref) = upper(r.transaction_ref)) AS duplicate_ref_count
                                     FROM report_purchases r JOIN properties p ON p.id = r.property_id JOIN users u ON u.id = r.buyer_id
                                     LEFT JOIN users c ON c.id = r.confirmed_by ORDER BY r.id DESC`) });
}));

const PAY_FLOW = {
  unpaid: ['payment_pending', 'paid', 'cancelled'],
  payment_pending: ['paid', 'report_unlocked', 'unpaid', 'cancelled'],
  paid: ['report_unlocked', 'cancelled'],
  report_unlocked: ['cancelled'],
  cancelled: [],
};
r.post('/purchases/:id/status', ah(async (req, res) => {
  const pu = await one('SELECT * FROM report_purchases WHERE id = ?', id(req.params.id));
  if (!pu) throw new HttpError(404, 'Purchase not found');
  const status = oneOf(req.body.status, 'Status', Object.keys(PAY_FLOW));
  if (!PAY_FLOW[pu.status].includes(status)) throw new HttpError(409, `Cannot move a ${pu.status} purchase to ${status}`);
  const paid = ['paid', 'report_unlocked'].includes(status);
  // Conditional on the old status so two admins clicking at once cannot skip a step.
  const purchase = await one(`UPDATE report_purchases SET status = ?, confirmed_by = ?, updated_at = now(),
                                     paid_at = CASE WHEN ? AND paid_at IS NULL THEN now() ELSE paid_at END,
                                     unlocked_at = CASE WHEN ? THEN now() ELSE unlocked_at END
                               WHERE id = ? AND status = ? RETURNING *`,
  status, req.user.id, paid, status === 'report_unlocked', pu.id, pu.status);
  if (!purchase) throw new HttpError(409, 'This purchase was just updated by someone else. Refresh and try again.');
  res.json({ purchase });
}));

// ---- appointments & realtors ----
r.get('/visits', ah(async (req, res) => {
  res.json({ visits: await all(`SELECT v.*, p.title, p.area, b.name AS buyer_name, b.phone AS buyer_phone, s.name AS seller_name, ru.name AS realtor_name,
                                       (SELECT l.status FROM realtor_leads l WHERE l.visit_request_id = v.id ORDER BY l.id DESC LIMIT 1) AS lead_status
                                  FROM visit_requests v JOIN properties p ON p.id = v.property_id JOIN users b ON b.id = v.buyer_id JOIN users s ON s.id = p.seller_id
                                  LEFT JOIN users ru ON ru.id = v.realtor_id
                                 ORDER BY v.scheduled_at DESC NULLS LAST, v.id DESC`) });
}));

// Realtor scoreboard: the "showed" and "sale" scores from the workflow, plus profile state.
r.get('/realtors', ah(async (req, res) => {
  res.json({ realtors: await all(`SELECT u.id, u.name, u.email, u.is_active, rp.is_listed, rp.slot_minutes,
                                         COALESCE(jsonb_array_length(rp.availability), 0) AS windows, rp.photo_storage_key IS NOT NULL AS has_photo,
                                         (SELECT COUNT(*) FROM visit_requests v WHERE v.realtor_id = u.id AND v.status = 'completed') AS showings,
                                         (SELECT COUNT(*) FROM visit_requests v WHERE v.realtor_id = u.id AND v.status = 'no_show') AS no_shows,
                                         (SELECT COUNT(*) FROM realtor_leads l WHERE l.realtor_id = u.id AND l.status = 'closed') AS sales,
                                         (SELECT COUNT(*) FROM realtor_leads l WHERE l.realtor_id = u.id AND l.status NOT IN ('rejected','closed','cancelled')) AS active_leads
                                    FROM users u LEFT JOIN realtor_profiles rp ON rp.user_id = u.id WHERE u.role = 'realtor' ORDER BY u.name`) });
}));

r.get('/leads', ah(async (req, res) => {
  res.json({ leads: await all(`SELECT l.*, p.title, b.name AS buyer_name, rr.name AS realtor_name FROM realtor_leads l
                                 JOIN properties p ON p.id = l.property_id JOIN users b ON b.id = l.buyer_id JOIN users rr ON rr.id = l.realtor_id ORDER BY l.updated_at DESC`) });
}));

// ---- settings ----
r.get('/settings', ah(async (req, res) => res.json({
  report_price: Number(await getSetting('report_price', 1500)),
  payment_instructions: await getSetting('payment_instructions', ''),
  paywall_enabled: (await getSetting('paywall_enabled', '1')) !== '0',
  ai_mode: config.ai.mode,
})));
r.put('/settings', ah(async (req, res) => {
  const price = int(req.body.report_price, 'Report price', { required: true, min: 0, max: 1_000_000 });
  const instructions = str(req.body.payment_instructions, 'Payment instructions', { max: 1000 }) || '';
  await setSetting('report_price', price);
  await setSetting('payment_instructions', instructions);
  const paywall = req.body.paywall_enabled === undefined ? true : bool(req.body.paywall_enabled);
  await setSetting('paywall_enabled', paywall ? '1' : '0');
  res.json({ report_price: price, payment_instructions: instructions, paywall_enabled: paywall });
}));

module.exports = r;
