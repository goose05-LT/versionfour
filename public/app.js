// VersionFour single page app. Vanilla, no framework, no build step.
//
// Nothing here is a permission. The nav for an administrator is hidden from
// everybody else as a courtesy; the server refuses the request regardless.

const $ = (id) => document.getElementById(id);

const state = {
  user: null,
  challengeId: null,
  auditCursor: null,
  filterVersion: null,
  scheduleVersion: null,
  assetTypes: [],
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

// One generic modal, as the house vocabulary says.
function openModal(title, body) {
  $('modal-title').textContent = title;
  $('modal-body').replaceChildren(body);
  $('modal-backdrop').hidden = false;
  const focusable = body.querySelector('input, select, button');
  if (focusable) focusable.focus();
}

function closeModal() {
  $('modal-backdrop').hidden = true;
  $('modal-body').replaceChildren();
}

$('modal-close').addEventListener('click', closeModal);
$('modal-backdrop').addEventListener('click', (event) => {
  if (event.target === $('modal-backdrop')) closeModal();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('modal-backdrop').hidden) closeModal();
});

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

const VIEWS = ['overview', 'clients', 'assets', 'import', 'connectors', 'audit', 'users'];

function showView(name) {
  for (const view of VIEWS) {
    $(`view-${view}`).hidden = view !== name;
  }
  for (const button of document.querySelectorAll('nav button')) {
    button.setAttribute('aria-current', String(button.dataset.view === name));
  }
  if (name === 'audit') loadAudit({ reset: true });
  if (name === 'users') loadUsers();
  if (name === 'clients') loadClients();
  if (name === 'assets') loadAssets();
  if (name === 'import') { loadSync(); loadImportFilter(); }
  if (name === 'connectors') loadConnectors();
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

// --- clients ----------------------------------------------------------------

function statusChip(status) {
  const kind = status === 'active' ? 'ok' : (status === 'inactive' ? 'warn' : '');
  return text('span', status, `chip ${kind}`.trim());
}

async function loadClients() {
  const params = new URLSearchParams();
  const search = $('client-search').value.trim();
  const status = $('client-status').value;
  const topLevel = $('client-toplevel').value;
  if (search) params.set('search', search);
  if (status) params.set('status', status);
  if (topLevel) params.set('topLevelId', topLevel);
  if (status === 'archived') params.set('includeArchived', 'true');

  let result;
  try {
    result = await api(`/api/clients?${params.toString()}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const counts = $('client-counts');
  counts.replaceChildren(
    text('span', `${result.counts.active} active`, 'chip ok'),
    text('span', `${result.counts.inactive} inactive`, 'chip warn'),
    text('span', `${result.counts.archived} archived`, 'chip'),
    text('span', `${result.siteCounts.total} sites`, 'chip'),
  );

  const select = $('client-toplevel');
  if (select.options.length <= 1 && result.topLevels.length > 0) {
    for (const tl of result.topLevels) {
      const option = document.createElement('option');
      option.value = tl.topLevelId;
      option.textContent = `${tl.topLevelName} (${tl.n})`;
      select.append(option);
    }
    select.value = topLevel;
  }

  const body = $('client-rows');
  body.replaceChildren();
  for (const client of result.clients) {
    const tr = document.createElement('tr');
    tr.append(text('td', client.name));
    tr.append(text('td', client.topLevelName ?? '', 'muted'));
    // 0 sites and sites never imported are different facts.
    tr.append(text('td', client.siteCount > 0 ? String(client.siteCount) : 'none', client.siteCount > 0 ? 'mono' : 'mono muted'));
    tr.append(text('td', client.assetCount > 0 ? String(client.assetCount) : 'none', client.assetCount > 0 ? 'mono' : 'mono muted'));
    const statusCell = document.createElement('td');
    statusCell.append(statusChip(client.status));
    tr.append(statusCell);
    // Never synced and synced long ago are different facts, and a stale page
    // that looks fresh is worse than no page at all.
    tr.append(text('td', when(client.lastSyncedAt) ?? 'never synced', 'when muted'));
    tr.append(text('td', client.haloId ? `Halo ${client.haloId}` : 'hand entered', 'mono muted'));

    const actions = document.createElement('td');
    if (state.user.role === 'admin') {
      if (client.status === 'archived') {
        const restore = document.createElement('button');
        restore.className = 'small';
        restore.textContent = 'Unarchive';
        restore.addEventListener('click', () => clientAction(client, 'unarchive'));
        actions.append(restore);
      } else {
        const archive = document.createElement('button');
        archive.className = 'small';
        archive.textContent = 'Archive';
        archive.addEventListener('click', () => clientAction(client, 'archive'));
        actions.append(archive);
      }
    }
    tr.append(actions);
    body.append(tr);
  }

  const empty = $('clients-empty');
  if (result.clients.length === 0) {
    if (result.counts.total === 0) {
      emptyState(empty, 'No clients imported yet',
        'Nothing has been pulled from Halo. Run a preview on the Import screen.');
    } else {
      emptyState(empty, 'No clients match', 'That is a filter with no matches, not an empty list.');
    }
  } else {
    empty.hidden = true;
  }
}

async function clientAction(client, action) {
  try {
    await api(`/api/clients/${client.id}/${action}`, {
      method: 'POST',
      body: { version: client.version },
    });
    toast(action === 'archive' ? 'Archived' : 'Unarchived');
    loadClients();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

$('client-apply-filters').addEventListener('click', () => loadClients());
$('client-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadClients(); });
$('client-status').addEventListener('change', () => loadClients());
$('client-toplevel').addEventListener('change', () => loadClients());

// --- import -----------------------------------------------------------------

async function loadImportFilter() {
  let current;
  try {
    current = await api('/api/clients/import/filter');
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }
  state.filterVersion = current.version;

  const chip = $('import-filter-state');
  chip.textContent = current.isDefault ? 'never saved, using the default' : 'saved';
  chip.className = current.isDefault ? 'chip warn' : 'chip ok';

  $('filter-include-inactive').checked = current.filter.includeInactive;
  $('filter-exclude-accounts').checked = current.filter.excludeAccountsOnly;

  $('filter-include-stopped').checked = current.filter.includeStopped;

  const list = $('toplevel-list');
  let options;
  try {
    options = await api('/api/clients/import/options');
  } catch (err) {
    list.replaceChildren(text('div', err.payload?.needsConnector || err.status === 503
      ? 'Halo is not connected yet, so the filter options cannot be listed. Add it on the Integrations screen.'
      : `Could not read the filter options from Halo: ${err.message}`, 'notice warn'));
    return;
  }

  renderFilterOptions(options, current.filter);
}

// One renderer for all three lists, used both on load and after a preview,
// so the counts shown are always from the same sweep as the plan.
function renderFilterOptions(options, filter) {
  const draw = (hostId, rows, chosen, kind, emptyMeansAny) => {
    const host = $(hostId);
    host.replaceChildren();
    if (rows.length === 0) {
      // Absent is not empty: say Halo returned nothing rather than drawing
      // an empty box that reads as "no options exist".
      host.append(text('p', 'Halo returned no options for this.', 'muted hint'));
      return;
    }
    for (const row of rows) {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = row.id;
      box.checked = chosen.includes(row.id);
      box.dataset[kind] = 'true';
      box.addEventListener('change', updateAnyChips);
      const count = row.clientCount === null || row.clientCount === undefined
        ? `id ${row.id}`
        : `id ${row.id}, ${row.clientCount} clients`;
      label.append(box, text('span', `${row.name || 'unnamed'} `), text('span', count, 'count'));
      host.append(label);
    }
    if (emptyMeansAny) host.dataset.emptyMeansAny = 'true';
  };

  if (options.source === 'clients') {
    $('toplevel-list').replaceChildren();
  }
  draw('toplevel-list', options.topLevels ?? [], filter.topLevelIds, 'toplevel', false);
  if (options.source === 'clients') {
    $('toplevel-list').prepend(text('p',
      'Read from the client records, because this Halo application cannot see the top level list. Only top levels with at least one client appear.',
      'muted hint'));
  }
  draw('customertype-list', options.customerTypes ?? [], filter.customerTypeIds, 'customertype', true);
  draw('relationship-list', options.relationships ?? [], filter.relationshipIds, 'relationship', true);
  updateAnyChips();
}

// Empty means any, which is easy to misread as "nothing", so the chip says
// which it is at a glance.
function updateAnyChips() {
  const count = (kind) => document.querySelectorAll(`[data-${kind}]:checked`).length;
  const set = (id, n) => {
    const chip = $(id);
    chip.textContent = n === 0 ? 'any' : `${n} chosen`;
    chip.className = n === 0 ? 'chip' : 'chip ok';
  };
  set('type-any-chip', count('customertype'));
  set('rel-any-chip', count('relationship'));
}

function readFilterFromScreen() {
  const ticked = (kind) => [...document.querySelectorAll(`[data-${kind}]`)]
    .filter((box) => box.checked)
    .map((box) => Number.parseInt(box.value, 10));
  return {
    topLevelIds: ticked('toplevel'),
    customerTypeIds: ticked('customertype'),
    relationshipIds: ticked('relationship'),
    includeInactive: $('filter-include-inactive').checked,
    includeStopped: $('filter-include-stopped').checked,
    excludeAccountsOnly: $('filter-exclude-accounts').checked,
  };
}

$('filter-save').addEventListener('click', async () => {
  try {
    const saved = await api('/api/clients/import/filter', {
      method: 'PUT',
      body: { filter: readFilterFromScreen(), version: state.filterVersion },
    });
    state.filterVersion = saved.version;
    const chip = $('import-filter-state');
    chip.textContent = 'saved';
    chip.className = 'chip ok';
    toast('Filter saved');
  } catch (err) {
    toast(err.message, 'bad');
  }
});

function stat(n, label, kind = '') {
  const el = document.createElement('div');
  el.className = `stat ${kind}`.trim();
  el.append(text('span', String(n), 'n'), text('span', label, 'k'));
  return el;
}

function renderPreview(plan) {
  $('preview-results').hidden = false;

  // The counts on the filter lists come from the sweep that produced this
  // plan, so the two can never disagree.
  if (plan.topLevels) renderFilterOptions(plan, plan.filter);

  $('preview-counts').replaceChildren(
    stat(plan.haloTotal, 'clients in Halo'),
    stat(plan.counts.create, 'to create', 'good'),
    stat(plan.counts.update, 'to update', 'good'),
    stat(plan.counts.unchanged, 'unchanged'),
    stat(plan.counts.excluded, 'left out'),
    stat(plan.counts.missing, 'here, not in Halo', plan.counts.missing > 0 ? 'warn' : ''),
    stat(plan.counts.blocked, 'archived, skipped', plan.counts.blocked > 0 ? 'warn' : ''),
  );

  // Sites come in with their clients. A run that reports only clients hides
  // half of what it did.
  const sites = plan.sites;
  if (sites) {
    $('preview-site-counts').replaceChildren(
      stat(sites.haloTotal, 'sites in Halo'),
      stat(sites.counts.create, 'to create', 'good'),
      stat(sites.counts.update, 'to update', 'good'),
      stat(sites.counts.unchanged, 'unchanged'),
      stat(sites.counts.excluded, 'not their client'),
      stat(sites.detail.fetched, 'with address', sites.detail.failed > 0 ? 'warn' : ''),
    );
    const notes = $('preview-site-notes');
    notes.replaceChildren();
    if (sites.fetchError) {
      notes.append(text('div', `Sites could not be read from Halo: ${sites.fetchError}`, 'notice bad'));
    }
    if (sites.detail.failed > 0) {
      notes.append(text('div',
        `${sites.detail.failed} of ${sites.detail.needed} sites would not load their detail, so those keep whatever address and links they already have.`,
        'notice warn'));
    }
    const body = $('preview-sites');
    body.replaceChildren();
    for (const row of sites.create) {
      const tr = document.createElement('tr');
      tr.append(text('td', row.name));
      tr.append(text('td', row.clientName, 'muted'));
      // Absent is not empty: no address fetched is not the same as a site
      // that has none recorded in Halo.
      tr.append(text('td', row.address ?? 'no address in Halo', row.address ? '' : 'muted'));
      tr.append(text('td', row.ninjaId ? 'linked' : 'not linked', row.ninjaId ? 'mono' : 'mono muted'));
      body.append(tr);
    }
    if (sites.truncated.create) {
      const tr = document.createElement('tr');
      const td = text('td', `Showing the first ${plan.sampleSize} of ${sites.counts.create}.`, 'muted');
      td.colSpan = 4;
      tr.append(td);
      body.append(tr);
    }
    $('preview-sites-card').hidden = sites.counts.create === 0;
  }

  // Say plainly what Apply will not touch, so a run that reports only
  // creates and updates does not read as though these were handled.
  const warnings = $('preview-warnings');
  warnings.replaceChildren();
  for (const row of plan.missing) {
    warnings.append(text('div',
      `${row.name} is in VersionFour but not in the filtered Halo set. Apply will not change or remove it.`,
      'notice warn'));
  }
  for (const row of plan.blocked) {
    warnings.append(text('div',
      `${row.name} is archived here but still in Halo. Apply will leave it archived.`,
      'notice warn'));
  }

  const createBody = $('preview-create');
  createBody.replaceChildren();
  for (const row of plan.create) {
    const tr = document.createElement('tr');
    tr.append(text('td', row.name));
    tr.append(text('td', row.topLevelName ?? '', 'muted'));
    const cell = document.createElement('td');
    cell.append(statusChip(row.status));
    tr.append(cell);
    createBody.append(tr);
  }
  if (plan.truncated.create) {
    const tr = document.createElement('tr');
    const td = text('td', `Showing the first ${plan.sampleSize} of ${plan.counts.create}.`, 'muted');
    td.colSpan = 3;
    tr.append(td);
    createBody.append(tr);
  }
  $('preview-create-card').hidden = plan.counts.create === 0;

  const updateBody = $('preview-update');
  updateBody.replaceChildren();
  for (const row of plan.update) {
    const tr = document.createElement('tr');
    tr.append(text('td', row.name));
    const cell = document.createElement('td');
    for (const change of row.changes) {
      const line = document.createElement('span');
      line.className = 'change';
      const field = document.createElement('b');
      field.textContent = change.field;
      line.append(field, text('span', `: ${change.before ?? 'none'} to ${change.after ?? 'none'}`));
      cell.append(line);
    }
    tr.append(cell);
    updateBody.append(tr);
  }
  $('preview-update-card').hidden = plan.counts.update === 0;

  const excludedBody = $('preview-excluded');
  excludedBody.replaceChildren();
  for (const row of plan.excludedSummary) {
    const tr = document.createElement('tr');
    tr.append(text('td', row.reason), text('td', String(row.count), 'mono'));
    excludedBody.append(tr);
  }
  $('preview-excluded-card').hidden = plan.counts.excluded === 0;
}

$('import-preview').addEventListener('click', async (event) => {
  const button = event.target;
  button.disabled = true;
  button.textContent = 'Asking Halo...';
  const notice = $('preview-notice');
  notice.hidden = true;
  try {
    const plan = await api('/api/clients/import/preview', {
      method: 'POST',
      body: { filter: readFilterFromScreen() },
    });
    renderPreview(plan);
  } catch (err) {
    $('preview-results').hidden = true;
    notice.textContent = err.payload?.needsConnector
      ? 'Halo is not connected yet. Set it up on the Connectors screen first.'
      : err.message;
    notice.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = 'Preview the import';
  }
});

$('import-apply').addEventListener('click', async (event) => {
  const button = event.target;
  button.disabled = true;
  button.textContent = 'Applying...';
  try {
    // The server re-fetches and re-plans. What comes back is what it did,
    // not what the preview predicted.
    const result = await api('/api/clients/import/apply', {
      method: 'POST',
      body: { filter: readFilterFromScreen() },
    });
    renderPreview(result);
    toast(`Created ${result.applied.created}, updated ${result.applied.updated}`);
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    button.disabled = false;
    button.textContent = 'Apply this import';
  }
});

// --- assets and the type map ------------------------------------------------

async function loadAssets() {
  let summary;
  try {
    summary = await api('/api/assets/summary');
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  $('asset-counts').replaceChildren(
    text('span', `${summary.counts.active} active`, 'chip ok'),
    text('span', `${summary.counts.inactive} inactive`, 'chip warn'),
    text('span', `${summary.counts.archived} archived`, 'chip'),
  );

  const body = $('asset-type-rows');
  body.replaceChildren();
  for (const row of summary.byType) {
    const tr = document.createElement('tr');
    // A null type name is not a type called nothing. It is an asset nobody
    // has mapped yet, and it has to read that way.
    tr.append(text('td', row.typeName ?? 'not mapped yet', row.typeName ? '' : 'muted'));
    tr.append(text('td', row.kind ?? '', 'muted'));
    tr.append(text('td', String(row.n), 'mono'));
    body.append(tr);
  }

  const empty = $('assets-empty');
  if (summary.counts.total === 0) {
    emptyState(empty, 'No assets imported yet',
      'Nothing has been pulled from Halo. Preview the asset import below.');
  } else {
    empty.hidden = true;
  }

  if (state.user.role === 'admin') await loadTypeMap();
}

async function loadTypeMap() {
  $('asset-map-card').hidden = false;
  let result;
  try {
    result = await api('/api/assets/mappings');
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }
  state.assetTypes = result.types;

  const chip = $('map-state');
  // Settled is not the same as mapped: some types were deliberately left out.
  chip.textContent = result.summary.settled ? 'all decided' : `${result.summary.unmapped} to decide`;
  chip.className = result.summary.settled ? 'chip ok' : 'chip warn';

  $('map-summary').replaceChildren(
    stat(result.summary.types, 'Halo types'),
    stat(result.summary.mapped, 'mapped', 'good'),
    stat(result.summary.unmapped, 'to decide', result.summary.unmapped > 0 ? 'warn' : ''),
    stat(result.summary.excluded, 'excluded'),
    // The number that matters: not how many types, but how many assets sit
    // behind them with no type.
    stat(result.summary.assetsUnmapped, 'assets without a type',
      result.summary.assetsUnmapped > 0 ? 'warn' : ''),
    stat(result.summary.suggestionsWaiting, 'suggested, unconfirmed'),
  );

  // Still a person confirming: the list and every reason are on screen
  // before this is pressed.
  const accept = $('accept-suggestions');
  accept.hidden = result.summary.suggestionsWaiting === 0;
  accept.textContent = `Accept all ${result.summary.suggestionsWaiting} suggestions`;

  $('map-table-card').hidden = result.mappings.length === 0;
  const body = $('map-rows');
  body.replaceChildren();

  for (const row of result.mappings) {
    const tr = document.createElement('tr');
    tr.append(text('td', row.sourceName, 'mono'));
    tr.append(text('td', String(row.assetCount), 'mono muted'));

    const choice = document.createElement('td');
    const select = document.createElement('select');
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'not mapped';
    select.append(none);
    for (const type of result.types) {
      const option = document.createElement('option');
      option.value = type.id;
      option.textContent = `${type.name} (${type.kind})`;
      option.selected = type.key === row.mappedTypeKey;
      select.append(option);
    }
    select.addEventListener('change', async () => {
      select.disabled = true;
      try {
        const saved = await api(`/api/assets/mappings/${encodeURIComponent(row.sourceId)}`, {
          method: 'PUT',
          body: { assetTypeId: select.value === '' ? null : select.value },
        });
        toast(saved.assetsRetyped > 0
          ? `Saved, ${saved.assetsRetyped} assets retyped`
          : 'Saved');
        loadAssets();
      } catch (err) {
        toast(err.message, 'bad');
        select.disabled = false;
      }
    });
    choice.append(select);
    tr.append(choice);

    // A suggestion is a prompt with its reasoning shown, never an answer.
    const suggestion = document.createElement('td');
    if (row.excluded) {
      // A decision, not an absence of one, so it reads as settled.
      suggestion.append(text('span', 'excluded', 'chip'));
      if (row.excludedReason) suggestion.append(text('span', row.excludedReason, 'change muted'));
      const undo = document.createElement('button');
      undo.className = 'small';
      undo.textContent = 'Put back';
      undo.addEventListener('click', () => excludeType(row, { undo: true }));
      suggestion.append(undo);
      select.disabled = true;
    } else if (row.confirmed) {
      suggestion.append(text('span', 'confirmed', 'chip ok'));
    } else if (row.suggestedTypeName) {
      const accept = document.createElement('button');
      accept.className = 'small';
      accept.textContent = `Use ${row.suggestedTypeName}`;
      accept.addEventListener('click', async () => {
        accept.disabled = true;
        const type = result.types.find((t) => t.key === row.suggestedTypeKey);
        try {
          const saved = await api(`/api/assets/mappings/${encodeURIComponent(row.sourceId)}`, {
            method: 'PUT',
            body: { assetTypeId: type.id },
          });
          toast(`Mapped, ${saved.assetsRetyped} assets retyped`);
          loadAssets();
        } catch (err) {
          toast(err.message, 'bad');
          accept.disabled = false;
        }
      });
      suggestion.append(accept);
      suggestion.append(text('span', row.suggestionReason, 'change muted'));
    } else {
      // Choosing not to guess must not read as the rules failing.
      suggestion.append(text('span',
        row.deliberatelyUnsuggested ? 'no suggestion on purpose' : 'no suggestion',
        'muted'));
      suggestion.append(text('span', row.suggestionReason, 'change muted'));
    }

    // Available on anything not already settled: some types are things
    // Lindentech will delete in Halo and never wants to see again.
    if (!row.excluded && !row.mappedTypeKey) {
      const skip = document.createElement('button');
      skip.className = 'small';
      skip.textContent = 'Exclude';
      skip.addEventListener('click', () => excludeType(row, { undo: false }));
      suggestion.append(skip);
    }

    tr.append(suggestion);
    body.append(tr);
  }
}

async function excludeType(row, { undo }) {
  const reason = undo ? null : (prompt(
    `Why is "${row.sourceName}" excluded? This is kept with the decision.`,
    'not something VersionFour documents',
  ));
  // Cancelling the prompt is cancelling the exclusion.
  if (!undo && reason === null) return;
  try {
    const result = await api(`/api/assets/mappings/${encodeURIComponent(row.sourceId)}/exclude`, {
      method: 'PUT',
      body: { undo, reason },
    });
    toast(undo
      ? `${row.sourceName} is back on the list`
      : `${row.sourceName} excluded, ${result.assetsMarked} assets marked`);
    loadAssets();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function runAssetImport(apply) {
  const button = apply ? $('asset-apply') : $('asset-preview');
  const label = button.textContent;
  button.disabled = true;
  button.textContent = apply ? 'Applying...' : 'Asking Halo...';
  const notice = $('asset-notice');
  notice.hidden = true;
  try {
    const result = await api(`/api/assets/import/${apply ? 'apply' : 'preview'}`, { method: 'POST' });
    const bits = [
      `${result.counts.create} to create`,
      `${result.counts.update} to update`,
      `${result.counts.assetsWithoutType} with no type yet`,
    ];
    if (apply) {
      toast(`Created ${result.applied.created}, updated ${result.applied.updated}`);
    } else {
      $('asset-apply').hidden = false;
      notice.className = 'notice';
      notice.textContent = `Swept ${result.clientsSwept} clients, ${result.haloTotal} assets: ${bits.join(', ')}.`;
      notice.hidden = false;
    }
    if (result.clientsFailed > 0) {
      notice.className = 'notice warn';
      notice.textContent = `${result.clientsFailed} clients would not load their assets. Those keep whatever is already here.`;
      notice.hidden = false;
    }
    loadAssets();
  } catch (err) {
    notice.className = 'notice bad';
    notice.textContent = err.payload?.needsConnector
      ? 'Halo is not connected yet. Add it on the Integrations screen first.'
      : err.message;
    notice.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

$('accept-suggestions').addEventListener('click', async (event) => {
  const button = event.target;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Confirming...';
  try {
    const result = await api('/api/assets/mappings/accept-suggestions', { method: 'POST' });
    const parts = [`Confirmed ${result.confirmed} types`, `${result.assetsRetyped} assets retyped`];
    // The ones with no suggestion are still waiting, and saying so stops
    // this reading as "all done".
    if (result.leftAlone > 0) parts.push(`${result.leftAlone} still need a decision`);
    toast(parts.join(', '));
    loadAssets();
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
});

$('asset-preview').addEventListener('click', () => runAssetImport(false));
$('asset-apply').addEventListener('click', () => runAssetImport(true));

// --- schedule and run history -----------------------------------------------

async function loadSync() {
  let result;
  try {
    result = await api('/api/sync');
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }
  state.scheduleVersion = result.version;

  const chip = $('schedule-state');
  if (!result.schedule.enabled) {
    chip.textContent = 'off';
    chip.className = 'chip warn';
  } else {
    chip.textContent = result.isDefault ? 'on, never saved' : 'on';
    chip.className = 'chip ok';
  }
  $('schedule-next').textContent = result.nextRun;
  $('schedule-enabled').checked = result.schedule.enabled;
  $('schedule-tz').textContent = `Times are ${result.schedule.timezone}.`;

  const hours = $('schedule-hour');
  if (hours.options.length === 0) {
    for (let h = 0; h < 24; h += 1) {
      const option = document.createElement('option');
      option.value = String(h);
      option.textContent = `${String(h).padStart(2, '0')}:00`;
      hours.append(option);
    }
  }
  hours.value = String(result.schedule.hour);

  $('sync-run-now').disabled = result.running;
  $('sync-run-now').textContent = result.running ? 'A sync is running' : 'Run now';

  const body = $('sync-runs');
  body.replaceChildren();
  for (const run of result.runs) {
    const tr = document.createElement('tr');
    tr.append(text('td', run.trigger === 'schedule' ? `scheduled ${run.runDate}` : 'manual'));
    tr.append(text('td', when(run.startedAt) ?? '', 'when'));

    const outcome = document.createElement('td');
    const kind = run.outcome === 'ok' ? 'ok' : (run.outcome === 'running' ? '' : 'bad');
    outcome.append(text('span', run.outcome, `chip ${kind}`.trim()));
    tr.append(outcome);

    // A failed run says why. That row is the only witness at 3am.
    const d = run.detail ?? {};
    const summary = run.error
      ? run.error
      : (run.outcome === 'running'
        ? 'in progress'
        : `${d.clientsCreated ?? 0} clients created, ${d.clientsUpdated ?? 0} updated, ${d.sitesCreated ?? 0} sites created`);
    tr.append(text('td', summary, run.error ? 'mono' : 'mono muted'));
    body.append(tr);
  }

  const empty = $('sync-runs-empty');
  if (result.runs.length === 0) {
    emptyState(empty, 'Nothing has run yet',
      'Every run is recorded here, including the ones that fail.');
  } else {
    empty.hidden = true;
  }
}

$('schedule-save').addEventListener('click', async () => {
  try {
    const saved = await api('/api/sync/schedule', {
      method: 'PUT',
      body: {
        schedule: {
          enabled: $('schedule-enabled').checked,
          hour: Number.parseInt($('schedule-hour').value, 10),
        },
        version: state.scheduleVersion,
      },
    });
    state.scheduleVersion = saved.version;
    toast('Schedule saved');
    loadSync();
  } catch (err) {
    toast(err.message, 'bad');
  }
});

$('sync-run-now').addEventListener('click', async (event) => {
  const button = event.target;
  button.disabled = true;
  button.textContent = 'Running...';
  try {
    const result = await api('/api/sync/run', { method: 'POST' });
    toast(result.ok
      ? `${result.detail.clientsCreated} clients created, ${result.detail.sitesCreated} sites created`
      : `Run failed: ${result.error}`, result.ok ? '' : 'bad');
  } catch (err) {
    toast(err.payload?.error ?? err.message, 'bad');
  } finally {
    button.disabled = false;
    button.textContent = 'Run now';
    loadSync();
    loadClients();
  }
});

// --- connectors -------------------------------------------------------------

function integrationForm(entry, saved) {
  const form = document.createElement('form');

  for (const field of entry.fields) {
    form.append(text('label', field.label + (field.req ? '' : ' (optional)')));
    const input = document.createElement('input');
    input.type = field.secret ? 'password' : 'text';
    input.dataset.key = field.key;
    input.placeholder = field.placeholder ?? '';
    input.autocomplete = 'off';
    // A secret comes back masked, and blank means keep what is stored, so
    // nobody retypes one to change the field next to it.
    const value = saved?.config?.[field.key] ?? '';
    input.value = field.secret ? '' : value;
    if (field.secret && value) input.placeholder = 'stored, leave blank to keep it';
    form.append(input);
    if (field.help) form.append(text('p', field.help, 'muted hint'));
  }

  const bar = document.createElement('div');
  bar.className = 'toolbar';

  const save = document.createElement('button');
  save.className = 'primary';
  save.type = 'submit';
  save.textContent = saved ? 'Save changes' : 'Connect';
  bar.append(save);

  if (saved) {
    const test = document.createElement('button');
    test.className = 'small';
    test.type = 'button';
    test.textContent = 'Test connection';
    test.addEventListener('click', async () => {
      test.disabled = true;
      test.textContent = 'Testing...';
      try {
        const r = await api(`/api/connectors/${entry.provider}/test`, { method: 'POST' });
        toast(r.detail ?? 'Connected');
      } catch (err) {
        toast(err.payload?.error ?? err.message, 'bad');
      } finally {
        test.disabled = false;
        test.textContent = 'Test connection';
        loadConnectors();
      }
    });
    bar.append(test);
  }
  form.append(bar);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    const config = {};
    for (const input of form.querySelectorAll('[data-key]')) {
      if (input.value === '') continue;
      config[input.dataset.key] = input.value;
    }
    try {
      await api(`/api/connectors/${entry.provider}`, {
        method: 'PUT',
        body: { config, version: saved?.version ?? null },
      });
      toast('Saved');
      closeModal();
      loadConnectors();
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      save.disabled = false;
    }
  });

  return form;
}

async function loadConnectors() {
  let result;
  try {
    result = await api('/api/connectors');
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const host = $('connector-cards');
  host.replaceChildren();

  for (const entry of result.catalogue) {
    const saved = result.saved.find((s) => s.provider === entry.provider) ?? null;

    const card = document.createElement('div');
    card.className = `app-card${entry.available ? '' : ' soon'}`;

    const head = document.createElement('div');
    head.className = 'app-head';
    head.append(text('span', entry.label, 'app-name'));
    if (!entry.available) {
      head.append(text('span', entry.phase ?? 'planned', 'chip'));
    } else if (saved) {
      head.append(text('span', 'connected', 'chip ok'));
    }
    card.append(head);
    card.append(text('span', entry.category ?? '', 'app-cat'));
    card.append(text('p', entry.blurb, 'app-blurb'));

    // What it is allowed to read, stated on the card rather than buried.
    const scopes = document.createElement('div');
    scopes.className = 'scopes';
    for (const scope of entry.scopes ?? []) scopes.append(text('span', scope, 'chip'));
    card.append(scopes);

    // Absent is not empty: never tested and tested-and-fine must not read
    // the same.
    if (entry.available) {
      if (!saved) {
        card.append(text('div', 'Not connected.', 'app-state'));
      } else if (saved.lastTestedAt) {
        const ok = saved.lastTestOk;
        card.append(text('div',
          `${ok ? 'Connected' : 'Last attempt failed'} ${when(saved.lastTestedAt)}${saved.lastTestDetail ? ` and ${saved.lastTestDetail}` : ''}`,
          `app-state ${ok ? 'ok' : 'bad'}`));
      } else {
        card.append(text('div', 'Saved, never tested from here.', 'app-state'));
      }
    }

    const actions = document.createElement('div');
    actions.className = 'app-actions';
    const button = document.createElement('button');
    // Only the one thing you can actually do looks like the primary action.
    button.className = entry.available && !saved ? 'small primary' : 'small';
    button.type = 'button';
    button.textContent = entry.available ? (saved ? 'Configure' : 'Add') : 'Not built yet';
    button.disabled = !entry.available;
    button.addEventListener('click', () => {
      openModal(`${saved ? 'Configure' : 'Add'} ${entry.label}`, integrationForm(entry, saved));
    });
    actions.append(button);
    card.append(actions);

    host.append(card);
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
