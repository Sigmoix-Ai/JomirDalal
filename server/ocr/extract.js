// Rule-based structured extraction from OCR text.
// Field definitions come from the document type's `extraction_fields` (admin configurable):
//   [{ key, label, keywords: [..Bangla/English labels..], in_report }]
// For each line we find every configured keyword ("দাগ নং", "Khatian No", ...) and take the text that
// follows it, up to the next keyword on the same line. Lines that match nothing are kept as
// `unclassified_lines` so no information is silently discarded.

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const toAsciiDigits = (s) => s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
const norm = (s) => String(s || '').normalize('NFC');
const isWordChar = (ch) => !!ch && /[\p{L}\p{M}\p{N}]/u.test(ch);
const SEP = /^[\s:ঃ\-–—=.,;|)(\]/]+/u;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function normalizeValue(value) {
  let v = toAsciiDigits(value).replace(/\s+/g, ' ').trim();
  // Dates like 12/03/2015, 12-03-2015, 12.03.2015 -> ISO
  const d = v.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  if (d) {
    const [, dd, mm, yyyy] = d;
    if (+mm >= 1 && +mm <= 12 && +dd >= 1 && +dd <= 31) return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  return v;
}

function findKeywordHits(line, fields) {
  const hits = [];
  const lower = line.toLowerCase();
  for (const f of fields) {
    for (const kwRaw of f.keywords || []) {
      const kw = norm(kwRaw).toLowerCase().trim();
      if (!kw) continue;
      const re = new RegExp(escapeRe(kw), 'gu');
      let m;
      while ((m = re.exec(lower))) {
        const start = m.index;
        const end = start + kw.length;
        // Keyword must be a whole word (Bangla-aware: letters + combining marks).
        if (isWordChar(line[start - 1]) || isWordChar(line[end])) continue;
        hits.push({ field: f, start, end });
      }
    }
  }
  // Prefer the longest keyword when matches overlap ("দাগ নং" over "দাগ").
  hits.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const kept = [];
  for (const h of hits) {
    const prev = kept[kept.length - 1];
    if (prev && h.start < prev.end) continue;
    kept.push(h);
  }
  return kept;
}

function extractStructured(rawText, fieldDefs) {
  const fields = (Array.isArray(fieldDefs) ? fieldDefs : []).filter((f) => f && f.key);
  const lines = norm(rawText).split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const found = {};
  const unclassified = [];

  lines.forEach((line, lineNo) => {
    if (/^---\s*Page\s+\d+\s*---$/.test(line)) return; // page separators added by the worker
    const hits = findKeywordHits(line, fields);
    if (!hits.length) {
      if (line.replace(/[\s\p{P}\p{S}]/gu, '').length >= 3) unclassified.push(line);
      return;
    }
    let anyValue = false;
    hits.forEach((h, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].start : line.length;
      let value = line.slice(h.end, end).replace(SEP, '').replace(/[\s:ঃ,;|\-–—]+$/u, '').trim();
      if (!value || value.length > 160) return;
      anyValue = true;
      const key = h.field.key;
      const entry = { value, normalized: normalizeValue(value), line: lineNo + 1, source_line: line };
      if (!found[key]) found[key] = { label: h.field.label || key, ...entry, alternatives: [] };
      else if (found[key].value !== value && found[key].alternatives.length < 5) found[key].alternatives.push(entry);
    });
    if (!anyValue) unclassified.push(line);
  });

  const missing = fields.filter((f) => !found[f.key]).map((f) => ({ key: f.key, label: f.label || f.key }));
  return { structured: { fields: found, missing_expected: missing }, unclassified };
}

module.exports = { extractStructured, toAsciiDigits, normalizeValue };
