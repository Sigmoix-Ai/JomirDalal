// Realtor: public profile (photo, bio, weekly availability), appointments booked by buyers, and deals.
const express = require('express');
const { one, all, run, tx } = require('../db');
const { requireRole } = require('../auth');
const { ah, str, int, oneOf, id, bool, HttpError, parseJSON } = require('../util');
const files = require('../files');
const A = require('../appointments');

const r = express.Router();
const realtor = requireRole('realtor');
const PROGRESS = ['negotiation', 'deal_in_progress', 'registration_completed', 'closed', 'cancelled'];
const FINAL = ['rejected', 'closed', 'cancelled'];
const SLOT_LENGTHS = [30, 45, 60, 90, 120];

async function ensureProfile(userId) {
  await run('INSERT INTO realtor_profiles(user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING', userId);
  return one('SELECT * FROM realtor_profiles WHERE user_id = ?', userId);
}

// ---- profile ----
r.get('/realtor/profile', realtor, ah(async (req, res) => {
  const p = await ensureProfile(req.user.id);
  res.json({
    profile: { bio: p.bio, availability: parseJSON(p.availability, []), slot_minutes: p.slot_minutes, is_listed: p.is_listed, has_photo: !!p.photo_storage_key },
    card: await A.realtorCard(req.user.id),
    preview_slots: A.freeSlots(p, []).slice(0, 12),
  });
}));

r.put('/realtor/profile', realtor, ah(async (req, res) => {
  await ensureProfile(req.user.id);
  const availability = A.cleanAvailability(req.body.availability || []);
  const slot = int(req.body.slot_minutes, 'Appointment length', { required: true, min: 30, max: 120 });
  if (!SLOT_LENGTHS.includes(slot)) throw new HttpError(400, `Appointment length must be one of ${SLOT_LENGTHS.join(', ')} minutes`);
  await run(`UPDATE realtor_profiles SET bio = ?, availability = ?, slot_minutes = ?, is_listed = ?, updated_at = now() WHERE user_id = ?`,
    str(req.body.bio, 'About you', { max: 1000 }), JSON.stringify(availability), slot, req.body.is_listed === undefined ? true : bool(req.body.is_listed), req.user.id);
  res.json({ ok: true });
}));

r.post('/realtor/profile/photo', realtor, files.photoUpload, ah(async (req, res) => {
  await ensureProfile(req.user.id);
  if (!req.file) throw new HttpError(400, 'Choose a photo');
  const mime = files.sniffMime(req.file.buffer);
  if (!['image/jpeg', 'image/png'].includes(mime)) throw new HttpError(400, 'The photo must be a JPG or PNG image');
  const key = await files.save(req.file.buffer, `realtors/user-${req.user.id}`, mime);
  await run('UPDATE realtor_profiles SET photo_storage_key = ?, photo_mime_type = ?, updated_at = now() WHERE user_id = ?', key, mime, req.user.id);
  res.status(201).json({ photo_url: `/api/realtors/${req.user.id}/photo` });
}));

// Public: realtor photos are shown to buyers on the booking page.
r.get('/realtors/:id/photo', ah(async (req, res) => {
  const p = await one(`SELECT rp.photo_storage_key, rp.photo_mime_type FROM realtor_profiles rp JOIN users u ON u.id = rp.user_id
                        WHERE rp.user_id = ? AND u.role = 'realtor' AND u.is_active`, id(req.params.id));
  if (!p || !p.photo_storage_key) throw new HttpError(404, 'No photo');
  await files.sendFile(res, p.photo_storage_key, p.photo_mime_type, 'realtor', false);
}));

// ---- appointments ----
r.get('/realtor/appointments', realtor, ah(async (req, res) => {
  const rows = await all(`SELECT v.*, p.title, p.area, p.city, p.address, b.name AS buyer_name, b.phone AS buyer_phone, b.email AS buyer_email,
                                 s.name AS seller_name, s.phone AS seller_phone, s.email AS seller_email
                            FROM visit_requests v JOIN properties p ON p.id = v.property_id JOIN users b ON b.id = v.buyer_id JOIN users s ON s.id = p.seller_id
                           WHERE v.realtor_id = ? ORDER BY v.scheduled_at DESC NULLS LAST, v.id DESC`, req.user.id);
  // Buyer and owner contact details are shown once the realtor has confirmed the appointment.
  res.json({ appointments: rows.map((v) => (['requested', 'declined', 'cancelled'].includes(v.status)
    ? { ...v, buyer_phone: null, buyer_email: null, seller_phone: null, seller_email: null } : v)) });
}));

// ---- leads & deals ----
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
                           v.scheduled_at, v.preferred_date, v.preferred_time, v.status AS visit_status
                      FROM realtor_leads l JOIN properties p ON p.id = l.property_id JOIN users b ON b.id = l.buyer_id JOIN users s ON s.id = p.seller_id
                      LEFT JOIN visit_requests v ON v.id = l.visit_request_id
                     WHERE l.realtor_id = ? ORDER BY l.updated_at DESC`, req.user.id);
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

// Deal stages. "Closed" counts towards the realtor's sales score.
r.post('/realtor/leads/:id/status', realtor, ah(async (req, res) => {
  const l = await myLead(req);
  if (l.status === 'lead_received') throw new HttpError(409, 'Accept the lead first');
  if (FINAL.includes(l.status)) throw new HttpError(409, `This lead is ${l.status}`);
  const status = oneOf(req.body.status, 'Status', PROGRESS);
  await move(l, status, str(req.body.note, 'Note', { max: 1000 }), req.user.id);
  res.json({ ok: true });
}));

module.exports = r;
