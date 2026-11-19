// VersionFour single page app. Vanilla, no framework, no build step.
//
// Nothing here is a permission. The nav for an administrator is hidden from
// everybody else as a courtesy; the server refuses the request regardless.

const $ = (id) => document.getElementById(id);

const state = {
  user: null,
  challengeId: null,
  auditCursor: null,
};

// --- plumbing ---------------------------------------------------------------

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: options.body ? { 'content-type': 'application/json' } : {},
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const err = new Error(payload?.error ?? `Request failed (${response.status})`);
    err.status = response.status;
    err.payload = payload;
    throw err;
  }
  return payload;
}

function toast(message, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`.trim();
  el.textContent = message;
  $('toasts').append(el);
  setTimeout(() => el.remove(), 5000);
}

function text(tag, value, className) {
  const el = document.createElement(tag);
  el.textContent = value ?? '';
  if (className) el.className = className;
  return el;
}

// Not synced is not up to date, and never is not recently.
function when(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('en-AU', { dateStyle: 'short', timeStyle: 'medium' });
}

function emptyState(node, title, detail) {
  node.hidden = false;
  node.replaceChildren(text('strong', title), text('span', detail));
}

// --- sign in ----------------------------------------------------------------

function showSignIn(info) {
  $('app').hidden = true;
  $('signin').hidden = false;

  $('signin-entra').hidden = !info.entraAvailable;
  $('signin-entra-missing').hidden = Boolean(info.entraAvailable);
  $('signin-password-block').hidden = !info.passwordLoginEnabled;

  const params = new URLSearchParams(location.search);
  const error = params.get('error');
  if (error) {
    const notice = $('signin-notice');
    notice.textContent = error;
    notice.hidden = false;
    history.replaceState(null, '', location.pathname);
  } else if (info.reason === 'idle' || info.reason === 'expired') {
    const notice = $('signin-notice');
    notice.textContent = info.reason === 'idle'
      ? 'You were signed out after a period of inactivity.'
      : 'Your session expired.';
    notice.className = 'notice warn';
    notice.hidden = false;
  }
}

function showTotpStep({ enrolling, provisioningUri }) {
  $('signin-password-block').hidden = true;
  $('totp-block').hidden = false;
  $('totp-enrol').hidden = !enrolling;
  if (enrolling && provisioningUri) $('totp-uri').textContent = provisioningUri;
  $('code').focus();
}

$('password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  button.disabled = true;
  try {
    const result = await api('/auth/password', {
      method: 'POST',
      body: { email: $('email').value, password: $('password').value },
    });
    state.challengeId = result.challengeId;
    $('password').value = '';
    showTotpStep(result);
  } catch (err) {
    const notice = $('signin-notice');
    notice.className = 'notice bad';
    notice.textContent = err.message;
    notice.hidden = false;
  } finally {
    button.disabled = false;
  }
});

$('totp-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  button.disabled = true;
  try {
    await api('/auth/totp', {
      method: 'POST',
      body: { challengeId: state.challengeId, code: $('code').value },
    });
    location.reload();
  } catch (err) {
    const notice = $('signin-notice');
    notice.className = 'notice bad';
    notice.textContent = err.message;
    notice.hidden = false;
    $('code').value = '';
    $('code').focus();
  } finally {
    button.disabled = false;
  }
});

$('totp-cancel').addEventListener('click', () => location.reload());

$('signout').addEventListener('click', async () => {
  try {
    await api('/auth/signout', { method: 'POST' });
  } finally {
    location.href = '/';
  }
});

// --- views ------------------------------------------------------------------

const VIEWS = ['overview', 'audit', 'users'];

function showView(name) {
  for (const view of VIEWS) {
    $(`view-${view}`).hidden = view !== name;
  }
  for (const button of document.querySelectorAll('nav button')) {
    button.setAttribute('aria-current', String(button.dataset.view === name));
  }
  if (name === 'audit') loadAudit({ reset: true });
  if (name === 'users') loadUsers();
}

for (const button of document.querySelectorAll('nav button')) {
  button.addEventListener('click', () => showView(button.dataset.view));
}

function renderAccount(payload) {
  const user = payload.user;
  const rows = [
    ['Name', user.name],
    ['Email', user.email],
    ['Role', user.role === 'admin' ? 'Administrator' : 'Member'],
    ['Signed in with', payload.session.authMethod === 'entra'
      ? 'Lindentech account (Entra)'
      : 'Break-glass password and authenticator'],
    ['This session ends', when(payload.session.expiresAt) ?? 'unknown'],
    ['Authenticator', user.hasTotp ? 'Confirmed' : 'Not set up'],
    ['Break-glass password', user.hasPassword ? 'Set' : 'None'],
  ];
  const body = $('account-rows');
  body.replaceChildren();
  for (const [label, value] of rows) {
    const tr = document.createElement('tr');
    tr.append(text('th', label), text('td', value));
    body.append(tr);
  }
}

// --- audit log --------------------------------------------------------------

async function loadAudit({ reset = false } = {}) {
  if (reset) state.auditCursor = null;
  const params = new URLSearchParams({ limit: '100' });
  if (state.auditCursor) params.set('before', String(state.auditCursor));
  const outcome = $('audit-outcome').value;
  const action = $('audit-action').value.trim();
  if (outcome) params.set('outcome', outcome);
  if (action) params.set('action', action);

  const body = $('audit-rows');
  if (reset) body.replaceChildren();

  let result;
  try {
    result = await api(`/api/audit?${params.toString()}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  for (const entry of result.entries) {
    const tr = document.createElement('tr');
    tr.append(
      text('td', when(entry.at) ?? '', 'when'),
      text('td', entry.action, 'mono'),
    );
    const outcomeCell = document.createElement('td');
    const chipClass = entry.outcome === 'ok' ? 'ok' : (entry.outcome === 'denied' ? 'warn' : 'bad');
    outcomeCell.append(text('span', entry.outcome, `chip ${chipClass}`));
    tr.append(outcomeCell);
    // actorLabel is what was presented when no account matched, which is the
    // point of that row.
    tr.append(text('td', entry.actorLabel ?? (entry.actorUserId ? 'known user' : 'anonymous')));
    const detail = entry.detail && Object.keys(entry.detail).length > 0
      ? JSON.stringify(entry.detail)
      : '';
    tr.append(text('td', detail, 'mono muted'));
    body.append(tr);
  }

  const empty = $('audit-empty');
  if (body.children.length === 0) {
    emptyState(empty, 'No entries match', 'That is a filter with no matches, not an empty log.');
  } else {
    empty.hidden = true;
  }

  state.auditCursor = result.nextBefore;
  $('audit-more').hidden = result.entries.length === 0 || result.nextBefore === null;
}

$('audit-refresh').addEventListener('click', () => loadAudit({ reset: true }));
$('audit-apply').addEventListener('click', () => loadAudit({ reset: true }));
$('audit-more').addEventListener('click', () => loadAudit());

// --- users ------------------------------------------------------------------

async function loadUsers() {
  const body = $('user-rows');
  let result;
  try {
    result = await api('/api/users');
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }
  body.replaceChildren();
  for (const user of result.users) {
    const tr = document.createElement('tr');
    tr.append(
      text('td', user.name),
      text('td', user.email, 'mono'),
      text('td', user.role),
    );
    const statusCell = document.createElement('td');
    statusCell.append(text('span', user.status, `chip ${user.status === 'active' ? 'ok' : 'warn'}`));
    tr.append(statusCell);
    // Never signed in and signed in long ago are different facts.
    tr.append(text('td', when(user.lastLoginAt) ?? 'never', 'when muted'));

    const actions = document.createElement('td');
    if (user.id !== state.user.id) {
      const toggle = document.createElement('button');
      toggle.className = 'small';
      toggle.textContent = user.status === 'active' ? 'Suspend' : 'Activate';
      toggle.addEventListener('click', () => changeUser(user, {
        status: user.status === 'active' ? 'suspended' : 'active',
      }));
      actions.append(toggle);
    }
    tr.append(actions);
    body.append(tr);
  }

  const empty = $('users-empty');
  if (result.users.length === 0) {
    emptyState(empty, 'No accounts yet', 'Create one above, or use scripts/user.js.');
  } else {
    empty.hidden = true;
  }
}

async function changeUser(user, patch) {
  // The version the browser read goes back with the change, and the server
  // decides whether it is still current. A stale one is a 409, not a
  // silent overwrite.
  try {
    await api(`/api/users/${user.id}`, {
      method: 'PATCH',
      body: { ...patch, version: user.version },
    });
    toast('Saved');
    loadUsers();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

$('user-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/users', {
      method: 'POST',
      body: {
        email: $('new-email').value,
        name: $('new-name').value,
        role: $('new-role').value,
      },
    });
    event.target.reset();
    toast('Account created');
    loadUsers();
  } catch (err) {
    toast(err.message, 'bad');
  }
});

// --- boot -------------------------------------------------------------------

async function start() {
  let payload;
  try {
    payload = await api('/auth/me');
  } catch (err) {
    showSignIn(err.payload ?? { entraAvailable: false, passwordLoginEnabled: false });
    return;
  }

  state.user = payload.user;
  $('signin').hidden = true;
  $('app').hidden = false;
  $('who').textContent = payload.user.name;
  $('how').textContent = payload.user.email;

  const isAdmin = payload.user.role === 'admin';
  for (const button of document.querySelectorAll('nav button[data-admin]')) {
    button.hidden = !isAdmin;
  }

  renderAccount(payload);
  showView('overview');
}

start();
