async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty body */ }
  return { ok: res.ok, status: res.status, data };
}

function showError(message) {
  const el = document.getElementById('form-error');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
}

// Swap the header links depending on whether the visitor is signed in.
async function initNav() {
  const nav = document.getElementById('nav');
  if (!nav) return;
  try {
    const { ok } = await api('/api/me');
    if (ok) nav.innerHTML = '<a href="/#pricing">Pricing</a><a class="btn" href="/account">Account</a>';
  } catch (e) { /* keep the default links */ }
}

function bindAuthForm(formId, endpoint) {
  const form = document.getElementById(formId);
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    const error = document.getElementById('form-error');
    if (error) error.hidden = true;
    button.disabled = true;
    try {
      const { ok, data } = await api(endpoint, {
        method: 'POST',
        body: { email: form.email.value, password: form.password.value },
      });
      if (ok) { window.location.href = '/account'; return; }
      showError((data && data.error) || 'Something went wrong. Please try again.');
    } catch (e) {
      showError('Could not reach the server. Check your connection and try again.');
    }
    button.disabled = false;
  });
}

let billingState = null;
const PRICE_LABEL = '$7.99/month';

function fmtDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function showBillingError(message) {
  const el = document.getElementById('billing-error');
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
}

async function goTo(path, button) {
  showBillingError('');
  button.disabled = true;
  try {
    const { ok, status, data } = await api(path, { method: 'POST' });
    if (status === 401) { window.location.href = '/login'; return; }
    if (ok && data && data.url) { window.location.href = data.url; return; }
    showBillingError((data && data.error) || 'Something went wrong. Please try again.');
    if (status === 409) refreshBilling();
  } catch (e) {
    showBillingError('Could not reach the server. Check your connection and try again.');
  }
  button.disabled = false;
}

function renderBilling(b) {
  const box = document.getElementById('billing');
  if (!box) return;
  billingState = b;
  box.replaceChildren();
  if (!b) { box.hidden = true; return; }
  const msg = h('p', 'billing-msg');
  const btn = h('button', 'btn');
  btn.type = 'button';
  if (b.active) {
    if (b.cancelAtPeriodEnd && b.currentPeriodEnd) msg.textContent = `MacroMix Monthly is active and ends on ${fmtDate(b.currentPeriodEnd)}.`;
    else if (b.currentPeriodEnd) msg.textContent = `MacroMix Monthly is active. Renews on ${fmtDate(b.currentPeriodEnd)}.`;
    else msg.textContent = 'MacroMix Monthly is active.';
    btn.textContent = 'Manage billing';
    btn.classList.add('btn-ghost');
    btn.addEventListener('click', () => goTo('/api/portal', btn));
  } else if (b.status === 'past_due' || b.status === 'unpaid') {
    msg.textContent = 'Your last payment did not go through. Update your payment method to keep access.';
    btn.textContent = 'Update payment';
    btn.addEventListener('click', () => goTo('/api/portal', btn));
  } else {
    msg.textContent = b.freeLeft > 0
      ? `Free plan: ${b.freeLeft} of ${b.freeLimit} free generations left.`
      : 'You have used your free generations. Subscribe to keep discovering meals.';
    btn.textContent = `Subscribe for ${PRICE_LABEL}`;
    btn.addEventListener('click', () => goTo('/api/checkout', btn));
  }
  box.append(msg, btn);
  box.hidden = false;
}

async function refreshBilling() {
  const { ok, data } = await api('/api/me');
  if (ok) renderBilling(data.billing);
}

// After Stripe sends the person back, wait for the webhook to mark the subscription active.
async function confirmSubscription() {
  const box = document.getElementById('billing');
  box.replaceChildren(h('p', 'billing-msg', 'Thanks! Confirming your subscription...'));
  box.hidden = false;
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const { ok, data } = await api('/api/me');
    if (ok && data.billing && data.billing.active) { renderBilling(data.billing); return; }
  }
  box.replaceChildren(h('p', 'billing-msg', 'Your payment is still processing. Refresh this page in a minute. If it still shows the free plan, please contact support.'));
}

async function initAccountPage() {
  const emailEl = document.getElementById('account-email');
  if (!emailEl) return;
  const { ok, data } = await api('/api/me');
  if (!ok) { window.location.href = '/login'; return; }
  emailEl.textContent = data.user.email;
  document.getElementById('account-panel').hidden = false;
  document.getElementById('logout').addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST' });
    window.location.href = '/';
  });
  renderBilling(data.billing);

  const result = new URLSearchParams(window.location.search).get('checkout');
  if (result) window.history.replaceState(null, '', '/account');
  if (result === 'cancelled') showBillingError('Checkout cancelled. You have not been charged.');
  if (result === 'success' && !(data.billing && data.billing.active)) await confirmSubscription();
}

initNav();
bindAuthForm('signup-form', '/api/signup');
bindAuthForm('login-form', '/api/login');
initAccountPage();

// ---------- meal discovery (account page) ----------

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Saved settings live in the database, per account. (Older versions kept them in the browser,
// shared by every account on that browser, so that leftover copy is deleted.)
function purgeLegacyPrefs() {
  try { localStorage.removeItem('pp_prefs'); } catch (e) { /* storage unavailable */ }
}

function formPrefs(form) {
  return {
    protein: form.protein.value, carbs: form.carbs.value, fat: form.fat.value,
    meals: Number(form.meals.value), goal: form.goal.value, staples: form.staples.checked,
    avoid: form.avoid.value, dislikes: form.dislikes.value,
    restrictions: [...form.querySelectorAll('input[name="restriction"]:checked')].map((b) => b.value),
  };
}

function applyPrefs(form, p) {
  for (const key of ['protein', 'carbs', 'fat']) if (p[key] !== undefined) form[key].value = p[key];
  if (p.meals !== undefined) form.meals.value = String(p.meals);
  if (p.goal) form.goal.value = p.goal;
  if (typeof p.staples === 'boolean') form.staples.checked = p.staples;
  if (typeof p.avoid === 'string') form.avoid.value = p.avoid;
  if (typeof p.dislikes === 'string') form.dislikes.value = p.dislikes;
  if (Array.isArray(p.restrictions)) {
    const set = new Set(p.restrictions);
    form.querySelectorAll('input[name="restriction"]').forEach((box) => { box.checked = set.has(box.value); });
  }
}

async function loadPrefs(form, isTouched) {
  try {
    const { ok, data } = await api('/api/preferences');
    // If the person already started typing, don't overwrite what they entered.
    if (ok && data && data.preferences && !isTouched()) applyPrefs(form, data.preferences);
  } catch (e) { /* settings just start blank */ }
}

async function savePrefs(form) {
  try { await api('/api/preferences', { method: 'POST', body: formPrefs(form) }); } catch (e) { /* not critical */ }
}

function macroStat(label, value, cls) {
  const box = h('div', 'stat');
  box.append(h('b', cls, value), h('span', '', label));
  return box;
}

function mealCard(m) {
  const card = h('article', 'meal-card');
  const top = h('div', 'meal-top');
  top.append(h('h3', '', m.name));
  if (m.time_minutes) top.append(h('span', 'chip', `${m.time_minutes} min`));
  card.append(top);
  if (m.summary) card.append(h('p', 'meal-summary', m.summary));

  const { protein, carbs, fat, calories } = m.macros;
  const stats = h('div', 'stats');
  stats.append(macroStat('kcal', String(calories), ''), macroStat('protein', `${protein}g`, 'p'),
    macroStat('carbs', `${carbs}g`, 'c'), macroStat('fat', `${fat}g`, 'f'));
  card.append(stats);

  const total = protein * 4 + carbs * 4 + fat * 9 || 1;
  const bar = h('div', 'bar');
  for (const [cls, kcal] of [['p', protein * 4], ['c', carbs * 4], ['f', fat * 9]]) {
    const seg = document.createElement('i'); seg.className = cls; seg.style.width = `${(kcal / total) * 100}%`; bar.append(seg);
  }
  card.append(bar);
  card.append(h('p', m.onTarget ? 'badge ok' : 'badge', m.onTarget ? 'On target' : 'Close to your target'));

  const list = h('ul', 'ingredients');
  for (const ing of m.ingredients) {
    const li = h('li', '', `${ing.amount ? ing.amount + ' ' : ''}${ing.name}`);
    if (!ing.have) li.append(h('span', 'tag', 'need to buy'));
    list.append(li);
  }
  card.append(list);

  if (m.steps && m.steps.length) {
    const details = h('details', 'steps');
    details.append(h('summary', '', 'How to make it'));
    const ol = h('ol');
    m.steps.forEach((s) => ol.append(h('li', '', s)));
    details.append(ol);
    card.append(details);
  }
  return card;
}

function renderResults(data) {
  const box = document.getElementById('results');
  box.replaceChildren();
  if (data.meals.length === 0) {
    const empty = h('div', 'empty');
    empty.append(h('h2', '', 'No suitable meals this time'),
      h('p', '', 'Try listing more ingredients, loosening a restriction, or running it again.'));
    box.append(empty);
  }
  if (data.removed > 0) {
    box.append(h('p', 'notice', `${data.removed} suggestion${data.removed > 1 ? 's were' : ' was'} removed because ${data.removed > 1 ? 'they' : 'it'} included an ingredient that conflicts with your restrictions.`));
  }
  data.meals.forEach((m) => box.append(mealCard(m)));
}

function initDiscover() {
  const form = document.getElementById('discover-form');
  if (!form) return;
  purgeLegacyPrefs();

  const kcal = document.getElementById('kcal');
  const updateKcal = () => {
    const n = (name) => Math.max(0, Number(form[name].value) || 0);
    kcal.textContent = Math.round(4 * n('protein') + 4 * n('carbs') + 9 * n('fat')).toLocaleString();
  };
  ['protein', 'carbs', 'fat'].forEach((name) => form[name].addEventListener('input', updateKcal));
  updateKcal();

  const countEl = document.getElementById('ing-count');
  const updateCount = () => {
    const seen = new Set(form.ingredients.value.split(/[\n,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 2));
    countEl.textContent = `${seen.size} ingredient${seen.size === 1 ? '' : 's'} (up to 80)`;
    countEl.style.color = seen.size > 80 ? '#FF8FA3' : '';
  };
  form.ingredients.addEventListener('input', updateCount);
  updateCount();

  // Load this account's saved settings, then keep them saved as they change.
  let touched = false;
  let saveTimer = null;
  const onEdit = (event) => {
    if (event.target && event.target.name === 'ingredients') return; // ingredients are not saved
    touched = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => savePrefs(form), 800);
  };
  form.addEventListener('input', onEdit);
  form.addEventListener('change', onEdit);
  loadPrefs(form, () => touched).then(updateKcal);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = document.getElementById('discover-btn');
    const status = document.getElementById('status');
    const error = document.getElementById('form-error');
    error.hidden = true;

    const payload = {
      protein: form.protein.value, carbs: form.carbs.value, fat: form.fat.value,
      meals: Number(form.meals.value), goal: form.goal.value,
      ingredients: form.ingredients.value, staples: form.staples.checked,
      avoid: form.avoid.value, dislikes: form.dislikes.value,
      restrictions: [...form.querySelectorAll('input[name="restriction"]:checked')].map((b) => b.value),
    };
    clearTimeout(saveTimer);
    savePrefs(form);

    button.disabled = true;
    status.textContent = 'Finding meals. This usually takes 10 to 20 seconds.';
    try {
      const { ok, status: code, data } = await api('/api/discover', { method: 'POST', body: payload });
      if (code === 401) { window.location.href = '/login'; return; }
      if (code === 402) {
        showError(data.error);
        status.textContent = '';
        await refreshBilling();
        document.getElementById('billing').scrollIntoView({ behavior: 'smooth', block: 'center' });
        button.disabled = false;
        return;
      }
      if (!ok) { showError((data && data.error) || 'Something went wrong. Please try again.'); status.textContent = ''; }
      else {
        renderResults(data);
        if (data.billing) renderBilling({ ...(billingState || {}), ...data.billing });
        status.textContent = `${data.remaining} of ${data.limit} generations left today.`;
        if (window.matchMedia('(max-width: 860px)').matches) document.getElementById('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (e) {
      showError('Could not reach the server. Check your connection and try again.');
      status.textContent = '';
    }
    button.disabled = false;
  });
}

initDiscover();
