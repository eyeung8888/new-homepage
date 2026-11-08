import { sql, hashPassword, cleanEmail, validPassword, createSession, guard, json } from '../lib/auth.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST', { jsonBody: true })) return;
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = cleanEmail(body.email);
    if (!email) return json(res, 400, { error: 'Enter a valid email address.' });
    if (!validPassword(body.password)) {
      return json(res, 400, { error: 'Password must be 10 to 128 characters.' });
    }

    const passwordHash = await hashPassword(body.password);
    const rows = await sql`INSERT INTO users (email, password_hash) VALUES (${email}, ${passwordHash})
                           ON CONFLICT DO NOTHING RETURNING id`;
    if (rows.length === 0) return json(res, 409, { error: 'An account with that email already exists.' });

    await createSession(res, rows[0].id);
    return json(res, 201, { user: { email } });
  } catch (err) {
    console.error('signup failed:', err.message);
    return json(res, 500, { error: 'Something went wrong. Please try again.' });
  }
}
