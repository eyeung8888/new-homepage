import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

// scrypt settings (memory-hard password hashing built into Node, no native modules)
const N = 32768, R = 8, P = 1, KEYLEN = 64;
const maxmem = (n, r) => 256 * n * r; // twice what scrypt needs

export const COOKIE = 'pp_session';
const SESSION_SECONDS = 60 * 60 * 24 * 30; // 30 days; keep in sync with the SQL interval below

// ---------- database ----------
let _sql;
export async function sql(strings, ...values) {
  if (!_sql) {
    const { neon } = await import('@neondatabase/serverless');
    _sql = neon(process.env.DATABASE_URL);
  }
  return _sql(strings, ...values);
}

// ---------- passwords ----------
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEYLEN, { N, r: R, p: P, maxmem: maxmem(N, R) });
  return ['scrypt', N, R, P, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const [alg, n, r, p, saltB64, hashB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: +n, r: +r, p: +p, maxmem: maxmem(+n, +r),
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Spend the same time on unknown emails so response timing doesn't reveal which emails exist.
let dummyHash;
export async function burnPasswordCheck(password) {
  dummyHash ??= await hashPassword('not-a-real-password');
  await verifyPassword(password, dummyHash);
}

// ---------- validation ----------
export function cleanEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

export function validPassword(value) {
  return typeof value === 'string' && value.length >= 10 && value.length <= 128;
}

// ---------- http helpers ----------
export function json(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(body);
}

// Returns true if the request may proceed. Otherwise it has already sent the response.
export function guard(req, res, method, { jsonBody = false } = {}) {
  if (req.method !== method) {
    res.setHeader('Allow', method);
    json(res, 405, { error: 'Method not allowed.' });
    return false;
  }
  if (method === 'POST') {
    // CSRF defense in depth: same-origin only (the cookie is also SameSite=Lax)
    const origin = req.headers.origin;
    if (origin) {
      let ok = false;
      try { ok = new URL(origin).host === req.headers.host; } catch { /* invalid origin */ }
      if (!ok) { json(res, 403, { error: 'Forbidden.' }); return false; }
    }
    if (jsonBody && !String(req.headers['content-type'] || '').includes('application/json')) {
      json(res, 415, { error: 'Expected JSON.' });
      return false;
    }
  }
  return true;
}

// ---------- sessions ----------
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export async function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  // Only a hash of the token is stored, so a database leak doesn't expose usable sessions.
  await sql`INSERT INTO sessions (token_hash, user_id, expires_at)
            VALUES (${sha256(token)}, ${userId}, now() + interval '30 days')`;
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_SECONDS}`);
}

export async function getSessionUser(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const rows = await sql`SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
                         WHERE s.token_hash = ${sha256(token)} AND s.expires_at > now()`;
  return rows[0] ?? null;
}

export async function destroySession(req, res) {
  const token = readCookie(req, COOKIE);
  if (token) await sql`DELETE FROM sessions WHERE token_hash = ${sha256(token)}`;
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}
