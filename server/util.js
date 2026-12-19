// Small shared helpers: errors, async route wrapper and input validation.
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Validation helpers: each returns the cleaned value or throws HttpError(400).
function str(v, label, { required = false, max = 500, min = 0 } = {}) {
  if (v === undefined || v === null || String(v).trim() === '') {
    if (required) throw new HttpError(400, `${label} is required`);
    return null;
  }
  const s = String(v).trim();
  if (s.length > max) throw new HttpError(400, `${label} must be at most ${max} characters`);
  if (s.length < min) throw new HttpError(400, `${label} must be at least ${min} characters`);
  return s;
}
function int(v, label, { required = false, min = -Infinity, max = Infinity } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${label} is required`);
    return null;
  }
  const n = Number(v);
  if (!Number.isInteger(n)) throw new HttpError(400, `${label} must be a whole number`);
  if (n < min || n > max) throw new HttpError(400, `${label} must be between ${min} and ${max}`);
  return n;
}
function oneOf(v, label, options) {
  if (!options.includes(v)) throw new HttpError(400, `${label} must be one of: ${options.join(', ')}`);
  return v;
}
const bool = (v) => v === true || v === 1 || v === '1' || v === 'true';
const id = (v) => int(v, 'id', { required: true, min: 1 });
// JSONB columns arrive already parsed from Postgres; strings are parsed for safety.
const parseJSON = (s, fallback) => { if (s == null) return fallback; if (typeof s !== 'string') return s; try { return JSON.parse(s); } catch { return fallback; } };

module.exports = { HttpError, ah, str, int, oneOf, bool, id, parseJSON };
