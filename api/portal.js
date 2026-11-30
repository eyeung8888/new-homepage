import { sql, getSessionUser, guard, json } from '../lib/auth.js';
import { stripe, siteUrl } from '../lib/billing.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Please log in first.' });
    if (!process.env.STRIPE_SECRET_KEY) return json(res, 503, { error: 'Billing is not available right now.' });

    const rows = await sql`SELECT stripe_customer_id, status FROM subscriptions WHERE user_id = ${user.id}`;
    if (!rows[0]) return json(res, 404, { error: 'You do not have a billing account yet.' });

    const session = await stripe('POST', '/billing_portal/sessions', {
      customer: rows[0].stripe_customer_id,
      return_url: `${siteUrl(req)}/account`,
    });
    return json(res, 200, { url: session.url });
  } catch (err) {
    console.error('portal failed:', err.message);
    return json(res, 502, { error: 'Could not open billing. Please try again.' });
  }
}
