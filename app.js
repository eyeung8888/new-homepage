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
    if (ok) nav.innerHTML = '<a class="btn" href="/account">Account</a>';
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
}

initNav();
bindAuthForm('signup-form', '/api/signup');
bindAuthForm('login-form', '/api/login');
initAccountPage();

// ---------- meal discovery (account page) ----------
const PREFS_KEY = 'pp_prefs';

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function loadPrefs(form) {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (!saved) return;
    form.goal.value = saved.goal || form.goal.value;
    form.avoid.value = saved.avoid || '';
    form.dislikes.value = saved.dislikes || '';
    form.staples.checked = saved.staples !== false;
    const set = new Set(saved.restrictions || []);
    form.querySelectorAll('input[name="restriction"]').forEach((box) => { box.checked = set.has(box.value); });
  } catch (e) { /* storage unavailable or corrupt: ignore */ }
}

function savePrefs(payload) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      goal: payload.goal, avoid: payload.avoid, dislikes: payload.dislikes,
      staples: payload.staples, restrictions: payload.restrictions,
    }));
  } catch (e) { /* ignore */ }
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
  loadPrefs(form);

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
    savePrefs(payload);

    button.disabled = true;
    status.textContent = 'Finding meals. This usually takes 10 to 20 seconds.';
    try {
      const { ok, status: code, data } = await api('/api/discover', { method: 'POST', body: payload });
      if (code === 401) { window.location.href = '/login'; return; }
      if (!ok) { showError((data && data.error) || 'Something went wrong. Please try again.'); status.textContent = ''; }
      else {
        renderResults(data);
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
