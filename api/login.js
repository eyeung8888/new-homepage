import { sql, verifyPassword, burnPasswordCheck, cleanEmail, createSession, guard, json } from '../lib/auth.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST', { jsonBody: true })) return;
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = cleanEmail(body.email);
    const password = typeof body.password === 'string' ? body.password.slice(0, 128) : '';
    const fail = () => json(res, 401, { error: 'Incorrect email or password.' });
    if (!email || !password) return fail();

    const rows = await sql`SELECT id, password_hash FROM users WHERE email = ${email}`;
    const user = rows[0];
    if (!user) { await burnPasswordCheck(password); return fail(); }
    if (!(await verifyPassword(password, user.password_hash))) return fail();

    await sql`DELETE FROM sessions WHERE expires_at < now()`; // tidy up expired sessions
    await createSession(res, user.id);
    return json(res, 200, { user: { email } });
  } catch (err) {
    console.error('login failed:', err.message);
    return json(res, 500, { error: 'Something went wrong. Please try again.' });
  }
}
