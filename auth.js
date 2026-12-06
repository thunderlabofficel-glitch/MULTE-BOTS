// auth.js - accounts, email OTP (Brevo HTTP API), JWT sessions, server-side 18+ check
const express = require('express');
const crypto = require('crypto');
const axios = require('axios');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');

const TERMS_VERSION = '2026-12-03'; // bump this when Terms/Privacy change: users must accept again
const OTP_TTL = 10 * 60 * 1000, RESEND_GAP = 60 * 1000, MAX_TRIES = 5;
const secret = () => process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'dev-only-secret');
if (!secret()) console.error('JWT_SECRET is missing. Login will not work until you set it.');

const User = mongoose.models.User || mongoose.model('User', new mongoose.Schema({
  username: String, usernameLower: { type: String, unique: true, sparse: true },
  email: String, emailLower: { type: String, unique: true, sparse: true },
  passwordHash: String, birthMonth: Number, birthYear: Number,
  emailVerified: { type: Boolean, default: false },
  termsAcceptedAt: Date, termsVersion: String,
  otp: { hash: String, purpose: String, expiresAt: Date, tries: { type: Number, default: 0 }, sentAt: Date }
}, { timestamps: true }));

const bad = (res, msg, code = 400, extra = {}) => res.status(code).json({ error: msg, ...extra });
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 120;
const passOk = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 72 && /[A-Za-z]/.test(p) && /\d/.test(p);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hashOtp = (c) => crypto.createHmac('sha256', secret() || 'x').update(c).digest('hex');
const isAdult = (m, y) => { const end = new Date(y, m, 0); return new Date(end.getFullYear() + 18, end.getMonth(), end.getDate()) <= new Date(); };
const pub = (u) => ({ id: u.id, username: u.username, email: u.email, emailVerified: u.emailVerified, termsAccepted: u.termsVersion === TERMS_VERSION });
const session = (u) => ({ token: jwt.sign({ sub: u.id }, secret(), { expiresIn: '30d' }), user: pub(u) });

async function sendMail(to, subject, html, devNote) {
  const key = process.env.BREVO_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === 'production') throw new Error('BREVO_API_KEY missing');
    return console.log(`[DEV MAIL] to=${to} ${devNote}`); // local testing: read the code from this console
  }
  await axios.post('https://api.brevo.com/v3/smtp/email', {
    sender: { name: process.env.MAIL_FROM_NAME || 'THUNDER.DEV LAB', email: process.env.MAIL_FROM_EMAIL },
    to: [{ email: to }], subject, htmlContent: html
  }, { headers: { 'api-key': key }, timeout: 10000 });
}

function otpHtml(name, code, reset) {
  return `<div style="background:#0b0e1f;padding:24px;font-family:Arial,sans-serif"><div style="max-width:440px;margin:auto;background:#101733;border:1px solid #2b3466;border-radius:14px;padding:28px;color:#e8ecff">
<div style="font-size:11px;letter-spacing:.2em;color:#9aa3d6">THUNDER.DEV LAB</div><h1 style="margin:6px 0 18px;font-size:26px">OMNI AI</h1>
<h2 style="font-size:20px">${reset ? 'Your password reset code' : 'Your OMNI AI sign-up code'}</h2>
<p>Hi ${esc(name)},</p><p>${reset ? 'Use this code to reset your password:' : 'Welcome to OMNI AI. Your verification code is:'}</p>
<p style="font-size:34px;letter-spacing:8px;font-weight:700;color:#ffc93c;margin:14px 0">${code}</p>
<p style="color:#9aa3d6;font-size:13px">It expires in 10 minutes. If you didn't request this, you can ignore this email.</p></div></div>`;
}

async function issueOtp(user, purpose) {
  const since = user.otp?.sentAt ? Date.now() - user.otp.sentAt : Infinity;
  if (since < RESEND_GAP) return Math.ceil((RESEND_GAP - since) / 1000);
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  user.otp = { hash: hashOtp(code), purpose, expiresAt: new Date(Date.now() + OTP_TTL), tries: 0, sentAt: new Date() };
  await user.save();
  await sendMail(user.email, purpose === 'reset' ? 'Your OMNI AI password reset code' : 'Your OMNI AI sign-up code',
    otpHtml(user.username, code, purpose === 'reset'), `${purpose} code ${code}`);
  return 0;
}

async function checkOtp(user, code, purpose) {
  const o = user && user.otp;
  if (!o || !o.hash || o.purpose !== purpose || o.expiresAt < new Date()) return 'That code has expired. Request a new one.';
  if (o.tries >= MAX_TRIES) return 'Too many wrong attempts. Request a new code.';
  const a = Buffer.from(hashOtp(String(code || '')), 'hex'), b = Buffer.from(o.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { user.otp.tries += 1; await user.save(); return 'Incorrect code. Check it and try again.'; }
  return null;
}

async function requireAuth(req, res, next) {
  try {
    const t = (req.headers.authorization || '').replace(/^Bearer /, '');
    const u = await User.findById(jwt.verify(t, secret()).sub);
    if (!u) throw new Error('no user');
    req.user = u; next();
  } catch { bad(res, 'Please sign in again.', 401); }
}

const router = express.Router();
router.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Try again in a few minutes.' } }));

router.post('/register', async (req, res) => {
  try {
    const { username, email, password, birthMonth, birthYear, confirm18, consentPrivacy } = req.body || {};
    const un = String(username || '').trim(), em = String(email || '').trim().toLowerCase();
    const m = Number(birthMonth), y = Number(birthYear), nowY = new Date().getFullYear();
    if (!/^[A-Za-z0-9_.]{3,20}$/.test(un)) return bad(res, 'Username: 3-20 letters, numbers, _ or .');
    if (!emailOk(em)) return bad(res, 'Enter a valid email address.');
    if (!passOk(password)) return bad(res, 'Password: 8+ characters with a letter and a number.');
    if (!consentPrivacy) return bad(res, 'Please accept the Privacy Policy consent.');
    if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < nowY - 100 || y > nowY) return bad(res, 'Choose your birth month and year.');
    if (!isAdult(m, y) || confirm18 !== true) return bad(res, 'OMNI AI is for people aged 18 and above.', 403);

    let user = await User.findOne({ emailLower: em });
    if (user && user.emailVerified) return bad(res, 'An account with this email already exists. Sign in instead.', 409);
    const taken = await User.findOne({ usernameLower: un.toLowerCase() });
    if (taken && (!user || taken.id !== user.id)) {
      if (!taken.emailVerified && Date.now() - taken.createdAt > 3600000) await taken.deleteOne();
      else return bad(res, 'That username is taken.', 409);
    }
    user = user || new User();
    Object.assign(user, { username: un, usernameLower: un.toLowerCase(), email: em, emailLower: em, birthMonth: m, birthYear: y,
      passwordHash: await bcrypt.hash(password, 11), emailVerified: false, otp: undefined });
    await issueOtp(user, 'signup');
    res.json({ ok: true });
  } catch (e) { console.error('register:', e.message); bad(res, "We couldn't send the code. Try again in a moment.", 500); }
});

router.post('/verify', async (req, res) => {
  const user = await User.findOne({ emailLower: String(req.body?.email || '').toLowerCase() });
  const err = await checkOtp(user, req.body?.code, 'signup');
  if (err) return bad(res, err);
  user.emailVerified = true; user.otp = undefined; await user.save();
  res.json(session(user));
});

router.post('/resend', async (req, res) => {
  try {
    const user = await User.findOne({ emailLower: String(req.body?.email || '').toLowerCase(), emailVerified: false });
    const wait = user ? await issueOtp(user, 'signup') : 0;
    wait ? bad(res, `Please wait ${wait}s before requesting another code.`, 429) : res.json({ ok: true });
  } catch (e) { bad(res, "We couldn't send the code. Try again in a moment.", 500); }
});

router.post('/login', async (req, res) => {
  const id = String(req.body?.id || '').trim().toLowerCase(), pw = String(req.body?.password || '');
  const user = await User.findOne({ $or: [{ emailLower: id }, { usernameLower: id }] });
  const ok = await bcrypt.compare(pw, user ? user.passwordHash : '$2a$11$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali');
  if (!user || !ok) return bad(res, 'Username, email or password is incorrect.', 401);
  if (!user.emailVerified) { try { await issueOtp(user, 'signup'); } catch {} return bad(res, 'Verify your email to continue.', 403, { code: 'UNVERIFIED', email: user.email }); }
  res.json(session(user));
});

router.post('/forgot', async (req, res) => {
  try {
    const user = await User.findOne({ emailLower: String(req.body?.email || '').toLowerCase(), emailVerified: true });
    if (user) await issueOtp(user, 'reset');
  } catch (e) { console.error('forgot:', e.message); }
  res.json({ ok: true }); // same answer whether or not the email exists
});

router.post('/reset', async (req, res) => {
  const { email, code, password } = req.body || {};
  if (!passOk(password)) return bad(res, 'Password: 8+ characters with a letter and a number.');
  const user = await User.findOne({ emailLower: String(email || '').toLowerCase(), emailVerified: true });
  const err = await checkOtp(user, code, 'reset');
  if (err) return bad(res, err);
  user.passwordHash = await bcrypt.hash(password, 11); user.otp = undefined; await user.save();
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => res.json({ user: pub(req.user) }));
router.post('/accept-terms', requireAuth, async (req, res) => {
  req.user.termsAcceptedAt = new Date(); req.user.termsVersion = TERMS_VERSION; await req.user.save();
  res.json({ user: pub(req.user) });
});

module.exports = { router, requireAuth, User, TERMS_VERSION };