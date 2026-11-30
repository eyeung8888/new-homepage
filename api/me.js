import { sql, getSessionUser, guard, json } from '../lib/auth.js';
import { isActive, freeLimit } from '../lib/billing.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'GET')) return;
  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Not signed in.' });

    let billing = null;
    try {
      const rows = await sql`SELECT u.free_uses, s.status, s.current_period_end, s.cancel_at_period_end
                             FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id WHERE u.id = ${user.id}`;
      const r = rows[0] ?? {};
      const limit = freeLimit();
      billing = {
        active: isActive(r.status),
        status: r.status ?? 'none',
        currentPeriodEnd: r.current_period_end ? new Date(r.current_period_end).toISOString() : null,
        cancelAtPeriodEnd: Boolean(r.cancel_at_period_end),
        freeLeft: Math.max(0, limit - Number(r.free_uses ?? 0)),
        freeLimit: limit,
      };
    } catch (err) {
      console.error('me: billing lookup failed:', err.message); // sign-in still works without billing info
    }
    return json(res, 200, { user: { email: user.email }, billing });
  } catch (err) {
    console.error('me failed:', err.message);
    return json(res, 500, { error: 'Something went wrong. Please try again.' });
  }
}
