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
