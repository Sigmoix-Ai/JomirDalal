const express = require('express');
const { one } = require('../db');
const { hashPassword, verifyPassword, createSession, destroySession } = require('../auth');
const { ah, str, oneOf, HttpError } = require('../util');

const r = express.Router();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Public sign-up is limited to buyer / seller / realtor. Trust team and admin accounts are created by an admin.
r.post('/register', ah(async (req, res) => {
  const name = str(req.body.name, 'Name', { required: true, max: 100 });
  const email = str(req.body.email, 'Email', { required: true, max: 200 }).toLowerCase();
  if (!EMAIL.test(email)) throw new HttpError(400, 'Please enter a valid email address');
  const password = str(req.body.password, 'Password', { required: true, min: 6, max: 200 });
  const phone = str(req.body.phone, 'Phone', { max: 30 });
  const role = oneOf(req.body.role || 'buyer', 'Account type', ['buyer', 'seller', 'realtor']);
  if (await one('SELECT id FROM users WHERE lower(email) = ?', email)) throw new HttpError(409, 'An account with this email already exists');
  const { id } = await one('INSERT INTO users(name, email, phone, role, password_hash) VALUES (?,?,?,?,?) RETURNING id', name, email, phone, role, hashPassword(password));
  await createSession(res, id);
  res.status(201).json({ user: { id, name, email, phone, role } });
}));

r.post('/login', ah(async (req, res) => {
  const email = str(req.body.email, 'Email', { required: true }).toLowerCase();
  const password = str(req.body.password, 'Password', { required: true });
  const u = await one('SELECT * FROM users WHERE lower(email) = ?', email);
  if (!u || !verifyPassword(password, u.password_hash)) throw new HttpError(401, 'Wrong email or password');
  if (!u.is_active) throw new HttpError(403, 'This account has been deactivated. Contact support.');
  await createSession(res, u.id);
  res.json({ user: { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role } });
}));

r.post('/logout', ah(async (req, res) => { await destroySession(req, res); res.json({ ok: true }); }));

r.get('/me', (req, res) => res.json({ user: req.user }));

// Public, non-sensitive switches for the login page.
r.get('/options', (req, res) => res.json({ demo: require('../config').seedDemo }));

module.exports = r;
