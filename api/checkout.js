import { sql, getSessionUser, guard, json } from '../lib/auth.js';
import { stripe, isActive, siteUrl } from '../lib/billing.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Please log in first.' });
    if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_PRICE_ID) {
      console.error('Stripe is not configured: STRIPE_SECRET_KEY or STRIPE_PRICE_ID missing');
      return json(res, 503, { error: 'Checkout is not available right now.' });
    }

    let rows = await sql`SELECT stripe_customer_id, status FROM subscriptions WHERE user_id = ${user.id}`;
    if (rows[0] && isActive(rows[0].status)) {
      return json(res, 409, { error: 'You already have an active subscription. Use "Manage billing" to change it.' });
    }

    let customerId = rows[0]?.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe('POST', '/customers', { email: user.email, metadata: { user_id: user.id } });
      await sql`INSERT INTO subscriptions (user_id, stripe_customer_id) VALUES (${user.id}, ${customer.id})
                ON CONFLICT (user_id) DO NOTHING`;
      rows = await sql`SELECT stripe_customer_id, status FROM subscriptions WHERE user_id = ${user.id}`;
      customerId = rows[0].stripe_customer_id; // if two requests raced, both use the one that was saved
    }

    const base = siteUrl(req);
    const session = await stripe('POST', '/checkout/sessions', {
      mode: 'subscription',
      customer: customerId,
      client_reference_id: user.id,
      line_items: [{ price: process.env.STRIPE_PRICE_ID, quantity: 1 }],
      allow_promotion_codes: 'true',
      subscription_data: { metadata: { user_id: user.id } },
      success_url: `${base}/account?checkout=success`,
      cancel_url: `${base}/account?checkout=cancelled`,
    });
    return json(res, 200, { url: session.url });
  } catch (err) {
    console.error('checkout failed:', err.message);
    return json(res, 502, { error: 'Could not start checkout. Please try again.' });
  }
}
