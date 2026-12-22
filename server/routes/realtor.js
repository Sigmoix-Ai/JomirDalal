// Realtor: assigned leads and simple deal tracking.
const express = require('express');
const { one, all, run, tx } = require('../db');
const { requireRole } = require('../auth');
const { ah, str, oneOf, id, bool, HttpError } = require('../util');

const r = express.Router();
const realtor = requireRole('realtor');
const PROGRESS = ['negotiation', 'deal_in_progress', 'registration_completed', 'closed', 'cancelled'];
const FINAL = ['rejected', 'closed', 'cancelled'];

async function myLead(req) {
  const l = await one('SELECT * FROM realtor_leads WHERE id = ? AND realtor_id = ?', id(req.params.id), req.user.id);
  if (!l) throw new HttpError(404, 'Lead not found');
  return l;
}
async function move(lead, to, note, userId) {
  await tx(async () => {
    await run(`UPDATE realtor_leads SET status = ?, notes = COALESCE(?, notes), updated_at = now() WHERE id = ?`, to, note, lead.id);
    await run('INSERT INTO deal_tracking(lead_id, from_status, to_status, note, updated_by) VALUES (?,?,?,?,?)', lead.id, lead.status, to, note, userId);
  });
}

r.get('/realtor/leads', realtor, ah(async (req, res) => {
  const rows = await all(`SELECT l.*, p.title, p.area, p.city, p.address, p.price, p.property_type, p.size_sqft, p.trust_score,
                           b.name AS buyer_name, b.email AS buyer_email, b.phone AS buyer_phone,
                           s.name AS seller_name, s.email AS seller_email, s.phone AS seller_phone,
                           v.preferred_date, v.preferred_time, v.status AS visit_status
                      FROM realtor_leads l JOIN properties p ON p.id = l.property_id JOIN users b ON b.id = l.buyer_id JOIN users s ON s.id = p.seller_id
                      LEFT JOIN visit_requests v ON v.id = l.visit_request_id
                     WHERE l.realtor_id = ? ORDER BY l.updated_at DESC`, req.user.id);
  // Buyer and seller contact details are revealed only after the realtor accepts the lead.
  const leads = rows.map((l) => (l.status === 'lead_received' || l.status === 'rejected'
    ? { ...l, buyer_email: null, buyer_phone: null, seller_email: null, seller_phone: null } : l));
  const history = await all(`SELECT d.*, u.name AS by_name FROM deal_tracking d JOIN users u ON u.id = d.updated_by
                        WHERE d.lead_id IN (SELECT id FROM realtor_leads WHERE realtor_id = ?) ORDER BY d.id DESC`, req.user.id);
  res.json({ leads: leads.map((l) => ({ ...l, history: history.filter((h) => h.lead_id === l.id) })) });
}));

r.post('/realtor/leads/:id/respond', realtor, ah(async (req, res) => {
  const l = await myLead(req);
  if (l.status !== 'lead_received') throw new HttpError(409, 'You have already responded to this lead');
  await move(l, bool(req.body.accept) ? 'accepted' : 'rejected', str(req.body.note, 'Note', { max: 1000 }), req.user.id);
  res.json({ ok: true });
}));

r.post('/realtor/leads/:id/status', realtor, ah(async (req, res) => {
  const l = await myLead(req);
  if (l.status === 'lead_received') throw new HttpError(409, 'Accept the lead first');
  if (FINAL.includes(l.status)) throw new HttpError(409, `This lead is ${l.status}`);
  const status = oneOf(req.body.status, 'Status', PROGRESS);
  await move(l, status, str(req.body.note, 'Note', { max: 1000 }), req.user.id);
  res.json({ ok: true });
}));

module.exports = r;
