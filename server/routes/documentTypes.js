// Dynamic document configuration.
//   GET  /api/document-types            active types (any logged-in user; sellers build the upload form from this)
//   /api/admin/document-types/*        full CRUD + reorder (admin only)
//   /api/admin/document-categories/*   category CRUD (admin only)
const express = require('express');
const { one, all, run, tx } = require('../db');
const { requireAuth, requireRole } = require('../auth');
const { ah, str, int, bool, id, HttpError, parseJSON } = require('../util');

const pub = express.Router();
const admin = express.Router();
admin.use(requireRole('admin'));

const TYPE_SELECT = `
  SELECT t.*, c.name AS category,
         (SELECT COUNT(*) FROM property_documents d WHERE d.document_type_id = t.id) AS usage_count
    FROM document_types t LEFT JOIN document_categories c ON c.id = t.category_id`;
const shape = (t) => ({ ...t, extraction_fields: parseJSON(t.extraction_fields, []) });
const getType = async (typeId) => shape(await one(`${TYPE_SELECT} WHERE t.id = ?`, typeId));

pub.get('/document-types', requireAuth, ah(async (req, res) => {
  const includeInactive = req.user.role === 'admin' && bool(req.query.all);
  const rows = await all(`${TYPE_SELECT} ${includeInactive ? '' : 'WHERE t.is_active'} ORDER BY t.display_order, t.id`);
  res.json({ document_types: rows.map(shape) });
}));

pub.get('/document-categories', requireAuth, ah(async (req, res) => {
  const rows = await all(`SELECT c.*, (SELECT COUNT(*) FROM document_types t WHERE t.category_id = c.id) AS type_count
                            FROM document_categories c ORDER BY c.display_order, c.name`);
  res.json({ categories: rows });
}));

// ---- validation of extraction field definitions ----
function cleanFields(input) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input)) throw new HttpError(400, 'Extraction fields must be a list');
  const seen = new Set();
  return input.map((f, i) => {
    const label = str(f.label, `Field ${i + 1} label`, { required: true, max: 80 });
    const key = (str(f.key, 'Field key', { max: 60 }) || label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `field_${i + 1}`;
    if (seen.has(key)) throw new HttpError(400, `Duplicate field key "${key}"`);
    seen.add(key);
    const keywords = (Array.isArray(f.keywords) ? f.keywords : String(f.keywords || '').split(','))
      .map((k) => String(k).trim()).filter(Boolean).slice(0, 20);
    if (!keywords.length) throw new HttpError(400, `Field "${label}" needs at least one keyword to look for`);
    return { key, label, keywords, in_report: bool(f.in_report) };
  });
}

async function readType(body, partial) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  if (!partial || has('name')) out.name = str(body.name, 'Name', { required: true, max: 120 });
  if (has('name_bn')) out.name_bn = str(body.name_bn, 'Bangla name', { max: 120 });
  if (has('description')) out.description = str(body.description, 'Description', { max: 2000 });
  if (has('instructions')) out.instructions = str(body.instructions, 'Instructions', { max: 2000 });
  if (has('category_id')) {
    out.category_id = int(body.category_id, 'Category', { min: 1 });
    if (out.category_id && !(await one('SELECT id FROM document_categories WHERE id = ?', out.category_id))) throw new HttpError(400, 'Unknown category');
  }
  if (has('is_required')) out.is_required = bool(body.is_required);
  if (has('is_active')) out.is_active = bool(body.is_active);
  if (has('display_order')) out.display_order = int(body.display_order, 'Display order', { min: 0, max: 100000 });
  const fields = cleanFields(body.extraction_fields);
  if (fields !== undefined) out.extraction_fields = JSON.stringify(fields);
  return out;
}

admin.post('/document-types', ah(async (req, res) => {
  const t = await readType(req.body, false);
  if (await one('SELECT id FROM document_types WHERE lower(name) = lower(?)', t.name)) throw new HttpError(409, 'A document type with this name already exists');
  if (t.display_order == null) t.display_order = ((await one('SELECT MAX(display_order) AS m FROM document_types')).m || 0) + 10;
  const cols = Object.keys(t);
  const { id: newId } = await one(`INSERT INTO document_types(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) RETURNING id`, ...cols.map((c) => t[c]));
  res.status(201).json({ document_type: await getType(newId) });
}));

admin.put('/document-types/:id', ah(async (req, res) => {
  const typeId = id(req.params.id);
  if (!(await one('SELECT id FROM document_types WHERE id = ?', typeId))) throw new HttpError(404, 'Document type not found');
  const t = await readType(req.body, true);
  if (t.name && await one('SELECT id FROM document_types WHERE lower(name) = lower(?) AND id <> ?', t.name, typeId)) throw new HttpError(409, 'Another document type already has this name');
  const cols = Object.keys(t);
  if (cols.length) await run(`UPDATE document_types SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = now() WHERE id = ?`, ...cols.map((c) => t[c]), typeId);
  res.json({ document_type: await getType(typeId) });
}));

// Delete only if never used; otherwise the admin must deactivate it (history is preserved).
admin.delete('/document-types/:id', ah(async (req, res) => {
  const typeId = id(req.params.id);
  const t = await one(`${TYPE_SELECT} WHERE t.id = ?`, typeId);
  if (!t) throw new HttpError(404, 'Document type not found');
  if (t.usage_count > 0) throw new HttpError(409, `"${t.name}" has ${t.usage_count} uploaded document(s), so it cannot be deleted. Deactivate it instead; existing documents are kept.`);
  if (await one('SELECT id FROM verification_findings WHERE document_type_id = ? LIMIT 1', typeId)) throw new HttpError(409, 'Findings reference this type. Deactivate it instead.');
  await run('DELETE FROM document_types WHERE id = ?', typeId);
  res.json({ ok: true });
}));

// Body: { ids: [typeId, ...] } in the desired order.
admin.post('/document-types/reorder', ah(async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids.map((x) => id(x)) : null;
  if (!ids || !ids.length) throw new HttpError(400, 'ids must be a non-empty list');
  await tx(async () => {
    for (const [i, typeId] of ids.entries()) await run('UPDATE document_types SET display_order = ?, updated_at = now() WHERE id = ?', (i + 1) * 10, typeId);
  });
  res.json({ ok: true });
}));

// ---- categories ----
function readCategory(body, partial) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  if (!partial || has('name')) out.name = str(body.name, 'Category name', { required: true, max: 80 });
  if (has('description')) out.description = str(body.description, 'Description', { max: 500 });
  if (has('display_order')) out.display_order = int(body.display_order, 'Display order', { min: 0, max: 100000 }) || 0;
  if (has('is_active')) out.is_active = bool(body.is_active);
  return out;
}

admin.post('/document-categories', ah(async (req, res) => {
  const c = readCategory(req.body, false);
  if (await one('SELECT id FROM document_categories WHERE lower(name) = lower(?)', c.name)) throw new HttpError(409, 'Category already exists');
  const cols = Object.keys(c);
  const row = await one(`INSERT INTO document_categories(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) RETURNING *`, ...cols.map((k) => c[k]));
  res.status(201).json({ category: row });
}));

admin.put('/document-categories/:id', ah(async (req, res) => {
  const catId = id(req.params.id);
  if (!(await one('SELECT id FROM document_categories WHERE id = ?', catId))) throw new HttpError(404, 'Category not found');
  const c = readCategory(req.body, true);
  if (c.name && await one('SELECT id FROM document_categories WHERE lower(name) = lower(?) AND id <> ?', c.name, catId)) throw new HttpError(409, 'Category name already used');
  const cols = Object.keys(c);
  if (cols.length) await run(`UPDATE document_categories SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = now() WHERE id = ?`, ...cols.map((k) => c[k]), catId);
  res.json({ category: await one('SELECT * FROM document_categories WHERE id = ?', catId) });
}));

admin.delete('/document-categories/:id', ah(async (req, res) => {
  const catId = id(req.params.id);
  const { n } = await one('SELECT COUNT(*) AS n FROM document_types WHERE category_id = ?', catId);
  if (n > 0) throw new HttpError(409, `${n} document type(s) use this category. Move them to another category first, or deactivate the category.`);
  await run('DELETE FROM document_categories WHERE id = ?', catId);
  res.json({ ok: true });
}));

module.exports = { pub, admin };
