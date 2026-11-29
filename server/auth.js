/* Snowtrike · contrasenyes i sessions.
   Contrasenyes: scrypt amb sal aleatòria (mai es desa la contrasenya). Sessions: galeta httpOnly
   amb un testimoni aleatori; a la base de dades només se'n desa el hash. */
const crypto = require('crypto');
const { db } = require('./db');

const SESSION_DAYS = 30;
const COOKIE = 'st_session';

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return 'scrypt$' + salt.toString('base64') + '$' + key.toString('base64');
}
function checkPassword(pw, stored) {
  const [alg, salt, key] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(customerId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, customer_id, expires_at) VALUES (?, ?, ?)').run(sha(token), customerId, exp);
  return token;
}
function cookieFor(token, secure) {
  const parts = [`${COOKIE}=${token || ''}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${token ? SESSION_DAYS * 86400 : 0}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}
function readToken(req) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  return m ? m[1] : null;
}
function currentCustomer(req) {
  const t = readToken(req);
  if (!t) return null;
  const row = db.prepare(`SELECT c.* FROM sessions s JOIN customers c ON c.id = s.customer_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(t), new Date().toISOString());
  return row || null;
}
function destroySession(req) {
  const t = readToken(req);
  if (t) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(t));
}

/* Límit d'intents d'inici de sessió per IP (en memòria) */
const tries = new Map();
function tooManyTries(ip) {
  const now = Date.now(), list = (tries.get(ip) || []).filter((t) => now - t < 15 * 60e3);
  list.push(now); tries.set(ip, list);
  return list.length > 10;
}

module.exports = { hashPassword, checkPassword, createSession, cookieFor, currentCustomer, destroySession, tooManyTries };
