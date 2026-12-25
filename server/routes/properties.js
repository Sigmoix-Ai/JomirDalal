const express = require('express');
const { one, all, run, tx } = require('../db');
const { requireRole } = require('../auth');
const { ah, str, int, oneOf, id, HttpError } = require('../util');
const files = require('../files');
const ocr = require('../ocr/worker');
const S = require('../services');

const r = express.Router();
const seller = requireRole('seller');
const EDITABLE = ['draft', 'requires_correction'];

async function imagesOf(pid) {
  return (await all('SELECT id, original_name, display_order FROM property_images WHERE property_id = ? ORDER BY display_order, id', pid))
    .map((i) => ({ ...i, url: `/api/properties/${pid}/images/${i.id}` }));
}

// Public "verification summary": document names, the advocate's decision and whether a notarized copy
// exists (no files, no OCR data).
async function publicSummary(pid) {
  const { items } = await S.checklist(pid);
  return items.filter((i) => i.document).map((i) => ({
    document: i.type.name, document_bn: i.type.name_bn, category: i.type.category, required: i.type.is_required,
    status: i.document.verification_status, notarized: i.document.has_notarized,
  }));
}

// ---------- Public browsing ----------
r.get('/properties', ah(async (req, res) => {
  const where = ['p.is_published', "p.status = 'approved'"];
  const params = [];
  const q = str(req.query.q, 'Search', { max: 100 });
  if (q) { where.push('(p.area ILIKE ? OR p.city ILIKE ? OR p.address ILIKE ? OR p.title ILIKE ?)'); params.push(...Array(4).fill(`%${q.replace(/[%_\\]/g, '\\$&')}%`)); }
  if (req.query.type) { where.push('p.property_type = ?'); params.push(oneOf(req.query.type, 'Type', S.PROPERTY_TYPES)); }
  const min = int(req.query.min_price, 'Min price', { min: 0 });
  const max = int(req.query.max_price, 'Max price', { min: 0 });
  if (min != null) { where.push('p.price >= ?'); params.push(min); }
  if (max != null) { where.push('p.price <= ?'); params.push(max); }
  const rows = await all(`SELECT p.id, p.title, p.property_type, p.area, p.city, p.size_sqft, p.carpet_area_sqft, p.livable_area_sqft, p.has_parking, p.bedrooms, p.bathrooms, p.floor, p.price, p.trust_score, p.decided_at,
                                 (SELECT id FROM property_images i WHERE i.property_id = p.id ORDER BY display_order, id LIMIT 1) AS cover_id,
                                 (SELECT COUNT(*) FROM property_documents d WHERE d.property_id = p.id AND d.is_current AND d.verification_status = 'verified') AS verified_docs
                            FROM properties p WHERE ${where.join(' AND ')} ORDER BY p.decided_at DESC LIMIT 200`, ...params);
  res.json({ properties: rows.map((p) => ({ ...p, cover_url: p.cover_id ? `/api/properties/${p.id}/images/${p.cover_id}` : null })), property_types: S.PROPERTY_TYPES });
}));

r.get('/properties/:id', ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  S.assertCanView(p, req.user);
  const out = {
    property: { ...p, seller_id: undefined, decided_by: undefined },
    images: await imagesOf(p.id),
    verification: await publicSummary(p.id),
    findings_count: (await one('SELECT COUNT(*) AS n FROM verification_findings WHERE property_id = ? AND visible_in_report', p.id)).n,
  };
  if (req.user && req.user.role === 'buyer') {
    out.purchase = await one(`SELECT id, status, amount, payment_method, transaction_ref, updated_at FROM report_purchases
                               WHERE property_id = ? AND buyer_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 1`, p.id, req.user.id);
    out.visits = await all(`SELECT v.*, u.name AS realtor_name FROM visit_requests v LEFT JOIN users u ON u.id = v.realtor_id
                             WHERE v.property_id = ? AND v.buyer_id = ? ORDER BY v.id DESC`, p.id, req.user.id);
  }
  const rep = await one('SELECT ai_status FROM property_reports WHERE property_id = ?', p.id);
  out.ai_report_status = rep ? rep.ai_status : 'none';
  res.json(out);
}));

// Buyer "See document" page: each paper with the advocate's decision and its notarized copy.
// Original seller uploads are never listed here; notarized copies open only for buyers with access.
r.get('/properties/:id/documents', ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  S.assertCanView(p, req.user);
  const access = await S.buyerAccess(p.id, req.user);
  const { items } = await S.checklist(p.id);
  const docs = items.filter((i) => i.document);
  const reviewers = new Map((await all(`SELECT d.id, r.name AS reviewer, n.name AS notarized_by FROM property_documents d
                                          LEFT JOIN users r ON r.id = d.reviewed_by LEFT JOIN users n ON n.id = d.notarized_by
                                         WHERE d.id = ANY(?::bigint[])`, docs.map((i) => i.document.id))).map((x) => [x.id, x]));
  res.json({
    property: { id: p.id, title: p.title, area: p.area, city: p.city, status: p.status, is_published: p.is_published },
    unlocked: access.unlocked,
    paywall: access.paywall !== false,
    documents: docs.map((i) => {
      const d = i.document;
      const who = reviewers.get(d.id) || {};
      const canOpen = access.unlocked && d.has_notarized && d.verification_status === 'verified';
      return {
        id: d.id, name: i.type.name, name_bn: i.type.name_bn, category: i.type.category, required: i.type.is_required,
        status: d.verification_status, verified_at: d.verification_status === 'verified' ? d.reviewed_at : null,
        verified_by: d.verification_status === 'verified' ? who.reviewer : null,
        notarized: d.has_notarized, notarized_at: d.notarized_at, notarized_by: who.notarized_by || null,
        notarized_url: canOpen ? `/api/documents/${d.id}/notarized` : null,
      };
    }),
  });
}));

r.get('/properties/:id/images/:imageId', ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  S.assertCanView(p, req.user);
  const img = await one('SELECT * FROM property_images WHERE id = ? AND property_id = ?', id(req.params.imageId), p.id);
  if (!img) throw new HttpError(404, 'Image not found');
  await files.sendFile(res, img.storage_key, img.mime_type, img.original_name, false);
}));

// ---------- Seller ----------
function parking(v) {
  if (v === undefined || v === null || v === '') return null;
  if (v === true || v === 'yes' || v === 'true' || v === '1') return true;
  if (v === false || v === 'no' || v === 'false' || v === '0') return false;
  throw new HttpError(400, 'Parking must be yes or no');
}
function readProperty(body) {
  const type = oneOf(body.property_type, 'Property type', S.PROPERTY_TYPES);
  const isPlot = type === 'plot';
  return {
    title: str(body.title, 'Title', { required: true, max: 150 }),
    property_type: type,
    area: str(body.area, 'Area / location', { required: true, max: 120 }),
    city: str(body.city, 'City', { max: 80 }) || 'Dhaka',
    address: str(body.address, 'Address', { max: 300 }),
    size_sqft: int(body.size_sqft, 'Square feet', { required: true, min: 1, max: 10_000_000 }),
    carpet_area_sqft: isPlot ? null : int(body.carpet_area_sqft, 'Carpet area', { min: 1, max: 10_000_000 }),
    livable_area_sqft: isPlot ? null : int(body.livable_area_sqft, 'Actual livable area', { min: 1, max: 10_000_000 }),
    has_parking: isPlot ? null : parking(body.has_parking),
    bedrooms: isPlot ? null : int(body.bedrooms, 'Bedrooms', { min: 0, max: 50 }),
    bathrooms: isPlot ? null : int(body.bathrooms, 'Bathrooms', { min: 0, max: 50 }),
    floor: isPlot ? null : int(body.floor, 'Floor', { min: -5, max: 200 }),
    price: int(body.price, 'Asking price', { required: true, min: 1, max: 1e12 }),
    description: str(body.description, 'Description', { max: 5000 }),
  };
}
function checkAreas(d) {
  if (d.carpet_area_sqft && d.carpet_area_sqft > d.size_sqft) throw new HttpError(400, 'Carpet area cannot be larger than the total square feet');
  if (d.livable_area_sqft && d.livable_area_sqft > d.size_sqft) throw new HttpError(400, 'Actual livable area cannot be larger than the total square feet');
  return d;
}

r.get('/seller/properties', seller, ah(async (req, res) => {
  const rows = await all(`SELECT p.id, p.title, p.area, p.property_type, p.price, p.status, p.is_published, p.trust_score, p.updated_at, p.submitted_at
                            FROM properties p WHERE p.seller_id = ? ORDER BY p.updated_at DESC`, req.user.id);
  for (const p of rows) p.documents = (await S.checklist(p.id)).summary;
  res.json({ properties: rows });
}));

r.post('/seller/properties', seller, ah(async (req, res) => {
  const d = checkAreas(readProperty(req.body));
  const cols = Object.keys(d);
  const property = await one(`INSERT INTO properties(seller_id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')}) RETURNING *`, req.user.id, ...cols.map((c) => d[c]));
  res.status(201).json({ property });
}));

r.get('/seller/properties/:id', seller, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  S.assertOwner(p, req.user);
  const history = await all(`SELECT v.action, v.notes, v.created_at, u.name AS by_name FROM verification_reviews v JOIN users u ON u.id = v.reviewer_id
                              WHERE v.property_id = ? ORDER BY v.id DESC`, p.id);
  res.json({ property: p, images: await imagesOf(p.id), checklist: await S.checklist(p.id), history });
}));

r.put('/seller/properties/:id', seller, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  S.assertOwner(p, req.user);
  if (!EDITABLE.includes(p.status)) throw new HttpError(409, 'This listing is with the advocate and cannot be edited right now');
  const d = checkAreas(readProperty(req.body));
  const cols = Object.keys(d);
  const property = await one(`UPDATE properties SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = now() WHERE id = ? RETURNING *`, ...cols.map((c) => d[c]), p.id);
  res.json({ property });
}));

r.delete('/seller/properties/:id', seller, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  S.assertOwner(p, req.user);
  if (p.status !== 'draft') throw new HttpError(409, 'Only drafts can be deleted');
  await run('DELETE FROM properties WHERE id = ?', p.id); // objects remain in R2 as an audit trail
  res.json({ ok: true });
}));

r.post('/seller/properties/:id/images', seller, files.imageUpload, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  S.assertOwner(p, req.user);
  const list = req.files || [];
  if (!list.length) throw new HttpError(400, 'Choose at least one image');
  const { n: existing } = await one('SELECT COUNT(*) AS n FROM property_images WHERE property_id = ?', p.id);
  if (existing + list.length > 10) throw new HttpError(400, 'A listing can have at most 10 images');
  const mimes = list.map((f) => files.sniffMime(f.buffer));
  list.forEach((f, i) => { if (!['image/jpeg', 'image/png'].includes(mimes[i])) throw new HttpError(400, `${f.originalname}: only JPG and PNG images are allowed`); });
  const keys = await Promise.all(list.map((f, i) => files.save(f.buffer, `images/property-${p.id}`, mimes[i])));
  await tx(async () => {
    for (const [i, f] of list.entries()) {
      await run('INSERT INTO property_images(property_id, storage_key, original_name, mime_type, file_size, display_order) VALUES (?,?,?,?,?,?)',
        p.id, keys[i], f.originalname, mimes[i], f.size, existing + i);
    }
  });
  res.status(201).json({ images: await imagesOf(p.id) });
}));

r.delete('/seller/properties/:id/images/:imageId', seller, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  S.assertOwner(p, req.user);
  await run('DELETE FROM property_images WHERE id = ? AND property_id = ?', id(req.params.imageId), p.id);
  res.json({ images: await imagesOf(p.id) });
}));

// Upload (or replace) the file for one configured document type. Stored in R2, OCR queued automatically.
r.post('/seller/properties/:id/documents/:typeId', seller, files.documentUpload, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  S.assertOwner(p, req.user);
  if (!EDITABLE.includes(p.status)) throw new HttpError(409, 'Documents can only be changed while the listing is a draft or when the advocate asks for a correction');
  const type = await one('SELECT * FROM document_types WHERE id = ?', id(req.params.typeId));
  if (!type || !type.is_active) throw new HttpError(400, 'This document type is not currently accepted');
  if (!req.file) throw new HttpError(400, 'Choose a file to upload');
  const mime = files.sniffMime(req.file.buffer);
  if (!mime) throw new HttpError(400, 'Unsupported file. Please upload a PDF, JPG or PNG.');

  const current = await one('SELECT * FROM property_documents WHERE property_id = ? AND document_type_id = ? AND is_current', p.id, type.id);
  if (current && current.verification_status === 'verified') throw new HttpError(409, 'This document is already verified and cannot be replaced');

  const key = await files.save(req.file.buffer, `documents/property-${p.id}`, mime);
  const newId = await tx(async () => {
    const row = await one(`INSERT INTO property_documents(property_id, document_type_id, document_type_name, storage_key, original_name, mime_type, file_size, uploaded_by)
                           VALUES (?,?,?,?,?,?,?,?) RETURNING id`, p.id, type.id, type.name, key, req.file.originalname, mime, req.file.size, req.user.id);
    if (current) await run('UPDATE property_documents SET is_current = FALSE, replaced_by_id = ? WHERE id = ?', row.id, current.id);
    await run('UPDATE properties SET updated_at = now() WHERE id = ?', p.id);
    await ocr.enqueue(row.id, req.user.id);
    return row.id;
  });
  ocr.kick();
  res.status(201).json({ document_id: newId, checklist: await S.checklist(p.id) });
}));

// Submit for verification: every *currently active* required document type must have a file.
r.post('/seller/properties/:id/submit', seller, ah(async (req, res) => {
  const p = await S.getProperty(id(req.params.id));
  S.assertOwner(p, req.user);
  if (!EDITABLE.includes(p.status)) throw new HttpError(409, 'This listing has already been submitted');
  const cl = await S.checklist(p.id);
  if (cl.summary.missing_required.length) {
    return res.status(400).json({ error: 'Some required documents are missing', missing: cl.summary.missing_required });
  }
  // Flagged documents must be replaced first (a rejected *optional* document does not block resubmission).
  const pending = cl.items.filter((i) => i.document && (i.document.verification_status === 'requires_correction'
    || (i.document.verification_status === 'rejected' && i.type.is_required)));
  if (pending.length) {
    return res.status(400).json({ error: 'Replace the documents the advocate flagged before resubmitting', missing: pending.map((i) => i.type.name) });
  }
  const property = await tx(async () => {
    await run('INSERT INTO verification_reviews(property_id, reviewer_id, action, notes) VALUES (?,?,?,?)', p.id, req.user.id, 'submitted',
      p.status === 'requires_correction' ? 'Resubmitted after corrections' : 'Submitted for verification');
    return one(`UPDATE properties SET status = 'submitted', submitted_at = now(), updated_at = now() WHERE id = ? RETURNING *`, p.id);
  });
  res.json({ property });
}));

module.exports = r;
