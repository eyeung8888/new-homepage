import { destroySession, guard, json } from '../lib/auth.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    await destroySession(req, res);
    return json(res, 200, { ok: true });
  } catch (err) {
    console.error('logout failed:', err.message);
    return json(res, 500, { error: 'Something went wrong. Please try again.' });
  }
}
