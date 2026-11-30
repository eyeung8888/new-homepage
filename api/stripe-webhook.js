import { verifyStripeSignature, syncSubscription, stripe } from '../lib/billing.js';

// Stripe calls this URL when a subscription changes. The signature is checked against the raw body,
// and the subscription is re-fetched from Stripe so out-of-order events can't leave stale data.
export async function POST(request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !process.env.STRIPE_SECRET_KEY) {
    console.error('stripe webhook: STRIPE_WEBHOOK_SECRET or STRIPE_SECRET_KEY is not set');
    return new Response('Webhook is not configured', { status: 503 });
  }

  const raw = await request.text();
  if (!verifyStripeSignature(raw, request.headers.get('stripe-signature'), secret)) {
    return new Response('Invalid signature', { status: 400 });
  }

  let event;
  try { event = JSON.parse(raw); } catch { return new Response('Bad JSON', { status: 400 }); }

  try {
    const obj = event.data?.object ?? {};
    let subscriptionId = null;
    if (typeof event.type === 'string' && event.type.startsWith('customer.subscription.')) subscriptionId = obj.id;
    else if (event.type === 'checkout.session.completed' && obj.mode === 'subscription') subscriptionId = obj.subscription;

    if (subscriptionId) {
      const fresh = await stripe('GET', `/subscriptions/${encodeURIComponent(subscriptionId)}`);
      await syncSubscription(fresh);
    }
    return Response.json({ received: true });
  } catch (err) {
    console.error('stripe webhook failed:', event.type, err.message);
    return new Response('Webhook handler failed', { status: 500 }); // Stripe will retry
  }
}
