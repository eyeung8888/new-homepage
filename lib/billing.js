// Stripe billing helpers. Uses Stripe's REST API directly (no SDK) and verifies webhook signatures by hand.
import crypto from 'node:crypto';
import { sql } from './auth.js';

export const isActive = (status) => status === 'active' || status === 'trialing';

// Free generations per account before a subscription is needed. Set FREE_GENERATIONS=0 for paid-only.
export function freeLimit() {
  const n = parseInt(process.env.FREE_GENERATIONS ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : 3;
}

export async function getAccess(userId) {
  const rows = await sql`SELECT u.free_uses, s.status FROM users u
                         LEFT JOIN subscriptions s ON s.user_id = u.id WHERE u.id = ${userId}`;
  const r = rows[0] ?? {};
  const freeUses = Number(r.free_uses ?? 0);
  return { active: isActive(r.status), freeUses, freeLeft: Math.max(0, freeLimit() - freeUses) };
}

// ---------- Stripe REST ----------
function encodeForm(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => (item && typeof item === 'object'
        ? encodeForm(item, `${key}[${i}]`, out) : out.push([`${key}[${i}]`, String(item)])));
    } else if (typeof v === 'object') encodeForm(v, key, out);
    else out.push([key, String(v)]);
  }
  return out;
}
export const formBody = (obj) => new URLSearchParams(encodeForm(obj)).toString();

export async function stripe(method, path, params) {
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: params ? formBody(params) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Stripe ${res.status} ${data?.error?.type ?? ''}: ${data?.error?.message ?? ''}`);
    err.status = res.status; // logged on the server only
    throw err;
  }
  return data;
}

export function siteUrl(req) {
  return (process.env.SITE_URL || `https://${req.headers.host}`).replace(/\/+$/, '');
}

// ---------- webhooks ----------
// Stripe signs "<timestamp>.<raw body>" with HMAC-SHA256. Header looks like: t=123,v1=abc,v1=def
export function verifyStripeSignature(rawBody, header, secret, toleranceSeconds = 300, nowMs = Date.now()) {
  if (!header || !secret) return false;
  let t = null;
  const sigs = [];
  for (const part of String(header).split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 't') t = v; else if (k === 'v1') sigs.push(v);
  }
  if (!t || sigs.length === 0 || !Number.isFinite(Number(t))) return false;
  if (Math.abs(nowMs / 1000 - Number(t)) > toleranceSeconds) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  return sigs.some((s) => {
    const b = Buffer.from(s, 'hex');
    return b.length === expected.length && crypto.timingSafeEqual(b, expected);
  });
}

// Copy a Stripe subscription's state into our database.
export async function syncSubscription(sub) {
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  // Newer Stripe API versions keep the period end on the subscription item.
  const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null;
  const cancelling = Boolean(sub.cancel_at_period_end || sub.cancel_at);
  // A stale event for an old, ended subscription must not overwrite a newer active one.
  await sql`UPDATE subscriptions
            SET stripe_subscription_id = ${sub.id}, status = ${sub.status},
                current_period_end = to_timestamp(${end}::double precision),
                cancel_at_period_end = ${cancelling}, updated_at = now()
            WHERE stripe_customer_id = ${customer}
              AND (stripe_subscription_id IS NULL OR stripe_subscription_id = ${sub.id}
                   OR ${sub.status} IN ('active', 'trialing'))`;
}
