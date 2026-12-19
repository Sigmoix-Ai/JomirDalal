// Email + password auth with server-side sessions (no OTP in this MVP).
const crypto = require('crypto');
const config = require('./config');

const COOKIE = 'jd_session';

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

// Lazily required to avoid a circular import with seed.js -> auth.js -> db.js
const db = () => require('./db');

async function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + config.sessionDays * 864e5);
  await db().run('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?,?,?)', sha(token), userId, expires.toISOString());
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Expires=${expires.toUTCString()}${config.cookieSecure ? '; Secure' : ''}`);
}
async function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) await db().run('DELETE FROM sessions WHERE token_hash = ?', sha(token));
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}

// Attaches req.user (or null). Inactive accounts are treated as logged out.
async function loadUser(req, _res, next) {
  req.user = null;
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return next();
  try {
    const row = await db().one(
      `SELECT u.id, u.name, u.email, u.phone, u.role, u.is_active, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, sha(token));
    if (row && row.is_active && new Date(row.expires_at) > new Date()) {
      req.user = { id: row.id, name: row.name, email: row.email, phone: row.phone, role: row.role };
    }
    next();
  } catch (e) { next(e); }
}

// Simple CSRF defence: state-changing API calls must carry a custom header, which a
// cross-site HTML form cannot set (and SameSite=Lax already blocks cross-site cookies on POST).
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') !== 'JomirDalal') return res.status(403).json({ error: 'Missing request header' });
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  next();
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please log in' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have permission for this action' });
    next();
  };
}

module.exports = { hashPassword, verifyPassword, createSession, destroySession, loadUser, csrfGuard, requireAuth, requireRole };
