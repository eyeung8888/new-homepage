import { sql, getSessionUser, guard, json } from '../lib/auth.js';
import { parseInput, normalizeMeals } from '../lib/meals.js';
import { getAccess, freeLimit } from '../lib/billing.js';
import { buildPrompt, callClaude, extractJson } from '../lib/ai.js';

const intEnv = (name, fallback) => {
  const n = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export default async function handler(req, res) {
  if (!guard(req, res, 'POST', { jsonBody: true })) return;
  let reservation = null;
  const release = async () => {
    if (reservation === null) return;
    const id = reservation; reservation = null;
    try { await sql`DELETE FROM meal_requests WHERE id = ${id}`; } catch (e) { console.error('release failed:', e.message); }
  };

  try {
    const user = await getSessionUser(req);
    if (!user) return json(res, 401, { error: 'Please log in to discover meals.' });

    const parsed = parseInput(req.body);
    if (!parsed.ok) return json(res, 400, { error: parsed.error });
    const input = parsed.value;

    // Paywall: subscribers get full access; everyone else gets a few free generations.
    const access = await getAccess(user.id);
    if (!access.active && access.freeLeft <= 0) {
      return json(res, 402, { error: 'You have used your free generations. Subscribe to keep discovering meals.', code: 'subscription_required' });
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      console.error('ANTHROPIC_API_KEY is not set');
      return json(res, 503, { error: 'Meal discovery is not available right now.' });
    }

    // Reserve a slot first, then count, so two quick requests can't both slip under the limit.
    const perUser = intEnv('DAILY_LIMIT_PER_USER', 10);
    const global = intEnv('DAILY_LIMIT_GLOBAL', 300);
    const inserted = await sql`INSERT INTO meal_requests (user_id) VALUES (${user.id}) RETURNING id`;
    reservation = inserted[0].id;
    const mine = await sql`SELECT count(*)::int AS n FROM meal_requests
                           WHERE user_id = ${user.id} AND created_at > now() - interval '24 hours'`;
    if (mine[0].n > perUser) {
      await release();
      return json(res, 429, { error: `You've used all ${perUser} generations for today. Try again tomorrow.` });
    }
    const all = await sql`SELECT count(*)::int AS n FROM meal_requests WHERE created_at > now() - interval '24 hours'`;
    if (all[0].n > global) {
      await release();
      return json(res, 503, { error: 'Meal discovery is very busy right now. Please try again later.' });
    }
    if (Math.random() < 0.05) await sql`DELETE FROM meal_requests WHERE created_at < now() - interval '7 days'`;

    let text;
    try {
      text = await callClaude(buildPrompt(input));
    } catch (err) {
      console.error('discover: AI call failed:', err.message);
      await release();
      return json(res, 502, { error: err.userMessage || 'Meal discovery is having trouble right now. Please try again.' });
    }

    let raw;
    try { raw = extractJson(text); } catch (err) {
      console.error('discover: unreadable AI output:', err.message);
      await release();
      return json(res, 502, { error: 'The AI returned something unreadable. Please try again.' });
    }

    const { meals, removed } = normalizeMeals(raw, input);
    let freeLeft = access.freeLeft;
    if (!access.active && meals.length > 0) {
      await sql`UPDATE users SET free_uses = free_uses + 1 WHERE id = ${user.id}`;
      freeLeft = Math.max(0, freeLeft - 1);
    }
    return json(res, 200, {
      meals, removed,
      target: input.target,
      remaining: Math.max(0, perUser - mine[0].n), limit: perUser,
      billing: { active: access.active, freeLeft, freeLimit: freeLimit() },
    });
  } catch (err) {
    console.error('discover failed:', err.message);
    await release();
    return json(res, 500, { error: 'Something went wrong. Please try again.' });
  }
}
