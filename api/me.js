import { getSessionUser, guard, json } from '../lib/auth.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'GET')) return;
  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Not signed in.' });
    return json(res, 200, { user: { email: user.email } });
  } catch (err) {
    console.error('me failed:', err.message);
    return json(res, 500, { error: 'Something went wrong. Please try again.' });
  }
}
