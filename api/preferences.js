import { sql, getSessionUser, guard, json } from '../lib/auth.js';
import { sanitizePrefs } from '../lib/meals.js';

// GET returns the signed-in account's saved form settings; POST saves them.
// Everything is keyed by the account in the session cookie, so accounts never see each other's data.
export default async function handler(req, res) {
  const method = req.method === 'POST' ? 'POST' : 'GET';
  if (!guard(req, res, method, { jsonBody: method === 'POST' })) return;
  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Not signed in.' });

    if (method === 'GET') {
      const rows = await sql`SELECT data FROM user_preferences WHERE user_id = ${user.id}`;
      return json(res, 200, { preferences: rows[0]?.data ?? {} });
    }

    const prefs = sanitizePrefs(req.body);
    await sql`INSERT INTO user_preferences (user_id, data) VALUES (${user.id}, ${JSON.stringify(prefs)}::jsonb)
              ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`;
    return json(res, 200, { preferences: prefs });
  } catch (err) {
    console.error('preferences failed:', err.message);
    return json(res, 500, { error: 'Could not save your settings.' });
  }
}
