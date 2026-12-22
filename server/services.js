// Domain logic shared by several route modules.
const { one, all } = require('./db');
const { HttpError, parseJSON } = require('./util');

const PROPERTY_TYPES = ['flat', 'apartment', 'plot', 'house', 'duplex', 'commercial'];
const STAFF = ['admin', 'trust'];

async function getProperty(id) {
  const p = await one('SELECT * FROM properties WHERE id = ?', id);
  if (!p) throw new HttpError(404, 'Property not found');
  return p;
}

// Published listings are public; otherwise only the owner and staff may see them.
function assertCanView(p, user) {
  if (p.is_published) return;
  if (!user) throw new HttpError(404, 'Property not found');
  if (STAFF.includes(user.role) || p.seller_id === user.id) return;
  throw new HttpError(404, 'Property not found');
}
function assertOwner(p, user) {
  if (!user || p.seller_id !== user.id) throw new HttpError(403, 'You can only change your own listings');
}

function latestJob(docId) {
  return one('SELECT id, status, provider, attempt, progress, error_message, queued_at, started_at, completed_at FROM ocr_jobs WHERE property_document_id = ? ORDER BY id DESC LIMIT 1', docId);
}

// Builds the document checklist for a property from the *current* document configuration:
// one entry per active document type, plus any uploaded document whose type was later deactivated
// (so existing records never disappear when an admin changes the list).
async function checklist(propertyId) {
  const types = await all(`SELECT t.id, t.name, t.name_bn, t.description, t.instructions, t.is_required, t.is_active, t.display_order,
                                  c.name AS category
                             FROM document_types t LEFT JOIN document_categories c ON c.id = t.category_id
                            WHERE t.is_active ORDER BY t.display_order, t.id`);
  const docs = await all(`SELECT d.id, d.document_type_id, d.document_type_name, d.original_name, d.mime_type, d.file_size,
                                 d.verification_status, d.verification_notes, d.uploaded_at, d.reviewed_at,
                                 t.is_active AS type_active, t.is_required AS type_required, t.name AS type_name, c.name AS category,
                                 j.id AS ocr_id, j.status AS ocr_status, j.progress AS ocr_progress, j.attempt AS ocr_attempt, j.error_message AS ocr_error
                            FROM property_documents d JOIN document_types t ON t.id = d.document_type_id
                            LEFT JOIN document_categories c ON c.id = t.category_id
                            LEFT JOIN LATERAL (SELECT * FROM ocr_jobs o WHERE o.property_document_id = d.id ORDER BY o.id DESC LIMIT 1) j ON TRUE
                           WHERE d.property_id = ? AND d.is_current`, propertyId);
  const shape = (d) => {
    if (!d) return null;
    const { ocr_id, ocr_status, ocr_progress, ocr_attempt, ocr_error, ...rest } = d;
    return { ...rest, ocr: ocr_id ? { id: ocr_id, status: ocr_status, progress: ocr_progress, attempt: ocr_attempt, error_message: ocr_error } : null };
  };
  const byType = new Map(docs.map((d) => [d.document_type_id, d]));

  const items = types.map((t) => ({ type: t, document: shape(byType.get(t.id)) }));
  const retired = docs.filter((d) => !d.type_active).map((d) => ({
    type: { id: d.document_type_id, name: d.type_name, category: d.category, is_required: false, is_active: false },
    document: shape(d),
  }));
  const required = items.filter((i) => i.type.is_required);
  const summary = {
    required_total: required.length,
    required_uploaded: required.filter((i) => i.document).length,
    required_verified: required.filter((i) => i.document && i.document.verification_status === 'verified').length,
    missing_required: required.filter((i) => !i.document).map((i) => i.type.name),
    uploaded_total: docs.length,
    verified_total: docs.filter((d) => d.verification_status === 'verified').length,
  };
  return { items, retired, summary };
}

// A simple, explainable score the trust team can accept or override. Derived only from manual
// review outcomes and recorded findings, never from OCR.
async function suggestedTrustScore(propertyId) {
  const { items } = await checklist(propertyId);
  const required = items.filter((i) => i.type.is_required);
  // Optional papers only apply to some properties (e.g. loan clearance only if there ever was a loan),
  // so only the ones the seller actually uploaded count. None uploaded = nothing against the score.
  const optional = items.filter((i) => !i.type.is_required && i.document);
  const ratio = (list) => (list.length ? list.filter((i) => i.document && i.document.verification_status === 'verified').length / list.length : 1);
  const f = await one(`SELECT COUNT(*) FILTER (WHERE severity = 'warning') AS w, COUNT(*) FILTER (WHERE severity = 'critical') AS c
                         FROM verification_findings WHERE property_id = ?`, propertyId);
  const score = Math.round(70 * ratio(required) + 15 * ratio(optional) + 15) - 8 * (f.w || 0) - 25 * (f.c || 0);
  return {
    score: Math.max(0, Math.min(100, score)),
    explanation: 'Up to 70 points for verified required documents, 15 for verified optional documents (only those uploaded; full points if none apply) and 15 base; minus 8 per warning finding and 25 per critical finding.',
  };
}

// OCR data for one document: latest job, its original result and the latest correction.
async function ocrBundle(docId) {
  const [job, result, corrections, jobs] = await Promise.all([
    latestJob(docId),
    one('SELECT * FROM ocr_results WHERE property_document_id = ? ORDER BY id DESC LIMIT 1', docId),
    all(`SELECT c.*, u.name AS corrected_by_name FROM ocr_corrections c JOIN users u ON u.id = c.corrected_by
          WHERE c.property_document_id = ? ORDER BY c.id DESC`, docId),
    all('SELECT id, status, attempt, provider, error_message, queued_at, started_at, completed_at FROM ocr_jobs WHERE property_document_id = ? ORDER BY id DESC', docId),
  ]);
  const shapeCorr = (c) => ({ ...c, corrected_fields: parseJSON(c.corrected_fields, {}) });
  return {
    job,
    jobs,
    result: result && {
      id: result.id, provider: result.provider, languages: result.languages, page_count: result.page_count,
      raw_text: result.raw_text, pages: parseJSON(result.pages, []), structured: parseJSON(result.structured_data, { fields: {} }),
      unclassified_lines: parseJSON(result.unclassified_lines, []), mean_confidence: result.mean_confidence,
      warnings: parseJSON(result.warnings, []), created_at: result.created_at,
    },
    correction: corrections[0] ? shapeCorr(corrections[0]) : null,
    corrections: corrections.map((c) => { const s = shapeCorr(c); return { id: s.id, corrected_fields: s.corrected_fields, note: s.note, created_at: s.created_at, corrected_by_name: s.corrected_by_name }; }),
  };
}

// Final field values = original extraction overlaid with the latest correction.
async function effectiveFields(docId) {
  const b = await ocrBundle(docId);
  const out = {};
  if (b.result) for (const [k, v] of Object.entries(b.result.structured.fields || {})) out[k] = { label: v.label, value: v.normalized || v.value, corrected: false };
  if (b.correction) for (const [k, v] of Object.entries(b.correction.corrected_fields)) {
    if (v === null || v === '') delete out[k];
    else out[k] = { label: (out[k] && out[k].label) || k, value: v, corrected: true };
  }
  return out;
}

module.exports = { PROPERTY_TYPES, STAFF, getProperty, assertCanView, assertOwner, checklist, suggestedTrustScore, ocrBundle, effectiveFields, latestJob };
