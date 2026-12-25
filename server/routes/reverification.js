// Re-verification requests: a buyer on the "See documents" page asks for the papers (or one paper) to be
// verified again. The request goes to the seller, who sees which buyer asked and answers it.
const express = require('express');
const { one, all } = require('../db');
const { requireRole } = require('../auth');
const { ah, str, int, id, HttpError } = require('../util');
const S = require('../services');

const r = express.Router();

const COLS = `q.id, q.property_id, q.property_document_id, q.document_type_name, q.message, q.status, q.seller_response, q.responded_at, q.created_at`;

// Buyer: their own requests on one listing (shown on the documents page).
async function buyerRequests(pid, buyerId) {
  return all(`SELECT ${COLS} FROM reverification_requests q WHERE q.property_id = ? AND q.buyer_id = ? ORDER BY q.id DESC`, pid, buyerId);
}

r.get('/properties/:id/reverification', requireRole('buyer'), ah(async (req, res) => {
  res.json({ requests: await buyerRequests(id(req.params.id), req.user.id) });
}));

r.post('/properties/:id/reverification', requireRole('buyer'), ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  if (!p.is_published || p.status !== 'approved') throw new HttpError(404, 'Property not found');
  const docId = int(req.body.document_id, 'Paper', { min: 1 });
  let doc = null;
  if (docId) {
    doc = await one('SELECT id, document_type_name FROM property_documents WHERE id = ? AND property_id = ? AND is_current', docId, p.id);
    if (!doc) throw new HttpError(400, 'Choose one of the papers of this listing');
  }
  const message = str(req.body.message, 'Reason', { required: true, max: 1000 });
  try {
    const request = await one(`INSERT INTO reverification_requests(property_id, buyer_id, property_document_id, document_type_name, message)
                               VALUES (?,?,?,?,?) RETURNING *`, p.id, req.user.id, doc && doc.id, doc && doc.document_type_name, message);
    res.status(201).json({ request });
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, `You already have an open request for ${doc ? doc.document_type_name : 'all papers'} on this listing. Wait for the seller's answer.`);
    throw e;
  }
}));

// Seller: every request on their listings, with the name of the buyer who asked.
r.get('/seller/reverification-requests', requireRole('seller'), ah(async (req, res) => {
  res.json({ requests: await all(`SELECT ${COLS}, p.title AS property_title, p.area, u.name AS buyer_name
                                    FROM reverification_requests q JOIN properties p ON p.id = q.property_id JOIN users u ON u.id = q.buyer_id
                                   WHERE p.seller_id = ? ORDER BY (q.status = 'open') DESC, q.id DESC`, req.user.id) });
}));

r.post('/reverification-requests/:id/respond', requireRole('seller'), ah(async (req, res) => {
  const q = await one(`SELECT q.*, p.seller_id FROM reverification_requests q JOIN properties p ON p.id = q.property_id WHERE q.id = ?`, id(req.params.id));
  if (!q || q.seller_id !== req.user.id) throw new HttpError(404, 'Request not found');
  if (q.status !== 'open') throw new HttpError(409, 'You have already answered this request');
  const response = str(req.body.response, 'Answer', { required: true, max: 2000 });
  const request = await one(`UPDATE reverification_requests SET status = 'responded', seller_response = ?, responded_at = now()
                              WHERE id = ? AND status = 'open' RETURNING *`, response, q.id);
  if (!request) throw new HttpError(409, 'You have already answered this request');
  res.json({ request });
}));

module.exports = r;
