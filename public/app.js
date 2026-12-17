// VersionFour single page app. Vanilla, no framework, no build step.
//
// Nothing here is a permission. The nav, the screens behind it and every
// control on them are drawn from what the account holds, as a courtesy
// so that nobody is offered a door that is locked. The server refuses
// the request regardless, and answers 404 rather than 403.

// The markup documents are written in. Its own file because it is the
// one piece of this app with a specification, and because test/ reads
// the same file the browser does rather than a copy of it.
import { icon } from './icons.js';
import { applyMark, renderMarkdown } from './markdown.js';
// The rules for finding one document among a hundred. Pure, and in
// public/ so the browser and test/ read the same file.
import {
  findDocuments,
  tallyDocuments,
  groupByDomain,
  sortDocuments,
  defaultDirection,
  searchHit,
  extractAround,
  FLAGS,
  SORTS,
} from './finding.js';
import { typedValues } from './fieldOrigin.js';
import { worklist as planWorklist, summarise as summarisePlanWork } from './planWork.js';
import {
  filterSystems, filtering as systemsFiltering, groupByType as groupSystemsByType,
  summarise as summariseSystems, tallySystems,
} from './systemList.js';

const $ = (id) => document.getElementById(id);

const state = {
  user: null,
  challengeId: null,
  auditCursor: null,
  filterVersion: null,
  scheduleVersion: null,
  assetTypes: [],
  // The levels this tenant has. Null rather than a list, because until
  // the People screen has been opened we have not asked, and a picker
  // falling back to the two built in levels is a different thing from a
  // tenant that only has two.
  accessLevels: null,
  // Null rather than an empty list, so "not fetched" and "this tenant
  // has none" are different states. See ensureSections.
  clientSections: null,
  sectionGroups: [],
  currentTemplate: null,
  currentProcess: null,
  currentRun: null,
  // The RACI register and what the reader has narrowed it to. Here rather
  // than beside its own screen, because start() runs before that part of
  // the file does and a deep link to #/raci would find it undefined.
  register: {
    data: null,
    filters: {
      mine: false, who: '', subjectType: '', kind: '',
      gapsOnly: false, unnamedOnly: false, q: '', clients: false,
    },
  },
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
// `wide` is for the dialogs that are a screen rather than a question: a
// standard, a security record. At 520px those read as a column of fragments.
// `full` is for the ones that are a workbench rather than a screen: the plan
// inclusion is a row per plan, two bodies of text being edited, who is
// accountable and which systems it happens in, all in one sitting.
function openModal(title, body, { wide = false, full = false } = {}) {
  $('modal-title').textContent = title;
  $('modal-body').replaceChildren(body);
  const modal = document.querySelector('.modal');
  // full implies wide's two columns where there is room, and then some.
  modal.classList.toggle('wide', wide || full);
  modal.classList.toggle('full', full);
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

// Where you were when the sign in screen took over.
//
// The hash never reaches the server, so it cannot ride the OIDC round
// trip in the next parameter the way a path can. It waits here in the
// tab instead, which is exactly as long as that round trip takes.
const RETURN_KEY = 'v4.returnTo';
const RETURN_GOOD_FOR = 10 * 60 * 1000;

function rememberWhereYouWere() {
  if (!location.hash || location.hash === '#/') return;
  try {
    sessionStorage.setItem(RETURN_KEY, JSON.stringify({ hash: location.hash, at: Date.now() }));
  } catch {
    // Storage turned off is a worse landing, not a failed sign in.
  }
}

function takeWhereYouWere() {
  let saved = null;
  try {
    saved = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    return null;
  }
  if (!saved) return null;
  try {
    const { hash, at } = JSON.parse(saved);
    // Old means somebody signed in, worked, and has come back to the
    // front door on purpose. Throwing them somewhere else then is
    // worse than landing on the overview.
    if (!hash || !at || Date.now() - at > RETURN_GOOD_FOR) return null;
    return hash;
  } catch {
    return null;
  }
}

function showSignIn(info) {
  rememberWhereYouWere();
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

// 'client' and 'search' have no nav button. They are reached by opening a
// client or by searching, which is why they are in this list and not in the
// header.
const VIEWS = ['overview', 'clients', 'client', 'self', 'knowledge', 'search', 'processes', 'standards', 'plans', 'onboarding', 'raci', 'assets', 'admin', 'import', 'connectors', 'audit', 'users'];

// --- where you are, in the address bar --------------------------------------
//
// Refreshing used to put you back on the overview wherever you were,
// which on a screen you are working through is the whole screen lost.
//
// The hash records it. Four shapes, and that is all:
//
//   #/clients
//   #/clients/<id>/security
//   #/clients/<id>/sites/<siteId>
//   #/admin/integrations
//   #/admin/integrations/huntress/mapping
//
// pushState, so back and forward mean what they mean everywhere else.
//
// This used to be replaceState, on the grounds that a history entry
// the back button could not honour was worse than no history at all.
// The trouble is that a single page application which writes no
// history has not opted out of the back button: it has handed it to
// whatever came before, which after an Entra sign in is the Microsoft
// sign in page. Glyn, 03/12/2026: "select the back in a browser
// forces you to sign in and takes you to overview page when you do."
//
// So the entries go in and popstate honours them, below.

// Going back is still arriving somewhere, and the screen that draws
// itself on arrival calls setRoute on the way. Those calls must not
// write further entries or the back button would spend them one per
// press and never leave the page.
let restoring = 0;

function setRoute(...parts) {
  const path = parts.filter(Boolean).map(encodeURIComponent).join('/');
  const next = path ? `#/${path}` : location.pathname;
  if (location.hash === next) return;
  if (!path && !location.hash) return;
  try {
    if (restoring) history.replaceState(null, '', next);
    else history.pushState(null, '', next);
  } catch {
    // A browser that will not let us is a browser that still works.
  }
}

// The same address setRoute would write, as a string you can put on a
// link.
function routeHref(...parts) {
  const path = parts.filter(Boolean).map(encodeURIComponent).join('/');
  return path ? `#/${path}` : '#/';
}

// Anything you can open is a link.
//
// Glyn, 27/11/2026: "I want for the whole platform to be able to middle
// click and open in new tab. So, if I want to stay on document page but
// open the admin section in new tab, I should be able to use middle
// click or right click etc."
//
// A div with a click handler cannot do that, and no amount of styling
// makes it. These are real anchors with a real href, so middle click,
// ctrl click, right click and "open link in new tab" are the browser's
// again. The one click we take over is the plain left one, because
// drawing the screen in place beats reloading the whole application.
function openable(element, href, onOpen) {
  element.setAttribute('href', href);
  element.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    // Every other button, and every modifier, is the browser's way of
    // saying "not here", so it gets what it asked for.
    if (event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpen();
  });
  return element;
}

function readRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  if (!raw) return [];
  return raw.split('/').filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
}

// restoreRoute, with the history writing held off while it runs. This
// is what boot and the back button both call; restoreRoute itself is
// left alone so it stays readable as "draw what the address says".
async function followRoute() {
  restoring += 1;
  try {
    await restoreRoute();
  } finally {
    restoring -= 1;
  }
}

// Back and forward. The address bar has already changed by the time
// this runs, so there is nothing to do but draw what it now says.
window.addEventListener('popstate', () => {
  // Before sign in there is nothing to go back through, and drawing
  // the application behind the sign in screen would be worse than
  // doing nothing.
  if (!state.user) return;
  followRoute();
});

// Put the app back where the address bar says it was. Anything it
// cannot make sense of falls through to the overview rather than
// failing: a stale link should land somewhere, not nowhere.
async function restoreRoute() {
  const [first, second, third, fourth] = readRoute();

  // Which screen the address is asking for, decided before anything
  // loads. A deep link into one client or one document is still that
  // screen, and somebody who cannot open it is told once here rather
  // than watching three requests 404 their way to an empty page.
  const asked = first === 'clients' && second ? 'client' : (first || 'overview');
  if (asked in SCREENS && !mayOpen(asked)) {
    showView(asked);
    return;
  }

  if (first === 'clients' && second) {
    try {
      // The fourth part is which site, on the sites section. Nothing
      // else uses one yet, and a part nobody reads is ignored rather
      // than guessed at.
      await openClient(second, third ?? 'overview', fourth ?? null);
    } catch {
      // openClient reports its own failures and returns rather than
      // throwing, so this is belt and braces.
    }
    // Did it actually open. A client that has been deleted, or an id
    // somebody mistyped, must not leave the address bar claiming to be
    // on a client page while the overview is showing: the whole point
    // of the route is that it says where you are.
    if (state.client.id === second) return;
    showView('clients');
    return;
  }

  // One universal document, by its own address.
  if (first === 'knowledge' && second) {
    showView('knowledge', { load: false });
    await openDocument(second, {
      paneId: 'knowledge-pane', back: () => loadKnowledge(),
    });
    // A document that has been deleted, or an id somebody mistyped,
    // must not leave an empty screen behind: openDocument says so and
    // returns, and the list is a better place to land than nothing.
    if (!$('knowledge-pane').querySelector('.doc-sheet')) loadKnowledge();
    return;
  }

  if (first === 'admin') {
    // Set before the section is shown, not after. loadConnectors reads
    // these to decide whether to draw the catalogue or an integration,
    // and it is already running by the time the call returns.
    if (second === 'integrations' && third) {
      state.integrations.open = third;
      if (fourth) {
        // The registrar’s own pages are named in the address like any
        // other tab, so a link to one lands on it rather than on Setup.
        const extra = (EXTRA_TABS[third] ?? []).find(
          (t) => t.key === `registrar:${fourth}` || t.key === `hosting:${fourth}`,
        );
        if (extra && extra.key.startsWith('registrar:')) {
          state.import.view = 'registrar';
          state.registrar.tab = fourth;
        } else if (extra) {
          state.import.view = 'hosting';
          state.hosting.tab = fourth;
        } else if (fourth === 'mapping') {
          state.import.view = 'mapping';
        } else if (fourth === 'connection') {
          // The credentials tab, which is what currentIntegrationTab()
          // falls back to. Said rather than left to fall through, because
          // the fall-through used to set a view of 'import' and an import
          // key of 'connection', which happened to land on the right tab
          // and would have stopped doing so the moment anything read it.
          state.import.view = 'connector';
          state.import.key = third;
        } else {
          state.import.view = 'import';
          state.import.key = fourth;
        }
      }
    }
    showView('admin', { load: false });
    showAdminSection(second && ADMIN_SECTIONS.some((a) => a.key === second) ? second : state.admin.section);
    return;
  }

  if (first && VIEWS.includes(first) && first !== 'client') {
    showView(first);
    return;
  }

  // The leftmost screen this account can open, which for most people is
  // still the overview.
  showView(firstScreen());
}

// `load` is false when the caller is about to draw something specific on
// that screen. The loader would otherwise finish after it and reset the
// screen to its list, which is a race rather than a decision.
function showView(name, { load = true } = {}) {
  // Said rather than redirected quietly. Somebody sent a link to a
  // screen they cannot open needs to know that is what happened, or
  // they spend the afternoon deciding the product is broken.
  if (!mayOpen(name)) {
    toast('That screen is not part of your access', 'bad');
    name = firstScreen();
  }
  for (const view of VIEWS) {
    $(`view-${view}`).hidden = view !== name;
  }
  // The client page and the admin shell write a longer route of their
  // own once they know what they are showing.
  if (name !== 'client' && name !== 'admin') setRoute(name);
  // Only the top bar. The client page and the admin section have side navs
  // of their own, and they mark their own current item.
  for (const link of document.querySelectorAll('header nav a[data-view]')) {
    link.setAttribute('aria-current', String(link.dataset.view === name));
  }
  if (!load) return;
  // The admin sections live inside the admin shell, so showing one of them
  // is the shell's job rather than this function's.
  if (name === 'admin') return showAdminSection(state.admin.section);
  if (name === 'audit') loadAudit({ reset: true });
  if (name === 'users') loadUsers();
  if (name === 'clients') loadClients();
  if (name === 'self') loadSelf();
  if (name === 'knowledge') loadKnowledge();
  if (name === 'assets') loadAssets();
  if (name === 'processes') loadProcesses();
  if (name === 'standards') loadStandards();
  if (name === 'plans') loadPlans();
  if (name === 'onboarding') loadOnboarding();
  if (name === 'raci') loadRaci();
  if (name === 'connectors') loadConnectors();
}

for (const link of document.querySelectorAll('header nav a[data-view]')) {
  openable(link, routeHref(link.dataset.view), () => showView(link.dataset.view));
}

// --- what an account may do here --------------------------------------------
//
// Not to be confused with the roles a person holds, which are a different
// table, a different screen and the thing named on the RACI. Glyn,
// 09/12/2026: "there are roles that relate to what people hold versus the
// versionfour role, which might need to be a different name."
//
// The levels are rows now, not two words in this file, so they arrive
// with the account. ACCESS_LEVELS is kept only as the fallback for a
// screen drawn before /api/auth/me has answered.
const ACCESS_LEVELS = [
  { key: 'admin', name: 'Administrator', blurb: 'Can set this platform up and change anything in it.' },
  { key: 'member', name: 'Member', blurb: 'Can read and write documentation, but not set the platform up.' },
];

function accessLevelName(key) {
  if (key && key === state.user?.accessLevel && state.user?.accessLevelName) {
    return state.user.accessLevelName;
  }
  return state.accessLevels?.find((level) => level.key === key)?.name
    ?? ACCESS_LEVELS.find((level) => level.key === key)?.name
    ?? key ?? 'none';
}

// What this account may do, asked the same way the server asks it.
//
// Glyn, 09/12/2026: "I think we will have other roles that determine
// permissions around what they can add, edit or view or delete in this
// platform."
//
// This draws buttons and nothing else. Every one of them is checked
// again at the route, which answers 404 to somebody who may not: hiding
// is not access control, and this is not pretending to be. It is here so
// that a button somebody is offered is a button that works.
function can(permission) {
  const user = state.user;
  if (!user) return false;
  // The administrator level holds everything, including whatever is
  // added after today, and holds it in code at both ends.
  if (user.accessLevel === 'admin') return true;
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
}

// Is there anything behind the Admin link for this account?
//
// Drawing it for somebody who would find every screen behind it empty
// is worse than not drawing it: they go looking for the thing they
// were told to do and cannot tell whether it is missing or refused.
//
// Read off the admin rail itself rather than guessed at from the shape
// of the permission keys, so a section added to that list is behind
// this link the same day and nobody has to remember both.
//
// ADMIN_SECTIONS is declared far below this. That is fine because
// nothing calls this until the module has finished evaluating, and it
// is better than keeping a second list up here that says the same thing
// less accurately.
function canReachAdmin() {
  if (state.user?.accessLevel === 'admin') return true;
  return ADMIN_SECTIONS.some((section) => can(section.needs));
}

function adminSectionsFor() {
  return ADMIN_SECTIONS.filter((section) => can(section.needs));
}

// What a data-can attribute may say. One permission usually, and more
// than one, space separated, where the thing behind the control reads
// from two places: a client's plan tab needs the plan and the list of
// clients to pick from, and offering it with half of that is offering
// a screen that half works.
//
// All of them, never any of them. A control drawn on the strength of
// one permission out of two is the same broken screen with an extra
// step.
function canAll(spec) {
  if (!spec) return true;
  if (spec === 'the-admin-section') return canReachAdmin();
  return spec.trim().split(/\s+/).every((key) => can(key));
}

// --- which screens an account can open --------------------------------------
//
// Glyn, 17/12/2026: "i would like to just give people access to the plans
// tab and nothing else right now."
//
// A module is not a second idea to build alongside permissions. A module
// is a screen, and a screen belongs to one of the areas the permissions
// already name, so this is the only list that joins the two and there is
// nothing to keep in step with it.
//
// It covers every screen rather than the nav alone. Gating the links and
// leaving the routes open means a pasted URL opens a screen the nav
// would not have drawn, which loads nothing and cannot say why.
//
// Hiding is still not access control. Each of these screens is made of
// routes that answer 404 on their own, and this changes none of that.
// What it stops is somebody being handed a nav full of doors that are
// all locked.
const SCREENS = Object.freeze({
  // Your own account and nothing else, so there is always one screen
  // that works and somebody who holds nothing yet still lands somewhere.
  overview: null,
  self: 'clients:view',
  clients: 'clients:view',
  client: 'clients:view',
  search: 'clients:view',
  knowledge: 'documents:view',
  processes: 'processes:view',
  standards: 'standards:view',
  plans: 'plans:view',
  onboarding: 'onboarding:view',
  raci: 'responsibilities:view',
  assets: 'assets:view',
  import: 'integrations:view',
  connectors: 'integrations:view',
  audit: 'platform:view',
  users: 'people:view',
  admin: 'the-admin-section',
});

function mayOpen(view) {
  if (!(view in SCREENS)) return false;
  // Same reader as every data-can attribute, so a screen and a button
  // cannot come to different answers about the same permission.
  return canAll(SCREENS[view]);
}

// Where somebody lands when the screen they asked for is not theirs.
// Nav order, so it is the leftmost thing they can actually open rather
// than whichever screen happens to be declared first.
const NAV_ORDER = Object.freeze(['overview', 'self', 'clients', 'processes',
  'standards', 'plans', 'onboarding', 'raci', 'knowledge', 'admin']);

function firstScreen() {
  return NAV_ORDER.find(mayOpen) ?? 'overview';
}

// Hide the links, then hide a group with nothing left in it, or its
// separator sits there on its own with a gap where the links were.
function applyNav() {
  for (const link of document.querySelectorAll('header nav a[data-view]')) {
    link.hidden = !mayOpen(link.dataset.view);
  }
  for (const group of document.querySelectorAll('header nav .header-group')) {
    const links = [...group.querySelectorAll('a[data-view]')];
    group.hidden = links.length > 0 && links.every((link) => link.hidden);
  }
  // The one box that reaches into five tables at once. It searches only
  // the kinds of record the account may read, and somebody who may read
  // none of them is not offered it at all.
  $('search-form').hidden = !SEARCHABLE.some((key) => can(key));
}

// The same five the search route checks, said here so the box is not
// drawn for somebody every one of whose results would be refused.
const SEARCHABLE = Object.freeze(['clients:view', 'sites:view', 'assets:view',
  'documents:view', 'networks:view']);

// What this account can open, on the overview, in the nav's own words.
//
// A tester handed one screen has no way of telling a deliberate narrow
// level from a page that failed to load, and the first thing they do
// about it is ask. This is the answer, written down before they ask.
function renderScreensHeld() {
  const held = [...document.querySelectorAll('header nav a[data-view]')]
    .filter((link) => !link.hidden)
    .map((link) => link.textContent);
  const note = $('screens-held-note');
  const list = $('screens-held');
  list.replaceChildren();

  note.textContent = held.length === 0
    ? 'Nothing yet. An administrator sets what an access level can reach.'
    : `${accessLevelName(state.user?.accessLevel)} reaches `
      + `${held.length} of ${document.querySelectorAll('header nav a[data-view]').length} screens.`;

  const chips = document.createElement('div');
  chips.className = 'toolbar';
  for (const name of held) chips.append(text('span', name, 'chip'));
  list.append(chips);

  // Only where something is actually withheld. Telling an administrator
  // that nothing else is open to them would be both untrue and odd.
  const all = document.querySelectorAll('header nav a[data-view]').length;
  if (held.length < all) {
    list.append(text('p',
      'Nothing else in VersionFour is open to this account. That is the '
      + 'access level it is on, not a screen that failed to load. Ask an '
      + 'administrator if you need more.', 'muted small'));
  }
}

// --- our own company --------------------------------------------------------
//
// It is a clients row flagged as self, so the client page draws it with
// no special casing at all. What this screen does is find it, since it
// is in no list by design, and say so honestly when there is not one.

async function loadSelf() {
  const missing = $('self-missing');
  missing.hidden = true;

  let payload;
  try {
    payload = await api('/api/clients/self');
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  if (payload.client) {
    await openClient(payload.client.id);
    return;
  }

  // Absent is not empty. Nobody has created it, which is a different
  // fact from us having nothing documented, and the screen says which.
  $('self-missing-detail').textContent = can('clients:add')
    ? 'Nobody has created our own company yet. It is named after this tenant and can be renamed afterwards.'
    : 'Nobody has created our own company yet. An administrator can set it up.';
  missing.hidden = false;
}

$('self-create').addEventListener('click', async () => {
  const button = $('self-create');
  button.disabled = true;
  try {
    const { client, created } = await api('/api/clients/self', { method: 'POST', body: {} });
    toast(created ? `${client.name} created` : `${client.name} was already there`, 'good');
    await openClient(client.id);
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    button.disabled = false;
  }
});

// --- light and dark ---------------------------------------------------------
//
// theme.js has already applied the saved choice before this ran. All this
// does is draw which one is on and let somebody change it.

function markTheme(choice) {
  for (const button of document.querySelectorAll('#theme-picker button')) {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === choice));
  }
}

if (window.v4Theme) {
  markTheme(window.v4Theme.get());
  for (const button of document.querySelectorAll('#theme-picker button')) {
    button.addEventListener('click', () => {
      markTheme(window.v4Theme.set(button.dataset.themeChoice));
    });
  }
}

function renderAccount(payload) {
  const user = payload.user;
  const rows = [
    ['Name', user.name],
    ['Email', user.email],
    // Access level is what this account may do here. The roles somebody
    // holds are a different fact, kept under Admin, People, and named on
    // the RACI. One screen calling both of them Role was the whole
    // confusion.
    ['Access level', accessLevelName(user.accessLevel)],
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
  if ($('client-team').value) params.set('teamId', $('client-team').value);
  if ($('client-manager').value) params.set('accountManagerId', $('client-manager').value);
  // The server resolves "mine" from the session, so this is only a request
  // to filter, never a claim about who somebody is.
  if ($('client-mine').checked) params.set('mine', 'true');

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

  // Who looks after whom, driven by what is actually set rather than a
  // hardcoded list.
  fillOwnershipFilter($('client-team'), 'Every team', result.ownership?.teams ?? [],
    result.ownership?.noTeam ?? 0, 'with no team');
  fillOwnershipFilter($('client-manager'), 'Every account manager',
    result.ownership?.accountManagers ?? [], result.ownership?.noManager ?? 0, 'with nobody');

  const body = $('client-rows');
  body.replaceChildren();
  for (const client of result.clients) {
    const tr = document.createElement('tr');

    // The whole point of the client page: start from the client, not from a
    // feature.
    //
    // An anchor, because a client has an address and this is the list
    // somebody opens four of at once. Glyn, 27/11/2026: "I want for the
    // whole platform to be able to middle click and open in new tab."
    // This was the one list it was asked about and the one list that
    // still could not do it.
    const nameCell = document.createElement('td');
    const open = text('a', client.name, 'link');
    openable(open, routeHref('clients', client.id), () => openClient(client.id));
    nameCell.append(open);
    tr.append(nameCell);

    // Who looks after them. Unclaimed says so, because an MSP with 65
    // clients and no owner on 60 of them is worth seeing.
    const owner = document.createElement('td');
    if (client.teamName || client.accountManagerName) {
      if (client.teamName) owner.append(text('span', client.teamName, 'chip'));
      if (client.accountManagerName) {
        owner.append(text('div', client.accountManagerName, 'muted'));
      }
      if (client.tamName && client.tamName !== client.accountManagerName) {
        owner.append(text('div', `TAM ${client.tamName}`, 'muted'));
      }
    } else {
      owner.append(text('span', 'nobody', 'muted'));
    }
    if (can('clients:edit')) {
      owner.classList.add('clickable');
      owner.addEventListener('click', () => editClientOwnership(client));
    }
    tr.append(owner);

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
    if (can('clients:delete')) {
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

// --- processes --------------------------------------------------------------

const ORIGIN_LABEL = {
  standard: 'Lindentech standard',
  overridden: 'done differently here',
  extra: 'this client only',
  removed: 'not done here',
};

function show(id, visible) { $(id).hidden = !visible; }

async function loadProcesses() {
  show('process-detail', false);
  show('run-detail', false);
  show('process-list', true);

  const select = $('process-client');
  if (select.options.length <= 1) {
    try {
      const { clients } = await api('/api/clients');
      for (const client of clients) {
        const option = document.createElement('option');
        option.value = client.id;
        option.textContent = client.name;
        select.append(option);
      }
    } catch (err) {
      toast(err.message, 'bad');
    }
  }

  const clientId = select.value;
  $('process-scope').textContent = clientId
    ? select.options[select.selectedIndex].textContent
    : 'Lindentech standard';

  const host = $('process-list');
  host.replaceChildren();
  const empty = $('processes-empty');

  if (!clientId) {
    let result;
    try {
      result = await api('/api/processes/templates');
    } catch (err) {
      toast(err.message, 'bad');
      return;
    }
    for (const t of result.templates) {
      const row = document.createElement('div');
      row.className = 'process-row';
      row.append(text('span', t.name, 'pr-name'));
      row.append(text('span', t.category, 'chip'));
      row.append(text('span', `${t.stepCount} steps`, 'pr-meta'));
      // How many clients follow it, which is the number that says whether
      // editing it matters.
      row.append(text('span', `${t.clientCount} clients follow it`, 'pr-meta'));
      row.append(text('span', t.publishedAt ? 'published' : 'draft',
        t.publishedAt ? 'chip ok' : 'chip warn'));
      row.addEventListener('click', () => openTemplate(t.id));
      host.append(row);
    }
    if (result.templates.length === 0) {
      emptyState(empty, 'No standard processes yet',
        'Create one, and every client can then follow it or diverge from it with a reason.');
    } else {
      empty.hidden = true;
    }
    return;
  }

  let result;
  try {
    result = await api(`/api/processes/clients/${clientId}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  for (const p of result.processes) {
    const row = document.createElement('div');
    row.className = 'process-row';
    row.append(text('span', p.displayName, 'pr-name'));
    row.append(text('span', p.clientOnly ? 'client only' : p.category, 'chip'));
    row.append(text('span', `${p.stepCount} steps`, 'pr-meta'));
    // The one-line answer to "does this client do it our way?".
    row.append(text('span', p.divergenceText,
      p.divergence.identical ? 'chip ok' : 'chip warn'));
    row.addEventListener('click', () => openClientProcess(p.id));
    host.append(row);
  }

  if (result.processes.length === 0) {
    emptyState(empty, 'This client follows nothing yet',
      'Nobody has given them a process. Adopting a standard one gives them every step without copying anything.');
  } else {
    empty.hidden = true;
  }
}

function stepCard(step, index, { editable, onDecide, onClear }) {
  const card = document.createElement('div');
  card.className = `step is-${step.origin}`;

  const head = document.createElement('div');
  head.className = 'step-head';
  head.append(text('span', step.origin === 'removed' ? '' : String(index), 'step-n'));
  head.append(text('span', step.title, 'step-title'));
  const chipClass = step.origin === 'standard' ? 'chip'
    : (step.origin === 'extra' ? 'chip ok' : (step.origin === 'removed' ? 'chip bad' : 'chip warn'));
  head.append(text('span', ORIGIN_LABEL[step.origin], chipClass));
  if (!step.required) head.append(text('span', 'optional', 'chip'));
  card.append(head);

  if (step.detail && step.origin !== 'removed') card.append(text('div', step.detail, 'step-detail'));

  // What the standard says, next to what this client does instead.
  if (step.standard && step.origin === 'overridden') {
    card.append(text('div', `Standard: ${step.standard.title}`, 'step-was'));
  }
  if (step.reason) {
    const why = document.createElement('div');
    why.className = 'step-why';
    const label = document.createElement('b');
    label.textContent = 'Why: ';
    why.append(label, text('span', step.reason));
    card.append(why);
  }

  if (editable) {
    const actions = document.createElement('div');
    actions.className = 'step-actions';
    if (step.origin === 'standard') {
      const over = document.createElement('button');
      over.className = 'small';
      over.textContent = 'Do it differently';
      over.addEventListener('click', () => onDecide(step, 'override'));
      const skip = document.createElement('button');
      skip.className = 'small';
      skip.textContent = 'Not done here';
      skip.addEventListener('click', () => onDecide(step, 'remove'));
      actions.append(over, skip);
    } else {
      const back = document.createElement('button');
      back.className = 'small';
      back.textContent = step.origin === 'extra' ? 'Remove this step' : 'Back to standard';
      back.addEventListener('click', () => onClear(step));
      actions.append(back);
    }
    card.append(actions);
  }

  return card;
}

async function openTemplate(id) {
  let result;
  try {
    result = await api(`/api/processes/templates/${id}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }
  state.currentTemplate = result;
  show('process-list', false);
  show('processes-empty', false);
  show('process-detail', true);

  $('pd-name').textContent = result.template.name;
  $('pd-divergence').textContent = `${result.clients} clients follow this`;
  $('pd-divergence').className = 'chip';
  $('pd-sub').textContent = result.template.summary
    ?? 'The Lindentech standard. Editing a step reaches every client who has not decided otherwise.';
  $('pd-start-run').hidden = true;
  const add = $('pd-add-step');
  add.hidden = !can('processes:setup');
  add.textContent = 'Add a standard step';
  add.onclick = () => addTemplateStep(id);

  // Who owns the process as a whole, before its steps.
  const raci = $('pd-raci');
  raci.replaceChildren();
  raci.append(text('h2', 'Who does it', 'sub'));
  const raciBody = document.createElement('div');
  raci.append(raciBody);
  renderAccountability(raciBody, 'process_template', id);

  const host = $('pd-steps');
  host.replaceChildren();
  result.steps.forEach((step, i) => {
    const card = document.createElement('div');
    card.className = 'step is-standard clickable';
    const head = document.createElement('div');
    head.className = 'step-head';
    head.append(text('span', String(i + 1), 'step-n'));
    head.append(text('span', step.title, 'step-title'));
    if (!step.required) head.append(text('span', 'optional', 'chip'));
    head.append(text('span', 'who does it', 'chip'));
    card.append(head);
    if (step.detail) card.append(text('div', step.detail, 'step-detail'));
    // The consequence of an edit, on screen before the edit.
    card.append(text('div',
      `${step.inheritedBy} clients inherit this step. ${step.divergedBy} have already decided otherwise and will not change.`,
      'step-why'));
    card.addEventListener('click', () => openStepAccountability(
      'process_template_step', step.id, step.title,
      'A step can have its own owner where the process as a whole is not specific enough.',
    ));
    host.append(card);
  });
}

// One small screen for the accountability on a step, of whatever kind.
function openStepAccountability(subjectType, subjectId, title, hint, options = {}) {
  const body = document.createElement('div');
  if (hint) body.append(text('p', hint, 'muted'));
  const holder = document.createElement('div');
  body.append(holder);
  openModal(title, body);
  renderAccountability(holder, subjectType, subjectId, options);
}

async function openClientProcess(id) {
  let result;
  try {
    result = await api(`/api/processes/${id}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }
  state.currentProcess = result;
  show('process-list', false);
  show('processes-empty', false);
  show('process-detail', true);

  $('pd-name').textContent = `${result.process.clientName}: ${result.process.displayName}`;
  const chip = $('pd-divergence');
  chip.textContent = result.divergenceText;
  chip.className = result.divergence.identical ? 'chip ok' : 'chip warn';
  $('pd-sub').textContent = result.process.clientOnly
    ? 'A process only this client has. Nothing here is inherited.'
    : `Following the standard "${result.process.templateName}". Only the differences are stored here.`;

  const add = $('pd-add-step');
  add.hidden = !can('processes:setup');
  add.textContent = 'Add a step for this client';
  add.onclick = () => addClientStep(id);

  const run = $('pd-start-run');
  run.hidden = false;
  run.onclick = () => startRun(id);

  const host = $('pd-steps');
  host.replaceChildren();
  let n = 0;
  for (const step of result.steps) {
    if (step.origin !== 'removed') n += 1;
    host.append(stepCard(step, n, {
      editable: can('processes:setup'),
      onDecide: (s, action) => decideStep(id, s, action),
      onClear: (s) => clearDecision(id, s),
    }));
  }
}

async function decideStep(clientProcessId, step, action) {
  const reason = prompt(action === 'remove'
    ? `Why does this client not do "${step.title}"?`
    : `Why does this client do "${step.title}" differently?`);
  // A divergence nobody can explain later is worse than no divergence.
  if (reason === null || reason.trim() === '') return;

  const body = { action, templateStepId: step.templateStepId, reason: reason.trim() };
  if (action === 'override') {
    const title = prompt('What does this client do instead? Leave blank to keep the standard wording.', step.title);
    if (title === null) return;
    body.title = title.trim();
    const detail = prompt('Any detail? Leave blank for the standard detail.', step.detail ?? '');
    if (detail !== null) body.detail = detail.trim();
  }

  try {
    await api(`/api/processes/${clientProcessId}/steps`, { method: 'POST', body });
    toast('Saved');
    openClientProcess(clientProcessId);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function clearDecision(clientProcessId, step) {
  const decision = (state.currentProcess?.decisions ?? []).find((d) => (
    step.origin === 'extra' ? d.id === step.key.replace('extra:', '') : d.templateStepId === step.templateStepId
  ));
  if (!decision) return;
  try {
    await api(`/api/processes/${clientProcessId}/steps/${decision.id}`, { method: 'DELETE' });
    toast(step.origin === 'extra' ? 'Step removed' : 'Back to the standard');
    openClientProcess(clientProcessId);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function addTemplateStep(templateId) {
  const title = prompt('What is the step?');
  if (title === null || title.trim() === '') return;
  const detail = prompt('Any detail?', '');
  try {
    await api(`/api/processes/templates/${templateId}/steps`, {
      method: 'POST',
      body: { title: title.trim(), detail: detail === null ? null : detail.trim() },
    });
    toast('Step added');
    openTemplate(templateId);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function addClientStep(clientProcessId) {
  const title = prompt('What extra step does this client do?');
  if (title === null || title.trim() === '') return;
  const reason = prompt('Why do they do it?');
  if (reason === null || reason.trim() === '') return;
  const after = prompt('After which step number? Leave blank for the end.', '');
  const steps = state.currentProcess?.steps ?? [];
  let position = (steps.length === 0 ? 0 : Math.max(...steps.map((s) => s.position))) + 10;
  const n = Number.parseInt(after, 10);
  if (Number.isFinite(n) && steps[n - 1]) {
    const here = steps[n - 1].position;
    const next = steps[n]?.position ?? here + 20;
    position = Math.floor((here + next) / 2);
    // No room between two adjacent numbers, so sit on the later one and let
    // the stable sort keep it after.
    if (position <= here) position = next;
  }

  try {
    await api(`/api/processes/${clientProcessId}/steps`, {
      method: 'POST',
      body: { action: 'extra', title: title.trim(), reason: reason.trim(), position },
    });
    toast('Step added for this client');
    openClientProcess(clientProcessId);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

$('process-new').addEventListener('click', async () => {
  const name = prompt('What is the process called?');
  if (name === null || name.trim() === '') return;
  const category = prompt('What kind of process? For example onboarding, offboarding, maintenance.', 'general');
  try {
    const { template } = await api('/api/processes/templates', {
      method: 'POST',
      body: { name: name.trim(), category: (category ?? 'general').trim() || 'general' },
    });
    toast('Created');
    openTemplate(template.id);
  } catch (err) {
    toast(err.message, 'bad');
  }
});

$('process-client').addEventListener('change', () => loadProcesses());
$('pd-back').addEventListener('click', () => loadProcesses());

// --- checklist runs ---------------------------------------------------------

async function startRun(clientProcessId) {
  const label = prompt('What is this run for? For example the person being onboarded.', '');
  if (label === null) return;
  try {
    const { run } = await api(`/api/processes/${clientProcessId}/runs`, {
      method: 'POST',
      body: { label: label.trim() },
    });
    openRun(run.id);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function openRun(runId) {
  let result;
  try {
    result = await api(`/api/processes/runs/${runId}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }
  state.currentRun = result;
  show('process-list', false);
  show('processes-empty', false);
  show('process-detail', false);
  show('run-detail', true);

  $('run-name').textContent = result.run.label
    ? `${result.run.clientName}: ${result.run.label}`
    : result.run.clientName;
  const chip = $('run-progress');
  // Ticked and skipped never share a number: skipping is a result.
  chip.textContent = `${result.progress.ticked} ticked, ${result.progress.skipped} skipped, ${result.progress.outstanding} to go`;
  chip.className = result.progress.complete ? 'chip ok' : 'chip warn';
  $('run-bar').style.width = `${result.progress.percent}%`;

  const notice = $('run-notice');
  if (result.run.completedAt) {
    notice.className = 'notice ok';
    notice.textContent = `Finished ${when(result.run.completedAt)}.`;
    notice.hidden = false;
  } else if (result.run.abandonedAt) {
    notice.className = 'notice warn';
    notice.textContent = `Abandoned ${when(result.run.abandonedAt)}.`;
    notice.hidden = false;
  } else {
    notice.hidden = true;
  }

  const finished = Boolean(result.run.completedAt || result.run.abandonedAt);
  $('run-finish').hidden = finished;

  // Which steps have a how-to behind them. One call for the whole
  // run rather than one per step: somebody halfway through an
  // offboarding at 6pm should not be waiting on ten round trips.
  let howTos = new Map();
  try {
    const { links } = await api('/api/links/process_template_step');
    howTos = new Map();
    for (const link of links ?? []) {
      if (link.kind !== 'document' || !link.documentId) continue;
      const list = howTos.get(link.subjectId) ?? [];
      list.push(link);
      howTos.set(link.subjectId, list);
    }
  } catch {
    // A run you can tick beats a run with reading material, so this
    // failing takes nothing else down.
    howTos = new Map();
  }

  const host = $('run-steps');
  host.replaceChildren();
  for (const item of result.items) {
    const card = document.createElement('div');
    const done = item.tickedAt ? 'is-standard' : (item.skippedAt ? 'is-removed' : '');
    card.className = `step ${done}`.trim();

    const head = document.createElement('div');
    head.className = 'step-head';
    head.append(text('span', String(item.position), 'step-n'));
    head.append(text('span', item.title, 'step-title'));
    if (item.tickedAt) {
      head.append(text('span', `ticked ${when(item.tickedAt)}`, 'chip ok'));
    } else if (item.skippedAt) {
      head.append(text('span', 'skipped', 'chip warn'));
    }
    card.append(head);

    if (item.skipReason) card.append(text('div', `Skipped because: ${item.skipReason}`, 'step-why'));
    if (item.tickedByName) card.append(text('div', `By ${item.tickedByName}`, 'step-why'));

    // The how-to, where the ticking is. A step whose document is one
    // screen away is a document nobody opens, and a step somebody is
    // guessing at is the reason the document was written.
    //
    // step_ref is "standard:<template step id>" for an inherited step
    // and "extra:<id>" for one this client added. Only the first can
    // carry a link, because the link is on the template.
    const ref = String(item.stepRef ?? '');
    const linked = ref.startsWith('standard:') ? howTos.get(ref.slice('standard:'.length)) : null;
    for (const link of linked ?? []) {
      card.append(howToBlock(link));
    }

    if (!finished) {
      const actions = document.createElement('div');
      actions.className = 'step-actions';
      if (!item.tickedAt) {
        const tick = document.createElement('button');
        tick.className = 'small primary';
        tick.textContent = 'Tick';
        tick.addEventListener('click', () => markStep(runId, item, 'ticked'));
        actions.append(tick);
      }
      if (!item.skippedAt) {
        const skip = document.createElement('button');
        skip.className = 'small';
        skip.textContent = 'Skip';
        skip.addEventListener('click', () => markStep(runId, item, 'skipped'));
        actions.append(skip);
      }
      if (item.tickedAt || item.skippedAt) {
        const undo = document.createElement('button');
        undo.className = 'small';
        undo.textContent = 'Undo';
        undo.addEventListener('click', () => markStep(runId, item, 'untouched'));
        actions.append(undo);
      }
      card.append(actions);
    }
    host.append(card);
  }
}

// A document, opened where it is needed rather than linked to.
//
// Closed to start with: ten steps with ten open runbooks is a wall,
// and the step titles are what somebody reads first. Fetched the
// first time it is opened, not before, because most steps are ticked
// without reading anything.
function howToBlock(link) {
  const wrap = document.createElement('div');
  wrap.className = 'step-howto';

  const toggle = text('button', `Show the how-to: ${link.documentTitle ?? 'a document'}`, 'small');
  toggle.type = 'button';
  const body = document.createElement('div');
  body.className = 'step-howto-body';
  body.hidden = true;

  let loaded = false;
  toggle.addEventListener('click', async () => {
    body.hidden = !body.hidden;
    toggle.textContent = body.hidden
      ? `Show the how-to: ${link.documentTitle ?? 'a document'}`
      : `Hide the how-to: ${link.documentTitle ?? 'a document'}`;
    if (loaded || body.hidden) return;
    body.replaceChildren(text('p', 'Reading...', 'muted'));
    try {
      const { document: doc } = await api(`/api/documents/${link.documentId}`);
      loaded = true;
      body.replaceChildren();
      const sections = Array.isArray(doc.body?.sections) ? doc.body.sections : [];
      const written = sections.filter((s) => s.text);
      if (!written.length) {
        // The worst thing this screen could do is imply the document
        // answers the question when nobody has written it.
        body.append(text('p',
          `${doc.title} has no words in it yet. That is what has not been written, not a statement that there is nothing to say.`,
          'muted'));
        return;
      }
      for (const section of written) {
        body.append(text('h5', section.title, 'step-howto-head'));
        const md = document.createElement('div');
        md.className = 'md';
        md.append(renderMarkdown(section.text));
        body.append(md);
      }
      body.append(text('p', `From ${doc.title}. Ticking is here; the words are there.`, 'muted'));
    } catch (err) {
      body.replaceChildren(text('p', err.message, 'muted'));
    }
  });

  wrap.append(toggle, body);
  return wrap;
}

async function markStep(runId, item, nextState) {
  const body = { state: nextState };
  if (nextState === 'skipped') {
    // Skipping needs a reason the way an override does.
    const reason = prompt(`Why is "${item.title}" being skipped?`);
    if (reason === null || reason.trim() === '') return;
    body.skipReason = reason.trim();
  }
  try {
    await api(`/api/processes/runs/${runId}/items/${encodeURIComponent(item.stepRef)}`, {
      method: 'PUT',
      body,
    });
    openRun(runId);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

$('run-back').addEventListener('click', () => loadProcesses());
$('run-finish').addEventListener('click', async () => {
  try {
    await api(`/api/processes/runs/${state.currentRun.run.id}/finish`, { method: 'POST', body: {} });
    toast('Finished');
    openRun(state.currentRun.run.id);
  } catch (err) {
    toast(err.message, 'bad');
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

  state.assetFieldCounts = summary.fieldCounts ?? {};

  $('asset-counts').replaceChildren(
    text('span', `${summary.counts.active} active`, 'chip ok'),
    text('span', `${summary.counts.inactive} inactive`, 'chip warn'),
    text('span', `${summary.counts.archived} archived`, 'chip'),
  );

  // Every type, not only the ones with assets against them. A type
  // somebody added five minutes ago has nought assets and still has to
  // be on the screen where its fields are set up.
  await ensureAssetTypes(true);
  const counted = new Map(summary.byType.map((r) => [r.typeId ?? null, r.n]));
  const unmapped = summary.byType.find((r) => !r.typeName);

  const body = $('asset-type-rows');
  body.replaceChildren();
  $('asset-type-add').hidden = !can('assets:setup');

  for (const type of state.assetTypes ?? []) {
    const tr = document.createElement('tr');
    tr.append(text('td', type.name));
    tr.append(text('td', type.kind ?? '', 'muted'));
    tr.append(text('td', String(counted.get(type.id) ?? 0), 'mono'));

    const fieldCount = (state.assetFieldCounts ?? {})[type.id] ?? 0;
    // Nought fields is the normal starting state and not a problem, so it
    // reads as an invitation rather than a warning.
    tr.append(text('td', fieldCount === 0 ? 'none yet' : `${fieldCount}`,
      fieldCount === 0 ? 'muted' : 'mono'));

    const actions = document.createElement('td');
    if (can('assets:setup')) {
      actions.append(cpButton('Fields', () => openTypeFields(type)));
      // Not "Rename" any more: the same dialog now says which section of
      // a client page the type appears in, which is a larger thing than
      // what it is called.
      actions.append(cpButton('Edit', () => editAssetType(type)));
    }
    tr.append(actions);
    body.append(tr);
  }

  // A null type name is not a type called nothing. It is an asset nobody
  // has mapped yet, and it has to read that way.
  if (unmapped) {
    const tr = document.createElement('tr');
    tr.append(text('td', 'not mapped yet', 'muted'));
    tr.append(text('td', '', 'muted'));
    tr.append(text('td', String(unmapped.n), 'mono'));
    tr.append(text('td', '', 'muted'));
    tr.append(text('td', ''));
    body.append(tr);
  }

  const empty = $('assets-empty');
  if (summary.counts.total === 0) {
    emptyState(empty, 'No assets imported yet',
      'Nothing has been pulled from Halo, which is not the same as there being nothing to pull. The Import screen, under Assets, is where that starts.');
  } else {
    empty.hidden = true;
  }
}

// --- asset types, and the fields each one captures ---------------------------
//
// The list is Lindentech's today and somebody else's tomorrow, which is
// the whole reason it lives in a table rather than in the code. Keeping
// the editor boring is the design: every documentation tool that has
// died did so with sixty empty fields per asset.

const ASSET_KINDS = [
  ['device', 'Device', 'Has a serial number. A switch, a laptop.'],
  ['record', 'Record', 'Documentation the PSA happens to store as an asset.'],
  ['service', 'Service', 'Bought rather than racked. A domain, a SaaS product.'],
];

// The tenant's sections, fetched once. Kept beside the types rather than
// derived from them, because a section with nothing in it yet is a real
// row and the type list cannot show it.
async function ensureSections(force = false) {
  if (!force && state.clientSections) return state.clientSections;
  try {
    const result = await api('/api/assets/sections');
    state.clientSections = result.sections ?? [];
    state.sectionGroups = result.groups ?? [];
  } catch {
    state.clientSections = [];
    state.sectionGroups = [];
  }
  return state.clientSections;
}

// Where this type appears on a client page.
//
// Glyn, 08/12/2026: "We should also be able to add new item in admin add
// to a section and add the fields we want, link to things etc."
//
// None is the first option and the default, because it is a real answer
// rather than a gap: the type is in Assets, which is where every type
// was until 08/12/2026 and where all of them still are. A section is a
// narrower question asked of the same assets, not a second home.
function sectionPicker(form, type) {
  const picker = document.createElement('select');
  const refresh = () => {
    picker.replaceChildren();
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'No section, it stays in Assets';
    picker.append(none);

    for (const group of state.sectionGroups ?? []) {
      const rows = (state.clientSections ?? []).filter((s) => s.groupName === group);
      if (!rows.length) continue;
      const optgroup = document.createElement('optgroup');
      optgroup.label = group;
      for (const section of rows) {
        const option = document.createElement('option');
        option.value = section.id;
        option.textContent = section.name;
        optgroup.append(option);
      }
      picker.append(optgroup);
    }

    const fresh = document.createElement('option');
    fresh.value = 'new';
    fresh.textContent = 'A new section...';
    picker.append(fresh);
    picker.value = type?.sectionId ?? '';
  };

  const label = document.createElement('label');
  label.append(text('span', 'Section'), picker);
  form.append(label);

  // Only drawn when a new one is being made, so the usual case is one
  // select and nothing else.
  const fresh = document.createElement('div');
  fresh.className = 'stack';
  fresh.hidden = true;
  const freshName = document.createElement('input');
  freshName.type = 'text';
  freshName.maxLength = 40;
  freshName.placeholder = 'Printers, Cameras, Line of business apps';
  const freshNameLabel = document.createElement('label');
  freshNameLabel.append(text('span', 'New section name'), freshName);
  const freshGroup = document.createElement('select');
  const freshGroupLabel = document.createElement('label');
  freshGroupLabel.append(text('span', 'Under which heading'), freshGroup);
  fresh.append(freshNameLabel, freshGroupLabel);
  fresh.append(text('p',
    'Infrastructure is what the client runs on. Applications is what they run. Those are the two headings that hold lists of assets, and a section of assets under any of the others would be a category error rather than a choice.',
    'muted hint'));
  form.append(fresh);

  picker.addEventListener('change', () => { fresh.hidden = picker.value !== 'new'; });

  ensureSections().then(() => {
    refresh();
    freshGroup.replaceChildren();
    for (const group of state.sectionGroups ?? []) {
      const option = document.createElement('option');
      option.value = group;
      option.textContent = group;
      freshGroup.append(option);
    }
  });

  // Resolves to a section id, or null for none. Creating the new section
  // happens here rather than on the server with the type, so a name that
  // is refused says so before anything else is written.
  return async () => {
    if (picker.value !== 'new') return picker.value === '' ? null : picker.value;
    const name = freshName.value.replace(/\s+/g, ' ').trim();
    if (name === '') throw new Error('The new section needs a name');
    const { section } = await api('/api/assets/sections', {
      method: 'POST', body: { name, groupName: freshGroup.value },
    });
    await ensureSections(true);
    return section.id;
  };
}

function editAssetType(type = null) {
  const form = document.createElement('div');
  form.className = 'stack';

  const name = document.createElement('input');
  name.type = 'text';
  name.maxLength = 60;
  name.value = type?.name ?? '';
  name.placeholder = 'Firewall, Domain, Backup Information';
  const nameLabel = document.createElement('label');
  nameLabel.append(text('span', 'Name'), name);
  form.append(nameLabel);

  const kind = document.createElement('select');
  for (const [value, label, hint] of ASSET_KINDS) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = `${label} - ${hint}`;
    if ((type?.kind ?? 'device') === value) option.selected = true;
    kind.append(option);
  }
  const kindLabel = document.createElement('label');
  kindLabel.append(text('span', 'Kind'), kind);
  form.append(kindLabel);
  form.append(text('p',
    'Kind decides how it is grouped and nothing else. It is not a permission and it does not change what fields it can have.',
    'muted hint'));

  const resolveSection = sectionPicker(form, type);

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.append(cpButton(type ? 'Save' : 'Add it', async () => {
    const payload = { name: name.value.trim(), kind: kind.value };
    if (payload.name === '') { toast('A type needs a name', 'bad'); return; }
    try {
      payload.sectionId = await resolveSection();
      if (type) {
        await api(`/api/assets/types/${type.id}`, {
          method: 'PATCH', body: { ...payload, version: type.version },
        });
      } else {
        await api('/api/assets/types', { method: 'POST', body: payload });
      }
      closeModal();
      toast('Saved', 'ok');
      // The client menu is drawn from these, so the cached copy would
      // otherwise keep the old shape until a reload.
      await ensureAssetTypes(true);
      loadAssets();
    } catch (err) {
      toast(err.message, 'bad');
    }
  }, 'primary'));
  form.append(bar);

  openModal(type ? `Edit ${type.name}` : 'Add an asset type', form);
}

async function openTypeFields(type) {
  const body = document.createElement('div');
  body.append(text('p', 'Reading...', 'muted'));
  openModal(`Fields for ${type.name}`, body, { wide: true });
  drawTypeFields(body, type);
}

async function drawTypeFields(body, type) {
  let result;
  let sources = null;
  try {
    // Two calls, because the second is an administrator's view of where
    // values come from and the first is the field list itself.
    [result, sources] = await Promise.all([
      api(`/api/assets/types/${type.id}/fields`),
      api(`/api/assets/types/${type.id}/sources`).catch(() => null),
    ]);
  } catch (err) {
    body.replaceChildren(text('p', err.message, 'muted'));
    return;
  }
  const fields = result.fields ?? [];
  const sourceByFieldId = new Map(
    (sources?.fields ?? []).filter((f) => f.source).map((f) => [f.id, f.source]),
  );
  body.replaceChildren();

  body.append(text('p',
    'What a person is asked when they document one of these. Keep it to what somebody will actually fill in: a form nobody finishes is worse than a shorter one they do.',
    'muted'));

  if (!fields.length) {
    body.append(cpEmpty(
      'No fields yet',
      'Assets of this type still import, still appear everywhere, and simply have nothing to fill in. Add the two or three things somebody would go looking for.',
    ));
  } else {
    const card = document.createElement('div');
    card.className = 'card flush';
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const h of ['Field', 'Type', 'From', 'Section', 'Required', '']) hr.append(text('th', h));
    thead.append(hr);
    const tbody = document.createElement('tbody');

    for (const [index, field] of fields.entries()) {
      const tr = document.createElement('tr');
      const nameCell = document.createElement('td');
      nameCell.append(text('div', field.label));
      if (field.help) nameCell.append(text('div', field.help, 'muted'));
      // The key is what the values are stored under and never changes,
      // so it is worth being able to see.
      nameCell.append(text('div', field.key, 'mono muted'));
      tr.append(nameCell);

      const typeName = (result.fieldTypes ?? []).find((t) => t.key === field.fieldType);
      const typeCell = document.createElement('td');
      typeCell.append(text('div', typeName?.label ?? field.fieldType));
      if (field.fieldType === 'select') {
        typeCell.append(text('div', (field.options ?? []).join(', '), 'muted'));
      }
      tr.append(typeCell);

      // Where the value comes from, named on screen. A field nobody can
      // trace is a field nobody will trust.
      const from = document.createElement('td');
      const mapped = sourceByFieldId.get(field.id) ?? null;
      if (mapped) {
        from.append(text('div', `Halo: ${mapped.sourceLabel}`));
        from.append(text('div', 'imported', 'chip ok'));
      } else {
        from.append(text('span', 'typed', 'muted'));
      }
      tr.append(from);

      tr.append(text('td', field.section ?? 'none', field.section ? '' : 'muted'));
      tr.append(text('td', field.required ? 'yes' : 'no', field.required ? '' : 'muted'));

      const actions = document.createElement('td');
      actions.append(cpButton('Edit', () => editTypeField(type, field, body)));
      if (index > 0) {
        actions.append(cpButton('Up', () => moveTypeField(type, fields, index, -1, body)));
      }
      if (index < fields.length - 1) {
        actions.append(cpButton('Down', () => moveTypeField(type, fields, index, 1, body)));
      }
      if (sources) {
        actions.append(mapped
          ? cpButton('Unmap', () => unmapTypeField(type, field, body))
          : cpButton('Map', () => sourcePicker(type, body, sources, field)));
      }
      actions.append(cpButton('Remove', () => removeTypeField(type, field, body)));
      tr.append(actions);
      tbody.append(tr);
    }
    table.append(thead, tbody);
    card.append(table);
    body.append(card);
  }

  if (sources) body.append(sourceNote(type, body, sources));

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.append(cpButton('Add a field', () => editTypeField(type, null, body), 'primary'));
  if (sources && sources.available.length > 0) {
    bar.append(cpButton('Add from Halo', () => sourcePicker(type, body, sources, null)));
  }
  body.append(bar);
}

// Three states, not two. No Halo type mapped onto this one, a map but
// nobody has read the fields yet, and a catalogue that is there.
function sourceNote(type, body, sources) {
  const note = document.createElement('div');
  note.className = 'notice';

  if (sources.sourceTypes.length === 0) {
    note.append(text('div',
      `No Halo type is mapped onto ${type.name}, so there is nothing to pull a value from yet.`));
    note.append(text('div',
      'The type map is on Admin, Integrations, HaloPSA, Assets. Until one is mapped, every field here is typed by a person, which is a perfectly good answer.',
      'muted'));
    return note;
  }

  const from = sources.sourceTypes.map((t) => t.sourceName).join(', ');
  if (sources.neverRead) {
    note.append(text('div', `Nobody has asked Halo what fields ${from} has.`));
    note.append(text('div',
      'Reading them is one small call per type and touches no assets. Nothing is imported by reading the list.',
      'muted'));
    const bar = document.createElement('div');
    bar.className = 'toolbar';
    bar.append(cpButton('Read the fields from Halo', () => readFieldCatalogue(type, body), 'primary'));
    note.append(bar);
    return note;
  }

  note.append(text('div',
    `${sources.available.length} Halo fields on ${from}.`));
  // Free is per Halo type: a field is free on the types where Halo has it
  // as a key field, and a request per asset everywhere else. Saying "free"
  // flatly would be a promise this cannot keep for every asset.
  note.append(text('div',
    `${sources.free} are a key field on at least one of those types, so their value arrives on every import for nothing. The rest would be one request per asset, which is why they are not read yet.`,
    'muted'));
  if (sources.refused > 0) {
    note.append(text('div',
      `${sources.refused} refused, because Halo stores them as passwords.`,
      'muted'));
  }
  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.append(cpButton('Read them again', () => readFieldCatalogue(type, body)));
  note.append(bar);
  return note;
}

async function readFieldCatalogue(type, body) {
  toast('Asking Halo...', '');
  try {
    const result = await api('/api/assets/sources/read', { method: 'POST' });
    if (result.types === 0) {
      toast('No Halo type is mapped onto one of ours yet', 'bad');
      return;
    }
    const failed = (result.failed ?? []).length;
    toast(failed > 0
      ? `${result.fields} fields from ${result.types - failed} types, ${failed} would not load`
      : `${result.fields} fields from ${result.types} types`, failed > 0 ? 'warn' : 'ok');
    drawTypeFields(body, type);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function unmapTypeField(type, field, body) {
  // Nothing imported is destroyed. Saying so is the difference between
  // somebody changing their mind and somebody not daring to.
  const ok = window.confirm(
    `Stop filling "${field.label}" from Halo?

`
    + 'Values already imported stay where they are, still labelled with where they came from. '
    + 'They simply stop being refreshed.',
  );
  if (!ok) return;
  try {
    await api(`/api/assets/fields/${field.id}/source`, { method: 'DELETE' });
    toast('Unmapped', 'ok');
    drawTypeFields(body, type);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

// The Halo fields on offer. forField maps onto one of ours that already
// exists; without it, picking one creates the field and maps it in a
// single step, because nobody wants to type "Serial Number" twice.
function sourcePicker(type, listBody, sources, forField) {
  const wrap = document.createElement('div');
  wrap.className = 'stack';

  wrap.append(text('p', forField
    ? `Which Halo field fills "${forField.label}"?`
    : `Pick a Halo field and it becomes a field on ${type.name}, mapped.`, 'muted'));

  const card = document.createElement('div');
  card.className = 'card flush';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of ['Halo field', 'Holds', 'Cost', 'Here', '']) hr.append(text('th', h));
  thead.append(hr);
  const tbody = document.createElement('tbody');

  for (const row of sources.available) {
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    name.append(text('div', row.label, row.mappable ? '' : 'muted'));
    // Refused rather than hidden. A field somebody cannot see is one they
    // assume is missing and ask for twice.
    if (!row.mappable) name.append(text('div', row.refusedBecause, 'muted'));
    tr.append(name);

    tr.append(text('td', row.means, 'muted'));
    tr.append(row.free
      ? text('td', 'free', 'chip ok')
      : text('td', 'a call per asset', 'muted'));

    const here = document.createElement('td');
    if (row.mappedToFieldKey) here.append(text('span', row.mappedToFieldKey, 'mono muted'));
    else here.append(text('span', 'not used', 'muted'));
    tr.append(here);

    const action = document.createElement('td');
    if (row.mappable && !row.mappedToFieldKey) {
      action.append(cpButton(forField ? 'Use this' : 'Add as a field', async () => {
        try {
          if (forField) {
            await api(`/api/assets/fields/${forField.id}/source`, {
              method: 'PUT', body: { sourceFieldId: row.sourceFieldId },
            });
          } else {
            await api(`/api/assets/types/${type.id}/fields/from-source`, {
              method: 'POST', body: { sourceFieldId: row.sourceFieldId },
            });
          }
          toast('Mapped', 'ok');
          openTypeFields(type);
          loadAssets();
        } catch (err) {
          toast(err.message, 'bad');
        }
      }, 'primary'));
    }
    tr.append(action);
    tbody.append(tr);
  }
  table.append(thead, tbody);
  card.append(table);
  wrap.append(card);

  wrap.append(text('p',
    'Mapping does not pull anything on its own. The values arrive on the next asset import, and nothing already typed by a person is overwritten by one.',
    'muted'));

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.append(cpButton('Back', () => openTypeFields(type)));
  wrap.append(bar);

  openModal(`Halo fields for ${type.name}`, wrap, { wide: true });
}

async function moveTypeField(type, fields, index, by, body) {
  const ids = fields.map((f) => f.id);
  const to = index + by;
  [ids[index], ids[to]] = [ids[to], ids[index]];
  try {
    await api(`/api/assets/types/${type.id}/fields/order`, { method: 'PUT', body: { ids } });
    drawTypeFields(body, type);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function removeTypeField(type, field, body) {
  // Nothing typed is destroyed, and saying so is the difference between
  // somebody tidying a form and somebody not daring to.
  const ok = window.confirm(
    `Remove "${field.label}" from ${type.name}?\n\n`
    + 'Anything already typed into it is kept and simply stops being shown. '
    + 'Putting the field back brings it all into view again.',
  );
  if (!ok) return;
  try {
    await api(`/api/assets/fields/${field.id}`, { method: 'DELETE' });
    toast('Removed', 'ok');
    drawTypeFields(body, type);
    loadAssets();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

function editTypeField(type, field, listBody) {
  const form = document.createElement('div');
  form.className = 'stack';

  const label = document.createElement('input');
  label.type = 'text';
  label.maxLength = 60;
  label.value = field?.label ?? '';
  label.placeholder = 'Expiry date, Registrar, Retention';
  const labelWrap = document.createElement('label');
  labelWrap.append(text('span', 'Label'), label);
  form.append(labelWrap);

  const kind = document.createElement('select');
  for (const t of ASSET_FIELD_TYPES) {
    const option = document.createElement('option');
    option.value = t.key;
    option.textContent = `${t.label} - ${t.hint}`;
    if ((field?.fieldType ?? 'text') === t.key) option.selected = true;
    kind.append(option);
  }
  const kindWrap = document.createElement('label');
  kindWrap.append(text('span', 'Type'), kind);
  form.append(kindWrap);
  // Changing the type of a field people have already filled in is a real
  // decision, so it says so rather than quietly accepting it.
  if (field) {
    const warn = text('p',
      'Changing the type does not convert what is already stored. A date typed as text stays text until somebody retypes it.',
      'muted hint');
    form.append(warn);
  }

  const options = document.createElement('textarea');
  options.rows = 4;
  options.value = (field?.options ?? []).join('\n');
  options.placeholder = 'One choice per line';
  const optionsWrap = document.createElement('label');
  optionsWrap.append(text('span', 'Choices'), options);
  form.append(optionsWrap);

  const toggleOptions = () => { optionsWrap.hidden = kind.value !== 'select'; };
  kind.addEventListener('change', toggleOptions);
  toggleOptions();

  const section = document.createElement('input');
  section.type = 'text';
  section.maxLength = 40;
  section.value = field?.section ?? '';
  section.placeholder = 'Leave empty unless the form is long';
  const sectionWrap = document.createElement('label');
  sectionWrap.append(text('span', 'Section'), section);
  form.append(sectionWrap);

  const help = document.createElement('input');
  help.type = 'text';
  help.maxLength = 160;
  help.value = field?.help ?? '';
  help.placeholder = 'One line under the box, if it needs one';
  const helpWrap = document.createElement('label');
  helpWrap.append(text('span', 'Help'), help);
  form.append(helpWrap);

  const required = document.createElement('input');
  required.type = 'checkbox';
  required.checked = field?.required === true;
  const requiredWrap = document.createElement('label');
  requiredWrap.className = 'checkbox';
  requiredWrap.append(required, text('span',
    'Required. Blocks a save when empty, so use it only where a blank really is wrong.'));
  form.append(requiredWrap);

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.append(cpButton(field ? 'Save' : 'Add it', async () => {
    const payload = {
      label: label.value,
      fieldType: kind.value,
      options: options.value.split('\n'),
      section: section.value,
      help: help.value,
      required: required.checked,
    };
    try {
      if (field) {
        await api(`/api/assets/fields/${field.id}`, {
          method: 'PATCH', body: { ...payload, version: field.version },
        });
      } else {
        await api(`/api/assets/types/${type.id}/fields`, { method: 'POST', body: payload });
      }
      toast('Saved', 'ok');
      openTypeFields(type);
      loadAssets();
    } catch (err) {
      toast(err.message, 'bad');
    }
  }, 'primary'));
  bar.append(cpButton('Back', () => openTypeFields(type)));
  form.append(bar);

  openModal(field ? `Edit ${field.label}` : `Add a field to ${type.name}`, form);
}

// Mirrors src/domain/assetFields.js. The browser has no bundler, so the
// two are kept in step by test/assetFieldsUi.test.js rather than by
// somebody remembering.
const ASSET_FIELD_TYPES = [
  { key: 'text', label: 'Text', hint: 'One line' },
  { key: 'longtext', label: 'Long text', hint: 'Several lines' },
  { key: 'number', label: 'Number', hint: 'A count or a size' },
  { key: 'date', label: 'Date', hint: 'Renewal, expiry, last tested' },
  { key: 'boolean', label: 'Yes or no', hint: 'Unanswered is not no' },
  { key: 'select', label: 'Pick one', hint: 'From a list you write' },
];

$('asset-type-add').addEventListener('click', () => editAssetType(null));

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
  // Three states, not two. Never asked and all decided both have nothing
  // outstanding, and drawing them the same is how a tenant that has run
  // nothing gets told it is finished.
  // Settled is not the same as mapped: some types were deliberately left out.
  if (result.summary.neverAsked) {
    chip.textContent = 'nothing read yet';
    chip.className = 'chip';
  } else {
    chip.textContent = result.summary.settled ? 'all decided' : `${result.summary.unmapped} to decide`;
    chip.className = result.summary.settled ? 'chip ok' : 'chip warn';
  }

  // Six noughts say nothing a person can act on. The sentence does.
  const mapEmpty = $('map-empty');
  mapEmpty.hidden = !result.summary.neverAsked;
  if (result.summary.neverAsked) {
    emptyState(mapEmpty,
      'Nobody has asked Halo what its asset types are',
      'The map fills in the first time an asset import runs, and nothing can be decided before then. Preview the import below: it reads the types without writing anything.');
  }

  $('map-summary').hidden = result.summary.neverAsked;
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

// --- the import module ------------------------------------------------------
//
// One screen per import rather than one screen called "the sync" that meant
// the client import. The integrations are down the left, the imports under
// them, and each one carries its own schedule, its own run history and the
// configuration it needs. Clients change weekly, assets daily, staff when
// somebody joins, and one schedule could not say that.

state.import = { key: 'clients', view: 'import', adopted: false, versions: {} };

// The asset type map lives with the asset import rather than on the Assets
// screen. Moved rather than rebuilt, so it keeps its markup and its wiring.
function adoptImportConfig() {
  if (state.import.adopted) return;
  const assets = $('import-config-assets');
  // The filter first, because it decides what arrives, and the type map
  // second, because it decides what the arrivals are called.
  const filter = document.createElement('div');
  filter.id = 'asset-filter';
  assets.append(filter, $('asset-map-card'), $('map-table-card'));
  state.import.adopted = true;
}

// A mark rather than a logo. The initial and a colour per category
// separate the blocks visually without drawing an approximation of
// somebody's trademark, and a real logo file can replace it later
// without the layout moving.
function integrationMark(integration) {
  const mark = document.createElement('span');
  mark.className = 'integ-mark';
  mark.dataset.category = integration.category ?? 'Other';
  mark.textContent = (integration.name ?? '?').trim().charAt(0).toUpperCase();
  mark.setAttribute('aria-hidden', 'true');

  // A real logo where we hold one, the initial where we do not. The
  // initial is drawn first and the image sits on top of it, so a file
  // that fails to load leaves the initial rather than a gap.
  //
  // The filename comes from logos.json rather than being guessed from
  // the key, because vendors publish what they publish: two of these
  // are SVG, three are PNG and NinjaOne's CDN serves nothing but AVIF.
  // Guessing an extension would mean three requests and two 404s per
  // vendor to find out.
  //
  // Served through <img> and never inlined. An SVG can carry script,
  // and an SVG inlined from our own origin would run it; one loaded
  // as an image cannot. That matters because these files come from
  // outside.
  const key = integration.logo ?? integration.key ?? integration.provider ?? null;
  const file = key ? (state.integrations?.logos?.[key] ?? null) : null;
  if (file) {
    const img = document.createElement('img');
    img.className = 'integ-logo';
    img.src = `/logos/${file}`;
    img.alt = '';
    img.addEventListener('error', () => img.remove());
    mark.append(img);
  }

  return mark;
}

// Grouped by what kind of system it is, systems of record first. One
// block per integration, holding everything that integration needs, so
// adding a vendor is credentials in Integrations and a block here, and
// never a screen of its own.
// The order the catalogue is drawn in. Not the whole list of what may
// appear: anything with a category nobody put here is drawn after these
// rather than dropped, because a connector that exists on the server and
// nowhere on screen is the kind of bug you find three weeks later while
// looking for something else.
const IMPORT_CATEGORIES = ['PSA', 'RMM', 'Security', 'Network', 'Domains and hosting', 'Other'];

function clearImportPane() {
  for (const which of ['clients', 'assets', 'agents', 'contacts']) {
    $(`import-config-${which}`).hidden = true;
  }
  $('import-schedule').replaceChildren();
  $('import-runs').replaceChildren();
}

// An integration's own page: how its records are joined to our clients,
// and what its products answer. Everything about that vendor that is
// not one import's business.
async function showImportSetup(key) {
  state.import.key = key;
  // 'mapping' rather than 'setup': the credentials tab is its own
  // thing, and two things called setup is how the wrong one gets opened.
  state.import.view = 'mapping';
  drawIntegrationTabs();
  clearImportPane();

  const integration = (state.import.integrations ?? []).find((i) => i.key === key);
  const head = $('import-head');
  head.replaceChildren();

  if (!integration) {
    head.append(cpEmpty('That integration is not here', 'It may have been removed since this screen was loaded.'));
    return;
  }

  // The page head above already names it and says what it is for, so
  // this draws the work and not the title again.
  if (!integration.connected) {
    const warn = document.createElement('div');
    warn.className = 'notice warn';
    warn.textContent = 'This is not connected, so nothing below can be read. Credentials is the tab above.';
    head.append(warn);
  }

  // Halo's join is not the security vendors' join. Theirs is a vendor
  // organisation matched to a client by name and confirmed by a person.
  // Halo's is written by the import, on the Halo id, for every client
  // that came from Halo. What is left for a person is what the import
  // cannot do: a client somebody typed in here before the PSA record
  // existed, and our own company, which the import is never allowed to
  // touch.
  if (integration.key === 'halo') {
    const mapping = cpCard(null);
    head.append(mapping);
    await drawHaloMapping(mapping);
    return;
  }

  const matching = cpCard(null);
  const mapping = cpCard(null);
  head.append(matching, mapping);

  // Separately, so one of them failing does not take the other with it.
  await Promise.all([
    drawMatching({ key: integration.key, label: integration.name, noun: 'records' }, matching),
    drawFeatureMapping(mapping, integration.key),
  ]);
}

// Clients and HaloPSA: who is joined, who is not, and the way to join
// the ones that are not.
//
// Built from the client list rather than a sweep of Halo. The question
// this screen answers is about our records, not theirs: which of the
// clients we document is attached to a PSA record. Halo holds 1,501
// and that number is no help here.
state.haloMap = { showAll: false };

async function drawHaloMapping(card) {
  card.replaceChildren(text('h2', 'Clients and HaloPSA'));
  card.append(text('p', 'Reading the clients...', 'muted'));

  let clients;
  let self;
  try {
    const [list, selfPayload] = await Promise.all([
      api('/api/clients?limit=2000&includeArchived=true'),
      // Our own company is in no client list by design, and it is the
      // one row most likely to need joining, so it is asked for.
      api('/api/clients/self').catch(() => ({ client: null })),
    ]);
    clients = list.clients ?? [];
    self = selfPayload.client ?? null;
  } catch (err) {
    card.replaceChildren(text('h2', 'Clients and HaloPSA'));
    card.append(cpEmpty('The clients could not be read', err.message));
    return;
  }

  const rows = self ? [self, ...clients] : clients;
  const joined = rows.filter((c) => c.haloId !== null && c.haloId !== undefined);
  const loose = rows.filter((c) => c.haloId === null || c.haloId === undefined);

  card.replaceChildren(text('h2', 'Clients and HaloPSA'));
  card.append(text('p',
    'Which of the clients documented here are joined to a HaloPSA client. The import does this for everything it brings in. What is left is a client somebody typed in before the PSA record existed, and our own company, which the import is never allowed to touch.',
    'muted'));

  const counts = document.createElement('div');
  counts.className = 'stat-row';
  counts.append(
    stat(joined.length, 'joined', joined.length ? 'good' : ''),
    stat(loose.length, 'not joined', loose.length ? 'warn' : ''),
  );
  card.append(counts);

  const redraw = () => drawHaloMapping(card);

  const table = (list, caption) => {
    if (list.length === 0) return;
    card.append(text('p', caption, 'muted'));
    const t = document.createElement('table');
    const head = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const label of ['Client', 'Halo', 'Where the row came from', 'Last synced', '']) {
      headRow.append(text('th', label));
    }
    head.append(headRow);
    t.append(head);
    const body = document.createElement('tbody');
    for (const row of list) {
      const tr = document.createElement('tr');
      const name = document.createElement('td');
      name.append(text('span', row.name));
      if (row.isSelf) name.append(text('span', 'Our company', 'chip'));
      if (row.status === 'archived') name.append(text('span', 'archived', 'chip'));
      tr.append(name);

      const halo = document.createElement('td');
      halo.className = 'mono';
      if (row.haloId) halo.append(text('span', `Halo ${row.haloId}`));
      else halo.append(text('span', 'not joined', 'muted'));
      tr.append(halo);

      // Where the row came from, not where its fields came from: a
      // client somebody typed in is the case this screen exists for.
      tr.append(text('td', row.source === 'halo' ? 'imported from Halo'
        : row.isSelf ? 'made when this tenant was set up'
          : 'typed in here'));

      const synced = text('td', when(row.lastSyncedAt) ?? 'never synced');
      if (!row.lastSyncedAt) synced.className = 'muted';
      tr.append(synced);

      const action = document.createElement('td');
      if (can('clients:setup')) {
        action.append(cpButton(row.haloId ? 'Change' : 'Join',
          () => openHaloLinkPicker(row, row.haloId, redraw)));
        if (row.haloId) {
          action.append(cpButton('Unlink', () => unlinkFromHalo(row, redraw), 'small danger'));
        }
      }
      tr.append(action);
      body.append(tr);
    }
    t.append(body);
    card.append(t);
  };

  if (loose.length === 0) {
    card.append(cpEmpty(
      'Every client here is joined to Halo',
      'Including our own company. Nothing on this screen needs doing.',
    ));
  } else {
    table(loose, loose.length === 1
      ? 'One client is not joined to anything in Halo.'
      : `${loose.length} clients are not joined to anything in Halo.`);
  }

  const toggle = document.createElement('div');
  toggle.className = 'toolbar';
  toggle.append(cpButton(
    state.haloMap.showAll ? 'Hide the joined ones' : `Show the ${joined.length} already joined`,
    () => { state.haloMap.showAll = !state.haloMap.showAll; redraw(); },
  ));
  card.append(toggle);

  if (state.haloMap.showAll) table(joined, 'Joined to Halo, and kept up to date by the import.');
}

async function showImport(key) {
  state.import.key = key;
  state.import.view = 'import';
  drawIntegrationTabs();

  for (const which of ['clients', 'assets', 'agents', 'contacts']) {
    $(`import-config-${which}`).hidden = which !== key;
  }

  const head = $('import-head');
  head.replaceChildren(text('p', 'Reading...', 'muted'));
  $('import-schedule').replaceChildren();
  $('import-runs').replaceChildren();

  let detail;
  try {
    detail = await api(`/api/sync/imports/${key}`);
  } catch (err) {
    head.replaceChildren();
    const block = document.createElement('div');
    block.className = 'preview-block warn';
    block.append(text('strong', err.message));
    head.append(block);
    return;
  }

  state.import.versions[key] = detail.version;

  const card = document.createElement('div');
  card.className = 'card';
  card.append(text('h2', detail.name));
  card.append(text('p', detail.reads, 'muted'));

  // Three reasons nothing can run, kept apart, because each is fixed in a
  // different place.
  if (!detail.connected) {
    const warn = document.createElement('div');
    warn.className = 'notice warn';
    warn.textContent = 'This is not connected, so nothing can run. Credentials is the tab above.';
    card.append(warn);
  } else if (detail.blockedBecause === 'notEnabled') {
    const warn = document.createElement('div');
    warn.className = 'notice';
    warn.textContent = `${detail.name} is turned off for this integration, which is a choice rather than a gap. Setup, then "What to read from it", is where that changes.`;
    card.append(warn);
  } else if (detail.blockedBecause === 'notConfigured') {
    const warn = document.createElement('div');
    warn.className = 'notice warn';
    warn.append(text('div',
      `${detail.name} has to be set up before it runs for the first time.`));
    for (const item of detail.outstanding ?? []) {
      warn.append(text('div', `${item.label}. ${item.why}`, 'muted'));
    }
    card.append(warn);
  }
  head.replaceChildren(card);

  drawImportSchedule(detail);
  drawImportRuns(detail);

  // The configuration each import needs is filled by the screen that owns
  // it, so there is one of each rather than two that nearly agree.
  if (key === 'clients') loadImportFilter();
  // The type map reads the same counts the Assets screen does, so both are
  // loaded here. The map is what this screen owns; the type list is not.
  if (key === 'assets') { loadAssetFilter(); loadTypeMap(); }
  if (key === 'agents') loadAgentMap();
  if (key === 'contacts') loadContactFilter();
}

function drawImportSchedule(detail) {
  const holder = $('import-schedule');
  const card = document.createElement('div');
  card.className = 'card';

  const h = document.createElement('h2');
  h.append(text('span', 'Schedule '));
  // Off, on but never saved, and on are three different facts.
  const chip = detail.schedule.enabled
    ? text('span', detail.isDefault ? 'on, never saved' : 'on', 'chip ok')
    : text('span', detail.isDefault ? 'off, never set up' : 'off', 'chip warn');
  h.append(chip);
  card.append(h);
  card.append(text('p', detail.nextRun, 'muted hint'));

  const enabledWrap = document.createElement('label');
  enabledWrap.className = 'inline';
  const enabled = document.createElement('input');
  enabled.type = 'checkbox';
  enabled.checked = detail.schedule.enabled;
  enabledWrap.append(enabled, text('span', ` Run ${detail.name.toLowerCase()} automatically`));
  card.append(enabledWrap);

  // Which days, because not every read wants to be nightly.
  //
  // Glyn, 08/12/2026, on the registrar: "Should it not cache and be on a
  // sync schedule every week for example?" A domain expiry moves on the
  // scale of months, so asking every night is 364 reads a year to learn
  // nothing. Nightly stays the default for everything that had it.
  //
  // This control has to exist before the weekly default is safe. A form
  // that saved enabled and hour and nothing else would normalise the
  // missing days back to every day, and a weekly read would quietly
  // become a nightly one the first time somebody changed the hour.
  const days = new Map();
  const daysWrap = document.createElement('div');
  daysWrap.className = 'days';
  daysWrap.append(text('span', 'Days', 'field-label'));
  const row = document.createElement('div');
  row.className = 'day-row';
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const chosenDays = Array.isArray(detail.schedule.days)
    ? detail.schedule.days
    : [0, 1, 2, 3, 4, 5, 6];
  for (let d = 0; d < 7; d += 1) {
    const label = document.createElement('label');
    label.className = 'inline';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = chosenDays.includes(d);
    days.set(d, box);
    label.append(box, text('span', ` ${DAY_NAMES[d]}`));
    row.append(label);
  }
  daysWrap.append(row);
  card.append(daysWrap);

  const hourLabel = document.createElement('label');
  hourLabel.append(text('span', 'Hour, local time'));
  const hours = document.createElement('select');
  for (let h24 = 0; h24 < 24; h24 += 1) {
    const option = document.createElement('option');
    option.value = String(h24);
    option.textContent = `${String(h24).padStart(2, '0')}:00`;
    if (h24 === detail.schedule.hour) option.selected = true;
    hours.append(option);
  }
  hourLabel.append(hours);
  card.append(hourLabel);
  card.append(text('p', `Times are ${detail.schedule.timezone}.`, 'muted hint'));

  const bar = document.createElement('div');
  bar.className = 'toolbar';

  const save = text('button', 'Save schedule', 'small');
  save.type = 'button';
  save.addEventListener('click', async () => {
    const chosen = [...days.entries()].filter(([, box]) => box.checked).map(([d]) => d);
    if (chosen.length === 0) {
      // A schedule with no days is a schedule that never runs, which is a
      // confusing way of writing off. The off switch is right there.
      toast('Pick at least one day, or switch the schedule off.', 'warn');
      return;
    }
    try {
      const saved = await api(`/api/sync/imports/${detail.key}/schedule`, {
        method: 'PUT',
        body: {
          schedule: {
            enabled: enabled.checked,
            hour: Number.parseInt(hours.value, 10),
            days: chosen,
            // Sent back as it came. The server normalises an absent
            // timezone to the default, which is the same value today and
            // would quietly move somebody's schedule the day it is not.
            timezone: detail.schedule.timezone,
          },
          version: state.import.versions[detail.key],
        },
      });
      state.import.versions[detail.key] = saved.version;
      toast('Schedule saved');
      showImport(detail.key);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });

  const run = text('button', detail.running ? 'It is running' : 'Run now', 'small');
  run.type = 'button';
  // The server refuses as well. This only stops somebody pressing a
  // button that was always going to say no.
  run.disabled = detail.running || !detail.connected || detail.canRun === false;
  run.addEventListener('click', async () => {
    run.disabled = true;
    run.textContent = 'Running...';
    try {
      const result = await api(`/api/sync/imports/${detail.key}/run`, { method: 'POST' });
      toast(result.ok ? `${detail.name} done` : `Run failed: ${result.error}`, result.ok ? 'ok' : 'bad');
    } catch (err) {
      toast(err.payload?.error ?? err.message, 'bad');
    } finally {
      showImport(detail.key);
      if (detail.key === 'clients') loadClients();
    }
  });

  bar.append(save, run);
  card.append(bar);
  holder.replaceChildren(card);
}

// What a run did, in that run's own words. A failed run says why, because
// that row is the only witness at 3am.
function describeRun(run) {
  if (run.error) return run.error;
  if (run.outcome === 'running') return 'in progress';
  const d = run.detail ?? {};
  if (run.kind === 'client_import') {
    return `${d.clientsCreated ?? 0} clients created, ${d.clientsUpdated ?? 0} updated, ${d.sitesCreated ?? 0} sites created`;
  }
  if (run.kind === 'asset_import') {
    return `${d.created ?? 0} created, ${d.updated ?? 0} updated, ${d.missing ?? 0} no longer in Halo`;
  }
  if (run.kind === 'agent_import') {
    return `${d.agentsMatched ?? 0} matched, ${d.teamsSet ?? 0} teams set, ${d.leftAlone ?? 0} left alone`;
  }
  const bits = Object.entries(d).map(([k, v]) => `${k} ${v}`);
  return bits.length ? bits.join(', ') : 'nothing recorded';
}

function drawImportRuns(detail) {
  const holder = $('import-runs');
  const card = document.createElement('div');
  card.className = 'card flush';

  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const heading of ['Run', 'Started', 'Outcome', 'What it did']) hr.append(text('th', heading));
  thead.append(hr);
  table.append(thead);

  const tbody = document.createElement('tbody');
  for (const run of detail.runs) {
    const tr = document.createElement('tr');
    tr.append(text('td', run.trigger === 'schedule' ? `scheduled ${run.runDate}` : 'manual'));
    tr.append(text('td', when(run.startedAt) ?? '', 'when'));

    const outcome = document.createElement('td');
    const tone = run.outcome === 'ok' ? 'ok' : (run.outcome === 'running' ? '' : 'bad');
    outcome.append(text('span', run.outcome, `chip ${tone}`.trim()));
    tr.append(outcome);

    tr.append(text('td', describeRun(run), run.error ? 'mono' : 'mono muted'));
    tbody.append(tr);
  }
  table.append(tbody);
  card.append(table);

  if (detail.runs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    emptyState(empty, 'This has never run',
      'Which is not the same as it having run and found nothing. Every run is recorded here, including the ones that fail.');
    card.append(empty);
  }
  holder.replaceChildren(card);
}

// The contact filter, shown with the contact import because it is the
// decision that import is useless without. Halo holds 29,878 contacts and
// 44% of them have no email address.
// Which assets come in. Halo holds 7,939 against managed clients and 2,996
// of them are decommissioned, so without this the first run brings in an
// archive and calls it an asset list.
async function loadAssetFilter() {
  const holder = $('asset-filter');
  holder.replaceChildren(text('p', 'Reading...', 'muted'));

  let saved;
  try {
    saved = await api('/api/assets/import/filter');
  } catch (err) {
    holder.replaceChildren(text('p', err.message, 'muted'));
    return;
  }
  state.import.assetFilterVersion = saved.version;

  const card = document.createElement('div');
  card.className = 'card';
  const h = document.createElement('h2');
  h.append(text('span', 'Which assets come in '));
  h.append(text('span', saved.isDefault ? 'never saved' : 'saved', `chip ${saved.isDefault ? 'warn' : 'ok'}`));
  card.append(h);
  card.append(text('p',
    'Only the clients VersionFour manages, always, and only their assets. These switches decide which of those. Nothing is written until a run happens, and what was left out is counted with the reason.',
    'muted'));

  const boxes = {};
  const switches = [
    ['includeInactive', 'Bring in assets Halo has marked inactive, which is a decommissioned device rather than a missing one'],
    ['includeExcludedTypes', 'Bring in assets whose Halo type is excluded on the type map, flagged rather than dropped'],
  ];
  for (const [key, label] of switches) {
    const wrap = document.createElement('label');
    wrap.className = 'checkbox';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = saved.filter[key] === true;
    boxes[key] = box;
    wrap.append(box, text('span', label));
    card.append(wrap);
  }

  card.append(text('p',
    'Turning one off later does not reach back and remove what a looser filter already brought in. A filter decides what arrives.',
    'muted hint'));

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  const save = text('button', 'Save filter', 'small');
  save.type = 'button';
  save.addEventListener('click', async () => {
    try {
      const filter = Object.fromEntries(
        Object.entries(boxes).map(([key, box]) => [key, box.checked]),
      );
      const result = await api('/api/assets/import/filter', {
        method: 'PUT', body: { filter, version: state.import.assetFilterVersion },
      });
      state.import.assetFilterVersion = result.version;
      toast('Filter saved', 'ok');
      showImport('assets');
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  bar.append(save);
  card.append(bar);
  holder.replaceChildren(card);
}

async function loadContactFilter() {
  const holder = $('import-config-contacts');
  holder.replaceChildren(text('p', 'Reading...', 'muted'));

  let saved;
  try {
    saved = await api('/api/contacts/import/filter');
  } catch (err) {
    holder.replaceChildren(text('p', err.message, 'muted'));
    return;
  }
  state.import.contactFilterVersion = saved.version;

  const card = document.createElement('div');
  card.className = 'card';
  const h = document.createElement('h2');
  h.append(text('span', 'Which contacts come in '));
  h.append(text('span', saved.isDefault ? 'never saved' : 'saved', `chip ${saved.isDefault ? 'warn' : 'ok'}`));
  card.append(h);
  card.append(text('p',
    'Only the clients VersionFour manages, always. These switches decide which of their people. Nothing is written until a run happens, and what was left out is listed with the reason.',
    'muted'));
  card.append(text('p',
    'Halo has no field for an API user. It has a service account flag somebody ticks, which covers most of them and misses things like Team Board Room System. The last switch guesses from the name instead, so it is off by default and everything it catches is listed by name.',
    'muted'));

  const boxes = {};
  const switches = [
    ['includeInactive', 'Bring in people Halo says have left'],
    ['includeServiceAccounts', 'Bring in service accounts and shared mailboxes, as flagged in Halo'],
    ['excludeAutomated', 'Also leave out anything that looks automated from its name: API, scanner, no-reply, board room'],
    ['importantOnly', 'Only the contacts Halo flags as important'],
    ['requireEmail', 'Leave out anybody with no email address in Halo'],
  ];
  for (const [key, label] of switches) {
    const wrap = document.createElement('label');
    wrap.className = 'checkbox';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = saved.filter[key] === true;
    boxes[key] = box;
    wrap.append(box, text('span', label));
    card.append(wrap);
  }

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  const save = text('button', 'Save filter', 'small');
  save.type = 'button';
  save.addEventListener('click', async () => {
    try {
      const filter = Object.fromEntries(
        Object.entries(boxes).map(([key, box]) => [key, box.checked]),
      );
      const result = await api('/api/contacts/import/filter', {
        method: 'PUT', body: { filter, version: state.import.contactFilterVersion },
      });
      state.import.contactFilterVersion = result.version;
      toast('Filter saved', 'ok');
      loadContactFilter();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });

  const preview = text('button', 'Preview the contact import', 'primary');
  preview.type = 'button';
  preview.addEventListener('click', async () => {
    preview.disabled = true;
    preview.textContent = 'Reading Halo...';
    try {
      drawContactPreview(holder, await api('/api/contacts/import/preview', { method: 'POST' }));
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      preview.disabled = false;
      preview.textContent = 'Preview the contact import';
    }
  });

  bar.append(save, preview);
  card.append(bar);
  holder.replaceChildren(card);
}

function drawContactPreview(holder, preview) {
  const card = document.createElement('div');
  card.className = 'card';
  card.append(text('h2', 'What would change'));

  const counts = document.createElement('div');
  counts.className = 'stat-row';
  counts.append(
    stat(preview.counts.fetched, 'read from Halo'),
    stat(preview.counts.create, 'new', preview.counts.create ? 'ok' : ''),
    stat(preview.counts.update, 'changed', preview.counts.update ? 'warn' : ''),
    stat(preview.counts.unchanged, 'already right'),
    stat(preview.counts.excluded, 'left out'),
    stat(preview.counts.missing, 'here and not in Halo',
      preview.counts.missing ? 'warn' : ''),
  );
  card.append(counts);
  card.append(text('p', `${preview.clientsSwept} clients asked.`, 'muted'));

  if (preview.failed?.length) {
    const warn = document.createElement('div');
    warn.className = 'notice warn';
    warn.textContent = `${preview.failed.length} clients would not load, so their contacts are not in these numbers.`;
    card.append(warn);
  }

  const list = (title, rows, capped, shape) => {
    if (!rows.length) return;
    card.append(text('h3', `${title} (${rows.length}${capped ? ' shown' : ''})`));
    const ul = document.createElement('ul');
    for (const row of rows) ul.append(text('li', shape(row)));
    card.append(ul);
    // A capped list that looks complete is the same lie as a stale page
    // that looks fresh.
    if (capped) card.append(text('p', 'The counts above are exact. This list is the first hundred.', 'muted'));
  };

  list('New', preview.create, preview.capped?.create,
    (r) => `${r.name}${r.email ? ` (${r.email})` : ', no email'}${r.keyContact ? ', key contact' : ''}`);
  list('Changing', preview.update, preview.capped?.update,
    (r) => `${r.name}: ${(r.changes ?? []).join(', ')}`);
  list('Here and not in Halo', preview.missing, preview.capped?.missing,
    (r) => `${r.name}. Not removed: Halo may simply not have returned them.`);

  // Tightening a filter does not reach back. Somebody who ticks a switch
  // expecting the board rooms to disappear needs telling that they stay.
  if (preview.nowExcluded?.length) {
    card.append(text('h3', `Already here, and the filter would now leave them out (${preview.counts.nowExcluded})`));
    card.append(text('p',
      'These stay exactly as they are. A filter decides what comes in, it does not reach back and remove what a looser one already brought. Remove them on the client if you want them gone.',
      'muted'));
    const ul = document.createElement('ul');
    for (const row of preview.nowExcluded) ul.append(text('li', `${row.name}: ${row.text}`));
    card.append(ul);
  }

  if (preview.duplicateCount) {
    card.append(text('h3', `The same address more than once in Halo (${preview.duplicateCount})`));
    card.append(text('p',
      'Both come in, because Halo has both records and collapsing them here would be inventing a decision nobody took. The fix is in Halo.',
      'muted'));
    const ul = document.createElement('ul');
    for (const row of preview.duplicates) ul.append(text('li', `${row.email}: ${row.count} records, ${row.names.join(' and ')}`));
    card.append(ul);
  }

  if (preview.excluded?.length) {
    card.append(text('h3', 'Left out, and why'));
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const h of ['Reason', 'How many', 'For example']) hr.append(text('th', h));
    thead.append(hr);
    table.append(thead);
    const tbody = document.createElement('tbody');
    for (const row of preview.excluded) {
      const tr = document.createElement('tr');
      tr.append(text('td', row.text));
      tr.append(text('td', String(row.count), 'mono'));
      tr.append(text('td', row.sample.join(', '), 'muted'));
      if (row.everyOne) tr.lastChild.append(text('div', 'Every one of them, because this one is a guess.', 'unwritten'));
      tbody.append(tr);
    }
    table.append(tbody);
    card.append(table);
  }

  card.append(text('p',
    'Nothing has been written. Run now, above, is what applies it.',
    'muted'));
  holder.append(card);
}

// The Halo team map, shown with the agent import because it is the
// decision that import is useless without.
//
// Everything is changed on the screen and saved once. Fourteen teams is
// one decision made fourteen times, and saving each on its own is
// fourteen chances to be interrupted halfway through.
async function loadAgentMap() {
  const holder = $('import-config-agents');
  holder.replaceChildren(text('p', 'Reading Halo...', 'muted'));

  let preview;
  try {
    preview = await api('/api/users/agent-sync');
  } catch (err) {
    holder.replaceChildren();
    const block = document.createElement('div');
    block.className = 'preview-block warn';
    block.append(text('strong', err.message));
    holder.append(block);
    return;
  }

  const card = document.createElement('div');
  card.className = 'card';
  card.append(text('h2', 'What Halo calls a team, and what we call it'));
  card.append(text('p',
    'Halo routes tickets, our teams say who is accountable, and they are not the same list. Change as many as you like and save once.',
    'muted'));

  const sum = preview.mapSummary ?? {};
  const counts = document.createElement('div');
  counts.className = 'stat-row';
  counts.append(
    stat(preview.liveAgentCount ?? preview.agentCount, 'agents still here'),
    stat(preview.matched, 'matched to an account here', preview.matched ? 'ok' : 'warn'),
    stat(preview.willSet.length, 'teams this would set', preview.willSet.length ? 'ok' : ''),
    stat(sum.undecided ?? 0, 'teams undecided', (sum.undecided ?? 0) ? 'warn' : ''),
    stat(sum.ignored ?? 0, 'teams ignored'),
  );
  card.append(counts);

  if (preview.ignoredAgents) {
    card.append(text('p',
      `${preview.ignoredAgents} agent${preview.ignoredAgents === 1 ? ' is' : 's are'} on an ignored team (${(preview.ignoredTeams ?? []).join(', ')}), and not in any of these numbers.`,
      'muted'));
  }

  // Everything the rows need, held here until Save. Nothing is written
  // until somebody presses it.
  const pending = new Map();

  const bar = document.createElement('div');
  bar.className = 'toolbar';

  // Same shape as the asset type map: a suggestion is a prompt, and
  // accepting all of them at once is the whole point of suggesting.
  const waiting = sum.suggestionsWaiting ?? 0;
  const acceptAll = text('button', `Accept all ${waiting} suggestions`, 'small primary');
  acceptAll.type = 'button';
  acceptAll.hidden = waiting === 0;
  card.append(bar);

  const rows = [];
  for (const row of preview.haloTeams) {
    const line = document.createElement('div');
    line.className = 'map-row';

    const left = document.createElement('div');
    left.append(text('strong', row.name));
    left.append(text('div',
      `${row.agents} agent${row.agents === 1 ? '' : 's'}${row.sample.length ? `: ${row.sample.join(', ')}` : ''}`,
      'muted'));

    // Four states, kept apart, and a suggestion is none of them.
    if (row.ignored) left.append(text('div', 'Ignored: these agents are not looked at', 'muted'));
    else if (row.decided && !row.teamId) left.append(text('div', 'Deliberately mapped to nothing', 'muted'));
    else if (!row.decided && row.suggestedTeamName) {
      left.append(text('div', `Suggested: ${row.suggestedTeamName}, because ${row.suggestionReason}`, 'intro'));
    } else if (!row.decided) {
      left.append(text('div',
        row.deliberatelyUnsuggested
          ? `Nothing suggested: ${row.suggestionReason}`
          : 'Nobody has decided this one',
        'unwritten'));
    }
    line.append(left);

    const select = document.createElement('select');
    const undecided = text('option', 'Not decided');
    undecided.value = '';
    select.append(undecided);
    const nothing = text('option', 'Maps to nothing');
    nothing.value = 'nothing';
    select.append(nothing);
    const ignore = text('option', 'Ignore this team entirely');
    ignore.value = 'ignore';
    select.append(ignore);
    for (const team of preview.teams) {
      const option = document.createElement('option');
      option.value = `team:${team.id}`;
      option.textContent = team.name;
      select.append(option);
    }

    const current = row.ignored ? 'ignore'
      : (row.decided ? (row.teamId ? `team:${row.teamId}` : 'nothing') : '');
    select.value = current;

    const mark = () => {
      if (select.value === current) pending.delete(row.name);
      else pending.set(row.name, select.value);
      save.disabled = pending.size === 0;
      save.textContent = pending.size
        ? `Save ${pending.size} change${pending.size === 1 ? '' : 's'}`
        : 'Nothing to save';
      line.classList.toggle('is-changed', select.value !== current);
    };
    select.addEventListener('change', mark);
    line.append(select);
    rows.push({ row, select, mark });
    card.append(line);
  }

  const save = text('button', 'Nothing to save', 'primary');
  save.type = 'button';
  save.disabled = true;
  save.addEventListener('click', async () => {
    const mappings = [...pending.entries()].map(([haloTeamName, value]) => {
      if (value === '') return { haloTeamName, remove: true };
      if (value === 'ignore') return { haloTeamName, ignored: true };
      if (value === 'nothing') return { haloTeamName, teamId: null };
      return { haloTeamName, teamId: value.slice('team:'.length) };
    });
    save.disabled = true;
    save.textContent = 'Saving...';
    try {
      const result = await api('/api/users/halo-teams/bulk', { method: 'PUT', body: { mappings } });
      toast(`${result.saved} saved, ${result.removed} put back to undecided`, 'ok');
      loadAgentMap();
    } catch (err) {
      toast(err.message, 'bad');
      save.disabled = false;
    }
  });

  acceptAll.addEventListener('click', () => {
    for (const { row, select, mark } of rows) {
      if (row.decided || !row.suggestedTeamId) continue;
      select.value = `team:${row.suggestedTeamId}`;
      mark();
    }
    // Still not written. A suggestion accepted is a decision made, and a
    // decision made is still a thing somebody presses Save on.
    toast('Filled in. Nothing is written until you save.', 'ok');
  });

  bar.append(acceptAll, save);

  if (!preview.teams.length) {
    card.append(text('p',
      'There are no teams to map onto yet. Admin, Teams is where they are typed, and until one exists every row here can only be nothing or ignored.',
      'unwritten'));
  }
  if (!preview.haloTeams.length) {
    card.append(text('p',
      'No agent still at Lindentech has a team on their Halo record.',
      'unwritten'));
  }

  holder.replaceChildren(card);
}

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

// --- integrations -------------------------------------------------------
//
// One screen, two levels. Integrations and Import were two screens, and
// an integration's setup, its mapping and its imports were spread
// across both of them with a third screen for the mapping at one point.
// Glyn: "do we want to combine integrations and imports... Then you
// select the integration that takes you to say the HaloPSA page. This
// has lhs tabs for setup, import and maybe other settings or things.
// Keeps it clean and navigation easy to follow."
//
// So: a catalogue grouped by what kind of system it is, and one page
// per integration with its own tabs, in the order you need them.
// Connect it, join its records to our clients, then run what it reads.
//
// Adding a vendor is a catalogue row and, if it reads anything, a block
// in sync/imports.js. It is never a new screen.

state.integrations = { open: null, adopted: false, catalogue: [], saved: [], logos: null };

// The import layout is moved in here rather than rebuilt, so it keeps
// its markup and its wiring. Same reasoning as the admin sections: a
// second nearly identical screen is how two screens drift apart, and
// the first thing to drift is always the wording of an empty state.
function adoptIntegrationPage() {
  if (state.integrations.adopted) return;
  const layout = document.querySelector('#view-import .client-layout');
  if (layout) $('integration-page').append(layout);
  state.integrations.adopted = true;
}

async function loadConnectors() {
  adoptIntegrationPage();
  adoptImportConfig();

  let result;
  try {
    // The credentials and what each integration is set to read. One
    // screen needs both, which is the whole argument for one screen.
    const [connectors, sync, logos] = await Promise.all([
      api('/api/connectors'),
      api('/api/sync').catch(() => ({ integrations: [] })),
      // Which vendors we hold a mark for. Fetched once and kept: a
      // screen without it still draws, with the coloured initials.
      state.integrations.logos
        ? Promise.resolve(state.integrations.logos)
        : api('/logos/logos.json').catch(() => ({})),
    ]);
    state.integrations.logos = logos;
    result = connectors;
    state.import.integrations = sync.integrations;
    state.integrations.catalogue = connectors.catalogue ?? [];
    state.integrations.saved = connectors.saved ?? [];
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  // Coming back to the screen with one already open keeps it open.
  if (state.integrations.open) return openIntegration(state.integrations.open);
  return drawIntegrationCatalogue();
}

function savedFor(provider) {
  return state.integrations.saved.find((row) => row.provider === provider) ?? null;
}

function importsFor(provider) {
  return (state.import.integrations ?? []).find((i) => i.key === provider) ?? null;
}

// --- the catalogue ------------------------------------------------------

function drawIntegrationCatalogue() {
  state.integrations.open = null;
  setRoute('admin', 'integrations');
  $('integration-page').hidden = true;
  const host = $('connector-catalogue');
  host.hidden = false;
  host.replaceChildren();

  const byCategory = new Map();
  for (const entry of state.integrations.catalogue) {
    const category = entry.category ?? 'Other';
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category).push(entry);
  }

  const ordered = [
    ...IMPORT_CATEGORIES,
    ...[...byCategory.keys()].filter((c) => !IMPORT_CATEGORIES.includes(c)).sort(),
  ];
  for (const category of ordered) {
    const group = byCategory.get(category);
    if (!group) continue;

    const head = document.createElement('div');
    head.className = 'section-head';
    head.append(text('h2', category));
    host.append(head);

    const grid = document.createElement('div');
    grid.className = 'app-grid';
    for (const entry of group) grid.append(integrationCard(entry));
    host.append(grid);
  }
}

function integrationCard(entry) {
  const saved = savedFor(entry.provider);
  const integration = importsFor(entry.provider);

  // A card you can open is a button. One that is not built yet is not,
  // because a button that does nothing is worse than no button.
  const card = document.createElement(entry.available ? 'button' : 'div');
  card.className = `app-card${entry.available ? ' is-open' : ' soon'}`;
  if (entry.available) {
    card.type = 'button';
    card.addEventListener('click', () => openIntegration(entry.provider));
  }

  const head = document.createElement('div');
  head.className = 'app-head';
  head.append(integrationMark({ name: entry.label, category: entry.category, key: entry.provider }));
  head.append(text('span', entry.label, 'app-name'));
  if (!entry.available) head.append(text('span', entry.phase ?? 'planned', 'chip'));
  card.append(head);

  card.append(text('p', entry.blurb, 'muted'));

  // Absent is not empty: never tested and tested-and-fine must not read
  // the same.
  if (!entry.available) {
    card.append(text('div', 'Not built yet.', 'app-state'));
  } else if (!saved) {
    card.append(text('div', 'Not connected.', 'app-state'));
  } else if (saved.lastTestedAt) {
    const ok = saved.lastTestOk;
    card.append(text('div',
      `${ok ? 'Connected' : 'Last attempt failed'} ${when(saved.lastTestedAt)}${saved.lastTestDetail ? ` and ${saved.lastTestDetail}` : ''}`,
      `app-state ${ok ? 'ok' : 'bad'}`));
  } else {
    card.append(text('div', 'Saved, never tested from here.', 'app-state'));
  }

  if (entry.available && saved && integration?.imports?.length) {
    card.append(text('div',
      integration.asked
        ? `Importing ${integration.imports.filter((i) => i.enabled).map((i) => i.name.toLowerCase()).join(', ') || 'nothing'}.`
        : 'Nothing chosen to import yet.',
      `app-state${integration.asked ? '' : ' bad'}`));
  }

  return card;
}

// --- one integration ----------------------------------------------------

// Pages an integration has that are not an import: a mapping or a
// reading rather than a job. Nothing is scheduled and nothing is written
// until a person presses something on them.
//
// Keyed by provider, and the key carries its own prefix, because the two
// in here are drawn by different code and the prefix is how the router
// knows which.
const EXTRA_TABS = {
  synergy: [
    { key: 'registrar:domains', name: 'Domains' },
    { key: 'registrar:certificates', name: 'SSL certificates' },
  ],
  whm: [
    { key: 'hosting:accounts', name: 'Accounts and zones' },
  ],
};

// Every integration is set up the same way and in the same order. Glyn,
// 09/12/2026: "when setting up integrations, I want it to be
// standardised. So, in admin, connection, then mappings then import
// schedules etc. consistency in design and experience."
//
// So the rail is three groups, always in this order, and a tab says
// which group it is in rather than each vendor pushing its own pages on
// in its own order. A vendor page that lines its records up against our
// clients is a mapping whatever that vendor calls it, and it belongs in
// the same place on the screen as everybody else's.
const TAB_GROUPS = Object.freeze(['Connection', 'Mappings', 'Import schedules']);

function integrationTabs(provider) {
  const entry = state.integrations.catalogue.find((e) => e.provider === provider) ?? null;
  const integration = importsFor(provider);

  // The order is the order the work happens in. Connect it, say which of
  // its records are whose, then decide what runs and when.
  const tabs = [{ key: 'connection', name: 'Credentials', group: 'Connection' }];

  // Clients first inside Mappings, because the rest of a vendor's
  // records reach a client through one.
  if (integration?.joins) tabs.push({ key: 'mapping', name: 'Client matching', group: 'Mappings' });

  // Pages an integration has that are not an import. Synergy's two and
  // WHM's one are mappings and readings rather than jobs: nothing is
  // scheduled and nothing is written until a person presses something.
  for (const extra of (EXTRA_TABS[provider] ?? [])) tabs.push({ ...extra, group: 'Mappings' });

  for (const row of integration?.imports ?? []) {
    tabs.push({
      key: `import:${row.key}`,
      name: row.name,
      enabled: row.enabled,
      group: 'Import schedules',
    });
  }
  return { entry, integration, tabs };
}

async function openIntegration(provider, tab = null) {
  // A tab named in the address arrives without its prefix.
  for (const prefix of ['registrar', 'hosting']) {
    if (tab && (EXTRA_TABS[provider] ?? []).some((t) => t.key === `${prefix}:${tab}`)) {
      tab = `${prefix}:${tab}`;
    }
  }
  const { entry, integration, tabs } = integrationTabs(provider);
  if (!entry) return drawIntegrationCatalogue();

  // Which one was open before, so coming back to the same integration
  // lands on the tab you left and opening a different one starts at
  // Setup. The import state is shared, so without this the first
  // integration you open would land on whichever import was last
  // looked at, which is the wrong tab and a different vendor's.
  const wasOpen = state.integrations.open;
  state.integrations.open = provider;
  $('connector-catalogue').hidden = true;
  $('integration-page').hidden = false;

  const head = $('integration-head');
  head.replaceChildren();

  const back = document.createElement('button');
  back.className = 'link';
  back.type = 'button';
  back.textContent = 'All integrations';
  back.addEventListener('click', () => drawIntegrationCatalogue());
  head.append(back);

  const title = document.createElement('div');
  title.className = 'page-head';
  const h = document.createElement('h1');
  h.append(integrationMark({ name: entry.label, category: entry.category, key: entry.provider }), text('span', entry.label));
  title.append(h);
  head.append(title);
  head.append(text('p', entry.blurb, 'lede'));

  // Which tab. Whatever was asked for, else the one already open if it
  // still exists, else the first.
  const previous = currentIntegrationTab();
  const wanted = tab
    ?? ((wasOpen === provider && tabs.some((t) => t.key === previous)) ? previous : null)
    ?? tabs[0].key;

  return showIntegrationTab(provider, wanted);
}

function currentIntegrationTab() {
  if (state.import.view === 'registrar') return `registrar:${state.registrar.tab}`;
  if (state.import.view === 'hosting') return `hosting:${state.hosting.tab}`;
  if (state.import.view === 'mapping') return 'mapping';
  if (state.import.view === 'import') return `import:${state.import.key}`;
  return 'connection';
}

async function showIntegrationTab(provider, key) {
  setRoute('admin', 'integrations', provider, key.replace(/^(import|registrar|hosting):/, ''));
  if (key === 'connection') {
    state.import.view = 'connector';
    state.import.key = provider;
    drawIntegrationTabs();
    clearImportPane();
    return drawIntegrationSetup(provider);
  }
  if (key.startsWith('registrar:')) return showRegistrarTab(key.slice('registrar:'.length));
  if (key.startsWith('hosting:')) return showHostingTab(key.slice('hosting:'.length));
  if (key === 'mapping') return showImportSetup(provider);
  return showImport(key.slice('import:'.length));
}

function drawIntegrationTabs() {
  const nav = $('import-nav');
  nav.replaceChildren();

  const provider = state.integrations.open;
  if (!provider) return;
  const { integration, tabs } = integrationTabs(provider);
  const current = currentIntegrationTab();

  // The group headings, drawn in a fixed order and only where the group
  // has something in it. Always the same three words in the same three
  // places, so somebody who has set one integration up knows where they
  // are in the next one.
  let drawn = null;
  for (const tab of [...tabs].sort((a, b) => TAB_GROUPS.indexOf(a.group) - TAB_GROUPS.indexOf(b.group))) {
    if (tab.group !== drawn) {
      nav.append(text('div', tab.group, 'nav-group is-static'));
      drawn = tab.group;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-current', String(tab.key === current));
    // Turned off is a choice somebody made, so it is drawn quietly
    // rather than hidden. Hiding it would make the list look like all
    // there is.
    if (tab.key.startsWith('import:') && !tab.enabled) button.classList.add('is-soon');
    button.append(text('span', tab.name));
    if (tab.key !== 'connection' && integration && !integration.connected) {
      button.append(text('span', 'not connected', 'n'));
    } else if (tab.key.startsWith('import:') && !tab.enabled) {
      button.append(text('span', 'off', 'n'));
    }
    button.addEventListener('click', () => showIntegrationTab(provider, tab.key));
    nav.append(button);
  }

  // An integration the connector seam knows about but nothing reads
  // from yet. Said rather than left out, because "we have not built
  // that" and "that does not exist" are different facts.
  if (!integration?.imports?.length) {
    nav.append(text('div', 'nothing reads from it yet', 'nav-note'));
  }
}

// The Connection group's one tab: the credentials, and what to read with
// them. Two decisions, kept apart, because one is "can we" and the other
// is "should we".
function drawIntegrationSetup(provider) {
  const entry = state.integrations.catalogue.find((e) => e.provider === provider);
  const saved = savedFor(provider);
  const integration = importsFor(provider);

  const head = $('import-head');
  head.replaceChildren();

  const card = cpCard('Connection');
  card.append(text('p',
    'Read only: VersionFour documents infrastructure, it does not change it. The secret is encrypted before it is stored and never sent back to this screen.',
    'muted'));

  // What it is allowed to read, stated here rather than buried.
  if (entry.scopes?.length) {
    const scopes = document.createElement('div');
    scopes.className = 'scopes';
    for (const scope of entry.scopes) scopes.append(text('span', scope, 'chip'));
    card.append(scopes);
  }

  if (!entry.available) {
    card.append(cpEmpty(
      `${entry.label} is not built yet`,
      `It is in the connector list and planned for ${entry.phase ?? 'a later phase'}. A form here would silently do nothing.`,
    ));
    head.append(card);
    return;
  }

  // The same form the modal used, inline, because connecting is what
  // somebody came to this tab to do.
  card.append(integrationForm(entry, saved));
  head.append(card);

  if (!integration?.imports?.length) return;

  const what = cpCard('What to read from it');
  what.append(text('p',
    integration.asked
      ? `Importing ${integration.imports.filter((i) => i.enabled).map((i) => i.name.toLowerCase()).join(', ') || 'nothing'}.`
      : 'Nobody has been asked yet, which is not the same as everything being off.',
    integration.asked ? 'muted' : 'muted'));

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  const button = text('button', integration.asked ? 'Change what to import' : 'Choose what to import',
    integration.asked ? '' : 'primary');
  button.type = 'button';
  button.addEventListener('click', () => chooseImports(integration));
  bar.append(button);
  what.append(bar);
  head.append(what);
}

// Which of an integration's imports are turned on. Credentials say we can
// read it; this says what we want. An import nobody turned on is a choice
// rather than a gap, and the Import screen draws it as one.
async function chooseImports(integration) {
  const body = document.createElement('div');
  body.className = 'form';
  body.append(text('p',
    `What should VersionFour read from ${integration.name}? Only what you choose appears under Import, and nothing runs until you go there and set it up.`,
    'muted'));

  const boxes = {};
  for (const row of integration.imports) {
    const wrap = document.createElement('label');
    wrap.className = 'checkbox';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = row.enabled === true;
    boxes[row.key] = box;
    wrap.append(box, text('span', row.name));
    body.append(wrap);
    body.append(text('p', row.reads, 'muted hint'));
  }

  body.append(text('p',
    'Turning one off later does not remove what it already brought in. It stops it running.',
    'muted'));

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    const imports = Object.fromEntries(
      Object.entries(boxes).map(([key, box]) => [key, box.checked]),
    );
    try {
      await api(`/api/sync/integrations/${integration.key}/imports`, {
        method: 'PUT', body: { imports },
      });
      closeModal();
      toast('Saved', 'ok');
      // Both screens read from the same list, so both are refreshed.
      state.import.integrations = (await api('/api/sync')).integrations;
      loadConnectors();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);
  openModal(integration.name, body);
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
  if (!state.usersWired) {
    $('agents-sync-open').addEventListener('click', toggleAgentSync);
    $('access-levels-open').addEventListener('click', openAccessLevels);
    state.usersWired = true;
  }
  const body = $('user-rows');
  let result;
  try {
    // The levels come with the page rather than being written into the
    // markup, so a level somebody invented this morning is in the
    // picker this afternoon.
    if (can('people:view')) await loadAccessLevels().catch(() => {});
    fillAccessLevelPicker();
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
    );

    // Nobody on a team, somebody placed by hand and somebody placed by the
    // Halo sync are three different facts, and the screen says which.
    const teamCell = document.createElement('td');
    if (user.teamName) {
      teamCell.append(text('span', user.teamName));
      teamCell.append(text('span',
        user.teamSource === 'halo' ? 'from Halo' : 'by hand',
        user.teamSource === 'halo' ? 'chip' : 'chip ok'));
    } else {
      teamCell.append(text('span', 'no team', 'muted'));
    }
    if (user.haloTeamName && user.haloTeamName !== user.teamName) {
      teamCell.append(text('div', `Halo says ${user.haloTeamName}`, 'muted'));
    }
    tr.append(teamCell);

    // The cell is the control. A level could be chosen when the account
    // was created and never again, so somebody promoted stayed a Member
    // until a second account was made for them. A fifth button in the
    // actions column would have been a fourth stacked line in every row,
    // and the place to change a fact is the place it is written.
    const levelCell = document.createElement('td');
    if (user.id === state.user.id) {
      levelCell.append(text('span', accessLevelName(user.accessLevel)));
    } else {
      const level = text('button', accessLevelName(user.accessLevel), 'link');
      level.type = 'button';
      level.title = 'Change what this account may do here';
      level.addEventListener('click', () => editAccessLevel(user));
      levelCell.append(level);
    }
    tr.append(levelCell);

    // The roles they hold, beside the access level and never merged with
    // it. A Member can be the Documentation Reviewer; an Administrator
    // can hold no role at all. Two columns, because they are two facts
    // and one of them is what the RACI reads.
    const rolesCell = document.createElement('td');
    if (user.roles?.length) {
      for (const role of user.roles) rolesCell.append(text('span', role.name, 'chip'));
    } else {
      rolesCell.append(text('span', 'none', 'muted'));
    }
    tr.append(rolesCell);

    // Which clients they may see, in the server's words. "Every client,
    // including new ones" and "six clients only" are different standing
    // permissions and the row has to say which, because the one that
    // keeps up with the client list is the one nobody will check again.
    const accessCell = document.createElement('td');
    const narrowed = user.clientAccess?.mode !== 'all';
    accessCell.append(text('span', user.clientAccessLabel ?? 'Every client',
      narrowed ? 'chip warn' : 'chip'));
    tr.append(accessCell);

    const statusCell = document.createElement('td');
    statusCell.append(text('span', user.status, `chip ${user.status === 'active' ? 'ok' : 'warn'}`));
    tr.append(statusCell);
    // Never signed in and signed in long ago are different facts.
    tr.append(text('td', when(user.lastLoginAt) ?? 'never', 'when muted'));

    const actions = document.createElement('td');
    const team = document.createElement('button');
    team.className = 'small';
    team.type = 'button';
    team.textContent = 'Team';
    team.addEventListener('click', () => editUserTeam(user));
    actions.append(team);
    const clients = document.createElement('button');
    clients.className = 'small';
    clients.type = 'button';
    clients.textContent = 'Clients';
    clients.addEventListener('click', () => editUserAccess(user));
    actions.append(clients);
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

// What the account may do here, which is not the roles they hold. The
// two are deliberately edited in different places: a promotion at work
// and a decision to trust somebody with the delete button are different
// decisions, made by different people, on different days.
// --- access levels ----------------------------------------------------------
//
// Glyn, 09/12/2026: "I think we will have other roles that determine
// permissions around what they can add, edit or view or delete in this
// platform."
//
// The catalogue of areas and verbs comes from the server with the levels,
// so this file never holds a list of what the permissions are. A new area
// appears here the day it appears in domain/permissions.js.

// The picker on the create form. Falls back to the two levels that have
// always existed, so the form is never a select with nothing in it.
function fillAccessLevelPicker() {
  const select = $('new-role');
  if (!select) return;
  const levels = state.accessLevels ?? ACCESS_LEVELS;
  select.replaceChildren();
  for (const level of levels) {
    const option = document.createElement('option');
    option.value = level.key;
    option.textContent = level.name;
    if (level.key === 'member') option.selected = true;
    select.append(option);
  }
}

async function loadAccessLevels() {
  const result = await api('/api/access-levels');
  state.accessLevels = result.levels;
  return result;
}

async function openAccessLevels() {
  let result;
  try {
    result = await loadAccessLevels();
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const body = document.createElement('div');
  body.append(text('p',
    'What an account may do here. Not the roles somebody holds: those are a '
    + 'job, they are set further down the People page, and they are what the '
    + 'RACI names.', 'muted'));

  const mayEdit = can('people:setup');

  for (const level of result.levels) {
    const card = document.createElement('div');
    card.className = 'card';

    const head = document.createElement('div');
    head.className = 'page-head';
    head.append(text('h3', level.name));

    // How many people are on it, said before anybody changes it. The
    // question asked halfway through narrowing a level is always "who is
    // this about to affect", and by then the screen has moved on.
    head.append(text('span',
      level.held === 0
        ? 'nobody is on this level'
        : `${level.held} account${level.held === 1 ? '' : 's'}`,
      level.held === 0 ? 'chip muted' : 'chip'));
    if (level.builtIn) head.append(text('span', 'built in', 'chip muted'));
    card.append(head);

    card.append(text('p', level.key, 'mono muted small'));
    // The level that holds everything says so in its own words below.
    // Printing the stored description as well said it twice, in two
    // slightly different ways, which reads as two facts.
    if (level.description && !level.holdsEverything) {
      card.append(text('p', level.description, 'muted'));
    }

    if (level.holdsEverything) {
      // Absent is not empty. This level has no permission rows at all,
      // and here that means everything rather than nothing, which is
      // exactly the kind of thing a screen must not leave to a guess.
      card.append(text('p',
        'Everything, including anything added to VersionFour later. That is '
        + 'held in code rather than as a list of ticks, so a new area is never '
        + 'missing from it, and it cannot be narrowed.', 'muted'));
    } else {
      card.append(text('p',
        `${level.summary.held} of ${level.summary.total} permissions.`, 'muted small'));
      card.append(permissionGrid(result.catalogue, level.permissions, false));
      if (mayEdit) {
        const bar = document.createElement('div');
        bar.className = 'toolbar';
        bar.append(cpButton('Change what it may do',
          () => editLevelPermissions(level, result.catalogue)));
        if (!level.builtIn) bar.append(cpButton('Remove', () => removeLevel(level)));
        card.append(bar);
      }
    }
    body.append(card);
  }

  if (mayEdit) {
    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const add = text('button', 'New level', 'primary');
    add.type = 'button';
    add.addEventListener('click', () => newLevel(result.catalogue, result.levels));
    actions.append(add);
    body.append(actions);
  }

  openModal('Access levels', body);
}

// The ticks. Read only when `editable` is false, which is how a level
// looks to somebody who may see it and not change it.
function permissionGrid(catalogue, held, editable) {
  const have = new Set(held ?? []);
  const wrap = document.createElement('div');
  wrap.className = 'permission-grid';

  let group = null;
  for (const area of catalogue.areas) {
    if (area.group !== group) {
      group = area.group;
      wrap.append(text('h4', group, 'permission-group'));
    }
    const row = document.createElement('div');
    row.className = 'permission-area';
    row.append(text('strong', area.name));
    if (area.blurb) row.append(text('p', area.blurb, 'muted small'));

    const ticks = document.createElement('div');
    ticks.className = 'permission-verbs';
    const boxes = [];
    for (const verb of area.verbs) {
      const key = `${area.key}:${verb}`;
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = have.has(key);
      box.disabled = !editable;
      box.dataset.permission = key;
      label.append(box, text('span', catalogue.verbWords[verb] ?? verb));
      ticks.append(label);
      boxes.push(box);
    }
    // One module at a time, because that is the unit people think in.
    // Glyn, 17/12/2026: "i would like to just give people access to the
    // plans tab and nothing else right now." Ticking five boxes across
    // nineteen areas to say that is how a level ends up wrong.
    if (editable) {
      const all = text('button', 'All', 'small quiet');
      all.type = 'button';
      all.addEventListener('click', () => { for (const box of boxes) box.checked = true; });
      const none = text('button', 'None', 'small quiet');
      none.type = 'button';
      none.addEventListener('click', () => { for (const box of boxes) box.checked = false; });
      ticks.append(all, none);
    }
    row.append(ticks);
    wrap.append(row);
  }
  return wrap;
}

function ticked(grid) {
  return [...grid.querySelectorAll('input[type="checkbox"]')]
    .filter((box) => box.checked)
    .map((box) => box.dataset.permission);
}

function editLevelPermissions(level, catalogue) {
  const body = document.createElement('div');
  body.append(text('p',
    `What an account on ${level.name} may do. Every one of these is checked `
    + 'again on the server, so a box left unticked is a 404 and not only a '
    + 'hidden button.', 'muted'));

  const grid = permissionGrid(catalogue, level.permissions, true);
  body.append(grid);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    try {
      await api(`/api/access-levels/${level.id}`, {
        method: 'PATCH',
        body: { version: level.version, permissions: ticked(grid) },
      });
      closeModal();
      toast(`${level.name} saved`, 'good');
      await openAccessLevels();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);
  openModal(level.name, body);
}

function newLevel(catalogue, levels) {
  const body = document.createElement('div');
  body.className = 'form';

  const nameWrap = document.createElement('label');
  nameWrap.append(text('span', 'Name'));
  const name = document.createElement('input');
  name.type = 'text';
  name.placeholder = 'Service desk';
  nameWrap.append(name);
  body.append(nameWrap);

  const keyWrap = document.createElement('label');
  keyWrap.append(text('span', 'Key'));
  const key = document.createElement('input');
  key.type = 'text';
  key.placeholder = 'service_desk';
  keyWrap.append(key);
  body.append(keyWrap);
  // Said before it is typed, not after it is wrong. The key is matched
  // against the enterprise app role in Entra, so it is an interface, and
  // changing it later is a migration rather than a rename.
  body.append(text('p',
    'The key is what an Entra enterprise app role is matched against, so it is '
    + 'worth settling now: it cannot be changed afterwards.', 'muted small'));

  const descWrap = document.createElement('label');
  descWrap.append(text('span', 'What it is for'));
  const desc = document.createElement('input');
  desc.type = 'text';
  descWrap.append(desc);
  body.append(descWrap);

  // Start from one that exists. Most new levels are an existing one
  // with a few things taken away, and building that from an empty grid
  // of eighty boxes is both slower and likelier to miss one.
  //
  // Administrator is not offered: it holds everything in code rather
  // than as rows, so copying it would produce a level that looks the
  // same today and quietly falls behind the next area we add.
  const copyable = (levels ?? []).filter((level) => !level.holdsEverything);
  let grid = permissionGrid(catalogue, [], true);
  if (copyable.length > 0) {
    const fromWrap = document.createElement('label');
    fromWrap.append(text('span', 'Start from'));
    const from = document.createElement('select');
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = 'Nothing ticked';
    from.append(empty);
    for (const level of copyable) {
      const option = document.createElement('option');
      option.value = level.id;
      option.textContent = `${level.name} (${level.summary.held} permissions)`;
      from.append(option);
    }
    from.addEventListener('change', () => {
      const picked = copyable.find((level) => level.id === from.value);
      const fresh = permissionGrid(catalogue, picked?.permissions ?? [], true);
      grid.replaceWith(fresh);
      grid = fresh;
    });
    fromWrap.append(from);
    body.append(fromWrap);
  }
  body.append(grid);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Create', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    try {
      await api('/api/access-levels', {
        method: 'POST',
        body: {
          name: name.value.trim(),
          key: key.value.trim().toLowerCase(),
          description: desc.value.trim() || null,
          permissions: ticked(grid),
        },
      });
      closeModal();
      toast('Level created', 'good');
      await openAccessLevels();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);
  openModal('New access level', body);
}

async function removeLevel(level) {
  const sure = window.confirm(
    `Remove ${level.name}? Any account still on it would have nowhere to be, `
    + 'so this is refused while anybody holds it.',
  );
  if (!sure) return;
  try {
    await api(`/api/access-levels/${level.id}?version=${level.version}`, { method: 'DELETE' });
    toast(`${level.name} removed`, 'good');
    await openAccessLevels();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

function editAccessLevel(user) {
  const body = document.createElement('div');
  body.className = 'form';

  const levels = state.accessLevels ?? ACCESS_LEVELS;
  const wrap = document.createElement('label');
  wrap.append(text('span', 'Access level'));
  const select = document.createElement('select');
  for (const level of levels) {
    const option = document.createElement('option');
    option.value = level.key;
    option.textContent = level.name;
    if (user.accessLevel === level.key) option.selected = true;
    select.append(option);
  }
  wrap.append(select);
  body.append(wrap);

  // What each one actually means, beside the picker rather than behind
  // another screen. Somebody choosing a level is deciding what a
  // colleague can delete, and the words for that should be in front of
  // them while they decide.
  for (const level of levels) {
    const summary = level.holdsEverything
      ? 'everything, including anything added later'
      : level.description
        ?? level.blurb
        ?? `${level.summary?.held ?? 0} of ${level.summary?.total ?? 0} permissions`;
    body.append(text('p', `${level.name}: ${summary}`, 'muted small'));
  }
  body.append(text('p',
    user.roles?.length
      ? `This changes nothing about the roles they hold: ${user.roles.map((r) => r.name).join(', ')}. Those stay, and the RACI still names them.`
      : 'They hold no roles. That is a separate list, under Roles, and the RACI reads it rather than this.',
    'muted'));

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    closeModal();
    await changeUser(user, { accessLevel: select.value });
  });
  actions.append(save);
  body.append(actions);
  openModal(user.name, body);
}

// A team chosen here is hand written, and the server records it as such, so
// the next Halo sync reports a disagreement rather than overwriting it.
async function editUserTeam(user) {
  let teams;
  try {
    teams = (await api('/api/accountability/teams')).teams;
  } catch (err) {
    return toast(err.message, 'bad');
  }

  const body = document.createElement('div');
  body.className = 'form';

  const wrap = document.createElement('label');
  wrap.append(text('span', 'Team'));
  const select = document.createElement('select');
  const none = text('option', 'No team');
  none.value = '';
  select.append(none);
  for (const team of teams) {
    const option = document.createElement('option');
    option.value = team.id;
    option.textContent = team.name;
    if (user.teamId === team.id) option.selected = true;
    select.append(option);
  }
  wrap.append(select);
  body.append(wrap);

  if (user.haloTeamName) {
    body.append(text('p',
      `HaloPSA has them on ${user.haloTeamName}. Choosing here overrides that, and the sync will leave it alone from now on.`,
      'muted'));
  } else {
    body.append(text('p',
      'Nothing has been read from Halo for this person. Either they are not an agent, or the agent sync has not run.',
      'muted'));
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    closeModal();
    await changeUser(user, { teamId: select.value || null });
  });
  actions.append(save);
  body.append(actions);
  openModal(user.name, body);
}

// Which clients one person may see.
//
// Glyn, 03/12/2026: "grant access to all clients, grant access to all
// clients except XYZ or Only XYZ clients. So, if you add a new client
// and someone is set to only xyz they will not be able to see that
// client. But if someone is allow all except xyz they will see the new
// client."
//
// The three modes are on screen with what each does to a client that
// does not exist yet, because that is the entire difference between
// the two list modes and it is invisible on the day you set it. The
// wording here is UI copy, not a rule the browser works out: the
// sentence on the row comes from the server, so the rule lives in one
// place.
const ACCESS_MODES = [
  ['all', 'Every client',
    'Including any client added from now on.'],
  ['except', 'Every client except the ones ticked',
    'A client added from now on is included, because it is not ticked.'],
  ['only', 'Only the clients ticked',
    'A client added from now on is NOT included until somebody ticks it.'],
];

async function editUserAccess(user) {
  let clients;
  try {
    // The administrator's own list. Somebody who has themselves been
    // narrowed cannot name a client they were not shown, which the
    // server checks again rather than trusting this.
    clients = (await api('/api/clients?includeArchived=true&limit=2000')).clients;
  } catch (err) {
    return toast(err.message, 'bad');
  }

  const chosen = new Set(user.clientAccess?.clientIds ?? []);
  let mode = user.clientAccess?.mode ?? 'all';

  // Clients already named in this person's access that the administrator
  // doing the editing cannot see themselves. They get no row to tick,
  // because a row would name a client this administrator is not
  // entitled to. Rendering them as nothing at all is worse again: the
  // count would say "except 1" over a list with nothing ticked in it.
  // So they are counted here and never named.
  const visibleIds = new Set(clients.map((client) => client.id));
  const unseen = [...chosen].filter((id) => !visibleIds.has(id)).length;

  const body = document.createElement('div');
  body.className = 'form';

  const list = document.createElement('div');
  list.className = 'access-list';
  const count = text('p', '', 'muted');
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Find a client';
  search.className = 'access-search';
  const unnamed = text('p', '', 'muted');

  const drawUnnamed = () => {
    unnamed.hidden = unseen === 0 || mode === 'all';
    if (unnamed.hidden) return;
    const one = unseen === 1;
    const where = mode === 'only' ? 'included' : 'excluded';
    unnamed.textContent = `${unseen} ${one ? 'client' : 'clients'} you`
      + ` cannot see yourself ${one ? 'is' : 'are'} named here, so`
      + ` ${one ? 'it is' : 'they are'} not in the list below.`
      + ` ${one ? 'It stays' : 'They stay'} ${where} unless you choose`
      + ' "Every client".';
  };

  const drawCount = () => {
    drawUnnamed();
    const n = chosen.size;
    if (mode === 'all') {
      count.textContent = 'Every client, and every client added from now on.';
      return;
    }
    if (mode === 'except') {
      count.textContent = n === 0
        ? 'Nothing ticked, so this is every client. Tick the ones to keep out.'
        : `Every client except ${n}, and new clients are included.`;
      return;
    }
    count.textContent = n === 0
      ? 'Nothing ticked, so this person would see no clients at all.'
      : `${n} ${n === 1 ? 'client' : 'clients'}, and new clients are not added.`;
  };

  const drawList = () => {
    const term = search.value.trim().toLowerCase();
    list.replaceChildren();
    // Ticked first, so what is already decided is not three screens
    // down behind sixty that are not.
    const sorted = [...clients].sort((a, b) => {
      const pick = (chosen.has(b.id) ? 1 : 0) - (chosen.has(a.id) ? 1 : 0);
      return pick !== 0 ? pick : a.name.localeCompare(b.name);
    });
    let shown = 0;
    for (const client of sorted) {
      if (term && !client.name.toLowerCase().includes(term)) continue;
      shown += 1;
      const row = document.createElement('label');
      row.className = 'access-row';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = chosen.has(client.id);
      box.addEventListener('change', () => {
        if (box.checked) chosen.add(client.id);
        else chosen.delete(client.id);
        drawCount();
      });
      row.append(box, text('span', client.name));
      if (client.status !== 'active') row.append(text('span', client.status, 'chip'));
      list.append(row);
    }
    if (shown === 0) {
      list.append(text('p', term ? 'No client matches that' : 'No clients to choose from', 'muted'));
    }
  };

  const picker = document.createElement('div');
  picker.append(search, unnamed, list);

  const showPicker = () => {
    picker.hidden = mode === 'all';
    drawCount();
  };

  for (const [key, label, note] of ACCESS_MODES) {
    const row = document.createElement('label');
    row.className = 'access-mode';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'client-access';
    radio.value = key;
    radio.checked = mode === key;
    radio.addEventListener('change', () => {
      mode = key;
      showPicker();
    });
    const words = document.createElement('span');
    words.append(text('strong', label), text('span', note, 'muted'));
    row.append(radio, words);
    body.append(row);
  }

  body.append(picker, count);
  search.addEventListener('input', drawList);
  drawList();
  showPicker();

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    closeModal();
    try {
      await api(`/api/users/${user.id}/client-access`, {
        method: 'PUT',
        body: {
          mode,
          // Nothing on 'all', because on 'all' the ticks mean nothing
          // and sending them anyway is asking the server to check a
          // list that is not going to be stored.
          clientIds: mode === 'all' ? [] : [...chosen],
          version: user.version,
        },
      });
      toast('Saved');
      loadUsers();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);
  openModal(`${user.name}: which clients`, body);
}

// --- agents in Halo ---------------------------------------------------------

function toggleAgentSync() {
  const card = $('agents-card');
  card.hidden = !card.hidden;
  if (!card.hidden) loadAgentSync();
}

async function loadAgentSync() {
  const holder = $('agents-body');
  holder.replaceChildren(text('p', 'Reading Halo...', 'muted'));

  let preview;
  try {
    preview = await api('/api/users/agent-sync');
  } catch (err) {
    holder.replaceChildren();
    const block = document.createElement('div');
    block.className = 'preview-block warn';
    block.append(text('strong', err.message));
    holder.append(block);
    return;
  }

  holder.replaceChildren();

  // Nothing came back is not the same as nobody is there, and the most
  // likely reason is a permission rather than an empty Halo.
  if (preview.agentCount === 0) {
    const block = document.createElement('div');
    block.className = 'preview-block warn';
    block.append(text('strong', 'Halo returned no agents at all.'));
    block.append(text('div',
      'Halo answered, so the credentials are good. The VersionFour application in Halo most likely has no permission to read agents: check its permissions in Halo under Configuration, Integrations, Halo API.',
      'muted'));
    holder.append(block);
  }

  const counts = document.createElement('div');
  counts.className = 'stat-row';
  counts.append(
    stat(preview.liveAgentCount ?? preview.agentCount, 'agents still here'),
    stat(preview.leaverCount ?? 0, 'disabled in Halo'),
    stat(preview.matched, 'matched to an account here', preview.matched ? 'ok' : 'warn'),
    stat(preview.willSet.length, 'teams this would set',
      preview.willSet.length ? 'ok' : ''),
    stat(preview.conflicts.length, 'set by hand, left alone',
      preview.conflicts.length ? 'warn' : ''),
    stat(preview.agentsWithoutUser.length, 'with no account here'),
  );
  holder.append(counts);

  // The map used to be drawn here as well, with a Save button on every
  // row. Two screens doing the same job is how they drift apart, and this
  // one drifted: it never grew the suggestions, the single save or the
  // ignore option. There is one map now and it is in Import, where the
  // schedule and the run already were.
  const where = document.createElement('div');
  where.className = 'notice';
  where.append(text('span',
    'The team map, the schedule and the run are under Import, Agents. This is what that sync currently says about the people here.'));
  holder.append(where);

  agentSyncList(holder, 'What would change', preview.willSet,
    (row) => `${row.name}: ${row.from ?? 'no team'} to ${row.to}`,
    'Nothing would change. Either every team is already right, or none of the Halo teams are mapped yet.');

  agentSyncList(holder, 'Set by hand, so left alone', preview.conflicts,
    (row) => `${row.name}: ours says ${row.currentTeamName}, Halo says ${row.haloTeamName} which maps to ${row.haloMapsTo}`,
    null);

  agentSyncList(holder, 'Agents here with no VersionFour account', preview.agentsWithoutUser,
    (row) => `${row.name ?? 'unnamed'} ${row.email ? `(${row.email})` : 'with no address in Halo'}${row.haloTeamName ? `, ${row.haloTeamName}` : ''}`,
    null);
  if (preview.leaversWithoutUser) {
    holder.append(text('p',
      `${preview.leaversWithoutUser} agents disabled in Halo have no account here either, which is years of leavers rather than a job. They are not listed.`,
      'muted'));
  }

  agentSyncList(holder, 'Accounts here that are not a Halo agent', preview.usersWithoutAgent,
    (row) => `${row.name} (${row.email})`,
    null);

  agentSyncList(holder, 'Disabled in Halo but still has an account here',
    preview.disabledInHalo,
    (row) => `${row.name} (${row.email}). Their team is not read from a disabled agent.`,
    null);

  agentSyncList(holder, 'Matched to more than one agent record', preview.duplicates ?? [],
    (row) => `${row.name} also has agent ${row.haloAgentId}${row.disabled ? ', disabled' : ''}. The live record won.`,
    null);

}

// A list that says nothing rather than disappearing when it is empty: a
// section that vanishes reads as a section that passed.
function agentSyncList(holder, title, rows, line, whenEmpty) {
  if (rows.length === 0 && !whenEmpty) return;
  holder.append(text('h3', `${title} (${rows.length})`));
  if (rows.length === 0) {
    holder.append(text('p', whenEmpty, 'unwritten'));
    return;
  }
  const list = document.createElement('ul');
  for (const row of rows) list.append(text('li', line(row)));
  holder.append(list);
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
        accessLevel: $('new-role').value,
      },
    });
    event.target.reset();
    toast('Account created');
    loadUsers();
  } catch (err) {
    toast(err.message, 'bad');
  }
});

// --- which copy of this file is running -------------------------------------
//
// `git archive` substitutes the commit into this string at deploy time,
// because public/app.js is marked export-subst. A working tree keeps
// the placeholder and calls itself local.
//
// 26/11/2026, after Glyn twice could not see a control that was in the
// deployed code: a browser holding an older app.js looks exactly like a
// feature that was never built, and neither of us could tell which we
// were looking at. Now the page can.
const BUILD_RAW = '$Format:%H$';
const BUILD = BUILD_RAW.startsWith('$Format') ? 'local' : BUILD_RAW.slice(0, 7);

async function checkBuild() {
  let served = null;
  try {
    const health = await (await fetch('/healthz')).json();
    served = health?.build?.commit ?? null;
  } catch {
    // A health check that does not answer says nothing about which
    // copy this is, so it says nothing at all.
    return;
  }
  if (!served || served === 'unknown' || BUILD === 'local' || served === BUILD) return;

  const bar = document.createElement('div');
  bar.className = 'notice warn';
  bar.append(text('span',
    `This page is an older copy of VersionFour, ${BUILD}. The server is running ${served}, so things that were added since are not on your screen. Reload to catch up.`));
  const reload = text('button', 'Reload', 'small');
  reload.type = 'button';
  reload.addEventListener('click', () => window.location.reload());
  bar.append(reload);
  $('app').prepend(bar);
}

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
  // The access level, said plainly, because half the controls in this
  // product are drawn for administrators only and somebody who cannot see
  // one has no way of telling whether that is why. In its own element: the
  // email beside it is capped at 22 characters with an ellipsis, which
  // ate this the first time round.
  $('role').textContent = accessLevelName(payload.user.accessLevel);
  $('role').className = `role ${payload.user.accessLevel === 'admin' ? 'is-admin' : ''}`.trim();

  await checkBuild();

  // Every permission-gated control, not just the nav ones. Scoping this
  // to the nav meant the New standard process button was never drawn for
  // anybody, so the screen looked finished while the only way in was
  // missing. Each one names the permission its route checks, so a level
  // somebody invents next month draws the right buttons without this
  // file being touched.
  for (const el of document.querySelectorAll('[data-can]')) {
    el.hidden = !canAll(el.dataset.can);
  }

  // The nav itself, from the one table that says which permission each
  // screen belongs to. Separate from the loop above because a nav link
  // also hides the group it sits in once the group is empty, and
  // because the same table decides what the router will open.
  applyNav();

  renderAccount(payload);
  // After applyNav, which is where it reads what is drawn from.
  renderScreensHeld();

  // Signing in through Entra leaves and comes back, and what comes
  // back is the bare address with no hash on it. If we put one aside
  // on the way out, this is where it goes back in, before anything
  // draws, so the screen that appears is the one you were sent away
  // from rather than the overview.
  // Taken either way, so a note left by a password sign in that never
  // left the page cannot sit there waiting to move somebody later.
  const back = takeWhereYouWere();
  if (back && (!location.hash || location.hash === '#/')) {
    try {
      history.replaceState(null, '', back);
    } catch {
      // Then it is the overview, which is where it was going anyway.
    }
  }

  await followRoute();
}

// --- phase 5: standards, plans and onboarding -------------------------------

const RATING_LABEL = {
  satisfactory: 'Satisfactory',
  needs_attention: 'Needs attention',
  at_risk: 'At risk',
  not_applicable: 'Not applicable',
};

const RATING_KIND = {
  satisfactory: 'ok',
  needs_attention: 'warn',
  at_risk: 'bad',
  not_applicable: '',
};

const STANDARD_ORIGIN_LABEL = {
  standard: 'Lindentech standard',
  overridden: 'Done differently here',
  excluded: 'Not held to this',
};

// Kept for the places a tick cannot stand on its own, such as a chip in a
// sentence. The grid itself draws ticks, through markCell.
const INCLUSION_MARK = {
  yes: 'Included', no: 'Not included', optional: 'Optional',
  addon: 'Add-on', payg: 'PAYG', quoted: 'Quoted',
};

// What a client gets, in the order somebody reads it: what they have,
// then what they could have, then what they would pay for, then what
// they do not get, and last the ones nobody has decided. Undecided is at
// the bottom rather than the top because it is the smallest list and the
// least useful answer to "what do they get".
const INCLUSION_ORDER = ['yes', 'optional', 'addon', 'payg', 'quoted', 'project', 'no'];

function inclusionRank(feature) {
  if (!feature.decided) return INCLUSION_ORDER.length + 1;
  const at = INCLUSION_ORDER.indexOf(feature.included);
  return at === -1 ? INCLUSION_ORDER.length : at;
}

// The tiles above the table are the filter. The numbers were already
// there and already counted the right things, so making them the control
// beats a second row of buttons that could disagree with them.
const INCLUSION_FILTERS = [
  { key: 'all', label: 'everything', match: () => true },
  { key: 'included', label: 'included', match: (f) => f.decided && f.included === 'yes' },
  {
    key: 'optional',
    label: 'optional or add-on',
    match: (f) => f.decided && (f.included === 'optional' || f.included === 'addon'),
  },
  {
    key: 'payg',
    label: 'PAYG or quoted',
    match: (f) => f.decided && (f.included === 'payg' || f.included === 'quoted' || f.included === 'project'),
  },
  { key: 'excluded', label: 'not included', match: (f) => f.decided && f.included === 'no' },
  { key: 'undecided', label: 'undecided', match: (f) => !f.decided },
  { key: 'overridden', label: 'different for this client', match: (f) => f.origin === 'override' },
];

state.standards = { tab: 'library', domains: [], list: [], clientId: null, alignment: null };
state.plans = { tab: 'matrix', matrix: null, clientId: null, filter: 'all' };
state.onboarding = { runs: [], templates: [], current: null };

// Standards for the pickers. Fetched rather than read off the Standards
// screen's state: a dropdown that is empty unless somebody happened to open
// another tab first is a dropdown nobody knows exists.
async function standardOptions() {
  if (state.standards.list?.length) return state.standards.list;
  try {
    const result = await api('/api/standards');
    state.standards.list = result.standards;
    return state.standards.list;
  } catch {
    return [];
  }
}

// Clients for the pickers. Cached, because three screens want the same list.
async function clientOptions() {
  if (state.clientCache) return state.clientCache;
  const result = await api('/api/clients?status=active');
  state.clientCache = result.clients ?? [];
  return state.clientCache;
}

async function fillClientPicker(id, onChange) {
  const select = $(id);
  if (select.dataset.filled === 'true') return;
  const clients = await clientOptions();
  for (const client of clients) {
    const option = document.createElement('option');
    option.value = client.id;
    option.textContent = client.name;
    select.append(option);
  }
  select.dataset.filled = 'true';
  // The null says "draw in your own screen's holder". The client page passes
  // its pane instead, and these renderers remember whichever they were last
  // given so a re-render after an edit lands where the reader is looking.
  select.addEventListener('change', () => onChange(select.value, null));
}

// A tab is a screen one level down, and it is gated the same way: a tab
// whose contents are made of routes this account cannot call is not
// drawn, and if the tab the markup opens on is one of those, the first
// tab they can use is opened instead. Otherwise somebody lands on a
// screen they do have, looking at the one part of it they do not.
function tabsFor(containerId, onPick) {
  const tabs = [...document.querySelectorAll(`#${containerId} .tab`)];
  for (const button of tabs) {
    button.hidden = !canAll(button.dataset.can);
    button.addEventListener('click', () => {
      for (const other of tabs) {
        other.setAttribute('aria-current', String(other === button));
      }
      onPick(button.dataset.tab);
    });
  }
  const open = tabs.filter((button) => !button.hidden);
  if (open.length > 0 && !open.some((b) => b.getAttribute('aria-current') === 'true')) {
    open[0].click();
  }
}

// A percentage that is genuinely unknown reads as unknown, never as zero.
function scoreBlock(value, label, detail) {
  const wrap = document.createElement('div');
  const big = document.createElement('div');
  if (value === null || value === undefined) {
    big.className = 'score-big none';
    big.textContent = 'Not assessed';
  } else {
    big.className = 'score-big';
    big.textContent = `${value}%`;
  }
  wrap.append(big, text('div', label, 'score-label'));
  if (detail) wrap.append(text('div', detail, 'score-label'));
  return wrap;
}

function bandBar(bands) {
  const total = (bands.satisfactory ?? 0) + (bands.needs_attention ?? 0) + (bands.at_risk ?? 0);
  const bar = document.createElement('div');
  bar.className = 'bar';
  if (!total) return bar;
  const parts = [
    ['b-ok', bands.satisfactory ?? 0],
    ['b-warn', bands.needs_attention ?? 0],
    ['b-bad', bands.at_risk ?? 0],
  ];
  for (const [cls, n] of parts) {
    if (!n) continue;
    const i = document.createElement('i');
    i.className = cls;
    i.style.width = `${(n / total) * 100}%`;
    bar.append(i);
  }
  return bar;
}

// --- standards --------------------------------------------------------------

async function loadStandards() {
  if (!state.standards.wired) {
    tabsFor('standards-tabs', (tab) => {
      state.standards.tab = tab;
      $('standards-library').hidden = tab !== 'library';
      $('standards-client').hidden = tab !== 'client';
      $('standards-initiatives').hidden = tab !== 'initiatives';
      if (tab === 'initiatives') loadInitiatives();
      if (tab === 'client') fillClientPicker('standards-client-picker', openClientAlignment);
    });
    $('standards-domain').addEventListener('change', renderStandardList);
    $('standard-new').addEventListener('click', newStandard);
    $('assessment-new').addEventListener('click', startAssessment);
    state.standards.wired = true;
  }

  let domains;
  let standards;
  try {
    [domains, standards] = await Promise.all([
      api('/api/standards/domains'),
      api('/api/standards'),
    ]);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  state.standards.domains = domains.domains;
  state.standards.list = standards.standards;

  const select = $('standards-domain');
  select.replaceChildren(text('option', 'Every domain'));
  select.firstChild.value = '';
  for (const domain of domains.domains) {
    const option = document.createElement('option');
    option.value = domain.id;
    option.textContent = `${domain.name} (${domain.standardCount})`;
    select.append(option);
  }

  const written = domains.domains.filter((d) => d.standardCount > 0).length;
  $('standards-counts').replaceChildren(
    stat(standards.standards.length, 'standards'),
    stat(domains.domains.length, 'technology domains'),
    stat(domains.domains.length - written, 'domains with none written yet',
      domains.domains.length - written > 0 ? 'warn' : ''),
  );

  renderStandardList();
}

function standardCard(standard, { origin = 'standard', exception = null, onClick } = {}) {
  const card = document.createElement('div');
  card.className = `standard is-${origin}`;

  const head = document.createElement('div');
  head.className = 'standard-head';
  head.append(text('span', standard.title, 'standard-title'));
  head.append(text('span', `weight ${standard.weight}`, 'weight'));
  if (origin !== 'standard') {
    head.append(text('span', STANDARD_ORIGIN_LABEL[origin],
      `chip ${origin === 'excluded' ? 'bad' : 'warn'}`));
  }
  card.append(head);

  // Absent is not empty. A standard with no guide says so.
  card.append(text('div', standard.why ?? 'No reason written down yet.',
    standard.why ? 'standard-why' : 'standard-why muted'));

  const meta = document.createElement('div');
  meta.className = 'standard-meta';
  meta.append(text('span', standard.domainName ?? ''));
  meta.append(text('span', standard.evidenceSystem
    ? `Evidence: ${standard.evidenceSystem}`
    : 'No evidence source named'));
  if (standard.autoSource) meta.append(text('span', `${standard.autoSource} can suggest this later`));
  if (standard.linkCount) meta.append(text('span', `${standard.linkCount} linked`));
  if (standard.exceptionCount) {
    meta.append(text('span', `${standard.exceptionCount} client exceptions`));
  }
  card.append(meta);

  if (exception) {
    const box = document.createElement('div');
    box.className = 'exception';
    box.append(text('b', exception.action === 'exclude' ? 'Not held to this: ' : 'Done differently: '));
    box.append(document.createTextNode(exception.reason ?? 'no reason recorded'));
    if (exception.remediation) {
      box.append(document.createElement('br'));
      box.append(text('b', 'Plan: '));
      box.append(document.createTextNode(exception.remediation));
    }
    card.append(box);
  }

  if (onClick) {
    card.classList.add('clickable');
    card.addEventListener('click', onClick);
  }
  return card;
}

function renderStandardList() {
  const holder = $('standards-list');
  holder.replaceChildren();
  const domainId = $('standards-domain').value;
  const list = domainId
    ? state.standards.list.filter((s) => s.domainId === domainId)
    : state.standards.list;

  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    emptyState(empty, 'No standards here yet',
      'The library is editable. Add the ones Lindentech actually holds, with the reason and how to assess them.');
    holder.append(empty);
    return;
  }

  let currentDomain = null;
  for (const standard of list) {
    if (standard.domainName !== currentDomain) {
      currentDomain = standard.domainName;
      holder.append(text('h2', currentDomain, 'sub'));
    }
    holder.append(standardCard(standard, { onClick: () => openStandard(standard.id) }));
  }
}

async function openStandard(id) {
  let result;
  try {
    result = await api(`/api/standards/${id}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const { standard, impact } = result;
  const body = document.createElement('div');
  body.className = 'form';

  const admin = can('standards:edit');

  const rows = [
    ['Why we hold it', 'why', standard.why],
    ['How to assess it', 'howToAssess', standard.howToAssess],
    ['Where the evidence lives', 'evidenceSystem', standard.evidenceSystem],
    ['Satisfactory reads as', 'satisfactoryDescriptor', standard.satisfactoryDescriptor],
  ];

  const title = document.createElement('label');
  title.append(text('span', 'Title'));
  const titleInput = document.createElement('input');
  titleInput.value = standard.title;
  titleInput.disabled = !admin;
  title.append(titleInput);
  body.append(title);

  const inputs = { title: titleInput };
  for (const [label, key, value] of rows) {
    const wrap = document.createElement('label');
    wrap.append(text('span', label));
    const field = document.createElement('textarea');
    field.rows = 2;
    field.value = value ?? '';
    field.placeholder = 'Not written down yet';
    field.disabled = !admin;
    wrap.append(field);
    body.append(wrap);
    inputs[key] = field;
  }

  const weightWrap = document.createElement('label');
  weightWrap.append(text('span', 'Weight, 1 to 5. How much being out of alignment costs'));
  const weight = document.createElement('input');
  weight.type = 'number';
  weight.min = '1';
  weight.max = '5';
  weight.value = String(standard.weight);
  weight.disabled = !admin;
  weightWrap.append(weight);
  body.append(weightWrap);

  // What answers it, if a system can.
  const signalBox = document.createElement('div');
  body.append(signalBox);
  drawStandardSignal(signalBox, standard, admin);

  // Links: where the how-to actually lives.
  const linkBox = document.createElement('div');
  linkBox.append(text('h2', 'Linked guidance', 'sub'));
  if (standard.links.length) {
    for (const link of standard.links) {
      const row = document.createElement('div');
      row.className = 'exception';
      row.append(text('b', `${link.kind}: `));
      row.append(document.createTextNode(link.processName ?? link.label));
      linkBox.append(row);
    }
  } else {
    linkBox.append(text('p', 'Nothing linked. A standard with no guide is an opinion.', 'muted'));
  }
  body.append(linkBox);

  // Who owns it, who does it, and where the evidence lives.
  body.append(text('h2', 'Who does it', 'sub'));
  const raci = document.createElement('div');
  body.append(raci);
  queueMicrotask(() => renderAccountability(raci, 'standard', id));

  // The consequence before the change, not after it.
  const impactBox = document.createElement('div');
  impactBox.className = 'notice';
  if (impact.willNotChangeCount === 0) {
    impactBox.textContent = 'Every client inherits this standard, so an edit reaches all of them.';
  } else {
    impactBox.append(text('strong',
      `${impact.willNotChangeCount} clients have already decided otherwise and will not change: `));
    impactBox.append(document.createTextNode(impact.willNotChange.join(', ')));
  }
  body.append(impactBox);

  if (admin) {
    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const save = text('button', 'Save');
    save.type = 'button';
    save.className = 'primary';
    save.addEventListener('click', async () => {
      try {
        await api(`/api/standards/${id}`, {
          method: 'PATCH',
          body: {
            version: standard.version,
            title: titleInput.value.trim(),
            why: inputs.why.value.trim() || null,
            howToAssess: inputs.howToAssess.value.trim() || null,
            evidenceSystem: inputs.evidenceSystem.value.trim() || null,
            satisfactoryDescriptor: inputs.satisfactoryDescriptor.value.trim() || null,
            weight: Number(weight.value),
          },
        });
        closeModal();
        toast('Standard saved', 'ok');
        loadStandards();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    actions.append(save);
    body.append(actions);
  }

  openModal(standard.title, body, { wide: true });
}

async function newStandard() {
  const body = document.createElement('div');
  body.className = 'form';

  const domainWrap = document.createElement('label');
  domainWrap.append(text('span', 'Technology domain'));
  const domain = document.createElement('select');
  for (const d of state.standards.domains) {
    const option = document.createElement('option');
    option.value = d.id;
    option.textContent = d.name;
    domain.append(option);
  }
  domainWrap.append(domain);

  const titleWrap = document.createElement('label');
  titleWrap.append(text('span', 'Title'));
  const title = document.createElement('input');
  titleWrap.append(title);

  const whyWrap = document.createElement('label');
  whyWrap.append(text('span', 'Why we hold it, in our words'));
  const why = document.createElement('textarea');
  why.rows = 3;
  whyWrap.append(why);

  const howWrap = document.createElement('label');
  howWrap.append(text('span', 'How to assess it, and which system to look in'));
  const how = document.createElement('textarea');
  how.rows = 3;
  howWrap.append(how);

  const evidenceWrap = document.createElement('label');
  evidenceWrap.append(text('span', 'Where the evidence lives'));
  const evidence = document.createElement('input');
  evidenceWrap.append(evidence);

  const weightWrap = document.createElement('label');
  weightWrap.append(text('span', 'Weight, 1 to 5'));
  const weight = document.createElement('input');
  weight.type = 'number';
  weight.min = '1';
  weight.max = '5';
  weight.value = '3';
  weightWrap.append(weight);

  body.append(domainWrap, titleWrap, whyWrap, howWrap, evidenceWrap, weightWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Add the standard');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    if (!title.value.trim()) return toast('A standard needs a title', 'bad');
    const key = title.value.trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    try {
      await api('/api/standards', {
        method: 'POST',
        body: {
          domainId: domain.value,
          key: `${key}-${Date.now().toString(36).slice(-4)}`,
          title: title.value.trim(),
          why: why.value.trim() || null,
          howToAssess: how.value.trim() || null,
          evidenceSystem: evidence.value.trim() || null,
          weight: Number(weight.value),
        },
      });
      closeModal();
      toast('Standard added', 'ok');
      loadStandards();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal('New standard', body);
}

// --- one client's alignment -------------------------------------------------

// One renderer for the Standards screen and for the client page. A second
// nearly-identical one is how two screens drift apart.
async function openClientAlignment(clientId, into = undefined) {
  if (into !== undefined) state.standards.holder = into;
  const holder = state.standards.holder ?? $('client-alignment');
  state.standards.clientId = clientId || null;
  holder.replaceChildren();
  $('assessment-new').hidden = !clientId || holder !== $('client-alignment');
  if (!clientId) return;

  let alignment;
  let heldTo;
  let assessments;
  try {
    [alignment, heldTo, assessments] = await Promise.all([
      api(`/api/assessments/clients/${clientId}/alignment`),
      api(`/api/assessments/clients/${clientId}/standards`),
      api(`/api/assessments?clientId=${clientId}`),
    ]);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  state.standards.alignment = alignment;

  // The headline: never a score without its coverage.
  const card = document.createElement('div');
  card.className = 'card';
  const pair = document.createElement('div');
  pair.className = 'score-pair';

  if (alignment.assessed) {
    pair.append(scoreBlock(alignment.score.score, 'aligned',
      `of ${alignment.score.scored} standards assessed`));
    pair.append(scoreBlock(alignment.score.coverage, 'assessed',
      `${alignment.score.notAssessed} never looked at`));
    const bars = document.createElement('div');
    bars.append(bandBar(alignment.score.bands));
    bars.append(text('div',
      `${alignment.score.bands.satisfactory} satisfactory, ${alignment.score.bands.needs_attention} need attention, ${alignment.score.bands.at_risk} at risk`,
      'score-label'));
    pair.append(bars);
  } else {
    pair.append(scoreBlock(null, 'never assessed',
      'Not a score of zero. Nobody has looked yet.'));
  }
  card.append(pair);

  if (alignment.assessed) {
    card.append(text('p',
      `From ${alignment.assessment.title}, ${alignment.assessment.status === 'published' ? 'published' : 'still a draft'}, assessed ${alignment.assessment.assessedOn}.`,
      'muted'));
    for (const domain of alignment.score.domains) {
      const row = document.createElement('div');
      row.className = 'domain-row';
      const left = document.createElement('div');
      left.append(text('span', domain.domainName));
      if (domain.notAssessed) {
        left.append(text('span', ` ${domain.notAssessed} not assessed`, 'unassessed'));
      }
      row.append(left, bandBar(domain.bands));
      row.append(text('span', domain.score === null ? 'no score' : `${domain.score}%`, 'n'));
      card.append(row);
    }
  }
  holder.append(card);

  // What they are short on, worst first.
  if (alignment.gaps.length) {
    const gapsCard = document.createElement('div');
    gapsCard.className = 'card';
    gapsCard.append(text('h2', 'Out of alignment, worst first'));
    gapsCard.append(text('p',
      'The gap is the weight multiplied by how far short the rating fell, so a heavy standard at risk outranks a light one.',
      'muted'));
    for (const gap of alignment.gaps.slice(0, 15)) {
      const row = document.createElement('div');
      row.className = 'standard';
      const head = document.createElement('div');
      head.className = 'standard-head';
      head.append(text('span', gap.titleAtTime, 'standard-title'));
      head.append(text('span', RATING_LABEL[gap.rating], `chip ${RATING_KIND[gap.rating]}`));
      head.append(text('span', `gap ${gap.gap}`, 'weight'));
      row.append(head);
      if (gap.comment) row.append(text('div', gap.comment, 'standard-why'));
      const raise = text('button', gap.initiativeCount ? 'Initiative raised' : 'Raise an initiative');
      raise.type = 'button';
      raise.className = 'small';
      raise.disabled = Boolean(gap.initiativeCount);
      raise.addEventListener('click', () => raiseInitiative(gap, clientId));
      row.append(raise);
      gapsCard.append(row);
    }
    holder.append(gapsCard);
  }

  // Exceptions, visible with their reason. Hiding them is how a gap becomes
  // paperwork nobody can explain later.
  const exceptions = heldTo.standards.filter((s) => s.origin !== 'standard');
  const excCard = document.createElement('div');
  excCard.className = 'card';
  excCard.append(text('h2', 'What this client does differently'));
  if (!exceptions.length) {
    excCard.append(text('p',
      'Nothing. This client is held to the Lindentech standard exactly, and stores no exceptions at all.',
      'muted'));
  } else {
    for (const entry of exceptions) {
      excCard.append(standardCard(entry, {
        origin: entry.origin,
        exception: { action: entry.origin === 'excluded' ? 'exclude' : 'override', reason: entry.reason, remediation: entry.remediation },
      }));
    }
  }
  const add = text('button', 'Record an exception');
  add.type = 'button';
  add.className = 'small';
  add.addEventListener('click', () => recordException(clientId, heldTo.standards));
  excCard.append(add);
  holder.append(excCard);

  // Past assessments.
  if (assessments.assessments.length) {
    const listCard = document.createElement('div');
    listCard.className = 'card flush';
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const h of ['Assessment', 'Date', 'Status', 'Assessed', 'Score']) hr.append(text('th', h));
    thead.append(hr);
    const tbody = document.createElement('tbody');
    for (const a of assessments.assessments) {
      const tr = document.createElement('tr');
      const link = text('button', a.title);
      link.type = 'button';
      link.className = 'link';
      link.addEventListener('click', () => openAssessment(a.id));
      const td = document.createElement('td');
      td.append(link);
      tr.append(td);
      tr.append(text('td', a.assessedOn));
      const status = document.createElement('td');
      status.append(text('span', a.status, `chip ${a.status === 'published' ? 'ok' : 'warn'}`));
      tr.append(status);
      tr.append(text('td', `${a.ratedCount} of ${a.itemCount}`));
      tr.append(text('td', a.alignmentScore === null ? 'not published' : `${a.alignmentScore}%`));
      tbody.append(tr);
    }
    table.append(thead, tbody);
    listCard.append(table);
    holder.append(listCard);
  }
}

async function recordException(clientId, standards) {
  const body = document.createElement('div');
  body.className = 'form';

  const pick = document.createElement('label');
  pick.append(text('span', 'Standard'));
  const select = document.createElement('select');
  for (const s of standards) {
    const option = document.createElement('option');
    option.value = s.standardId;
    option.textContent = s.title;
    select.append(option);
  }
  pick.append(select);

  const actionWrap = document.createElement('label');
  actionWrap.append(text('span', 'What applies here'));
  const action = document.createElement('select');
  for (const [value, label] of [
    ['exclude', 'They are not held to this at all'],
    ['override', 'They are held to it, differently'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    action.append(option);
  }
  actionWrap.append(action);

  const reasonWrap = document.createElement('label');
  reasonWrap.append(text('span', 'Why. Required, because an exception nobody can explain later is a gap with paperwork'));
  const reason = document.createElement('textarea');
  reason.rows = 3;
  reasonWrap.append(reason);

  const planWrap = document.createElement('label');
  planWrap.append(text('span', 'Remediation plan, if there is one'));
  const plan = document.createElement('textarea');
  plan.rows = 2;
  plan.placeholder = 'Leave blank if nobody has decided yet. Blank is a real answer.';
  planWrap.append(plan);

  body.append(pick, actionWrap, reasonWrap, planWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Record it');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    if (!reason.value.trim()) return toast('An exception needs a reason', 'bad');
    try {
      await api(`/api/assessments/clients/${clientId}/standards/${select.value}`, {
        method: 'PUT',
        body: {
          action: action.value,
          reason: reason.value.trim(),
          remediation: plan.value.trim() || null,
        },
      });
      closeModal();
      toast('Exception recorded', 'ok');
      openClientAlignment(clientId);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal('Record an exception', body);
}

async function startAssessment() {
  const clientId = state.standards.clientId;
  if (!clientId) return;
  const title = `IT Maturity Assessment, ${new Date().toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })}`;
  try {
    const result = await api('/api/assessments', {
      method: 'POST',
      body: { clientId, title },
    });
    toast(`${result.items} standards to assess${result.suggested ? `, ${result.suggested} suggested from their plan` : ''}`, 'ok');
    openAssessment(result.assessment.id);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function openAssessment(id) {
  let result;
  try {
    result = await api(`/api/assessments/${id}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const { assessment, items, score } = result;
  const body = document.createElement('div');

  const pair = document.createElement('div');
  pair.className = 'score-pair';
  pair.append(scoreBlock(score.score, 'aligned', `${score.scored} of ${score.applicable} assessed`));
  pair.append(scoreBlock(score.coverage, 'assessed',
    score.notAssessed ? `${score.notAssessed} never looked at` : 'nothing left unexamined'));
  if (score.notApplicable) {
    pair.append(scoreBlock(score.notApplicable, 'not applicable',
      'left out of the sum, not counted as a failure'));
  }
  body.append(pair);

  if (score.meanOfDomains !== null && score.score !== null && score.meanOfDomains !== score.score) {
    const note = document.createElement('div');
    note.className = 'notice warn';
    note.append(text('strong', `Averaging the domains would say ${score.meanOfDomains}%. `));
    note.append(document.createTextNode(
      `Weighted across the items it is ${score.score}%. The second is the one that does not let a domain assessed on two items swing the headline.`));
    body.append(note);
  }

  let currentDomain = null;
  for (const item of items) {
    if (item.domainName !== currentDomain) {
      currentDomain = item.domainName;
      body.append(text('h2', currentDomain, 'sub'));
    }
    body.append(assessmentItemCard(item, id));
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  if (assessment.status !== 'published') {
    const publish = text('button', 'Publish');
    publish.type = 'button';
    publish.className = 'primary';
    publish.addEventListener('click', async () => {
      try {
        const published = await api(`/api/assessments/${id}/publish`, {
          method: 'POST',
          body: { version: assessment.version },
        });
        closeModal();
        toast(`Published at ${published.score.score}% aligned on ${published.score.coverage}% assessed`, 'ok');
        if (state.standards.clientId) openClientAlignment(state.standards.clientId);
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    actions.append(publish);
  }
  body.append(actions);

  openModal(`${assessment.clientName}: ${assessment.title}`, body);
}

function assessmentItemCard(item, assessmentId) {
  const card = document.createElement('div');
  card.className = 'standard';
  if (item.rating === 'at_risk') card.classList.add('is-excluded');
  else if (item.rating === 'needs_attention') card.classList.add('is-overridden');

  const head = document.createElement('div');
  head.className = 'standard-head';
  head.append(text('span', item.titleAtTime, 'standard-title'));
  head.append(text('span', `weight ${item.weightAtTime}`, 'weight'));
  if (item.rating) {
    head.append(text('span', RATING_LABEL[item.rating], `chip ${RATING_KIND[item.rating]}`));
  } else {
    head.append(text('span', 'Not assessed', 'chip'));
  }
  card.append(head);

  if (item.whyAtTime) card.append(text('div', item.whyAtTime, 'standard-why'));
  if (item.howToAssessAtTime) {
    card.append(text('div', `How to assess: ${item.howToAssessAtTime}`, 'standard-meta'));
  }
  if (item.evidenceSystem) {
    card.append(text('div', `Evidence: ${item.evidenceSystem}`, 'standard-meta'));
  }

  // A suggestion from a plan or a connector is shown as a suggestion. It
  // never sets the rating.
  if (item.suggestedRating && !item.rating) {
    const hint = document.createElement('div');
    hint.className = 'notice';
    hint.append(text('strong', `Suggested ${RATING_LABEL[item.suggestedRating]}. `));
    hint.append(document.createTextNode(item.suggestedReason ?? ''));
    card.append(hint);
  }

  const buttons = document.createElement('div');
  buttons.className = 'head-actions';
  for (const rating of ['satisfactory', 'needs_attention', 'at_risk', 'not_applicable']) {
    const button = text('button', RATING_LABEL[rating]);
    button.type = 'button';
    button.className = item.rating === rating ? 'small primary' : 'small';
    button.addEventListener('click', async () => {
      const comment = window.prompt(
        `${RATING_LABEL[rating]}. A note on why, which is what makes the report worth reading:`,
        item.comment ?? '',
      );
      if (comment === null) return;
      try {
        await api(`/api/assessments/items/${item.id}`, {
          method: 'PATCH',
          body: {
            version: item.version,
            rating,
            comment: comment.trim() || null,
            confirmingSuggestion: Boolean(item.suggestedRating && item.suggestedRating === rating),
          },
        });
        toast('Recorded', 'ok');
        openAssessment(assessmentId);
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    buttons.append(button);
  }
  card.append(buttons);

  if (item.comment) card.append(text('div', item.comment, 'exception'));
  if (item.ratedByName) {
    card.append(text('div', `${item.ratedByName}, ${when(item.ratedAt)}`, 'standard-meta'));
  }
  return card;
}

async function raiseInitiative(gap, clientId) {
  const recommendation = window.prompt(
    'What do we propose doing about it? This is what gets quoted.', '');
  if (recommendation === null) return;
  const hours = window.prompt('Rough hours, if you know. Leave blank if not.', '');
  try {
    await api(`/api/assessments/items/${gap.id}/initiative`, {
      method: 'POST',
      body: {
        recommendation: recommendation.trim() || null,
        estimatedHours: hours && hours.trim() ? Number(hours) : null,
      },
    });
    toast('Initiative raised', 'ok');
    openClientAlignment(clientId);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function loadInitiatives() {
  let result;
  try {
    result = await api('/api/assessments/initiatives/all');
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }
  const body = $('initiatives-rows');
  body.replaceChildren();
  if (!result.initiatives.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'muted';
    td.textContent = 'No initiatives yet. They are raised from a finding in an assessment, so they carry the finding with them.';
    tr.append(td);
    body.append(tr);
    return;
  }
  for (const initiative of result.initiatives) {
    const tr = document.createElement('tr');
    tr.append(text('td', initiative.clientName));
    const title = document.createElement('td');
    title.append(text('strong', initiative.title));
    if (initiative.summary) title.append(text('div', initiative.summary, 'muted'));
    if (initiative.recommendation) title.append(text('div', initiative.recommendation, 'muted'));
    tr.append(title);
    tr.append(text('td', initiative.domainName ?? ''));
    tr.append(text('td', String(initiative.priority)));
    const status = document.createElement('td');
    status.append(text('span', initiative.status, 'chip'));
    tr.append(status);
    tr.append(text('td', initiative.estimatedHours ?? ''));
    body.append(tr);
  }
}

// --- plans ------------------------------------------------------------------

async function loadPlans() {
  if (!state.plans.wired) {
    tabsFor('plans-tabs', (tab) => {
      state.plans.tab = tab;
      $('plans-matrix').hidden = tab !== 'matrix';
      $('plans-todo').hidden = tab !== 'todo';
      $('plans-client').hidden = tab !== 'client';
      $('plans-import').hidden = tab !== 'import';
      $('plans-agreements').hidden = tab !== 'agreements';
      if (tab === 'client') fillClientPicker('plans-client-picker', openClientPlan);
      // Built from the matrix already in hand, so changing the plan
      // group on the grid and coming back here shows the same scope.
      if (tab === 'todo') drawPlanWork();
    });
    $('plan-new').addEventListener('click', newPlan);
    $('feature-new').addEventListener('click', newFeature);
    $('band-new').addEventListener('click', newBand);
    $('band-manage').addEventListener('click', manageBands);
    $('plan-manage').addEventListener('click', managePlans);
    for (const id of ['plans-scope', 'plans-group', 'plans-sort']) {
      $(id).addEventListener('change', () => {
        state.plans.scope = $('plans-scope').value;
        state.plans.groupId = $('plans-group').value;
        state.plans.sort = $('plans-sort').value;
        loadPlans();
      });
    }
    $('plan-groups-manage').addEventListener('click', managePlanGroups);
    $('import-preview').addEventListener('click', runImportPreview);
    $('import-apply').addEventListener('click', runImportApply);
    $('import-file').addEventListener('change', async () => {
      const file = $('import-file').files?.[0];
      if (!file) return;
      $('import-text').value = await file.text();
      runImportPreview();
    });
    // Straight to the browser's own dialog. A document asks first,
    // because it has internal notes to leave out; a grid has no such
    // choice to make, so a question here would be ceremony.
    $('plans-print').addEventListener('click', () => window.print());
    $('agreements-load').addEventListener('click', loadAgreements);
    $('agreements-preview').addEventListener('click', () => previewAgreementApply(false));
    state.plans.wired = true;
  }

  const scope = state.plans.scope ?? 'current';
  const sort = state.plans.sort ?? 'staircase';

  // One group's matrix by default. Current and legacy plans side by side is
  // a dozen columns and a row of crosses for inclusions that were never on
  // half of them, which is worse than two readable grids.
  if (state.plans.groupId === undefined) {
    try {
      const first = (await api('/api/plans/plan-groups')).planGroups[0];
      state.plans.groupId = first ? first.id : '';
    } catch {
      state.plans.groupId = '';
    }
  }
  const groupId = state.plans.groupId ?? '';
  $('plans-scope').value = scope;
  $('plans-sort').value = sort;

  let matrix;
  try {
    matrix = await api(`/api/plans/matrix?scope=${scope}&sort=${sort}${groupId ? `&groupId=${groupId}` : ''}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }
  state.plans.matrix = matrix;
  matrixLegend();
  // Kept in step with the grid, so changing the plan group changes both
  // rather than leaving a worklist about plans you are no longer on.
  if (state.plans.tab === 'todo') drawPlanWork();

  // The group picker is driven by the groups that exist, not a hardcoded two.
  const groupSelect = $('plans-group');
  groupSelect.replaceChildren();
  const every = text('option', 'Every group side by side');
  every.value = '';
  groupSelect.append(every);
  for (const group of matrix.planGroups) {
    const option = document.createElement('option');
    option.value = group.id;
    option.textContent = `${group.name} (${group.planCount})`;
    groupSelect.append(option);
  }
  if (matrix.ungroupedCount) {
    const none = text('option', `Not in a group (${matrix.ungroupedCount})`);
    none.value = 'none';
    groupSelect.append(none);
  }
  // The value the grid was actually built with, not whatever the select held
  // before it was rebuilt: on the first load that is the empty placeholder,
  // and the picker then said "every group" over a single group's grid.
  groupSelect.value = groupId;

  // A grid that quietly dropped rows is a grid nobody can trust, so it says.
  $('plans-scope-note').textContent = [
    `${matrix.currentCount} in use, ${matrix.archivedCount} archived`,
    matrix.hiddenCount
      ? `${matrix.hiddenCount} inclusions do not appear on this group`
      : '',
    matrix.unfiledCount
      ? `${matrix.unfiledCount} inclusions are not filed into a plan group, so they show everywhere`
      : '',
    sort === 'staircase'
      ? 'Columns run from the plan that includes least to the one that includes most, and the ticks stack down from the top of each band'
      : '',
  ].filter(Boolean).join('. ');

  $('plans-counts').replaceChildren(
    stat(matrix.plans.length, 'plans'),
    stat(matrix.featureCount, 'inclusions'),
    stat(matrix.summary.yes, 'included', 'ok'),
    stat(matrix.undecided, 'cells nobody has decided', matrix.undecided ? 'warn' : ''),
    stat(matrix.unexplained, 'inclusions nobody has explained', matrix.unexplained ? 'warn' : ''),
    stat(matrix.noOutOfScope, 'with nothing out of scope written', matrix.noOutOfScope ? 'warn' : ''),
  );

  const holder = $('matrix-holder');
  holder.replaceChildren();

  if (!matrix.plans.length || !matrix.featureCount) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    emptyState(empty, 'The grid is empty',
      'Add your plans, then add what each one includes. Link an inclusion to a standard and an assessment can suggest from it.');
    holder.append(empty);
    return;
  }

  const card = document.createElement('div');
  card.className = 'card flush';
  const table = document.createElement('table');
  table.className = 'matrix';

  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  hr.append(text('th', 'Inclusion'));
  for (const plan of matrix.plans) {
    const th = document.createElement('th');
    // The column heading is the way in to the plan itself.
    const open = text('button', plan.name);
    open.type = 'button';
    open.className = 'row-open';
    open.addEventListener('click', () => openPlanForEdit(plan.id));
    th.append(open);
    if (plan.retiredAt) th.append(text('span', 'archived', 'flag'));
    if (plan.planGroupName) th.append(text('div', plan.planGroupName, 'muted'));
    hr.append(th);
  }
  thead.append(hr);
  table.append(thead);

  const tbody = document.createElement('tbody');
  for (const group of matrix.groups) {
    const band = document.createElement('tr');
    band.className = 'band';
    const bandCell = text('th', group.name);
    bandCell.colSpan = matrix.plans.length + 1;
    band.append(bandCell);
    tbody.append(band);

    for (const row of group.rows) {
      const tr = document.createElement('tr');
      const label = document.createElement('th');

      // The row name is the way in to what the inclusion actually means.
      const open = text('button', row.name);
      open.type = 'button';
      open.className = 'row-open';
      open.addEventListener('click', () => openInclusion(row.featureId));
      label.append(open);

      // An inclusion nobody has explained is invisible otherwise, and a tick
      // with no explanation is the row worth chasing.
      if (row.described && !row.described.explained) {
        label.append(text('span', 'not explained', 'flag'));
      } else if (row.described && !row.described.hasOutOfScope) {
        label.append(text('span', 'nothing out of scope', 'flag'));
      }

      if (row.description) label.append(text('div', row.description, 'muted'));
      if (row.standardId) label.append(text('div', 'Assessed against a standard', 'muted'));
      if (row.links?.length) label.append(text('div', `${row.links.length} linked`, 'muted'));
      tr.append(label);

      for (const cell of row.cells) {
        const td = document.createElement('td');
        td.className = 'cell';
        td.append(markCell(cell.included, cell.decided));
        // How often sits above the free text, because it is the part a
        // client holds us to and the part the datasheet will read.
        if (cell.decided && cell.cadence) {
          td.append(text('span', cadenceWord(cell.cadence), 'detail cadence'));
        }
        if (cell.decided && cell.detail) td.append(text('span', cell.detail, 'detail'));
        if (can('plans:edit')) {
          td.classList.add('clickable');
          td.addEventListener('click', () => editCell(cell.planId, row, cell));
        }
        tr.append(td);
      }
      tbody.append(tr);
    }
  }
  table.append(tbody);
  card.append(table);
  holder.append(card);
}

async function editCell(planId, row, cell) {
  const body = document.createElement('div');
  body.className = 'form';

  const wrap = document.createElement('label');
  wrap.append(text('span', 'Does this plan include it'));
  const select = document.createElement('select');
  for (const [value, label] of [
    ['', 'Nobody has decided yet'],
    ['yes', 'Yes, included'],
    ['no', 'No, not included'],
    ['optional', 'Optional'],
    ['addon', 'Available as an add-on'],
    ['payg', 'Pay as you go'],
    ['quoted', 'Quoted'],
    ['project', 'Quoted project'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    if (value === (cell.included ?? '')) option.selected = true;
    select.append(option);
  }
  wrap.append(select);

  // How often, where the inclusion is something that recurs. Most are not,
  // so the honest default is that nobody has said rather than a frequency
  // picked because the box was there.
  const periodWrap = document.createElement('label');
  periodWrap.append(text('span', 'How often, where it recurs'));
  const period = document.createElement('select');
  const noPeriod = document.createElement('option');
  noPeriod.value = '';
  noPeriod.textContent = 'Not a recurring thing';
  period.append(noPeriod);
  for (const option of planCadences()) {
    const el = document.createElement('option');
    el.value = option.key;
    el.textContent = option.name;
    if (option.key === cell.cadence) el.selected = true;
    period.append(el);
  }
  periodWrap.append(period);

  // How late it can run before the service record calls it overdue. Blank
  // means the sensible default for that period, which is what nearly every
  // row wants. It is here rather than hard coded because a quarterly review
  // slipping a fortnight is normal and a monthly backup check slipping a
  // fortnight is not.
  const graceWrap = document.createElement('label');
  graceWrap.append(text('span', 'Grace in days, before it counts as overdue'));
  const grace = document.createElement('input');
  grace.type = 'number';
  grace.min = '0';
  grace.max = '365';
  grace.value = Number.isInteger(cell.graceDays) ? String(cell.graceDays) : '';
  grace.placeholder = 'the usual for that period';
  graceWrap.append(grace);
  // A grace with no period to be late against is meaningless, and the
  // route refuses it. Say so here rather than letting somebody type a
  // number and find out on save.
  const sayGrace = () => {
    grace.disabled = !period.value;
    if (!period.value) grace.value = '';
  };
  period.addEventListener('change', sayGrace);
  sayGrace();

  const detailWrap = document.createElement('label');
  detailWrap.append(text('span', 'Detail, where a tick is not specific enough'));
  const detail = document.createElement('input');
  detail.value = cell.detail ?? '';
  detail.placeholder = 'Business Premium, up to 10 devices';
  detailWrap.append(detail);

  body.append(wrap, periodWrap, graceWrap, detailWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    try {
      await api(`/api/plans/${planId}/features/${row.featureId}`, {
        method: 'PUT',
        body: {
          included: select.value || null,
          cadence: period.value || null,
          // Blank means the default for the period. Zero means none, and
          // has to survive as a number rather than fall through to blank.
          graceDays: grace.value === '' ? null : Number(grace.value),
          detail: detail.value.trim() || null,
        },
      });
      closeModal();
      loadPlans();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal(row.name, body);
}

async function newPlan() {
  const body = document.createElement('div');
  body.className = 'form';
  const fields = {};
  for (const [key, label, placeholder] of [
    ['name', 'Plan name', 'Cyber First'],
    ['summary', 'What it is', ''],
    ['audience', 'Who it is for, in a sentence a technician can repeat', ''],
  ]) {
    const wrap = document.createElement('label');
    wrap.append(text('span', label));
    const input = document.createElement('input');
    input.placeholder = placeholder;
    wrap.append(input);
    body.append(wrap);
    fields[key] = input;
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Add the plan');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    if (!fields.name.value.trim()) return toast('A plan needs a name', 'bad');
    try {
      await api('/api/plans', {
        method: 'POST',
        body: {
          key: fields.name.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          name: fields.name.value.trim(),
          summary: fields.summary.value.trim() || null,
          audience: fields.audience.value.trim() || null,
          position: (state.plans.matrix?.plans.length ?? 0) * 10 + 10,
        },
      });
      closeModal();
      toast('Plan added', 'ok');
      loadPlans();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);
  openModal('New plan', body);
}

// Add an inclusion and decide every plan in one go. Adding the row and then
// clicking eight cells is the same work spread over eight screens, and the
// half-filled row in between reads as a row nobody has decided.
async function newFeature() {
  let groups;
  let planGroups;
  let plans;
  try {
    [groups, planGroups, plans] = await Promise.all([
      api('/api/plans/groups'),
      api('/api/plans/plan-groups'),
      api('/api/plans?scope=all'),
    ]);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const body = document.createElement('div');
  body.className = 'form';

  const nameWrap = document.createElement('label');
  nameWrap.append(text('span', 'What they get'));
  const name = document.createElement('input');
  name.placeholder = 'MFA enforced for every user';
  nameWrap.append(name);

  const descWrap = document.createElement('label');
  descWrap.append(text('span', 'One line, shown on the grid'));
  const description = document.createElement('input');
  descWrap.append(description);

  const bandWrap = document.createElement('label');
  bandWrap.append(text('span', 'Band it sits in'));
  const band = document.createElement('select');
  const noBand = text('option', 'Ungrouped');
  noBand.value = '';
  band.append(noBand);
  for (const g of groups.groups) {
    const option = document.createElement('option');
    option.value = g.id;
    option.textContent = g.name;
    band.append(option);
  }
  const newBandName = document.createElement('input');
  newBandName.placeholder = 'Or type a new band name';
  bandWrap.append(band, newBandName);

  body.append(nameWrap, descWrap, bandWrap);

  // --- which plans ----------------------------------------------------------

  // Which matrices this inclusion appears on at all. Security awareness
  // training was never on a legacy plan, so it should not be a line there,
  // not even a row of crosses: a cross says somebody considered it and said
  // no, and nobody did.
  const scopeWrap = document.createElement('div');
  scopeWrap.append(text('span', 'Which plan groups it appears on', 'field-label'));
  const scopeBoxes = new Map();
  const scopeList = document.createElement('div');
  scopeList.className = 'pick-list';
  for (const g of planGroups.planGroups) {
    const row = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    // Default to whatever the grid is showing, since that is almost always
    // the group somebody is working in.
    box.checked = String(state.plans.groupId ?? '') === String(g.id);
    row.append(box, text('span', `${g.name} (${g.planCount} plans)`));
    scopeList.append(row);
    scopeBoxes.set(g.id, box);
  }
  if (!planGroups.planGroups.length) {
    scopeList.append(text('p', 'No plan groups yet, so it will show everywhere.', 'muted'));
  }
  scopeWrap.append(scopeList);
  body.append(scopeWrap);

  for (const box of scopeBoxes.values()) {
    box.addEventListener('change', () => renderPicks());
  }

  body.append(text('span', 'What each plan gives them', 'field-label'));

  const picks = document.createElement('div');
  picks.className = 'pick-list';
  body.append(picks);

  const tools = document.createElement('div');
  tools.className = 'head-actions';
  body.append(tools);

  const selects = new Map();

  // Exactly the plans in the groups this inclusion appears on. Ticking a
  // group adds its plans here, which is the whole point of ticking it.
  function plansInGroup() {
    const scoped = [...scopeBoxes.entries()]
      .filter(([, box]) => box.checked).map(([id]) => String(id));
    return plans.plans
      .filter((p) => !p.retiredAt)
      .filter((p) => !scoped.length || scoped.includes(String(p.planGroupId ?? '')));
  }

  function renderPicks() {
    picks.replaceChildren();
    selects.clear();
    const inGroup = plansInGroup();

    if (!inGroup.length) {
      picks.append(text('p', 'No plans in that group yet.', 'muted'));
      return;
    }

    for (const plan of inGroup) {
      const row = document.createElement('label');
      row.append(text('span', plan.name));
      const select = document.createElement('select');
      for (const [value, label] of [
        ['', 'Undecided'],
        ['yes', 'Included'],
        ['no', 'Not included'],
        ['optional', 'Optional'],
        ['addon', 'Add-on'],
        ['payg', 'PAYG'],
        ['quoted', 'Quoted'],
        ['project', 'Quoted project'],
      ]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        select.append(option);
      }
      row.append(select);
      picks.append(row);
      selects.set(plan.id, select);
    }
  }

  function setAll(value) {
    for (const select of selects.values()) select.value = value;
  }

  for (const [label, value] of [
    ['Included everywhere', 'yes'],
    ['Not included anywhere', 'no'],
    ['Leave all undecided', ''],
  ]) {
    const button = text('button', label);
    button.type = 'button';
    button.className = 'small';
    button.addEventListener('click', () => setAll(value));
    tools.append(button);
  }

  renderPicks();

  // --- the standard ---------------------------------------------------------

  const standardWrap = document.createElement('label');
  standardWrap.append(text('span',
    'The standard this is evidence for. A client on a plan that includes it then gets a suggestion at their next assessment'));
  const standard = document.createElement('select');
  const noStandard = text('option', 'Not evidence for a standard');
  noStandard.value = '';
  standard.append(noStandard);
  for (const s of await standardOptions()) {
    const option = document.createElement('option');
    option.value = s.id;
    option.textContent = `${s.domainName}: ${s.title}`;
    standard.append(option);
  }
  standardWrap.append(standard);
  body.append(standardWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Add the inclusion');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    if (!name.value.trim()) return toast('An inclusion needs a name', 'bad');

    // Read the cells before anything is written, so a failure halfway leaves
    // a plain row rather than a row decided for some plans and not others.
    const decided = [...selects.entries()]
      .filter(([, select]) => select.value)
      .map(([planId, select]) => ({ planId, included: select.value }));

    try {
      let groupId = band.value || null;
      if (newBandName.value.trim()) {
        const created = await api('/api/plans/groups', {
          method: 'POST', body: { name: newBandName.value.trim() },
        });
        groupId = created.group.id;
      }

      const created = await api('/api/plans/features', {
        method: 'POST',
        body: {
          key: `${name.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`,
          name: name.value.trim(),
          description: description.value.trim() || null,
          groupId,
          standardId: standard.value || null,
          planGroupIds: [...scopeBoxes.entries()]
            .filter(([, box]) => box.checked).map(([id]) => id),
        },
      });

      for (const cell of decided) {
        await api(`/api/plans/${cell.planId}/features/${created.feature.id}`, {
          method: 'PUT', body: { included: cell.included },
        });
      }

      closeModal();
      toast(decided.length
        ? `Added, and decided for ${decided.length} plans`
        : 'Added. Every plan is undecided until somebody says otherwise', 'ok');
      loadPlans();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal('New inclusion', body);
}

async function openClientPlan(clientId, into = undefined) {
  if (into !== undefined) state.plans.holder = into;
  const holder = state.plans.holder ?? $('client-plan');
  state.plans.clientId = clientId || null;
  holder.replaceChildren();
  if (!clientId) return;

  let result;
  try {
    result = await api(`/api/plans/clients/${clientId}/plan`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const head = document.createElement('div');
  head.className = 'card';
  if (!result.onPlan) {
    head.append(text('h2', 'Not on a plan'));
    head.append(text('p',
      'Nobody has recorded a plan for this client, so nothing below is decided. That is not the same as them getting nothing.',
      'muted'));
  } else {
    head.append(text('h2', 'On these plans'));
    for (const plan of result.plans.filter((p) => !p.endedOn)) {
      head.append(text('span', plan.planName, 'chip ok'));
    }
    const counts = document.createElement('div');
    counts.className = 'stat-row';
    const kinds = {
      all: '', included: 'ok', optional: 'warn', payg: '', excluded: '',
      undecided: result.counts.undecided ? 'warn' : '',
      overridden: result.counts.overridden ? 'warn' : '',
    };
    for (const filter of INCLUSION_FILTERS) {
      const n = result.features.filter(filter.match).length;
      const tile = stat(n, filter.label, kinds[filter.key] ?? '');
      tile.classList.add('is-filter');
      tile.setAttribute('role', 'button');
      tile.tabIndex = 0;
      tile.setAttribute('aria-pressed', String(state.plans.filter === filter.key));
      // A filter that would empty the table is drawn, so the nought is
      // still readable, and refuses the click rather than showing a
      // blank screen somebody has to undo.
      if (n === 0 && filter.key !== 'all') tile.classList.add('is-empty');
      else {
        const pick = () => {
          state.plans.filter = state.plans.filter === filter.key ? 'all' : filter.key;
          openClientPlan(clientId);
        };
        tile.addEventListener('click', pick);
        tile.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
        });
      }
      counts.append(tile);
    }
    head.append(counts);
    head.append(text('p',
      'The tiles are the filter. Click one to see only those, and again to go back to everything.',
      'muted hint'));
  }

  const add = text('button', 'Put them on a plan');
  add.type = 'button';
  add.className = 'small';
  add.addEventListener('click', () => addClientPlan(clientId));
  head.append(add);
  holder.append(head);

  // What this client does differently, together and at the top, because it
  // is the part somebody opened this screen to find.
  const different = result.features.filter((f) => f.origin === 'override');
  if (different.length) {
    const card = document.createElement('div');
    card.className = 'card';
    card.append(text('h2', 'Different for this client'));
    for (const feature of different) {
      card.append(overrideBlock(feature, clientId));
    }
    holder.append(card);
  }

  const card = document.createElement('div');
  card.className = 'card flush';
  const table = document.createElement('table');
  // Detail is the column that grows. Without this the inclusion name took
  // half the table and everything that mattered was pushed to the right.
  table.className = 'inclusion-table';
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of ['What they get', 'They have', 'Detail', 'From', '']) hr.append(text('th', h));
  thead.append(hr);
  const tbody = document.createElement('tbody');

  const chosen = INCLUSION_FILTERS.find((f) => f.key === state.plans.filter)
    ?? INCLUSION_FILTERS[0];
  // Sorted by what they get rather than by name, because the question
  // this screen answers is "what do they get", and an alphabetical list
  // makes somebody read all thirty nine rows to find out.
  const shown = result.features
    .filter(chosen.match)
    .slice()
    .sort((a, b) => (inclusionRank(a) - inclusionRank(b)) || a.name.localeCompare(b.name));

  if (chosen.key !== 'all') {
    const note = document.createElement('div');
    note.className = 'notice';
    note.append(text('span', `Showing ${shown.length} of ${result.features.length}: ${chosen.label}. `));
    const clear = text('button', 'Show everything', 'link');
    clear.type = 'button';
    clear.addEventListener('click', () => {
      state.plans.filter = 'all';
      openClientPlan(clientId);
    });
    note.append(clear);
    holder.append(note);
  }

  for (const feature of shown) {
    const tr = document.createElement('tr');

    const nameCell = document.createElement('td');
    const open = text('button', feature.name);
    open.type = 'button';
    open.className = 'row-open';
    open.addEventListener('click', () => openInclusion(feature.featureId));
    nameCell.append(open);
    tr.append(nameCell);

    const mark = document.createElement('td');
    mark.append(markCell(feature.included, feature.decided));
    if (feature.origin === 'override') {
      mark.append(text('span', 'overridden', 'flag'));
    }
    tr.append(mark);

    tr.append(text('td', feature.note ?? feature.detail ?? ''));

    const from = document.createElement('td');
    if (feature.origin === 'override') {
      from.append(text('span', 'This client', 'chip warn'));
      // The plan's answer never disappears. That this client is different is
      // the whole point of the row.
      from.append(text('div',
        feature.plan.decided
          ? `Their plan says ${INCLUSION_MARK[feature.plan.included]}`
          : 'Their plan says nothing',
        'muted'));
    } else {
      from.append(text('span', feature.fromPlanName ?? ''));
    }
    tr.append(from);

    const actions = document.createElement('td');
    const button = text('button', feature.origin === 'override' ? 'Change' : 'Override');
    button.type = 'button';
    button.className = 'small';
    button.addEventListener('click', () => overrideInclusion(clientId, feature));
    actions.append(button);
    if (feature.origin === 'override') {
      const back = text('button', 'Back to the plan');
      back.type = 'button';
      back.className = 'small';
      back.addEventListener('click', async () => {
        if (!window.confirm(`Drop the override on "${feature.name}" and go back to what their plan says?`)) return;
        try {
          await api(`/api/plans/clients/${clientId}/inclusions/${feature.featureId}`, { method: 'DELETE' });
          toast('Back to the plan', 'ok');
          openClientPlan(clientId);
        } catch (err) {
          toast(err.message, 'bad');
        }
      });
      actions.append(back);
    }
    tr.append(actions);

    tbody.append(tr);
  }
  table.append(thead, tbody);
  card.append(table);
  holder.append(card);
}

function overrideBlock(feature, clientId) {
  const block = document.createElement('div');
  block.className = 'section-block is-out-of-scope';

  const head = document.createElement('div');
  head.className = 'section-head';
  head.append(text('b', feature.name));
  head.append(text('span', INCLUSION_MARK[feature.included], `chip ${feature.included === 'yes' ? 'ok' : (feature.included === 'no' ? 'bad' : 'warn')}`));
  head.append(text('span',
    feature.plan.decided
      ? `their plan says ${INCLUSION_MARK[feature.plan.included]}`
      : 'their plan says nothing',
    'chip'));
  block.append(head);

  block.append(text('div', feature.reason ?? 'No reason recorded', 'intro'));
  if (feature.note) block.append(text('div', feature.note, 'muted'));
  if (feature.decidedByName) {
    block.append(text('div', `${feature.decidedByName}, ${when(feature.decidedAt)}`, 'standard-meta'));
  }
  return block;
}

async function overrideInclusion(clientId, feature) {
  const body = document.createElement('div');
  body.className = 'form';

  body.append(text('p',
    feature.plan.decided
      ? `Their plan says ${INCLUSION_MARK[feature.plan.included]}${feature.plan.fromPlanName ? `, from ${feature.plan.fromPlanName}` : ''}.`
      : 'Their plan says nothing about this.',
    'muted'));

  const wrap = document.createElement('label');
  wrap.append(text('span', 'What this client actually gets'));
  const select = document.createElement('select');
  for (const [value, label] of [
    ['yes', 'Included'],
    ['no', 'Not included'],
    ['optional', 'Optional'],
    ['addon', 'Add-on'],
    ['payg', 'PAYG'],
    ['quoted', 'Quoted'],
    ['project', 'Quoted project'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    if (feature.origin === 'override' && feature.included === value) option.selected = true;
    else if (feature.origin !== 'override' && value === 'yes') option.selected = true;
    select.append(option);
  }
  wrap.append(select);

  const reasonWrap = document.createElement('label');
  reasonWrap.append(text('span',
    'Why. Required, because an add-on nobody can explain later is a billing argument waiting to happen'));
  const reason = document.createElement('textarea');
  reason.rows = 3;
  reason.value = feature.reason ?? '';
  reason.placeholder = 'Bought the Add-New add-on in January.';
  reasonWrap.append(reason);

  const noteWrap = document.createElement('label');
  noteWrap.append(text('span', 'Anything else worth knowing. Shown on the row'));
  const note = document.createElement('input');
  note.value = feature.note ?? '';
  note.placeholder = 'From 1 March 2026, quote Q-1043';
  noteWrap.append(note);

  body.append(wrap, reasonWrap, noteWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    if (!reason.value.trim()) return toast('An override needs a reason', 'bad');
    try {
      await api(`/api/plans/clients/${clientId}/inclusions/${feature.featureId}`, {
        method: 'PUT',
        body: {
          included: select.value,
          reason: reason.value.trim(),
          note: note.value.trim() || null,
        },
      });
      closeModal();
      toast('Saved', 'ok');
      openClientPlan(clientId);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal(feature.name, body);
}


// The plans are fetched every time this opens rather than read out of
// state.plans.matrix. The matrix is one group at a time and is empty until
// somebody has been to the Plans screen, so reading it here drew a picker
// with nothing in it for anyone who came in through a client.
async function addClientPlan(clientId) {
  const body = document.createElement('div');
  body.className = 'form';

  let plans = [];
  try {
    plans = (await api('/api/plans?scope=current')).plans ?? [];
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  if (!plans.length) {
    body.append(text('p',
      'There are no current plans to put them on. Plans are set up on the Plans screen, and an archived plan is deliberately not offered here.',
      'muted'));
    openModal('Put a client on a plan', body);
    return;
  }

  const wrap = document.createElement('label');
  wrap.append(text('span', 'Plan'));
  const select = document.createElement('select');

  // Grouped, because two plan groups can hold a plan of the same name and
  // the picker is the one screen where that is invisible.
  const byGroup = new Map();
  for (const plan of plans) {
    const key = plan.planGroupName ?? '';
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(plan);
  }
  for (const [groupName, inGroup] of byGroup) {
    let holder = select;
    if (groupName) {
      holder = document.createElement('optgroup');
      holder.label = groupName;
    }
    for (const plan of inGroup) {
      const option = document.createElement('option');
      option.value = plan.id;
      option.textContent = plan.name;
      holder.append(option);
    }
    if (holder !== select) select.append(holder);
  }
  wrap.append(select);
  body.append(wrap);

  const startedWrap = document.createElement('label');
  startedWrap.append(text('span', 'Started on'));
  const started = document.createElement('input');
  started.type = 'date';
  startedWrap.append(started);
  body.append(startedWrap);
  body.append(text('p',
    'Leave it blank if nobody knows. A guessed start date reads as a fact later.',
    'muted'));

  const noteWrap = document.createElement('label');
  noteWrap.append(text('span', 'Note'));
  const note = document.createElement('input');
  note.type = 'text';
  note.placeholder = 'optional';
  noteWrap.append(note);
  body.append(noteWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Put them on it');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    try {
      await api(`/api/plans/clients/${clientId}/plan`, {
        method: 'POST',
        body: {
          planId: select.value,
          startedOn: started.value || null,
          note: note.value.trim() || null,
        },
      });
      closeModal();
      toast('Plan recorded', 'ok');
      openClientPlan(clientId);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);
  openModal('Put a client on a plan', body);
}

// --- onboarding -------------------------------------------------------------

async function loadOnboarding() {
  if (!state.onboarding.wired) {
    $('onboarding-new-template').addEventListener('click', newOnboardingTemplate);
    $('onboarding-start').addEventListener('click', startOnboarding);
    state.onboarding.wired = true;
  }

  let runs;
  let templates;
  try {
    [runs, templates] = await Promise.all([
      api('/api/onboarding/runs'),
      api('/api/onboarding/templates'),
    ]);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  state.onboarding.runs = runs.runs;
  state.onboarding.templates = templates.templates;

  const runHolder = $('onboarding-runs');
  runHolder.replaceChildren();
  if (!runs.runs.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    emptyState(empty, 'Nobody is being onboarded',
      'Start one from a template and every step is snapshotted, so a later template edit cannot change what somebody already signed off.');
    runHolder.append(empty);
  } else {
    for (const run of runs.runs) {
      const card = document.createElement('div');
      card.className = 'run-card';
      const head = document.createElement('div');
      head.className = 'run-head';
      head.append(text('b', run.clientName));
      head.append(text('span', run.status.replace('_', ' '),
        `chip ${run.status === 'complete' ? 'ok' : 'warn'}`));
      card.append(head);
      card.append(text('div', run.name, 'muted'));
      card.append(text('div',
        `${run.settledCount} of ${run.stepCount} settled${run.ownerName ? `, owned by ${run.ownerName}` : ', nobody owns it'}`,
        'standard-meta'));
      card.addEventListener('click', () => openOnboarding(run.id));
      runHolder.append(card);
    }
  }

  const templateHolder = $('onboarding-templates');
  templateHolder.replaceChildren();
  if (!templates.templates.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    emptyState(empty, 'No onboarding template yet',
      'Write the standard onboarding once: the steps, the stages, and whose job each one is.');
    templateHolder.append(empty);
  } else {
    for (const template of templates.templates) {
      const card = document.createElement('div');
      card.className = 'run-card';
      const head = document.createElement('div');
      head.className = 'run-head';
      head.append(text('b', template.name));
      head.append(text('span', `${template.stepCount} steps`, 'chip'));
      if (!template.publishedAt) head.append(text('span', 'draft', 'chip warn'));
      card.append(head);
      if (template.summary) card.append(text('div', template.summary, 'muted'));
      card.append(text('div', `${template.runCount} onboardings run from it`, 'standard-meta'));
      card.addEventListener('click', () => openOnboardingTemplate(template.id));
      templateHolder.append(card);
    }
  }
}

async function newOnboardingTemplate() {
  const name = window.prompt('Name for the onboarding template', 'Standard client onboarding');
  if (!name) return;
  try {
    const result = await api('/api/onboarding/templates', {
      method: 'POST',
      body: { key: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name },
    });
    toast('Template created', 'ok');
    openOnboardingTemplate(result.template.id);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function openOnboardingTemplate(id) {
  let result;
  let roles;
  try {
    [result, roles] = await Promise.all([
      api(`/api/onboarding/templates/${id}`),
      api('/api/accountability/teams'),
    ]);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const body = document.createElement('div');
  if (!result.steps.length) {
    body.append(text('p', 'No steps yet. A template with no steps cannot start an onboarding.', 'muted'));
  }

  let stage = null;
  for (const step of result.steps) {
    if (step.stage !== stage) {
      stage = step.stage;
      body.append(text('h2', stage, 'sub'));
    }
    const card = document.createElement('div');
    card.className = 'step is-standard clickable';
    const head = document.createElement('div');
    head.className = 'step-head';
    head.append(text('span', step.title, 'step-title'));
    if (!step.required) head.append(text('span', 'optional', 'chip'));
    head.append(text('span', step.roleName ?? 'nobody assigned',
      `chip ${step.roleName ? '' : 'warn'}`.trim()));
    card.append(head);
    if (step.detail) card.append(text('div', step.detail, 'standard-why'));
    if (step.processName) card.append(text('div', `Process: ${step.processName}`, 'standard-meta'));
    if (step.standardTitle) card.append(text('div', `Standard: ${step.standardTitle}`, 'standard-meta'));
    card.addEventListener('click', () => openStepAccountability(
      'onboarding_template_step', step.id, step.title,
      'Who signs this off, and where it is done.',
      {
        // The team whose job it is already lives on the step and is frozen
        // into every run that starts, so it is shown here rather than asked
        // for twice.
        hide: ['responsible'],
        instead: {
          name: step.roleName ?? null,
          note: 'Set on the step itself, and snapshotted into every run that starts.',
        },
      },
    ));
    body.append(card);
  }

  if (can('onboarding:setup')) {
    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const add = text('button', 'Add a step');
    add.type = 'button';
    add.className = 'primary';
    add.addEventListener('click', () => addOnboardingStep(id, roles.teams));
    actions.append(add);
    body.append(actions);
  }

  openModal(result.template.name, body);
}

async function addOnboardingStep(templateId, roles) {
  const body = document.createElement('div');
  body.className = 'form';

  const titleWrap = document.createElement('label');
  titleWrap.append(text('span', 'What has to happen'));
  const title = document.createElement('input');
  titleWrap.append(title);

  const detailWrap = document.createElement('label');
  detailWrap.append(text('span', 'Detail'));
  const detail = document.createElement('textarea');
  detail.rows = 2;
  detailWrap.append(detail);

  const stageWrap = document.createElement('label');
  stageWrap.append(text('span', 'Stage'));
  const stageInput = document.createElement('input');
  stageInput.value = 'Commercial';
  stageInput.placeholder = 'Commercial, Technical, Handover';
  stageWrap.append(stageInput);

  const roleWrap = document.createElement('label');
  roleWrap.append(text('span', 'Whose job. A step with no role is a step nobody does'));
  const role = document.createElement('select');
  for (const r of roles) {
    const option = document.createElement('option');
    option.value = r.id;
    option.textContent = r.name;
    role.append(option);
  }
  roleWrap.append(role);

  const requiredWrap = document.createElement('label');
  requiredWrap.className = 'checkbox';
  const required = document.createElement('input');
  required.type = 'checkbox';
  required.checked = true;
  requiredWrap.append(required, text('span', 'Required. The onboarding is not complete without it'));

  body.append(titleWrap, detailWrap, stageWrap, roleWrap, requiredWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Add it');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    if (!title.value.trim()) return toast('A step needs a title', 'bad');
    try {
      await api(`/api/onboarding/templates/${templateId}/steps`, {
        method: 'POST',
        body: {
          title: title.value.trim(),
          detail: detail.value.trim() || null,
          stage: stageInput.value.trim() || 'general',
          roleId: role.value,
          required: required.checked,
        },
      });
      closeModal();
      openOnboardingTemplate(templateId);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal('Add an onboarding step', body);
}

async function startOnboarding() {
  if (!state.onboarding.templates.length) {
    return toast('Write an onboarding template first', 'bad');
  }

  const clients = await clientOptions();
  const body = document.createElement('div');
  body.className = 'form';

  const clientWrap = document.createElement('label');
  clientWrap.append(text('span', 'Client'));
  const client = document.createElement('select');
  for (const c of clients) {
    const option = document.createElement('option');
    option.value = c.id;
    option.textContent = c.name;
    client.append(option);
  }
  clientWrap.append(client);

  const templateWrap = document.createElement('label');
  templateWrap.append(text('span', 'Template'));
  const template = document.createElement('select');
  for (const t of state.onboarding.templates) {
    const option = document.createElement('option');
    option.value = t.id;
    option.textContent = `${t.name} (${t.stepCount} steps)`;
    template.append(option);
  }
  templateWrap.append(template);

  body.append(clientWrap, templateWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Start the onboarding');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    const clientName = client.options[client.selectedIndex].textContent;
    try {
      const result = await api('/api/onboarding/runs', {
        method: 'POST',
        body: {
          clientId: client.value,
          templateId: template.value,
          name: `${clientName} onboarding`,
        },
      });
      closeModal();
      toast(`${result.steps} steps snapshotted`, 'ok');
      loadOnboarding();
      openOnboarding(result.onboarding.id);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal('Onboard a client', body);
}

async function openOnboarding(id) {
  let result;
  try {
    result = await api(`/api/onboarding/runs/${id}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const { onboarding, report } = result;
  const body = document.createElement('div');

  const pair = document.createElement('div');
  pair.className = 'score-pair';
  pair.append(scoreBlock(report.progress.percent, 'settled',
    `${report.progress.done} done, ${report.progress.skipped} skipped`));
  const outstanding = document.createElement('div');
  outstanding.append(text('div',
    report.progress.requiredOutstanding === 0 ? 'Nothing required outstanding' : `${report.progress.requiredOutstanding} required steps left`,
    'score-big none'));
  outstanding.append(text('div', 'required outstanding', 'score-label'));
  pair.append(outstanding);
  body.append(pair);

  if (report.progress.unassigned) {
    const warn = document.createElement('div');
    warn.className = 'notice warn';
    warn.textContent = `${report.progress.unassigned} steps have nobody against them. Those are the ones that do not happen.`;
    body.append(warn);
  }

  if (report.blocked.length) {
    const box = document.createElement('div');
    box.className = 'notice warn';
    box.append(text('strong', 'Blocked: '));
    box.append(document.createTextNode(report.blocked.map((b) => `${b.title} (${b.note})`).join('; ')));
    body.append(box);
  }

  for (const bucket of report.roles) {
    const block = document.createElement('div');
    block.className = 'role-block';
    const head = document.createElement('div');
    head.className = 'role-head';
    head.append(text('b', bucket.name));
    head.append(text('span', `${bucket.outstanding} of ${bucket.total} outstanding`,
      `chip ${bucket.outstanding ? 'warn' : 'ok'}`));
    block.append(head);

    for (const step of bucket.steps) {
      block.append(onboardingStepCard(step, id));
    }
    body.append(block);
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  if (onboarding.status === 'in_progress') {
    const finish = text('button', 'Mark the onboarding finished');
    finish.type = 'button';
    finish.className = 'primary';
    finish.addEventListener('click', async () => {
      try {
        await api(`/api/onboarding/runs/${id}/finish`, {
          method: 'POST',
          body: { version: onboarding.version, status: 'complete' },
        });
        closeModal();
        toast('Onboarding complete', 'ok');
        loadOnboarding();
      } catch (err) {
        if (err.status === 409 && window.confirm(`${err.message}. Finish it anyway?`)) {
          try {
            await api(`/api/onboarding/runs/${id}/finish`, {
              method: 'POST',
              body: { version: onboarding.version, status: 'complete', anyway: true },
            });
            closeModal();
            toast('Onboarding closed with exceptions', 'warn');
            loadOnboarding();
          } catch (inner) {
            toast(inner.message, 'bad');
          }
          return;
        }
        toast(err.message, 'bad');
      }
    });
    actions.append(finish);
  }
  body.append(actions);

  openModal(`${onboarding.clientName}: ${onboarding.name}`, body);
}

function onboardingStepCard(step, runId) {
  const card = document.createElement('div');
  card.className = `step is-${step.state === 'pending' ? 'standard' : step.state}`;

  const head = document.createElement('div');
  head.className = 'step-head';
  head.append(text('span', step.title, 'step-title'));
  head.append(text('span', step.stage, 'chip'));
  if (!step.required) head.append(text('span', 'optional', 'chip'));
  card.append(head);

  if (step.detail) card.append(text('div', step.detail, 'standard-why'));
  if (step.processName) card.append(text('div', `Process: ${step.processName}`, 'standard-meta'));
  if (step.standardTitle) card.append(text('div', `Standard: ${step.standardTitle}`, 'standard-meta'));
  if (step.note) card.append(text('div', step.note, 'exception'));
  if (step.settledByName) {
    card.append(text('div', `${step.settledByName}, ${when(step.settledAt)}`, 'standard-meta'));
  }

  const buttons = document.createElement('div');
  buttons.className = 'head-actions';
  for (const [next, label] of [['done', 'Done'], ['skipped', 'Skip'], ['blocked', 'Blocked'], ['pending', 'Reopen']]) {
    if (step.state === next) continue;
    const button = text('button', label);
    button.type = 'button';
    button.className = 'small';
    button.addEventListener('click', async () => {
      let note = step.note ?? null;
      if (next === 'skipped' || next === 'blocked') {
        note = window.prompt(`Why is it ${next}? A reason is required.`, '');
        if (note === null || !note.trim()) return;
      }
      try {
        await api(`/api/onboarding/steps/${step.id}`, {
          method: 'PATCH',
          body: { version: step.version, state: next, note: note ? note.trim() : null },
        });
        openOnboarding(runId);
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    buttons.append(button);
  }
  card.append(buttons);
  return card;
}


// --- what an inclusion actually means ---------------------------------------
//
// A tick answers "do they get it". This answers the question that follows and
// causes the argument: what exactly, and what not.

const LINK_KIND_LABEL = {
  kb: 'KB article',
  process: 'Process',
  standard: 'Standard',
  document: 'Document',
  url: 'Link',
};

function sectionBlock(section, { onEdit, onRemove } = {}) {
  const empty = !section.intro && section.points.length === 0;
  const block = document.createElement('div');
  block.className = `section-block is-${section.key}${empty ? ' is-empty' : ''}`;

  const head = document.createElement('div');
  head.className = 'section-head';
  head.append(text('b', section.title));
  if (!section.fixed) head.append(text('span', 'added here', 'chip'));
  if (onEdit) {
    const edit = text('button', empty ? 'Write it' : 'Edit');
    edit.type = 'button';
    edit.className = 'small';
    edit.addEventListener('click', onEdit);
    head.append(edit);
  }
  if (onRemove && !section.fixed) {
    const remove = text('button', 'Remove');
    remove.type = 'button';
    remove.className = 'small';
    remove.addEventListener('click', onRemove);
    head.append(remove);
  }
  block.append(head);

  if (section.intro) block.append(text('div', section.intro, 'intro'));

  if (section.points.length) {
    const list = document.createElement('ul');
    for (const point of section.points) list.append(text('li', point));
    block.append(list);
  }

  // The rule worth the whole feature: an empty Out of scope must not read as
  // nothing being out of scope.
  if (empty) {
    block.append(text('div',
      section.key === 'out-of-scope'
        ? 'Nobody has written down what this does not cover. That is not the same as nothing being excluded.'
        : 'Nobody has written this down yet.',
      'unwritten'));
  }

  return block;
}

async function openInclusion(featureId) {
  let result;
  try {
    result = await api(`/api/plans/features/${featureId}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const { content, described, links, plans } = result;
  const feature = { ...result.feature, planGroups: result.planGroups ?? [] };
  const admin = can('plans:edit');
  const body = document.createElement('div');

  if (feature.description) body.append(text('p', feature.description, 'muted'));

  // Where this row appears at all, before what it says on each plan.
  const where = document.createElement('div');
  where.className = 'head-actions';
  if (feature.planGroups.length) {
    for (const group of feature.planGroups) {
      where.append(text('span', group.planGroupName, 'chip'));
    }
  } else {
    where.append(text('span', 'Not filed into a plan group, so it shows on every matrix', 'chip warn'));
  }
  body.append(where);

  // Two columns, because this dialog is a workbench and the two halves of
  // it are different work. On the left the answers that are picked from a
  // list: which plans, who is accountable, what it links to. On the right
  // the prose somebody is actually writing. One stack at 1500px would be
  // a single line of text running the width of a monitor, which is wider
  // than anybody reads.
  const columns = document.createElement('div');
  columns.className = 'modal-columns';
  const left = document.createElement('div');
  const right = document.createElement('div');
  columns.append(left, right);
  body.append(columns);

  // Which plans give it, set here rather than only by knowing that the cells
  // on the grid are clickable. Finding a control by guessing is not finding
  // a control.
  if (plans.length) {
    left.append(text('h2', 'Which plans give it', 'sub'));
    const list = document.createElement('div');
    list.className = 'pick-list';
    const planSelects = new Map();

    for (const plan of plans) {
      const row = document.createElement('label');
      const name = document.createElement('span');
      name.append(text('span', plan.planName));
      if (plan.planGroupName) name.append(text('div', plan.planGroupName, 'muted'));
      row.append(name);

      if (admin) {
        const select = document.createElement('select');
        for (const [value, label] of [
          ['', 'Undecided'],
          ['yes', 'Included'],
          ['no', 'Not included'],
          ['optional', 'Optional'],
          ['addon', 'Add-on'],
          ['payg', 'PAYG'],
          ['quoted', 'Quoted'],
          ['project', 'Quoted project'],
        ]) {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = label;
          if ((plan.included ?? '') === value) option.selected = true;
          select.append(option);
        }
        row.append(select);
        planSelects.set(plan.planId, { select, was: plan.included ?? '' });
      } else {
        row.append(text('span', plan.decided ? INCLUSION_MARK[plan.included] : 'undecided'));
      }
      list.append(row);
    }
    left.append(list);

    if (admin) {
      const tools = document.createElement('div');
      tools.className = 'head-actions';
      for (const [label, value] of [
        ['Included everywhere', 'yes'],
        ['Not included anywhere', 'no'],
      ]) {
        const button = text('button', label);
        button.type = 'button';
        button.className = 'small';
        button.addEventListener('click', () => {
          for (const entry of planSelects.values()) entry.select.value = value;
        });
        tools.append(button);
      }

      const save = text('button', 'Save the plans');
      save.type = 'button';
      save.className = 'small primary';
      save.addEventListener('click', async () => {
        // Only the cells somebody actually changed are written, so saving
        // this does not stamp a decision on every other plan.
        const changed = [...planSelects.entries()]
          .filter(([, entry]) => entry.select.value !== entry.was);
        if (!changed.length) return toast('Nothing changed', '');
        try {
          for (const [planId, entry] of changed) {
            await api(`/api/plans/${planId}/features/${featureId}`, {
              method: 'PUT', body: { included: entry.select.value || null },
            });
          }
          toast(`${changed.length} plans updated`, 'ok');
          openInclusion(featureId);
          loadPlans();
        } catch (err) {
          toast(err.message, 'bad');
        }
      });
      tools.append(save);
      left.append(tools);
    }
  }

  // Who already does something different here, said before anybody changes
  // the matrix rather than discovered afterwards.
  if (result.overriding?.length) {
    const note = document.createElement('div');
    note.className = 'notice warn';
    note.append(text('strong',
      `${result.overriding.length} clients have this set differently and will not change: `));
    note.append(document.createTextNode(
      result.overriding.map((o) => `${o.clientName} (${INCLUSION_MARK[o.included] ?? o.included})`).join(', '),
    ));
    left.append(note);
  }

  if (!described.hasOutOfScope) {
    const warn = document.createElement('div');
    warn.className = 'notice warn';
    warn.textContent = 'Nothing is written down as out of scope. That is the half that stops an argument later.';
    right.append(warn);
  }

  right.append(text('h2', 'What it covers', 'sub'));
  for (const section of content.sections) {
    right.append(sectionBlock(section, {
      onEdit: admin ? () => editSection(feature, section) : null,
      onRemove: admin ? () => dropSection(feature, section) : null,
    }));
  }

  if (admin) {
    const add = text('button', 'Add a section');
    add.type = 'button';
    add.className = 'small';
    add.addEventListener('click', () => newSection(feature));
    right.append(add);
  }

  // Who owns it, who does it, and where. Drawn after it is in the document
  // so the block can redraw itself in place.
  left.append(text('h2', 'Who does it', 'sub'));
  const raci = document.createElement('div');
  left.append(raci);
  queueMicrotask(() => renderAccountability(raci, 'plan_feature', featureId));

  // Where the how-to lives.
  left.append(text('h2', 'Linked guidance', 'sub'));
  if (feature.standardTitle) {
    const row = document.createElement('div');
    row.className = 'link-row';
    row.append(text('span', 'assessed', 'kind'));
    row.append(text('span', `Evidence for the standard "${feature.standardTitle}"`));
    left.append(row);
  }
  if (!links.length) {
    left.append(text('p',
      'Nothing linked. An inclusion that cannot be explained beyond its name is one somebody will interpret for themselves.',
      'muted'));
  } else {
    for (const link of links) {
      const row = document.createElement('div');
      row.className = 'link-row';
      row.append(text('span', LINK_KIND_LABEL[link.kind] ?? link.kind, 'kind'));
      if (link.kind === 'process') {
        const open = text('button', link.processName ?? link.label);
        open.type = 'button';
        open.className = 'link';
        open.addEventListener('click', () => { closeModal(); openTemplate(link.processTemplateId); });
        row.append(open);
      } else if (link.kind === 'standard') {
        const open = text('button', link.standardTitle ?? link.label);
        open.type = 'button';
        open.className = 'link';
        open.addEventListener('click', () => { closeModal(); openStandard(link.standardId); });
        row.append(open);
      } else {
        const anchor = document.createElement('a');
        anchor.href = link.url;
        anchor.target = '_blank';
        anchor.rel = 'noreferrer noopener';
        anchor.textContent = link.label;
        row.append(anchor);
      }
      if (admin) {
        const remove = text('button', 'Remove');
        remove.type = 'button';
        remove.className = 'small';
        remove.addEventListener('click', async () => {
          try {
            await api(`/api/plans/feature-links/${link.id}`, { method: 'DELETE' });
            openInclusion(featureId);
          } catch (err) {
            toast(err.message, 'bad');
          }
        });
        row.append(remove);
      }
      left.append(row);
    }
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  if (admin) {
    const link = text('button', 'Add a link');
    link.type = 'button';
    link.className = 'small';
    link.addEventListener('click', () => addInclusionLink(feature));
    const edit = text('button', 'Edit the inclusion');
    edit.type = 'button';
    edit.className = 'small';
    edit.addEventListener('click', () => editInclusion(feature));
    actions.append(link, edit);
  }
  body.append(actions);

  openModal(feature.name, body, { full: true });
}

async function editSection(feature, section) {
  const body = document.createElement('div');
  body.className = 'form';

  if (!section.fixed) {
    const titleWrap = document.createElement('label');
    titleWrap.append(text('span', 'Section name'));
    const titleInput = document.createElement('input');
    titleInput.value = section.title;
    titleWrap.append(titleInput);
    body.append(titleWrap);
    body.dataset.hasTitle = 'true';
    body.titleInput = titleInput;
  }

  if (section.prompt) body.append(text('p', section.prompt, 'muted'));

  const introWrap = document.createElement('label');
  introWrap.append(text('span', 'Opening line, if one helps'));
  const intro = document.createElement('textarea');
  intro.rows = 2;
  intro.value = section.intro ?? '';
  intro.placeholder = section.key === 'included'
    ? 'A P1 or P2 we cannot resolve remotely and we come to site.'
    : '';
  introWrap.append(intro);

  const pointsWrap = document.createElement('label');
  pointsWrap.append(text('span', 'Points, one per line'));
  const points = document.createElement('textarea');
  points.rows = 7;
  points.value = section.points.join('\n');
  points.placeholder = section.key === 'out-of-scope'
    ? 'Recurring scheduled site visits\nAttending site to move desks or relocate equipment'
    : 'One point per line';
  pointsWrap.append(points);

  body.append(introWrap, pointsWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    try {
      await api(`/api/plans/features/${feature.id}/sections/${section.key}`, {
        method: 'PUT',
        body: {
          version: feature.version,
          title: body.titleInput ? body.titleInput.value : undefined,
          intro: intro.value,
          text: points.value,
        },
      });
      toast('Saved', 'ok');
      openInclusion(feature.id);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal(`${feature.name}: ${section.title}`, body);
}

async function newSection(feature) {
  const title = window.prompt('Name for the section', 'How we charge');
  if (!title || !title.trim()) return;
  try {
    await api(`/api/plans/features/${feature.id}/sections`, {
      method: 'POST',
      body: { version: feature.version, title: title.trim() },
    });
    openInclusion(feature.id);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function dropSection(feature, section) {
  if (!window.confirm(`Remove the "${section.title}" section and everything in it?`)) return;
  try {
    await api(`/api/plans/features/${feature.id}/sections/${section.key}?version=${feature.version}`, {
      method: 'DELETE',
    });
    openInclusion(feature.id);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function editInclusion(feature) {
  let groups;
  try {
    groups = await api('/api/plans/groups');
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const body = document.createElement('div');
  body.className = 'form';

  const nameWrap = document.createElement('label');
  nameWrap.append(text('span', 'What they get'));
  const name = document.createElement('input');
  name.value = feature.name;
  nameWrap.append(name);

  const descWrap = document.createElement('label');
  descWrap.append(text('span', 'One line, shown on the grid'));
  const description = document.createElement('input');
  description.value = feature.description ?? '';
  descWrap.append(description);

  const groupWrap = document.createElement('label');
  groupWrap.append(text('span', 'Band'));
  const group = document.createElement('select');
  const none = text('option', 'Ungrouped');
  none.value = '';
  group.append(none);
  for (const g of groups.groups) {
    const option = document.createElement('option');
    option.value = g.id;
    option.textContent = g.name;
    if (String(g.id) === String(feature.groupId)) option.selected = true;
    group.append(option);
  }
  groupWrap.append(group);

  const standardWrap = document.createElement('label');
  standardWrap.append(text('span', 'The standard this is evidence for'));
  const standard = document.createElement('select');
  const noStandard = text('option', 'Not evidence for a standard');
  noStandard.value = '';
  standard.append(noStandard);
  for (const s of await standardOptions()) {
    const option = document.createElement('option');
    option.value = s.id;
    option.textContent = `${s.domainName}: ${s.title}`;
    if (String(s.id) === String(feature.standardId)) option.selected = true;
    standard.append(option);
  }
  standardWrap.append(standard);

  // Which matrices it appears on at all.
  let planGroups = { planGroups: [] };
  try {
    planGroups = await api('/api/plans/plan-groups');
  } catch { /* leave it empty */ }

  const current = new Set((feature.planGroups ?? []).map((g) => String(g.planGroupId)));
  const scopeWrap = document.createElement('div');
  scopeWrap.append(text('span', 'Which plan groups it appears on', 'field-label'));
  const scopeList = document.createElement('div');
  scopeList.className = 'pick-list';
  const scopeBoxes = new Map();
  for (const g of planGroups.planGroups) {
    const row = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = current.has(String(g.id));
    row.append(box, text('span', `${g.name} (${g.planCount} plans)`));
    scopeList.append(row);
    scopeBoxes.set(g.id, box);
  }
  scopeWrap.append(scopeList);
  scopeWrap.append(text('p',
    'None ticked means nobody has filed it, and it shows on every matrix until somebody does.',
    'muted'));

  body.append(nameWrap, descWrap, groupWrap, scopeWrap, standardWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    if (!name.value.trim()) return toast('An inclusion needs a name', 'bad');
    try {
      await api(`/api/plans/features/${feature.id}`, {
        method: 'PATCH',
        body: {
          version: feature.version,
          name: name.value.trim(),
          description: description.value.trim() || null,
          groupId: group.value || null,
          standardId: standard.value || null,
        },
      });
      await api(`/api/plans/features/${feature.id}/plan-groups`, {
        method: 'PUT',
        body: {
          planGroupIds: [...scopeBoxes.entries()]
            .filter(([, box]) => box.checked).map(([id]) => id),
        },
      });
      toast('Saved', 'ok');
      openInclusion(feature.id);
      loadPlans();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });

  const remove = text('button', 'Delete the inclusion');
  remove.type = 'button';
  remove.className = 'small';
  remove.addEventListener('click', async () => {
    if (!window.confirm(`Delete "${feature.name}" and its row in every plan?`)) return;
    try {
      await api(`/api/plans/features/${feature.id}`, { method: 'DELETE' });
      closeModal();
      toast('Inclusion deleted', 'ok');
      loadPlans();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });

  actions.append(remove, save);
  body.append(actions);

  openModal(`Edit: ${feature.name}`, body);
}

async function addInclusionLink(feature) {
  let processes;
  try {
    processes = await api('/api/processes/templates');
  } catch {
    processes = { templates: [] };
  }

  const body = document.createElement('div');
  body.className = 'form';

  const kindWrap = document.createElement('label');
  kindWrap.append(text('span', 'What are you linking'));
  const kind = document.createElement('select');
  for (const [value, label] of [
    ['process', 'A process in VersionFour'],
    ['standard', 'A standard in VersionFour'],
    ['kb', 'A KB article, by url'],
    ['document', 'A document, by url'],
    ['url', 'Anything else, by url'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    kind.append(option);
  }
  kindWrap.append(kind);

  const labelWrap = document.createElement('label');
  labelWrap.append(text('span', 'How it should read'));
  const label = document.createElement('input');
  labelWrap.append(label);

  const processWrap = document.createElement('label');
  processWrap.append(text('span', 'Process'));
  const process = document.createElement('select');
  for (const t of processes.templates ?? []) {
    const option = document.createElement('option');
    option.value = t.id;
    option.textContent = t.name;
    process.append(option);
  }
  if (!process.options.length) {
    const option = text('option', 'No processes written yet');
    option.value = '';
    process.append(option);
  }
  processWrap.append(process);

  const standardWrap = document.createElement('label');
  standardWrap.append(text('span', 'Standard'));
  const standard = document.createElement('select');
  for (const s of await standardOptions()) {
    const option = document.createElement('option');
    option.value = s.id;
    option.textContent = `${s.domainName}: ${s.title}`;
    standard.append(option);
  }
  standardWrap.append(standard);

  const urlWrap = document.createElement('label');
  urlWrap.append(text('span', 'Address'));
  const url = document.createElement('input');
  url.placeholder = 'https://';
  urlWrap.append(url);

  body.append(kindWrap, labelWrap, processWrap, standardWrap, urlWrap);

  function syncKind() {
    processWrap.hidden = kind.value !== 'process';
    standardWrap.hidden = kind.value !== 'standard';
    urlWrap.hidden = !['kb', 'document', 'url'].includes(kind.value);
  }
  kind.addEventListener('change', syncKind);
  syncKind();

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Add the link');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    const chosen = kind.value;
    const fallback = chosen === 'process'
      ? process.options[process.selectedIndex]?.textContent
      : (chosen === 'standard' ? standard.options[standard.selectedIndex]?.textContent : url.value);
    try {
      await api(`/api/plans/features/${feature.id}/links`, {
        method: 'POST',
        body: {
          kind: chosen,
          label: label.value.trim() || fallback || 'Link',
          processTemplateId: chosen === 'process' ? (process.value || null) : null,
          standardId: chosen === 'standard' ? (standard.value || null) : null,
          url: ['kb', 'document', 'url'].includes(chosen) ? url.value.trim() : null,
        },
      });
      openInclusion(feature.id);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal(`Link something to ${feature.name}`, body);
}

// --- bands ------------------------------------------------------------------

async function newBand() {
  const body = document.createElement('div');
  body.className = 'form';

  const nameWrap = document.createElement('label');
  nameWrap.append(text('span', 'Band name'));
  const name = document.createElement('input');
  name.placeholder = 'Security';
  nameWrap.append(name);

  const descWrap = document.createElement('label');
  descWrap.append(text('span', 'What belongs in it'));
  const description = document.createElement('input');
  descWrap.append(description);

  const domainWrap = document.createElement('label');
  domainWrap.append(text('span', 'Technology domain, so the grid and the documentation file the same way'));
  const domain = document.createElement('select');
  const none = text('option', 'No domain');
  none.value = '';
  domain.append(none);
  for (const d of state.standards.domains ?? []) {
    const option = document.createElement('option');
    option.value = d.id;
    option.textContent = d.name;
    domain.append(option);
  }
  domainWrap.append(domain);

  body.append(nameWrap, descWrap, domainWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Add the band');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    if (!name.value.trim()) return toast('A band needs a name', 'bad');
    try {
      await api('/api/plans/groups', {
        method: 'POST',
        body: {
          name: name.value.trim(),
          description: description.value.trim() || null,
          domainId: domain.value || null,
        },
      });
      closeModal();
      toast('Band added', 'ok');
      loadPlans();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal('New band', body);
}

async function manageBands() {
  let groups;
  let features;
  try {
    [groups, features] = await Promise.all([
      api('/api/plans/groups'),
      api('/api/plans/features'),
    ]);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const counts = new Map();
  for (const feature of features.features) {
    const key = feature.groupId == null ? 'ungrouped' : String(feature.groupId);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const body = document.createElement('div');

  if (!groups.groups.length) {
    body.append(text('p', 'No bands yet. Without one every inclusion sits under Ungrouped, which still works but reads as a long list.', 'muted'));
  }

  for (const group of groups.groups) {
    const row = document.createElement('div');
    row.className = 'section-block';
    const head = document.createElement('div');
    head.className = 'section-head';
    head.append(text('b', group.name));
    head.append(text('span', `${counts.get(String(group.id)) ?? 0} inclusions`, 'chip'));
    if (group.domainName) head.append(text('span', group.domainName, 'chip'));

    const rename = text('button', 'Rename');
    rename.type = 'button';
    rename.className = 'small';
    rename.addEventListener('click', async () => {
      const name = window.prompt('Band name', group.name);
      if (!name || !name.trim()) return;
      try {
        await api(`/api/plans/groups/${group.id}`, {
          method: 'PATCH',
          body: { version: group.version, name: name.trim() },
        });
        manageBands();
        loadPlans();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });

    const up = text('button', 'Move up');
    up.type = 'button';
    up.className = 'small';
    up.addEventListener('click', async () => {
      try {
        await api(`/api/plans/groups/${group.id}`, {
          method: 'PATCH',
          body: { version: group.version, position: Math.max(0, (group.position ?? 0) - 15) },
        });
        manageBands();
        loadPlans();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });

    const remove = text('button', 'Delete');
    remove.type = 'button';
    remove.className = 'small';
    remove.addEventListener('click', async () => {
      const n = counts.get(String(group.id)) ?? 0;
      const warning = n
        ? `Delete "${group.name}"? Its ${n} inclusions are not deleted, they move to Ungrouped.`
        : `Delete "${group.name}"?`;
      if (!window.confirm(warning)) return;
      try {
        await api(`/api/plans/groups/${group.id}`, { method: 'DELETE' });
        toast('Band deleted', 'ok');
        manageBands();
        loadPlans();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });

    head.append(rename, up, remove);
    row.append(head);
    if (group.description) row.append(text('div', group.description, 'intro'));
    body.append(row);
  }

  const ungrouped = counts.get('ungrouped') ?? 0;
  if (ungrouped) {
    body.append(text('p', `${ungrouped} inclusions are not in a band. They show on the grid under Ungrouped.`, 'muted'));
  }

  openModal('Bands', body);
}

// --- plans: ticks, archiving, csv import and the Halo agreement join --------

// The words beside a mark. A tick and a cross are drawn in CSS; these are the
// ones a symbol cannot say.
const MARK_WORD = {
  yes: 'Included',
  no: 'Not included',
  optional: 'Optional',
  addon: 'Add-on',
  payg: 'PAYG',
  quoted: 'Quoted',
  project: 'Quoted project',
};

// What each one means, for the legend and for the title on a cell. A word in
// a grid square is only as good as the sentence behind it.
const MARK_MEANING = {
  yes: 'included in the plan',
  no: 'not included',
  optional: 'available if they choose it',
  addon: 'available as a paid add-on',
  payg: 'available, charged at our standard rates',
  quoted: 'we will do it, quoted per instance',
  project: 'out of scope of the plan. Scoped and quoted as a project',
};

// The periods come down with the matrix, so this screen never keeps its own
// copy of the list. If the server sent none, the selector offers none, which
// is better than offering four this build invented.
function planCadences() {
  return state.plans.matrix?.cadences ?? [];
}

function cadenceWord(key) {
  return planCadences().find((c) => c.key === key)?.name ?? key;
}

function markCell(included, decided) {
  if (!decided) return text('span', 'undecided', 'mark undecided');
  const span = text('span', MARK_WORD[included] ?? included, `mark ${included}`);
  // The tick and the cross are drawn by CSS, so the text is there for a
  // screen reader and for anybody copying the grid out.
  span.title = MARK_MEANING[included]
    ? `${MARK_WORD[included]}: ${MARK_MEANING[included]}`
    : (MARK_WORD[included] ?? included);
  return span;
}

// What is left to do, read off the grid already in hand. The rules are
// in planWork.js, pure and tested; this only draws them.
//
// Every row opens the thing it is about, because a worklist you cannot
// act from is a second place to read the same numbers.
function drawPlanWork() {
  const holder = $('plans-todo-holder');
  const matrix = state.plans.matrix;
  holder.replaceChildren();

  if (!matrix) {
    $('plans-todo-note').textContent = 'Open the matrix first.';
    return;
  }

  $('plans-todo-note').textContent = summarisePlanWork(matrix);
  const jobs = planWorklist(matrix);

  if (!jobs.length) {
    holder.append(cpEmpty(
      'Nothing is outstanding here',
      'Every inclusion on these plans is decided and says what it covers and what it does not. Change the plan group above the matrix to look at the others.',
    ));
    return;
  }

  for (const job of jobs) {
    const card = cpCard(null);
    const head = document.createElement('div');
    head.className = 'page-head';
    head.append(text('h3', job.name));
    head.append(text('span', String(job.items.length), 'chip warn'));
    card.append(head);
    card.append(text('p', job.why, 'muted'));

    const list = document.createElement('div');
    list.className = 'pick-list';

    for (const item of job.items) {
      const line = document.createElement('div');
      line.className = 'link-row';

      if (job.key === 'unfiled') {
        // No row to open: the matrix counts these but never names them,
        // so saying so is better than a button that goes nowhere.
        line.append(text('span',
          item.count === 1
            ? 'One inclusion is in no plan group, so it shows on every matrix. Open it from the grid and set its plan group.'
            : `${item.count} inclusions are in no plan group, so they show on every matrix.`));
        list.append(line);
        continue;
      }

      const name = document.createElement('div');
      name.append(text('span', item.name));
      if (item.groupName) name.append(text('div', item.groupName, 'muted'));
      line.append(name);

      if (job.key === 'undecided') {
        line.append(text('span',
          item.all ? 'on every plan here' : `on ${item.plans.join(', ')}`, 'muted'));
      }
      if (job.key === 'duplicate') {
        line.append(text('span', `${item.count} rows with this name`, 'muted'));
      }

      // A duplicate is two rows, so it gets a way into each of them
      // rather than one button that silently picks the first.
      const ids = job.key === 'duplicate' ? item.featureIds : [item.featureId];
      const open = document.createElement('div');
      open.className = 'head-actions';
      ids.forEach((id, i) => {
        const button = text('button', ids.length > 1 ? `Open ${i + 1}` : 'Open');
        button.type = 'button';
        button.className = 'small';
        button.addEventListener('click', () => openInclusion(id));
        open.append(button);
      });
      line.append(open);
      list.append(line);
    }

    card.append(list);
    holder.append(card);
  }
}

function matrixLegend() {
  const holder = $('matrix-legend');
  holder.replaceChildren();
  for (const [value, word] of Object.entries(MARK_WORD)) {
    const item = document.createElement('span');
    // Only the tick and the cross are drawn as symbols. The rest are words
    // already, and an empty swatch beside them reads as a stray mark.
    if (value === 'yes' || value === 'no') {
      item.append(text('span', '', `mark ${value}`), text('span', word));
    } else {
      item.append(text('span', word, `mark ${value}`));
    }
    item.title = MARK_MEANING[value] ?? '';
    holder.append(item);
  }
  const undecided = document.createElement('span');
  undecided.append(text('span', 'undecided', 'mark undecided'), text('span', 'nobody has decided'));
  holder.append(undecided);
}

// --- archiving --------------------------------------------------------------

async function archivePlan(plan, archived) {
  try {
    await api(`/api/plans/${plan.id}`, {
      method: 'PATCH',
      body: { version: plan.version, retired: archived },
    });
    toast(archived ? 'Plan archived' : 'Plan brought back', 'ok');
    loadPlans();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

// Plans, in their groups, in the order they appear on the grid.
//
// The column order is the position on each plan. Typing numbers into a
// dialog is a poor way to say "Core, then Complete, then Governance", so
// this moves a plan and renumbers its group behind the scenes.
async function managePlans() {
  let plans;
  let planGroups;
  try {
    [plans, planGroups] = await Promise.all([
      api('/api/plans?scope=all'),
      api('/api/plans/plan-groups'),
    ]);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const body = document.createElement('div');
  body.append(text('p',
    'Left to right on the grid. Moving a plan only moves it within its own group, because current and legacy plans never interleave.',
    'muted'));

  const buckets = [
    ...planGroups.planGroups.map((group) => ({
      id: group.id,
      name: group.name,
      plans: plans.plans
        .filter((p) => String(p.planGroupId ?? '') === String(group.id))
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
          || String(a.name).localeCompare(String(b.name))),
    })),
    {
      id: null,
      name: 'Not in a group',
      plans: plans.plans.filter((p) => !p.planGroupId)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    },
  ].filter((bucket) => bucket.plans.length);

  if (!buckets.length) body.append(text('p', 'No plans yet.', 'muted'));

  for (const bucket of buckets) {
    body.append(text('h2', bucket.name, 'sub'));

    for (const [index, plan] of bucket.plans.entries()) {
      const row = document.createElement('div');
      row.className = 'section-block';
      const head = document.createElement('div');
      head.className = 'section-head';
      head.append(text('span', `${index + 1}.`, 'weight'));
      head.append(text('b', plan.name));
      head.append(text('span', `${plan.clientCount} clients`, 'chip'));
      if (plan.retiredAt) head.append(text('span', 'archived', 'chip warn'));

      const left = text('button', 'Move left');
      left.type = 'button';
      left.className = 'small';
      left.disabled = index === 0;
      left.addEventListener('click', () => reorderPlans(bucket.plans, index, index - 1));

      const right = text('button', 'Move right');
      right.type = 'button';
      right.className = 'small';
      right.disabled = index === bucket.plans.length - 1;
      right.addEventListener('click', () => reorderPlans(bucket.plans, index, index + 1));

      const edit = text('button', 'Edit');
      edit.type = 'button';
      edit.className = 'small';
      edit.addEventListener('click', () => editPlan(plan));

      const toggle = text('button', plan.retiredAt ? 'Bring it back' : 'Archive');
      toggle.type = 'button';
      toggle.className = 'small';
      toggle.addEventListener('click', async () => {
        if (!plan.retiredAt && plan.clientCount > 0) {
          const ok = window.confirm(
            `${plan.clientCount} clients are on ${plan.name}. Archiving keeps them on it and keeps its matrix, it just stops it standing beside the plans in use. Carry on?`,
          );
          if (!ok) return;
        }
        await archivePlan(plan, !plan.retiredAt);
        closeModal();
      });

      const bulk = text('button', 'Apply to clients');
      bulk.type = 'button';
      bulk.className = 'small';
      bulk.addEventListener('click', () => bulkApplyPlan(plan));

      head.append(left, right, edit, toggle, bulk);
      row.append(head);
      if (plan.summary) row.append(text('div', plan.summary, 'intro'));
      body.append(row);
    }
  }

  openModal('Plans', body);
}

// Move one plan and renumber the whole group from ten. Renumbering rather
// than swapping, because a group where every plan was created with the same
// position has nothing to swap.
async function reorderPlans(groupPlans, from, to) {
  const order = [...groupPlans];
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);

  try {
    for (const [index, plan] of order.entries()) {
      const wanted = (index + 1) * 10;
      if (plan.position === wanted) continue;
      // Each save bumps the version, so the row is read back rather than
      // trusting the copy the dialog was drawn from.
      const fresh = (await api(`/api/plans/${plan.id}`)).plan;
      await api(`/api/plans/${plan.id}`, {
        method: 'PATCH',
        body: { version: fresh.version, position: wanted },
      });
    }
    toast(`${moved.name} moved`, 'ok');
    managePlans();
    loadPlans();
  } catch (err) {
    toast(err.message, 'bad');
  }
}


// --- bulk apply -------------------------------------------------------------

async function bulkApplyPlan(plan) {
  const clients = await clientOptions();
  const body = document.createElement('div');

  body.append(text('p',
    `Put clients on ${plan.name}. A client already on it is left alone, not counted as a change.`,
    'muted'));

  const search = document.createElement('input');
  search.placeholder = 'Filter by name';
  search.className = 'filter-input';
  body.append(search);

  const list = document.createElement('div');
  list.className = 'pick-list';
  const boxes = new Map();
  for (const client of clients) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = client.id;
    label.append(box, text('span', client.name));
    list.append(label);
    boxes.set(client.id, { box, label, name: client.name.toLowerCase() });
  }
  body.append(list);

  search.addEventListener('input', () => {
    const term = search.value.trim().toLowerCase();
    for (const entry of boxes.values()) {
      entry.label.hidden = term && !entry.name.includes(term);
    }
  });

  const picked = text('div', '0 chosen', 'muted');
  list.addEventListener('change', () => {
    const n = [...boxes.values()].filter((e) => e.box.checked).length;
    picked.textContent = `${n} chosen`;
  });

  const tools = document.createElement('div');
  tools.className = 'head-actions';
  const all = text('button', 'Tick everything shown');
  all.type = 'button';
  all.className = 'small';
  all.addEventListener('click', () => {
    for (const entry of boxes.values()) if (!entry.label.hidden) entry.box.checked = true;
    list.dispatchEvent(new Event('change'));
  });
  const none = text('button', 'Clear');
  none.type = 'button';
  none.className = 'small';
  none.addEventListener('click', () => {
    for (const entry of boxes.values()) entry.box.checked = false;
    list.dispatchEvent(new Event('change'));
  });
  tools.append(all, none, picked);
  body.append(tools);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const apply = text('button', 'Apply');
  apply.type = 'button';
  apply.className = 'primary';
  apply.addEventListener('click', async () => {
    const clientIds = [...boxes.values()].filter((e) => e.box.checked).map((e) => e.box.value);
    if (!clientIds.length) return toast('Nobody chosen', 'bad');
    try {
      const result = await api(`/api/plans/${plan.id}/clients`, {
        method: 'POST',
        body: { clientIds },
      });
      closeModal();
      toast(`${result.added} added, ${result.alreadyOn} already on it`, 'ok');
      loadPlans();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(apply);
  body.append(actions);

  openModal(`Apply ${plan.name} to clients`, body);
}

// --- importing a matrix from a csv ------------------------------------------

function importText() {
  return $('import-text').value;
}

async function runImportPreview() {
  const csv = importText();
  if (!csv.trim()) return toast('Choose a file or paste one', 'bad');

  let preview;
  try {
    preview = await api('/api/plans/import/preview', {
      method: 'POST',
      body: { csv, xMeans: state.plans.xMeans ?? null },
    });
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  state.plans.preview = preview;
  renderImportPreview(preview);
}

function renderImportPreview(preview) {
  const holder = $('import-result');
  holder.replaceChildren();
  $('import-apply').hidden = true;

  if (!preview.ok) {
    const block = document.createElement('div');
    block.className = 'preview-block warn';
    block.append(text('strong', preview.error));
    if (preview.headers) {
      block.append(text('div', `Headings found: ${preview.headers.join(', ')}`, 'muted'));
    }
    holder.append(block);
    return;
  }

  const counts = document.createElement('div');
  counts.className = 'stat-row';
  counts.append(
    stat(preview.counts.inclusions, 'inclusions in the file'),
    stat(preview.counts.newInclusions, 'new to VersionFour', preview.counts.newInclusions ? 'ok' : ''),
    stat(preview.counts.newPlans, 'new plans', preview.counts.newPlans ? 'warn' : ''),
    stat(preview.counts.newBands, 'new bands'),
    stat(preview.counts.cells, 'cells to write'),
    stat(preview.counts.undecided, 'blank, left undecided'),
  );
  holder.append(counts);

  const cols = document.createElement('div');
  cols.className = 'preview-block';
  cols.append(text('strong', 'How the headings were read'));
  cols.append(text('div', `Band: ${preview.columns.band ?? 'none, everything goes ungrouped'}`, 'muted'));
  cols.append(text('div', `Inclusion: ${preview.columns.inclusion}`, 'muted'));
  cols.append(text('div', `Description: ${preview.columns.description ?? 'none'}`, 'muted'));
  const planNames = preview.columns.plans
    .map((p) => `${p.name}${p.isNew ? ' (new)' : ''}`).join(', ');
  cols.append(text('div', `Plans: ${planNames}`, 'muted'));
  holder.append(cols);

  // The most interesting thing on the screen.
  if (preview.unrecognised.length) {
    const block = document.createElement('div');
    block.className = 'preview-block warn';
    block.append(text('strong', 'Values nobody could read. These cells are left alone, not guessed.'));
    for (const entry of preview.unrecognised) {
      block.append(text('div', `"${entry.value}" appears ${entry.count} times`, 'muted'));
    }
    holder.append(block);
  }

  if (preview.needsXDecision) {
    const block = document.createElement('div');
    block.className = 'preview-block warn';
    block.append(text('strong',
      `The file uses x in ${preview.ambiguous} cells. In some matrices that means included and in others it means not included, so it is not guessed.`));
    const row = document.createElement('div');
    row.className = 'head-actions';
    for (const [value, label] of [['yes', 'x means included'], ['no', 'x means not included']]) {
      const button = text('button', label);
      button.type = 'button';
      button.className = 'small';
      button.addEventListener('click', () => {
        state.plans.xMeans = value;
        runImportPreview();
      });
      row.append(button);
    }
    block.append(row);
    holder.append(block);
  }

  const table = document.createElement('table');
  table.className = 'matrix';
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  hr.append(text('th', 'Inclusion'));
  for (const plan of preview.columns.plans) hr.append(text('th', plan.name));
  thead.append(hr);
  const tbody = document.createElement('tbody');

  let band = null;
  for (const item of preview.items) {
    if (item.band !== band) {
      band = item.band;
      const bandRow = document.createElement('tr');
      bandRow.className = 'band';
      const cell = text('th', band ?? 'Ungrouped');
      cell.colSpan = preview.columns.plans.length + 1;
      bandRow.append(cell);
      tbody.append(bandRow);
    }
    const tr = document.createElement('tr');
    const label = document.createElement('th');
    label.append(text('strong', item.name));
    label.append(text('span', item.isNew ? 'new' : 'already here', item.isNew ? 'flag' : 'muted'));
    tr.append(label);
    for (const cell of item.cells) {
      const td = document.createElement('td');
      td.className = 'cell';
      if (cell.decided) td.append(markCell(cell.included, true));
      else if (cell.raw) td.append(text('span', `"${cell.raw}" not read`, 'mark undecided'));
      else td.append(text('span', 'undecided', 'mark undecided'));
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);

  const card = document.createElement('div');
  card.className = 'card flush';
  card.append(table);
  holder.append(card);

  $('import-apply').hidden = preview.needsXDecision;
}

async function runImportApply() {
  if (!window.confirm('Write this to the matrix? Inclusions already here keep their name, their description and everything written about them.')) return;
  try {
    const result = await api('/api/plans/import/apply', {
      method: 'POST',
      body: { csv: importText(), xMeans: state.plans.xMeans ?? null },
    });
    toast(`${result.createdInclusions} inclusions created, ${result.cells} cells written`, 'ok');
    $('import-result').replaceChildren();
    $('import-apply').hidden = true;
    loadPlans();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

// --- PSA agreements ---------------------------------------------------------
//
// Whichever PSA is connected, named on screen. Halo is the one written so
// far; the screen reads the provider the server reports rather than saying
// Halo and hoping.

async function loadAgreements() {
  const holder = $('agreements-result');
  holder.replaceChildren(text('p', 'Reading the PSA...', 'muted'));

  let result;
  let planList;
  try {
    [result, planList] = await Promise.all([
      api('/api/plans/agreements'),
      api('/api/plans?scope=all'),
    ]);
  } catch (err) {
    holder.replaceChildren();
    const block = document.createElement('div');
    block.className = 'preview-block warn';
    block.append(text('strong', err.message));
    holder.append(block);
    return;
  }

  state.plans.agreements = result;
  $('agreements-preview').hidden = false;
  holder.replaceChildren();

  const counts = document.createElement('div');
  counts.className = 'stat-row';
  counts.append(
    stat(result.contracts, `agreements in ${result.providerLabel}`),
    stat(result.options.length, 'type and subtype pairs'),
    stat(result.mappings.length, 'mapped', result.mappings.length ? 'ok' : 'warn'),
    stat(result.mappings.filter((m) => m.autoApply).length, 'switched on'),
  );
  holder.append(counts);

  const unnamed = result.options.filter((o) => !o.namesRead).length;
  if (unnamed) {
    const note = document.createElement('div');
    note.className = 'preview-block warn';
    note.append(text('strong', `${unnamed} pairs came back with no name from ${result.providerLabel}.`));
    note.append(text('div',
      'The id is shown instead. Write what it is in your own words rather than leaving somebody to guess from a number.',
      'muted'));
    holder.append(note);
  }

  const note = document.createElement('div');
  note.className = 'preview-block';
  note.append(text('strong',
    `These are the agreement types and subtypes as ${result.providerLabel} has them.`));
  note.append(text('div',
    'The key is whatever the PSA calls the pair, never the name, so renaming a '
    + 'subtype over there keeps its mapping here. The names are read fresh every time.',
    'muted'));
  holder.append(note);

  // Every plan, not the one group the matrix happens to be showing. A
  // mapping to a plan outside that group would otherwise read as Not mapped.
  const plans = planList.plans ?? [];

  for (const option of result.options) {
    const row = document.createElement('div');
    row.className = 'map-row';

    const left = document.createElement('div');
    // Named the way the PSA's own agreement screen names them, so the two
    // can be read side by side without translating.
    const typeName = option.typeName
      ?? (option.typeKey == null ? 'No contract type' : `Contract type ${option.typeKey}`);
    const subtypeName = option.subtypeName
      ?? (option.subtypeKey == null ? 'No subtype' : `Subtype ${option.subtypeKey}`);
    left.append(text('strong', `${typeName}  ·  ${subtypeName}`));
    const sample = option.sample ?? [];
    const managed = option.managed ?? 0;
    left.append(text('div',
      `${option.active} active of ${option.total}, across ${option.clients} Halo clients, ${managed} of them managed here`,
      'muted'));
    // Who is actually on it. Halo will not say what a subtype means, but
    // three client names usually tell somebody who knows their own clients.
    if (sample.length) {
      const more = managed - sample.length;
      left.append(text('div',
        `${sample.join(', ')}${more > 0 ? ` and ${more} more` : ''}`,
        'intro'));
    } else if (option.active) {
      left.append(text('div',
        'None of these are clients VersionFour manages.',
        'unwritten'));
    }
    row.append(left);

    const label = document.createElement('input');
    label.placeholder = 'What is this, in your words';
    label.value = option.mapping?.label ?? '';
    row.append(label);

    const select = document.createElement('select');
    const none = text('option', 'Not mapped');
    none.value = '';
    select.append(none);
    for (const plan of plans) {
      const opt = document.createElement('option');
      opt.value = plan.id;
      const where = [plan.planGroupName, plan.retiredAt ? 'archived' : null]
        .filter(Boolean).join(', ');
      opt.textContent = where ? `${plan.name} (${where})` : plan.name;
      if (option.mapping && String(option.mapping.planId) === String(plan.id)) opt.selected = true;
      select.append(opt);
    }
    row.append(select);

    const right = document.createElement('div');
    right.className = 'head-actions';

    const autoLabel = document.createElement('label');
    autoLabel.className = 'checkbox';
    const auto = document.createElement('input');
    auto.type = 'checkbox';
    auto.checked = Boolean(option.mapping?.autoApply);
    autoLabel.append(auto, text('span', 'auto'));
    right.append(autoLabel);

    const save = text('button', 'Save');
    save.type = 'button';
    save.className = 'small';
    save.addEventListener('click', async () => {
      if (!select.value) {
        if (!option.mapping) return toast('Choose a plan first', 'bad');
        try {
          await api(`/api/plans/agreements/${option.mapping.id}`, { method: 'DELETE' });
          toast('Mapping removed', 'ok');
          loadAgreements();
        } catch (err) {
          toast(err.message, 'bad');
        }
        return;
      }
      try {
        await api('/api/plans/agreements', {
          method: 'PUT',
          body: {
            planId: select.value,
            typeKey: option.typeKey,
            typeName: option.typeName,
            subtypeKey: option.subtypeKey,
            subtypeName: option.subtypeName,
            label: label.value.trim() || null,
            autoApply: auto.checked,
          },
        });
        toast('Mapping saved', 'ok');
        loadAgreements();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    right.append(save);
    row.append(right);

    holder.append(row);
  }
}

async function previewAgreementApply(apply = false) {
  let result;
  try {
    result = await api('/api/plans/agreements/apply', { method: 'POST', body: { apply } });
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const body = document.createElement('div');

  if (result.reason) {
    body.append(text('p', `Nothing to do: ${result.reason}.`, 'muted'));
  }

  const counts = document.createElement('div');
  counts.className = 'stat-row';
  counts.append(
    stat(result.mapped, 'clients matched by a mapping'),
    apply ? stat(result.added, 'put on a plan', 'ok') : stat(
      result.wouldAdd.reduce((n, w) => n + (w.wouldAdd ?? 0), 0), 'would be added', 'ok',
    ),
    stat(result.noClient, 'agreements for a client not in VersionFour', result.noClient ? 'warn' : ''),
    stat((result.conflicts ?? []).length, 'left alone, already on a plan',
      (result.conflicts ?? []).length ? 'warn' : ''),
  );
  body.append(counts);

  for (const entry of result.wouldAdd) {
    const row = document.createElement('div');
    row.className = 'preview-block';
    row.append(text('strong', entry.planName ?? 'a plan'));
    row.append(text('div',
      apply
        ? `${entry.added} added, ${entry.alreadyOn} already on it`
        : `${entry.wouldAdd} would be added, ${entry.alreadyOn} already on it`,
      'muted'));
    body.append(row);
  }

  if ((result.conflicts ?? []).length) {
    // Hand written beats imported. These clients already hold a plan, so the
    // import leaves them exactly as they are and says so, rather than adding
    // a second plan next to the one somebody chose.
    const block = document.createElement('div');
    block.className = 'preview-block warn';
    block.append(text('strong', apply
      ? 'Left alone. These clients already hold a plan, so nothing was changed.'
      : 'Left alone. These clients already hold a plan, so nothing would change.'));
    for (const entry of result.conflicts) {
      block.append(text('div',
        `${entry.clientName}: on ${entry.onPlanName ?? 'a plan'}`
        + ` (${entry.onPlanSource === 'agreement' ? 'from an agreement' : 'set by hand'})`
        + `, the agreement suggests ${entry.suggestedPlanName ?? 'another plan'}`,
        'muted'));
    }
    body.append(block);
  }

  if (result.unmapped.length) {
    const block = document.createElement('div');
    block.className = 'preview-block warn';
    block.append(text('strong', 'Live agreements with no mapping. These clients get nothing.'));
    for (const entry of result.unmapped) {
      block.append(text('div', `${entry.pair}: ${entry.count} agreements`, 'muted'));
    }
    body.append(block);
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  if (!apply && result.mapped > 0) {
    const go = text('button', 'Apply it');
    go.type = 'button';
    go.className = 'primary';
    go.addEventListener('click', async () => {
      closeModal();
      await previewAgreementApply(true);
      loadPlans();
    });
    actions.append(go);
  }
  body.append(actions);

  openModal(
    apply ? `Applied from ${result.providerLabel ?? 'PSA'} agreements` : 'What applying would do',
    body,
  );
}

// --- plan groups, and editing a plan ----------------------------------------

async function planGroupOptions() {
  const result = await api('/api/plans/plan-groups');
  return result.planGroups;
}

function fillPlanGroupSelect(select, planGroups, selectedId, { includeNone = true } = {}) {
  select.replaceChildren();
  if (includeNone) {
    const none = text('option', 'Not in a group');
    none.value = '';
    select.append(none);
  }
  for (const group of planGroups) {
    const option = document.createElement('option');
    option.value = group.id;
    option.textContent = group.name;
    if (selectedId && String(selectedId) === String(group.id)) option.selected = true;
    select.append(option);
  }
}

// Everything about a plan, in one place. There was nowhere to change a name
// or write down what a plan is, which made the grid a list of words nobody
// could correct.
async function editPlan(plan) {
  let planGroups;
  try {
    planGroups = await planGroupOptions();
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const body = document.createElement('div');
  body.className = 'form';

  const fields = {};
  for (const [key, label, value, placeholder] of [
    ['name', 'Plan name', plan.name, ''],
    ['summary', 'What it is', plan.summary ?? '', 'One line a technician can repeat'],
    ['audience', 'Who it is for', plan.audience ?? '', ''],
  ]) {
    const wrap = document.createElement('label');
    wrap.append(text('span', label));
    const input = document.createElement('input');
    input.value = value;
    input.placeholder = placeholder;
    wrap.append(input);
    body.append(wrap);
    fields[key] = input;
  }

  const groupWrap = document.createElement('label');
  groupWrap.append(text('span', 'Plan group'));
  const group = document.createElement('select');
  fillPlanGroupSelect(group, planGroups, plan.planGroupId);
  groupWrap.append(group);
  body.append(groupWrap);

  const posWrap = document.createElement('label');
  posWrap.append(text('span', 'Order within the group. Lower is further left when the grid is left as entered'));
  const position = document.createElement('input');
  position.type = 'number';
  position.value = String(plan.position ?? 0);
  posWrap.append(position);
  body.append(posWrap);

  const archivedWrap = document.createElement('label');
  archivedWrap.className = 'checkbox';
  const archived = document.createElement('input');
  archived.type = 'checkbox';
  archived.checked = Boolean(plan.retiredAt);
  archivedWrap.append(archived, text('span',
    'Archived. For a plan nobody is on any more, which is not the same as a legacy plan still in use'));
  body.append(archivedWrap);

  body.append(text('p', `${plan.clientCount ?? 0} clients are on this plan.`, 'muted'));

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    if (!fields.name.value.trim()) return toast('A plan needs a name', 'bad');
    try {
      await api(`/api/plans/${plan.id}`, {
        method: 'PATCH',
        body: {
          version: plan.version,
          name: fields.name.value.trim(),
          summary: fields.summary.value.trim() || null,
          audience: fields.audience.value.trim() || null,
          planGroupId: group.value || null,
          position: Number(position.value),
          retired: archived.checked,
        },
      });
      closeModal();
      toast('Plan saved', 'ok');
      loadPlans();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal(`Edit ${plan.name}`, body);
}

// The grid carries only enough of a plan to draw a column, so the full row
// is fetched before editing it rather than saving a half-known version over
// the top of somebody else's change.
async function openPlanForEdit(planId) {
  try {
    const result = await api(`/api/plans/${planId}`);
    await editPlan({ ...result.plan, clientCount: result.clients.length });
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function managePlanGroups() {
  let planGroups;
  let plans;
  try {
    [planGroups, plans] = await Promise.all([planGroupOptions(), api('/api/plans?scope=all')]);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const body = document.createElement('div');
  body.append(text('p',
    'A group holds a set of plans with their own matrix. Current plans and legacy plans are separate matrices, and both can be shown together to see what moving a client would change.',
    'muted'));

  for (const group of planGroups) {
    const row = document.createElement('div');
    row.className = 'section-block';
    const head = document.createElement('div');
    head.className = 'section-head';
    head.append(text('b', group.name));
    head.append(text('span', `${group.planCount} plans`, 'chip'));

    const rename = text('button', 'Rename');
    rename.type = 'button';
    rename.className = 'small';
    rename.addEventListener('click', async () => {
      const name = window.prompt('Group name', group.name);
      if (!name || !name.trim()) return;
      try {
        await api(`/api/plans/plan-groups/${group.id}`, {
          method: 'PATCH',
          body: { version: group.version, name: name.trim() },
        });
        managePlanGroups();
        loadPlans();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });

    const remove = text('button', 'Delete');
    remove.type = 'button';
    remove.className = 'small';
    remove.addEventListener('click', async () => {
      const warning = group.planCount
        ? `Delete "${group.name}"? Its ${group.planCount} plans are not deleted, they become ungrouped.`
        : `Delete "${group.name}"?`;
      if (!window.confirm(warning)) return;
      try {
        await api(`/api/plans/plan-groups/${group.id}`, { method: 'DELETE' });
        toast('Group deleted', 'ok');
        managePlanGroups();
        loadPlans();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });

    head.append(rename, remove);
    row.append(head);
    if (group.description) row.append(text('div', group.description, 'intro'));

    const inGroup = plans.plans.filter((p) => String(p.planGroupId ?? '') === String(group.id));
    if (inGroup.length) {
      row.append(text('div', inGroup.map((p) => p.name).join(', '), 'muted'));
    }
    body.append(row);
  }

  const ungrouped = plans.plans.filter((p) => !p.planGroupId);
  if (ungrouped.length) {
    const row = document.createElement('div');
    row.className = 'section-block is-empty';
    row.append(text('b', 'Not in a group'));
    row.append(text('div', ungrouped.map((p) => p.name).join(', '), 'muted'));
    body.append(row);
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const add = text('button', 'New group');
  add.type = 'button';
  add.className = 'primary';
  add.addEventListener('click', async () => {
    const name = window.prompt('Name for the plan group', '');
    if (!name || !name.trim()) return;
    try {
      await api('/api/plans/plan-groups', { method: 'POST', body: { name: name.trim() } });
      managePlanGroups();
      loadPlans();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(add);
  body.append(actions);

  openModal('Plan groups', body);
}

// --- who is accountable, who is responsible, and in which system -----------
//
// One block, used on a plan inclusion and on a standard, because the answer
// is the same shape in both places and two nearly-identical screens is how
// they drift apart.

state.raci = {
  teams: null, roles: null, systems: null, systemTypes: null, systemTeams: null,
  systemUsers: null,
};

// The positions a client has, drawn as parties on the RACI. Typed here as
// well as in src/domain/accountability.js, which is two lists that could
// drift, so the editor takes them from the server where it has them and
// only falls back to these when it is drawing before the first answer has
// arrived.
const RACI_POSITIONS = [
  { key: 'account_manager', name: 'Account manager', meaning: "Whoever manages that client. From Halo where Halo names one." },
  { key: 'tam', name: 'TAM', meaning: 'Whoever owns the technical outcome for that client. Typed here.' },
];

async function teamOptions() {
  if (state.raci.teams) return state.raci.teams;
  try {
    state.raci.teams = (await api('/api/accountability/teams')).teams;
  } catch {
    state.raci.teams = [];
  }
  return state.raci.teams;
}

// The list, the kinds of thing a system can be, and the teams an area
// can be. One request, because the screen needs all three before it can
// draw a single filter and three requests is three chances to be half
// drawn.
//
// The vocabulary comes from the server rather than being typed here as
// well, so adding a fifteenth kind is one list in src/domain and not two
// that drift.
async function systemCatalogue() {
  if (!state.raci.systems) {
    try {
      const got = await api('/api/accountability/systems');
      state.raci.systems = got.systems ?? [];
      state.raci.systemTypes = got.types ?? [];
      state.raci.systemTeams = got.teams ?? [];
      state.raci.systemUsers = got.users ?? [];
    } catch {
      state.raci.systems = [];
      state.raci.systemTypes = [];
      state.raci.systemTeams = [];
      state.raci.systemUsers = [];
    }
  }
  return {
    systems: state.raci.systems,
    types: state.raci.systemTypes ?? [],
    teams: state.raci.systemTeams ?? [],
    users: state.raci.systemUsers ?? [],
  };
}

async function systemOptions() {
  return (await systemCatalogue()).systems;
}

async function roleOptions() {
  if (state.raci.roles) return state.raci.roles;
  try {
    state.raci.roles = (await api('/api/accountability/roles')).roles;
  } catch {
    state.raci.roles = [];
  }
  return state.raci.roles;
}

function positionName(key) {
  return RACI_POSITIONS.find((r) => r.key === key)?.name ?? key;
}

function whoLabel(entry) {
  if (entry.userName) return entry.userName;
  if (entry.roleName) return entry.roleName;
  if (entry.teamName) return entry.teamName;
  if (entry.relation) return positionName(entry.relation);
  if (entry.systemOwnerId) {
    return entry.systemName ? `Owner of ${entry.systemName}` : 'Owner of a system that no longer exists';
  }
  return 'somebody who no longer exists';
}

// Who holds that slot right now, as a sentence rather than a blank. Three
// different facts and three different sentences: a position on a tenant
// wide thing has no single occupant, a position on a client either has
// one or nobody does, and a system owner either has one or nobody has
// said. None of them is a name missing from the screen.
function whoHolder(entry, { resolves = true } = {}) {
  if (entry.relation) {
    if (!resolves) return 'whoever that is for the client in hand';
    return entry.relationUserName ?? 'nobody holds it for this client';
  }
  if (entry.systemOwnerId) {
    return entry.ownerUserName ?? 'nobody owns that system yet';
  }
  return null;
}

// A team, a role and a person are three different answers, so the screen
// says which rather than printing three kinds of name in one typeface. A
// team is whose area it is, a role is whose job it is.
function whoChip(entry) {
  if (entry.userId) return text('span', 'person', 'chip');
  if (entry.roleId) return text('span', 'role', 'chip');
  if (entry.teamId) return text('span', 'team', 'chip');
  if (entry.relation) return text('span', 'position', 'chip');
  if (entry.systemOwnerId) return text('span', 'system owner', 'chip');
  return text('span', 'gone', 'chip warn');
}

// Draws into a container and reloads itself after a change, so the caller
// does not have to know how any of it works.
// The app has one modal, so a sub-dialog replaces whatever was open. After
// saving, the subject is reopened rather than left closed with the block
// redrawing into a node nobody can see.
function reopenSubject(subjectType, subjectId) {
  if (subjectType === 'plan_feature') return openInclusion(subjectId);
  if (subjectType === 'standard') return openStandard(subjectId);
  return null;
}

// hide: sections this subject answers some other way. An onboarding step
// already carries the team whose job it is, snapshotted into every run, so
// asking again here would be two places to keep in step.
async function renderAccountability(holder, subjectType, subjectId, { onChange, hide = [], instead = null, reopen = true } = {}) {
  holder.replaceChildren();
  const admin = can('responsibilities:setup');
  const hidden = new Set(hide);

  let result;
  try {
    result = await api(`/api/accountability/${subjectType}/${subjectId}`);
  } catch (err) {
    holder.append(text('p', err.message, 'muted'));
    return;
  }

  const redraw = () => renderAccountability(holder, subjectType, subjectId, { onChange, hide, instead, reopen });

  // The three kinds that can hold more than one name draw the same way,
  // so they draw from one place. Accountable is apart because it holds
  // exactly one and says so.
  const MANY = {
    responsible: {
      title: 'Responsible',
      weight: 'as many as it takes',
      empty: 'Nobody is doing it yet.',
    },
    consulted: {
      title: 'Consulted',
      weight: 'asked before, two way',
      empty: 'Nobody is asked first. On most things that is the right answer.',
    },
    informed: {
      title: 'Informed',
      weight: 'told after, one way',
      empty: 'Nobody is told afterwards.',
    },
  };

  function manyBlock(kind) {
    const words = MANY[kind];
    const entries = result[kind] ?? [];
    const block = document.createElement('div');
    block.className = `section-block${entries.length ? '' : ' is-empty'}`;

    const bHead = document.createElement('div');
    bHead.className = 'section-head';
    bHead.append(text('b', words.title));
    bHead.append(text('span', words.weight, 'weight'));
    if (admin) {
      const add = text('button', 'Add');
      add.type = 'button';
      add.className = 'small';
      add.addEventListener('click', () => nameSomebody(subjectType, subjectId, kind, result, onChange, reopen));
      bHead.append(add);
    }
    block.append(bHead);

    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = 'link-row';
      row.append(text('span', whoKindWord(entry), 'kind'));
      row.append(text('span', whoLabel(entry)));
      // A position names a slot. Who is in it today goes beside it, and
      // where nobody is, the screen says that rather than showing the
      // slot name alone and letting the reader assume it is covered.
      const holder = whoHolder(entry, { resolves: result.resolvesPositions !== false });
      if (holder) row.append(text('span', holder, 'muted'));
      if (entry.note) row.append(text('span', entry.note, 'muted'));
      if (admin) {
        const remove = text('button', 'Remove');
        remove.type = 'button';
        remove.className = 'small';
        remove.addEventListener('click', async () => {
          try {
            await api(`/api/accountability/entries/${entry.id}`, { method: 'DELETE' });
            await redraw();
            if (onChange) onChange();
          } catch (err) {
            toast(err.message, 'bad');
          }
        });
        row.append(remove);
      }
      block.append(row);
    }

    if (!entries.length) block.append(text('div', words.empty, 'unwritten'));
    if (kind === 'responsible' && result.sameTeamBoth) {
      block.append(text('div',
        'The same team on both counts, which is the normal case and not a mistake.',
        'muted'));
    }
    return block;
  }

  // --- accountable ---------------------------------------------------------
  const block = document.createElement('div');
  block.className = `section-block${result.accountable ? '' : ' is-empty'}`;

  const head = document.createElement('div');
  head.className = 'section-head';
  head.append(text('b', 'Accountable'));
  head.append(text('span', 'one, always', 'weight'));
  if (admin) {
    const set = text('button', result.accountable ? 'Change' : 'Name somebody');
    set.type = 'button';
    set.className = 'small';
    set.addEventListener('click', () => nameSomebody(subjectType, subjectId, 'accountable', result, onChange, reopen));
    head.append(set);

    // The way back to nobody. The register counts things nobody is
    // accountable for and says so in red, which means that is a real
    // state and somebody has to be able to reach it again: naming the
    // wrong person was otherwise permanent, and the next person to open
    // this reads a name that was never true.
    if (result.accountable) {
      const clear = text('button', 'Clear it');
      clear.type = 'button';
      clear.className = 'small';
      clear.addEventListener('click', async () => {
        try {
          await api(`/api/accountability/entries/${result.accountable.id}`, { method: 'DELETE' });
          await redraw();
          if (onChange) onChange();
        } catch (err) {
          toast(err.message, 'bad');
        }
      });
      head.append(clear);
    }
  }
  block.append(head);

  if (result.accountable) {
    const named = document.createElement('div');
    named.className = 'intro who-line';
    named.append(text('span', whoLabel(result.accountable)), whoChip(result.accountable));
    const heldBy = whoHolder(result.accountable, {
      resolves: result.resolvesPositions !== false,
    });
    if (heldBy) named.append(text('span', heldBy, 'muted'));
    block.append(named);
    if (result.accountable.note) block.append(text('div', result.accountable.note, 'muted'));
  } else {
    block.append(text('div',
      'Nobody is accountable for this. Somebody being responsible is not the same thing.',
      'unwritten'));
  }
  holder.append(block);

  // --- responsible ---------------------------------------------------------
  if (hidden.has('responsible')) {
    if (instead) {
      const shown = document.createElement('div');
      shown.className = `section-block${instead.name ? '' : ' is-empty'}`;
      const sHead = document.createElement('div');
      sHead.className = 'section-head';
      sHead.append(text('b', 'Responsible'));
      shown.append(sHead);
      shown.append(text('div', instead.name ?? 'Nobody, because the step names no team.',
        instead.name ? 'intro' : 'unwritten'));
      shown.append(text('div', instead.note, 'muted'));
      holder.append(shown);
    }
  } else {
    holder.append(manyBlock('responsible'));
  }

  // --- consulted and informed ----------------------------------------------
  //
  // The quiet half of RACI. No rule on either, so an empty one is an
  // answer rather than a hole, and neither is ever reported as a gap.
  // They are here because the register draws four columns and an editor
  // that can only fill two is an editor people work around.
  for (const kind of ['consulted', 'informed']) {
    if (hidden.has(kind)) continue;
    holder.append(manyBlock(kind));
  }

  // --- systems -------------------------------------------------------------
  const sBlock = document.createElement('div');
  sBlock.className = `section-block${result.systems.length ? '' : ' is-empty'}`;
  const sHead = document.createElement('div');
  sHead.className = 'section-head';
  sHead.append(text('b', 'Where the work happens'));
  if (admin) {
    const add = text('button', 'Name a system');
    add.type = 'button';
    add.className = 'small';
    add.addEventListener('click', () => nameSystem(subjectType, subjectId, onChange));
    sHead.append(add);
  }
  sBlock.append(sHead);

  if (result.systems.length) {
    for (const system of result.systems) {
      const row = document.createElement('div');
      row.className = 'link-row';
      row.append(text('span', system.vendor ?? 'system', 'kind'));
      const name = document.createElement('span');
      name.append(text('strong', system.name));
      if (system.retired) name.append(text('span', 'retired', 'flag'));
      if (system.purpose) {
        name.append(text('div', system.purpose,
          system.purposeIsGeneral ? 'muted' : 'intro'));
      }
      row.append(name);
      if (admin) {
        const remove = text('button', 'Remove');
        remove.type = 'button';
        remove.className = 'small';
        remove.addEventListener('click', async () => {
          try {
            await api(`/api/accountability/system-links/${system.id}`, { method: 'DELETE' });
            await redraw();
            if (onChange) onChange();
          } catch (err) {
            toast(err.message, 'bad');
          }
        });
        row.append(remove);
      }
      sBlock.append(row);
    }
  } else {
    sBlock.append(text('div',
      'No system named. Somebody picking this up has to ask where it is done.',
      'unwritten'));
  }
  holder.append(sBlock);
}

// What kind of answer a row is, in one word, so the editor and the
// register say the same thing about the same row.
function whoKindWord(entry) {
  if (entry.userId) return 'person';
  if (entry.roleId) return 'role';
  if (entry.teamId) return 'team';
  if (entry.relation) return 'position';
  if (entry.systemOwnerId) return 'system owner';
  return 'gone';
}

// A scrollable list of things to tick, in groups, with a box that narrows
// it. Used by both pickers below, because "pick several of a long list"
// is one problem and two of them would drift.
//
// `single` is not a styling choice. Accountable is exactly one, which is
// RACI's own rule and the reason the model is worth having, so there the
// list behaves like a set of radios and says why.
function tickList(groups, { single = false, chosen = new Set() } = {}) {
  const holder = document.createElement('div');

  const find = document.createElement('input');
  find.type = 'search';
  find.placeholder = 'Narrow the list';
  holder.append(find);

  const box = document.createElement('div');
  box.className = 'pick-list';
  holder.append(box);

  const boxes = [];
  for (const group of groups) {
    if (!group.rows.length) continue;
    const head = text('div', group.name, 'muted small');
    head.dataset.group = group.key;
    box.append(head);
    for (const row of group.rows) {
      const label = document.createElement('label');
      label.className = 'check-row';
      const tick = document.createElement('input');
      tick.type = 'checkbox';
      tick.checked = chosen.has(row.value);
      tick.addEventListener('change', () => {
        if (single && tick.checked) {
          for (const other of boxes) {
            if (other.tick !== tick) other.tick.checked = false;
          }
        }
      });
      label.append(tick);
      const words = document.createElement('span');
      words.append(text('strong', row.name));
      if (row.hint) words.append(text('span', row.hint, 'muted'));
      label.append(words);
      box.append(label);
      boxes.push({
        tick, value: row.value, label, head,
        hay: `${group.name} ${row.name} ${row.hint ?? ''}`.toLowerCase(),
      });
    }
  }

  find.addEventListener('input', () => {
    const needle = find.value.trim().toLowerCase();
    const shown = new Set();
    for (const entry of boxes) {
      const match = !needle || entry.hay.includes(needle);
      entry.label.hidden = !match;
      if (match) shown.add(entry.head);
    }
    for (const entry of boxes) entry.head.hidden = !shown.has(entry.head);
  });

  return { holder, picked: () => boxes.filter((b) => b.tick.checked).map((b) => b.value) };
}

// Several at once. Glyn, 09/12/2026: "I need ability to select multiple
// teams, roles etc as it could be leader of a team."
//
// Five groups, in the order of how durable the answer is. A team outlasts
// a role, a role outlasts whoever holds a slot today, and a named person
// is the most fragile of the lot: people change and the work does not.
async function nameSomebody(subjectType, subjectId, kind, current, onChange, reopen = true) {
  const [teams, roles, users, systems] = await Promise.all([
    teamOptions(),
    roleOptions(),
    api('/api/users').then((r) => r.users ?? []).catch(() => []),
    systemOptions(),
  ]);

  const one = kind === 'accountable';
  const positions = current.relations ?? RACI_POSITIONS;
  const resolves = current.resolvesPositions !== false;

  const body = document.createElement('div');
  body.className = 'form';

  if (one) {
    const note = document.createElement('div');
    note.className = 'notice warn';
    note.textContent = current.accountable
      ? `${whoLabel(current.accountable)} is accountable now. Only one can be, so this replaces them.`
      : 'Exactly one can be accountable. If two are, nobody is.';
    body.append(note);
  }

  const groups = [
    {
      key: 'team',
      name: 'Teams',
      rows: teams.map((t) => ({ value: `team:${t.id}`, name: t.name })),
    },
    {
      key: 'role',
      name: 'Roles',
      rows: roles.map((r) => ({
        value: `role:${r.id}`,
        name: r.name,
        hint: r.holders?.length ? r.holders.map((h) => h.name).join(', ') : 'nobody holds it',
      })),
    },
    {
      key: 'relation',
      name: 'Positions on the client',
      rows: positions.map((r) => ({
        value: `relation:${r.key}`,
        name: r.name,
        hint: resolves ? (r.meaning ?? null) : 'whoever that is for the client in hand',
      })),
    },
    {
      key: 'system',
      name: 'System owners',
      rows: systems
        .filter((sys) => !sys.retiredAt)
        .map((sys) => ({
          value: `system:${sys.id}`,
          name: `Owner of ${sys.name}`,
          hint: sys.ownerName ?? 'nobody owns it yet',
        })),
    },
    {
      key: 'user',
      name: 'People',
      rows: users.map((u) => ({ value: `user:${u.id}`, name: u.name })),
    },
  ];

  const list = tickList(groups, { single: one });
  body.append(list.holder);

  if (!teams.length && !roles.length) {
    body.append(text('p',
      'There are no teams and no roles yet. Both lists are in Admin, and a named person works in the meantime.',
      'unwritten'));
  }

  const noteWrap = document.createElement('label');
  noteWrap.append(text('span', one ? 'Why them, if it is not obvious' : 'Why them, if it is not obvious. Goes on each one.'));
  const note = document.createElement('input');
  noteWrap.append(note);
  body.append(noteWrap);

  body.append(text('p',
    'A team is whose area it is, a role is whose job it is, a person is this one by name. '
    + 'A position and a system owner name the slot rather than today\'s occupant, so they '
    + 'stay right when somebody hands over.',
    'muted'));

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    const picked = list.picked();
    if (!picked.length) return toast('Tick at least one', 'bad');
    if (one && picked.length > 1) return toast('Only one can be accountable', 'bad');

    const parties = picked.map((value) => {
      const [what, id] = value.split(':');
      return {
        teamId: what === 'team' ? id : null,
        roleId: what === 'role' ? id : null,
        userId: what === 'user' ? id : null,
        relation: what === 'relation' ? id : null,
        systemOwnerId: what === 'system' ? id : null,
      };
    });

    try {
      const result = await api(`/api/accountability/${subjectType}/${subjectId}`, {
        method: 'POST',
        body: { kind, parties, note: note.value.trim() || null },
      });
      closeModal();
      if (result.change?.replaces) toast(result.change.text, 'warn');
      else toast(parties.length === 1 ? 'Saved' : `${parties.length} saved`, 'ok');
      if (onChange) onChange();
      // The register opens this editor in its own modal and redraws
      // itself, so reopening the subject there would swap one modal for
      // another under the reader.
      if (reopen) await reopenSubject(subjectType, subjectId);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal({
    accountable: 'Who is accountable',
    responsible: 'Who is responsible',
    consulted: 'Who is asked first',
    informed: 'Who is told afterwards',
  }[kind] ?? 'Who', body);
}

// Several systems at once. Glyn, 09/12/2026: "we might have multiple
// systems added to say patch management which could be Intune and Ninja."
async function nameSystem(subjectType, subjectId, onChange) {
  const systems = await systemOptions();
  const body = document.createElement('div');
  body.className = 'form';

  const list = tickList([{
    key: 'system',
    name: 'Systems',
    rows: systems.map((system) => ({
      value: system.id,
      name: system.retiredAt ? `${system.name} (retired)` : system.name,
      hint: system.purpose ?? null,
    })),
  }]);
  body.append(list.holder);

  const purposeWrap = document.createElement('label');
  purposeWrap.append(text('span', 'What they are used for here'));
  const purpose = document.createElement('input');
  purpose.placeholder = 'Where EDR is implemented, where the report comes from';
  purposeWrap.append(purpose);

  body.append(purposeWrap);
  body.append(text('p',
    'One sentence across all of them. Left blank, each system\'s own purpose is shown and the screen says it is the general one.',
    'muted'));

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Name them');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    const picked = list.picked();
    if (!picked.length) return toast('Tick at least one system', 'bad');
    try {
      await api(`/api/accountability/${subjectType}/${subjectId}/systems`, {
        method: 'POST',
        body: { systemIds: picked, purpose: purpose.value.trim() || null },
      });
      closeModal();
      if (onChange) onChange();
      await reopenSubject(subjectType, subjectId);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal('Name a system', body);
}

// --- who looks after a client ----------------------------------------------

// The options come from what is actually set, so a team nobody uses does not
// clutter the filter and "nobody" only appears when there is a nobody.
function fillOwnershipFilter(select, everyLabel, options, unclaimed, unclaimedLabel) {
  const chosen = select.value;
  select.replaceChildren();

  const every = text('option', everyLabel);
  every.value = '';
  select.append(every);

  for (const option of options) {
    if (!option.n) continue;
    const el = document.createElement('option');
    el.value = option.id;
    el.textContent = `${option.name} (${option.n})`;
    select.append(el);
  }

  if (unclaimed) {
    const none = text('option', `Nobody, ${unclaimed} ${unclaimedLabel}`);
    none.value = 'none';
    select.append(none);
  }

  select.value = chosen;
}

async function editClientOwnership(client, onSaved = loadClients) {
  let teams;
  let users;
  try {
    [teams, users] = await Promise.all([
      teamOptions(),
      api('/api/users').then((r) => r.users ?? []).catch(() => []),
    ]);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const body = document.createElement('div');
  body.className = 'form';
  body.append(text('p',
    'The team and the TAM are ours alone: Halo does not know about Lindentech\'s teams '
    + 'and has no field for a TAM, so a sync never touches either.',
    'muted'));

  function picker(label, options, selected, { blank }) {
    const wrap = document.createElement('label');
    wrap.append(text('span', label));
    const select = document.createElement('select');
    const none = text('option', blank);
    none.value = '';
    select.append(none);
    for (const option of options) {
      const el = document.createElement('option');
      el.value = option.id;
      el.textContent = option.name;
      if (selected && String(selected) === String(option.id)) el.selected = true;
      select.append(el);
    }
    wrap.append(select);
    body.append(wrap);
    return select;
  }

  const team = picker('Team', teams, client.teamId, { blank: 'No team' });
  const manager = picker('Account manager', users, client.accountManagerUserId,
    { blank: 'Nobody' });

  // Where this one came from, and what Halo says if that is not it.
  //
  // The account manager is the one field on this screen Halo does carry,
  // as an agent id on the client record. The import writes it only while
  // nobody here has typed one, so this says which of the two is on the
  // screen rather than leaving the reader to guess why it changed
  // overnight. Hand written beats imported, and a disagreement is a
  // conflict for a person rather than a thing the newer answer settles.
  const haloName = client.haloAccountManagerName ?? null;
  const source = client.accountManagerSource ?? null;
  const disagrees = source === 'hand' && haloName
    && String(client.haloAccountManagerUserId ?? '') !== String(client.accountManagerUserId ?? '');

  if (disagrees) {
    const clash = document.createElement('div');
    clash.className = 'notice warn';
    clash.append(text('div', `Halo says ${haloName}.`));
    clash.append(text('div',
      'What is above was typed here, so it wins and the import leaves it alone. '
      + 'Clearing it back to nobody hands the field back to Halo.',
      'muted'));
    body.append(clash);
  } else if (source === 'halo' && haloName) {
    body.append(text('p',
      'From Halo. Typing somebody else here keeps the import off it from then on.',
      'muted'));
  } else if (source === 'hand') {
    body.append(text('p',
      haloName
        ? 'Typed here, and Halo agrees.'
        : 'Typed here. Halo names nobody on this client, so there is nothing to disagree with.',
      'muted'));
  } else {
    body.append(text('p',
      'Nobody has said, here or in Halo. The next client import fills it in if Halo names one.',
      'muted'));
  }
  const tam = picker('Technical Account Manager', users, client.tamUserId,
    { blank: 'Nobody' });

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    try {
      // Every field is sent, including the empty ones, because clearing one
      // is a decision and has to reach the server as one.
      await api(`/api/clients/${client.id}/ownership`, {
        method: 'PATCH',
        body: {
          version: client.version,
          teamId: team.value || null,
          accountManagerUserId: manager.value || null,
          tamUserId: tam.value || null,
        },
      });
      closeModal();
      toast('Saved', 'ok');
      onSaved();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal(`Who looks after ${client.name}`, body);
}

// --- teams and systems ------------------------------------------------------
//
// One list of teams and one of systems, used by plans, standards, processes,
// onboarding and the client list. They live beside Users because that is
// where the rest of "who is who" already is.

// --- the admin section -------------------------------------------------------
//
// Seven screens that used to be seven entries in the top navigation. They
// belong together: they are what gets set up once and then relied on, they
// are all administrator only, and the top bar was carrying eleven things.
//
// The sections themselves are not rebuilt. app.js moves the existing
// elements into the pane at startup, so each keeps its markup and its
// wiring and only the way in changes. A second nearly-identical screen is
// how two screens drift apart.

// `needs` is the permission a section is for, which is the one that
// lets somebody change it rather than the one that lets them read it.
// Teams, roles and systems are all readable from Responsibilities; this
// rail is where they are defined, and defining them is the setup verb.
const ADMIN_SECTIONS = [
  { key: 'people', name: 'People', view: 'users', needs: 'people:view' },
  { key: 'teams', name: 'Teams', needs: 'responsibilities:setup' },
  { key: 'roles', name: 'Roles', needs: 'responsibilities:setup' },
  { key: 'systems', name: 'Systems', needs: 'responsibilities:setup' },
  // What every tenant of VersionFour starts with, and what has not
  // arrived yet. Configuration rather than client data, so Admin.
  { key: 'catalogue', name: 'Catalogue', needs: 'platform:view' },
  // How documentation behaves, tenant wide. One number today, and the
  // place the next one goes.
  { key: 'documents', name: 'Documents', needs: 'documents:setup' },
  // Asset types are configuration, not client data: what VersionFour
  // captures about a thing, and the fields it captures. It sat in the top
  // bar while it still held the type map, and the map has moved to Import.
  { key: 'assets', name: 'Assets', view: 'assets', needs: 'assets:setup' },
  // Credentials, mapping and imports are all one integration's
  // business, so they are one screen with a page per integration
  // rather than two screens that each hold half of it.
  { key: 'integrations', name: 'Integrations', view: 'connectors', needs: 'integrations:view' },
  { key: 'audit', name: 'Audit log', view: 'audit', needs: 'platform:view' },
];

state.admin = { section: 'people', adopted: false };
state.registrar = { clients: [], tab: 'domains', data: null, token: null };
state.hosting = { tab: 'accounts', data: null, token: null };

function adminHolder(section) {
  return section.view ? $(`view-${section.view}`) : $(`admin-${section.key}`);
}

function adoptAdminSections() {
  if (state.admin.adopted) return;
  // The type map and the asset filter are written inside the Assets markup
  // and belong to Import. Moving them now rather than on the first visit
  // to Import means they are never briefly on the wrong screen.
  adoptImportConfig();
  const pane = $('admin-pane');
  for (const section of ADMIN_SECTIONS) {
    if (section.view) {
      pane.append($(`view-${section.view}`));
    } else {
      const holder = document.createElement('div');
      holder.id = `admin-${section.key}`;
      holder.hidden = true;
      pane.append(holder);
    }
  }
  state.admin.adopted = true;
}

function drawAdminNav() {
  const nav = $('admin-nav');
  nav.replaceChildren();
  for (const section of adminSectionsFor()) {
    const link = document.createElement('a');
    link.setAttribute('aria-current', String(section.key === state.admin.section));
    link.append(text('span', section.name));
    openable(link, routeHref('admin', section.key), () => showAdminSection(section.key));
    nav.append(link);
  }
}

function showAdminSection(key) {
  adoptAdminSections();
  // People is the default section and most of the rail is not for
  // everybody, so land on the first one this account can actually open
  // rather than on an empty screen that looks like a bug.
  const allowed = adminSectionsFor();
  if (!allowed.some((section) => section.key === key)) key = allowed[0]?.key;
  if (!key) return showView(firstScreen());
  state.admin.section = key;
  setRoute('admin', key);
  for (const section of ADMIN_SECTIONS) {
    adminHolder(section).hidden = section.key !== key;
  }
  drawAdminNav();

  if (key === 'people') loadUsers();
  if (key === 'teams') renderTeams();
  if (key === 'roles') renderRoles();
  if (key === 'systems') renderSystems();
  if (key === 'catalogue') renderCatalogue();
  if (key === 'documents') renderDocumentSettings();
  if (key === 'assets') loadAssets();
  if (key === 'integrations') loadConnectors();
  if (key === 'audit') loadAudit({ reset: true });
}

// --- how documentation behaves --------------------------------------------------
//
// Glyn, 27/11/2026: "review documents every 12 months or period set in
// admin under document management. Then at document level override."
//
// So the standard period lives here and every document follows it
// unless somebody has said otherwise about that one. Changing it does
// not reach back and move dates that are already set: a review date
// somebody is working to is a date, not a derivation, and silently
// moving it is exactly the kind of thing that makes a date untrusted.
async function renderDocumentSettings() {
  const holder = $('admin-documents');
  holder.replaceChildren();

  const card = cpCard('How often documentation is read again');
  holder.append(card);
  card.append(text('p',
    'Every document gets a review date this far ahead when it is created, '
    + 'and a review that says a document is still current pushes the next '
    + 'one this far out again. One document can be set to its own period, '
    + 'and that one is left alone.',
    'muted'));

  let current;
  try {
    current = await api('/api/documents/settings/review');
  } catch (err) {
    card.append(text('p', err.message, 'muted'));
    return;
  }

  const row = document.createElement('div');
  row.className = 'toolbar';
  card.append(row);

  const months = document.createElement('select');
  for (const value of [3, 6, 12, 18, 24, 36]) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = `Every ${value} months`;
    if (value === current.months) option.selected = true;
    months.append(option);
  }
  row.append(text('label', 'Read it again', 'field-label'));
  row.append(months);
  row.append(cpButton('Save', async () => {
    try {
      await api('/api/documents/settings/review', {
        method: 'PUT', body: { months: Number(months.value) },
      });
      toast('Saved', 'ok');
      renderDocumentSettings();
    } catch (err) {
      toast(err.message, 'bad');
    }
  }));

  card.append(text('p',
    'Documents already carrying a review date keep it. This changes what a '
    + 'new document is given and what the next review is worked out from, '
    + 'not dates somebody is already working to.',
    'muted'));

  // --- who may say a document is still right ---------------------------
  //
  // Glyn, 02/12/2026: "should only be able to be reviewed by people with
  // the role of reviewers etc."
  //
  // Picked from the tenant's own roles rather than a role key written
  // into the code, because which jobs exist at Lindentech is Lindentech's
  // to type. An administrator always may, so that the morning the only
  // reviewer leaves is not the morning nothing can be approved.
  const who = cpCard('Who may review a document');
  holder.append(who);

  if (!current.roles?.length) {
    who.append(text('p',
      'No roles have been typed in yet, so only administrators can review a '
      + 'document. Add the jobs people hold under Admin, Roles, then come '
      + 'back and tick the ones that review documentation.',
      'muted'));
    return;
  }

  who.append(text('p',
    'Anybody holding one of these roles can review a document. '
    + 'Administrators always can, ticked or not.',
    'muted'));

  const list = document.createElement('div');
  list.className = 'check-list';
  const chosen = new Set(current.roleIds ?? []);
  for (const role of current.roles) {
    const row = document.createElement('label');
    row.className = 'check-row';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = chosen.has(role.id);
    box.addEventListener('change', () => {
      if (box.checked) chosen.add(role.id); else chosen.delete(role.id);
    });
    row.append(box);
    const words = document.createElement('span');
    words.append(text('strong', role.name));
    if (role.description) words.append(text('span', role.description, 'muted'));
    row.append(words);
    list.append(row);
  }
  who.append(list);

  who.append(cpButton('Save who may review', async () => {
    try {
      await api('/api/documents/settings/review', {
        method: 'PUT', body: { roleIds: [...chosen] },
      });
      toast('Saved', 'ok');
      renderDocumentSettings();
    } catch (err) {
      toast(err.message, 'bad');
    }
  }));

  if (!chosen.size) {
    who.append(text('p',
      'Nothing ticked, so only administrators can review a document. That '
      + 'is a real setting, not an unfinished one.',
      'muted'));
  }
}

// --- roles --------------------------------------------------------------------
//
// A role is a job somebody holds. A team is a group they belong to. Both can
// be accountable and they answer different questions, which is why they are
// two lists: Technical Account Manager is a role, Service Desk | Corporate
// is a team, and one list holding both was one list meaning two things.

async function renderRoles() {
  const holder = $('admin-roles');
  holder.replaceChildren(text('p', 'Reading...', 'muted'));

  let roles;
  let users;
  try {
    state.raci.roles = null;
    [roles, users] = await Promise.all([
      roleOptions(),
      api('/api/users').then((r) => r.users ?? []).catch(() => []),
    ]);
  } catch (err) {
    return toast(err.message, 'bad');
  }

  const admin = can('responsibilities:setup');
  const body = document.createElement('div');
  body.append(text('h2', 'Roles'));
  body.append(text('p',
    'A job somebody holds, not a group they belong to. Technical Account Manager is a role. Patching Coordinator is a role. Service Desk is a team, and teams are the list next door.',
    'muted'));

  if (!roles.length) {
    body.append(cpEmpty(
      'No roles yet',
      'Nothing has been typed here. That is not the same as Lindentech having no roles, and until one exists, accountability can only be a team or a named person.',
    ));
  }

  for (const role of roles) {
    const row = document.createElement('div');
    row.className = 'section-block';
    const head = document.createElement('div');
    head.className = 'section-head';
    head.append(text('b', role.name));
    // Nobody holding a role is worth seeing. It is the most likely reason a
    // thing that looks assigned is not actually anybody's.
    head.append(text('span',
      role.holders.length ? `${role.holders.length} holding it` : 'nobody holds it',
      `chip ${role.holders.length ? '' : 'warn'}`.trim()));
    head.append(text('span', `named on ${role.responsibilityCount} things`, 'chip'));

    if (admin) {
      const edit = text('button', 'Edit', 'small');
      edit.type = 'button';
      edit.addEventListener('click', () => editRole(role));
      const give = text('button', 'Give it to somebody', 'small');
      give.type = 'button';
      give.addEventListener('click', () => giveRole(role, users));
      const remove = text('button', 'Delete', 'small');
      remove.type = 'button';
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Delete the role "${role.name}"?`)) return;
        try {
          await api(`/api/accountability/roles/${role.id}`, { method: 'DELETE' });
          toast('Role deleted', 'ok');
          renderRoles();
        } catch (err) {
          // A role somebody is still accountable through is not deleted out
          // from under them, and the message says what is in the way.
          toast(err.message, 'bad');
        }
      });
      head.append(edit, give, remove);
    }
    row.append(head);

    if (role.description) row.append(text('div', role.description, 'intro'));

    for (const holder_ of role.holders) {
      const line = document.createElement('div');
      line.className = 'link-row';
      line.append(text('span', 'holds it', 'kind'));
      line.append(text('span', holder_.name));
      if (holder_.note) line.append(text('span', holder_.note, 'muted'));
      if (admin) {
        const take = text('button', 'Take it back', 'small');
        take.type = 'button';
        take.addEventListener('click', async () => {
          try {
            await api(`/api/accountability/holders/${holder_.id}`, { method: 'DELETE' });
            renderRoles();
          } catch (err) {
            toast(err.message, 'bad');
          }
        });
        line.append(take);
      }
      row.append(line);
    }
    body.append(row);
  }

  if (admin) {
    const actions = document.createElement('div');
    actions.className = 'toolbar';
    const add = text('button', 'New role', 'primary');
    add.type = 'button';
    add.addEventListener('click', () => editRole(null));
    actions.append(add);
    body.append(actions);
  }

  holder.replaceChildren(body);
}

async function editRole(role) {
  const body = document.createElement('div');
  body.className = 'form';

  const nameWrap = document.createElement('label');
  nameWrap.append(text('span', 'Name'));
  const name = document.createElement('input');
  name.value = role?.name ?? '';
  name.placeholder = 'Patching Coordinator';
  nameWrap.append(name);

  const descWrap = document.createElement('label');
  descWrap.append(text('span', 'What this role is for'));
  const desc = document.createElement('textarea');
  desc.rows = 3;
  desc.value = role?.description ?? '';
  descWrap.append(desc);

  body.append(nameWrap, descWrap);
  body.append(text('p',
    'Say what the job is rather than who does it today. The holder changes and the job does not.',
    'muted'));

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', role ? 'Save' : 'Create', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    if (!name.value.trim()) return toast('A role needs a name', 'bad');
    try {
      if (role) {
        await api(`/api/accountability/roles/${role.id}`, {
          method: 'PATCH',
          body: { version: role.version, name: name.value.trim(), description: desc.value.trim() || null },
        });
      } else {
        await api('/api/accountability/roles', {
          method: 'POST',
          body: { name: name.value.trim(), description: desc.value.trim() || null },
        });
      }
      closeModal();
      toast('Saved', 'ok');
      renderRoles();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);
  openModal(role ? role.name : 'A new role', body);
}

async function giveRole(role, users) {
  const held = new Set(role.holders.map((h) => String(h.userId)));
  const free = users.filter((u) => !held.has(String(u.id)));

  const body = document.createElement('div');
  body.className = 'form';

  if (!free.length) {
    body.append(text('p',
      'Everybody with an account already holds this role.',
      'muted'));
    openModal(role.name, body);
    return;
  }

  const wrap = document.createElement('label');
  wrap.append(text('span', 'Who holds it'));
  const select = document.createElement('select');
  for (const user of free) {
    const option = document.createElement('option');
    option.value = user.id;
    option.textContent = user.teamName ? `${user.name} (${user.teamName})` : user.name;
    select.append(option);
  }
  wrap.append(select);

  const noteWrap = document.createElement('label');
  noteWrap.append(text('span', 'For which clients, or since when, if it matters'));
  const note = document.createElement('input');
  noteWrap.append(note);

  body.append(wrap, noteWrap);
  body.append(text('p',
    'More than one person can hold a role. Two account managers is not a conflict.',
    'muted'));

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Give it to them', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    try {
      await api(`/api/accountability/roles/${role.id}/holders`, {
        method: 'POST',
        body: { userId: select.value, note: note.value.trim() || null },
      });
      closeModal();
      toast('Saved', 'ok');
      renderRoles();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);
  openModal(role.name, body);
}

async function renderTeams() {
  const holder = $('admin-teams');
  holder.replaceChildren(text('p', 'Reading...', 'muted'));
  let teams;
  try {
    state.raci.teams = null;
    teams = await teamOptions();
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const admin = can('responsibilities:setup');
  const body = document.createElement('div');
  body.append(text('h2', 'Teams'));
  body.append(text('p',
    'A group of people, not a job one of them holds. Service Desk is a team. Technical Account Manager is a role, and roles are the list next door. Halo has its own team names and they are translated onto these, under People.',
    'muted'));

  if (!teams.length) {
    body.append(cpEmpty(
      'No teams yet',
      'Nothing has been typed here. That is not the same as Lindentech having no teams, and until one exists, accountability can only be a role or a named person.',
    ));
  }

  for (const team of teams) {
    const row = document.createElement('div');
    row.className = 'section-block';
    const head = document.createElement('div');
    head.className = 'section-head';
    head.append(text('b', team.name));
    head.append(text('span', `${team.clientCount} clients`, 'chip'));
    head.append(text('span', `named on ${team.responsibilityCount} things`, 'chip'));

    if (admin) {
      const rename = text('button', 'Rename');
      rename.type = 'button';
      rename.className = 'small';
      rename.addEventListener('click', async () => {
        const name = window.prompt('Team name', team.name);
        if (!name || !name.trim()) return;
        try {
          await api(`/api/accountability/teams/${team.id}`, {
            method: 'PATCH', body: { version: team.version, name: name.trim() },
          });
          state.raci.teams = null;
          renderTeams();
        } catch (err) {
          toast(err.message, 'bad');
        }
      });

      const remove = text('button', 'Delete');
      remove.type = 'button';
      remove.className = 'small';
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Delete "${team.name}"?`)) return;
        try {
          await api(`/api/accountability/teams/${team.id}`, { method: 'DELETE' });
          state.raci.teams = null;
          toast('Team deleted', 'ok');
          renderTeams();
        } catch (err) {
          // A team somebody is still accountable to is not deleted out from
          // under them, and the message says what is in the way.
          toast(err.message, 'bad');
        }
      });

      head.append(rename, remove);
    }
    row.append(head);
    if (team.description) row.append(text('div', team.description, 'intro'));
    body.append(row);
  }

  if (admin) {
    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const add = text('button', 'New team');
    add.type = 'button';
    add.className = 'primary';
    add.addEventListener('click', async () => {
      const name = window.prompt('Name for the team', '');
      if (!name || !name.trim()) return;
      try {
        await api('/api/accountability/teams', { method: 'POST', body: { name: name.trim() } });
        state.raci.teams = null;
        renderTeams();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    actions.append(add);
    body.append(actions);
  }

  holder.replaceChildren(body);
}

// --- the catalogue ----------------------------------------------------------
//
// What a tenant is given, and what it has not been given yet. Reading
// is separate from applying on purpose: a screen that offers to
// furnish this place has to say what it is about to do first.

function catalogueTable(items, { showRequires = false } = {}) {
  const card = document.createElement('div');
  card.className = 'card flush';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  const headings = showRequires ? ['Kind', 'Name', 'Waiting on'] : ['Kind', 'Name'];
  for (const heading of headings) hr.append(text('th', heading));
  thead.append(hr);
  table.append(thead);

  const tbody = document.createElement('tbody');
  for (const item of items) {
    const tr = document.createElement('tr');
    tr.append(text('td', item.kindName));
    tr.append(text('td', item.name));
    if (showRequires) tr.append(text('td', item.requires ?? ''));
    tbody.append(tr);
  }
  table.append(tbody);
  card.append(table);
  return card;
}

async function renderCatalogue() {
  const holder = $('admin-catalogue');
  holder.replaceChildren(text('p', 'Reading...', 'muted'));

  let survey;
  try {
    survey = await api('/api/catalogue');
  } catch (err) {
    holder.replaceChildren(text('p', err.message, 'muted'));
    return;
  }

  const body = document.createElement('div');
  const head = document.createElement('div');
  head.className = 'page-head';
  head.append(text('h2', 'Catalogue'));
  head.append(text('span', `${survey.here} already here`, 'chip'));
  body.append(head);
  body.append(text('p',
    'The standards, systems, processes and knowledge every tenant of VersionFour starts with. Knowledge about an integration arrives when that integration is connected, not before.',
    'muted'));

  if (survey.toApply.length) {
    body.append(text('h2', 'Not here yet', 'sub'));
    body.append(catalogueTable(survey.toApply));
    const bar = document.createElement('div');
    bar.className = 'toolbar';
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.textContent = `Bring in ${survey.toApply.length}`;
    apply.addEventListener('click', async () => {
      apply.disabled = true;
      try {
        const detail = await api('/api/catalogue/apply', { method: 'POST', body: {} });
        toast(detail.failed
          ? `${detail.applied} brought in, ${detail.failed} would not apply`
          : `${detail.applied} brought in`, detail.failed ? 'warn' : 'good');
      } catch (err) {
        toast(err.message, 'bad');
      }
      renderCatalogue();
    });
    bar.append(apply);
    body.append(bar);
  } else {
    body.append(cpEmpty('Everything in the catalogue is here',
      'Anything added to the catalogue later shows up on this screen rather than arriving unannounced.'));
  }

  if (survey.waiting.length) {
    body.append(text('h2', 'Waiting on an integration', 'sub'));
    body.append(text('p',
      'Written and ready. It arrives when the integration it is about is connected, because knowledge about a system nobody has is knowledge nobody can act on.',
      'muted'));
    body.append(catalogueTable(survey.waiting, { showRequires: true }));
  }

  if (survey.outdated.length) {
    body.append(text('h2', 'The catalogue has moved on', 'sub'));
    body.append(text('p',
      'A newer version of these exists in the catalogue. Nothing is applied over the top, because hand written beats imported and somebody here may have edited their copy.',
      'muted'));
    body.append(catalogueTable(survey.outdated));
  }

  holder.replaceChildren(body);
}

// What somebody has asked of this list, kept while the tab is open.
// Not in localStorage: a filter you cannot see the reason for, left on
// from last week, is how a screen starts lying about what is there.
state.systemsFilter = { q: '', category: [], teamId: [], showRetired: false };

async function renderSystems() {
  const holder = $('admin-systems');
  holder.replaceChildren(text('p', 'Reading...', 'muted'));

  state.raci.systems = null;
  const catalogue = await systemCatalogue();
  const { systems, types, teams } = catalogue;

  const admin = can('responsibilities:setup');
  const mine = state.systemsFilter;
  const body = document.createElement('div');
  body.append(text('h2', 'Systems'));
  body.append(text('p',
    'Where the work actually happens. A standard that names its system can be checked by somebody who has never seen it before.',
    'muted'));

  // At the top, before the list rather than under it.
  //
  // Glyn, 07/12/2026: "the new system button needs to be at the top."
  // Under a table it is only findable by scrolling past everything you
  // were not looking for, and it moves every time a system is added.
  if (admin) {
    const bar = document.createElement('div');
    bar.className = 'toolbar';
    const add = text('button', 'New system', 'primary');
    add.type = 'button';
    add.addEventListener('click', () => editSystem(null, catalogue));
    bar.append(add);
    body.append(bar);
  }

  if (!systems.length) {
    body.append(cpEmpty('No systems yet',
      'Nothing has been typed here, which is not the same as the work happening nowhere.'));
    holder.replaceChildren(body);
    return;
  }

  const note = text('p', '', 'muted');
  const results = document.createElement('div');
  const syncMenus = [];

  const finder = document.createElement('div');
  finder.className = 'finder-bar';
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'finder-search';
  search.value = mine.q;
  search.placeholder = 'Search the name, the vendor or what it is for';
  search.addEventListener('input', () => { mine.q = search.value; redraw(); });
  finder.append(search);
  finder.append(note);

  const clear = cpButton('Clear', () => {
    mine.q = '';
    mine.category = [];
    mine.teamId = [];
    search.value = '';
    redraw();
  }, 'small finder-clear');
  finder.append(clear);

  // Retired systems are out by default and the box says how many, so
  // the number on the screen and the number in the table agree.
  const retiredWrap = document.createElement('label');
  retiredWrap.className = 'inline';
  const retiredBox = document.createElement('input');
  retiredBox.type = 'checkbox';
  retiredBox.checked = mine.showRetired;
  retiredBox.addEventListener('change', () => {
    mine.showRetired = retiredBox.checked;
    redraw();
  });
  retiredWrap.append(retiredBox, text('span', ' Show retired'));
  if (systems.some((system) => system.retiredAt)) finder.append(retiredWrap);

  const menus = document.createElement('div');
  menus.className = 'filter-row';

  body.append(finder, menus, results);

  function redraw() {
    const tally = tallySystems(systems, { types, showRetired: mine.showRetired });
    const shown = filterSystems(systems, mine);
    note.textContent = summariseSystems(systems, mine, shown.length);
    clear.hidden = !systemsFiltering(mine);
    for (const sync of syncMenus) sync();

    if (!shown.length) {
      results.replaceChildren(cpEmpty('Nothing matches that',
        'There are systems here, just none answering this.'));
      return;
    }
    results.replaceChildren(systemsTable(groupSystemsByType(shown, types), {
      admin, catalogue, tally,
    }));
  }

  // Built once, after redraw exists, because a menu's onChange calls it.
  const addMenu = (field, label, options) => {
    if (options.length < 2) return;
    const menu = filterMenu({
      label,
      options,
      selected: () => mine[field],
      onChange: (values) => { mine[field] = values; redraw(); },
    });
    syncMenus.push(menu.sync);
    menus.append(menu.el);
  };

  const first = tallySystems(systems, { types, showRetired: mine.showRetired });
  addMenu('category', 'Type', first.types.map((t) => ({
    value: t.value, name: t.name, count: t.count,
  })));
  addMenu('teamId', 'Area', first.teams.map((t) => ({
    value: t.value, name: t.name, count: t.count,
  })));

  redraw();
  holder.replaceChildren(body);
}

// One table, filed into bands by type, rather than one table per type.
// The column headings are the questions; repeating them above every
// group would be the same five words eight times down a short page.
function systemsTable(groups, { admin, catalogue }) {
  const card = document.createElement('div');
  card.className = 'card flush';
  const table = document.createElement('table');
  table.className = 'banded';
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  const headings = ['System', 'Area', 'Owner', 'Vendor', 'Documents', 'Links', 'Named on', ''];
  for (const heading of headings) hr.append(text('th', heading));
  thead.append(hr);
  table.append(thead);

  const tbody = document.createElement('tbody');

  for (const group of groups) {
    // Always, even when there is only one. A single band saying
    // "Nobody has said what kind, 12" is the honest version of twelve
    // rows each wearing the same warning chip.
    const band = document.createElement('tr');
    band.className = 'band';
    const cell = text('th', group.name);
    cell.colSpan = headings.length;
    cell.append(text('span', String(group.systems.length), 'chip'));
    band.append(cell);
    tbody.append(band);

    for (const system of group.systems) {
      tbody.append(systemRow(system, { admin, catalogue }));
    }
  }

  table.append(tbody);
  card.append(table);
  return card;
}

function systemRow(system, { admin, catalogue }) {
  const tr = document.createElement('tr');
  if (system.retiredAt) tr.className = 'is-retired';

  const nameCell = document.createElement('td');
  const title = document.createElement('div');
  title.className = 'who-line';
  title.append(text('strong', system.name));
  if (system.retiredAt) title.append(text('span', 'retired', 'chip warn'));
  // No type chip here. The band one row up has already said it, and on
  // the day this shipped nothing had been classified, so a chip would
  // have been the same warning twelve times down a short page. The same
  // noise that came off the Security table last week.
  nameCell.append(title);
  // What it is for, and where it is. Both are facts about the system
  // rather than labels on it.
  if (system.purpose) nameCell.append(text('div', system.purpose, 'muted'));
  if (system.url) {
    const link = document.createElement('a');
    link.href = system.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = system.url.replace(/^https?:\/\//, '');
    link.className = 'mono';
    const wrap = document.createElement('div');
    wrap.append(link);
    nameCell.append(wrap);
  }
  tr.append(nameCell);

  // Whose area it is. Nobody having said is a job, and it says so in
  // those words rather than leaving the cell blank.
  tr.append(text('td', system.teamName ?? 'not said', system.teamName ? '' : 'muted'));

  // Who answers for the tool. Nobody having said is a job, in those
  // words, and it matters more here than on area: a RACI row naming
  // "Owner of NinjaRMM" resolves to nobody until somebody fills this in.
  const ownerCell = document.createElement('td');
  ownerCell.append(text('span', system.ownerName ?? 'not said', system.ownerName ? '' : 'muted'));
  if (system.ownerNamedCount) {
    ownerCell.append(text('div',
      `on ${system.ownerNamedCount} RACI row${system.ownerNamedCount === 1 ? '' : 's'}`,
      'muted small'));
  }
  tr.append(ownerCell);

  tr.append(text('td', system.vendor ?? 'none recorded', system.vendor ? '' : 'muted'));

  // The documents that name this system, split, because a how-to that
  // is true everywhere and one written about a single client are read
  // by different people for different reasons.
  //
  // Glyn, 07/12/2026: "Knowledge Columns should have a count of
  // knowledge articles or client articles that are there and when you
  // select it it takes you to the KB section filtering by that system."
  const docsCell = document.createElement('td');
  const ours = system.universalDocumentCount ?? 0;
  const theirs = system.clientDocumentCount ?? 0;
  if (!ours && !theirs) {
    docsCell.append(text('span', 'none name it', 'muted'));
  } else {
    if (ours) {
      const open = text('button', `${ours} knowledge`, 'row-open');
      open.type = 'button';
      open.title = 'Open Knowledge, filtered to this system';
      open.addEventListener('click', () => showKnowledgeForSystem(system));
      docsCell.append(open);
    }
    if (theirs) {
      // Not to Knowledge: a document written about one client lives on
      // that client's page, and there is no screen listing those across
      // every client. The list is the honest way in.
      const open = text('button', `${theirs} client`, 'row-open');
      open.type = 'button';
      open.title = 'List the client documents that name this system';
      open.addEventListener('click', () => openSystemDocuments(system));
      docsCell.append(open);
    }
  }
  tr.append(docsCell);

  // Where the how-to lives, which is a different question again: what
  // somebody wrote on the system record itself.
  const knowCell = document.createElement('td');
  const know = text('button',
    system.knowledgeCount ? String(system.knowledgeCount) : 'nothing written',
    system.knowledgeCount ? 'row-open' : 'row-open unwritten');
  know.type = 'button';
  know.addEventListener('click', () => openSystemLinks(system));
  knowCell.append(know);
  tr.append(knowCell);

  // The count is the thing that decides whether it can be deleted, so it
  // opens the list rather than just stating a number.
  const usedCell = document.createElement('td');
  if (system.linkCount > 0) {
    const open = text('button', String(system.linkCount), 'row-open');
    open.type = 'button';
    open.addEventListener('click', () => showSystemUsage(system));
    usedCell.append(open);
  } else {
    usedCell.append(text('span', 'nothing', 'muted'));
  }
  tr.append(usedCell);

  const actions = document.createElement('td');
  if (admin) {
    const edit = text('button', 'Edit', 'small');
    edit.type = 'button';
    edit.addEventListener('click', () => editSystem(system, catalogue));

    const toggle = text('button', system.retiredAt ? 'Bring it back' : 'Retire', 'small');
    toggle.type = 'button';
    toggle.addEventListener('click', async () => {
      try {
        await api(`/api/accountability/systems/${system.id}`, {
          method: 'PATCH', body: { version: system.version, retired: !system.retiredAt },
        });
        state.raci.systems = null;
        renderSystems();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    actions.append(edit, toggle);

    // Delete is only offered when nothing points at it. Where something
    // does, the way out is to move those first, which is what the count
    // opens. A system that was the evidence for a standard is part of
    // why that standard says what it says.
    if (system.linkCount === 0) {
      const remove = text('button', 'Delete', 'small');
      remove.type = 'button';
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Delete "${system.name}"? Nothing points at it.`)) return;
        try {
          await api(`/api/accountability/systems/${system.id}`, { method: 'DELETE' });
          state.raci.systems = null;
          toast('System deleted', 'ok');
          renderSystems();
        } catch (err) {
          toast(err.message, 'bad');
        }
      });
      actions.append(remove);
    }
  }
  tr.append(actions);
  return tr;
}

// A count on one screen that lands you on the rows behind it on another.
// The filter is set before the view is shown, because loadKnowledge
// draws the finder from that state and setting it afterwards would mean
// a frame of the unfiltered list.
function showKnowledgeForSystem(system) {
  const mine = finderState('knowledge');
  mine.q = '';
  for (const field of FINDER_FIELDS) mine[field] = [];
  mine.systemId = [String(system.id)];
  showView('knowledge');
}

// The client documents that name a system. Named rather than counted,
// and each one a link into the client it belongs to, because the count
// on the Systems screen is only worth clicking if it goes somewhere.
async function openSystemDocuments(system) {
  const body = document.createElement('div');
  body.append(text('p', 'Reading...', 'muted'));
  openModal(`Documents naming ${system.name}`, body, { wide: true });

  let documents;
  try {
    documents = (await api(`/api/accountability/systems/${system.id}/documents`)).documents;
  } catch (err) {
    body.replaceChildren(text('p', err.message, 'muted'));
    return;
  }

  const client = documents.filter((doc) => doc.scope === 'client');
  const universal = documents.filter((doc) => doc.scope !== 'client');

  body.replaceChildren();
  body.append(text('p',
    'Written elsewhere and filed against this system. Which is not the same as the links written on the system itself.',
    'muted'));

  if (!documents.length) {
    body.append(cpEmpty('Nothing names it',
      'No document says it is about this system, which is not the same as nobody knowing how it works.'));
    return;
  }

  // Real anchors through openable, so middle click still opens a tab.
  // A div with a click handler is the one thing the house rule about
  // middle clicking rules out.
  const section = (heading, rows, href, open) => {
    if (!rows.length) return;
    body.append(text('h2', heading, 'sub'));
    const list = document.createElement('div');
    list.className = 'doc-list';
    for (const doc of rows) {
      const el = document.createElement('a');
      el.className = 'doc clickable';
      const line = document.createElement('div');
      line.className = 'doc-head';
      line.append(text('span', doc.title, 'doc-title'));
      if (doc.status === 'draft') line.append(text('span', 'draft', 'chip warn'));
      if (doc.domainName) line.append(text('span', doc.domainName, 'chip'));
      el.append(line);
      // Only for the ones that belong to a client. A universal document
      // is owned by our own company's row so that access has something
      // to check, and that row is not a fact about the document: it
      // does not appear on any other screen and must not appear here.
      if (doc.scope === 'client' && doc.clientName) {
        el.append(text('div', doc.clientName, 'muted'));
      }
      openable(el, href(doc), () => { closeModal(); open(doc); });
      list.append(el);
    }
    body.append(list);
  };

  section(
    'Written about one client', client,
    (doc) => routeHref('clients', doc.clientId, 'documents', doc.id),
    (doc) => openClient(doc.clientId, 'documents', doc.id),
  );
  section(
    'True everywhere', universal,
    (doc) => routeHref('knowledge', doc.id),
    (doc) => {
      showView('knowledge', { load: false });
      openDocument(doc.id, { paneId: 'knowledge-pane', back: () => loadKnowledge() });
    },
  );
}

// --- where the how-to lives --------------------------------------------------
//
// One block, used on a system and ready for anything else that has a
// how-to, because the answer is the same shape everywhere and two
// nearly-identical screens is how they drift apart.

async function openSystemLinks(system) {
  const body = document.createElement('div');
  body.append(text('p', 'Reading...', 'muted'));
  openModal(system.name, body, { wide: true });
  await drawLinks(body, 'system', system.id, {
    intro: 'How Lindentech uses this, and where that is written down. A link into VersionFour cannot rot; a link out can, so it carries a label in our words rather than the title of whatever it points at today.',
    empty: cpEmpty('Nothing written down',
      'Which is not the same as there being nothing to say. Somebody knows how this works, and right now only they do.'),
    onChange: () => { state.raci.systems = null; renderSystems(); },
  });
}

async function drawLinks(holder, subjectType, subjectId, {
  intro = null, onChange = null, empty = null,
} = {}) {
  holder.replaceChildren();
  const admin = can('links:add');

  let links;
  try {
    links = (await api(`/api/links/${subjectType}/${subjectId}`)).links;
  } catch (err) {
    holder.append(text('p', err.message, 'muted'));
    return;
  }

  if (intro) holder.append(text('p', intro, 'muted'));

  const redraw = () => {
    drawLinks(holder, subjectType, subjectId, { intro, onChange, empty });
    if (onChange) onChange();
  };

  // Each place says its own thing. A borrowed empty state is how two
  // screens start quietly meaning the same thing when they do not.
  if (!links.length) {
    holder.append(empty ?? cpEmpty('Nothing linked',
      'Which is not the same as there being nothing to link to.'));
  }

  const WHERE = {
    process: 'process',
    standard: 'standard',
    document: 'document',
    kb: 'Halo KB',
    system: 'system',
    url: 'link',
  };

  for (const link of links) {
    const row = document.createElement('div');
    row.className = 'link-row';
    row.append(text('span', WHERE[link.kind] ?? link.kind, 'kind'));

    // A link into VersionFour opens the thing. A link out is an anchor, so
    // the address is visible before it is clicked.
    //
    // A system is both. It names the system, and it carries that
    // system's address as the record holds it now rather than a copy
    // taken on the day somebody wrote the link.
    const target = link.processName ?? link.standardTitle ?? link.documentTitle
      ?? link.systemName;
    const href = link.url ?? link.systemUrl ?? null;
    if (href && !target) {
      row.append(outLink(href, link.label));
      row.append(text('span', href.replace(/^https?:\/\//, ''), 'muted mono'));
    } else {
      row.append(text('span', link.label));
      // Named rather than left as an id, and said plainly when the thing it
      // pointed at has since gone.
      if (target && href) row.append(outLink(href, target, 'muted'));
      else {
        row.append(text('span', target ?? 'points at something that no longer exists',
          target ? 'muted' : 'unwritten'));
      }
      // A system Lindentech has stopped using still says so, because a
      // link to a retired system is a different fact from a link to one
      // we are still in every day.
      if (link.systemRetiredAt) row.append(text('span', 'retired', 'chip'));
    }

    if (admin) {
      const remove = text('button', 'Remove', 'small');
      remove.type = 'button';
      remove.addEventListener('click', async () => {
        try {
          await api(`/api/links/${link.id}`, { method: 'DELETE' });
          redraw();
        } catch (err) {
          toast(err.message, 'bad');
        }
      });
      row.append(remove);
    }
    holder.append(row);
  }

  if (admin) {
    const bar = document.createElement('div');
    bar.className = 'toolbar';
    const add = text('button', 'Add a link', 'small');
    add.type = 'button';
    add.addEventListener('click', () => addLinkForm(holder, subjectType, subjectId, redraw));
    bar.append(add);
    holder.append(bar);
  }
}

// What a picker can offer, for each kind that points at something in
// here. Fetched when the kind is chosen rather than all of them when
// the form opens: reading a client's documents is an audited event, and
// opening this form to paste a Halo article should not write one.
//
// Groups, not one flat list, because the document list is two facts that
// must not be run together: what somebody wrote about this client, and
// how we do a thing everywhere.
async function linkTargets(kind, clientId) {
  if (kind === 'process') {
    const rows = (await api('/api/processes/templates')).templates ?? [];
    return [{ label: null, rows: rows.map((r) => ({ id: r.id, name: r.name })) }];
  }

  if (kind === 'standard') {
    const rows = (await api('/api/standards')).standards ?? [];
    return [{ label: null, rows: rows.map((r) => ({ id: r.id, name: r.title })) }];
  }

  if (kind === 'system') {
    const rows = (await api('/api/accountability/systems')).systems ?? [];
    // A retired system keeps its record and the links already on it, and
    // is not offered for a new one. That is what retiring is for.
    return [{
      label: null,
      rows: rows.filter((r) => !r.retiredAt).map((r) => ({
        id: r.id, name: r.vendor ? `${r.name} (${r.vendor})` : r.name,
      })),
    }];
  }

  if (kind === 'document') {
    // Glyn, 02/12/2026: this client's documents plus the universal ones,
    // and never another client's. A standard or a system belongs to
    // nobody in particular, so from there it is the universal ones only.
    if (!clientId) {
      const rows = (await api('/api/documents/universal')).documents ?? [];
      return [{ label: null, rows: rows.map((r) => ({ id: r.id, name: r.title })) }];
    }
    const got = await api(`/api/documents/clients/${clientId}`);
    return [
      {
        label: got.client?.name ?? 'This client',
        rows: (got.documents ?? []).map((r) => ({ id: r.id, name: r.title })),
      },
      {
        label: 'How we do it everywhere',
        rows: (got.universal ?? []).map((r) => ({ id: r.id, name: r.title })),
      },
    ].filter((group) => group.rows.length);
  }

  return [];
}

// What the label is asking for, which is not the same question for a
// process as for a system. Never filled in from the target's own title:
// the title is the thing that changes, and a link called "Ninja agent
// deployment v4 (final)" is a link nobody edits when that page is
// renamed.
const LINK_PLACEHOLDER = {
  process: 'How we onboard a Ninja agent',
  standard: 'The standard this has to meet',
  document: 'What this one is to us',
  kb: 'The article people actually use',
  system: 'What we use it for',
  url: 'What is at the other end',
};

// The last option on a picker that will also take an address. A sentinel
// rather than an empty string, because an empty string is also what an
// empty picker holds, and the two mean opposite things.
const SOMEWHERE_ELSE = 'somewhere-else';

async function addLinkForm(holder, subjectType, subjectId, done, { clientId = null } = {}) {
  const kinds = await api('/api/links/kinds').then((r) => r.kinds).catch(() => []);
  const specFor = () => kinds.find((k) => k.key === kind.value)
    ?? { key: kind.value, needs: 'url' };

  const form = document.createElement('div');
  form.className = 'form';

  const kindWrap = document.createElement('label');
  kindWrap.append(text('span', 'What it points at'));
  const kind = document.createElement('select');
  for (const row of kinds) {
    const option = document.createElement('option');
    option.value = row.key;
    option.textContent = row.label;
    kind.append(option);
  }
  kindWrap.append(kind);

  const labelWrap = document.createElement('label');
  labelWrap.append(text('span', 'Call it what it is, in our words'));
  const label = document.createElement('input');
  labelWrap.append(label);

  const urlWrap = document.createElement('label');
  urlWrap.append(text('span', 'Address'));
  const url = document.createElement('input');
  url.placeholder = 'https://';
  urlWrap.append(url);

  const pickWrap = document.createElement('label');
  pickWrap.append(text('span', 'Which one'));
  const pick = document.createElement('select');
  pickWrap.append(pick);

  // The address field appears only when there is no record to point at,
  // so the two are never offered as though either would do.
  const syncUrl = () => {
    const spec = specFor();
    urlWrap.hidden = spec.needs !== 'url' && !(spec.orUrl && pick.value === SOMEWHERE_ELSE);
  };

  // A list arriving after the person has moved on would overwrite the one
  // they are looking at, so each fill carries a number and a late one
  // throws its own answer away.
  const cache = new Map();
  let fill = 0;
  const fillPick = async (spec) => {
    const mine = ++fill;
    const waiting = text('option', 'Reading...');
    waiting.value = '';
    pick.replaceChildren(waiting);
    pick.disabled = true;

    let groups = cache.get(spec.key);
    if (groups === undefined) {
      groups = await linkTargets(spec.key, clientId).catch(() => null);
      cache.set(spec.key, groups);
    }
    if (mine !== fill) return;

    pick.replaceChildren();
    pick.disabled = false;

    const option = (value, said) => {
      const node = text('option', said);
      node.value = value;
      return node;
    };

    if (groups === null) {
      // Could not read it. Said, rather than drawn as an empty list:
      // "there are none" and "we could not ask" are different facts and
      // only one of them is about the data.
      pick.append(option('', 'Could not read the list'));
    } else if (!groups.length) {
      pick.append(option('', 'Nothing to point at yet'));
    } else {
      for (const group of groups) {
        const into = group.label && groups.length > 1
          ? Object.assign(document.createElement('optgroup'), { label: group.label })
          : pick;
        for (const row of group.rows) into.append(option(row.id, row.name));
        if (into !== pick) pick.append(into);
      }
    }

    if (spec.orUrl) pick.append(option(SOMEWHERE_ELSE, 'Not in here, give an address'));
    syncUrl();
  };

  const sync = async () => {
    const spec = specFor();
    label.placeholder = LINK_PLACEHOLDER[spec.key] ?? '';
    const points = spec.needs !== 'url';
    pickWrap.hidden = !points;
    if (points) await fillPick(spec);
    else syncUrl();
  };
  kind.addEventListener('change', sync);
  pick.addEventListener('change', syncUrl);
  sync();

  form.append(kindWrap, labelWrap, pickWrap, urlWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Add it', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    const spec = specFor();
    const chosen = pick.value && pick.value !== SOMEWHERE_ELSE ? pick.value : null;
    const body = { kind: kind.value, label: label.value };
    if (spec.key === 'process') body.processTemplateId = chosen;
    else if (spec.key === 'standard') body.standardId = chosen;
    else if (spec.key === 'document' && chosen) body.documentId = chosen;
    else if (spec.key === 'system' && chosen) body.systemId = chosen;
    else body.url = url.value;
    try {
      await api(`/api/links/${subjectType}/${subjectId}`, { method: 'POST', body });
      toast('Link added', 'ok');
      done();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  form.append(actions);

  holder.replaceChildren(form);
}

// What is pointing at a system, named rather than counted, so somebody can
// go and move those before deleting it.
async function showSystemUsage(system) {
  const body = document.createElement('div');
  body.append(text('p', 'Reading...', 'muted'));
  openModal(system.name, body);

  let usage;
  try {
    usage = (await api(`/api/accountability/systems/${system.id}/usage`)).usage;
  } catch (err) {
    return toast(err.message, 'bad');
  }

  body.replaceChildren();
  body.append(text('p',
    `${usage.length} thing${usage.length === 1 ? ' names' : 's name'} this system. It cannot be deleted until none do, because removing it would leave each of these pointing at nothing with no trace of what it used to point at. Retiring it keeps the record and stops it being offered again.`,
    'muted'));

  const WHAT = {
    plan_feature: 'plan inclusion',
    standard: 'standard',
    process_template: 'process',
    process_template_step: 'process step',
    onboarding_template_step: 'onboarding step',
    client: 'client',
  };

  for (const row of usage) {
    const line = document.createElement('div');
    line.className = 'link-row';
    line.append(text('span', WHAT[row.subjectType] ?? row.subjectType, 'kind'));
    // A subject that has since been deleted still holds the link, and
    // saying so beats a blank row.
    line.append(text('span', row.subjectName ?? 'something that no longer exists'));
    if (row.purpose) line.append(text('span', row.purpose, 'muted'));

    const open = openSubjectButton(row.subjectType, row.subjectId);
    if (open) line.append(open);
    body.append(line);
  }
}

// Not every subject type has a screen that opens one directly. Where there
// is one, offer it; where there is not, say nothing rather than offering a
// button that does nothing.
function openSubjectButton(subjectType, subjectId) {
  const go = {
    plan_feature: () => { closeModal(); showView('plans'); openInclusion(subjectId); },
    standard: () => { closeModal(); showView('standards'); openStandard(subjectId); },
  }[subjectType];
  if (!go) return null;
  const button = text('button', 'Open it', 'small');
  button.type = 'button';
  button.addEventListener('click', go);
  return button;
}

async function editSystem(system, catalogue = null) {
  const known = catalogue ?? await systemCatalogue();
  const body = document.createElement('div');
  body.className = 'form';
  const fields = {};
  for (const [key, label, placeholder] of [
    ['name', 'Name', 'Huntress'],
    ['vendor', 'Vendor', 'Huntress'],
    ['purpose', 'What it is for', 'Managed EDR and 24x7 SOC'],
    ['url', 'Address', 'https://'],
  ]) {
    const wrap = document.createElement('label');
    wrap.append(text('span', label));
    const input = document.createElement('input');
    input.value = system?.[key] ?? '';
    input.placeholder = placeholder;
    wrap.append(input);
    body.append(wrap);
    fields[key] = input;
  }

  // What kind of thing it is, and whose area it is. Both start at
  // "nobody has said", which is a real answer and the one every system
  // that existed before these fields did still gives.
  const pick = (label, options, value, hint) => {
    const wrap = document.createElement('label');
    wrap.append(text('span', label));
    const select = document.createElement('select');
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = 'Nobody has said';
    select.append(blank);
    for (const option of options) {
      const el = document.createElement('option');
      el.value = String(option.value);
      el.textContent = option.name;
      if (String(option.value) === String(value ?? '')) el.selected = true;
      select.append(el);
    }
    wrap.append(select);
    if (hint) wrap.append(text('span', hint, 'muted'));
    body.append(wrap);
    return select;
  };

  const category = pick('Type',
    (known.types ?? []).map((t) => ({ value: t.key, name: t.name })),
    system?.category,
    'What the tool is. Used to file this list into groups.');
  const team = pick('Area',
    (known.teams ?? []).map((t) => ({ value: t.id, name: t.name })),
    system?.teamId,
    'Whose area it is. A team rather than a technology domain, because a quoting platform belongs to a part of the business and not to a layer of the stack.');
  // Glyn, 09/12/2026: "I also need a field called system owner on the
  // systems. and this should also be able to be selected as an option on
  // our RACI." A person rather than a team, because area already answers
  // whose part of the business it is and the owner is the one who
  // answers for the tool itself.
  const owner = pick('Owner',
    (known.users ?? []).map((u) => ({ value: u.id, name: u.name })),
    system?.ownerUserId,
    'The one person who answers for this tool. Can be named on the RACI as "Owner of this system", which keeps pointing at the right person after a handover.');

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', system ? 'Save' : 'Add it');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    if (!fields.name.value.trim()) return toast('A system needs a name', 'bad');
    const payload = {
      name: fields.name.value.trim(),
      vendor: fields.vendor.value.trim() || null,
      purpose: fields.purpose.value.trim() || null,
      url: fields.url.value.trim() || null,
      // Sent on every save, empty included, because the store reads
      // "the key is here" as the instruction to write it. Leaving it
      // out is how clearing a field turns into a field that would not
      // clear, which is exactly the bug the comment above updateSystem
      // is about.
      category: category.value || null,
      teamId: team.value || null,
      ownerUserId: owner.value || null,
    };
    try {
      if (system) {
        await api(`/api/accountability/systems/${system.id}`, {
          method: 'PATCH', body: { ...payload, version: system.version },
        });
      } else {
        await api('/api/accountability/systems', { method: 'POST', body: payload });
      }
      state.raci.systems = null;
      closeModal();
      renderSystems();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal(system ? `Edit ${system.name}` : 'New system', body);
}

// --- the client page --------------------------------------------------------
//
// Every screen above is organised by feature: a Plans screen, a Standards
// screen, a Processes screen. That is the wrong way round for the person who
// actually uses VersionFour, who starts from a client at 2am and wants the
// lot in one place. This is that page, and where a feature screen already
// knows how to draw something it is handed this pane rather than copied.

state.client = { id: null, data: null, section: 'overview', counts: {}, showInactiveSites: false };

function cpCard(title) {
  const el = document.createElement('div');
  el.className = 'card';
  if (title) el.append(text('h2', title));
  return el;
}

// Label above value, in a grid that uses the width it is given.
//
// This was a two column table, and in a card 1293px wide the label cell
// took 959 of them: "Team" on the far left and "nobody" most of a screen
// away, with nothing in between. A table is for rows that are the same
// shape as each other. A handful of facts about one thing is not that.
function cpFacts(rows) {
  const list = document.createElement('dl');
  list.className = 'facts';
  for (const [label, value, className] of rows) {
    if (value === undefined) continue;
    const item = document.createElement('div');
    item.className = 'fact';
    item.append(text('dt', label));
    // A fact can be a link rather than a string, which is how an id
    // becomes a way back to the system it came from.
    if (value instanceof Node) {
      const dd = document.createElement('dd');
      if (className) dd.className = className;
      dd.append(value);
      item.append(dd);
    } else {
      item.append(text('dd', value, className));
    }
    list.append(item);
  }
  return list;
}

// A link out to a vendor's own screen. Always a new tab, never a referrer,
// and only ever a url the server built: the browser does not know how to
// make one of these and should not learn.
// A way out into the system of record, drawn as a button rather than a
// link. It is an action somebody takes, it sits with the other actions
// top right, and one per joined system: today Halo, and whatever else
// gets a client mapping later.
function psaButton(url, label) {
  const a = outLink(url, label);
  a.className = 'psa-button';
  return a;
}

// An address that leaves VersionFour. Always new tab, always noreferrer,
// in one place, because getting that wrong on one of seven call sites is
// the kind of thing nobody notices.
//
// It was haloLink. Halo is where most of them point, but nothing about
// the function was: a system's address and a KB article are the same
// six lines, and the third copy is where they start to differ.
function outLink(url, label, className = null) {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = label;
  if (className) a.className = className;
  return a;
}

function cpEmpty(title, detail) {
  const el = document.createElement('div');
  el.className = 'empty';
  el.append(text('strong', title), text('span', detail));
  return el;
}

function cpButton(label, onClick, className = 'small') {
  const button = text('button', label, className);
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

// The client page, in groups, because ten flat entries was a list rather
// than a structure and nobody could see which ones belonged together.
//
// Sections marked `soon` are drawn, quietly, with a pane that says what
// they will hold and which module builds them. Hiding them would make the
// page look finished, and a page that looks finished is the one nobody
// tells you is missing something.
const CLIENT_GROUPS = [
  {
    name: 'The client',
    sections: [
      { key: 'overview', name: 'Overview' },
      { key: 'users', name: 'Users' },
      { key: 'sites', name: 'Sites' },
    ],
  },
  {
    name: 'Account management',
    sections: [
      { key: 'plan', name: 'Plan' },
      // The plan says what we sold them. This says whether it happened.
      // Two different facts, so two different screens.
      { key: 'commitments', name: 'Service record' },
      { key: 'roadmap', name: 'Roadmap' },
      { key: 'initiatives', name: 'Initiatives', soon: {
        what: 'The approved work, in the order it is going to happen, with what it costs and when.',
        how: 'A recommendation that has been reviewed and agreed becomes one. The same row, moved along, rather than a copy that loses the author and the evidence.',
        when: 'Still to place. Designed in docs/STANDARDS.md.',
      } },
      { key: 'recommendations', name: 'Recommendations', soon: {
        what: 'What a technician thinks this client should do, raised where they noticed it.',
        how: 'A tech raises it, a TAM or a manager reviews it, and it becomes an initiative on the roadmap. Both see the same list, instead of a separate vCIO platform.',
        when: 'Still to place. Designed in docs/STANDARDS.md.',
      } },
      { key: 'issues', name: 'Issues', soon: {
        what: 'Something about this client that needs discussing and solving. Not a ticket.',
        how: 'A ticket is work somebody is doing. An issue is a thing nobody has decided what to do about yet, and it stays open until it is solved rather than until it is closed.',
        when: 'New on 23/11/2026, not yet placed in a module.',
      } },
    ],
  },
  {
    name: 'How we work',
    sections: [
      { key: 'documents', name: 'Documentation' },
      { key: 'standards', name: 'Standards' },
      { key: 'processes', name: 'Processes' },
    ],
  },
  {
    name: 'Infrastructure',
    sections: [
      { key: 'assets', name: 'Assets' },
      { key: 'networks', name: 'Networks' },
    ],
    // Everything between is the asset list filtered by type, and it is
    // the tenant's own. Not new tables: a domain, a backup and an
    // internet service are already asset types, so a section is a
    // question asked of the assets rather than a second place the same
    // thing can be recorded.
    //
    // This list used to be written here, which made the comment that sat
    // beside it false: it said the sections followed the type list so a
    // company that is not Lindentech would get its own, and they did
    // not. A type somebody added landed in Assets behind a chip and
    // nowhere else. See migration 062.
    dynamic: 'types',
    // Drawn after them, because it is a placeholder for a screen that
    // does not exist rather than a list of anything.
    after: [
      { key: 'racks', name: 'Rack diagrams', soon: {
        what: 'What is in the rack, in which U, and what it is plugged into.',
        how: 'Built here rather than drawn in Visio and forgotten, so it is beside the assets it describes and can be checked against them.',
        when: 'Module 1, after the asset fields are editable.',
      } },
    ],
  },
  {
    // Security is its own group rather than a line under Account
    // management, because "what are they protected by" is the question
    // somebody asks at 2am and in a QBR, and it is not a billing question.
    //
    // Glyn, 07/12/2026: "agh see how it is security security would it not
    // be better to have all view and then per area on LHS?" It was a
    // group called Security wrapping one link called Security. The
    // headings are the rail now, and "All" is the first of them: the
    // sections below are filled in from the tenant's own headings by
    // sectionsOf(), because they are data and this list is not.
    name: 'Security',
    dynamic: 'security',
    sections: [
      { key: 'security', name: 'All' },
    ],
  },
  {
    // The tenant's own, the same way Infrastructure is. Client
    // applications and SaaS applications are seeded sections rather than
    // a shape written down here.
    name: 'Applications',
    dynamic: 'types',
    sections: [],
  },
  {
    name: 'Lifecycle',
    sections: [
      { key: 'onboarding', name: 'Onboarding' },
      { key: 'offboarding', name: 'Offboarding', soon: {
        what: 'Everything documented about this client, exported for whoever takes over, and the list of what Lindentech has to undo.',
        how: 'Triggered, then approved. It is the largest deliberate data egress this product performs, so it is somebody\'s decision rather than a button.',
        when: 'Module 7.',
      } },
    ],
  },
  // Last, because it is about the record rather than about the client:
  // which outside systems know this client exists and what they are
  // joined to. Where you go when a field looks wrong and you need to
  // know which system to go and fix.
  {
    name: 'Integrations',
    sections: [
      { key: 'integrations', name: 'Connected systems' },
    ],
  },
];

// The sections built from the tenant's own asset types, grouped by the
// section each type is filed under.
//
// One read draws them: every type carries its section's key, name, group
// and order, so there is no second request and no moment where the menu
// is drawn from one list and the counts from another.
//
// A section with no types in it does not appear. That is deliberate: an
// empty section is a heading that promises a screen and then shows
// nothing, and the admin screen is where an empty one is visible and can
// be filled or removed.
function typeSections() {
  const byKey = new Map();
  for (const type of state.assetTypes ?? []) {
    if (!type.sectionKey) continue;
    if (!byKey.has(type.sectionKey)) {
      byKey.set(type.sectionKey, {
        key: type.sectionKey,
        name: type.sectionName ?? type.sectionKey,
        group: type.sectionGroup ?? 'Infrastructure',
        sort: type.sectionSort ?? 100,
        types: [],
      });
    }
    byKey.get(type.sectionKey).types.push(type.key);
  }
  return [...byKey.values()]
    .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
}

// Flat, for everything that just wants to look a section up. The dynamic
// security ones are not here: they are all the same section with a
// different part of it showing, and a lookup by key would find them
// seven times. The type sections ARE here, because each one is a
// different section and a lookup by key is exactly what they need.
function clientSections() {
  return [
    ...CLIENT_GROUPS.flatMap((group) => [...(group.sections ?? []), ...(group.after ?? [])]),
    ...typeSections(),
  ];
}

// What a group actually draws on the rail. Static for all but one: the
// Security headings are the tenant's data, so they are added here rather
// than written into the constant above, where they would be a guess
// about somebody else's shape.
function sectionsOf(group) {
  if (group.dynamic === 'types') {
    return [
      ...(group.sections ?? []),
      ...typeSections().filter((s) => s.group === group.name),
      ...(group.after ?? []),
    ];
  }
  if (group.dynamic !== 'security') return group.sections;
  const areas = state.securityAreas ?? [];
  if (!areas.length) return group.sections;
  return [
    ...group.sections,
    ...areas.map((area) => ({
      key: 'security', area: area.key, name: area.name, count: area.count,
    })),
  ];
}

// An asset belongs to a typed section when somebody has confirmed its
// VersionFour type. Halo's own type is never enough: an unmapped asset is
// shown in Assets with the vendor's word for it, and is deliberately not
// counted as a domain on the strength of a string nobody has agreed to.
function assetsOfTypes(assets, types) {
  const wanted = new Set(types);
  return (assets ?? []).filter((a) => a.typeKey && wanted.has(a.typeKey));
}

async function openClient(id, section = 'overview', detail = null) {
  let data;
  try {
    // The types before the client, because the menu is drawn from them
    // now. Without this the rail paints once without its sections and
    // again with them, and the counts below are taken from a list that
    // is not there yet.
    const [client] = await Promise.all([api(`/api/clients/${id}`), ensureAssetTypes()]);
    data = client;
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  state.client = {
    id,
    data,
    section,
    // Active sites. The inactive ones are not lost: the Sites section says
    // how many there are and offers to show them.
    counts: {
      assets: data.assets.length,
      sites: data.sites.filter((s) => s.status === 'active').length,
      // The typed sections are the same assets asked a narrower question,
      // so their counts are exact the moment the client loads. A nought
      // here is a real nought rather than a count nobody has taken.
      ...Object.fromEntries(
        clientSections().filter((s) => s.types)
          .map((s) => [s.key, assetsOfTypes(data.assets, s.types).length]),
      ),
      // How many systems this client is actually joined to. Not how many
      // exist, and not how many have credentials.
      integrations: data.integrations?.active ?? 0,
    },
    showInactiveSites: false,
    // Which site is open, when the address bar named one. A site of
    // another client's is not reachable this way: the server checks
    // every read, and an id that does not belong here 404s.
    site: section === 'sites' ? detail : null,
    // And which document. A runbook is the thing people send each
    // other links to, so it needs an address of its own.
    document: section === 'documents' ? detail : null,
    // And which Security heading, by its key.
    securityArea: section === 'security' ? detail : null,
  };
  // A filter belongs to the client it was set on. Carrying it to the next
  // one shows an empty table for a client that has plenty.
  state.clientAssets = { status: 'all', type: null, q: '' };
  // Before the rail is drawn, because the Security headings are part of
  // it. Cached after the first client, so this costs one request a
  // session rather than one a client.
  await ensureSecurityAreas();
  showView('client');
  drawClientHead();
  drawClientNav();
  showClientSection(section);
}

// The header is what stays true wherever you are on this client, so it
// carries the three facts somebody needs before they do anything: who
// looks after them, what they bought, and who owns the relationship.
//
// It used to carry the top level, the customer type and the Halo id run
// together with dots, which is four kinds of fact with no labels. Where a
// client came from and when it last synced are Overview's job: they are
// what you want when you are asking about the record, not about the
// client.
function drawClientHead() {
  const { client, plans } = state.client.data;
  $('cp-name').textContent = client.name;

  const facts = $('cp-facts-bar');
  facts.replaceChildren();
  const fact = (label, value, missing) => {
    const wrap = document.createElement('div');
    wrap.append(text('dt', label));
    const dd = text('dd', value ?? missing);
    if (!value) dd.className = 'none';
    wrap.append(dd);
    facts.append(wrap);
  };

  // A client can hold more than one plan. All of the current ones, because
  // showing the first and hiding the rest is how somebody quotes the wrong
  // entitlement.
  const current = (plans ?? []).filter((p) => !p.endedOn);
  fact('Plan', current.length ? current.map((p) => p.planName).join(' + ') : null,
    'not on a plan');
  fact('Team', client.teamName, 'nobody');
  fact('Account manager', client.accountManagerName, 'nobody');

  // Our own company is not in the client list, so "back to clients" is a
  // link to a screen it is not on, and the page otherwise looks like a
  // client we somehow have. The chip and the link both say what it is.
  $('cp-back').textContent = client.isSelf ? 'Back to overview' : 'Back to clients';

  const chips = $('cp-chips');
  chips.replaceChildren(statusChip(client.status));
  if (client.isSelf) chips.prepend(text('span', 'Our company', 'chip'));
  // One button per system this client is actually joined to. Not per
  // system that exists, and not per system with credentials: a way out
  // that goes nowhere is worse than no way out. The Integrations section
  // is where the ones that are not joined explain themselves.
  for (const row of state.client.data.integrations?.rows ?? []) {
    if (row.state === 'mapped' && row.url) {
      chips.append(psaButton(row.url, `Open in ${row.name}`));
    }
  }
}

// Which groups are open, remembered per browser the same way the theme
// is. Closed is the default: with the infrastructure and application
// sections the rail is twenty entries, and twenty entries is a list
// rather than a structure. The group holding the section you are on is
// always open, because a rail that hides where you are is worse than a
// long one.
const NAV_OPEN_KEY = 'v4.client.nav.open';

function openGroups() {
  if (state.clientNavOpen) return state.clientNavOpen;
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(NAV_OPEN_KEY) ?? 'null');
  } catch {
    saved = null;
  }
  // Everything closed until somebody opens something. Seven groups and
  // twenty one entries is a wall, and the one thing a rail must do is
  // let you see its shape at a glance.
  state.clientNavOpen = new Set(Array.isArray(saved) ? saved : []);
  return state.clientNavOpen;
}

function toggleGroup(name) {
  const open = openGroups();
  if (open.has(name)) open.delete(name);
  else open.add(name);
  try {
    localStorage.setItem(NAV_OPEN_KEY, JSON.stringify([...open]));
  } catch {
    // A browser refusing storage is not a reason to refuse the click.
  }
  drawClientNav();
}

function setAllGroups(openThem) {
  state.clientNavOpen = new Set(openThem ? CLIENT_GROUPS.map((g) => g.name) : []);
  try {
    localStorage.setItem(NAV_OPEN_KEY, JSON.stringify([...state.clientNavOpen]));
  } catch {
    // A browser refusing storage is not a reason to refuse the click.
  }
  drawClientNav();
}

function drawClientNav() {
  const nav = $('cp-nav');
  nav.replaceChildren();
  const open = openGroups();

  // One control, because two buttons for opposite states means one of
  // them is always the wrong one to press. It says what it will do.
  const allOpen = CLIENT_GROUPS.every((g) => open.has(g.name));
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'nav-all';
  toggle.textContent = allOpen ? 'Collapse all' : 'Expand all';
  toggle.addEventListener('click', () => setAllGroups(!allOpen));
  nav.append(toggle);

  for (const group of CLIENT_GROUPS) {
    const drawn = sectionsOf(group);
    const here = drawn.some((s) => s.key === state.client.section);
    // A group can be closed even when you are inside it. Forcing it open
    // would make the one control somebody is most likely to press do
    // nothing, so it closes and says "here" instead.
    const expanded = open.has(group.name);

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'nav-group';
    head.setAttribute('aria-expanded', String(expanded));
    head.append(text('span', group.name));
    const right = document.createElement('span');
    // A closed group that holds the current section says so, so closing
    // one never loses where you are.
    if (here && !expanded) right.append(text('span', 'here', 'here'));
    right.append(text('span', '▾', 'chev'));
    head.append(right);
    head.addEventListener('click', () => toggleGroup(group.name));
    nav.append(head);

    if (!expanded) continue;

    for (const section of drawn) {
      const link = document.createElement('a');
      // Which part of a section is showing counts as where you are, or
      // every Security heading would be marked current at once.
      const part = section.area ?? null;
      const current = section.key === state.client.section
        && part === (section.key === 'security' ? (state.client.securityArea ?? null) : part);
      link.setAttribute('aria-current', String(current));
      if (section.soon) link.classList.add('is-soon');
      if (section.area) link.classList.add('is-part');
      link.append(text('span', section.name));
      // A count that has not been established yet is simply absent. Drawing
      // a nought for something nobody has loaded is a claim, not a count.
      const n = section.count ?? state.client.counts[section.key];
      if (section.soon) link.append(text('span', 'soon', 'n'));
      else if (n !== undefined) link.append(text('span', String(n), 'n'));
      openable(link, routeHref('clients', state.client.id, section.key, section.area), () => {
        // Sites on the rail means the list of them, even when one is
        // open. The open site is reached by its own route or by
        // clicking it, not by the rail quietly remembering.
        if (section.key === 'sites') state.client.site = null;
        if (section.key === 'security') state.client.securityArea = section.area ?? null;
        showClientSection(section.key);
      });
      nav.append(link);
    }
  }
}

// A section that is not built says what it will be, how it will work and
// which module builds it. An empty screen that says nothing teaches
// nobody anything, and this page is also where the plan is visible.
function renderSoon(pane, section) {
  const card = cpCard(section.name);
  card.append(text('p', section.soon.what, 'lede'));
  card.append(text('p', section.soon.how, 'muted'));
  const note = document.createElement('div');
  note.className = 'notice';
  note.textContent = `Not built yet. ${section.soon.when}`;
  card.append(note);
  pane.append(card);
}

async function showClientSection(key) {
  state.client.section = key;
  // Any section but an open document means the rail is wanted again.
  readingWidth(false);
  // Leaving Sites closes whichever site was open. Coming back to Sites
  // from the rail means the list, which is what the word on the rail
  // says: a site is reopened by its route, not by remembering.
  if (key !== 'sites') state.client.site = null;
  if (key !== 'documents') state.client.document = null;
  if (key !== 'security') state.client.securityArea = null;
  // The open site, or the open document, is part of where you are, so
  // it goes in the address bar: a refresh comes back to it, and a link
  // to it opens it.
  setRoute('clients', state.client.data?.client?.id, key,
    (key === 'sites' && state.client.site)
    || (key === 'documents' && state.client.document)
    // Which heading, so a link to one opens it and a refresh stays on it.
    || (key === 'security' && state.client.securityArea)
    || null);
  drawClientNav();
  const pane = $('cp-pane');
  pane.replaceChildren();
  // The overview is short cards that read better side by side. Every other
  // section is one thing at a time.
  pane.classList.toggle('is-overview', key === 'overview');
  const { data } = state.client;

  const section = clientSections().find((s) => s.key === key);
  if (section?.soon) return renderSoon(pane, section);
  if (section?.types) return renderTypedAssets(pane, data, section);

  switch (key) {
    case 'overview': return renderClientOverview(pane, data);
    case 'users': return renderClientContacts(pane, data);
    case 'plan': return openClientPlan(data.client.id, pane);
    case 'commitments': return renderClientCommitments(pane, data);
    case 'standards': return openClientAlignment(data.client.id, pane);
    case 'documents': return state.client.document
      ? openDocument(state.client.document, {
        back: () => { state.client.document = null; return refreshClientSection(); },
      })
      : renderClientDocuments(pane);
    case 'networks': return renderClientNetworks(pane);
    case 'processes': return renderClientProcesses(pane, data);
    case 'assets': return renderClientAssets(pane, data);
    case 'security': return openClientSecurity(data.client.id, pane, state.client.securityArea);
    case 'sites': return renderClientSites(pane, data);
    case 'onboarding': return renderClientOnboarding(pane, data);
    case 'roadmap': return renderClientRoadmap(pane, data);
    case 'integrations': return renderClientIntegrations(pane, data);
    default: return undefined;
  }
}

function refreshClientSection() {
  return showClientSection(state.client.section);
}

$('cp-back').addEventListener('click', () => {
  showView(state.client.data?.client?.isSelf ? 'overview' : 'clients');
});

// --- the service record: are we actually doing it ---------------------------
//
// The plan screen answers "what did we sell them". This one answers
// "and did we do it", which is a different fact and so is a different
// screen. They are deliberately never merged into one tick.
//
// Three rules the drawing has to keep, from docs/SERVICE_ASSURANCE.md:
//
//   Nothing recorded is not a failure. It is a thing we cannot prove, and
//   it is where every row starts on day one.
//
//   How we know is as important as whether. Measured, evidenced and
//   asserted are counted apart and never added together, so there is no
//   score and no percentage anywhere on this screen.
//
//   The screen says what it cannot see. An inclusion with no period on it
//   cannot be in date or out of it, so it is named as out of reach rather
//   than quietly left off.

const COMMITMENT_STATE_KIND = {
  done: 'ok',
  due: '',
  overdue: 'bad',
  unknown: 'warn',
};

const COMMITMENT_STATE_WORD = {
  done: 'in date',
  due: 'due this period',
  overdue: 'overdue',
  unknown: 'nothing recorded',
};

const GRADE_MEANING = {
  measured: 'A connector read this from the system that knows.',
  evidenced: 'A person did it and left a ticket, document or link.',
  asserted: 'Somebody said it happened. There is nothing attached.',
};

async function renderClientCommitments(pane, data) {
  const clientId = data.client.id;
  let sheet;
  try {
    sheet = await api(`/api/plans/clients/${clientId}/commitments`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const head = cpCard('What their plan commits us to');
  head.append(text('p',
    'The plan says what this client is owed. This says whether it has happened, and how we know. A row with nothing recorded is one we cannot prove, which is not the same as one we failed.',
    'muted'));

  if (!sheet.onPlan) {
    head.append(cpEmpty('Not on a plan',
      'Nobody has recorded a plan for this client, so there is nothing here that we have committed to on a schedule.'));
    pane.append(head);
    return;
  }

  if (!sheet.rows.length) {
    head.append(cpEmpty('Nothing on a schedule yet',
      `This client's plan has ${sheet.withoutCadence} inclusions, and none of them carries a period. An inclusion only appears here once somebody has said how often it happens, on the plan matrix.`));
    pane.append(head);
    return;
  }

  // Four counts, kept apart. Never a total and never a percentage: a
  // single number over measured, evidenced and asserted is exactly the
  // claim this product exists not to make.
  const grades = document.createElement('div');
  grades.className = 'stat-row';
  grades.append(
    stat(sheet.grades.measured, 'measured', sheet.grades.measured ? 'ok' : ''),
    stat(sheet.grades.evidenced, 'evidenced', sheet.grades.evidenced ? 'ok' : ''),
    stat(sheet.grades.asserted, 'asserted', sheet.grades.asserted ? 'warn' : ''),
    stat(sheet.grades.nothingRecorded, 'nothing recorded',
      sheet.grades.nothingRecorded ? 'bad' : ''),
  );
  head.append(grades);
  head.append(text('p',
    'These four are never added together. A tick somebody typed and a number a connector read are not the same evidence, so they are not the same count.',
    'muted small'));

  if (sheet.withoutCadence) {
    head.append(text('p',
      `${sheet.withoutCadence} other inclusions on this plan carry no period, so this screen cannot say anything about them. Set how often on the plan matrix and they appear here.`,
      'muted small'));
  }
  pane.append(head);

  const card = cpCard(null);
  const table = document.createElement('table');
  table.className = 'banded';
  const head2 = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of ['Commitment', 'How often', 'Where it stands', 'Last recorded', 'How we know', '']) {
    hr.append(text('th', h));
  }
  head2.append(hr);
  table.append(head2);

  const body = document.createElement('tbody');
  for (const row of sheet.rows) body.append(commitmentRow(row, clientId));
  table.append(body);
  card.append(table);
  pane.append(card);
}

function commitmentRow(row, clientId) {
  const tr = document.createElement('tr');

  const name = document.createElement('th');
  const open = text('button', row.name);
  open.type = 'button';
  open.className = 'row-open';
  open.addEventListener('click', () => openInclusion(row.featureId));
  name.append(open);
  if (row.fromPlanName) name.append(text('div', row.fromPlanName, 'muted'));
  tr.append(name);

  tr.append(text('td', row.cadenceName));

  const where = document.createElement('td');
  where.append(text('span', COMMITMENT_STATE_WORD[row.state] ?? row.state,
    `chip ${COMMITMENT_STATE_KIND[row.state] ?? ''}`.trim()));
  // Overdue is only meaningful if the screen says since when, and how much
  // grace it allowed before saying so.
  if (row.state === 'overdue' && row.missed) {
    where.append(text('div', `${row.missed.start} to ${row.missed.end} had none`, 'muted'));
  } else if (row.state === 'due' && row.period) {
    where.append(text('div', `this period ends ${row.period.end}`, 'muted'));
  } else if (row.state === 'unknown') {
    where.append(text('div', 'never, as far as this knows', 'muted'));
  }
  tr.append(where);

  const last = document.createElement('td');
  if (row.last) {
    last.append(text('span', `${row.last.periodStart} to ${row.last.periodEnd}`, 'mono'));
    if (row.last.confirmedByName) {
      last.append(text('div', row.last.confirmedByName, 'muted'));
    }
    // Not synced is not up to date: a connector reading says when it read.
    if (row.last.fetchedAt) {
      last.append(text('div', `read ${when(row.last.fetchedAt)}`, 'muted'));
    }
  } else {
    last.append(text('span', 'nothing', 'muted'));
  }
  tr.append(last);

  const how = document.createElement('td');
  if (row.last?.grade) {
    const chip = text('span', row.last.grade, `chip ${row.last.grade === 'asserted' ? 'warn' : 'ok'}`);
    chip.title = GRADE_MEANING[row.last.grade] ?? '';
    how.append(chip);
    const artefact = row.last.ticketRef
      ? text('div', row.last.ticketRef, 'mono')
      : (row.last.linkUrl ? outLink(row.last.linkUrl, 'the evidence') : null);
    if (artefact) how.append(artefact);
    if (row.last.note) how.append(text('div', row.last.note, 'muted'));
  } else {
    how.append(text('span', 'nothing recorded', 'muted'));
  }
  tr.append(how);

  const act = document.createElement('td');
  act.append(cpButton('Record', () => recordCommitment(clientId, row)));
  // A record made by mistake has to be removable, or the honest thing to
  // do with a wrong tick is leave it there. The row goes soft deleted, so
  // the audit log still knows it happened.
  if (row.last) {
    act.append(cpButton('Undo last', async () => {
      if (!window.confirm(
        `Take back the record for ${row.last.periodStart} to ${row.last.periodEnd}? The period goes back to having nothing recorded against it.`,
      )) return;
      try {
        await api(`/api/plans/clients/${clientId}/commitments/${row.last.id}`, { method: 'DELETE' });
        toast('Taken back', 'ok');
        refreshClientSection();
      } catch (err) {
        toast(err.message, 'bad');
      }
    }, 'small quiet'));
  }
  tr.append(act);

  return tr;
}

// Confirming costs one click where there is nothing to attach, and the
// record says plainly that is what happened. Making somebody justify a
// tick is how the tick stops happening; letting a bare tick look like
// evidence is how the whole screen stops meaning anything.
function recordCommitment(clientId, row) {
  const body = document.createElement('div');
  body.className = 'form';

  body.append(text('p',
    `Recording ${row.cadenceName.toLowerCase()} for the period ending ${row.period?.end ?? 'now'}. The period is worked out here rather than chosen, so something done late still counts against the period it was owed in.`,
    'muted'));

  const gradeWrap = document.createElement('label');
  gradeWrap.append(text('span', 'How do we know'));
  const grade = document.createElement('select');
  for (const [value, label] of [
    ['evidenced', 'Evidenced: there is a ticket, document or link'],
    ['asserted', 'Asserted: I did this, there is nothing to attach'],
    ['measured', 'Measured: a system reported a value'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    grade.append(option);
  }
  gradeWrap.append(grade);
  body.append(gradeWrap);

  const fields = {};
  for (const [key, label, placeholder] of [
    ['ticketRef', 'Ticket', '14233'],
    ['linkUrl', 'Link', 'https://'],
    ['value', 'Value, for a measured one', '98'],
    ['unit', 'What it counts', 'per cent of devices'],
    ['note', 'Note', ''],
  ]) {
    const wrap = document.createElement('label');
    wrap.append(text('span', label));
    const input = document.createElement('input');
    input.placeholder = placeholder;
    wrap.append(input);
    fields[key] = input;
    body.append(wrap);
  }

  const warn = text('p', '', 'muted small');
  body.append(warn);
  const sayGrade = () => {
    warn.textContent = GRADE_MEANING[grade.value] ?? '';
  };
  grade.addEventListener('change', sayGrade);
  sayGrade();

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Record it');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    try {
      await api(`/api/plans/clients/${clientId}/commitments/${row.featureId}`, {
        method: 'POST',
        body: {
          cadence: row.cadence,
          grade: grade.value,
          ticketRef: fields.ticketRef.value.trim() || null,
          linkUrl: fields.linkUrl.value.trim() || null,
          value: fields.value.value.trim() || null,
          unit: fields.unit.value.trim() || null,
          note: fields.note.value.trim() || null,
        },
      });
      closeModal();
      toast('Recorded', 'ok');
      refreshClientSection();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);

  openModal(row.name, body);
}

// --- overview ---------------------------------------------------------------

async function renderClientOverview(pane, data) {
  const { client } = data;

  const who = cpCard('Who looks after them');
  who.append(cpFacts([
    ['Team', client.teamName ?? 'nobody', client.teamName ? '' : 'muted'],
    ['Account manager', client.accountManagerName ?? 'nobody',
      client.accountManagerName ? '' : 'muted'],
    ['Technical Account Manager', client.tamName ?? 'nobody',
      client.tamName ? '' : 'muted'],
  ]));
  if (can('clients:edit')) {
    const actions = document.createElement('div');
    actions.className = 'toolbar';
    actions.append(cpButton('Change', () => editClientOwnership(
      client, () => openClient(client.id, 'overview'),
    )));
    who.append(actions);
  }
  pane.append(who);

  const from = cpCard('Where this client came from');
  from.append(cpFacts([
    ['Halo', client.haloUrl ? outLink(client.haloUrl, `Halo ${client.haloId}`) : (client.haloId ? String(client.haloId) : 'not linked'), client.haloId ? 'mono' : 'mono muted'],
    ['Top level', client.topLevelName ?? 'none recorded'],
    ['Customer type', client.customerTypeName ?? 'none recorded'],
    ['Accounts id', client.accountsId ?? 'none recorded', 'mono'],
    ['Last synced', when(client.lastSyncedAt) ?? 'never synced',
      client.lastSyncedAt ? 'when' : 'when muted'],
  ]));

  // The question this card raises and could not answer. "Halo: not
  // linked" is exactly where somebody looks to ask who this client is
  // in Halo, and the only way to say so was a rail group that is shut
  // by default and sits last of seven. Glyn, 26/11/2026: "i cannot see
  // anything." He was looking in the right place; the control was in
  // the wrong one. It is in both now, because Connected systems is
  // still where somebody goes to ask about every system at once.
  // And when there is no button, the card says why there is no button.
  //
  // Glyn, twice, on a deployed build: "i still dont see anything." A
  // control that is simply absent is the one failure this product is
  // meant not to have, because absent and not-allowed and not-possible
  // look identical and only one of them is anybody's job. Hiding is
  // not access control either way: the server decides, and the screen
  // says which answer it gave.
  const halo = (data.integrations?.rows ?? []).find((row) => row.provider === 'halo');
  const admin = can('clients:setup');
  if (!halo) {
    from.append(text('p',
      'This screen could not work out whether Halo is connected, so it is not offering to join this client to anything.',
      'muted'));
  } else if (!admin) {
    from.append(text('p',
      `Which Halo client this is can only be changed by an administrator. You are signed in as ${state.user?.name ?? 'a member'}.`,
      'muted'));
  } else if (!halo.linkable) {
    from.append(text('p',
      'Nobody has given VersionFour credentials for Halo, so there is nothing to search and nothing to join this client to. Admin, Integrations, HaloPSA is where that starts.',
      'muted'));
  }

  if (halo?.linkable && admin) {
    const actions = document.createElement('div');
    actions.className = 'toolbar';
    const label = client.isSelf
      ? (client.haloId ? 'Change which Halo client is us' : 'Choose the Halo client')
      : (client.haloId ? 'Change the Halo client' : 'Join this client to Halo');
    actions.append(cpButton(label, () => openHaloLinkPicker(client, client.haloId)));
    if (client.haloId) {
      actions.append(cpButton('Unlink', () => unlinkFromHalo(client), 'small danger'));
    }
    from.append(actions);
  }

  pane.append(from);

  // What is documented, and what is not. The second half is the point: an
  // empty section here is a job, and it is invisible unless somebody counts.
  const stock = cpCard('What is documented');
  const stats = document.createElement('div');
  stats.className = 'stat-row';
  stock.append(stats);
  stock.append(text('p', 'Loading.', 'muted'));
  pane.append(stock);

  let documents = null;
  let networks = null;
  try {
    [documents, networks] = await Promise.all([
      api(`/api/documents/clients/${client.id}`),
      api(`/api/networks/clients/${client.id}`),
    ]);
  } catch (err) {
    stock.lastChild.textContent = err.message;
    return;
  }

  state.client.counts.documents = documents.documents.length;
  state.client.counts.networks = networks.networks.length;
  drawClientNav();

  stats.append(
    stat(data.sites.length, data.sites.length === 1 ? 'site' : 'sites'),
    stat(data.assets.length, 'assets'),
    stat(documents.coverage.total, 'documents'),
    stat(networks.coverage.total, 'networks'),
  );
  if (documents.coverage.empty) {
    stats.append(stat(documents.coverage.empty, 'with nothing written', 'warn'));
  }
  if (documents.coverage.overdue) {
    stats.append(stat(documents.coverage.overdue, 'overdue a review', 'bad'));
  }
  if (networks.conflicts.length) {
    stats.append(stat(networks.conflicts.length, 'network conflicts', 'bad'));
  }

  const note = stock.lastChild;
  const gaps = [];
  if (documents.coverage.total === 0) gaps.push('no documentation');
  if (networks.coverage.total === 0) gaps.push('no network information');
  if (data.assets.length === 0) gaps.push('no assets');
  const listed = gaps.length > 1
    ? `${gaps.slice(0, -1).join(', ')} and ${gaps[gaps.length - 1]}`
    : gaps[0];
  note.textContent = gaps.length
    // The distinction this whole product turns on, said out loud.
    ? `This client has ${listed} recorded. That is what has not been written down, not a statement about the client.`
    : 'Every section has something in it. Whether it is current is a different question, and each section says.';
}

// --- documents ---------------------------------------------------------------

function documentChips(document_) {
  const chips = [];
  // The kind as a person reads it. "how-to" is the key, not the word.
  chips.push(text('span', kindName(document_.kind), 'chip'));
  if (document_.status !== 'current') {
    chips.push(text('span', document_.status, 'chip warn'));
  }
  const state_ = document_.state;
  if (state_) {
    if (!state_.content.explained) {
      chips.push(text('span', 'nothing written', 'chip warn'));
    }
    if (state_.review.state === 'overdue') {
      chips.push(text('span', state_.review.label, 'chip bad'));
    }
    if (state_.origin.stale) chips.push(text('span', 'gone stale', 'chip bad'));
  }
  return chips;
}

// --- finding a document, on every screen that lists them --------------------
//
// Glyn, 03/12/2026: "a client might have 10 documents or might have a
// 100. Same with our global documentation catalogue. We need to have
// easy to search and view structure based on folder or groups etc."
//
// One component for a client's own documents, for the ones that apply
// everywhere, and for the Knowledge catalogue, so there is one way of
// finding a document rather than three that drift apart.
//
// The chrome appears when it earns its place. Under nine documents the
// whole list is already on the screen and a search box over it is
// furniture. Past twenty-five the groups start closed, because
// fourteen headings with counts beside them is a contents page and
// fourteen open lists is a scroll. The filters past the domain only
// come out when there is enough to need them.
//
// The rules themselves are in finding.js, pure and tested.

const FINDER_CHROME_FROM = 9;
const FINDER_OPEN_TO = 25;
const FINDER_MORE_FROM = 26;

state.finders = {};

// Table or groups, remembered across reloads and across screens.
//
// One setting for the whole application rather than one per client.
// Somebody who reads documentation as a table reads it as a table
// everywhere, and a preference that has to be set again on the next
// client is a preference nobody sets.
const FINDER_VIEW_KEY = 'v4.documents.view';

function finderView() {
  if (state.finderView) return state.finderView;
  let saved = null;
  try {
    saved = localStorage.getItem(FINDER_VIEW_KEY);
  } catch {
    saved = null;
  }
  // Groups first for somebody who has never chosen. A new person needs
  // to see the shape of the documentation before they can ask it a
  // question, and fourteen domains with counts is that shape.
  state.finderView = saved === 'table' || saved === 'groups' ? saved : 'groups';
  return state.finderView;
}

function setFinderView(view) {
  state.finderView = view;
  try {
    localStorage.setItem(FINDER_VIEW_KEY, view);
  } catch {
    // A browser refusing storage is not a reason to refuse the click.
  }
}

function finderState(key) {
  if (!state.finders[key]) {
    state.finders[key] = {
      // A list each, because every one of these is now a menu you
      // can tick more than one box in. Empty is no filter.
      q: '', domainId: [], kind: [], tag: [], flag: [], siteId: [], systemId: [],
      // Which column the table is sorted by. Per list rather than
      // global: sorting a client's documentation by site is a useful
      // thing to do and a meaningless one in Knowledge.
      sort: 'updated',
      dir: 'desc',
      // Which groups this person has opened and closed by hand. Two
      // sets rather than one, because "I opened this" and "I closed
      // this" both have to outrank the default without either one
      // meaning the other.
      opened: new Set(),
      closed: new Set(),
    };
  }
  return state.finders[key];
}

// Whether a list this long gets the search box and the chips, asked by
// the screens around it so nothing draws the same numbers twice.
function finderShowsChrome(n) {
  return n >= FINDER_CHROME_FROM;
}

const FINDER_FIELDS = ['domainId', 'kind', 'tag', 'flag', 'siteId', 'systemId'];

function finderFiltering(mine) {
  if (mine.q.trim()) return true;
  return FINDER_FIELDS.some((field) => (mine[field] ?? []).length > 0);
}

// One filter, as a button that opens a list of tick boxes.
//
// Glyn, 07/12/2026: "I dont like the fill filters as it is quite
// noisy and lots of choices. Perhaps better to have a drop down
// filter where you can select multiple filter options?"
//
// The chips said every answer at once: four rows of them above a
// client with two hundred documents, and most of them never clicked.
// A closed menu says the name of the question and what you have
// answered, which is the only part worth permanent room on the page.
//
// Ticking a box filters immediately and leaves the menu open, because
// the reason to have a menu at all is picking more than one thing.

let filterMenusWired = false;

function closeFilterMenu(menu) {
  menu.classList.remove('open');
  const trigger = menu.querySelector('.filter-trigger');
  const panel = menu.querySelector('.filter-panel');
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
  if (panel) panel.hidden = true;
}

// One listener for the whole application rather than one per menu.
// Menus are built and thrown away on every screen, and a listener
// added per menu is a listener left behind per menu.
function wireFilterMenus() {
  if (filterMenusWired) return;
  filterMenusWired = true;
  document.addEventListener('click', (event) => {
    for (const menu of document.querySelectorAll('.filter-menu.open')) {
      if (!menu.contains(event.target)) closeFilterMenu(menu);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const menu of document.querySelectorAll('.filter-menu.open')) {
      closeFilterMenu(menu);
      menu.querySelector('.filter-trigger')?.focus();
    }
  });
}

// Long enough that reading the list is the slow part, so the list
// gets a box to narrow itself. Tags are the one that reaches it.
const FILTER_SEARCH_FROM = 12;

function filterMenu({ label, options, selected, onChange }) {
  wireFilterMenus();

  const el = document.createElement('div');
  el.className = 'filter-menu';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'filter-trigger clickable';
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-haspopup', 'true');
  const says = text('span', label, 'filter-says');
  trigger.append(says);
  el.append(trigger);

  const panel = document.createElement('div');
  panel.className = 'filter-panel';
  panel.hidden = true;
  el.append(panel);

  let narrow = '';
  const boxes = [];

  if (options.length >= FILTER_SEARCH_FROM) {
    const find = document.createElement('input');
    find.type = 'search';
    find.className = 'filter-find';
    find.placeholder = `Narrow these ${options.length}`;
    find.addEventListener('input', () => {
      narrow = find.value.trim().toLowerCase();
      paint();
    });
    // The menu closes on a click outside itself, and a click in its
    // own search box is not outside itself.
    find.addEventListener('click', (event) => event.stopPropagation());
    panel.append(find);
  }

  const list = document.createElement('div');
  list.className = 'filter-list';
  panel.append(list);

  for (const option of options) {
    const row = document.createElement('label');
    row.className = 'filter-option';

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = option.value;
    box.addEventListener('change', () => {
      const now = (selected() ?? []).filter((v) => v !== option.value);
      if (box.checked) now.push(option.value);
      onChange(now);
    });

    row.append(box);
    row.append(text('span', option.name, 'filter-name'));
    if (option.count !== null && option.count !== undefined) {
      row.append(text('span', String(option.count), 'n'));
    }
    boxes.push({ option, row, box });
    list.append(row);
  }

  const none = document.createElement('button');
  none.type = 'button';
  none.className = 'filter-none clickable';
  none.textContent = 'Clear this one';
  none.addEventListener('click', () => onChange([]));
  panel.append(none);

  // Everything the menu shows about itself, redrawn from the state
  // rather than tracked alongside it, so a Clear somewhere else on
  // the bar cannot leave a tick behind.
  function paint() {
    const on = selected() ?? [];
    for (const { option, row, box } of boxes) {
      box.checked = on.includes(option.value);
      row.hidden = Boolean(narrow) && !String(option.name).toLowerCase().includes(narrow);
    }
    none.hidden = on.length === 0;
    el.classList.toggle('chosen', on.length > 0);
    trigger.classList.toggle('on', on.length > 0);
    if (on.length === 0) says.textContent = label;
    else if (on.length === 1) {
      const only = boxes.find((b) => b.option.value === on[0]);
      says.textContent = `${label}: ${only ? only.option.name : on[0]}`;
    } else says.textContent = `${label}: ${on.length} chosen`;
  }

  // A panel hangs off the left of its own button, and the buttons
  // wrap, so the last one on a narrow screen opens off the side of
  // the page. Left as it was, that widens the document and gives the
  // whole screen a horizontal scrollbar: measured doing exactly that
  // at 375px wide. Measured after it is shown rather than guessed
  // from the button's position, because the panel's width depends on
  // the longest answer in it.
  function keepOnScreen() {
    panel.style.left = '0';
    panel.style.right = 'auto';
    const room = document.documentElement.clientWidth;
    const box = panel.getBoundingClientRect();
    if (box.right <= room - 8) return;
    panel.style.left = 'auto';
    panel.style.right = '0';
    // Still over the edge means the panel is wider than the screen,
    // not merely in the wrong place. Pin it to the viewport.
    const moved = panel.getBoundingClientRect();
    if (moved.left >= 8) return;
    panel.style.right = `${Math.round(moved.right - room + 8)}px`;
  }

  trigger.addEventListener('click', () => {
    const opening = !el.classList.contains('open');
    for (const other of document.querySelectorAll('.filter-menu.open')) {
      if (other !== el) closeFilterMenu(other);
    }
    el.classList.toggle('open', opening);
    panel.hidden = !opening;
    trigger.setAttribute('aria-expanded', opening ? 'true' : 'false');
    if (opening) {
      keepOnScreen();
      panel.querySelector('.filter-find')?.focus();
    }
  });

  paint();
  return { el, sync: paint };
}

// A chip that turns a count into a way in.
function finderChip(label, n, on, onPick, className = 'tag') {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = `${className} clickable${on ? ' on' : ''}`;
  chip.append(text('span', label));
  if (n !== null) chip.append(text('span', String(n), 'n'));
  chip.setAttribute('aria-pressed', on ? 'true' : 'false');
  chip.addEventListener('click', onPick);
  return chip;
}

// Why this row is in the list, when the reason is not already on it.
// A result with no visible reason for being there is a result nobody
// trusts, and the words either side are usually the answer somebody
// was actually looking for.
// `shown` is what the row already displays, so saying the words were
// found there would be telling somebody what is in front of them. A
// document list shows the purpose under the title; a search result
// does not, so the two screens pass different lists.
function finderHitLine(hit, shown = ['the title', 'the purpose']) {
  if (!hit || shown.includes(hit.where)) return null;
  const line = document.createElement('div');
  line.className = 'doc-hit';
  line.append(text('span', `Found in ${hit.where}`, 'doc-hit-where'));
  if (hit.extract) {
    const quote = document.createElement('span');
    quote.className = 'doc-hit-quote';
    quote.append(
      text('span', hit.extract.before),
      text('mark', hit.extract.match),
      text('span', hit.extract.after),
    );
    line.append(quote);
  }
  return line;
}

// --- the table -------------------------------------------------------------
//
// Seven columns, each of them a question somebody actually asks:
// which one, what shape is it, where does it belong, which site, is it
// finished, is it stale, who touched it last. A heading you can click
// is the promise that the column means something.
//
// The flags stay as chips on the title rather than becoming columns of
// their own. "Nothing written" and "overdue" are not properties you
// scan down a column for, they are warnings that have to be next to
// the name of the thing they are about.

// A cell that says nothing is a cell nobody can read. Absent is not
// empty, so the word goes in rather than the space being left.
function docCell(value, className = '') {
  const td = document.createElement('td');
  if (className) td.className = className;
  if (value === null || value === undefined || value === '') {
    td.append(text('span', 'none', 'quiet'));
  } else if (typeof value === 'string') {
    td.append(document.createTextNode(value));
  } else {
    td.append(value);
  }
  return td;
}

function reviewCell(document_) {
  const td = document.createElement('td');
  td.className = 'doc-t-review';
  if (!document_.reviewDue) {
    // Not "never", and not blank. Nobody said when this should be
    // read again, which is a different fact from it never needing to
    // be, and the table sorts it last for the same reason.
    td.append(text('span', 'no date', 'quiet'));
    return td;
  }
  const state_ = document_.state?.review;
  const overdue = state_?.state === 'overdue';
  td.append(text('span', String(document_.reviewDue).slice(0, 10), overdue ? 'bad' : ''));
  return td;
}

// A column where every row says the same thing is not a column, it
// is a word repeated two hundred times. Knowledge is the case that
// made this worth doing: a universal document is about no client, so
// "Whole client" ran down the whole table saying nothing.
function columnsFor(tally) {
  const drop = new Set();
  if (tally.sites.length <= 1) drop.add('site');
  if (tally.domains.length <= 1) drop.add('domain');
  if (tally.kinds.length <= 1) drop.add('kind');
  return SORTS.filter((column) => !drop.has(column.key));
}

function documentTable(rows, mine, redraw, linkTo, columns) {
  const shown = new Set(columns.map((c) => c.key));
  const table = document.createElement('table');
  table.className = 'doc-table';

  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const column of columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    const on = mine.sort === column.key;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `doc-t-sort${on ? ' on' : ''}`;
    button.append(text('span', column.name));
    // The arrow only on the column doing the sorting. An arrow on
    // every heading is seven claims about the order, six of them
    // false.
    if (on) button.append(text('span', mine.dir === 'asc' ? '↑' : '↓', 'doc-t-dir'));
    button.setAttribute('aria-sort', on ? (mine.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    button.addEventListener('click', () => {
      // Clicking the column already sorting turns it round. Clicking a
      // new one starts at whichever end of it is interesting: titles
      // from A, dates from the most recent.
      if (mine.sort === column.key) mine.dir = mine.dir === 'asc' ? 'desc' : 'asc';
      else { mine.sort = column.key; mine.dir = defaultDirection(column.key); }
      redraw();
    });
    th.append(button);
    headRow.append(th);
  }
  head.append(headRow);
  table.append(head);

  const body = document.createElement('tbody');
  for (const row of rows) {
    const doc = row.document;
    const tr = document.createElement('tr');
    tr.className = 'doc-t-row';
    if (doc.status === 'draft') tr.classList.add('is-draft');
    if (doc.insteadOfId) tr.classList.add('is-exception');

    // The title is the link. The whole row is clickable too, but the
    // anchor is what makes middle click and "open in new tab" work,
    // and a table where only some rows can be opened that way would
    // be worse than one where none can.
    const titleCell = document.createElement('td');
    titleCell.className = 'doc-t-title';
    const link = document.createElement('a');
    const to = linkTo(doc);
    link.href = to.href;
    link.append(text('span', doc.title, 'doc-t-name'));
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      to.open();
    });
    titleCell.append(link);

    const marks = document.createElement('span');
    marks.className = 'doc-t-marks';
    if (doc.insteadOfId) marks.append(text('span', 'instead of the usual way', 'chip'));
    if (!doc.state?.content?.explained) marks.append(text('span', 'nothing written', 'chip warn'));
    if (doc.state?.origin?.stale) marks.append(text('span', 'gone stale', 'chip bad'));
    if (marks.children.length) titleCell.append(marks);

    // Why this row is in the list, when a search put it there and the
    // reason is not the title.
    const why = finderHitLine(row.hit, ['the title']);
    if (why) titleCell.append(why);

    tr.append(titleCell);
    if (shown.has('kind')) tr.append(docCell(kindName(doc.kind), 'doc-t-kind'));
    if (shown.has('domain')) tr.append(docCell(doc.domainName ?? null, 'doc-t-domain'));
    // No site is not a missing value: the document is about the whole
    // client, which is a larger claim than being about one building.
    if (shown.has('site')) {
      tr.append(docCell(doc.siteId ? (doc.siteName ?? 'Unknown site') : 'Whole client', 'doc-t-site'));
    }
    tr.append(docCell(doc.status, 'doc-t-status'));
    tr.append(reviewCell(doc));
    tr.append(docCell(when(doc.updatedAt) ?? null, 'doc-t-updated'));
    body.append(tr);
  }
  table.append(body);
  return table;
}

// --- the grid of domains ----------------------------------------------------
//
// What is here, before which one. A tile per domain with its count and
// what is wrong inside it, and clicking one files you into the table
// already filtered to it. The counts are the whole point: a tile that
// says only "Network" is a folder, and a tile that says "Network, 14
// documents, 6 overdue" is a decision.
function domainGrid(tally, onPick) {
  const grid = document.createElement('div');
  grid.className = 'doc-grid';

  for (const domain of tally.domains) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'doc-tile clickable';
    if (domain.domainId === 'none') tile.classList.add('is-unfiled');
    tile.append(text('span', domain.name, 'doc-tile-name'));
    tile.append(text('span',
      `${domain.count} document${domain.count === 1 ? '' : 's'}`, 'doc-tile-n'));

    const marks = document.createElement('span');
    marks.className = 'doc-tile-marks';
    if (domain.empty) marks.append(text('span', `${domain.empty} with nothing written`, 'chip warn'));
    if (domain.overdue) marks.append(text('span', `${domain.overdue} overdue`, 'chip bad'));
    if (domain.draft) marks.append(text('span', `${domain.draft} draft`, 'chip'));
    // Said out loud rather than left blank. A tile with no chips could
    // mean nothing is wrong or could mean nobody checked, and those
    // are not the same tile.
    if (!marks.children.length) marks.append(text('span', 'all written and in date', 'quiet'));
    tile.append(marks);

    tile.addEventListener('click', () => onPick(domain.domainId));
    grid.append(tile);
  }
  return grid;
}

function documentFinder({ key, documents, drawRow, linkTo, nothing, extra = null }) {
  const mine = finderState(key);
  const tally = tallyDocuments(documents);
  const wrap = document.createElement('div');
  wrap.className = 'finder';

  const results = document.createElement('div');
  results.className = 'finder-results';

  if (!documents.length) {
    if (nothing) wrap.append(nothing);
    return wrap;
  }

  const count = text('span', '', 'finder-count');
  const chrome = finderShowsChrome(documents.length);
  // Repainted on every redraw, so a Clear on the bar is reflected
  // inside every menu without the menus watching the state.
  const syncMenus = [];
  let rows = [];

  const redraw = () => {
    rows = findDocuments(documents, mine);
    const filtering = finderFiltering(mine);
    // Groups until there is enough to need a choice. Under nine
    // documents the whole list is on the screen either way, and a
    // table of six rows with seven sortable headings is furniture.
    const view = finderShowsChrome(documents.length) && linkTo ? finderView() : 'groups';
    // The grid is the domain picker you get before you have asked
    // anything. The Domain menu beside it is closed and one button
    // wide, so the two no longer say the same thing at the same size.
    const gridShowing = view === 'groups' && !filtering && documents.length >= FINDER_MORE_FROM;

    count.textContent = filtering
      ? `${rows.length} of ${documents.length}`
      : `${documents.length} document${documents.length === 1 ? '' : 's'}`;

    for (const sync of syncMenus) sync();
    for (const el of wrap.querySelectorAll('[data-view]')) {
      const on = el.dataset.view === view;
      el.classList.toggle('on', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const clear = wrap.querySelector('.finder-clear');
    if (clear) clear.hidden = !filtering;

    results.replaceChildren();

    // A short list gets no search box and no menus, because under nine
    // documents the whole thing is on the screen either way. A filter
    // set from somewhere else still applies to it though, and a list
    // quietly hiding rows with nothing on the screen saying so is the
    // one thing worse than no filter at all. So it says so.
    if (!chrome && filtering) {
      const line = document.createElement('div');
      line.className = 'toolbar';
      line.append(text('span', `Filtered to ${rows.length} of ${documents.length}.`, 'muted'));
      line.append(cpButton('Show all', () => {
        mine.q = '';
        for (const field of FINDER_FIELDS) mine[field] = [];
        redraw();
      }, 'small'));
      results.append(line);
    }

    if (!rows.length) {
      results.append(cpEmpty(
        'Nothing matches that',
        'There are documents here, just none answering this. The words inside them are searched too, so a narrower word usually finds more than a shorter one.',
      ));
      return;
    }

    if (view === 'table') {
      const columns = columnsFor(tally);
      // A column that is not drawn cannot be the one sorting the
      // table, or the arrow is on nothing and clicking a heading
      // looks like it does the wrong thing.
      if (!columns.some((c) => c.key === mine.sort)) { mine.sort = 'updated'; mine.dir = 'desc'; }
      results.append(documentTable(sortDocuments(rows, { by: mine.sort, dir: mine.dir }),
        mine, redraw, linkTo, columns));
      return;
    }

    // The grid is the way in, not a second list. Nothing is filtered
    // yet, so it shows every domain; pick one and you are in the
    // table looking at it. Once a filter is on, showing the shape of
    // the documentation again would be answering a question nobody
    // asked twice, so the groups take over.
    if (gridShowing) {
      results.append(domainGrid(tally, (domainId) => {
        mine.domainId = [domainId];
        setFinderView('table');
        redraw();
      }));
      return;
    }

    for (const group of groupByDomain(rows)) {
      const box = document.createElement('details');
      box.className = 'doc-group';
      // While a search is running, everything that survived it is
      // open. Hiding a match behind a closed heading is the one thing
      // a search must never do.
      box.open = filtering
        ? true
        : (mine.opened.has(group.domainId)
          || (!mine.closed.has(group.domainId) && documents.length <= FINDER_OPEN_TO));

      const head = document.createElement('summary');
      head.append(text('span', group.name, 'doc-group-name'));
      head.append(text('span', String(group.rows.length), 'chip'));
      box.append(head);

      // The summary's click, not the details' toggle. Setting box.open
      // above fires toggle too, and a default would then be recorded as
      // a decision: every group pinned open by nobody.
      head.addEventListener('click', () => {
        if (finderFiltering(mine)) return;
        if (box.open) { mine.closed.add(group.domainId); mine.opened.delete(group.domainId); }
        else { mine.opened.add(group.domainId); mine.closed.delete(group.domainId); }
      });

      const list = document.createElement('div');
      list.className = 'doc-list';
      for (const row of group.rows) {
        const el = drawRow(row.document);
        const why = finderHitLine(row.hit);
        if (why) el.append(why);
        list.append(el);
      }
      box.append(list);
      results.append(box);
    }
  };

  if (chrome) {
    const bar = document.createElement('div');
    bar.className = 'finder-bar';

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'finder-search';
    search.value = mine.q;
    search.placeholder = 'Search these, including the words inside them';
    search.addEventListener('input', () => { mine.q = search.value; redraw(); });
    bar.append(search);
    bar.append(count);

    const clear = cpButton('Clear', () => {
      mine.q = '';
      for (const field of FINDER_FIELDS) mine[field] = [];
      search.value = '';
      redraw();
    }, 'small finder-clear');
    bar.append(clear);

    // Two ways of looking at the same list, and the choice is kept.
    // Only where the caller gave us somewhere for a row to go: a list
    // whose rows are drawn by a callback we cannot turn into a link
    // has no table.
    if (linkTo) {
      const views = document.createElement('div');
      views.className = 'finder-views';
      for (const [value, label] of [['groups', 'Groups'], ['table', 'Table']]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'finder-view clickable';
        button.dataset.view = value;
        button.append(text('span', label));
        button.addEventListener('click', () => { setFinderView(value); redraw(); });
        views.append(button);
      }
      bar.append(views);
    }

    if (extra) bar.append(extra);
    wrap.append(bar);

    // One row of menus where there were four rows of chips. Each is
    // the name of a question, and opens the answers with a count
    // beside each one.
    const menus = document.createElement('div');
    menus.className = 'filter-row';

    // Two different reasons to leave a menu out. Domain, site and
    // kind cut the list into parts, so one part is the whole list
    // and the menu would do nothing. A flag or a tag is a subset,
    // so one of them is still a real question to ask.
    const addMenu = (field, label, options, from_ = 2) => {
      if (options.length < from_) return;
      const menu = filterMenu({
        label,
        options,
        selected: () => mine[field],
        onChange: (values) => { mine[field] = values; redraw(); },
      });
      syncMenus.push(menu.sync);
      menus.append(menu.el);
    };

    addMenu('domainId', 'Domain', tally.domains.map((d) => ({
      value: d.domainId, name: d.name, count: d.count,
    })));
    addMenu('flag', 'Needs attention', FLAGS
      .filter((flag) => tally.flags[flag.key] > 0)
      .map((flag) => ({ value: flag.key, name: flag.name, count: tally.flags[flag.key] })), 1);
    addMenu('siteId', 'Site', tally.sites.map((site) => ({
      value: site.siteId, name: site.name, count: site.count,
    })));
    addMenu('kind', 'Kind', tally.kinds.map((kind) => ({
      value: kind.key, name: kindName(kind.key), count: kind.count,
    })));
    // Which tool the document is about. This is the menu the Systems
    // screen in Admin points at: a count there is only worth clicking
    // if it lands you on the documents behind it.
    addMenu('systemId', 'System', tally.systems.map((system) => ({
      value: system.systemId, name: system.name, count: system.count,
    })));
    // Every tag, not the first twelve. A list that was too long to
    // put on the page is the list a menu was for, and the menu
    // grows its own search box once there are enough of them.
    addMenu('tag', 'Tag', tally.tags.map((tag) => ({
      value: tag.tag, name: tag.tag, count: tag.count,
    })), 1);

    if (menus.children.length) wrap.append(menus);
  }

  wrap.append(results);
  redraw();
  return wrap;
}

async function renderClientDocuments(pane) {
  const clientId = state.client.id;
  // Before the rows are drawn, because every one of them says what
  // kind it is. Without this the chips read "how-to, from before the
  // convention", which is what kindName says when nobody has told it
  // the kinds yet, and it is a sentence about a document that is
  // perfectly in convention.
  await ensureDocKinds();
  let result;
  try {
    result = await api(`/api/documents/clients/${clientId}`);
  } catch (err) {
    pane.append(text('p', err.message, 'muted'));
    return;
  }

  state.client.counts.documents = result.documents.length;
  drawClientNav();

  const head = cpCard(null);
  head.append(text('h2', 'Documentation'));
  head.append(text('p',
    'Filed by technology domain, the same fourteen the standards use. Everything here was written by a person unless it says otherwise.',
    'muted'));
  const actions = document.createElement('div');
  actions.className = 'toolbar';
  actions.append(cpButton('Add a document', () => addDocument({
    scope: 'client', clientId, back: () => refreshClientSection(),
  }), 'small primary'));
  head.append(actions);

  // Only while the finder is not saying the same thing one line lower.
  // Over nine documents it draws a count and a coloured chip for each
  // of these, and those can be clicked, which these cannot.
  if (result.coverage.total && !finderShowsChrome(result.documents.length)) {
    const stats = document.createElement('div');
    stats.className = 'stat-row';
    stats.append(stat(result.coverage.total, 'documents'));
    if (result.coverage.empty) stats.append(stat(result.coverage.empty, 'with nothing written', 'warn'));
    if (result.coverage.overdue) stats.append(stat(result.coverage.overdue, 'overdue a review', 'bad'));
    if (result.coverage.drafts) stats.append(stat(result.coverage.drafts, 'still drafts'));
    head.append(stats);
  }
  pane.append(head);

  if (!result.documents.length) {
    pane.append(cpEmpty(
      'Nothing documented here yet',
      'That is what has not been written, not what this client does not have. Start with the thing you would need at 2am.',
    ));
    drawUniversalGroup(pane, result, result.client);
    return;
  }

  // One card holding the groups, rather than one card per domain.
  // Fourteen cards was a page you scrolled past; fourteen headings you
  // can open is a contents page.
  const filed = cpCard(null);
  filed.append(documentFinder({
    key: `client:${clientId}`,
    documents: result.documents,
    drawRow: (document_) => clientDocumentRow(document_, clientId),
    linkTo: (document_) => ({
      href: routeHref('clients', clientId, 'documents', document_.id),
      open: () => openDocument(document_.id),
    }),
  }));
  pane.append(filed);

  drawUniversalGroup(pane, result, result.client);
}

// One row of a client's own documentation.
function clientDocumentRow(document_, clientId) {
  // An anchor, so middle click opens it in a tab like any link.
  const el = document.createElement('a');
  el.className = 'doc clickable';
  if (!document_.state.content.explained) el.classList.add('is-empty');
  if (document_.state.review.state === 'overdue') el.classList.add('is-overdue');
  if (document_.status === 'draft') el.classList.add('is-draft');

  if (document_.insteadOfId) el.classList.add('is-exception');

  const line = document.createElement('div');
  line.className = 'doc-head';
  line.append(text('span', document_.title, 'doc-title'));
  // Flagged here too, because this list is where somebody looks
  // first and a document that replaces the standard way should not
  // look like one more document.
  if (document_.insteadOfId) {
    line.append(text('span', 'instead of the usual way', 'chip'));
  }
  for (const chip of documentChips(document_)) line.append(chip);
  el.append(line);

  if (document_.summary) el.append(text('div', document_.summary, 'muted'));
  if (document_.insteadOfId) {
    el.append(text('div',
      `Instead of ${document_.insteadOfTitle ?? 'a document that applies everywhere'}`,
      'doc-instead'));
  }
  const meta = [document_.state.origin.label];
  if (document_.siteName) meta.push(document_.siteName);
  if (document_.updatedByName) meta.push(`last edited by ${document_.updatedByName}`);
  meta.push(when(document_.updatedAt) ?? '');
  el.append(text('div', meta.filter(Boolean).join(' · '), 'doc-meta'));

  openable(el, routeHref('clients', clientId, 'documents', document_.id),
    () => openDocument(document_.id));
  return el;
}

// --- knowledge: the documents that apply everywhere -------------------------
//
// One list, filed by technology domain the same way a client's
// documentation is, so there is one way of finding a document rather
// than two. It had a search of its own, over the title, the summary
// and the tags; it now uses the same finder as every other list, which
// reads the words inside the documents as well.

// Adding a document belongs to the list. While one is open it is a
// toolbar for a screen nobody is looking at. The search and the counts
// used to be hidden here too, and no longer need to be: they are drawn
// inside the pane, so opening a document takes them with it.
function knowledgeChrome(show) {
  const el = $('knowledge-filters');
  if (el) el.hidden = !show;
}

async function loadKnowledge() {
  const pane = $('knowledge-pane');
  knowledgeChrome(true);
  // The list is #/knowledge, whichever way we got back to it, or the
  // address bar goes on claiming to be on the document you just left.
  setRoute('knowledge');
  pane.replaceChildren(text('p', 'Reading...', 'muted'));
  await ensureDocKinds();

  let result;
  try {
    result = await api('/api/documents/universal');
  } catch (err) {
    pane.replaceChildren(cpEmpty('Knowledge could not be read', err.message));
    return;
  }

  const all = result.documents ?? [];
  const card = cpCard(null);
  card.append(documentFinder({
    key: 'knowledge',
    documents: all,
    drawRow: knowledgeRow,
    linkTo: (doc) => ({
      href: routeHref('knowledge', doc.id),
      open: () => openDocument(doc.id, { paneId: 'knowledge-pane', back: () => loadKnowledge() }),
    }),
    nothing: cpEmpty(
      'Nothing applies everywhere yet',
      'This is where a how-to that is true at every client lives, so the other sixty-four can find it. Nothing has been written, which is not the same as nothing being worth writing.',
    ),
  }));
  pane.replaceChildren(card);
}

// One row of the catalogue, where the question is what this document
// is rather than whether it applies here.
function knowledgeRow(doc) {
  const el = document.createElement('a');
  el.className = 'doc clickable is-universal';
  if (!doc.content?.explained) el.classList.add('is-empty');
  if (doc.status === 'draft') el.classList.add('is-draft');
  const line = document.createElement('div');
  line.className = 'doc-head';
  line.append(text('span', doc.title, 'doc-title'));
  line.append(text('span', kindName(doc.kind), 'chip'));
  if (doc.status === 'draft') line.append(text('span', 'draft', 'chip warn'));
  if (!doc.content?.explained) line.append(text('span', 'nothing written', 'chip warn'));
  // Before it is opened, not after it is edited.
  if (doc.exceptionCount) {
    line.append(text('span',
      doc.exceptionCount === 1 ? '1 does this differently' : `${doc.exceptionCount} do this differently`,
      'chip'));
  }
  for (const tag of doc.tags ?? []) line.append(text('span', tag, 'tag'));
  el.append(line);
  if (doc.summary) el.append(text('div', doc.summary, 'muted'));
  el.append(text('div', [
    `written by ${doc.createdByName ?? 'somebody who has left'}`,
    doc.reviewDue ? `read again by ${String(doc.reviewDue).slice(0, 10)}` : null,
    when(doc.updatedAt),
  ].filter(Boolean).join(' · '), 'doc-meta'));
  openable(el, routeHref('knowledge', doc.id), () => openDocument(doc.id, {
    paneId: 'knowledge-pane', back: () => loadKnowledge(),
  }));
  return el;
}

$('knowledge-new').addEventListener('click', () => addDocument({
  scope: 'universal', paneId: 'knowledge-pane', back: () => loadKnowledge(),
}));

// How we do a thing everywhere, on a client's page.
//
// Glyn, 26/11/2026: "How do people find universal how to guides versus
// specific to that customer? That is the key piece."
//
// Here, in a group of their own, so a technician at 2am does not have
// to know which area the guide lives in. Never mixed into the client's
// list and never counted in the client's coverage, because both would
// be a claim that somebody wrote them for this client.
// --- what applies everywhere, seen from one client's page -------------------
//
// Glyn, 07/12/2026: "I would also not want to show all universal
// documents at a client level. That would create a lot of noise."
//
// So this is one line and the departures from it, not a second list of
// documents written about nobody in particular. The count is there so
// the page is honest that forty things are not being shown, and
// Knowledge is one click away.
//
// The exceptions stay in full, and they are the reason this section
// exists at all. "Backups: this client does it differently" is the
// sentence somebody needs before following the standard guide at 2am,
// and it is a fact about this client rather than about the library.
function drawUniversalGroup(pane, result, client) {
  const universal = result.universal ?? { total: 0, exceptionCount: 0, exceptions: [] };
  const card = cpCard(null);
  const head = document.createElement('div');
  head.className = 'section-head';
  head.append(text('h2', 'Applies everywhere'));
  head.append(text('span', String(universal.total), 'chip'));
  card.append(head);

  if (!universal.total) {
    card.append(text('p',
      'Nothing has been written that applies everywhere yet. Knowledge, in the header, is where those live.',
      'muted'));
    pane.append(card);
    return;
  }

  const line = document.createElement('p');
  line.className = 'muted';
  line.append(document.createTextNode(
    `${universal.total} document${universal.total === 1 ? '' : 's'} say how we do things at every client. `
    + `${universal.exceptionCount
      ? `${client?.name ?? 'This client'} does ${universal.exceptionCount} of them differently.`
      : `${client?.name ?? 'This client'} follows all of them.`}`,
  ));
  card.append(line);

  // Only the departures, and only when there are some. A heading over
  // an empty list is a question nobody asked.
  if (universal.exceptionCount) {
    const list = document.createElement('div');
    list.className = 'doc-list doc-exceptions';
    for (const entry of universal.exceptions) list.append(universalExceptionRow(entry, client));
    card.append(list);
  }

  // A link in the sentence rather than a button under it. Buttons in
  // this design system are styled on the element, so an anchor
  // wearing a button class would be a button everywhere except in the
  // stylesheet, and the fix for that is a hex value in the wrong file.
  const more = document.createElement('p');
  more.className = 'muted';
  const link = document.createElement('a');
  link.append(text('span', `See all ${universal.total} in Knowledge`));
  openable(link, routeHref('knowledge'), () => showView('knowledge'));
  more.append(link);
  card.append(more);

  pane.append(card);
}

// One universal document this client does not follow. The link goes to
// what they do instead, because that is the document that is true
// here, and the standard one is named underneath so nobody has to
// guess what was departed from.
function universalExceptionRow(entry, client) {
  const el = document.createElement('a');
  el.className = 'doc clickable is-exception';

  const line = document.createElement('div');
  line.className = 'doc-head';
  line.append(text('span', entry.instead.title, 'doc-title'));
  line.append(text('span', 'instead of the usual way', 'chip'));
  if (entry.instead.status === 'draft') line.append(text('span', 'draft', 'chip warn'));
  el.append(line);

  el.append(text('div', `Instead of ${entry.title}`, 'doc-instead'));
  if (entry.domainName) el.append(text('div', entry.domainName, 'doc-meta'));

  openable(el, routeHref('clients', client?.id, 'documents', entry.instead.id),
    () => openDocument(entry.instead.id));
  return el;
}

// What the three kinds are called, and what they demand of a title.
// Fetched once with the kinds list and kept, because a document page
// should not wait on a second call to say what kind it is.
state.docKinds = [];

function kindEntry(key) {
  return (state.docKinds ?? []).find((k) => k.key === key) ?? null;
}

function kindName(key) {
  return kindEntry(key)?.name ?? `${key}, from before the convention`;
}

function kindPrefix(key) {
  return kindEntry(key)?.prefix ?? null;
}

function inConventionHere(doc) {
  const entry = kindEntry(doc?.kind);
  if (!entry) return true;
  if (!entry.prefix) return true;
  return String(doc.title ?? '').toLowerCase().startsWith(entry.prefix.toLowerCase());
}

// The Security headings, which are the rail under Security and are the
// same on every client. Fetched once per session.
async function ensureSecurityAreas() {
  if (state.securityAreas) return;
  try {
    const shape = await api('/api/security/shape');
    state.securityAreas = (shape.areas ?? []).map((area) => ({
      key: area.key,
      name: area.name,
      // How many items are filed under it, so an empty heading says so
      // on the rail rather than only once you open it.
      count: (shape.items ?? []).filter((i) => String(i.areaId) === String(area.id)).length,
    }));
  } catch {
    // A rail that cannot list the headings still opens the section. The
    // All view works and draws them itself.
    state.securityAreas = [];
  }
}

async function ensureDocKinds() {
  if (state.docKinds?.length) return;
  try {
    const payload = await api('/api/documents/kinds');
    state.docKinds = payload.kinds ?? [];
  } catch {
    // A page that cannot say what kind a document is is still a page
    // worth reading.
    state.docKinds = [];
  }
}

// A document takes the width of the screen while it is open, because a
// knowledge document read down a 700px column is the narrow frame the
// brief was written about. The rail comes back on the way out.
function readingWidth(on) {
  for (const layout of document.querySelectorAll('#view-client .client-layout')) {
    layout.classList.toggle('reading', Boolean(on));
  }
}

// What is known about a document, beside the document.
//
// Every control saves on its own, immediately, against the version it
// was drawn with. Nothing here is a form with a Save at the bottom:
// changing the review date and changing the domain are two separate
// decisions and batching them into one dialog was what made this a
// form in the first place.
async function documentAside(doc, result, reopen, live, minutes = null) {
  const aside = cpCard(null);
  aside.className = 'card doc-aside';

  // The version the page was drawn with is not the version the
  // document is on once somebody has typed in it. The filing saves
  // against the number the last save produced, or changing the review
  // date after writing a paragraph is a conflict every time.
  const save = async (patch) => {
    try {
      await api(`/api/documents/${doc.id}`, {
        method: 'PATCH', body: { ...patch, version: live?.version ?? doc.version },
      });
      toast('Saved', 'ok');
      await reopen();
    } catch (err) {
      toast(err.message, 'bad');
      await reopen();
    }
  };

  aside.append(text('h3', 'What this is'));

  const kind = document.createElement('select');
  for (const entry of state.docKinds) {
    const option = document.createElement('option');
    option.value = entry.key;
    option.textContent = entry.name;
    if (doc.kind === entry.key) option.selected = true;
    kind.append(option);
  }
  if (!state.docKinds.some((k) => k.key === doc.kind)) {
    const option = document.createElement('option');
    option.value = doc.kind;
    option.textContent = `${doc.kind}, from before the convention`;
    option.selected = true;
    kind.append(option);
  }
  // Changing the kind can make the title wrong, and the server says so
  // rather than renaming behind somebody's back.
  kind.addEventListener('change', () => save({ kind: kind.value }));
  aside.append(text('label', 'Kind', 'field-label'));
  aside.append(kind);

  const status = document.createElement('select');
  for (const [value, label] of [
    ['draft', 'Draft'],
    ['current', 'Current'],
    ['superseded', 'Superseded, kept for the record'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    if (doc.status === value) option.selected = true;
    status.append(option);
  }
  status.addEventListener('change', () => save({ status: status.value }));
  aside.append(text('label', 'Status', 'field-label'));
  aside.append(status);

  let domains = [];
  try {
    domains = await api('/api/standards/domains').then((r) => r.domains ?? []);
  } catch {
    domains = [];
  }
  const domain = document.createElement('select');
  const noDomain = text('option', 'Not filed yet');
  noDomain.value = '';
  domain.append(noDomain);
  for (const d of domains) {
    const option = document.createElement('option');
    option.value = d.id;
    option.textContent = d.name;
    if (doc.domainId === d.id) option.selected = true;
    domain.append(option);
  }
  domain.addEventListener('change', () => save({ domainId: domain.value || null }));
  aside.append(text('label', 'Category', 'field-label'));
  aside.append(domain);

  const tags = document.createElement('input');
  tags.type = 'text';
  tags.value = (doc.tags ?? []).join(', ');
  tags.placeholder = 'backup, veeam';
  tags.addEventListener('change', () => save({ tags: tags.value }));
  aside.append(text('label', 'Tags', 'field-label'));
  aside.append(tags);

  // How long the job takes. It is a fact about the document like the
  // kind and the tags are, so it belongs with them rather than loose
  // under the card.
  if (minutes) aside.append(minutes);

  // When it is read again, and how often.
  //
  // Glyn, 27/11/2026: "Review dates should be set to be 12 month on
  // last review. Now, we should be able to set that in the backend or
  // override at document level."
  //
  // Two fields here, not three. "I have just read it" used to be a
  // button in this rail, and it was wrong: it recorded that somebody
  // pressed a button, not that anybody read anything. Reviewing is an
  // act with a verdict and a name on it now, and it lives on the
  // Review document button above. What is left here is the standard it
  // is held to: when it is next due, and how often it comes round.
  const period = result?.review ?? { tenantMonths: 12, months: 12, overridden: false };

  aside.append(text('h3', 'Next review'));

  const review = document.createElement('input');
  review.type = 'date';
  review.value = doc.reviewDue ? String(doc.reviewDue).slice(0, 10) : '';
  // Said on the field rather than as a paragraph under it. Glyn,
  // 03/12/2026: "On the RHS there seems to be a lot of noise." A
  // sentence that only ever says a field is empty is the field's own
  // placeholder, not a line of its own.
  review.placeholder = 'nobody has said';
  review.addEventListener('change', () => save({ reviewDue: review.value || null }));
  aside.append(text('label', 'By', 'field-label'));
  aside.append(review);

  if (period.verdict) {
    aside.append(text('p', period.verdict.detail, `muted review-verdict ${period.verdict.tone}`));
  }

  // How often, for this document. Null is "whatever Admin says", which
  // is a different fact from the same number chosen deliberately: move
  // the standard period and this one moves with it.
  const every = document.createElement('select');
  const standard = document.createElement('option');
  standard.value = '';
  standard.textContent = `Every ${period.tenantMonths} months, as Admin says`;
  every.append(standard);
  for (const months of [3, 6, 12, 24, 36]) {
    const option = document.createElement('option');
    option.value = String(months);
    option.textContent = `Every ${months} months, just this one`;
    if (period.overridden && period.months === months) option.selected = true;
    every.append(option);
  }
  every.addEventListener('change', () => save({
    reviewMonths: every.value ? Number(every.value) : null,
  }));
  aside.append(text('label', 'And then every', 'field-label'));
  aside.append(every);

  if (doc.scope !== 'universal') {
    const sites = state.client?.data?.sites ?? [];
    if (sites.length) {
      const site = document.createElement('select');
      const noSite = text('option', 'The whole client');
      noSite.value = '';
      site.append(noSite);
      for (const s of sites) {
        const option = document.createElement('option');
        option.value = s.id;
        option.textContent = s.name;
        if (doc.siteId === s.id) option.selected = true;
        site.append(option);
      }
      site.addEventListener('change', () => save({ siteId: site.value || null }));
      aside.append(text('label', 'Site, if it is about one', 'field-label'));
      aside.append(site);
    }
  }

  // Instead of how we do it everywhere.
  //
  // Glyn, 02/12/2026: "Any exceptions should be flagged differently."
  // Only on a client's own document, because a universal one standing
  // in for another universal one is not a thing that means anything.
  // The list is fetched here rather than kept, because a document
  // written in the last minute has to be in it.
  if (doc.scope !== 'universal') {
    let universal = [];
    try {
      universal = (await api('/api/documents/universal')).documents ?? [];
    } catch {
      universal = [];
    }
    aside.append(text('h3', 'Instead of'));
    if (!universal.length) {
      aside.append(text('p',
        'Nothing applies everywhere yet, so there is nothing for this to stand in for.',
        'muted'));
    } else {
      const stands = document.createElement('select');
      const none = text('option', 'Nothing, this is their own subject');
      none.value = '';
      stands.append(none);
      for (const u of universal) {
        const option = document.createElement('option');
        option.value = u.id;
        option.textContent = u.title;
        if (doc.insteadOfId === u.id) option.selected = true;
        stands.append(option);
      }
      stands.addEventListener('change', () => save({ insteadOfId: stands.value || null }));
      aside.append(stands);
      aside.append(text('p',
        'The universal document this one replaces here.',
        'muted'));
    }
  }

  // Where it applies, and who and when, used to be here: a paragraph
  // of prose and five rows nobody can edit, in a column of controls.
  //
  // Glyn, 03/12/2026: "On the RHS there seems to be a lot of noise."
  // Both are still said, and said where they are read rather than
  // where things are changed. Where it applies is the Applies to row
  // in Quick info while reading. Written by, last edited and the
  // version are in Quick info too, the edit date is in the banner
  // across the top of the document, and how many earlier versions
  // there are is the number on the History button. None of it was
  // lost; it was being said twice, once in a place where it could not
  // be acted on.

  return aside;
}

// Adding a document: two questions, then you are writing.
//
// Glyn, 27/11/2026: "On creating i dont like this long create and
// start writing, I think a nice button on add document. Then it
// brings up the title etc to fill out the required files."
//
// This was a page with seven fields before you could type a word,
// which is a filing form standing between somebody and the thing
// they were about to write down. The two questions that cannot be
// answered later are the title and what shape of document it is,
// because the second decides what the first has to look like and
// which headings arrive. Everything else lives beside the document
// and can be answered when it is known, or never.
async function addDocument(options = {}) {
  const { scope = 'client', clientId = null, paneId = 'cp-pane', back = () => refreshClientSection() } = options;
  await ensureDocKinds();

  const body = document.createElement('div');
  body.className = 'form';

  const kindWrap = document.createElement('label');
  kindWrap.append(text('span', 'What kind'));
  const kind = document.createElement('select');
  for (const entry of state.docKinds) {
    const option = document.createElement('option');
    option.value = entry.key;
    option.textContent = entry.name;
    kind.append(option);
  }
  kindWrap.append(kind);
  body.append(kindWrap);

  const titleWrap = document.createElement('label');
  titleWrap.append(text('span', 'Title'));
  const title = document.createElement('input');
  title.type = 'text';
  titleWrap.append(title);
  body.append(titleWrap);

  const hint = text('p', '', 'muted');
  body.append(hint);

  const headings = text('p', '', 'muted');
  body.append(headings);

  // Whatever prefix the title is already wearing, taken off. Read from
  // the kinds themselves rather than from a list of the words written
  // out again here, which is how the two drift apart.
  //
  // In a loop, because somebody who typed "How to " and then changed
  // their mind twice can be wearing more than one.
  const bareTitle = () => {
    let out = title.value;
    for (let more = true; more;) {
      more = false;
      for (const entry of state.docKinds ?? []) {
        if (!entry.prefix) continue;
        if (!out.toLowerCase().startsWith(entry.prefix.toLowerCase())) continue;
        out = out.slice(entry.prefix.length);
        more = true;
      }
    }
    return out;
  };

  // The prefix is typed for somebody rather than demanded of them,
  // and the headings they will get are named before they commit.
  //
  // Changing the kind swaps the prefix. It does not stack them, and it
  // does not leave the last one behind: this returned early when the
  // new kind had no prefix, so picking Reference after Troubleshooting
  // left "Troubleshooting " on the front, and the server then refused
  // the title for wearing another kind's prefix. Glyn, 03/12/2026:
  // "if you select reference it appends troubleshooting."
  const applyKind = () => {
    const entry = kindEntry(kind.value);
    hint.textContent = entry?.hint ?? '';
    headings.textContent = entry
      ? `It starts with ${entry.sections.join(', ')}.`
      : '';
    const bare = bareTitle();
    title.value = entry?.prefix ? entry.prefix + bare : bare;
    title.setSelectionRange(title.value.length, title.value.length);
  };
  kind.addEventListener('change', () => { applyKind(); title.focus(); });

  const create = async () => {
    if (!title.value.trim()) return toast('A document needs a title', 'bad');
    try {
      const url = scope === 'universal'
        ? '/api/documents/universal'
        : `/api/documents/clients/${clientId}`;
      const created = await api(url, {
        method: 'POST',
        body: { title: title.value.trim(), kind: kind.value, status: 'draft' },
      });
      closeModal();
      if (scope === 'client') {
        state.client.counts.documents = (state.client.counts.documents ?? 0) + 1;
        drawClientNav();
      }
      // Straight into it, with the first section ready to type in.
      await openDocument(created.document.id, { paneId, back });
    } catch (err) {
      toast(err.message, 'bad');
    }
    return undefined;
  };

  // Enter creates it. Somebody who has typed the title has answered
  // both questions and should not have to go looking for a button.
  title.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      create();
    }
  });

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  actions.append(cpButton('Cancel', closeModal));
  actions.append(cpButton('Create', create, 'small primary'));
  body.append(actions);

  openModal(scope === 'universal' ? 'A document that applies everywhere' : 'A new document', body);
  applyKind();
  title.focus();
}

// Reading and writing one document.
//
// It draws into whichever pane it was given, because a universal
// document is read from Knowledge and a client's from the client page,
// and two copies of this screen would be two screens that drift.
//
// Glyn, 26/11/2026: "Documents should not be a skinny box pop up with
// single line." So the page takes the width: the client rail is put
// away while a document is open, and sections are edited in place
// rather than in a dialog.
//
// Glyn, 27/11/2026: "gross. Sorry, this looks like comical. Complete
// redesign of the document please."
//
// This was four stacked cards: a card of buttons, a card holding the
// writing, a card of filing beside it, a card of links, a card for
// running the process. Each one bordered, and inside the writing card
// every section wore a filled green band. A document made of five
// boxes is not a document, it is an admin screen about a document.
//
// So: one sheet, which is the document, and one quiet rail, which is
// everything we know about it. The title is typed where it is read,
// which is the whole of renaming. The things that are wrong with it
// say so in a line under the title rather than in three stacked
// banners. The rail carries the filing, what the document supports,
// and the process it is the how-to for.

// A textarea sized to its own content is sized to the width it had at
// the time. Narrow the window and the title wraps to three lines
// inside a box still one line tall, which cuts the title off: exactly
// the thing the textarea was there to prevent. One listener per sheet,
// and it takes itself off when the sheet goes.
function regrowOnResize(sheet) {
  const regrow = () => {
    if (!sheet.isConnected) {
      window.removeEventListener('resize', regrow);
      return;
    }
    const boxes = sheet.querySelectorAll(
      'textarea.doc-name, textarea.doc-lede, textarea.doc-block-title, textarea.doc-write',
    );
    for (const box of boxes) {
      // A hidden textarea has no scroll height, and measuring one
      // would set it to nothing. It is grown when it is shown.
      if (!box.offsetParent) continue;
      box.style.height = 'auto';
      box.style.height = `${box.scrollHeight}px`;
    }
  };
  window.addEventListener('resize', regrow);
}

// --- the shape of a document on screen ---------------------------------------
//
// Glyn, 02/12/2026, with a design posted beside it: "I need the
// document editor and design revamped to be like this ... the editors
// on the left and the content on the [right] ... Love the icon for
// pre-requisites and how it displays. Purpose should be a small bubble
// like that ... Small metadata like total time, if it is how to etc at
// top."
//
// So the document screen splits in two. Reading is the published
// thing: a banner, what it is for, what you need, the writing, and a
// rail of what it relates to. Writing adds the palette on the left and
// the filing on the right, and is the only state in which anything on
// the page can be typed in.
//
// The autosave stayed. The reference has Draft, Save and Preview
// buttons; this does not, because a section here saves itself two
// seconds after you stop typing and every save is a version with a
// name on it. A Save button would be a button claiming to do what has
// already happened.

// A named icon from lucide.js.
//
// There used to be a table here mapping every name to itself: 34 lines
// of `info: 'info'`, left over from when our names and Lucide's were
// different. It did nothing except reject a name that was not already
// in it, which it did silently, by drawing the generic page icon.
//
// It cost a detour on 03/12/2026. A correct name for a drawing that
// was in lucide.js rendered as a sheet of paper, and every obvious
// suspect got checked first: the file on disk, the file the server
// sent, the module the page had loaded. All three were right. The
// table in the middle was the last thing looked at, because a list of
// names that match themselves looks like it cannot be wrong.
//
// icons.js already falls through to the page icon for a name it does
// not know, which is the behaviour this was for. So it is gone, and
// adding a drawing is now one line in one file.
function docIcon(name, className = 'doc-icon') {
  return icon(name, className);
}

// Which icon a section gets, read off its heading.
//
// Guessed, and only ever decoration: the heading is still the heading,
// and a wrong guess picks the generic page. Nothing here changes what
// the document says, which is the only reason guessing is allowed at
// all.
function sectionIconName(title) {
  const said = String(title ?? '').toLowerCase();
  if (/internal|private|do not share/.test(said)) return 'lock';
  if (/step|procedure|how|method|instruction/.test(said)) return 'steps';
  if (/check|confirm|verify|test|validate/.test(said)) return 'checks';
  if (/overview|purpose|summary|about|background|what this/.test(said)) return 'info';
  if (/warn|caution|risk|careful|gotcha|watch/.test(said)) return 'warn';
  if (/who|contact|escalat|owner|responsib/.test(said)) return 'people';
  if (/site|location|address|where/.test(said)) return 'place';
  if (/system|device|hardware|server|kit/.test(said)) return 'system';
  if (/standard|policy|rule|compliance/.test(said)) return 'standard';
  if (/command|script|code|cli|powershell/.test(said)) return 'code';
  if (/process|workflow/.test(said)) return 'process';
  return 'page';
}

function kindIconName(kind) {
  const said = String(kind ?? '').toLowerCase();
  if (said.includes('how') || said.includes('run')) return 'steps';
  if (said.includes('standard') || said.includes('policy')) return 'standard';
  return 'page';
}

// Reading or writing.
//
// This was remembered per browser, the way the theme is, and that was
// wrong. Writing one document once meant every document after it
// opened in writing, for as long as the browser remembered, and what
// you got on opening a runbook depended on something you did to a
// different document on a different day. Glyn, 03/12/2026: "when i
// open a document it moves to writing it and not read first."
//
// So it is not remembered. A document opens in reading, every time,
// because that is what a documentation platform is for. Writing is an
// act you choose, and the button is above.
//
// The one exception is a document with nothing in it. There is nothing
// to read, and the only reason anybody is on the screen is to write.

// A fact about the document: an outline icon and some words.
//
// Plain text, never a pill. The design brief of 03/12/2026: "Do not use
// pill-shaped components as the default presentation for metadata." A
// pill is for a status somebody has to act on. "Reference, 12 minutes,
// edited on Tuesday" is not that, and five of them in a row is a row of
// buttons that cannot be pressed.
function docFact(iconName, label, className = '') {
  const el = document.createElement('span');
  el.className = `doc-fact ${className}`.trim();
  if (iconName) el.append(docIcon(iconName, 'doc-icon sm'));
  el.append(text('span', label));
  return el;
}

// The wave shapes across the bottom of the banner.
//
// Drawn rather than an image: one colour variable in the stylesheet,
// nothing to load, and no file to lose. preserveAspectRatio is none on
// purpose, so the waves stretch with the banner and read as background
// rather than as a picture of water somebody has put there.
function heroWaves() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'doc-hero-waves');
  svg.setAttribute('viewBox', '0 0 1200 160');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const shapes = [
    'M0 86c168-54 392 44 608 2 216-42 384-58 592-18v250H0z',
    'M0 118c214-48 468 38 700-6 232-44 340-50 500-10v218H0z',
  ];
  for (const d of shapes) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', 'doc-hero-wave');
    svg.append(path);
  }
  return svg;
}

// The banner: navy to blue, the waves, what kind of thing this is, and
// what it is called. Nothing else.
//
// Changed 03/12/2026. It used to carry every fact about the document.
// Glyn's brief: "Use a separate white metadata row beneath the banner
// ... Do not place all metadata inside the banner." A banner holding
// eight facts is a dashboard tile, and the one thing a banner is for is
// the title.
function documentHero(doc, result, live, editing) {
  const hero = document.createElement('header');
  hero.className = 'doc-hero';
  hero.append(heroWaves());

  const inner = document.createElement('div');
  inner.className = 'doc-hero-inner';
  hero.append(inner);

  const badge = document.createElement('div');
  badge.className = 'doc-hero-badge';
  badge.append(docIcon(kindIconName(doc.kind), 'doc-icon xl'));
  inner.append(badge);

  const body = document.createElement('div');
  body.className = 'doc-hero-body';
  inner.append(body);

  if (editing) {
    // The title is the field, as it has been since the rename dialog
    // went. A textarea rather than a text box, because "How to replace
    // a failed UniFi access point at a site with two uplinks" is a real
    // title and one line of it shows the first forty characters.
    const name = document.createElement('textarea');
    name.rows = 1;
    name.className = 'doc-name';
    name.value = doc.title;
    name.setAttribute('aria-label', 'Document title');
    const growName = () => {
      name.style.height = 'auto';
      name.style.height = `${name.scrollHeight}px`;
    };
    name.addEventListener('input', growName);
    name.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        if (event.key === 'Escape') name.value = doc.title;
        name.blur();
      }
    });
    name.addEventListener('blur', async () => {
      const wanted = name.value.trim();
      if (!wanted || wanted === doc.title) {
        name.value = doc.title;
        growName();
        return;
      }
      try {
        const payload = await api(`/api/documents/${doc.id}`, {
          method: 'PATCH', body: { title: wanted, version: live.version },
        });
        doc.title = payload.document.title;
        live.version = payload.document.version;
        name.value = doc.title;
        growName();
        toast('Renamed', 'ok');
      } catch (err) {
        name.value = doc.title;
        growName();
        toast(err.message, 'bad');
      }
    });
    body.append(name);
    requestAnimationFrame(growName);
  } else {
    body.append(text('h1', doc.title, 'doc-name-read'));
  }

  return hero;
}

// The white row under the banner. What kind of document this is, how
// long it takes, when it was last changed, which version, and whether
// anybody has said it is still right.
//
// Every one of these was in the banner until 03/12/2026. They are the
// same facts, with the same absences said out loud: "No content added"
// and "Estimated duration not set" are answers, and leaving the row out
// is not.
function documentMetaRow(doc, result, live, editing) {
  const row = document.createElement('div');
  row.className = 'doc-metarow';

  row.append(docFact(kindIconName(doc.kind), kindName(doc.kind)));

  if (doc.status !== 'current') {
    row.append(docFact('warn',
      doc.status === 'draft' ? 'Draft' : 'Superseded, kept for the record',
      'is-status'));
  }

  if (!result.content?.explained) {
    row.append(docFact(null, 'No content added', 'is-absent'));
  }

  // How long the job takes. Typed, never counted: absent is absent,
  // and while writing it is a question on the screen rather than a
  // silence nobody notices.
  if (result.minutesLabel) {
    row.append(docFact('clock', result.minutesLabel));
  } else if (editing) {
    row.append(docFact('clock', 'Estimated duration not set', 'is-absent'));
  }

  const edited = doc.updatedAt ? new Date(doc.updatedAt) : null;
  row.append(docFact('updated', edited && !Number.isNaN(edited.getTime())
    ? `Updated ${edited.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}`
    : 'Never edited'));

  const version = live?.version ?? doc.version;
  // No icon on this one: it is in a pill, and a pill with an icon and
  // two words in it is a button nobody can press. The mock-up draws it
  // as the text alone.
  if (version) row.append(docFact(null, `Version ${version}`, 'is-version'));

  // The green tick on the reference is an Approved chip. Here it is
  // the verdict of the last review, and "nobody has reviewed this" is
  // a different fact from "somebody read it and it was right", so it
  // gets its own words rather than no chip at all. This one stays a
  // badge: the brief keeps "compact semantic badges only for meaningful
  // statuses", and whether the documentation is still true is the most
  // meaningful status on the page.
  const verdict = result.review?.verdict;
  if (verdict) {
    // A review is of a version, and the document can move on. When it
    // has, a green Reviewed badge is a claim about a page nobody is
    // looking at any more, sitting two inches above a flag that says
    // so in a sentence. The flag was right and the badge was wrong.
    //
    // Glyn's brief, 03/12/2026: "Do not imply that the current draft
    // has been approved when the review relates to an older version."
    const at = result.review?.latest?.documentVersion;
    const stale = Boolean(result.review?.stale) && verdict.state === 'current';
    const chip = document.createElement('span');
    chip.className = `doc-verdict is-${stale ? 'stale' : verdict.state}`;
    chip.append(docIcon(!stale && verdict.state === 'current' ? 'approved' : 'warn', 'doc-icon sm'));
    // Still says somebody read it, because they did. It just stops
    // saying they read this.
    chip.append(text('span', stale ? `Reviewed at v${at}` : verdict.label));
    chip.title = stale
      ? `${verdict.detail} It is on v${version} now, so that is not a verdict on what is on the screen.`
      : verdict.detail;
    row.append(chip);
  }

  return row;
}

// What is wrong with it, if anything. Kept in both modes: a document
// that has gone stale has to say so to the person reading it at 2am,
// not only to the person editing it.
function documentFlags(doc, result) {
  const flags = document.createElement('div');
  flags.className = 'doc-flags';

  if (result.state.origin.stale) {
    flags.append(text('p',
      `${result.state.origin.label}. ${result.state.origin.detail ?? ''}`.trim(),
      'doc-flag warn'));
  }

  if (result.state.review.state !== 'ok') {
    flags.append(text('p',
      `${result.state.review.label}. ${result.state.review.detail ?? ''}`.trim(),
      result.state.review.state === 'overdue' ? 'doc-flag bad' : 'doc-flag warn'));
  }

  if (result.review?.verdict?.state === 'rewrite') {
    flags.append(text('p',
      `${result.review.verdict.label}. ${result.review.verdict.detail}`
        + (result.review.latest?.note ? ` They said: "${result.review.latest.note}"` : ''),
      'doc-flag warn'));
  }

  // A review is of a version. Saying "reviewed" about a document that
  // has been rewritten since is the kind of quiet lie this product is
  // supposed to be the opposite of.
  if (result.review?.stale) {
    flags.append(text('p',
      `Reviewed at v${result.review.latest.documentVersion}, and it is on v${doc.version} now. The review is about what it used to say.`,
      'doc-flag'));
  }

  if (!inConventionHere(doc)) {
    flags.append(text('p',
      `Named before the convention. A ${kindName(doc.kind)} document is called "${kindPrefix(doc.kind) ?? 'the thing it is about'}". Nothing has been renamed: that is yours to do, or to leave.`,
      'doc-flag'));
  }

  // This client does it differently, said at the top of their document
  // and not only in the rail. Somebody who opened this from a search
  // has to know it is the local answer to a thing we normally do
  // another way, before they read the steps.
  if (doc.insteadOfId) {
    const flag = text('p', '', 'doc-flag');
    flag.append(text('span', 'Instead of the usual way. '));
    const link = document.createElement('a');
    link.className = 'doc-flag-link';
    openable(link, routeHref('knowledge', doc.insteadOfId),
      () => openDocument(doc.insteadOfId, {
        paneId: 'knowledge-pane', back: () => loadKnowledge(),
      }));
    link.append(text('span', doc.insteadOfTitle ?? 'the document it stands in for'));
    flag.append(link);
    flag.append(text('span', ` is how it is done everywhere else, and it does not apply to ${doc.clientName ?? 'this client'}.`));
    flags.append(flag);
  }

  // And the other direction. Editing "how we do backups" without being
  // told that four clients do not do backups that way is how a change
  // here quietly becomes wrong over there.
  const differ = result.exceptions ?? [];
  if (differ.length) {
    const flag = text('p', '', 'doc-flag');
    flag.append(text('span', differ.length === 1
      ? `${differ[0].clientName} does this differently and has their own document for it: `
      : `${differ.length} clients do this differently and have their own documents for them: `));
    differ.forEach((exception, index) => {
      if (index) flag.append(text('span', ', '));
      const link = document.createElement('a');
      link.className = 'doc-flag-link';
      // Opening the client first, because a client's document is drawn
      // in the client pane and needs the rail beside it. The same path
      // the address bar takes.
      openable(link, routeHref('clients', exception.clientId, 'documents', exception.id),
        () => openClient(exception.clientId, 'documents', exception.id));
      link.append(text('span', differ.length === 1
        ? exception.title
        : `${exception.clientName}, ${exception.title}`));
      flag.append(link);
    });
    flag.append(text('span', '. Changing this one does not change theirs.'));
    flags.append(flag);
  }

  return flags.childElementCount ? flags : null;
}

// What a printed copy says about itself.
//
// Glyn, 03/12/2026: "What will wordk for exporting to PDF etc."
//
// A page on screen can go stale and show it: the banner says when it
// was last edited and the review chip says it is overdue. A printed
// copy cannot. It is read in a comms cupboard six months later with
// no way to tell, which is the exact failure "not synced is not up to
// date" is about. So the paper carries the date it was true, the
// version it was, and the fact that it is a copy.
//
// Drawn into the sheet and hidden on screen rather than built when
// Print is pressed, because the browser's own Ctrl+P must produce the
// same page as the button does.
function documentPrintHead(doc) {
  const head = text('p', '', 'doc-print-only doc-print-head');
  head.append(text('span', [
    doc.scope === 'universal' ? 'Applies everywhere' : (doc.clientName ?? 'A client'),
    kindName(doc.kind),
    doc.status === 'current' ? 'Current' : doc.status,
    `v${doc.version}`,
    doc.reviewDue
      ? `read again by ${new Date(doc.reviewDue).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' })}`
      : 'no review date',
  ].join(' \u00b7 ')));
  return head;
}

function documentPrintFoot(doc) {
  const foot = document.createElement('div');
  foot.className = 'doc-print-only doc-print-foot';
  const line = text('p', '');
  line.append(text('span', 'Printed from VersionFour on '));
  // Filled in at print time rather than at render time. A page left
  // open overnight and printed in the morning must not claim it was
  // printed yesterday.
  line.append(text('span', printedOn(), 'print-date'));
  line.append(text('span', `. This is a copy of v${doc.version}, and the document it came from can have changed since.`));
  foot.append(line);
  foot.append(text('p',
    'Internal notes were left out of this copy.',
    'only-public'));
  return foot;
}

function printedOn() {
  return new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
}

// --- the plans grid on paper ------------------------------------------------
//
// Glyn, 08/12/2026: "Can you make it so I can export the active view of
// plans in a nice PDF? with all the layout and so can fit to the page."
//
// No PDF library, for three reasons. The browser already has one. It
// renders the real document rather than a second drawing of it that can
// quietly disagree with the first. And our CSP is default-src 'self', so
// anything else would have to be vendored into the repository and kept
// current forever, which is a standing cost for a thing Ctrl+P already
// does.
//
// The fitting is all in the print block in styles.css. This fills in the
// two things only paper needs, because the page head does not print and a
// grid with no title on it is a grid nobody can file.
const PRINT_TITLES = {
  matrix: 'Plans, and what each one includes',
  todo: 'Plans: what needs doing',
  client: 'What this client gets',
  import: 'Plans',
  agreements: 'Plans, against the PSA agreements',
};

function fillPlansPrintFurniture() {
  const head = $('plans-print-head');
  const foot = $('plans-print-foot');
  if (!head || !foot) return;

  // Whichever tab is showing. Every other pane carries hidden and does
  // not print, so there is nothing to choose: the active view is already
  // the only one on the page.
  const active = document.querySelector('#plans-tabs .tab[aria-current="true"]');
  const which = active?.dataset.tab ?? 'matrix';

  const chosen = (id, ignore = null) => {
    const label = $(id)?.selectedOptions?.[0]?.textContent?.trim();
    return label && label !== ignore ? label : null;
  };

  // Which slice of the grid this is. A printed matrix of one plan group
  // looks exactly like a printed matrix of all of them, and the reader
  // has no way to tell which they are holding.
  const facts = [];
  if (which === 'matrix') {
    facts.push(chosen('plans-group'), chosen('plans-scope'));
  }
  if (which === 'client') {
    facts.push(chosen('plans-client-picker', 'Choose a client'));
  }
  facts.push(`printed ${printedOn()}`);

  head.replaceChildren(
    text('strong', PRINT_TITLES[which] ?? 'Plans'),
    text('div', facts.filter(Boolean).join(' · ')),
  );

  foot.replaceChildren(text('p',
    `Printed from VersionFour on ${printedOn()}. `
    + 'A blank cell means nobody has decided yet, which is not the same as '
    + 'a cross. The grid this came from can have changed since.'));
}

// Both the button and the browser's own Ctrl+P land here.
window.addEventListener('beforeprint', () => {
  for (const el of document.querySelectorAll('.print-date')) el.textContent = printedOn();

  // Cheap, and it has to be at print time rather than at render time:
  // the filters can have moved since the grid was drawn.
  fillPlansPrintFurniture();

  // Every closed domain opens for the duration of the print, and is
  // put back afterwards. A closed group prints as a heading with
  // nothing under it, which reads as a domain that has no documents
  // in it: absent and empty telling the same lie, on the one medium
  // where nobody can click to find out.
  //
  // A print stylesheet can do the opening, through ::details-content,
  // and that was measured working. It is here instead because that
  // selector is Chrome and Safari only, and because something has to
  // put the groups back the way the reader had them when the dialog
  // closes.
  for (const group of document.querySelectorAll('details.doc-group:not([open])')) {
    group.dataset.wasShut = 'true';
    group.open = true;
  }
});

window.addEventListener('afterprint', () => {
  for (const group of document.querySelectorAll('details.doc-group[data-was-shut]')) {
    group.open = false;
    delete group.dataset.wasShut;
  }
});

// Printing a document, and the one question worth asking first.
//
// Internal notes are the half the client never sees, and a PDF is
// exactly the artefact that gets attached to an email. Dropping them
// silently would be worse than printing them, so it is a choice, and
// the copy says on its last line which choice was made.
function printDocument(doc) {
  const body = document.createElement('div');
  body.append(text('p',
    'Save as PDF is in the print dialog, under Destination.',
    'muted'));

  const hasInternal = (doc.body?.sections ?? []).some((section) => isInternal(section));
  if (!hasInternal) {
    body.append(text('p',
      'There are no internal notes on this one, so there is nothing to leave out.',
      'muted'));
  }

  const go = (mode) => {
    if (mode === 'public') document.documentElement.dataset.print = 'public';
    else delete document.documentElement.dataset.print;
    closeModal();
    // After the modal has actually gone, or it prints over the page.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.print();
      delete document.documentElement.dataset.print;
    }));
  };

  const row = document.createElement('div');
  row.className = 'toolbar';
  row.append(cpButton('Print all of it', () => go('all'), 'primary'));
  if (hasInternal) {
    row.append(cpButton('Without internal notes', () => go('public')));
  }
  body.append(row);

  openModal(`Print "${doc.title}"`, body);
}

// Purpose. The one line that shows in the documents list, drawn where
// the reference draws it: a small bubble under the banner rather than
// a field in a form.
function purposeBubble(doc, live, editing) {
  const bubble = document.createElement('div');
  bubble.className = 'doc-purpose';
  // Named like a section, so On this page can jump to it.
  bubble.id = `lead-${doc.id}-purpose`;
  bubble.append(docIcon('info', 'doc-icon purpose-icon'));

  const body = document.createElement('div');
  body.className = 'doc-purpose-body';
  body.append(text('span', 'Purpose', 'doc-purpose-label'));
  bubble.append(body);

  if (!editing) {
    body.append(doc.summary
      ? text('p', doc.summary)
      // Absent is not empty. A document with no purpose written is a
      // job, and saying so is how it gets done.
      : text('p', 'Purpose not defined.', 'unwritten'));
    return bubble;
  }

  const lede = document.createElement('textarea');
  lede.rows = 1;
  lede.className = 'doc-lede';
  lede.value = doc.summary ?? '';
  lede.placeholder = 'One line saying what this is for. It shows in the documents list.';
  lede.setAttribute('aria-label', 'One line saying what this is for');
  const grow = () => {
    lede.style.height = 'auto';
    lede.style.height = `${lede.scrollHeight}px`;
  };
  lede.addEventListener('input', grow);
  lede.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault();
      if (event.key === 'Escape') lede.value = doc.summary ?? '';
      lede.blur();
    }
  });
  lede.addEventListener('blur', async () => {
    const wanted = lede.value.trim();
    if (wanted === (doc.summary ?? '')) return;
    try {
      const payload = await api(`/api/documents/${doc.id}`, {
        method: 'PATCH', body: { summary: wanted || null, version: live.version },
      });
      doc.summary = payload.document.summary;
      live.version = payload.document.version;
      lede.value = doc.summary ?? '';
      grow();
    } catch (err) {
      lede.value = doc.summary ?? '';
      grow();
      toast(err.message, 'bad');
    }
  });
  body.append(lede);
  requestAnimationFrame(grow);
  return bubble;
}

// On this page. The headings, as a list you can jump from.
//
// Derived from the sections, so it cannot disagree with them: there is
// no second place where the shape of the document is written down.
function onThisPage(doc, sections) {
  if (sections.length < 2) return null;
  const card = cpCard('On this page');
  card.classList.add('doc-toc');
  const list = document.createElement('nav');
  list.className = 'toc-list';
  const rows = new Map();

  // Everything on the page, not only the sections. Purpose and what
  // has to be true first are two of the things somebody scans a
  // runbook for, and the outline named neither of them: the rail
  // started at the first heading and the top of the document was
  // somewhere you could only get to by scrolling. Both are always
  // drawn on a document, so both are always listed.
  const entries = [
    { id: `lead-${doc.id}-purpose`, title: 'Purpose', icon: 'info' },
    { id: `lead-${doc.id}-prereq`, title: 'Before you start', icon: 'prereq' },
    ...sections.map((section) => ({
      id: `sec-${doc.id}-${section.key}`,
      title: section.title,
      icon: sectionIconName(section.title),
    })),
  ];

  for (const entry of entries) {
    const row = text('button', entry.title, 'toc-link');
    row.type = 'button';
    row.prepend(docIcon(entry.icon, 'doc-icon sm'));
    row.addEventListener('click', () => {
      const target = document.getElementById(entry.id);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    rows.set(entry.id, row);
    list.append(row);
  }
  card.append(list);
  spyOnSections(rows);
  return card;
}

// Which section you are in, marked in the rail as you scroll.
//
// The rule is the one every documentation site uses and it is the only
// one that survives both shapes of document: the current section is
// the LAST one whose heading has passed a line 140px down the window,
// and the last section once you are at the bottom of the page.
//
// An IntersectionObserver was tried first and measured, twice. A band
// across the middle of the window froze two sections early, because
// the rail is taller than the sheet and the last sections never reach
// the middle before the page stops scrolling. A band near the top
// fixed that and then failed the other way: on a short document every
// section is on screen at once, nothing ever crosses anything, and the
// rail sat on section one the whole way down. A crossing based answer
// cannot be right when there are no crossings.
//
// So: a scroll listener, passive, with the work done once per frame
// and only when the answer changes. Reading four rectangles on a frame
// somebody is already scrolling is not the expensive part of this
// page.
//
// One spy at a time, held here and torn down when the next one starts.
// There is only ever one document on screen and the screen redraws on
// every save, so without this each keystroke would leave another
// listener behind measuring elements that have been thrown away.
let sectionSpy = null;

function spyOnSections(rows) {
  sectionSpy?.();
  sectionSpy = null;

  const ids = [...rows.keys()];
  let here = null;
  let queued = false;

  const settle = () => {
    queued = false;
    const doc = document.scrollingElement;
    // Within a couple of pixels of the bottom is the end, whatever the
    // headings say. Somebody at the end of a document is reading the
    // last section, and 2px of slack covers a fractional device pixel.
    const atEnd = doc.scrollTop + doc.clientHeight >= doc.scrollHeight - 2;
    let next = null;
    if (atEnd) {
      next = ids.findLast((id) => document.getElementById(id)) ?? null;
    } else {
      for (const id of ids) {
        const block = document.getElementById(id);
        if (block && block.getBoundingClientRect().top <= 140) next = id;
      }
    }
    if (next === here) return;
    here = next;
    for (const [id, row] of rows) row.classList.toggle('is-here', id === here);
  };

  const onScroll = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(settle);
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  // The blocks are built in the same pass as the rail, so they are in
  // the document by the next frame and not before it.
  requestAnimationFrame(settle);

  sectionSpy = () => {
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
  };
}

// Quick info: the filing, read rather than edited.
//
// The same facts the rail lets an editor change, said plainly for
// somebody who only wants to know. Every absent one says it is absent
// instead of being left out, because "no site" and "nobody filed it"
// are answers and a missing row is not.
function quickInfo(doc, result) {
  const card = cpCard('Quick info');
  card.classList.add('doc-quick');

  const rows = [
    ['Kind', kindName(doc.kind)],
    ['Status', doc.status === 'current' ? 'Current' : doc.status],
    ['Estimated duration', result.minutesLabel ?? 'Not set'],
    ['Category', doc.domainName ?? 'Not set'],
    ['Applies to', doc.scope === 'universal'
      ? 'every client'
      : (doc.clientName ?? 'this client')],
  ];
  if (doc.scope !== 'universal') {
    rows.push(['Site', doc.siteName ?? 'the whole client']);
    // Said either way. "Follows the universal document" is an answer,
    // and a row that is simply missing when there is no exception
    // leaves somebody wondering whether anybody looked.
    rows.push(['Instead of', doc.insteadOfId
      ? (doc.insteadOfTitle ?? 'a document that applies everywhere')
      : 'nothing, this is their own subject']);
  }
  rows.push(['Next review', doc.reviewDue
    ? new Date(doc.reviewDue).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
    : 'Not set']);
  // Both names, not only the last one. Who wrote it left the editing
  // rail on 03/12/2026 and this is where it landed; a document whose
  // only name is the last person to fix a typo credits the wrong one.
  rows.push(['Written by', doc.createdByName ?? 'somebody who has left']);
  rows.push(['Last edited by', doc.updatedByName ?? 'nobody since it was written']);
  rows.push(['Version', `v${doc.version}`, 'mono']);

  card.append(cpFacts(rows));
  if ((doc.tags ?? []).length) {
    const chips = document.createElement('div');
    chips.className = 'doc-tagrow';
    for (const tag of doc.tags) chips.append(text('span', tag, 'doc-tag'));
    card.append(chips);
  }
  return card;
}

// What else this document is about.
//
// Glyn, 02/12/2026: "the related articles is good but also need
// similar related systems, processes standards etc."
//
// They are all links already, so this is one call grouped five ways
// rather than five new things to maintain. Each group says what it is
// for when it is empty, because "no process uses this" and "nobody has
// said which process uses this" are different facts.
const RELATED_GROUPS = [
  { key: 'document', title: 'Related documents', icon: 'page' },
  { key: 'kb', title: 'Related Halo articles', icon: 'page' },
  { key: 'system', title: 'Related systems', icon: 'system' },
  { key: 'process', title: 'Related processes', icon: 'process' },
  { key: 'standard', title: 'Related standards', icon: 'standard' },
  { key: 'url', title: 'Elsewhere', icon: 'link' },
];

async function documentRelated(rail, doc, editing) {
  const holder = document.createElement('div');
  holder.className = 'doc-related';
  rail.append(holder);

  const redraw = () => {
    holder.remove();
    documentRelated(rail, doc, editing);
  };

  let links = [];
  try {
    links = (await api(`/api/links/document/${doc.id}`)).links ?? [];
  } catch (err) {
    holder.append(text('p', err.message, 'muted'));
    return;
  }

  for (const group of RELATED_GROUPS) {
    const mine = links.filter((l) => l.kind === group.key);
    // An empty group is drawn only while writing, where it is an
    // invitation. Reading a document should not be nine headings with
    // nothing under eight of them.
    if (!mine.length && !editing) continue;

    const card = cpCard(null);
    card.className = 'card doc-relcard';
    const head = document.createElement('h3');
    head.append(docIcon(group.icon, 'doc-icon sm'), text('span', group.title));
    card.append(head);

    if (!mine.length) {
      card.append(text('p', 'Nothing linked, which is not the same as nothing to link.', 'muted'));
    }

    for (const link of mine) {
      const row = document.createElement('div');
      row.className = 'rel-row';
      const named = link.processName ?? link.standardTitle ?? link.documentTitle
        ?? link.systemName;
      const href = link.url ?? link.systemUrl ?? null;

      if (href && !named) {
        row.append(outLink(href, link.label));
        row.append(text('span', href.replace(/^https?:\/\//, ''), 'muted mono'));
      } else {
        row.append(text('span', link.label, 'rel-name'));
        if (named && href) row.append(outLink(href, named, 'muted'));
        else {
          row.append(text('span', named ?? 'points at something that no longer exists',
            named ? 'muted' : 'unwritten'));
        }
        if (link.systemRetiredAt) row.append(text('span', 'retired', 'chip'));
      }

      if (editing && can('responsibilities:setup')) {
        row.append(cpButton('Remove', async () => {
          try {
            await api(`/api/links/${link.id}`, { method: 'DELETE' });
            redraw();
          } catch (err) {
            toast(err.message, 'bad');
          }
        }, 'small quiet'));
      }
      card.append(row);
    }
    holder.append(card);
  }

  if (editing && can('responsibilities:setup')) {
    const bar = document.createElement('div');
    bar.className = 'toolbar';
    bar.append(cpButton('Link this to something', () => {
      const into = document.createElement('div');
      // The form lives in a modal here, so finishing has to close it as
      // well as redraw the rail behind it.
      addLinkForm(into, 'document', doc.id, () => { closeModal(); redraw(); },
        { clientId: doc.clientId ?? null });
      openModal('Link this document to something', into);
    }, 'small'));
    holder.append(bar);
  }
}

// Add content. The palette the reference puts down the left hand side,
// which is only drawn while writing.
//
// Every button is a piece of our own markup, not a widget: what it
// inserts is text in the section, which is why a document still
// survives being read as plain words in a diff, an export or a report.
const PALETTE = [
  { mark: 'heading', icon: 'text', name: 'Heading', detail: 'A stage of the job' },
  { mark: 'card', icon: 'card', name: 'Card', detail: 'A panel with a title' },
  { mark: 'fold', icon: 'fold', name: 'Expandable', detail: 'A card that starts closed' },
  { mark: 'steps', icon: 'steps', name: 'Steps', detail: 'Numbered, in order' },
  { mark: 'bullet', icon: 'list', name: 'Bullets', detail: 'A plain list' },
  { mark: 'check', icon: 'checks', name: 'Things to confirm', detail: 'Ticked on a process run' },
  { mark: 'quote', icon: 'info', name: 'Note', detail: 'Worth knowing' },
  { mark: 'warn', icon: 'warn', name: 'Watch out', detail: 'This one bites' },
  { mark: 'ok', icon: 'tick', name: 'Do it this way', detail: 'The way that works' },
  { mark: 'bad', icon: 'cross', name: 'Never do this', detail: 'The way that breaks it' },
  { mark: 'table', icon: 'table', name: 'Table', detail: 'Label and value' },
  // The fenced block, not backticks around a word. The palette is the
  // marks that shape whole lines; backticks inside a line are Exact
  // text, on the strip in the card. This button said Command and gave
  // you the other one.
  { mark: 'codeblock', icon: 'code', name: 'Command', detail: 'On lines of its own' },
  { mark: 'link', icon: 'link', name: 'Link', detail: 'Somewhere else' },
  { mark: 'rule', icon: 'rule', name: 'Divider', detail: 'A line across' },
];

function documentPalette(live) {
  const palette = document.createElement('aside');
  palette.className = 'doc-palette';
  palette.append(text('h3', 'Add content'));
  palette.append(text('p',
    'Click into a section first, then pick one.',
    'muted doc-palette-why'));

  for (const item of PALETTE) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'palette-item';
    button.append(docIcon(item.icon, 'doc-icon'));
    const words = document.createElement('span');
    words.className = 'palette-words';
    words.append(text('span', item.name, 'palette-name'));
    words.append(text('span', item.detail, 'palette-detail'));
    button.append(words);
    // Pressed before the textarea loses focus, or there is nothing to
    // act on by the time the click lands.
    button.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const area = live.focus;
      if (!area) {
        toast('Click into the section you want to add to first', 'bad');
        return;
      }
      const out = applyMark(area.value, area.selectionStart, area.selectionEnd, item.mark);
      area.value = out.text;
      area.focus();
      area.setSelectionRange(out.start, out.end);
      area.dispatchEvent(new Event('input'));
    });
    palette.append(button);
  }

  // The one that is not markup: a file, because not every screenshot
  // is on the clipboard.
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = 'image/png,image/jpeg,image/gif,image/webp';
  picker.hidden = true;
  const imageButton = document.createElement('button');
  imageButton.type = 'button';
  imageButton.className = 'palette-item';
  imageButton.append(docIcon('image', 'doc-icon'));
  const imageWords = document.createElement('span');
  imageWords.className = 'palette-words';
  imageWords.append(text('span', 'Image', 'palette-name'));
  imageWords.append(text('span', 'Or paste one straight in', 'palette-detail'));
  imageButton.append(imageWords);
  imageButton.addEventListener('mousedown', (event) => {
    event.preventDefault();
    if (!live.focus) {
      toast('Click into the section the image belongs in first', 'bad');
      return;
    }
    live.pickInto = live.focus;
    picker.click();
  });
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file || !live.pickInto) return;
    live.pickInto.dispatchEvent(new CustomEvent('v4-image', { detail: file }));
  });
  palette.append(imageButton, picker);

  return palette;
}

// How long the job takes, typed by somebody who has done it.
//
// In the rail while writing, next to the rest of the filing. Not
// derived from anything: there is no word count that knows a firewall
// swap takes two hours.
function minutesField(doc, live, reopen) {
  const wrap = document.createElement('div');
  wrap.append(text('label', 'Estimated duration, in minutes', 'field-label'));
  const field = document.createElement('input');
  field.type = 'number';
  field.min = '1';
  field.max = '480';
  field.placeholder = 'nobody has said';
  field.value = doc.body?.minutes ?? '';
  field.addEventListener('change', async () => {
    try {
      const payload = await api(`/api/documents/${doc.id}/minutes`, {
        method: 'PATCH',
        body: { minutes: field.value === '' ? null : Number(field.value), version: live.version },
      });
      live.version = payload.document.version;
      doc.body = payload.document.body;
      await reopen();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  wrap.append(field);
  return wrap;
}

async function openDocument(id, options = {}) {
  // Going back means the list, so the open document is forgotten
  // first. Without that, refreshing the section reopens the document
  // the rail just closed.
  const { paneId = 'cp-pane', back = () => {
    state.client.document = null;
    return refreshClientSection();
  } } = options;
  const pane = $(paneId);
  let result;
  try {
    result = await api(`/api/documents/${id}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  await ensureDocKinds();
  const doc = result.document;

  // A document is a place, so the address bar says which one. Refresh
  // on a runbook and the runbook comes back; send somebody the address
  // and they land on it rather than on a list.
  if (paneId === 'knowledge-pane') {
    setRoute('knowledge', doc.id);
  } else if (state.client.id) {
    state.client.document = doc.id;
    setRoute('clients', state.client.id, 'documents', doc.id);
  }
  pane.replaceChildren();
  readingWidth(true);
  if (paneId === 'knowledge-pane') knowledgeChrome(false);

  const sections = Array.isArray(doc.body?.sections) ? doc.body.sections : [];

  // Reading or writing. A document with nothing written in it opens in
  // writing, because there is nothing to read and that is the only
  // reason anybody is here.
  const nothingWritten = !sections.some((s) => s.text);
  const mode = options.mode ?? (nothingWritten ? 'write' : 'read');
  const editing = mode === 'write';
  const reopen = () => openDocument(id, { ...options, mode });
  const again = (next) => openDocument(id, { ...options, mode: next });

  // The version moves with every save, and a save made after another
  // one has to use the number the first save produced.
  const live = { version: doc.version, focus: null };

  // Where you were, which way round the screen is, and what can be
  // done to the document as a whole. Above the sheet, because none of
  // it is part of what the document says.
  const crumb = document.createElement('div');
  crumb.className = 'doc-crumb';

  // Where you are, and every way out of it.
  //
  // Glyn, 02/12/2026: "make back to doucments and navigation back to
  // other sections a bit more obvious."
  //
  // There was one grey button saying Back to documents, drawn with no
  // border and in the soft ink, which is the treatment this row gives
  // things you are unlikely to want. Going back to the list is the
  // thing you are most likely to want.
  //
  // And the second half of what he asked for is the harder one. While
  // a document is open the client rail is put away, on purpose, so
  // getting from a runbook to that client's networks meant finding
  // the quiet button, then the rail, then the section. A trail answers
  // both: it says where this document sits, and the client's name in
  // it goes back to the client with the rail on.
  //
  // Real anchors, so middle click still opens a step in a new tab.
  const trail = document.createElement('nav');
  trail.className = 'doc-trail';
  trail.setAttribute('aria-label', 'Where this document is');

  const step = (label, href, go) => {
    if (trail.children.length) trail.append(text('span', '/', 'trail-sep'));
    const el = document.createElement('a');
    el.className = 'trail-step';
    el.append(text('span', label));
    openable(el, href, () => { readingWidth(false); go(); });
    trail.append(el);
  };

  if (paneId === 'knowledge-pane') {
    step('Knowledge', routeHref('knowledge'), () => back());
  } else {
    // The client's name, where the page knows it. Opening a document
    // straight from its address has not loaded a client yet, and a
    // step labelled "undefined" is worse than one step fewer.
    const clientName = state.client?.data?.client?.name ?? null;
    if (state.client?.id && clientName) {
      step(clientName, routeHref('clients', state.client.id),
        () => openClient(state.client.id));
    }
    step('Documents', routeHref('clients', state.client?.id, 'documents'), () => back());
  }

  // The document itself is the last step and is not a link, because it
  // is where you already are.
  if (trail.children.length) trail.append(text('span', '/', 'trail-sep'));
  trail.append(text('span', doc.title, 'trail-here'));
  crumb.append(trail);

  const spacer = document.createElement('span');
  spacer.className = 'spacer';
  crumb.append(spacer);

  // One button, not a Save button and not a pair of tabs.
  //
  // It was two underlined tabs, Reading and Writing, in the faint ink
  // at 12.5px. That reads as a view preference sitting next to the
  // theme switcher, and Glyn, 03/12/2026: "It is also not obvious,
  // maybe it should be in writing only after selecting an obvious
  // button to edit the document?" So: Edit, with a pencil on it, in
  // the row of things you can do to the document.
  //
  // Still not a Save button. A section saves itself two seconds after
  // you stop typing and every save is a version with a name on it, so
  // Save would claim to do what has already happened. Done just puts
  // the page back the way it is read.
  const swap = document.createElement('button');
  swap.type = 'button';
  swap.className = `doc-swap ${editing ? 'is-writing' : ''}`.trim();
  swap.append(
    // Not a tick. A tick on a document means a review approved it, and
    // this button only changes which way round the screen is.
    docIcon(editing ? 'read' : 'pencil', 'doc-icon sm'),
    text('span', editing ? 'Done' : 'Edit'),
  );
  swap.title = editing
    ? 'Back to reading. Everything written is already saved.'
    : 'Edit this document.';
  swap.addEventListener('click', () => again(editing ? 'read' : 'write'));
  crumb.append(swap);

  if (editing) crumb.append(cpButton('Add a section', () => addDocumentSection(doc, live, reopen)));

  // Glyn, 02/12/2026: "The review should be a button called review
  // document." It sits with the other things done to the document as a
  // whole, not in the rail, because it is the act the document exists
  // to be put through rather than a field about it.
  //
  // Drawn in both states and for everybody. Hiding is not access
  // control, the server refuses either way, and a button that is
  // simply missing teaches nobody that reviewing is a thing somebody
  // has to do.
  const reviewBtn = cpButton('Review document',
    () => reviewDocument(doc, result, reopen, live), 'primary');
  if (!result.review?.canReview) {
    reviewBtn.title = 'Reviewing documents is for reviewers. An administrator sets who that is, under Admin, Documents.';
  }
  crumb.append(reviewBtn);

  crumb.append(cpButton(
    result.review?.count ? `Reviews (${result.review.count})` : 'Reviews',
    () => openDocumentReviews(doc, reopen),
  ));
  crumb.append(cpButton(
    result.versionCount ? `History (${result.versionCount})` : 'History',
    () => openDocumentHistory(doc, reopen),
  ));
  crumb.append(cpButton('Print', () => printDocument(doc)));
  if (editing) crumb.append(cpButton('Delete', () => deleteDocument(doc), 'small danger'));
  pane.append(crumb);

  const page = document.createElement('div');
  page.className = editing ? 'doc-page is-writing' : 'doc-page';
  pane.append(page);

  // The banner spans the whole workspace, the rail included. Glyn,
  // 03/12/2026: "The blue document banner should span the full document
  // workspace, including above the contextual sidebar." Then the white
  // row of facts under it, also full width, because the facts belong to
  // the document rather than to the column its prose is in.
  //
  // Both go in before the palette, because a grid places things in the
  // order they arrive: a full width row appended after a column would
  // be pushed down below it, and the banner would start halfway down
  // the page while writing.
  page.append(documentHero(doc, result, live, editing));
  page.append(documentMetaRow(doc, result, live, editing));

  // Glyn, 02/12/2026: "see how this has been designed with the editors
  // on the left and the content on the [right]." The palette is only
  // drawn while writing, because a column of things to insert is noise
  // to somebody reading the finished thing.
  if (editing) page.append(documentPalette(live));

  const sheet = document.createElement('div');
  sheet.className = 'doc-sheet';
  page.append(sheet);

  sheet.append(documentPrintHead(doc));

  const flags = documentFlags(doc, result);
  if (flags) sheet.append(flags);

  sheet.append(purposeBubble(doc, live, editing));
  // The whole workspace, not the sheet: the title is a textarea in the
  // banner and the banner moved out of the sheet on 03/12/2026, so a
  // watcher on the sheet would stop regrowing the one field most likely
  // to wrap.
  regrowOnResize(page);

  // What you need before you start, directly under the banner, which
  // is where somebody about to do the thing is looking.
  sheet.append(prerequisiteCard(doc, result, reopen, live, editing));

  const surface = document.createElement('div');
  surface.className = 'doc-surface';
  sheet.append(surface);

  if (!sections.length) {
    surface.append(cpEmpty(
      'This document has no sections yet',
      'A heading and a few lines beats a perfect document nobody wrote.',
    ));
  }

  // A document with nothing in it opens with the cursor in the first
  // section, because the first thing anybody does with one is write in
  // it. Only the first: four open boxes is the form again, and four
  // things calling focus is three of them losing.
  sections.forEach((section, index) => {
    surface.append(documentBlock(doc, section, live, reopen, {
      editing,
      open: editing && nothingWritten && index === 0,
    }));
  });

  if (editing) {
    const add = document.createElement('div');
    add.className = 'toolbar doc-add';
    add.append(cpButton('Add a section', () => addDocumentSection(doc, live, reopen), 'small'));
    sheet.append(add);
  }

  sheet.append(documentPrintFoot(doc));

  // Beside the sheet: how to get around it, what is known about it,
  // and what it relates to. None of it is the document, so none of it
  // is on the paper.
  const rail = document.createElement('div');
  rail.className = 'doc-rail';
  page.append(rail);

  const toc = onThisPage(doc, sections);
  if (toc) rail.append(toc);

  // Reading gets the facts said plainly. Writing gets the same facts
  // as fields, plus how long the job takes, which is typed and never
  // counted.
  if (editing) {
    // One card, not a card and a stray field under it.
    const aside = await documentAside(doc, result, reopen, live, minutesField(doc, live, reopen));
    rail.append(aside);
  } else {
    rail.append(quickInfo(doc, result));
  }

  // Files hanging off the document, above what it relates to: a
  // diagram of this site is closer to this document than another
  // document is.
  rail.append(attachmentsCard(doc, result, editing));

  await documentRelated(rail, doc, editing);
  await drawRunThis(rail, doc);
}

// The files attached to a document.
//
// In the rail and not on the sheet, for the reason the rail exists:
// none of this is the document. A network diagram is a thing you
// download and open in Visio, not a paragraph of the runbook, and
// printing the runbook should not print a list of filenames.
//
// Glyn, 07/12/2026, choosing what may be attached: "Named allow list."
// The list itself is the server's and arrives with the document, so
// the picker offers exactly what the server will take. A browser
// keeping its own copy is a browser that disagrees with the server by
// the second change.
function attachmentsCard(doc, result, editing) {
  const card = cpCard();
  card.className = 'card doc-files';

  const head = document.createElement('div');
  head.className = 'doc-files-head';
  head.append(docIcon('attach', 'doc-icon'));
  head.append(text('h2', 'Attached files'));
  card.append(head);

  // The server's list, kept here and edited in place. Reopening the
  // whole document after every upload would work and would also log a
  // fresh read of the client's documentation each time, which is noise
  // in the one log that has to stay readable.
  let items = Array.isArray(result.attachments) ? [...result.attachments] : [];

  const list = document.createElement('ul');
  list.className = 'file-list';
  card.append(list);

  const says = text('p', '', 'muted doc-files-says');
  says.hidden = true;
  card.append(says);

  const tell = (message, bad = false) => {
    says.textContent = message;
    says.className = bad ? 'doc-files-says is-bad' : 'muted doc-files-says';
    says.hidden = !message;
  };

  const redraw = () => {
    list.replaceChildren();

    if (!items.length) {
      // Absent is not empty. Nothing attached is a fact about this
      // document; it is not a claim that there is nothing to attach.
      list.append(text('li',
        editing
          ? 'Nothing attached yet. A diagram, a quote or a config export belongs here rather than in somebody’s mailbox.'
          : 'Nothing attached. That means nobody has put a file here, not that there is no file.',
        'muted file-none'));
      return;
    }

    for (const file of items) {
      const row = document.createElement('li');
      row.className = 'file-row';

      // A real anchor with a real address, so middle click opens it in
      // a new tab. Glyn, 27/11/2026: "I want for the whole platform to
      // be able to middle click and open in new tab."
      const open = document.createElement('a');
      open.className = 'link file-name';
      open.href = `/api/documents/attachments/${file.id}`;
      open.append(docIcon('download', 'doc-icon file-icon'));
      open.append(text('span', file.filename));
      row.append(open);

      const facts = document.createElement('div');
      facts.className = 'file-facts';
      facts.append(text('span', sizeInWords(file.size), 'chip'));
      // Who put it there and when. The system of record for a file is
      // the person who chose it, and a file nobody can trace is a file
      // nobody will trust.
      const by = file.uploadedByName
        ? `${file.uploadedByName}, ${when(file.createdAt) ?? 'at an unknown time'}`
        : `uploaded ${when(file.createdAt) ?? 'at an unknown time'}`;
      facts.append(text('span', by, 'muted'));
      row.append(facts);

      if (file.note) row.append(text('p', file.note, 'muted file-note'));

      if (editing) {
        row.append(cpButton('Remove', async () => {
          try {
            const payload = await api(
              `/api/documents/${doc.id}/attachments/${file.id}`, { method: 'DELETE' },
            );
            items = payload.attachments ?? [];
            redraw();
            // Nothing is hard deleted here either. Saying so stops
            // somebody going looking for a backup an hour later.
            tell(`"${file.filename}" is off the document. The file itself is kept.`);
          } catch (err) {
            toast(err.message, 'bad');
          }
        }, 'small quiet'));
      }

      list.append(row);
    }
  };

  redraw();

  if (!editing) return card;

  // --- putting one on -------------------------------------------------

  const picker = document.createElement('input');
  picker.type = 'file';
  picker.hidden = true;
  // The server's own list, so the dialog and the refusal agree.
  const accept = Array.isArray(result.attachmentsAccept) ? result.attachmentsAccept : [];
  if (accept.length) picker.accept = accept.map((ext) => `.${ext}`).join(',');
  card.append(picker);

  const send = async (file) => {
    if (!file) return;
    tell(`Sending ${file.name}`);
    try {
      const response = await fetch(
        `/api/documents/${doc.id}/attachments?filename=${encodeURIComponent(file.name)}`,
        {
          method: 'POST',
          credentials: 'same-origin',
          // The operating system's guess, sent for completeness and
          // ignored by the server, which decides from the extension
          // and checks the bytes agree. Said here so nobody later
          // mistakes it for the control.
          headers: { 'content-type': file.type || 'application/octet-stream' },
          body: file,
        },
      );
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error ?? 'that file did not go');
      items = [...items, payload.attachment];
      redraw();
      tell(`${payload.attachment.filename} is attached.`);
    } catch (err) {
      // The refusal is the server's sentence, not a code. It says
      // which rule the file broke and what to do about it.
      tell(err.message, true);
    }
  };

  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    // Cleared, or the same file chosen twice in a row would not fire.
    picker.value = '';
    send(file);
  });

  const add = document.createElement('div');
  add.className = 'toolbar doc-files-add';
  add.append(cpButton('Attach a file', () => picker.click(), 'small'));
  card.append(add);

  card.append(text('p',
    `${result.attachmentsAllowed ?? 'A named list of formats'}, up to 25 MB. `
    + 'Anything that runs, and anything in an archive, is refused: this is '
    + 'documentation, not a file share.',
    'muted doc-files-why'));

  // Dropping one on the card, which is what anybody does first.
  card.addEventListener('dragover', (event) => {
    event.preventDefault();
    card.classList.add('is-dropping');
  });
  card.addEventListener('dragleave', () => card.classList.remove('is-dropping'));
  card.addEventListener('drop', (event) => {
    event.preventDefault();
    card.classList.remove('is-dropping');
    send(event.dataTransfer?.files?.[0]);
  });

  return card;
}

// Sizes the way a person reads them. The server says the same thing in
// src/domain/attachments.js; this is the browser's copy of one
// sentence of arithmetic, not of the rules.
function sizeInWords(size) {
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Doing it, as against reading about it.
//
// Glyn, 27/11/2026: checklists belong in processes, "as processes are
// a way of working and that will link to documents". This is the
// other end of that link: a document that is the how-to for a process
// offers to start a run of it, where the ticking has a client, a
// person and a date.
async function drawRunThis(pane, doc) {
  let links = [];
  try {
    links = (await api(`/api/links/document/${doc.id}`)).links ?? [];
  } catch {
    return;
  }
  const processes = links.filter((l) => l.kind === 'process' && l.processTemplateId);
  if (!processes.length) return;

  const card = cpCard('Doing it');
  pane.append(card);

  if (doc.scope === 'universal') {
    // A run belongs to a client, and this document belongs to none of
    // them. Saying so beats a button that asks which client in a
    // dialog nobody expected.
    card.append(text('p',
      `This is the how-to for ${processes.map((p) => p.processName ?? 'a process').join(' and ')}. A run belongs to a client, so it is started from that client's Processes, where the ticking records who did it and when.`,
      'muted'));
    return;
  }

  let mine = [];
  try {
    mine = (await api(`/api/processes/clients/${doc.clientId}`)).processes ?? [];
  } catch (err) {
    card.append(text('p', err.message, 'muted'));
    return;
  }

  for (const link of processes) {
    const row = document.createElement('div');
    row.className = 'link-row';
    const theirs = mine.find((p) => p.templateId === link.processTemplateId);
    row.append(text('span', link.processName ?? 'A process'));

    if (theirs) {
      row.append(text('span', `${theirs.stepCount} steps`, 'chip'));
      row.append(cpButton(`Run this for ${doc.clientName ?? 'this client'}`, async () => {
        // A run lives on the Processes screen. Starting one from here
        // and leaving the client page up drew the whole run into a
        // hidden section: it existed, it was correct, and nobody
        // could see it. Found by pressing the button.
        showView('processes', { load: false });
        readingWidth(false);
        await startRun(theirs.id);
      }, 'small primary'));
    } else {
      // Absent is not empty: the process exists, this client has not
      // adopted it, and those are different facts with different
      // answers.
      row.append(text('span', 'not adopted here', 'chip warn'));
      row.append(text('div',
        `${doc.clientName ?? 'This client'} has no copy of this process, so there is nothing to run yet. Processes, on this client, is where one is adopted.`,
        'muted'));
    }
    card.append(row);
  }
}


// Where a stack of sections lives.
//
// A document and a site's notes keep their sections in the same shape,
// in the same JSONB body, behind the same three routes. They were two
// screens: one with a renderer, a toolbar and click to write, and one
// that drew the markup somebody typed as the characters they typed and
// opened a 600px dialog to change it. Which is the dialog this whole
// feature spent a week getting out of.
//
// So there is one editor, and four facts about where the sections live.
const SECTION_HOMES = {
  document: {
    base: '/api/documents',
    // What the route calls the row it hands back.
    key: 'document',
    images: true,
    // A document is written on a page wide enough for the palette down
    // the left, and that palette is the full list of marks with their
    // names written out. The strip in the card does not repeat it.
    palette: true,
    // Internal notes are a document's idea. A site has no half the
    // client never sees, so nothing on one is banded amber.
    internal: true,
    removeWarning: 'The history keeps what it said.',
  },
  site: {
    base: '/api/sites',
    key: 'site',
    // No route to put the bytes anywhere yet. A photo of where the
    // comms cupboard is would earn its place, and it is its own piece
    // of work: the access check has to be the site's client, not the
    // document's.
    images: false,
    // A site note is a card on a client tab, not a page of its own, so
    // there is no column beside it to put a palette in. The strip in
    // the card is the whole editor here and carries the full set.
    palette: false,
    internal: false,
    removeWarning: 'A site note has no version history behind it yet.',
  },
};

// Anything without one is a document, so no document call site changed.
function sectionHome(subject) {
  return SECTION_HOMES[subject.sectionHome] ?? SECTION_HOMES.document;
}

function addDocumentSection(subject, live, after) {
  const home = sectionHome(subject);
  const body = document.createElement('div');
  body.className = 'form';
  const wrap = document.createElement('label');
  wrap.append(text('span', 'Heading'));
  const title = document.createElement('input');
  title.type = 'text';
  title.placeholder = 'What it is, If it fails, Who to tell';
  wrap.append(title);
  body.append(wrap);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Add', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    try {
      // live.version, not the one the page was drawn with. Typing in
      // one section moves the number, and adding another afterwards
      // was then refused as somebody else's edit.
      await api(`${home.base}/${subject.id}/sections`, {
        method: 'POST', body: { title: title.value, version: live.version },
      });
      closeModal();
      await after();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);
  openModal('Add a section', body);
}

// Is this the section the client must never see. Asked of the
// heading, because that is what somebody types, and it is the one
// rule about a document's shape that has consequences.
function isInternal(section) {
  return /internal/i.test(section.title ?? '');
}

// One place that saves a section, so writing, renaming a heading and
// dropping an image all go through the same version handling.
async function saveSection(subject, section, live, patch) {
  const home = sectionHome(subject);
  const payload = await api(`${home.base}/${subject.id}/sections/${encodeURIComponent(section.key)}`, {
    method: 'PATCH',
    body: { ...patch, version: live.version },
  });
  // The next save on this page uses the number this one produced,
  // rather than the one the page was drawn with.
  live.version = payload[home.key].version;
  return payload[home.key];
}

// One section: a heading, then what it says.
//
// Both states live in the same node and swap in place, so clicking a
// paragraph does not redraw the page and lose where you were. The
// editing state is deliberately not a box: same font, same size, same
// line height, no border, so the words do not move when you click
// them.
// What you need before you start.
//
// Glyn, 27/11/2026: "I think we need to combine the Overview and pre
// reqs. Maybe pre reqs are an add which adds it as a checkable item on
// the overview section, or on the side? ... Pre reqs would be a list
// item on the side or sitting at the top? Something really easy to see
// right."
//
// At the top, not the side. The rail is 280px of small grey labels
// about the document; "you need Xero access before you start" is not
// about the document, it is the first thing the job needs, and a
// person about to do the job is looking at the middle of the screen.
//
// Squares, not checkboxes. Glyn settled this one already: the tick
// belongs to a process run, not a document. A document says what is
// needed; a run of the process records who confirmed it, when, and at
// which client. A box you could tick here would be one answer for 64
// clients.
function prerequisiteCard(doc, result, reopen, live, editing = true) {
  const card = document.createElement('div');
  card.className = 'doc-card doc-prereq';
  // Named the way a section is, so On this page can jump to it. Scoped
  // by document id for the same reason sections are: two documents can
  // be in the page at once.
  card.id = `lead-${doc.id}-prereq`;

  const head = document.createElement('div');
  head.className = 'doc-prereq-head';
  // A clipboard with a check on it. Glyn, 03/12/2026, holding up the
  // Lucide card: "the icon for pre-reqs is not right". It was a
  // shield, which is this product's icon for checking and verifying,
  // and a shield over a list of what you need says the wrong word.
  head.append(docIcon('prereq', 'doc-icon doc-prereq-icon'));
  head.append(text('h2', 'Before you start'));
  card.append(head);
  card.append(text('p',
    'What has to be in place before this job can be finished.',
    'muted doc-prereq-why'));

  const items = Array.isArray(doc.body?.prerequisites) ? doc.body.prerequisites : [];

  if (!items.length) {
    card.append(text('p',
      'Nothing listed yet. That is not the same as needing nothing: it means nobody has said what this one needs.',
      'muted doc-prereq-none'));
  }

  const list = document.createElement('ul');
  list.className = 'prereq-list';
  card.append(list);

  for (const item of items) {
    const row = document.createElement('li');
    // A check-square in green, from the mock-up of 03/12/2026. Still
    // not a checkbox: there is no input here and nothing to click,
    // because the tick belongs to a process run, not a document. A
    // document says what is needed; a run records who confirmed it,
    // when, and at which client. A box you could tick here would be
    // one answer for 64 clients, which is why the line under the list
    // says where confirming actually happens, and why it stays.
    row.append(docIcon('ticked', 'doc-icon prereq-mark'));
    row.append(text('span', item.text, 'prereq-text'));
    if (editing) {
      const drop = cpButton('Remove', async () => {
        try {
          const payload = await api(`/api/documents/${doc.id}/prerequisites/${encodeURIComponent(item.key)}`, {
            method: 'DELETE', body: { version: live.version },
          });
          live.version = payload.document.version;
          doc.body = payload.document.body;
          reopen();
        } catch (err) {
          toast(err.message, 'bad');
        }
      }, 'small quiet');
      drop.title = `Take "${item.text}" off the list`;
      row.append(drop);
    }
    list.append(row);
  }

  // One line, typed and entered. Not a dialog: adding four things you
  // need before you start should be four lines of typing, not four
  // trips through a modal.
  if (editing) {
    const add = document.createElement('form');
    add.className = 'prereq-add';
    const field = document.createElement('input');
    field.type = 'text';
    field.placeholder = 'Something you need before you can finish this, then Enter';
    field.setAttribute('aria-label', 'Add something needed before this job can be finished');
    add.append(field);
    add.append(cpButton('Add', null, 'small'));
    add.querySelector('button').type = 'submit';
    add.addEventListener('submit', async (event) => {
      event.preventDefault();
      const wanted = field.value.trim();
      if (!wanted) return;
      try {
        const payload = await api(`/api/documents/${doc.id}/prerequisites`, {
          method: 'POST', body: { text: wanted, version: live.version },
        });
        live.version = payload.document.version;
        doc.body = payload.document.body;
        reopen();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    card.append(add);
  }

  if (items.length) {
    card.append(text('p',
      'Confirming these against a client happens on a run of the process this supports, which records who did it and when.',
      'muted doc-note'));
  }

  return card;
}

function documentBlock(subject, section, live, reopen, { editing = true, open = false } = {}) {
  const home = sectionHome(subject);
  const internal = (sec) => home.internal && isInternal(sec);
  const block = document.createElement('section');
  block.className = 'doc-card doc-block';
  // Which treatment this block gets: a published section with air and a
  // hairline round it, or a block with an edge you can grab. The marker
  // is on the block rather than the page because site notes use these
  // same blocks without a document page around them.
  if (editing) block.classList.add('is-writing');
  // Named, so On this page can jump to it. Scoped by document id
  // because a knowledge pane and a client pane can both be in the page
  // at once and two sections called "steps" would collide.
  block.id = `sec-${subject.id}-${section.key}`;
  if (internal(section)) block.classList.add('is-internal');

  const current = { title: section.title, text: section.text ?? '' };
  const says = text('span', '', 'save-state');

  const head = document.createElement('div');
  head.className = 'doc-block-head';
  head.append(docIcon(sectionIconName(section.title), 'doc-icon lg doc-block-icon'));

  const read = document.createElement('div');
  read.className = 'md doc-read';

  // What the words look like. Called with the saved text when the
  // section is at rest, and with whatever is in the editor while
  // somebody is typing into it.
  //
  // Glyn, 03/12/2026, on teaching technicians the marks: "ideally i
  // dont want the techs to think." The marks were only ever learnable
  // by typing one, clicking away, and seeing what happened. Now the
  // button presses and the shape appears underneath, so the toolbar
  // teaches itself and there is nothing to learn beforehand.
  const draw = (said = current.text, typing = false) => {
    read.replaceChildren();
    if (said) {
      read.append(renderMarkdown(said));
      if (read.querySelector('.md-checks')) {
        read.append(text('p',
          'Things to confirm. Ticking them off against a client happens on a run of the process this supports, which records who did it and when.',
          'muted doc-note'));
      }
      return;
    }
    // Nothing to show. While somebody is typing that is a blank
    // preview and not an invitation to start, because they have.
    if (typing) return;
    // Unwritten and empty are opposite facts, and while writing this
    // one is also an invitation.
    read.append(text('p',
      editing ? 'No content added. Click to start.' : 'No content added.',
      'unwritten'));
  };

  // Reading: the heading, the icon and the words. Nothing on this
  // screen can be typed into, so nothing on it needs a border.
  if (!editing) {
    head.append(text('h2', current.title, 'doc-block-title-read'));
    if (internal(section)) {
      head.append(text('span', 'not for the client', 'chip warn'));
    }
    block.append(head);
    block.append(read);
    draw();
    return block;
  }

  // A textarea, for the same reason the document title is one: "Step 1:
  // approve overtime, time in lieu and leave requests" is a real
  // heading and a one line field shows the first half of it. It wraps
  // instead.
  const heading = document.createElement('textarea');
  heading.rows = 1;
  heading.className = 'doc-block-title';
  heading.value = current.title;
  heading.setAttribute('aria-label', 'Section heading');
  const growHeading = () => {
    heading.style.height = 'auto';
    heading.style.height = `${heading.scrollHeight}px`;
  };
  heading.addEventListener('input', growHeading);
  requestAnimationFrame(growHeading);
  head.append(heading);
  if (internal(section)) head.append(text('span', 'not for the client', 'chip warn'));
  head.append(says);
  const remove = cpButton('Remove', () => removeDocumentSection(subject, section, live, reopen), 'small quiet');
  remove.title = `Remove the ${section.title} section`;
  head.append(remove);
  block.append(head);

  // The editor belongs to the section, not to the page. There was one
  // strip stuck to the top of the screen, which meant scrolling back
  // up to make a heading in the section you were already typing in.
  // This one is in the card, under the heading, and it is only drawn
  // out when that card is the one being written in.
  //
  // What is on it depends on what else the page offers. Beside the
  // palette it is the four marks that go inside a line; on a site
  // note, where there is no palette, it is the whole set.
  const tools = documentToolbar(subject, live);
  block.append(tools);

  const write = document.createElement('textarea');
  write.className = 'doc-write';
  write.value = current.text;
  write.spellcheck = true;
  write.placeholder = 'Write it the way you would say it to somebody at 2am. Paste a screenshot straight in.';
  block.append(read, write);

  const grow = () => {
    write.style.height = 'auto';
    write.style.height = `${Math.max(72, write.scrollHeight + 2)}px`;
  };

  // The preview, redrawn once a frame rather than once a keystroke. A
  // long section is a lot of DOM to rebuild and nobody can see more
  // than one repaint a frame anyway.
  let painting = false;
  const preview = () => {
    if (painting) return;
    painting = true;
    requestAnimationFrame(() => {
      painting = false;
      if (!block.classList.contains('is-editing')) return;
      draw(write.value, true);
    });
  };

  let timer = null;
  const commit = async () => {
    clearTimeout(timer);
    if (write.value === current.text && heading.value === current.title) return;
    says.textContent = 'Saving';
    says.className = 'save-state is-saving';
    try {
      await saveSection(subject, section, live, { title: heading.value, text: write.value });
      current.text = write.value;
      current.title = heading.value;
      section.text = write.value;
      section.title = heading.value;
      says.textContent = 'Saved';
      says.className = 'save-state is-saved';
      // An autosave lands mid sentence. Redrawing from the saved text
      // would put the "No content added" invitation under somebody
      // who is halfway through their first line.
      if (block.classList.contains('is-editing')) draw(write.value, true);
      else draw();
    } catch (err) {
      says.textContent = err.message;
      says.className = 'save-state is-bad';
    }
  };

  const touched = () => {
    says.textContent = 'Not saved yet';
    says.className = 'save-state is-dirty';
    clearTimeout(timer);
    timer = setTimeout(commit, 2000);
  };

  const setEditing = (on) => {
    block.classList.toggle('is-editing', on);
    if (!on) {
      draw();
      return;
    }
    write.value = current.text;
    grow();
    draw(write.value, true);
    live.focus = write;
    // After the click that got us here, the browser puts focus back
    // where it thinks it belongs, and the paragraph it was on has
    // just been hidden, so that is the body. Focusing on the next
    // frame lands after it and the caret ends up in the text.
    requestAnimationFrame(() => {
      write.focus();
      write.setSelectionRange(write.value.length, write.value.length);
    });
  };

  // A click in the text is the whole of "start editing". No button,
  // no mode, no dialog.
  //
  // Except while it is the preview, where it is a picture of the words
  // and a click in it must not drag the caret back to the end of the
  // box somebody is typing in the middle of.
  read.addEventListener('click', () => {
    if (block.classList.contains('is-editing')) return;
    setEditing(true);
  });
  write.addEventListener('focus', () => {
    live.focus = write;
    // One editor at a time. Blur normally closes the last one, but a
    // window that never had focus never fires it, and two open
    // toolbars is the form this was getting away from.
    for (const other of block.parentElement?.querySelectorAll('.doc-block.is-editing') ?? []) {
      if (other !== block) other.classList.remove('is-editing');
    }
    block.classList.add('is-editing');
  });
  write.addEventListener('input', () => { grow(); touched(); preview(); });
  write.addEventListener('blur', async () => {
    await commit();
    if (live.focus === write) live.focus = null;
    block.classList.remove('is-editing');
    draw();
  });
  heading.addEventListener('input', touched);
  heading.addEventListener('blur', commit);

  // A heading is one line of words, however many lines it takes to
  // show them, so Enter finishes it rather than putting a return in
  // the middle of it.
  heading.addEventListener('keydown', async (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    await commit();
    heading.blur();
  });

  // Escape saves and steps back out. Clicking elsewhere does the same
  // thing through blur, but a keyboard needs a way out that does not
  // involve finding somewhere harmless to click.
  for (const node of [write, heading]) {
    node.addEventListener('keydown', async (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      await commit();
      block.classList.remove('is-editing');
      if (live.focus === write) live.focus = null;
      node.blur();
      draw();
    });
  }

  // Paste or drop a screenshot. Glyn, 27/11/2026: "the process to add
  // and paste images etc is important."
  const takeImage = async (file) => {
    if (!file) return;
    const at = write.selectionStart ?? write.value.length;
    const mark = `\n![${file.name || 'pasted image'}](uploading)\n`;
    write.value = write.value.slice(0, at) + mark + write.value.slice(at);
    grow();
    says.textContent = 'Sending the image';
    says.className = 'save-state is-saving';
    try {
      const name = encodeURIComponent(file.name || 'pasted image');
      const response = await fetch(`${home.base}/${subject.id}/images?filename=${name}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': file.type },
        body: file,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error ?? 'that image did not go');
      write.value = write.value.replace(mark, `\n${payload.markdown}\n`);
      grow();
      await commit();
    } catch (err) {
      // The placeholder goes, or the document keeps a line claiming
      // an image is on its way that never arrives.
      write.value = write.value.replace(mark, '');
      grow();
      preview();
      says.textContent = err.message;
      says.className = 'save-state is-bad';
    }
  };

  if (home.images) {
    write.addEventListener('paste', (event) => {
      const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (!file) return;
      event.preventDefault();
      takeImage(file);
    });
  }
  if (home.images) write.addEventListener('v4-image', (event) => takeImage(event.detail));
  for (const node of home.images ? [write, read] : []) {
    node.addEventListener('dragover', (event) => {
      event.preventDefault();
      block.classList.add('is-dropping');
    });
    node.addEventListener('dragleave', () => block.classList.remove('is-dropping'));
    node.addEventListener('drop', (event) => {
      event.preventDefault();
      block.classList.remove('is-dropping');
      const file = [...(event.dataTransfer?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (!file) return;
      if (!block.classList.contains('is-editing')) setEditing(true);
      takeImage(file);
    });
  }

  draw();
  if (open) requestAnimationFrame(() => setEditing(true));
  return block;
}

// One toolbar for the document, at the top, acting on whichever
// section has the cursor.
//
// Ten text buttons repeated under every heading was the thing that
// read as a form. One strip, icons, grouped.
const TOOL_ICONS = {
  heading: 'heading',
  bold: 'bold',
  italic: 'italic',
  bullet: 'list',
  steps: 'steps',
  check: 'check',
  link: 'link',
  code: 'code',
  quote: 'quote',
  table: 'table',
};

function toolIcon(mark) {
  return icon(TOOL_ICONS[mark] ?? 'page');
}

function documentToolbar(subject, live) {
  const home = sectionHome(subject);
  const bar = document.createElement('div');
  bar.className = 'doc-toolbar';

  const press = (mark) => {
    const area = live.focus;
    if (!area) {
      toast('Click into the section you want to change first', 'bad');
      return;
    }
    const out = applyMark(area.value, area.selectionStart, area.selectionEnd, mark);
    area.value = out.text;
    area.focus();
    area.setSelectionRange(out.start, out.end);
    area.dispatchEvent(new Event('input'));
  };

  const group = (marks) => {
    const el = document.createElement('div');
    el.className = 'tool-group';
    for (const [mark, title] of marks) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tool';
      button.title = title;
      button.setAttribute('aria-label', title);
      button.append(toolIcon(mark));
      // Pressed before the textarea loses focus, or there is nothing
      // to act on by the time the click lands.
      button.addEventListener('mousedown', (event) => {
        event.preventDefault();
        press(mark);
      });
      el.append(button);
    }
    return el;
  };

  // The marks that shape whole lines, but only where nothing else
  // offers them. A document has the palette down the left, which is
  // this same list with the names written out, so a second row of the
  // same icons under the heading was two toolbars doing one job.
  if (!home.palette) {
    bar.append(group([['heading', 'Heading'], ['bullet', 'Bullets'], ['steps', 'Numbered steps'], ['check', 'Things to confirm']]));
    bar.append(group([['quote', 'A note that stands out'], ['table', 'Table']]));
  }

  // The marks that go inside a line rather than around it. These are
  // here wherever the writing is, because they act on the words that
  // are selected, and a column down the side of the page is a long
  // way to move to make two words bold.
  bar.append(group([['bold', 'Bold'], ['italic', 'Italic'], ['code', 'Exact text'], ['link', 'Link']]));

  // No image button on the strip. The only subject that takes images
  // is a document, and a document has the palette, which has one. A
  // site note cannot take them at all yet, so the picker here was
  // never drawn. If something gains images without gaining a palette,
  // it comes back.

  // No sentence on the end of the strip. It made the toolbar as wide
  // as the page and said what the empty section's placeholder already
  // says.
  return bar;
}

async function removeDocumentSection(subject, section, live, after) {
  const home = sectionHome(subject);
  if (!window.confirm(`Remove "${section.title}"? ${home.removeWarning}`)) return;
  try {
    await api(`${home.base}/${subject.id}/sections/${encodeURIComponent(section.key)}`, {
      method: 'DELETE', body: { version: live.version },
    });
    toast('Removed', 'ok');
    await after();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function deleteDocument(doc) {
  if (!window.confirm(`Delete "${doc.title}"?`)) return;
  try {
    await api(`/api/documents/${doc.id}`, { method: 'DELETE', body: { version: doc.version } });
    toast('Deleted', 'ok');
    refreshClientSection();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

// Reviewing a document.
//
// Glyn, 02/12/2026: "It should pop up with approved or something like is
// this still current and their note and then save. That should show in
// the review logs. If not current then it would put into a re-write. Or
// maybe it needs to be archvied with reason like obsolete. No longer our
// way etc."
//
// So three answers, because "not current" is two facts wearing one word.
// A document that is wrong and still needed wants rewriting. One that
// should not be here wants retiring, and why it went is worth keeping.
function reviewDocument(doc, result, reopen, live) {
  const review = result?.review ?? {};

  const body = document.createElement('div');
  body.className = 'form review-form';

  body.append(text('p',
    `Have a read of it, then say where it stands. Whatever you pick is kept with your name on it and shows in this document's review log.`,
    'muted'));

  if (!review.canReview) {
    body.append(text('p',
      'You are not a reviewer for documents, so this will be refused. An '
      + 'administrator sets who may review, under Admin, Documents.',
      'doc-flag warn'));
  }

  const outcomes = review.outcomes ?? [
    { key: 'current', name: 'Still current', detail: 'Read it, and it is still right.' },
    { key: 'rewrite', name: 'Needs a rewrite', detail: 'Read it, and it is wrong or out of date.' },
    { key: 'retire', name: 'Retire it', detail: 'This should not be here any more.' },
  ];

  const pick = document.createElement('div');
  pick.className = 'review-pick';
  const chosen = { key: outcomes[0].key };

  const retireWrap = document.createElement('label');
  retireWrap.hidden = true;
  retireWrap.append(text('span', 'Why it is going'));
  const reason = document.createElement('select');
  // A fallback, so an empty list can never be the reason somebody cannot
  // retire a document. The server is the authority on what it accepts.
  const reasons = review.retireReasons?.length
    ? review.retireReasons
    : Object.entries(RETIRE_REASON_LABELS).map(([key, name]) => ({ key, name }));
  for (const r of reasons) {
    const option = document.createElement('option');
    option.value = r.key;
    option.textContent = r.name;
    reason.append(option);
  }
  retireWrap.append(reason);

  const noteWrap = document.createElement('label');
  const noteLabel = text('span', 'A note, if you have one');
  noteWrap.append(noteLabel);
  const note = document.createElement('textarea');
  note.rows = 3;
  noteWrap.append(note);

  const describe = () => {
    const spec = outcomes.find((o) => o.key === chosen.key) ?? outcomes[0];
    retireWrap.hidden = chosen.key !== 'retire';
    const required = chosen.key === 'rewrite';
    noteLabel.textContent = required
      ? 'What is wrong with it. Required, because \u201cthis is wrong\u201d with no reason is a job nobody can pick up'
      : 'A note, if you have one';
    note.placeholder = required
      ? 'Which part, and what it should say'
      : 'Leave it blank if there is nothing to add. Blank is a real answer.';
    return spec;
  };

  for (const o of outcomes) {
    const row = document.createElement('label');
    row.className = 'review-option';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'review-outcome';
    radio.value = o.key;
    radio.checked = o.key === chosen.key;
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      chosen.key = o.key;
      describe();
    });
    row.append(radio);
    const words = document.createElement('span');
    words.append(text('strong', o.name));
    if (o.detail) words.append(text('span', o.detail, 'muted'));
    row.append(words);
    pick.append(row);
  }

  body.append(pick, retireWrap, noteWrap);
  describe();

  if (review.months) {
    body.append(text('p',
      `Saying it is still current moves the next review to ${review.months} months from today. The other two do not: a document`
      + ' nobody has fixed yet should not look attended to.',
      'muted'));
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', 'Save the review');
  save.type = 'button';
  save.className = 'primary';
  save.addEventListener('click', async () => {
    const words = note.value.trim();
    if (chosen.key === 'rewrite' && !words) {
      return toast('Say what is wrong with it', 'bad');
    }
    try {
      const payload = await api(`/api/documents/${doc.id}/reviews`, {
        method: 'POST',
        body: {
          outcome: chosen.key,
          reason: chosen.key === 'retire' ? reason.value : null,
          note: words || null,
          version: live.version,
        },
      });
      closeModal();
      toast(payload.verdict?.label ?? 'Review saved', 'ok');
      reopen();
    } catch (err) {
      toast(err.message, 'bad');
    }
    return undefined;
  });
  actions.append(save);
  body.append(actions);

  openModal(`Review: ${doc.title}`, body);
}

// The log. Every review ever done on this document, newest first, and
// never editable: a review log somebody can tidy up answers a different
// question from the one it is asked.
async function openDocumentReviews(doc, reopen) {
  try {
    const payload = await api(`/api/documents/${doc.id}/reviews`);
    const body = document.createElement('div');

    if (!payload.reviews.length) {
      body.append(text('p',
        'Nobody has reviewed this yet. That is not the same as it having '
        + 'failed a review, and it is not the same as it being wrong. It '
        + 'means nobody has said.',
        'muted'));
    }

    for (const row of payload.reviews) {
      const card = document.createElement('div');
      card.className = 'review-row';

      const head = document.createElement('div');
      head.className = 'review-row-head';
      const label = row.outcome === 'current' ? 'Still current'
        : row.outcome === 'rewrite' ? 'Needs a rewrite' : 'Retired';
      const tone = row.outcome === 'current' ? 'ok'
        : row.outcome === 'rewrite' ? 'warn' : '';
      head.append(text('span', label, `chip ${tone}`.trim()));
      head.append(text('span', row.reviewedByName ?? 'somebody who no longer has an account'));
      head.append(text('span', '\u00b7', 'dot'));
      head.append(text('span', when(row.reviewedAt) ?? '', 'when'));
      if (row.documentVersion !== null && row.documentVersion !== undefined) {
        head.append(text('span', '\u00b7', 'dot'));
        head.append(text('span', `v${row.documentVersion}`, 'mono'));
      }
      card.append(head);

      if (row.reason) {
        card.append(text('p', retireReasonLabel(row.reason), 'muted'));
      }
      if (row.note) {
        card.append(text('p', row.note, 'review-note'));
      }
      body.append(card);
    }

    openModal(`Reviews: ${doc.title}`, body, { wide: true });
  } catch (err) {
    toast(err.message, 'bad');
  }
  return reopen;
}

// The four reasons live on the server. This is the fallback for a log
// row whose reason the current list no longer holds, so an old review
// still reads as something rather than as a slug.
const RETIRE_REASON_LABELS = {
  obsolete: 'Obsolete: the thing it describes is gone',
  'not-our-way': 'We do not do it this way any more',
  replaced: 'Another document covers it now',
  'never-applied': 'It never applied here',
};

function retireReasonLabel(key) {
  return RETIRE_REASON_LABELS[key] ?? key;
}

async function openDocumentHistory(doc, after) {
  let result;
  try {
    result = await api(`/api/documents/${doc.id}/versions`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const body = document.createElement('div');
  if (!result.versions.length) {
    body.append(text('p',
      'This document has not been edited since it was created, so there is nothing earlier to read.',
      'muted'));
  }
  for (const version of result.versions) {
    const el = document.createElement('div');
    el.className = 'version-row';
    el.append(text('span', `v${version.version}`, 'v'));
    const middle = document.createElement('div');
    middle.append(text('div', version.changeNote ?? 'Edited'));
    middle.append(text('div',
      `${version.changedByName ?? 'somebody who no longer has an account'} · ${when(version.createdAt)}`,
      'muted'));
    el.append(middle);
    el.append(cpButton('Put this back', async () => {
      if (!window.confirm(`Put version ${version.version} back? The current one is kept in the history.`)) return;
      try {
        const current = await api(`/api/documents/${doc.id}`);
        await api(`/api/documents/${doc.id}/versions/${version.version}/restore`, {
          method: 'POST', body: { version: current.document.version },
        });
        closeModal();
        toast('Put back', 'ok');
        await after();
      } catch (err) {
        toast(err.message, 'bad');
      }
    }));
    body.append(el);
  }
  openModal(`History of ${doc.title}`, body);
}

// --- networks -----------------------------------------------------------------

async function renderClientNetworks(pane) {
  const clientId = state.client.id;
  let result;
  try {
    result = await api(`/api/networks/clients/${clientId}`);
  } catch (err) {
    pane.append(text('p', err.message, 'muted'));
    return;
  }

  state.client.counts.networks = result.networks.length;
  drawClientNav();

  const head = cpCard(null);
  head.append(text('h2', 'Network information'));
  head.append(text('p',
    'VLANs, subnets, wifi and links. Everything here was typed by a person until Unifi and Meraki are connected, and each row says which it is.',
    'muted'));
  const actions = document.createElement('div');
  actions.className = 'toolbar';
  actions.append(cpButton('Add a network', () => editNetwork(null, result), 'small primary'));
  head.append(actions);
  pane.append(head);

  if (result.conflicts.length) {
    const notice = cpCard(null);
    notice.append(text('h2', 'Worth a look'));
    notice.append(text('p',
      'These are disagreements in what has been written down, not faults on the network.',
      'muted'));
    for (const conflict of result.conflicts) {
      notice.append(text('p', conflict.detail, 'notice warn'));
    }
    pane.append(notice);
  }

  if (!result.networks.length) {
    pane.append(cpEmpty(
      'No network information recorded',
      'Nobody has written any down. That is not the same as this client having none.',
    ));
    return;
  }

  for (const group of result.bySite) {
    const card_ = cpCard(null);
    card_.append(text('h2', group.siteName));
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const heading of ['Name', 'Kind', 'What it is', 'From', '']) {
      hr.append(text('th', heading));
    }
    thead.append(hr);
    table.append(thead);
    const tbody = document.createElement('tbody');
    for (const network of group.networks) {
      const tr = document.createElement('tr');
      tr.append(text('td', network.name));
      const kind = document.createElement('td');
      kind.append(text('span', network.kind, 'chip'));
      tr.append(kind);
      tr.append(text('td', network.state.line || 'nothing recorded',
        network.state.line ? 'mono' : 'mono muted'));
      const origin = document.createElement('td');
      origin.append(text('span', network.state.origin.label,
        network.state.origin.stale ? 'chip bad' : 'chip'));
      tr.append(origin);
      const act = document.createElement('td');
      act.append(cpButton('Edit', () => editNetwork(network, result)));
      tr.append(act);
      tbody.append(tr);
      if (network.notes) {
        const noteRow = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 5;
        cell.append(text('div', network.notes, 'muted'));
        noteRow.append(cell);
        tbody.append(noteRow);
      }
    }
    table.append(tbody);
    card_.append(table);
    pane.append(card_);
  }
}

function editNetwork(network, context) {
  const body = document.createElement('div');
  body.className = 'form';

  function field(label, value, { type = 'text', placeholder = '' } = {}) {
    const wrap = document.createElement('label');
    wrap.append(text('span', label));
    const input = document.createElement('input');
    input.type = type;
    input.value = value ?? '';
    if (placeholder) input.placeholder = placeholder;
    wrap.append(input);
    body.append(wrap);
    return input;
  }

  const kindWrap = document.createElement('label');
  kindWrap.append(text('span', 'Kind'));
  const kind = document.createElement('select');
  for (const option of context.kinds) {
    const el = document.createElement('option');
    el.value = option.key;
    el.textContent = option.name;
    if ((network?.kind ?? 'vlan') === option.key) el.selected = true;
    kind.append(el);
  }
  kindWrap.append(kind);
  body.append(kindWrap);

  const name = field('Name', network?.name, { placeholder: 'Voice, Guest, Management' });

  const siteWrap = document.createElement('label');
  siteWrap.append(text('span', 'Site'));
  const site = document.createElement('select');
  const noSite = text('option', 'Across the whole client');
  noSite.value = '';
  site.append(noSite);
  for (const s of context.sites) {
    const option = document.createElement('option');
    option.value = s.id;
    option.textContent = s.name;
    if (network?.siteId === s.id) option.selected = true;
    site.append(option);
  }
  siteWrap.append(site);
  body.append(siteWrap);

  const vlan = field('VLAN id', network?.vlanId, { type: 'number', placeholder: '1 to 4094' });
  const cidr = field('Range', network?.cidr, { placeholder: '10.0.1.0/24' });
  const gateway = field('Gateway', network?.gateway, { placeholder: '10.0.1.1' });
  const dhcp = field('DHCP range', network?.dhcpRange, { placeholder: '10.0.1.100 to 10.0.1.200' });
  const dns = field('DNS', network?.dns);
  const ssid = field('SSID', network?.ssid);
  const security = field('Security', network?.security, { placeholder: 'WPA3 Enterprise' });

  const notesWrap = document.createElement('label');
  notesWrap.append(text('span', 'Notes'));
  const notes = document.createElement('textarea');
  notes.rows = 4;
  notes.value = network?.notes ?? '';
  notesWrap.append(notes);
  body.append(notesWrap);

  // Said once, here, rather than discovered by somebody typing a key into
  // the map of every client's infrastructure.
  body.append(text('p',
    'No passwords. The security field says WPA3 Enterprise, not what the key is. Stored credentials are a later stage and a separate decision.',
    'muted'));

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', network ? 'Save' : 'Add', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    const payload = {
      name: name.value.trim(),
      kind: kind.value,
      siteId: site.value || null,
      vlanId: vlan.value === '' ? null : Number(vlan.value),
      cidr: cidr.value.trim() || null,
      gateway: gateway.value.trim() || null,
      dhcpRange: dhcp.value.trim() || null,
      dns: dns.value.trim() || null,
      ssid: ssid.value.trim() || null,
      security: security.value.trim() || null,
      notes: notes.value.trim() || null,
    };
    try {
      if (network) {
        await api(`/api/networks/${network.id}`, {
          method: 'PATCH', body: { ...payload, version: network.version },
        });
      } else {
        await api(`/api/networks/clients/${state.client.id}`, { method: 'POST', body: payload });
      }
      closeModal();
      toast('Saved', 'ok');
      refreshClientSection();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);

  if (network) {
    actions.append(cpButton('Delete', async () => {
      if (!window.confirm(`Delete "${network.name}"?`)) return;
      try {
        await api(`/api/networks/${network.id}`, {
          method: 'DELETE', body: { version: network.version },
        });
        closeModal();
        refreshClientSection();
      } catch (err) {
        toast(err.message, 'bad');
      }
    }));
  }

  body.append(actions);
  openModal(network ? network.name : 'Add a network', body);
}

// --- the sections that draw what other screens own ----------------------------

async function renderClientProcesses(pane, data) {
  let result;
  try {
    result = await api(`/api/processes/clients/${data.client.id}`);
  } catch (err) {
    pane.append(text('p', err.message, 'muted'));
    return;
  }

  const rows = result.processes ?? [];
  // The count in the rail is what is set up here, not how many
  // standards exist. A client with nothing adopted should read as a
  // client with nothing adopted.
  const adopted = rows.filter((row) => row.standing !== 'notAdopted');
  state.client.counts.processes = adopted.length;
  drawClientNav();

  const head = cpCard(null);
  head.append(text('h2', 'Processes'));
  head.append(text('p',
    'Every standard process and where this client stands against it: followed, done differently, or not done here.',
    'muted'));
  if (result.summary) head.append(text('p', result.summary, 'muted'));
  pane.append(head);

  if (!rows.length) {
    pane.append(cpEmpty(
      'There are no standard processes yet',
      'Processes, in the header, is where the way Lindentech does a thing is written down. Once one exists, every client is measured against it here.',
    ));
    return;
  }

  // Grouped by standing, in the order somebody cares about them:
  // what is different here, what is ours alone, what is ordinary,
  // and what we do not do. Each group headed and counted, so a client
  // with forty standards is a page with four headings.
  for (const standing of PROCESS_STANDINGS) {
    const mine = rows.filter((row) => row.standing === standing.key);
    if (!mine.length) continue;

    const card = cpCard(null);
    const title = document.createElement('div');
    title.className = 'section-head';
    title.append(text('h3', standing.name));
    title.append(text('span', String(mine.length), 'chip'));
    card.append(title);
    if (standing.note) card.append(text('p', standing.note, 'muted'));

    for (const process of mine) card.append(clientProcessRow(process, data));
    pane.append(card);
  }
}

// The four standings, in the order they matter on a client's page.
// "Not done here" last and explained, because an empty space where a
// standard should be is the thing somebody has to be able to read as
// a decision rather than as an oversight.
const PROCESS_STANDINGS = [
  {
    key: 'changed',
    name: 'Done differently here',
    note: 'This client departs from the standard. Open one to see which steps.',
  },
  {
    key: 'clientOnly',
    name: 'Only this client',
    note: 'Processes this client has that are not one of ours.',
  },
  { key: 'follows', name: 'Follows the standard', note: null },
  {
    key: 'notAdopted',
    name: 'Not done here',
    note: 'Standards nobody has adopted for this client. Not a failing on its own, but it should be a decision rather than a gap.',
  },
];

function clientProcessRow(process, data) {
  // Not adopted means there is nothing of this client's to open, so
  // the row is a statement rather than a link. A row that looks
  // clickable and is not is worse than one that does not.
  const adopted = Boolean(process.id);
  const el = document.createElement(adopted ? 'a' : 'div');
  el.className = adopted ? 'step clickable' : 'step is-quiet';

  const line = document.createElement('div');
  line.className = 'step-head';
  line.append(text('span', process.displayName ?? process.templateName ?? 'Untitled process', 'step-title'));

  // `changes` is the number. The chip used to read `${process.divergence}`,
  // which is an object and always truthy, so every adopted process
  // wore "[object Object] differences" whether it had any or not.
  if (process.changes > 0) {
    line.append(text('span',
      `${process.changes} difference${process.changes === 1 ? '' : 's'}`, 'chip warn'));
  }
  if (process.category) line.append(text('span', process.category, 'chip'));
  if (process.stepCount !== null && process.stepCount !== undefined) {
    line.append(text('span', `${process.stepCount} steps`, 'chip'));
  }
  el.append(line);

  if (process.divergenceText) el.append(text('div', process.divergenceText, 'step-detail'));

  if (adopted) {
    openable(el, routeHref('processes', process.id), () => {
      showView('processes', { load: false });
      openClientProcess(process.id);
    });
  }
  return el;
}

// Which outside systems know about this client. Four states, kept
// visibly apart, because "nothing is connected" and "we have not built
// that yet" are the two somebody would otherwise confuse, and only one
// of them is anybody's job today.
const INTEGRATION_STATE = {
  mapped: { word: 'joined', chip: 'chip ok' },
  connectedNotMapped: { word: 'not joined to this client', chip: 'chip warn' },
  notConnected: { word: 'not set up', chip: 'chip' },
  notBuilt: { word: 'nothing reads from it yet', chip: 'chip' },
};

function renderClientIntegrations(pane, data) {
  const result = data.integrations ?? { rows: [], active: 0, anyActive: false };
  // Read here, not in the loop: the loop has a local `state` of its own
  // for the chip, which shadows the application's. That cost a round of
  // "why is the button not drawn", so it is worth the line.
  const isAdmin = can('clients:setup');
  const self = data.client?.isSelf === true;

  const head = cpCard(null);
  head.append(text('h2', 'Connected systems'));
  head.append(text('p',
    'The outside systems that know about this client, and what each one is joined to. When a field on this client looks wrong, this is the page that says which system to go and fix.',
    'muted'));
  pane.append(head);

  if (!result.anyActive) {
    pane.append(cpEmpty(
      'No active integrations',
      'Nothing is currently joined to this client, so everything recorded about them was typed here by a person. The systems below say why each one is not.',
    ));
  }

  for (const row of result.rows) {
    const card = cpCard(null);
    const title = document.createElement('div');
    title.className = 'section-head';
    title.append(text('b', row.name));
    const state = INTEGRATION_STATE[row.state] ?? { word: row.state, chip: 'chip' };
    title.append(text('span', state.word, state.chip));
    if (row.category) title.append(text('span', row.category, 'chip'));
    card.append(title);
    card.append(text('p', row.detail, 'muted'));

    if (row.state === 'mapped') {
      card.append(cpFacts([
        [row.idLabel ?? 'Id', row.externalId ?? 'none', 'mono'],
        // Our own company's record is never confirmed against Halo, by
        // design, so a date here would be a sync that did not happen.
        // What it does bring in says when on its own screen. Every
        // other client's record is confirmed, so it keeps the date.
        ...(self ? [] : [['Last brought in', when(row.lastSyncedAt) ?? 'never synced',
          row.lastSyncedAt ? 'when' : 'when muted']]),
      ]));
      if (row.url) {
        const bar = document.createElement('div');
        bar.className = 'toolbar';
        bar.append(psaButton(row.url, `Open in ${row.name}`));
        card.append(bar);
      }
    }

    // The Halo join is typed rather than matched, so this is where it
    // is typed, for every client. A client documented here before it
    // was in the PSA is joined to it from this button.
    if (row.linkable && isAdmin) {
      const bar = document.createElement('div');
      bar.className = 'toolbar';
      const change = row.state === 'mapped';
      const label = self
        ? (change ? 'Change which Halo client is us' : 'Choose the Halo client')
        : (change ? 'Change the Halo client' : 'Join this client to Halo');
      bar.append(cpButton(label, () => openHaloLinkPicker(data.client, row.externalId)));
      if (change) {
        bar.append(cpButton('Unlink', () => unlinkFromHalo(data.client), 'small danger'));
      }
      card.append(bar);
    }
    pane.append(card);
  }
}

// Which Halo client this one is.
//
// A search rather than a dropdown, because the record somebody is
// looking for is often outside the import filter: a client being
// onboarded, or our own company, which lives in 156 Internal Use Only
// alongside "do not use" and three test companies.
//
// Nothing is matched by name. The search is how a person finds the
// row; choosing it is what writes it down, and what writing it down
// means is said out loud before it happens.
// onDone: what to redraw afterwards. The client page redraws itself,
// and the Mapping screen redraws itself, and neither should throw the
// other's user somewhere they did not ask to go.
async function openHaloLinkPicker(client, currentId, onDone = null) {
  const self = client.isSelf === true;
  const body = document.createElement('div');
  body.append(text('p',
    self
      ? 'Pick the Halo client that is us. Its sites, people and assets are then pulled in the same way a client\'s are. Our name, status and top level stay ours.'
      : `Pick the Halo client that is ${client.name}. From then on this is one record rather than two, and the import keeps it up to date.`,
    'muted'));

  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = 'Search Halo by name';
  body.append(input);

  const results = document.createElement('div');
  results.className = 'pick-list';
  body.append(results);

  const say = (message, className = 'muted') => {
    results.replaceChildren(text('p', message, className));
  };
  say('Type at least two letters.');

  const draw = (candidates) => {
    if (candidates.length === 0) {
      say('Halo returned nothing for that. It searches the client name.');
      return;
    }
    results.replaceChildren();
    for (const candidate of candidates) {
      const line = document.createElement('div');
      line.className = 'pick-row';
      const left = document.createElement('div');
      left.append(text('b', candidate.name));
      const facts = [`Halo id ${candidate.haloId}`];
      if (candidate.topLevelName) facts.push(candidate.topLevelName);
      if (candidate.inactive) facts.push('inactive in Halo');
      left.append(text('div', facts.join(' · '), 'muted'));
      // A top level the import does not bring in is the difference
      // between a link that pulls and a link that only points, and it
      // is not something to find out a day later.
      if (!candidate.inFilter) left.append(text('span', 'outside the import filter', 'chip warn'));
      line.append(left);
      line.append(String(candidate.haloId) === String(currentId ?? '')
        ? text('span', 'already linked', 'chip ok')
        : cpButton(self ? 'This is us' : 'This is them', () => confirmHaloLink(client, candidate, onDone)));
      results.append(line);
    }
  };

  let timer = null;
  let run = 0;
  input.addEventListener('input', () => {
    const term = input.value.trim();
    clearTimeout(timer);
    if (term.length < 2) {
      say('Type at least two letters.');
      return;
    }
    // Typed into, not hammered: one call when somebody stops typing.
    timer = setTimeout(async () => {
      const mine = (run += 1);
      say('Asking Halo...');
      try {
        const payload = await api(`/api/clients/halo/candidates?q=${encodeURIComponent(term)}`);
        // A slow answer to an old search must not land on a new one.
        if (mine !== run) return;
        draw(payload.candidates ?? []);
      } catch (err) {
        if (mine !== run) return;
        say(err.message, 'bad');
      }
    }, 350);
  });

  openModal(self ? 'Which Halo client is us' : `Which Halo client is ${client.name}`, body);
}

// What joining actually does, before it is done.
//
// Hand written beats imported everywhere else in this product. This is
// the one place somebody deliberately hands a record over, so it is
// the one place that has to say so in the words of this client: the
// name Halo has, the name we have, and which one wins from now on.
function confirmHaloLink(client, candidate, onDone = null) {
  const self = client.isSelf === true;
  const body = document.createElement('div');
  const lines = [];

  if (self) {
    lines.push(`Our own company becomes Halo client ${candidate.haloId}, ${candidate.name}. Its sites, people and assets are pulled from then on. Our name, status and top level stay ours, and no sync changes them.`);
  } else {
    lines.push(`${client.name} becomes Halo client ${candidate.haloId}, ${candidate.name}.`);
    if (candidate.name !== client.name) {
      lines.push(`The names differ. Halo calls it "${candidate.name}" and it is "${client.name}" here, and from now on Halo's is the one that wins.`);
    }
    if (client.source !== 'halo') {
      lines.push('This client was typed in here rather than imported. Joining it puts it in the import, so its name, top level and status come from Halo from the next run.');
    }
    if (!candidate.inFilter) {
      lines.push(`The import filter does not include ${candidate.topLevelName ?? 'that top level'}, so nothing will be pulled for it and the next preview will list it as in VersionFour but not in the filtered Halo set. The link still points somewhere, and Open in Halo still works.`);
    }
  }

  for (const line of lines) body.append(text('p', line, 'muted'));

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  actions.append(cpButton('Cancel', closeModal));
  actions.append(cpButton('Join them', async () => {
    try {
      await api(`/api/clients/${client.id}/halo`, {
        method: 'PUT',
        body: { haloId: candidate.haloId, version: client.version },
      });
      closeModal();
      toast(self
        ? `Our company is Halo client ${candidate.haloId}, ${candidate.name}`
        : `${client.name} is Halo client ${candidate.haloId}`, 'good');
      // Back to the section somebody was reading, which is now either
      // Overview or Connected systems.
      if (onDone) await onDone();
      else await openClient(client.id, state.client.section ?? 'integrations');
    } catch (err) {
      toast(err.message, 'bad');
    }
  }, 'small primary'));
  body.append(actions);
  openModal(self ? 'Link our company to Halo' : `Link ${client.name} to Halo`, body);
}

function unlinkFromHalo(client, onDone = null) {
  const self = client.isSelf === true;
  const body = document.createElement('div');
  body.append(text('p',
    self
      ? 'Unlinking stops anything further being pulled in for us. What has already been pulled stays, and keeps saying where it came from and when: deleting it is a separate decision, made on the records themselves.'
      : `Unlinking stops the import seeing ${client.name}, so nothing further is pulled in or kept up to date for it. What has already been pulled stays, and keeps saying where it came from and when.`,
    'muted'));
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  actions.append(cpButton('Cancel', closeModal));
  actions.append(cpButton('Unlink', async () => {
    try {
      await api(`/api/clients/${client.id}/halo?version=${client.version}`, { method: 'DELETE' });
      closeModal();
      toast(self
        ? 'Our company is no longer linked to Halo'
        : `${client.name} is no longer linked to Halo`, 'good');
      // Back to the section somebody was reading, which is now either
      // Overview or Connected systems.
      if (onDone) await onDone();
      else await openClient(client.id, state.client.section ?? 'integrations');
    } catch (err) {
      toast(err.message, 'bad');
    }
  }, 'small danger'));
  body.append(actions);
  openModal(self ? 'Unlink our company from Halo' : `Unlink ${client.name} from Halo`, body);
}

// Domains, Internet, VPN, Voice, Backups and the two application
// sections. All the same screen: the asset list, filtered to the types
// that section is about.
//
// Three empty states, because they are three different facts and a
// documentation platform that renders them the same has told a lie. No
// assets imported at all is a gap in what we have pulled. Assets imported
// but none of this type is a statement about the client. Assets whose
// type nobody has mapped are neither, and they are named, because a
// domain sitting in an unmapped Halo type is exactly the thing somebody
// would otherwise swear was missing.
async function renderTypedAssets(pane, data, section) {
  await ensureAssetTypes();
  const rows = assetsOfTypes(data.assets, section.types);
  const unmapped = (data.assets ?? []).filter((a) => !a.typeKey);

  // What EasyDMARC says about the same domains. Fetched rather than
  // computed here: the match is a rule, and a rule the browser works
  // out is a rule nobody can check.
  let dmarc = null;
  if (section.key === 'domains') {
    dmarc = await api(`/api/security/clients/${data.client.id}/domains`).catch(() => null);
  }
  const byAsset = new Map((dmarc?.rows ?? []).map((r) => [String(r.assetId), r]));

  const head = cpCard(null);
  head.append(text('h2', section.name));
  head.append(text('p',
    `The assets recorded against this client whose type is ${section.types.length > 1 ? 'one of' : ''} ${section.types.map(typeLabel).join(', ')}. Not a separate list: the same assets, asked a narrower question, so nothing has to be recorded twice.`,
    'muted'));
  // The section's own type is pre-picked when it has only one, which is
  // most of them. Nobody opening Certificates wants to be asked what
  // kind of thing they are adding.
  //
  // The label stays "one" rather than naming the type, because the type
  // names are the tenant's and a sentence built around one of them reads
  // however they wrote it: "Add ssl certificate by hand" was the first
  // attempt. The modal names it properly.
  const headBar = document.createElement('div');
  headBar.className = 'toolbar';
  headBar.append(cpButton('Add one by hand',
    () => addAssetByHand(data, {
      typeKey: section.types.length === 1 ? section.types[0] : null,
    })));
  head.append(headBar);
  pane.append(head);

  if (!data.assets.length) {
    pane.append(cpEmpty(
      'Nothing has been imported for this client yet',
      'No assets of any kind have been pulled in, so this says nothing about whether they have any. Admin, Integrations, HaloPSA, Assets is where that starts.',
    ));
    return;
  }

  if (!rows.length) {
    pane.append(cpEmpty(
      `No ${section.name.toLowerCase()} recorded`,
      `${data.assets.length} assets are recorded against this client and none of them is of this type.`,
    ));
  } else {
    const card = cpCard(null);
    card.className = 'card flush';
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    // The type's own fields, on the same rule the Assets screen uses:
    // only when every row is the one type, because a column blank for
    // two thirds of them reads as missing documentation rather than as
    // a question that does not apply.
    //
    // It is what makes Certificates worth being a section. A list of
    // certificate names says nothing; the date it stops working is the
    // whole reason somebody opened the page.
    const extra = oneTypeColumns(rows, data);
    const headings = ['Name', ...extra.map((c) => c.label), 'Type', 'Site', 'Status', 'Last synced', 'In Halo'];
    // Added only when a reading exists. An empty DMARC column on a
    // client nobody has synced would read as "no DMARC".
    if (dmarc?.read) headings.splice(4 + extra.length, 0, 'DMARC', 'Mail passing');
    for (const heading of headings) {
      hr.append(text('th', heading));
    }
    thead.append(hr);
    table.append(thead);
    const tbody = document.createElement('tbody');
    for (const asset of rows) {
      const tr = document.createElement('tr');
      tr.append(assetNameCell(asset));
      for (const column of extra) tr.append(fieldCell(column, asset.columnValues?.[column.key]));
      tr.append(text('td', asset.typeName ?? 'unmapped'));
      tr.append(text('td', asset.siteName ?? 'no site', asset.siteName ? '' : 'muted'));
      const status = document.createElement('td');
      status.append(statusChip(asset.status));
      tr.append(status);
      if (dmarc?.read) {
        const row = byAsset.get(String(asset.id)) ?? null;
        tr.append(dmarcCell(row));
        tr.append(dmarcMailCell(row));
      }
      tr.append(syncedCell(asset));
      const inHalo = document.createElement('td');
      if (asset.haloUrl) inHalo.append(outLink(asset.haloUrl, 'Open in Halo'));
      else inHalo.append(text('span', 'not from Halo', 'muted'));
      tr.append(inHalo);
      tbody.append(tr);
    }
    table.append(tbody);
    card.append(table);
    pane.append(card);
  }

  if (section.key === 'domains') renderDmarcExtras(pane, data, dmarc);

  if (unmapped.length) {
    const note = cpCard(null);
    const warn = document.createElement('div');
    warn.className = 'notice warn';
    warn.append(text('div',
      `${unmapped.length} of this client's assets have a Halo type nobody has mapped yet, so they are in Assets and cannot be in here.`));
    warn.append(text('div',
      'The type map is on Admin, Integrations, HaloPSA, Assets. Until a type is mapped, this section can only be honest about what it does not know.',
      'muted'));
    note.append(warn);
    pane.append(note);
  }
}

// Writing a thing down that no integration reports.
//
// Glyn, 08/12/2026: "assume integrations wont exist for every platform.
// Therefore, everything must have the ability to manually add it, with
// the fields we need."
//
// Three questions and no more: what kind of thing, what it is called,
// and which site. The fields come next, on the editor the record opens
// on, because a creation form that asks for everything is one nobody
// finishes. The record is written with source `hand`, which is what
// makes a later import raise a conflict against it rather than quietly
// win for being newer.
async function addAssetByHand(data, { typeKey = null } = {}) {
  await ensureAssetTypes();
  const types = state.assetTypes ?? [];
  if (!types.length) {
    toast('No asset types are set up yet', 'bad');
    return;
  }

  const form = document.createElement('div');
  form.className = 'form stack';

  // Grouped by the section the type appears in, because that is the
  // word the person has just been looking at on the rail.
  const type = document.createElement('select');
  const bySection = new Map();
  for (const row of types) {
    const key = row.sectionName ?? '';
    if (!bySection.has(key)) bySection.set(key, []);
    bySection.get(key).push(row);
  }
  for (const [name, rows] of [...bySection.entries()]
    .sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : a[0].localeCompare(b[0])))) {
    const group = document.createElement('optgroup');
    group.label = name === '' ? 'Only in Assets' : name;
    for (const row of rows.sort((a, b) => a.name.localeCompare(b.name))) {
      const option = document.createElement('option');
      option.value = row.id;
      option.textContent = row.name;
      if (typeKey && row.key === typeKey) option.selected = true;
      group.append(option);
    }
    type.append(group);
  }
  const typeLabelEl = document.createElement('label');
  typeLabelEl.append(text('span', 'What kind of thing'), type);
  form.append(typeLabelEl);

  const name = document.createElement('input');
  name.type = 'text';
  name.maxLength = 160;
  name.placeholder = 'What it is called in the real world';
  const nameLabel = document.createElement('label');
  nameLabel.append(text('span', 'Name'), name);
  form.append(nameLabel);

  // Optional, and only this client's. A thing nobody can place is still
  // worth writing down, so no site is an answer rather than a blocker.
  const site = document.createElement('select');
  const noSite = document.createElement('option');
  noSite.value = '';
  noSite.textContent = 'No site';
  site.append(noSite);
  for (const row of (data.sites ?? []).filter((s) => s.status === 'active')) {
    const option = document.createElement('option');
    option.value = row.id;
    option.textContent = row.name;
    site.append(option);
  }
  const siteLabel = document.createElement('label');
  siteLabel.append(text('span', 'Site'), site);
  form.append(siteLabel);

  form.append(text('p',
    'Written down by hand, and marked that way. An import that later finds the same thing raises a conflict for somebody to settle rather than overwriting what you typed.',
    'muted hint'));

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  const save = cpButton('Add it', async () => {
    const trimmed = name.value.replace(/\s+/g, ' ').trim();
    if (trimmed === '') { toast('It needs a name', 'bad'); return; }
    save.disabled = true;
    try {
      const { asset } = await api('/api/assets', {
        method: 'POST',
        body: {
          clientId: data.client.id,
          assetTypeId: type.value,
          name: trimmed,
          siteId: site.value === '' ? null : site.value,
        },
      });
      closeModal();
      toast(`${asset.name} written down`, 'ok');
      // Reopened rather than patched in: the asset list the rest of the
      // page is drawn from came down with the client, and a row added
      // to one copy and not the other is how a screen starts
      // disagreeing with itself.
      await openClient(data.client.id, state.client.section ?? 'assets');
      // Straight on to the fields, because the name alone is almost
      // never what somebody came to write down.
      await openAsset(asset.id);
    } catch (err) {
      save.disabled = false;
      toast(err.message, 'bad');
    }
  }, 'primary');
  bar.append(save);
  form.append(bar);

  openModal('Add something by hand', form);
}

// The type list is seeded in src/domain/assetTypes.js and then owned on
// screen, so the browser never hard codes a display name it could be
// wrong about: a key it has not been told about reads as itself.
function typeLabel(key) {
  const found = (state.assetTypes ?? []).find((t) => t.key === key);
  return found?.name ?? key.replace(/_/g, ' ');
}

// Fetched once per session, by anybody rather than only an administrator,
// because the client page needs the names and the type map behind them is
// an admin screen.
async function ensureAssetTypes(force = false) {
  if (!force && state.assetTypes?.length) return;
  try {
    state.assetTypes = (await api('/api/assets/types')).types ?? [];
  } catch {
    // It used to cost a nicer label and nothing else. Since the client
    // menu's sections are built from these, it now costs the sections
    // too: the rail draws Assets and Networks and stops. That is the
    // right failure. Every asset is still in Assets, which is where the
    // sections look anyway, so nothing is hidden that was not already
    // reachable, and a menu drawn from a guess would be worse.
  }
}

// A way into one asset. Assets were a table with no way in, which meant
// everything documented about a device had to live in somebody's head or
// in Halo.
// When a row was last brought in, in the vocabulary that fits it.
//
// A record somebody typed is not waiting on a sync, and "never synced"
// on a thing nothing syncs reads as overdue rather than as settled. The
// two cases are different facts, so they get different words.
function syncedCell(asset) {
  if (asset.source === 'hand' && !asset.lastSyncedAt) {
    return text('td', 'written here', 'when muted');
  }
  return text('td', when(asset.lastSyncedAt) ?? 'never synced', 'when muted');
}

function assetNameCell(asset) {
  const cell = document.createElement('td');
  const open = text('button', asset.name, 'row-open');
  open.type = 'button';
  open.addEventListener('click', () => openAsset(asset.id));
  cell.append(open);
  return cell;
}

// One asset: what it is, where it is, and the fields its type asks for.
// Opened over the client page and returning to whatever section it came
// from, because an asset is a thing you look at rather than a place you
// navigate to.
async function openAsset(id) {
  const pane = $('cp-pane');
  const cameFrom = state.client.section;
  pane.replaceChildren(text('p', 'Reading...', 'muted'));

  let detail;
  try {
    detail = await api(`/api/assets/${id}`);
  } catch (err) {
    pane.replaceChildren(text('p', err.message, 'muted'));
    return;
  }
  drawAsset(pane, detail, cameFrom);
}

function drawAsset(pane, detail, cameFrom) {
  const { asset, groups } = detail;
  pane.replaceChildren();

  const head = cpCard(null);
  const back = text('button', 'Back', 'link');
  back.type = 'button';
  back.addEventListener('click', () => showClientSection(cameFrom));
  head.append(back);
  head.append(text('h2', asset.name));

  const chips = document.createElement('div');
  chips.className = 'toolbar';
  chips.append(statusChip(asset.status));
  if (asset.typeName) chips.append(text('span', asset.typeName, 'chip'));
  else chips.append(text('span', `unmapped: Halo calls it ${asset.sourceTypeName ?? 'nothing'}`, 'chip warn'));
  if (asset.haloUrl) chips.append(psaButton(asset.haloUrl, 'Open in Halo'));
  head.append(chips);
  pane.append(head);

  const facts = cpCard('What it is');
  facts.append(cpFacts([
    ['Client', asset.clientName],
    ['Site', asset.siteName ?? 'no site recorded', asset.siteName ? '' : 'muted'],
    ['Inventory number', asset.inventoryNumber ?? 'none', asset.inventoryNumber ? 'mono' : 'mono muted'],
    ['Username', asset.username ?? 'none recorded', asset.username ? '' : 'muted'],
    ['Business owner', asset.businessOwner ?? 'none recorded', asset.businessOwner ? '' : 'muted'],
    ['Technical owner', asset.technicalOwner ?? 'none recorded', asset.technicalOwner ? '' : 'muted'],
    // Where it came from and when. The two facts that decide whether
    // anything above can be trusted at 2am.
    //
    // A record somebody typed is not waiting on a sync, so it does not
    // get a sync's vocabulary: "never synced" on a thing nothing syncs
    // reads as overdue, which is the opposite of the truth.
    ['From', asset.source === 'halo' ? 'HaloPSA'
      : asset.source === 'hand' ? 'written down here'
        : (asset.source ?? 'typed here')],
    ...(asset.source === 'hand' && !asset.lastSyncedAt
      ? [['Last brought in', 'nothing syncs this', 'when muted']]
      : [['Last brought in', when(asset.lastSyncedAt) ?? 'never synced',
        asset.lastSyncedAt ? 'when' : 'when muted']]),
  ]));
  pane.append(facts);

  // An asset with no VersionFour type has no fields to fill in, and the
  // reason is a mapping decision somebody has not taken rather than
  // anything about this device.
  if (!asset.assetTypeId) {
    pane.append(cpEmpty(
      'Nothing to fill in yet',
      `Nobody has mapped the Halo type "${asset.sourceTypeName ?? 'unknown'}" onto one of ours, so this asset has no fields. The type map is on Admin, Integrations, HaloPSA, Assets.`,
    ));
    return;
  }

  if (!groups.length) {
    pane.append(cpEmpty(
      `${asset.typeName} has no fields yet`,
      'Nobody has said what VersionFour captures about this kind of thing. An administrator sets that up once, on the Assets screen under Admin, and every asset of this type gets it.',
    ));
  } else {
    drawAssetFields(pane, detail, cameFrom);
  }

  // Where this certificate is installed, above the generic links,
  // because on a certificate it is the thing somebody came for.
  if (detail.installations) drawCertificateInstallations(pane, detail);

  // And the other direction on everything else: what breaks here.
  drawCertificatesHere(pane, detail);

  // Always drawn, even where there are no fields: how a thing relates to
  // the rest of the kit is documentation in its own right, and often the
  // only documentation there is.
  drawAssetLinks(pane, detail, cameFrom);
}

// --- where a certificate is installed ---------------------------------------
//
// Glyn, 08/12/2026: "I would also like to link SSL certificates to things
// like servers and applications and add notes as to where they are
// installed."
//
// The two questions this answers are both asked at 2am and neither is
// answerable from a list of certificates with dates on them.
//
//   from the certificate   if this lapses on Thursday, what stops working
//   from the server        what is going to break here when something expires

function confidenceLine(c) {
  const span = text('span', c.label, `chip ${c.severity ?? ''}`.trim());
  return span;
}

function drawCertificateInstallations(pane, detail) {
  const { asset, installations } = detail;
  const { installations: rows, counts } = installations;

  const card = cpCard(null);
  card.className = 'card installs';
  const h = document.createElement('h2');
  h.append(text('span', 'Where it is installed '));
  h.append(text('span', String(counts.places), counts.places ? 'chip' : 'chip warn'));
  card.append(h);

  if (!rows.length) {
    // Not an empty table. A certificate nobody has said anything about
    // is the normal state of a certificate that was just imported, and
    // the screen says what the answer would be worth rather than
    // pretending the question has been asked.
    card.append(text('p',
      'Nothing recorded, so nobody can say what stops working when this lapses. '
      + 'A wildcard lives on a load balancer and two web servers and a firewall, and each '
      + 'of those needs its own note: which binding, what breaks, who to ring.',
      'muted'));
  } else {
    if (counts.undocumented) {
      card.append(text('p',
        `${counts.undocumented} of these is somewhere nobody has documented yet. That is a `
        + 'real answer and also a prompt: that thing could be written down properly.', 'muted'));
    }
    for (const row of rows) {
      const block = document.createElement('div');
      block.className = 'install-row';

      const where = document.createElement('div');
      where.className = 'install-where';
      if (row.where.kind === 'asset') {
        const open = text('button', row.where.name, 'row-open');
        open.type = 'button';
        open.addEventListener('click', () => openAsset(row.where.id));
        where.append(open);
      } else {
        where.append(text('span', row.where.name, row.where.documented ? '' : 'mono'));
      }
      if (row.where.kind === 'system') where.append(text('span', 'a system', 'chip'));
      if (!row.where.documented) where.append(text('span', 'not documented', 'chip warn'));
      if (row.where.archived) where.append(text('span', 'archived', 'chip'));
      where.append(confidenceLine(row.confidence));
      block.append(where);

      if (row.note) block.append(text('p', row.note, 'install-note'));
      else {
        block.append(text('p',
          'No note. Which binding, and what stops working, is the part somebody needs at 2am.',
          'muted hint'));
      }

      const by = row.confirmedByName
        ? `Last confirmed by ${row.confirmedByName}, ${when(row.confirmedAt)}.`
        : 'Nobody has confirmed this.';
      block.append(text('p', by, 'muted hint'));

      const bar = document.createElement('div');
      bar.className = 'toolbar';
      // Confirming is its own act. Saying you went and looked is a
      // different claim from correcting the wording, so it is a
      // different button and a different line in the audit log.
      bar.append(cpButton('I have checked this', async () => {
        try {
          await api(`/api/assets/${asset.id}/installations/${row.id}`, {
            method: 'PUT', body: { confirm: true, version: row.version },
          });
          toast('Confirmed', 'ok');
          openAsset(asset.id);
        } catch (err) { toast(err.message, 'bad'); }
      }));
      bar.append(cpButton('Edit', () => installationDialog(asset, row)));
      bar.append(cpButton('Remove', async () => {
        if (!window.confirm(`Stop recording that ${asset.name} is installed on ${row.where.name}?`)) return;
        try {
          await api(`/api/assets/${asset.id}/installations/${row.id}`, {
            method: 'DELETE', body: { version: row.version },
          });
          toast('Removed', 'ok');
          openAsset(asset.id);
        } catch (err) { toast(err.message, 'bad'); }
      }));
      block.append(bar);
      card.append(block);
    }
  }

  card.append(cpButton('Say where it is installed', () => installationDialog(asset, null), 'small'));
  pane.append(card);
}

// The question asked during an outage, on the page of the thing that is
// having the outage.
function drawCertificatesHere(pane, detail) {
  const here = detail.certificatesHere;
  if (!here || here.certificates.length === 0) return;

  const card = cpCard(null);
  card.className = 'card installs';
  const h = document.createElement('h2');
  h.append(text('span', 'Certificates installed here '));
  h.append(text('span', String(here.counts.here), 'chip'));
  card.append(h);
  card.append(text('p', 'What stops working here when one of these lapses.', 'muted'));

  const table = document.createElement('table');
  const head = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const label of ['Certificate', 'Expires', 'Where exactly', 'Last confirmed']) {
    hr.append(text('th', label));
  }
  head.append(hr);
  table.append(head);

  const body = document.createElement('tbody');
  for (const row of here.certificates) {
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    const open = text('button', row.name, 'row-open');
    open.type = 'button';
    open.addEventListener('click', () => openAsset(row.certificateId));
    name.append(open);
    tr.append(name);

    const expires = document.createElement('td');
    if (row.expiresOn === null) {
      // Absent is not empty. No expiry recorded is not a certificate
      // that never expires.
      expires.append(text('span', 'not recorded', 'muted'));
    } else {
      expires.append(text('span', row.expiresOn));
      const days = row.daysLeft;
      const kind = days < 0 ? 'bad' : (days <= 30 ? 'warn' : '');
      expires.append(text('span', days < 0
        ? `${Math.abs(days)} days ago`
        : (days === 0 ? 'today' : `in ${days} days`), `detail ${kind}`.trim()));
    }
    tr.append(expires);

    tr.append(text('td', row.note ?? 'no note', row.note ? '' : 'muted'));

    const conf = document.createElement('td');
    conf.append(confidenceLine(row.confidence));
    tr.append(conf);
    body.append(tr);
  }
  table.append(body);
  card.append(table);
  pane.append(card);
}

async function installationDialog(asset, existing) {
  let options;
  try {
    options = await api(`/api/assets/${asset.id}/installations/options`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  const form = document.createElement('div');
  form.className = 'stack';

  const kind = document.createElement('select');
  for (const target of options.targets) {
    const option = document.createElement('option');
    option.value = target.key;
    option.textContent = target.label;
    kind.append(option);
  }
  const kindWrap = document.createElement('label');
  kindWrap.append(text('span', 'Where is it installed'), kind);
  form.append(kindWrap);
  const hint = text('p', '', 'muted hint');
  form.append(hint);

  const assetPick = document.createElement('select');
  for (const a of options.assets) {
    const option = document.createElement('option');
    option.value = a.id;
    option.textContent = a.typeName ? `${a.name} (${a.typeName})` : a.name;
    assetPick.append(option);
  }
  const assetWrap = document.createElement('label');
  assetWrap.append(text('span', 'Which one'), assetPick);

  const systemPick = document.createElement('select');
  for (const s of options.systems) {
    const option = document.createElement('option');
    option.value = s.id;
    option.textContent = s.name;
    systemPick.append(option);
  }
  const systemWrap = document.createElement('label');
  systemWrap.append(text('span', 'Which system'), systemPick);

  const locationBox = document.createElement('input');
  locationBox.type = 'text';
  locationBox.placeholder = 'The old Exchange box in the comms room';
  const locationWrap = document.createElement('label');
  locationWrap.append(text('span', 'Where'), locationBox);

  form.append(assetWrap, systemWrap, locationWrap);

  const note = document.createElement('textarea');
  note.rows = 4;
  note.placeholder = 'IIS binding on 443. The finance portal drops if this lapses. Ring Dave before touching it.';
  const noteWrap = document.createElement('label');
  noteWrap.append(text('span', 'What somebody needs to know'), note);
  form.append(noteWrap);

  // Named apart from the global show(), which takes an element id and
  // these are not in the document yet.
  const toggle = (node, visible) => { node.hidden = !visible; };
  const showKind = () => {
    hint.textContent = options.targets.find((t) => t.key === kind.value)?.hint ?? '';
    toggle(assetWrap, kind.value === 'asset');
    toggle(systemWrap, kind.value === 'system');
    toggle(locationWrap, kind.value === 'location');
  };
  kind.addEventListener('change', showKind);

  if (existing) {
    kind.value = existing.where.kind;
    if (existing.where.kind === 'asset') assetPick.value = existing.where.id;
    if (existing.where.kind === 'system') systemPick.value = existing.where.id;
    if (existing.where.kind === 'location') locationBox.value = existing.where.name;
    note.value = existing.note ?? '';
  } else if (options.assets.length === 0) {
    // Nothing documented to point at, so the honest default is typing.
    kind.value = 'location';
  }
  showKind();

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.append(cpButton(existing ? 'Save' : 'Write it down', async () => {
    const body = {
      installedOnAssetId: kind.value === 'asset' ? assetPick.value : null,
      installedOnSystemId: kind.value === 'system' ? systemPick.value : null,
      location: kind.value === 'location' ? locationBox.value : null,
      note: note.value,
    };
    try {
      if (existing) {
        await api(`/api/assets/${asset.id}/installations/${existing.id}`, {
          method: 'PUT', body: { ...body, version: existing.version },
        });
      } else {
        await api(`/api/assets/${asset.id}/installations`, { method: 'POST', body });
      }
      toast('Saved', 'ok');
      closeModal();
      openAsset(asset.id);
    } catch (err) {
      toast(err.payload?.error ?? err.message, 'bad');
    }
  }, 'primary'));
  form.append(bar);

  openModal(existing ? 'Where it is installed' : `Where is ${asset.name} installed?`, form);
}

// What this asset is to the others. One row per fact, read from this
// end: the iLO's page says it manages the server, the server's page
// says it is managed by the iLO, and there is one row behind both.
function drawAssetLinks(pane, detail, cameFrom) {
  const { asset, links = [], relations = [] } = detail;

  const card = cpCard(null);
  const h = document.createElement('h2');
  h.append(text('span', 'How it relates to other kit '));
  h.append(text('span', String(links.length), links.length ? 'chip' : 'chip warn'));
  card.append(h);

  if (!links.length) {
    card.append(text('p',
      'Nothing recorded. An out-of-band controller and the server it manages, a panel and the room system it is part of, a UPS and what it powers: all of that is documentation, and none of it comes from an import.',
      'muted'));
  } else {
    for (const group of groupLinksByLabel(links)) {
      const block = document.createElement('div');
      block.className = 'section-block';
      block.append(text('div', `This ${asset.typeName ?? 'asset'} ${group.label}`, 'intro'));
      for (const link of group.rows) {
        const row = document.createElement('div');
        row.className = 'link-row';
        const open = text('button', link.other.name ?? 'an asset', 'row-open');
        open.type = 'button';
        open.addEventListener('click', () => openAsset(link.other.id));
        row.append(open);
        if (link.other.typeName) row.append(text('span', link.other.typeName, 'chip'));
        if (link.note) row.append(text('span', link.note, 'muted'));
        // A link a machine inferred and a link somebody drew are
        // different claims, so the screen says which.
        if (link.source !== 'manual') row.append(text('span', `from ${link.source}`, 'chip'));
        row.append(cpButton('Remove', async () => {
          if (!window.confirm(`Remove "${asset.name} ${link.label} ${link.other.name}"?`)) return;
          try {
            await api(`/api/assets/${asset.id}/links/${link.id}`, { method: 'DELETE' });
            toast('Removed', 'ok');
            openAsset(asset.id);
          } catch (err) {
            toast(err.message, 'bad');
          }
        }));
        block.append(row);
      }
      card.append(block);
    }
  }

  card.append(cpButton('Link it to something', () => linkAssetDialog(asset, relations), 'small'));
  pane.append(card);
}

function groupLinksByLabel(links) {
  const groups = new Map();
  for (const link of links) {
    if (!groups.has(link.label)) groups.set(link.label, []);
    groups.get(link.label).push(link);
  }
  return [...groups.entries()].map(([label, rows]) => ({ label, rows }));
}

function linkAssetDialog(asset, relations) {
  const form = document.createElement('div');
  form.className = 'stack';

  const kind = document.createElement('select');
  for (const r of relations) {
    const option = document.createElement('option');
    option.value = r.key;
    option.textContent = `This ${asset.typeName ?? 'asset'} ${r.label}...`;
    kind.append(option);
  }
  const kindWrap = document.createElement('label');
  kindWrap.append(text('span', 'Relationship'), kind);
  form.append(kindWrap);

  const hint = text('p', '', 'muted hint');
  const showHint = () => {
    hint.textContent = relations.find((r) => r.key === kind.value)?.hint ?? '';
  };
  kind.addEventListener('change', showHint);
  showHint();
  form.append(hint);

  // A type ahead rather than a dropdown. This client has 1,053 assets
  // and a select with 1,053 options is a list nobody can use.
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Start typing the other asset’s name';
  const searchWrap = document.createElement('label');
  searchWrap.append(text('span', 'The other asset'), search);
  form.append(searchWrap);

  const results = document.createElement('div');
  results.className = 'pick-list';
  form.append(results);

  let chosen = null;
  const chosenLine = text('p', 'Nothing chosen yet.', 'muted');
  form.append(chosenLine);

  // Only this client's assets, which is also the rule the server
  // enforces: a link across two clients would be a way to see an asset
  // belonging to a client somebody cannot open.
  const pool = (state.client?.data?.assets ?? []).filter((a) => a.id !== asset.id);

  const draw = () => {
    const term = search.value.trim().toLowerCase();
    results.replaceChildren();
    if (term.length < 2) {
      results.append(text('p', `Type at least two letters. ${pool.length} assets to choose from.`, 'muted'));
      return;
    }
    const found = pool.filter((a) => a.name.toLowerCase().includes(term)).slice(0, 12);
    if (!found.length) {
      results.append(text('p', 'Nothing matches, among this client’s assets.', 'muted'));
      return;
    }
    for (const candidate of found) {
      const pick = text('button', `${candidate.name}, ${candidate.typeName ?? 'unmapped'}`, 'row-open');
      pick.type = 'button';
      pick.addEventListener('click', () => {
        chosen = candidate;
        chosenLine.textContent = `Chosen: ${candidate.name}`;
        chosenLine.className = '';
      });
      results.append(pick);
    }
  };
  search.addEventListener('input', draw);
  draw();

  const note = document.createElement('input');
  note.type = 'text';
  note.maxLength = 500;
  note.placeholder = 'Optional. Why, or anything worth knowing';
  const noteWrap = document.createElement('label');
  noteWrap.append(text('span', 'Note'), note);
  form.append(noteWrap);

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.append(cpButton('Link them', async () => {
    if (!chosen) { toast('Choose the other asset first', 'bad'); return; }
    try {
      await api(`/api/assets/${asset.id}/links`, {
        method: 'POST',
        body: { toAssetId: chosen.id, relation: kind.value, note: note.value },
      });
      closeModal();
      toast('Linked', 'ok');
      openAsset(asset.id);
    } catch (err) {
      toast(err.payload?.error ?? err.message, 'bad');
    }
  }, 'primary'));
  form.append(bar);

  openModal(`Link ${asset.name} to something`, form);
}

// The system of record, as a person would name it. A source nobody has
// put here falls back to its own key rather than to a blank, because a
// field whose origin cannot be named is a field nobody will trust.
const IMPORT_SOURCES = {
  halo: 'Halo',
  synergy: 'Synergy Wholesale',
  ninja: 'NinjaRMM',
  // The server, not the company that sells it. VentraIP own the VPS and
  // have no API; the cPanel and WHM on it is what we actually read.
  whm: 'cPanel & WHM',
};

function drawAssetFields(pane, detail, cameFrom) {
  const { asset, groups, completeness: done } = detail;
  // What a person typed. The box holds this and only this, so pressing
  // Save can never turn a value Halo gave us into one somebody claims to
  // have typed.
  const values = asset.fields ?? {};
  const resolved = detail.values ?? {};
  // What was in each box when the form was drawn, and where it came
  // from. Save reads this to tell a value somebody typed from one the
  // import put there, which is the whole reason the box can be filled in
  // at all.
  const drawn = new Map();

  const card = cpCard(null);
  card.classList.add('asset-fields');
  const h = document.createElement('h2');
  h.append(text('span', `What we have recorded `));
  // Half documented and fully documented must not look the same.
  h.append(text('span', `${done.answered} of ${done.total}`,
    `chip ${done.answered === done.total ? 'ok' : 'warn'}`));
  card.append(h);
  if (done.missingRequired.length) {
    card.append(text('p', `Still needed: ${done.missingRequired.join(', ')}.`, 'muted'));
  }

  // Said once, at the top, rather than seven times down the form.
  //
  // Every imported field used to carry the source, the date and "type
  // over it to record something different", which on a domain is the
  // same sentence six times in a column. What changes per field is
  // which field over there it came from, so that is all a field says.
  // The source and when it was read are the same for all of them, and
  // belong where they are read once.
  const importedHere = Object.values(resolved).filter((v) => v.imported);
  if (importedHere.length > 0) {
    const sources = [...new Set(importedHere
      .map((v) => IMPORT_SOURCES[v.imported.source] ?? v.imported.source ?? 'an import'))];
    const read = when(importedHere[0].imported.fetchedAt ?? asset.lastSyncedAt);
    const note = document.createElement('p');
    note.className = 'muted hint';
    note.append(text('span', `${importedHere.length} of these came from ${sources.join(' and ')}`, 'origin'));
    // Not synced is not up to date, so the date is on the screen or its
    // absence is.
    note.append(text('span', read
      ? `, read ${read}. Type over any of them to record something different, and what you type wins from then on.`
      : `. Nothing records when they were read. Type over any of them to record something different, and what you type wins from then on.`));
    card.append(note);
  }

  const inputs = new Map();
  for (const group of groups) {
    if (group.section) card.append(text('h3', group.section));
    for (const field of group.fields) {
      const wrap = document.createElement('label');
      const name = document.createElement('span');
      name.append(text('span', field.label));
      if (field.required) name.append(text('span', ' required', 'chip warn'));
      wrap.append(name);

      let input;
      if (field.fieldType === 'longtext') {
        input = document.createElement('textarea');
        input.rows = 4;
      } else if (field.fieldType === 'select') {
        input = document.createElement('select');
        // Unanswered is a real state and needs its own option, or the
        // first choice becomes an answer nobody gave.
        const blank = document.createElement('option');
        blank.value = '';
        blank.textContent = 'not answered';
        input.append(blank);
        for (const option of field.options ?? []) {
          const o = document.createElement('option');
          o.value = option;
          o.textContent = option;
          input.append(o);
        }
      } else if (field.fieldType === 'boolean') {
        input = document.createElement('select');
        for (const [value, labelText] of [['', 'not answered'], ['true', 'Yes'], ['false', 'No']]) {
          const o = document.createElement('option');
          o.value = value;
          o.textContent = labelText;
          input.append(o);
        }
      } else {
        input = document.createElement('input');
        input.type = field.fieldType === 'number' ? 'number'
          : (field.fieldType === 'date' ? 'date' : 'text');
      }

      const from = resolved[field.key] ?? null;
      // What the box shows.
      //
      // Glyn, 08/12/2026, looking at bourkes.com.au: "I see it is not
      // updating the registrar. I would imagine that field on the domain
      // would be updated, same with the auto renew and expires on."
      //
      // It had been updated. The box was empty because it only ever held
      // what somebody typed, and the registrar's value sat in grey text
      // underneath it. That is the right rule drawn the wrong way round:
      // a record that holds an expiry date must not look like a record
      // that does not, and a form full of empty boxes is exactly what a
      // blank record looks like.
      //
      // So the box shows the value whoever it came from, and Save knows
      // the difference: an imported value the person did not touch is
      // not sent, so it is never stored as something they typed. The
      // invariant is kept in the save rather than in the emptiness.
      const typed = values[field.key];
      const hasTyped = typed !== undefined && typed !== null;
      const importedShown = from?.imported && from.imported.value !== null
        && from.imported.value !== undefined
        ? String(from.imported.value)
        : null;
      const shownValue = hasTyped ? String(typed) : importedShown;
      if (shownValue !== null) input.value = shownValue;
      // A value nobody typed is drawn as the import's, not as the
      // person's, so the two never look like the same kind of fact.
      if (!hasTyped && shownValue !== null) input.classList.add('from-import');
      drawn.set(field.key, { shown: input.value, hadTyped: hasTyped });

      inputs.set(field.key, { field, input });
      wrap.append(input);
      if (field.help) wrap.append(text('span', field.help, 'muted hint'));

      // Where the value came from, said on screen. The system of record
      // is named so that when it is wrong, somebody knows which system to
      // go and fix.
      if (from?.imported) {
        // The system of record, named. It was hardcoded to Halo until
        // 08/12/2026, which was true while Halo was the only import and
        // became a lie the moment the registrar wrote an expiry date:
        // every field said Halo and the wrong system would have been
        // the one somebody went to fix.
        const who = IMPORT_SOURCES[from.imported.source] ?? from.imported.source ?? 'the import';
        const line = document.createElement('span');
        line.className = 'muted hint source';
        if (from.origin === 'imported') {
          // Just which field over there. Who, and when, are said once
          // at the top of the card.
          line.append(text('span', who, 'origin'));
          line.append(text('span', `, ${from.imported.sourceLabel}`));
        } else {
          const theirs = from.imported.value === true ? 'Yes'
            : (from.imported.value === false ? 'No'
              : (from.imported.value ?? from.imported.raw));
          line.append(text('span', `Yours. ${who} says `, 'origin'));
          line.append(text('span', String(theirs), 'mono'));
          line.append(text('span', from.conflict
            ? ', and the two disagree.'
            : '.'));
        }
        if (from.imported.problem) {
          line.append(text('span', ` ${who} sent "${from.imported.raw}", which is not ${field.fieldType === 'date' ? 'a date' : 'usable here'}.`));
        }
        wrap.append(line);
      }
      card.append(wrap);
    }
  }

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  const save = cpButton('Save', async () => {
    save.disabled = true;
    // Hand written beats imported, and typedValues is where that stays
    // true now that the box can show an imported value. Its own file,
    // so the rule has a test that does not need a browser.
    const now = {};
    for (const [key, { input }] of inputs) now[key] = input.value;
    const payload = typedValues(drawn, now);
    try {
      await api(`/api/assets/${asset.id}/fields`, {
        method: 'PUT', body: { values: payload, version: asset.version },
      });
      toast('Saved', 'ok');
      openAsset(asset.id);
    } catch (err) {
      toast(err.payload?.error ?? err.message, 'bad');
      save.disabled = false;
    }
  }, 'primary');
  bar.append(save);
  card.append(bar);
  pane.append(card);
}

// Statuses, named the way the rest of the product names them. Archived is
// on the list rather than hidden: an asset archived when a client was
// offboarded still has documents and links hanging off it, and a screen
// that cannot show it reads as though somebody deleted it.
const ASSET_STATUS_FILTERS = [
  { key: 'all', label: 'all', match: () => true },
  { key: 'active', label: 'active', match: (a) => a.status === 'active' },
  { key: 'inactive', label: 'inactive', match: (a) => a.status === 'inactive' },
  { key: 'archived', label: 'archived', match: (a) => a.status === 'archived' },
];

state.clientAssets = { status: 'all', type: null, q: '' };

// The type as a person would name it: ours where it is mapped, the
// vendor's where it is not, and never a blank that reads as untyped.
function assetTypeOf(asset) {
  if (asset.typeName) return { key: `ours:${asset.typeName}`, name: asset.typeName, mapped: true };
  if (asset.sourceTypeName) {
    return { key: `halo:${asset.sourceTypeName}`, name: asset.sourceTypeName, mapped: false };
  }
  return { key: 'none', name: 'no type at all', mapped: false };
}

// The columns a list earns by showing nothing but one type. Empty when
// the rows are mixed, because a column blank for two thirds of them
// reads as missing documentation rather than as a question that does
// not apply to a server.
function oneTypeColumns(rows, data) {
  const types = new Set(rows.map((a) => a.assetTypeId ?? null));
  if (types.size !== 1) return [];
  const [only] = [...types];
  if (!only) return [];
  return data.assetColumns?.[only] ?? [];
}

// One value in a list, drawn as what it is.
//
// Absent is not empty, and here that matters more than usual: a domain
// with no expiry on screen is either one we have not read or one whose
// registrar told us nothing, and neither is a domain that does not
// expire. A blank cell would say the third.
function fieldCell(column, resolved) {
  const td = document.createElement('td');
  const value = resolved?.value;
  if (value === null || value === undefined || value === '') {
    td.append(text('span', 'not recorded', 'muted'));
    return td;
  }
  if (column.fieldType === 'boolean') {
    // The flag that started all of this. Off is a finding, not a value.
    td.append(text('span', value ? 'Yes' : 'No', value ? 'chip' : 'chip bad'));
  } else if (column.fieldType === 'date') {
    td.append(text('span', String(value)));
    const days = daysUntil(String(value));
    if (days !== null) {
      const kind = days < 0 ? 'bad' : (days <= 30 ? 'warn' : '');
      td.append(text('span', days < 0
        ? `${Math.abs(days)} days ago`
        : (days === 0 ? 'today' : `in ${days} days`), `detail ${kind}`.trim()));
    }
  } else {
    td.append(text('span', String(value)));
  }
  // Whose fact this is, where the two can differ. A value somebody typed
  // and one a vendor sent are different kinds of thing and the list says
  // so rather than flattening them.
  if (resolved?.origin === 'typed') td.append(text('span', 'typed here', 'detail'));
  return td;
}

// One function behind both the counts and the table, so a chip can never
// promise a number the table does not show.
function filterClientAssets(assets, filter) {
  const status = ASSET_STATUS_FILTERS.find((f) => f.key === filter.status)
    ?? ASSET_STATUS_FILTERS[0];
  const q = filter.q.trim().toLowerCase();
  return assets.filter((asset) => {
    if (!status.match(asset)) return false;
    if (filter.type !== null && assetTypeOf(asset).key !== filter.type) return false;
    if (q === '') return true;
    return [asset.name, asset.inventoryNumber, asset.siteName, assetTypeOf(asset).name]
      .some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
  });
}

async function renderClientAssets(pane, data) {
  const head = cpCard(null);
  head.append(text('h2', 'Assets'));
  const headBar = document.createElement('div');
  headBar.className = 'toolbar';
  headBar.append(cpButton('Add one by hand', () => addAssetByHand(data)));
  head.append(headBar);
  pane.append(head);

  // What Huntress has an agent on. Fetched rather than computed here:
  // which machine is which asset is a rule, and a rule the browser
  // works out is a rule nobody can check.
  const agents = await api(`/api/security/clients/${data.client.id}/agents`).catch(() => null);

  if (!data.assets.length) {
    head.append(text('p',
      'Assets are imported from Halo on Admin, Integrations, HaloPSA, Assets, or written down here by hand.',
      'muted'));
    pane.append(cpEmpty(
      'No assets recorded for this client',
      'Nothing has been imported against them. That is what we have not pulled, not a statement that they have no devices.',
    ));
    // Still drawn: Huntress may be protecting machines nobody here
    // has written down, and that is exactly the case worth seeing on
    // a client with no assets at all.
    renderAgentOverlay(pane, agents);
    return;
  }

  const filter = state.clientAssets;
  const redraw = () => { showClientSection('assets'); };

  // Counts over everything, not over what is currently on show, because a
  // filtered count is a number that changes when you look at it.
  const counts = document.createElement('div');
  counts.className = 'stat-row';
  for (const option of ASSET_STATUS_FILTERS) {
    const n = data.assets.filter(option.match).length;
    const tile = stat(n, option.label,
      option.key === 'inactive' && n > 0 ? 'warn' : '');
    tile.classList.add('is-filter');
    tile.setAttribute('role', 'button');
    tile.tabIndex = 0;
    tile.setAttribute('aria-pressed', String(filter.status === option.key));
    // A filter that would empty the table is still drawn, so the nought
    // can be read, and refuses the click rather than showing a blank
    // screen somebody then has to undo.
    if (n === 0 && option.key !== 'all') tile.classList.add('is-empty');
    else {
      const pick = () => {
        filter.status = filter.status === option.key ? 'all' : option.key;
        redraw();
      };
      tile.addEventListener('click', pick);
      tile.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
      });
    }
    counts.append(tile);
  }
  head.append(counts);

  // By type, biggest first, because that is the order somebody looking for
  // the servers scans in.
  const tallies = new Map();
  for (const asset of data.assets) {
    const type = assetTypeOf(asset);
    const row = tallies.get(type.key) ?? { ...type, n: 0 };
    row.n += 1;
    tallies.set(type.key, row);
  }
  const byType = [...tallies.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));

  if (byType.length > 1) {
    const types = document.createElement('div');
    types.className = 'stat-row';
    const everything = stat(data.assets.length, 'every type');
    everything.classList.add('is-filter');
    everything.setAttribute('role', 'button');
    everything.tabIndex = 0;
    everything.setAttribute('aria-pressed', String(filter.type === null));
    everything.addEventListener('click', () => { filter.type = null; redraw(); });
    types.append(everything);

    for (const row of byType) {
      // A type nobody has mapped is named with Halo's word for it and
      // marked, rather than quietly reading like one of ours.
      const tile = stat(row.n, row.mapped ? row.name : `${row.name} (Halo)`,
        row.mapped ? '' : 'warn');
      tile.classList.add('is-filter');
      tile.setAttribute('role', 'button');
      tile.tabIndex = 0;
      tile.setAttribute('aria-pressed', String(filter.type === row.key));
      const pick = () => {
        filter.type = filter.type === row.key ? null : row.key;
        redraw();
      };
      tile.addEventListener('click', pick);
      tile.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
      });
      types.append(tile);
    }
    head.append(types);
  }

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Name, inventory number or site';
  search.setAttribute('aria-label', "Search this client's assets");
  search.value = filter.q;
  search.addEventListener('input', () => {
    filter.q = search.value;
    redraw();
    // Redrawing replaces the box, so the caret goes back where it was.
    const again = pane.querySelector('input[type="search"]');
    if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
  });
  bar.append(search);
  if (filter.status !== 'all' || filter.type !== null || filter.q !== '') {
    bar.append(cpButton('Clear the filter', () => {
      state.clientAssets = { status: 'all', type: null, q: '' };
      redraw();
    }));
  }
  head.append(bar);

  const shown = filterClientAssets(data.assets, filter);
  head.append(text('p', shown.length === data.assets.length
    ? `${data.assets.length} recorded.`
    : `Showing ${shown.length} of ${data.assets.length}.`, 'muted'));

  if (shown.length === 0) {
    // Not the same empty state as a client with no assets, and it must
    // not read like one.
    pane.append(cpEmpty(
      'Nothing matches that filter',
      `This client has ${data.assets.length} assets. None of them match what is picked above.`,
    ));
    // The filter is about the table above, not about what Huntress
    // sees, so the overlay stays rather than vanishing with the rows.
    renderAgentOverlay(pane, agents);
    return;
  }

  // The type's own fields as columns, but only when the list is showing
  // one type.
  //
  // Glyn, 08/12/2026: "would be nice to have the registrar in the
  // overview so you can see all domains at a glance."
  //
  // Mixed types cannot have them. A server has no registrar and a
  // certificate has no site, so a column that is blank for two thirds of
  // the rows is worse than no column: it reads as missing documentation
  // rather than as a question that does not apply.
  const extra = oneTypeColumns(shown, data);

  const card_ = cpCard(null);
  card_.className = 'card flush asset-list';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const heading of ['Name', ...extra.map((c) => c.label), 'Type', 'Site', 'Status', 'Last synced', 'In Halo']) {
    hr.append(text('th', heading));
  }
  thead.append(hr);
  table.append(thead);
  const tbody = document.createElement('tbody');
  for (const asset of shown) {
    const tr = document.createElement('tr');
    tr.append(assetNameCell(asset));
    for (const column of extra) tr.append(fieldCell(column, asset.columnValues?.[column.key]));
    const type = assetTypeOf(asset);
    tr.append(text('td', type.mapped ? type.name : `${type.name} (Halo)`,
      type.mapped ? '' : 'muted'));
    tr.append(text('td', asset.siteName ?? 'no site', asset.siteName ? '' : 'muted'));
    const status = document.createElement('td');
    status.append(statusChip(asset.status));
    tr.append(status);
    tr.append(syncedCell(asset));
    const inHalo = document.createElement('td');
    if (asset.haloUrl) inHalo.append(outLink(asset.haloUrl, 'Open in Halo'));
    else inHalo.append(text('span', 'not from Halo', 'muted'));
    tr.append(inHalo);
    tbody.append(tr);
  }
  table.append(tbody);
  card_.append(table);
  pane.append(card_);

  // After the table, so the list somebody came for is the first thing
  // on the screen.
  renderAgentOverlay(pane, agents);
}

// --- a client's own people ----------------------------------------------------
//
// Contacts, not accounts. Nothing on this screen can sign in, and the
// screen says so once rather than leaving somebody to wonder.

async function renderClientContacts(pane, data) {
  const head = cpCard(null);
  head.append(text('h2', 'Users'));
  head.append(text('p',
    'The people who work at this client. Pulled from HaloPSA, and typed here where Halo does not know. None of them can sign in to VersionFour: this is a contact list, not accounts.',
    'muted'));
  pane.append(head);

  let contacts;
  try {
    contacts = (await api(`/api/contacts/clients/${data.client.id}`)).contacts;
  } catch (err) {
    pane.append(text('p', err.message, 'muted'));
    return;
  }

  state.client.counts.users = contacts.filter((c) => !c.haloInactive).length;
  drawClientNav();

  const actions = document.createElement('div');
  actions.className = 'toolbar';
  actions.append(cpButton('Add somebody', () => editContact(null, data)));
  head.append(actions);

  if (!contacts.length) {
    pane.append(cpEmpty(
      'Nobody recorded here yet',
      'Which is not the same as this client having nobody. Run the Users import under Admin, Integrations, HaloPSA, or add somebody by hand.',
    ));
    return;
  }

  // Somebody Halo says has left is kept and dimmed rather than dropped.
  // Who used to be the contact is a real question.
  const gone = contacts.filter((c) => c.haloInactive);
  const here = contacts.filter((c) => !c.haloInactive);
  const showGone = state.client.showFormerContacts === true;

  if (gone.length) {
    const bar = document.createElement('div');
    bar.className = 'toolbar';
    bar.append(text('span',
      showGone
        ? `Showing all ${contacts.length}, including ${gone.length} Halo says have left`
        : `${gone.length} of ${contacts.length} have left, according to Halo, and are hidden`,
      'muted'));
    bar.append(cpButton(showGone ? 'Hide them' : 'Show them anyway', () => {
      state.client.showFormerContacts = !showGone;
      showClientSection('users');
    }));
    head.append(bar);
  }

  const card = cpCard(null);
  card.className = 'card flush';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of ['Name', 'Job title', 'Email', 'Phone', 'Site', 'In Halo', '']) hr.append(text('th', h));
  thead.append(hr);
  table.append(thead);
  const tbody = document.createElement('tbody');

  for (const contact of (showGone ? contacts : here)) {
    const tr = document.createElement('tr');
    if (contact.haloInactive) tr.className = 'is-retired';

    const nameCell = document.createElement('td');
    const line = document.createElement('div');
    line.className = 'who-line';
    line.append(text('strong', contact.name));
    // Halo's own flag, kept rather than collapsed, because somebody there
    // decided it and losing it means somebody decides it again here.
    if (contact.isKeyContact) line.append(text('span', 'key contact', 'chip ok'));
    if (contact.haloInactive) line.append(text('span', 'has left', 'chip warn'));
    if (contact.isServiceAccount) line.append(text('span', 'service account', 'chip'));
    nameCell.append(line);
    tr.append(nameCell);

    tr.append(text('td', contact.jobTitle ?? 'none recorded', contact.jobTitle ? '' : 'muted'));

    // An address is worth clicking. One that is missing says so.
    const emailCell = document.createElement('td');
    if (contact.email) {
      const a = document.createElement('a');
      a.href = `mailto:${contact.email}`;
      a.textContent = contact.email;
      a.className = 'mono';
      emailCell.append(a);
    } else {
      emailCell.append(text('span', contact.source === 'halo' ? 'none in Halo' : 'none recorded', 'muted'));
    }
    tr.append(emailCell);

    const phones = [contact.phone, contact.mobile].filter(Boolean);
    tr.append(text('td', phones.join(' / ') || 'none recorded', phones.length ? 'mono' : 'muted'));
    tr.append(text('td', contact.siteName ?? 'no site', contact.siteName ? '' : 'muted'));

    // Where this came from, every time it is read, and a way back to it.
    // The address is this tenant's own Halo, from the connector, so the
    // link works for whoever is connected rather than only for us.
    const from = document.createElement('td');
    if (contact.haloUrl) {
      const a = document.createElement('a');
      a.href = contact.haloUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = `Open in Halo`;
      from.append(a);
      from.append(text('div', when(contact.lastFetchedAt) ?? 'never fetched',
        contact.lastFetchedAt ? 'when muted' : 'unwritten'));
    } else if (contact.source === 'halo') {
      // From Halo, but no address configured to link back to.
      from.append(text('span', 'Halo', 'chip'));
      from.append(text('div', when(contact.lastFetchedAt) ?? 'never fetched', 'when muted'));
    } else {
      from.append(text('span', 'typed here', 'chip ok'));
      from.append(text('div', 'Halo does not know about them', 'muted'));
    }
    tr.append(from);

    const act = document.createElement('td');
    act.append(cpButton('Edit', () => editContact(contact, data)));
    act.append(cpButton('Remove', () => deleteContact(contact)));
    tr.append(act);
    tbody.append(tr);
  }
  table.append(tbody);
  card.append(table);
  pane.append(card);
}

async function editContact(contact, data) {
  const body = document.createElement('div');
  body.className = 'form';

  const fromHalo = contact?.source === 'halo';
  if (fromHalo) {
    const note = document.createElement('div');
    note.className = 'notice';
    note.textContent = 'This person came from Halo. Anything you change here is overwritten the next time the contacts import runs, so the lasting fix is in Halo. The note is yours and is never touched.';
    body.append(note);
  }

  const field = (label, value = '', type = 'text') => {
    const wrap = document.createElement('label');
    wrap.append(text('span', label));
    const input = document.createElement('input');
    input.type = type;
    input.value = value ?? '';
    wrap.append(input);
    body.append(wrap);
    return input;
  };

  const name = field('Name', contact?.name ?? '');
  const jobTitle = field('Job title', contact?.jobTitle ?? '');
  const email = field('Email', contact?.email ?? '', 'email');
  const phone = field('Phone', contact?.phone ?? '');
  const mobile = field('Mobile', contact?.mobile ?? '');

  const siteWrap = document.createElement('label');
  siteWrap.append(text('span', 'Site'));
  const site = document.createElement('select');
  const none = text('option', 'No site');
  none.value = '';
  site.append(none);
  for (const row of data.sites ?? []) {
    const option = document.createElement('option');
    option.value = row.id;
    option.textContent = row.name;
    if (contact?.siteId === row.id) option.selected = true;
    site.append(option);
  }
  siteWrap.append(site);
  body.append(siteWrap);

  const keyWrap = document.createElement('label');
  keyWrap.className = 'checkbox';
  const key = document.createElement('input');
  key.type = 'checkbox';
  key.checked = contact?.isKeyContact === true;
  keyWrap.append(key, text('span', 'A key contact'));
  body.append(keyWrap);

  const notesWrap = document.createElement('label');
  notesWrap.append(text('span', 'Notes, ours rather than Halo\'s'));
  const notes = document.createElement('textarea');
  notes.rows = 3;
  notes.value = contact?.notes ?? '';
  notesWrap.append(notes);
  body.append(notesWrap);

  if (!contact) {
    body.append(text('p',
      'Somebody typed here is somebody Halo does not know about, which means the service desk will not see them. Better to add them in Halo and let the import bring them across.',
      'muted'));
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const save = text('button', contact ? 'Save' : 'Add them', 'primary');
  save.type = 'button';
  save.addEventListener('click', async () => {
    if (!name.value.trim()) return toast('A contact needs a name', 'bad');
    const payload = {
      name: name.value.trim(),
      jobTitle: jobTitle.value.trim() || null,
      email: email.value.trim() || null,
      phone: phone.value.trim() || null,
      mobile: mobile.value.trim() || null,
      siteId: site.value || null,
      isKeyContact: key.checked,
      notes: notes.value.trim() || null,
    };
    try {
      if (contact) {
        await api(`/api/contacts/${contact.id}`, {
          method: 'PATCH', body: { ...payload, version: contact.version },
        });
      } else {
        await api(`/api/contacts/clients/${data.client.id}`, { method: 'POST', body: payload });
      }
      closeModal();
      toast('Saved', 'ok');
      showClientSection('users');
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  actions.append(save);
  body.append(actions);
  openModal(contact ? contact.name : 'Somebody new', body);
}

async function deleteContact(contact) {
  const warning = contact.source === 'halo'
    ? `Remove ${contact.name}? They came from Halo, so the next contacts import will bring them back. Removing them in Halo is the lasting fix.`
    : `Remove ${contact.name}? They were typed here, so this is the only copy.`;
  if (!window.confirm(warning)) return;
  try {
    await api(`/api/contacts/${contact.id}?version=${contact.version}`, { method: 'DELETE' });
    toast('Removed', 'ok');
    showClientSection('users');
  } catch (err) {
    toast(err.message, 'bad');
  }
}

// --- one site ---------------------------------------------------------------
//
// A site is where the work physically happens, so it gets a page rather
// than a row in a table: how to get in, who to ring, what network is
// here, what is racked here.
//
// The rule the whole page turns on is the split the server does. What
// is filed to this site is this site's. What is filed to no site is the
// client's and might be here, said in those words rather than drawn as
// though somebody had checked.

async function openSite(siteId) {
  state.client.site = siteId;
  // A toggle belongs to the site it was set on, the same way a filter
  // belongs to the client it was set on.
  state.client.siteAllContacts = false;
  state.client.siteAllAssets = false;
  state.client.siteWriting = false;
  return showClientSection('sites');
}

function closeSite() {
  state.client.site = null;
  return showClientSection('sites');
}

function siteUnfiled(pane, { one, many }, rows, onOpen) {
  if (!rows.length) return;
  const card = cpCard(null);
  card.append(text('h2', 'Recorded for the client, with no site', 'sub'));
  card.append(text('p', unfiledSentenceFor(one, many, rows.length), 'muted'));
  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.append(cpButton(`Open ${many} for the whole client`, onOpen));
  card.append(bar);
  pane.append(card);
}

// The same sentence the server's domain module writes, kept here too
// because this one is for a screen and crossing the wire for a string
// would be silly. If they ever disagree, the test on the pure one wins.
function unfiledSentenceFor(one, many, n) {
  return `${n} ${n === 1 ? one : many} ${n === 1 ? 'is' : 'are'} recorded for the client without a site. `
    + `${n === 1 ? 'It' : 'They'} may or may not be here.`;
}

function siteTable(headings, rows, fill) {
  const card = cpCard(null);
  card.className = 'card flush';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const heading of headings) hr.append(text('th', heading));
  thead.append(hr);
  table.append(thead);
  const tbody = document.createElement('tbody');
  for (const row of rows) tbody.append(fill(row));
  table.append(tbody);
  card.append(table);
  return card;
}

async function renderSite(pane, siteId) {
  let data;
  try {
    data = await api(`/api/sites/${siteId}`);
  } catch (err) {
    pane.append(text('p', err.message, 'muted'));
    pane.append(cpButton('Back to sites', closeSite));
    return;
  }

  const { site } = data;

  const head = cpCard(null);
  const line = document.createElement('div');
  line.className = 'doc-head';
  line.append(cpButton('Back to sites', closeSite, 'link'));
  head.append(line);
  const title = document.createElement('div');
  title.className = 'doc-head';
  title.append(text('h2', site.name));
  title.append(statusChip(site.status));
  head.append(title);

  // Where it is, and who says so. The address is Halo's on an imported
  // site, and the four states it can be in are not the same fact.
  const byHand = site.source === 'hand';
  const facts = [
    ['Address', site.addressLine ?? (site.addressState === 'recorded' ? '' : 'none recorded'),
      site.addressLine ? '' : 'none'],
    ['Phone', site.phone ?? 'none recorded', site.phone ? 'mono' : 'none'],
    ['Timezone', site.timezone ?? 'none recorded', site.timezone ? '' : 'none'],
    // A site nobody imported has never been synced and never will be,
    // which is a different sentence from one that is overdue.
    [byHand ? 'Recorded' : 'Last synced',
      byHand ? 'by hand, here' : (when(site.lastSyncedAt) ?? 'never synced'),
      byHand || site.lastSyncedAt ? '' : 'none'],
  ];
  if (site.haloUrl) facts.push(['In Halo', outLink(site.haloUrl, `Halo ${site.haloId}`)]);
  head.append(cpFacts(facts));

  // The sentence comes from the server, where the states are defined,
  // rather than from a second copy of the wording in here.
  if (site.addressNote) head.append(text('p', site.addressNote, 'notice'));

  // Offered only on a site written down here. On an imported one these
  // three fields are Halo's, the server refuses the change, and a button
  // that is always refused is worse than no button.
  if (byHand) {
    const edit = document.createElement('div');
    edit.className = 'toolbar';
    edit.append(cpButton('Edit these details',
      () => addSiteByHand(state.client.data, site)));
    head.append(edit);
  }
  pane.append(head);

  // --- who is here ---------------------------------------------------
  const people = cpCard(null);
  people.append(text('h2', 'Key contacts'));
  people.append(text('p',
    'From Halo. Key contact is Halo\'s own flag, kept rather than decided here, so fixing one means fixing it in Halo.',
    'muted'));
  pane.append(people);

  // Key contacts, then everybody else behind a toggle. A site with 66
  // people at it is a page nobody reads, and the two or three Halo has
  // flagged are the ones somebody standing here needs. The count of
  // what is hidden is always on the screen, the same way the inactive
  // sites are: a list that quietly shows two of sixty-six is a lie.
  const contactRow = (c) => {
    const tr = document.createElement('tr');
    tr.append(text('td', c.name));
    tr.append(text('td', c.jobTitle ?? '', c.jobTitle ? '' : 'muted'));
    tr.append(text('td', c.email ?? '', 'mono'));
    tr.append(text('td', c.mobile ?? c.phone ?? '', 'mono'));
    const flags = document.createElement('td');
    if (c.isKeyContact) flags.append(text('span', 'key contact', 'chip ok'));
    if (c.haloInactive) flags.append(text('span', 'left, per Halo', 'chip warn'));
    tr.append(flags);
    return tr;
  };

  const keyOnes = data.contacts.atSite.filter((c) => c.isKeyContact);
  const others = data.contacts.atSite.filter((c) => !c.isKeyContact);
  const showAllPeople = state.client.siteAllContacts === true;
  const headings = ['Name', 'Job title', 'Email', 'Phone', ''];

  if (keyOnes.length) {
    pane.append(siteTable(headings, keyOnes, contactRow));
  } else if (data.contacts.atSite.length) {
    people.append(cpEmpty('Nobody here is flagged as a key contact in Halo',
      'Which is a gap in Halo rather than here. Everybody recorded at this site is below.'));
  } else {
    people.append(cpEmpty('Nobody is recorded at this site',
      'Halo has not put any of this client\'s people at this site. That is not the same as nobody working here.'));
  }

  if (others.length) {
    const more = cpCard(null);
    const bar = document.createElement('div');
    bar.className = 'toolbar';
    bar.append(text('span',
      showAllPeople
        ? `Showing all ${data.contacts.atSite.length} people recorded at this site`
        : `${others.length} more ${others.length === 1 ? 'person is' : 'people are'} recorded at this site`,
      'muted'));
    bar.append(cpButton(showAllPeople ? 'Just the key contacts' : 'Show everybody', () => {
      state.client.siteAllContacts = !showAllPeople;
      refreshClientSection();
    }));
    more.append(bar);
    pane.append(more);
    if (showAllPeople) pane.append(siteTable(headings, others, contactRow));
  }
  siteUnfiled(pane, { one: 'contact', many: 'contacts' }, data.contacts.unfiled, () => {
    closeSite().then(() => showClientSection('users'));
  });

  // --- the network here ----------------------------------------------
  const net = cpCard(null);
  net.append(text('h2', 'Network and internet'));
  net.append(text('p',
    'What is filed to this site. A link filed to no site is below, because nobody has said it is here.',
    'muted'));
  pane.append(net);

  if (data.networks.atSite.length) {
    pane.append(siteTable(['Name', 'Kind', 'What it is', 'From'], data.networks.atSite, (n) => {
      const tr = document.createElement('tr');
      tr.append(text('td', n.name));
      const kind = document.createElement('td');
      kind.append(text('span', n.kind, 'chip'));
      tr.append(kind);
      tr.append(text('td', n.state.line || 'nothing recorded', n.state.line ? 'mono' : 'mono muted'));
      const origin = document.createElement('td');
      origin.append(text('span', n.state.origin.label, n.state.origin.stale ? 'chip bad' : 'chip'));
      tr.append(origin);
      return tr;
    }));
  } else {
    pane.append(cpEmpty('No network information filed to this site',
      'Nobody has written any down against it. That is not the same as this site having none.'));
  }
  siteUnfiled(pane, { one: 'network', many: 'networks' }, data.networks.unfiled, () => {
    closeSite().then(() => showClientSection('networks'));
  });

  // --- what is here ---------------------------------------------------
  const kit = cpCard(null);
  kit.append(text('h2', 'Assets here'));
  pane.append(kit);

  if (data.assets.atSite.length) {
    // What is here, by type, before the list of it. A hundred rows is a
    // wall; "6 switches, 14 access points, 9 servers" is an answer, and
    // the list is one click away for somebody who wants a name.
    const byType = new Map();
    for (const asset of data.assets.atSite) {
      const key = asset.typeName ?? 'Unmapped';
      byType.set(key, (byType.get(key) ?? 0) + 1);
    }
    const stats = document.createElement('div');
    stats.className = 'stat-row';
    for (const [typeName, n] of [...byType].sort((a, b) => b[1] - a[1])) {
      stats.append(stat(n, typeName));
    }
    kit.append(stats);

    const showAssets = state.client.siteAllAssets === true;
    const bar = document.createElement('div');
    bar.className = 'toolbar';
    bar.append(text('span',
      `${data.assets.atSite.length} in total`, 'muted'));
    bar.append(cpButton(showAssets ? 'Hide the list' : 'List them', () => {
      state.client.siteAllAssets = !showAssets;
      refreshClientSection();
    }));
    kit.append(bar);

    if (showAssets) {
      pane.append(siteTable(['Name', 'Type', 'Status'], data.assets.atSite, (a) => {
        const tr = document.createElement('tr');
        tr.append(text('td', a.name));
        tr.append(text('td', a.typeName ?? '', a.typeName ? '' : 'muted'));
        const status = document.createElement('td');
        status.append(statusChip(a.status));
        tr.append(status);
        return tr;
      }));
    }
  } else {
    kit.append(cpEmpty('Nothing is recorded at this site',
      'No asset carries this site. An import that never knew the site leaves them unplaced rather than here.'));
  }

  if (data.assets.unfiled.length) {
    kit.append(text('p', unfiledSentenceFor('asset', 'assets', data.assets.unfiled.length), 'muted'));
  }

  // --- documentation filed here ----------------------------------------
  const docs = cpCard(null);
  docs.append(text('h2', 'Documents filed to this site'));
  pane.append(docs);
  if (data.documents.atSite.length) {
    pane.append(siteTable(['Title', 'Kind', 'From'], data.documents.atSite, (d) => {
      const tr = document.createElement('tr');
      tr.append(text('td', d.title));
      tr.append(text('td', d.kind, 'chip'));
      tr.append(text('td', d.origin.label, 'muted'));
      return tr;
    }));
  } else {
    docs.append(cpEmpty('No document names this site',
      'Documentation for the whole client is under Documentation. This is the half somebody standing here needs.'));
  }

  // --- what we typed ---------------------------------------------------
  renderSiteNotes(pane, site);
}

// A site's notes are a document, so they get the document.
//
// Same sections, same JSONB body, same three routes, and until now two
// different screens on top of them. This one drew what somebody typed
// as the characters they typed, so **Front door.** read as asterisks,
// and changing a word meant an Edit button and a 600px dialog. That
// dialog is the thing the document screens spent a week getting out
// of, and leaving one standing here meant a person learning the
// application twice.
//
// No images: there is no route to put the bytes anywhere that checks
// the site's client on the way back out. Said in SECTION_HOMES.
function renderSiteNotes(pane, site) {
  const subject = { id: site.id, version: site.version, sectionHome: 'site' };
  // The version moves with every save, and a save made after another
  // one has to use the number the first save produced.
  const live = { version: site.version, focus: null };
  const editing = Boolean(state.client.siteWriting);
  const reopen = () => refreshClientSection();

  const card = cpCard(null);
  const line = document.createElement('div');
  line.className = 'doc-head';
  line.append(text('h2', 'Getting in, and what to know'));

  // The same one button as a document, in the same words, because a
  // note on a site and a section of a runbook are written the same way
  // and a second vocabulary for it would be a second thing to learn.
  const swap = document.createElement('button');
  swap.type = 'button';
  swap.className = `doc-swap ${editing ? 'is-writing' : ''}`.trim();
  swap.append(
    docIcon(editing ? 'read' : 'pencil', 'doc-icon sm'),
    text('span', editing ? 'Done' : 'Edit'),
  );
  swap.title = editing
    ? 'Back to reading. Everything written is already saved.'
    : 'Edit these notes.';
  swap.addEventListener('click', () => {
    state.client.siteWriting = !editing;
    refreshClientSection();
  });
  line.append(swap);
  if (editing) {
    line.append(cpButton('Add a section', () => addDocumentSection(subject, live, reopen), 'small'));
  }
  card.append(line);

  card.append(text('p',
    'Written here, not imported: access arrangements, parking, who holds a key, where the comms cupboard is.',
    'muted'));
  // The same line the networks table carries about wifi keys, for the
  // same reason. Stored client credentials are a later stage and a
  // decision of their own, and a box called access information is
  // exactly where somebody would type an alarm code.
  card.append(text('p',
    'No codes, PINs or keys. Those are credentials, they are a later stage with encryption at rest behind them, and a note is not the place.',
    'notice'));
  pane.append(card);

  const sections = Array.isArray(site.body?.sections) ? site.body.sections : [];
  if (!sections.length) {
    card.append(cpEmpty('Nothing written about this site yet',
      editing
        ? 'A heading and a few lines beats a perfect page nobody wrote.'
        : 'A heading and a few lines beats a perfect page nobody wrote. Switch to Writing to start one.'));
    return;
  }

  const sheet = document.createElement('div');
  sheet.className = 'doc-sheet';
  for (const section of sections) {
    sheet.append(documentBlock(subject, section, live, reopen, { editing }));
  }
  pane.append(sheet);
  // A textarea is sized to the width it had when it was grown, so the
  // headings are grown again when the window changes.
  regrowOnResize(sheet);
}

// A site nobody imported, and corrections to one.
//
// Glyn, 08/12/2026: "assume integrations wont exist for every platform.
// Therefore, everything must have the ability to manually add it."
//
// `site` null means a new one. Editing is offered only on a site written
// down here: on an imported one the name, phone and address are Halo's,
// and the server refuses the change rather than letting the next sync
// quietly undo it.
function addSiteByHand(data, site = null) {
  const form = document.createElement('div');
  form.className = 'form stack';

  const name = document.createElement('input');
  name.type = 'text';
  name.maxLength = 120;
  name.value = site?.name ?? '';
  name.placeholder = 'Head office, Warehouse, Fremantle';
  const nameLabel = document.createElement('label');
  nameLabel.append(text('span', 'Name'), name);
  form.append(nameLabel);

  // Free text, one line per line. An Australian address is not reliably
  // four fields, and a form that insists it is gets filled in wrong.
  const lines = document.createElement('textarea');
  lines.rows = 3;
  lines.value = (site?.address?.lines ?? []).join('\n');
  lines.placeholder = '12 Example Street\nSuite 3\nPerth WA';
  const linesLabel = document.createElement('label');
  linesLabel.append(text('span', 'Address'), lines);
  form.append(linesLabel);

  const postcode = document.createElement('input');
  postcode.type = 'text';
  postcode.maxLength = 12;
  postcode.value = site?.address?.postcode ?? '';
  const postcodeLabel = document.createElement('label');
  postcodeLabel.append(text('span', 'Postcode'), postcode);
  form.append(postcodeLabel);

  const phone = document.createElement('input');
  phone.type = 'text';
  phone.maxLength = 40;
  phone.value = site?.phone ?? '';
  const phoneLabel = document.createElement('label');
  phoneLabel.append(text('span', 'Phone'), phone);
  form.append(phoneLabel);

  form.append(text('p',
    'Written down here rather than imported. The Halo import matches sites on Halo\'s own id, so it can neither overwrite this one nor report it as having gone away.',
    'muted hint'));

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  const save = cpButton(site ? 'Save' : 'Add it', async () => {
    const payload = {
      clientId: data.client.id,
      name: name.value.replace(/\s+/g, ' ').trim(),
      addressLines: lines.value,
      postcode: postcode.value,
      phone: phone.value,
    };
    if (payload.name === '') { toast('A site needs a name', 'bad'); return; }
    save.disabled = true;
    try {
      if (site) {
        await api(`/api/sites/${site.id}`, {
          method: 'PATCH', body: { ...payload, version: site.version },
        });
      } else {
        await api('/api/sites', { method: 'POST', body: payload });
      }
      closeModal();
      toast('Saved', 'ok');
      // Reopened rather than patched in: the site list the rest of the
      // page is drawn from came down with the client. A correction comes
      // back to the site it corrected; a new one lands on the list.
      await openClient(data.client.id, 'sites', site ? site.id : null);
    } catch (err) {
      save.disabled = false;
      toast(err.message, 'bad');
    }
  }, 'primary');
  bar.append(save);
  form.append(bar);

  openModal(site ? `Edit ${site.name}` : 'Add a site by hand', form);
}

function renderClientSites(pane, data) {
  // One site open, rather than the list.
  if (state.client.site) return renderSite(pane, state.client.site);

  const head = cpCard(null);
  head.append(text('h2', 'Sites'));
  const headBar = document.createElement('div');
  headBar.className = 'toolbar';
  headBar.append(cpButton('Add a site by hand', () => addSiteByHand(data)));
  head.append(headBar);
  pane.append(head);

  if (!data.sites.length) {
    pane.append(cpEmpty(
      'No sites recorded',
      'A site comes in when its client does, so this means Halo had none to give. One written down here is still a real site: the import matches on Halo\'s own id and leaves it alone.',
    ));
    return;
  }

  // A site Halo has marked inactive is still a fact about this client, so it
  // is hidden rather than dropped, and the screen always says how many are
  // behind the toggle. A list that quietly shows four of six is the same lie
  // as a stale page that looks fresh.
  const inactive = data.sites.filter((s) => s.status !== 'active');
  const showAll = state.client.showInactiveSites === true;
  const shown = showAll ? data.sites : data.sites.filter((s) => s.status === 'active');

  if (inactive.length) {
    const bar = document.createElement('div');
    bar.className = 'toolbar';
    bar.append(text('span',
      showAll
        ? `Showing all ${data.sites.length}, including ${inactive.length} inactive in Halo`
        : `${inactive.length} of ${data.sites.length} are inactive in Halo and hidden`,
      'muted'));
    bar.append(cpButton(showAll ? 'Hide the inactive ones' : 'Show them anyway', () => {
      state.client.showInactiveSites = !showAll;
      showClientSection('sites');
    }));
    head.append(bar);
  }

  if (!shown.length) {
    pane.append(cpEmpty(
      'Every site is inactive in Halo',
      `All ${data.sites.length} of them. That is worth knowing rather than reading as no sites at all.`,
    ));
    return;
  }

  const card_ = cpCard(null);
  card_.className = 'card flush';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const heading of ['Name', 'Address', 'Phone', 'Status', 'From']) hr.append(text('th', heading));
  thead.append(hr);
  table.append(thead);
  const tbody = document.createElement('tbody');
  for (const site of shown) {
    const tr = document.createElement('tr');
    // The name opens the site. A button rather than the whole row,
    // because a row that is a link means the Halo link inside it cannot
    // be clicked without opening two things.
    //
    // An anchor for the same reason the client's name is one: a site
    // is part of the address, so it can be opened in a tab of its own.
    const nameCell = document.createElement('td');
    const openIt = text('a', site.name, 'row-open');
    openable(openIt, routeHref('clients', state.client.id, 'sites', site.id),
      () => openSite(site.id));
    nameCell.append(openIt);
    tr.append(nameCell);
    // No address fetched and a site with no address are different facts.
    tr.append(text('td', site.addressLine ?? 'none recorded', site.addressLine ? '' : 'muted'));
    tr.append(text('td', site.phone ?? '', 'mono'));
    const status = document.createElement('td');
    status.append(statusChip(site.status));
    tr.append(status);
    const fromCell = document.createElement('td');
    fromCell.className = 'mono muted';
    if (site.haloUrl) fromCell.append(outLink(site.haloUrl, `Halo ${site.haloId}`));
    else fromCell.append(text('span', site.haloId ? `Halo ${site.haloId}` : 'hand entered'));
    tr.append(fromCell);
    tbody.append(tr);
  }
  table.append(tbody);
  card_.append(table);
  pane.append(card_);
}

async function renderClientOnboarding(pane, data) {
  let result;
  try {
    result = await api(`/api/onboarding/runs?clientId=${data.client.id}`);
  } catch (err) {
    pane.append(text('p', err.message, 'muted'));
    return;
  }

  const head = cpCard(null);
  head.append(text('h2', 'Onboarding'));
  const actions = document.createElement('div');
  actions.className = 'toolbar';
  actions.append(cpButton('Onboard this client', async () => {
    showView('onboarding');
    // The modal reads the templates the Onboarding screen loads, so it
    // waits for them rather than telling somebody to write one when there
    // are three.
    await loadOnboarding();
    startOnboarding();
  }));
  head.append(actions);
  pane.append(head);

  if (!result.runs.length) {
    pane.append(cpEmpty(
      'This client has not been onboarded here',
      'Either they came on before VersionFour, or nobody has started a run. Both are worth knowing and neither is recorded yet.',
    ));
    return;
  }

  const list = cpCard(null);
  for (const run of result.runs) {
    const el = document.createElement('div');
    el.className = 'step clickable';
    const line = document.createElement('div');
    line.className = 'step-head';
    line.append(text('span', run.name, 'step-title'));
    line.append(text('span', run.status,
      run.status === 'complete' ? 'chip ok' : 'chip warn'));
    el.append(line);
    el.append(text('div',
      `Started ${when(run.startedAt) ?? 'at some point'} · ${run.settledCount} of ${run.stepCount} steps settled`,
      'step-detail'));
    el.addEventListener('click', () => {
      showView('onboarding', { load: false });
      openOnboarding(run.id);
    });
    list.append(el);
  }
  pane.append(list);
}

async function renderClientRoadmap(pane, data) {
  let result;
  try {
    result = await api(`/api/assessments/initiatives/all?clientId=${data.client.id}`);
  } catch (err) {
    pane.append(text('p', err.message, 'muted'));
    return;
  }

  state.client.counts.roadmap = result.initiatives.length;
  drawClientNav();

  const head = cpCard(null);
  head.append(text('h2', 'Roadmap'));
  head.append(text('p',
    'What we think this client should do next, and where each one came from. An initiative raised out of thin air is a sales idea; one that carries its finding is a recommendation.',
    'muted'));
  pane.append(head);

  if (!result.initiatives.length) {
    pane.append(cpEmpty(
      'Nothing on the roadmap yet',
      'Initiatives are raised from a finding in an assessment. Recommendations raised from anywhere, and reviewed by a TAM, are the next stage of the build.',
    ));
    return;
  }

  const list = cpCard(null);
  for (const initiative of result.initiatives) {
    const el = document.createElement('div');
    el.className = 'step';
    const line = document.createElement('div');
    line.className = 'step-head';
    line.append(text('span', initiative.title, 'step-title'));
    line.append(text('span', initiative.status, 'chip'));
    if (initiative.domainName) line.append(text('span', initiative.domainName, 'chip'));
    el.append(line);
    if (initiative.summary) el.append(text('div', initiative.summary, 'step-detail'));
    if (initiative.recommendation) el.append(text('div', initiative.recommendation, 'step-detail'));
    if (initiative.estimatedHours) {
      el.append(text('div', `Roughly ${initiative.estimatedHours} hours`, 'step-why'));
    }
    list.append(el);
  }
  pane.append(list);
}

// --- search --------------------------------------------------------------------
//
// Glyn, 03/12/2026, having seen the finder on the document lists: give
// the header's Search everything the same treatment.
//
// Three things it did not do. It capped each type at eight and said
// "there may be more", which is the same failure as a stale page that
// looks fresh: the reader cannot tell what they did not see. It sent
// you to the neighbourhood rather than the thing, so finding a
// document put you on that client's list of documents to find it
// again. And it never said why a row was there, which matters most
// here, because the search reads the words inside documents and the
// reason is usually three screens down inside one.

state.search = { term: '', type: '' };

$('search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  runSearch($('global-search').value);
});

// What was searched in each type that the row does not already show.
//
// Only those. A site row carries its address, so "Found in the address"
// under it, quoting the address back, is a line that tells somebody
// what is already in front of them. The ones here are the fields a
// person cannot see and would otherwise be left guessing about: an
// inventory number, a user name, the notes on a network.
const SEARCHED_OUT_OF_SIGHT = {
  clients: [['the accounts id', 'accountsId'], ['the ITGlue id', 'itglueId']],
  sites: [],
  assets: [['the inventory number', 'inventoryNumber'], ['the user name', 'username']],
  networks: [['the gateway', 'gateway'], ['the notes', 'notes']],
  documents: [],
};

function searchWhy(type, hit, term) {
  // A document is asked with the same rules the document lists use, so
  // "Found in Steps" means the same thing on both screens.
  // The purpose is not drawn on a search row, so unlike a document
  // list this one does want to be told when the words were in it.
  if (type === 'documents') return finderHitLine(searchHit(hit, term), ['the title']);

  for (const [where, field] of SEARCHED_OUT_OF_SIGHT[type] ?? []) {
    const extract = extractAround(hit[field], term);
    if (extract) return finderHitLine({ where, extract }, []);
  }
  return null;
}

const SEARCH_GROUPS = [
  ['clients', 'Clients', (hit) => ({
    what: hit.name,
    where: [hit.topLevelName, hit.status !== 'active' ? hit.status : null].filter(Boolean).join(' · '),
    href: routeHref('clients', hit.id),
    go: () => openClient(hit.id, 'overview'),
  })],
  ['documents', 'Documents', (hit) => {
    // A universal document does not belong to the client whose row owns
    // it. Sending somebody to that client's documentation to look for
    // it is sending them somewhere it has never been.
    const universal = hit.scope === 'universal';
    return {
      what: hit.title,
      where: [
        universal ? 'Applies everywhere' : hit.clientName,
        hit.domainName,
        kindName(hit.kind),
        hit.status !== 'current' ? hit.status : null,
      ].filter(Boolean).join(' · '),
      href: universal
        ? routeHref('knowledge', hit.id)
        : routeHref('clients', hit.clientId, 'documents', hit.id),
      // The document itself, not the list it is on. Landing on a list
      // of sixty and being told one of them matched is not an answer.
      go: universal
        ? () => {
          showView('knowledge', { load: false });
          openDocument(hit.id, { paneId: 'knowledge-pane', back: () => loadKnowledge() });
        }
        : () => openClient(hit.clientId, 'documents', hit.id),
    };
  }],
  ['networks', 'Networks', (hit) => ({
    what: hit.name,
    where: [hit.clientName, hit.siteName, hit.cidr, hit.ssid].filter(Boolean).join(' · '),
    href: routeHref('clients', hit.clientId, 'networks'),
    go: () => openClient(hit.clientId, 'networks'),
  })],
  ['assets', 'Assets', (hit) => ({
    what: hit.name,
    where: [hit.clientName, hit.typeName ?? hit.sourceTypeName].filter(Boolean).join(' · '),
    href: routeHref('clients', hit.clientId, 'assets'),
    go: () => openClient(hit.clientId, 'assets'),
  })],
  ['sites', 'Sites', (hit) => ({
    what: hit.name,
    where: [hit.clientName, hit.address].filter(Boolean).join(' · '),
    href: routeHref('clients', hit.clientId, 'sites'),
    go: () => openClient(hit.clientId, 'sites'),
  })],
];

async function runSearch(term, { perType = null } = {}) {
  showView('search');
  // A document hit says what kind it is, and kindName answers "how-to,
  // from before the convention" until it has been told the kinds.
  // Awaited, not started alongside the search: whichever request wins
  // the race decides what the rows say, and a race that is usually won
  // is the same bug on a slower morning. It is fetched once and kept.
  await ensureDocKinds();
  const holder = $('search-results');
  const empty = $('search-empty');
  holder.replaceChildren();
  empty.hidden = true;
  $('search-counts').textContent = '';

  let result;
  try {
    result = await api(`/api/search?q=${encodeURIComponent(term)}${perType ? `&perType=${perType}` : ''}`);
  } catch (err) {
    toast(err.message, 'bad');
    return;
  }

  if (result.tooShort) {
    emptyState(empty, 'Two letters at least',
      'Asking for everything is not a search, and the first few of each table would not be an answer.');
    return;
  }

  if (result.counts.total === 0) {
    $('search-counts').textContent = '0 found';
    emptyState(empty, `Nothing matches "${result.term}"`,
      'Nothing written down here matches. That is not a statement about what exists.');
    return;
  }

  // How many there are, and how many of them are on this page. The two
  // are different numbers and the old screen only ever had one.
  $('search-counts').textContent = result.shown.total < result.counts.total
    ? `${result.counts.total} found, ${result.shown.total} shown`
    : `${result.counts.total} found`;

  if (state.search.term !== result.term) state.search.type = '';
  state.search.term = result.term;

  const chips = document.createElement('div');
  chips.className = 'tag-row';
  const groups = document.createElement('div');
  groups.className = 'search-groups';
  holder.replaceChildren(chips, groups);

  const draw = () => {
    chips.replaceChildren();
    const everything = finderChip('Everything', result.counts.total, !state.search.type, () => {
      state.search.type = '';
      draw();
    });
    chips.append(everything);
    for (const [key, label] of SEARCH_GROUPS) {
      if (!result.counts[key]) continue;
      chips.append(finderChip(label, result.counts[key], state.search.type === key, () => {
        state.search.type = state.search.type === key ? '' : key;
        draw();
      }));
    }

    groups.replaceChildren();
    for (const [key, label, shape] of SEARCH_GROUPS) {
      if (state.search.type && state.search.type !== key) continue;
      const hits = result.results[key] ?? [];
      if (!hits.length) continue;

      const group = document.createElement('div');
      group.className = 'card flush search-group';
      const title = document.createElement('div');
      title.className = 'page-head';
      title.append(text('h2', label));
      const short = result.shown[key] < result.counts[key];
      title.append(text('span',
        short ? `${result.shown[key]} of ${result.counts[key]}` : String(result.counts[key]),
        short ? 'chip warn' : 'chip'));
      if (short) {
        // Labelled with what it will actually do. "Show all 793" on a
        // button that can only ever return 200 of them is the same lie
        // as the cap it replaced, told louder.
        const reachable = Math.min(result.counts[key], result.max);
        title.append(cpButton(
          reachable < result.counts[key] ? `Show the first ${reachable}` : `Show all ${reachable}`,
          () => runSearch(result.term, { perType: result.max }), 'small'));
      }
      group.append(title);

      for (const hit of hits) {
        const shaped = shape(hit);
        // An anchor, so a search result opens in a new tab like any
        // other link. It was a div with a click handler, which is the
        // one thing a link is not allowed to be here.
        const el = document.createElement('a');
        el.className = 'search-hit';
        el.append(text('span', shaped.what, 'what'));
        if (shaped.where) el.append(text('span', shaped.where, 'where'));
        const why = searchWhy(key, hit, result.term);
        if (why) el.append(why);
        openable(el, shaped.href, shaped.go);
        group.append(el);
      }
      groups.append(group);
    }
  };

  draw();
}

start();


// --- security ---------------------------------------------------------------
//
// A view of the plan matrix, not a second place to record the same facts.
// EDR, security awareness training, ITDR, password management, email
// security and DMARC are already plan features in the Security group, so
// this asks the same rows a narrower question.
//
// Which group that is comes from the technology domain it is mapped to,
// not from a group called 'Security', so a tenant who names theirs
// something else maps it rather than renaming to suit the code.

// The five states an item can be in, and how each is drawn. Kept here so
// the colours and the words are decided once: a cross and an absence
// wearing the same chip is the failure this whole section exists to
// avoid.
const POSTURE_CHIP = Object.freeze({
  in_place: 'chip ok',
  partial: 'chip warn',
  not_in_place: 'chip bad',
  not_applicable: 'chip',
  unknown: null,
});

const POSTURE_WORD = Object.freeze({
  in_place: 'in place',
  partial: 'partly in place',
  not_in_place: 'not in place',
  not_applicable: 'not applicable',
  unknown: 'nobody has said',
});

const POSTURE_CHOICES = Object.freeze([
  ['in_place', 'In place'],
  ['partial', 'Partly in place'],
  ['not_in_place', 'Not in place'],
  ['not_applicable', 'Not applicable to this client'],
]);

// The same mapping the server uses, for the one sentence the record modal
// shows before somebody answers. Four of the vendor's states mean nobody
// has asked yet, and none of them belongs in that sentence.
function fromSystemState(state) {
  if (state === 'active') return 'in_place';
  if (state === 'partial') return 'partial';
  if (state === 'inactive') return 'not_in_place';
  return null;
}

// Who said so, in words rather than as a source code. Drawn under the
// answer, because an answer with no stated source is one nobody can act
// on: it does not say which screen to go and fix.
function saidBy(answer, item) {
  if (answer.from === 'system') return item.reading?.sourceLabel ?? 'a connected system';
  if (answer.from === 'person') return 'a person checked';
  if (answer.from === 'both') {
    return `a person checked, and ${item.reading?.sourceLabel ?? 'the system'} agrees`;
  }
  return null;
}

function postureCell(item) {
  const cell = document.createElement('td');
  const answer = item.answer;
  const chip = POSTURE_CHIP[answer.state];
  const word = POSTURE_WORD[answer.state] ?? 'nobody has said';

  if (chip) cell.append(text('div', word, chip));
  else cell.append(text('div', word, 'muted'));

  const who = saidBy(answer, item);
  if (who) cell.append(text('div', who, 'muted'));

  // The house rule made visible. A person said one thing and a system
  // says another, and neither is quietly thrown away.
  if (answer.conflict) {
    const said = POSTURE_WORD[answer.disagreement.system] ?? 'something else';
    cell.append(text('div',
      `${item.reading?.sourceLabel ?? 'The system'} says ${said}. Somebody needs to settle this.`,
      'warn-text'));
  }

  if (answer.stale) {
    cell.append(text('div',
      `The review was due ${item.evidence?.reviewDue}, ${answer.staleByDays} days ago.`,
      'warn-text'));
  }

  // The vendor's own sentence, where there is one and it is not already
  // the whole answer. "3 of 4 sending domains at enforcement" says more
  // than a chip can.
  const detail = item.reading?.detail ?? null;
  if (detail && answer.from !== 'person') cell.append(text('div', detail, 'muted'));

  return cell;
}

// What a person wrote down, which is the part no plan, mapping or
// integration could have said. Its own column rather than four more
// lines under the name, because these are facts about this client and
// the name column is about the control.
function recordCell(item) {
  const cell = document.createElement('td');
  const record = item.record ?? null;
  if (!record) return cell;

  // Nothing at all on a row nobody has touched. The column beside it
  // already says nobody has checked, and repeating "nobody has said"
  // three times on each of nineteen rows is how an honest screen
  // becomes an unreadable one.
  if (!item.evidence) return cell;

  if (record.using) {
    cell.append(text('div', record.using));
    // A client on something other than our house answer is a fact a
    // technician wants before they open the wrong console.
    if (record.offStandard && record.ourSystem) {
      cell.append(text('div', `We normally use ${record.ourSystem}`, 'warn-text'));
    }
  } else {
    cell.append(text('div', 'nobody has said what they use', 'muted'));
  }

  if (record.responsibilityName) {
    const line = record.responsibleNote
      ? `${record.responsibilityName}: ${record.responsibleNote}`
      : record.responsibilityName;
    cell.append(text('div', line, 'muted'));
  } else {
    // Not "we run it". Believing we operate something nobody has
    // touched is how an MSP finds out at 2am that nobody does.
    cell.append(text('div', 'nobody is down as running it', 'muted'));
  }

  if (record.coverage) cell.append(text('div', record.coverage, 'muted'));
  return cell;
}

function checkedCell(item, onRecord) {
  const cell = document.createElement('td');
  const evidence = item.evidence ?? null;
  const record = item.record ?? null;

  // Whether anybody put the gap to the client, which is the fact that
  // gets asked about afterwards and the difference between a documented
  // risk acceptance and an oversight.
  const told = () => {
    if (!record) return;
    if (record.unraised) cell.append(text('div', 'Nobody has raised this with them', 'warn-text'));
    else if (record.told?.raised) cell.append(text('div', record.told.said, 'muted'));
    // Why it is not there is worth reading either way, and most worth
    // reading on the gap nobody has mentioned to them.
    if (record.whyNot) cell.append(text('div', record.whyNot, 'muted'));
  };

  if (evidence) {
    const who = evidence.checkedByName ? `, ${evidence.checkedByName}` : '';
    cell.append(text('div', `${evidence.checkedOn}${who}`));
    if (evidence.note) cell.append(text('div', evidence.note, 'muted'));
    if (evidence.documentTitle) {
      cell.append(text('div', `Written up in ${evidence.documentTitle}`, 'muted'));
    }
    // Said rather than left blank. A check with no next date is not a
    // check that never goes out of date.
    cell.append(text('div',
      evidence.reviewDue ? `Review due ${evidence.reviewDue}` : 'No review date', 'muted'));
    told();
    cell.append(cpButton('Change', () => onRecord(item), 'small'));
  } else {
    cell.append(text('div', 'nobody has checked', 'muted'));
    told();
    cell.append(cpButton('Record', () => onRecord(item), 'small'));
  }
  return cell;
}

// One heading and everything filed under it.
// named is false on a heading's own page, where the page title already
// says which heading this is. Saying it twice is the thing this rail was
// changed to stop doing.
function securityArea(area, onRecord, named = true) {
  const card = cpCard(null);
  const head = document.createElement('div');
  head.className = 'page-head';
  if (named) head.append(text('h3', area.name));

  // Counts on the heading, so the shape of a client's security is
  // readable without opening seven cards.
  const marks = document.createElement('div');
  marks.className = 'tag-row';
  const mark = (n, label, className) => {
    if (n) marks.append(text('span', `${n} ${label}`, className));
  };
  mark(area.counts.in_place, 'in place', 'chip ok');
  mark(area.counts.partial, 'partly', 'chip warn');
  mark(area.counts.not_in_place, 'not in place', 'chip bad');
  mark(area.counts.not_applicable, 'not applicable', 'chip');
  mark(area.counts.unknown, 'nobody has said', 'chip');
  mark(area.gaps, 'paid for and missing', 'chip bad');
  mark(area.conflicts, 'disagree with a system', 'chip warn');
  // A judgement about us rather than about them.
  mark(area.unraised, 'never raised with them', 'chip bad');
  mark(area.offStandard, 'not on our usual product', 'chip warn');
  head.append(marks);
  card.append(head);

  if (area.blurb) card.append(text('p', area.blurb, 'muted'));

  if (area.empty) {
    // Drawn, not hidden. "We have not looked at their network" and
    // "their network is fine" are the two facts this product exists to
    // keep apart, and a heading left out says the second one.
    card.append(cpEmpty(
      `Nothing is listed under ${area.name}`,
      'That is not the same as there being nothing to say. The headings and the items under them are set up once and are the same on every client.',
    ));
    return card;
  }

  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of ['What', 'Entitled to', 'In place', 'What they use', 'Somebody checked']) {
    hr.append(text('th', h));
  }
  thead.append(hr);
  const tbody = document.createElement('tbody');

  for (const item of area.items) {
    const tr = document.createElement('tr');
    if (item.gap) tr.className = 'is-gap';

    const what = document.createElement('td');
    what.append(text('div', item.name));
    const detail = item.detail ?? item.featureDetail ?? null;
    if (detail) what.append(text('div', detail, 'muted'));
    // Named, not copied. The why and the how to check live on the
    // standard and are shown when somebody opens the record form.
    if (item.record?.standard?.title) {
      what.append(text('div', `Standard: ${item.record.standard.title}`, 'muted'));
    }
    tr.append(what);

    const entitled = document.createElement('td');
    if (item.standalone) {
      // Not a cross. Nobody sells network segmentation as a line item,
      // and "not included" about it would be a claim nobody made.
      entitled.append(text('span', 'not a plan feature', 'muted'));
    } else if (!item.entitlement) {
      entitled.append(text('span', 'nothing has been said', 'muted'));
    } else if (!item.entitlement.decided) {
      entitled.append(text('span', 'undecided', 'chip'));
    } else {
      const kind = item.entitlement.included === 'yes'
        ? 'ok' : (item.entitlement.included === 'no' ? '' : 'warn');
      entitled.append(text('span', inclusionWord(item.entitlement.included), `chip ${kind}`.trim()));
      if (item.gap) entitled.append(text('div', 'and it is not in place', 'warn-text'));
    }
    tr.append(entitled);

    tr.append(postureCell(item));
    tr.append(recordCell(item));
    tr.append(checkedCell(item, onRecord));
    tbody.append(tr);
  }

  table.append(thead, tbody);
  // The system's own card class: no padding, and it scrolls sideways
  // rather than squeezing four columns into a phone.
  const wrap = document.createElement('div');
  wrap.className = 'card flush';
  wrap.append(table);
  card.append(wrap);
  return card;
}

// A labelled control, because the record form has eighteen of them and
// writing the same five lines each time is how two of them end up
// subtly different.
function labelled(label, control, hint = null) {
  const wrap = document.createElement('label');
  wrap.append(text('span', label));
  wrap.append(control);
  if (hint) wrap.append(text('span', hint, 'muted'));
  return wrap;
}

// by is 'id' for anything with a row behind it and 'key' for the two
// fixed lists the domain owns. Naming it rather than guessing, because a
// heading has both and guessing would file every item under a slug.
function choose(options, value, empty, by = 'id') {
  const select = document.createElement('select');
  const none = document.createElement('option');
  none.value = '';
  none.textContent = empty;
  select.append(none);
  for (const entry of options) {
    const option = document.createElement('option');
    option.value = entry[by];
    option.textContent = entry.name ?? entry.title;
    select.append(option);
  }
  select.value = value ?? '';
  return select;
}

// Saying what is true for this client, about one item.
//
// Glyn, 07/12/2026: "need to still have places to add". Everything below
// the review date is here because no plan, mapping or integration can
// answer it: what they actually run, who operates it, how much it
// covers, and whether anybody has told them about the gap.
function recordSecurityEvidence(clientId, item, context, after) {
  const { documents = [], systems = [], responsibilities = [], clientResponses = [] } = context;
  const body = document.createElement('div');
  body.className = 'form';

  body.append(text('p', item.name, 'strong'));

  // The standard this item is evidence for, where it has one. Read off
  // the standard rather than copied onto the item, so a technician gets
  // the same instructions here as on the Standards screen.
  if (item.record?.standard) {
    const std = item.record.standard;
    const note = document.createElement('div');
    note.className = 'notice';
    note.append(text('div', std.title ?? 'A standard'));
    if (std.why) note.append(text('div', std.why, 'muted'));
    if (std.howToAssess) note.append(text('div', `How to check: ${std.howToAssess}`, 'muted'));
    body.append(note);
  }

  // What the systems say, repeated here, so somebody recording an answer
  // does it with the machine's version in front of them rather than from
  // memory.
  if (item.reading && item.answer.from !== 'person') {
    const says = POSTURE_WORD[fromSystemState(item.reading.state)] ?? null;
    if (says) {
      body.append(text('p',
        `${item.reading.sourceLabel ?? 'A connected system'} says ${says}.`, 'muted'));
    }
  }

  const stateWrap = document.createElement('label');
  stateWrap.append(text('span', 'Is it in place'));
  const chosen = document.createElement('select');
  for (const [value, label] of POSTURE_CHOICES) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    chosen.append(option);
  }
  if (item.evidence?.state) chosen.value = item.evidence.state;
  stateWrap.append(chosen);
  body.append(stateWrap);

  const noteWrap = document.createElement('label');
  noteWrap.append(text('span', 'What you actually looked at'));
  const note = document.createElement('textarea');
  note.rows = 3;
  note.value = item.evidence?.note ?? '';
  note.placeholder = 'Conditional access reviewed in the tenant, all six policies enabled';
  noteWrap.append(note);
  body.append(noteWrap);

  const checkedWrap = document.createElement('label');
  checkedWrap.append(text('span', 'When it was true'));
  const checked = document.createElement('input');
  checked.type = 'date';
  // The day it was checked, which is today unless somebody is writing up
  // work they did last week. Defaulting to today and letting them change
  // it is the difference between a date and a timestamp of the typing.
  checked.value = item.evidence?.checkedOn ?? new Date().toISOString().slice(0, 10);
  checkedWrap.append(checked);
  body.append(checkedWrap);

  const dueWrap = document.createElement('label');
  dueWrap.append(text('span', 'Look again by'));
  const due = document.createElement('input');
  due.type = 'date';
  due.value = item.evidence?.reviewDue ?? '';
  dueWrap.append(due);
  body.append(dueWrap);
  body.append(text('p',
    'Leave it empty if there is no date. An answer with no review date is drawn as having none, rather than as being current forever.',
    'muted'));

  const docWrap = document.createElement('label');
  docWrap.append(text('span', 'Written up in'));
  const doc = document.createElement('select');
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'nothing in here';
  doc.append(none);
  for (const entry of documents) {
    const option = document.createElement('option');
    option.value = entry.id;
    option.textContent = entry.title;
    doc.append(option);
  }
  doc.value = item.evidence?.documentId ?? '';
  docWrap.append(doc);
  body.append(docWrap);

  // --- what no system can answer -----------------------------------------

  body.append(text('h4', 'What they actually use'));
  const system = choose(systems, item.evidence?.systemId, 'not one of ours');
  body.append(labelled('Which of our systems', system,
    item.record?.ourSystem ? `We normally use ${item.record.ourSystem} for this.` : null));

  const product = document.createElement('input');
  product.type = 'text';
  product.value = item.evidence?.productNote ?? '';
  product.placeholder = 'Sophos Central, their own licence';
  body.append(labelled('Or what they brought with them', product,
    'Most of what a client already had is not in our list. Say it here and the screen names it.'));

  body.append(text('h4', 'Who runs it'));
  const who = choose(responsibilities, item.evidence?.responsibility, 'nobody has said', 'key');
  body.append(labelled('Whose job it is', who,
    'Left empty it reads as nobody having said, which is not the same as us.'));

  const whoNote = document.createElement('input');
  whoNote.type = 'text';
  whoNote.value = item.evidence?.responsibleNote ?? '';
  whoNote.placeholder = 'Dave, their own IT contractor';
  body.append(labelled('Who exactly', whoNote));

  const coverage = document.createElement('textarea');
  coverage.rows = 2;
  coverage.value = item.evidence?.coverage ?? '';
  coverage.placeholder = '47 of 52 machines. The five POS terminals are excluded.';
  body.append(labelled('How much of them it covers', coverage,
    'A sentence, not a number. A count a system can give; which ones are missing and why, only a person can.'));

  // Only when something is missing. A "why is it not in place" box above
  // a control that is in place is a question with no answer, and a
  // raised-with-the-client date on a control that is fine is a record of
  // a conversation nobody had.
  const gapBlock = document.createElement('div');
  gapBlock.className = 'form';
  gapBlock.append(text('h4', 'The gap, and whether they know'));

  const whyNot = document.createElement('textarea');
  whyNot.rows = 2;
  whyNot.value = item.evidence?.whyNot ?? '';
  whyNot.placeholder = 'Declined at the last review on cost. Revisit at renewal.';
  gapBlock.append(labelled('Why it is not in place', whyNot));

  const raised = document.createElement('input');
  raised.type = 'date';
  raised.value = item.evidence?.raisedOn ?? '';
  gapBlock.append(labelled('Raised with them on', raised,
    'Empty means nobody has told them, and the screen says so in those words.'));

  const response = choose(clientResponses, item.evidence?.clientResponse, 'they have not answered', 'key');
  gapBlock.append(labelled('What they said', response));

  const responseOn = document.createElement('input');
  responseOn.type = 'date';
  responseOn.value = item.evidence?.clientResponseOn ?? '';
  gapBlock.append(labelled('On', responseOn));

  const responseNote = document.createElement('textarea');
  responseNote.rows = 2;
  responseNote.value = item.evidence?.clientResponseNote ?? '';
  responseNote.placeholder = 'Accepted the risk in writing, email from the practice manager.';
  gapBlock.append(labelled('In their words', responseNote));
  body.append(gapBlock);

  const applyState = () => {
    gapBlock.hidden = chosen.value !== 'not_in_place' && chosen.value !== 'partial';
  };
  chosen.addEventListener('change', applyState);
  applyState();

  const actions = document.createElement('div');
  actions.className = 'toolbar';
  actions.append(cpButton('Save', async () => {
    // The whole form is sent every time, empty fields included, because
    // a field left empty is somebody saying it is empty. Half saving it
    // would leave last month's coverage figure on the screen still
    // looking answered.
    const gap = !gapBlock.hidden;
    try {
      await api(`/api/security/clients/${clientId}/items/${item.id}`, {
        method: 'PUT',
        body: {
          state: chosen.value,
          note: note.value.trim() || null,
          checkedOn: checked.value || null,
          reviewDue: due.value || null,
          documentId: doc.value || null,
          systemId: system.value || null,
          productNote: product.value.trim() || null,
          responsibility: who.value || null,
          responsibleNote: whoNote.value.trim() || null,
          coverage: coverage.value.trim() || null,
          // The gap block only applies while something is missing. An
          // answer that moves to "in place" takes its unanswered-gap
          // record with it rather than leaving a stale one behind.
          whyNot: gap ? (whyNot.value.trim() || null) : null,
          raisedOn: gap ? (raised.value || null) : null,
          clientResponse: gap ? (response.value || null) : null,
          clientResponseOn: gap ? (responseOn.value || null) : null,
          clientResponseNote: gap ? (responseNote.value.trim() || null) : null,
        },
      });
      closeModal();
      toast('Recorded');
      await after();
    } catch (err) {
      toast(err.message, 'bad');
    }
  }, 'small primary'));

  if (item.evidence) {
    // Taking it back, which is not the same as answering no. The item
    // goes back to "nobody has said", which is what is true once
    // somebody withdraws what they said.
    actions.append(cpButton('Withdraw this answer', async () => {
      try {
        await api(`/api/security/clients/${clientId}/items/${item.id}`, { method: 'DELETE' });
        closeModal();
        toast('Withdrawn');
        await after();
      } catch (err) {
        toast(err.message, 'bad');
      }
    }, 'small'));
  }
  body.append(actions);

  openModal('Record what is true here', body, { wide: true });
}

// areaKey is which heading the rail is on, or null for all of them.
async function openClientSecurity(clientId, pane, areaKey = null) {
  pane.replaceChildren(text('p', 'Reading...', 'muted'));
  let result;
  let documents = [];
  try {
    result = await api(`/api/security/clients/${clientId}`);
    // For the "written up in" picker. A failure here is not a reason to
    // refuse the whole screen: the picker simply offers nothing.
    try {
      const docs = await api(`/api/documents/clients/${clientId}`);
      documents = (docs.documents ?? []).map((d) => ({ id: d.id, title: d.title }));
    } catch {
      documents = [];
    }
  } catch (err) {
    pane.replaceChildren(text('p', err.message, 'muted'));
    return;
  }
  pane.replaceChildren();

  const again = () => openClientSecurity(clientId, pane, areaKey);
  const context = {
    documents,
    systems: result.systems ?? [],
    responsibilities: result.responsibilities ?? [],
    clientResponses: result.clientResponses ?? [],
  };
  const onRecord = (item) => recordSecurityEvidence(clientId, item, context, again);

  const all = result.areas ?? [];
  // One heading, or all of them. A key in the address that matches no
  // heading shows all of them rather than an empty page: a renamed or
  // removed heading in somebody's bookmark should not look like a
  // client with no security.
  const only = areaKey ? all.find((a) => a.key === areaKey) ?? null : null;
  const areas = only ? [only] : all;

  const head = cpCard(null);
  const title = document.createElement('div');
  title.className = 'page-head';
  title.append(text('h2', only ? only.name : 'Security'));
  if (can('security:setup')) {
    title.append(cpButton('Edit the headings', () => editSecurityShape(again), 'small'));
  }
  head.append(title);

  if (only) {
    // Where you are, and the way back out, because the rail is a list of
    // headings and nothing on it says this is one of seven.
    const crumb = document.createElement('p');
    crumb.className = 'muted';
    const back = document.createElement('a');
    back.append(text('span', 'All of Security'));
    // A real link, so it middle clicks into a new tab like everything
    // else on this page.
    openable(back, routeHref('clients', clientId, 'security'), () => {
      state.client.securityArea = null;
      showClientSection('security');
    });
    crumb.append(back);
    crumb.append(text('span', ` is ${all.length} headings. This is one of them.`));
    head.append(crumb);
  }

  // One sentence, written from the counts. Not a score: a percentage here
  // would be a number nobody can check and everybody would quote.
  // Scoped to what is on the screen, so a heading's page does not open
  // with a sentence about the other six.
  head.append(text('p', only ? summariseAreas(areas) : result.summary, 'muted'));

  if (!result.onPlan) {
    head.append(text('p',
      'Nobody has recorded a plan for this client, so the Entitled to column is undecided throughout. That is not the same as them being unprotected.',
      'muted'));
  }
  pane.append(head);

  if (!areas.length) {
    pane.append(cpEmpty(
      'There are no headings yet',
      'The Security section is organised into headings that are the same on every client. An administrator sets them up once.',
    ));
    return;
  }

  for (const area of areas) pane.append(securityArea(area, onRecord, !only));

  // A plan feature in the Security group that nobody filed anywhere.
  // Named rather than dropped: a security control missing from the
  // security screen is the worst thing this section can do.
  const left = only ? [] : (result.unfiled ?? []);
  if (left.length) {
    const card = cpCard(null);
    card.append(text('h3', 'Not under any heading'));
    card.append(text('p',
      left.length === 1
        ? 'One security feature on the plan is not filed under a heading above, so nothing here asks about it.'
        : `${left.length} security features on the plan are not filed under a heading above, so nothing here asks about them.`,
      'muted'));
    const row = document.createElement('div');
    row.className = 'tag-row';
    for (const feature of left) row.append(text('span', feature.name, 'chip warn'));
    card.append(row);
    pane.append(card);
  }

  pane.append(securityProvenance(result, result.features ?? []));
}

// The same sentence the server writes for the whole section, for one
// heading. Written here rather than asked for, because the screen
// already has every number in it and a second round trip for a sentence
// is a round trip for a sentence.
function summariseAreas(areas) {
  const rows = areas.flatMap((area) => area.items ?? []);
  if (!rows.length) return 'Nothing is listed under this heading yet.';
  const counts = {};
  for (const row of rows) counts[row.answer.state] = (counts[row.answer.state] ?? 0) + 1;
  if (counts.unknown === rows.length) {
    return rows.length === 1
      ? 'Nobody has said anything about the one item here.'
      : `Nobody has said anything about any of the ${rows.length} items here.`;
  }
  const said = [];
  if (counts.in_place) said.push(`${counts.in_place} in place`);
  if (counts.partial) said.push(`${counts.partial} partly`);
  if (counts.not_in_place) said.push(`${counts.not_in_place} not in place`);
  if (counts.not_applicable) said.push(`${counts.not_applicable} not applicable`);
  if (counts.unknown) said.push(`${counts.unknown} nobody has said`);
  const gaps = rows.filter((r) => r.gap).length;
  const conflicts = rows.filter((r) => r.answer.conflict).length;
  const stale = rows.filter((r) => r.answer.stale).length;
  let out = `${said.join(', ')}.`;
  if (gaps) out += ` ${gaps} ${gaps === 1 ? 'thing they pay for is' : 'things they pay for are'} not in place.`;
  if (conflicts) out += ` ${conflicts} ${conflicts === 1 ? 'item disagrees' : 'items disagree'} with what the systems report.`;
  if (stale) out += ` ${stale} ${stale === 1 ? 'is' : 'are'} overdue a review.`;
  const unraised = rows.filter((r) => r.record?.unraised).length;
  if (unraised) {
    out += ` ${unraised} ${unraised === 1 ? 'gap has' : 'gaps have'} never been raised with them.`;
  }
  return out;
}

// --- the headings themselves, which are Lindentech's and not a client's ----
//
// Reached from a client page because that is where somebody notices a
// heading is wrong, but it changes every client at once and says so.

async function editSecurityShape(after) {
  let shape;
  try {
    shape = await api('/api/security/shape');
  } catch (err) {
    return toast(err.message, 'bad');
  }

  const body = document.createElement('div');
  // Adding a heading or an item opens its own modal over this one,
  // which replaces the body. Coming back has to re-open this modal, not
  // just redraw a node that is no longer on the screen.
  const redraw = async () => {
    try {
      shape = await api('/api/security/shape');
    } catch (err) {
      return toast(err.message, 'bad');
    }
    // The rail is built from the cached headings, so a heading added or
    // removed here has to clear that cache. Without this the rail keeps
    // offering one that is gone until the next reload.
    state.securityAreas = null;
    await ensureSecurityAreas();
    drawClientNav();
    draw();
    openModal('The Security headings', body, { wide: true });
    return undefined;
  };

  const filed = (areaId) => shape.items.filter((i) => String(i.areaId) === String(areaId));

  function draw() {
    body.replaceChildren();
    body.append(text('p',
      'These headings and the items under them are the same on every client. Changing one changes every client\'s Security section.',
      'muted'));

    for (const area of shape.areas) {
      const block = document.createElement('div');
      block.className = 'shape-area';

      const head = document.createElement('div');
      head.className = 'page-head';
      head.append(text('strong', area.name));
      head.append(cpButton('Add an item', () => addSecurityItem(area, shape, redraw), 'small'));
      head.append(cpButton('Remove', async () => {
        try {
          await api(`/api/security/areas/${area.id}`, { method: 'DELETE' });
          toast('Heading removed');
          await redraw();
        } catch (err) {
          toast(err.message, 'bad');
        }
      }, 'small'));
      block.append(head);

      const rows = filed(area.id);
      if (!rows.length) {
        block.append(text('p', 'nothing under this heading yet', 'muted'));
      } else {
        const list = document.createElement('div');
        list.className = 'tag-row';
        for (const item of rows) {
          const chip = document.createElement('span');
          chip.className = 'chip';
          chip.append(text('span', item.featureName ?? item.name ?? 'Untitled'));
          if (!item.featureId) chip.append(text('span', ' (stands alone)', 'muted'));
          if (item.standardTitle) chip.append(text('span', ` · ${item.standardTitle}`, 'muted'));
          chip.append(cpButton('Edit', () => editSecurityItem(item, shape, redraw), 'small'));
          const drop = cpButton('x', async () => {
            try {
              await api(`/api/security/items/${item.id}`, { method: 'DELETE' });
              toast('Item removed');
              await redraw();
            } catch (err) {
              toast(err.message, 'bad');
            }
          }, 'small');
          chip.append(drop);
          list.append(chip);
        }
        block.append(list);
      }
      body.append(block);
    }

    if ((shape.unfiled ?? []).length) {
      const note = document.createElement('div');
      note.className = 'notice';
      note.append(text('div',
        `${shape.unfiled.length} plan feature${shape.unfiled.length === 1 ? '' : 's'} in the Security group ${shape.unfiled.length === 1 ? 'is' : 'are'} not under any heading.`));
      body.append(note);
    }

    const add = document.createElement('div');
    add.className = 'toolbar';
    add.append(cpButton('Add a heading', () => addSecurityArea(redraw), 'small primary'));
    add.append(cpButton('Done', async () => { closeModal(); await after(); }, 'small'));
    body.append(add);
  }

  draw();
  openModal('The Security headings', body, { wide: true });
  return undefined;
}

function addSecurityArea(after) {
  const body = document.createElement('div');
  body.className = 'form';

  const nameWrap = document.createElement('label');
  nameWrap.append(text('span', 'Heading'));
  const name = document.createElement('input');
  name.type = 'text';
  name.placeholder = 'Physical and Premises';
  nameWrap.append(name);
  body.append(nameWrap);

  const blurbWrap = document.createElement('label');
  blurbWrap.append(text('span', 'The question it answers'));
  const blurb = document.createElement('input');
  blurb.type = 'text';
  blurb.placeholder = 'Who can get into the building, and what is in it';
  blurbWrap.append(blurb);
  body.append(blurbWrap);

  const actions = document.createElement('div');
  actions.className = 'toolbar';
  actions.append(cpButton('Add it', async () => {
    if (!name.value.trim()) return toast('A heading needs a name', 'bad');
    try {
      await api('/api/security/areas', {
        method: 'POST',
        body: { name: name.value.trim(), blurb: blurb.value.trim() || null },
      });
      closeModal();
      toast('Heading added');
      await after();
    } catch (err) {
      toast(err.message, 'bad');
    }
    return undefined;
  }, 'small primary'));
  body.append(actions);

  openModal('Add a heading', body);
}

// Changing one item's shape, which is Lindentech's and so is the same on
// every client. The two fields that matter here are the ones a client's
// own record is then read against: which standard this item is evidence
// for, and what we normally use for it.
function editSecurityItem(item, shape, after) {
  const body = document.createElement('div');
  body.className = 'form';
  body.append(text('p', item.featureName ?? item.name ?? 'Untitled', 'strong'));
  body.append(text('p', 'On every client, not just this one.', 'muted'));

  const where = choose(shape.areas, item.areaId, 'pick a heading');
  body.append(labelled('Under which heading', where));

  const detail = document.createElement('input');
  detail.type = 'text';
  detail.value = item.detail ?? '';
  detail.placeholder = item.featureDetail ?? 'VLANs separated, and the rules between them written down';
  body.append(labelled('What somebody checking it should look at', detail));

  const standard = choose(shape.standards ?? [], item.standardId, 'not tied to one');
  body.append(labelled('The standard it is evidence for', standard,
    'The why and the how to check are read off the standard rather than typed again here, so the two cannot drift.'));

  const system = choose(shape.systems ?? [], item.defaultSystemId, 'no house answer');
  body.append(labelled('What we normally use', system,
    'A client on something else is then drawn as being on something else, rather than looking the same as everybody.'));

  const actions = document.createElement('div');
  actions.className = 'toolbar';
  actions.append(cpButton('Save', async () => {
    try {
      await api(`/api/security/items/${item.id}`, {
        method: 'PATCH',
        body: {
          version: item.version,
          areaId: where.value || item.areaId,
          detail: detail.value.trim() || null,
          standardId: standard.value || null,
          defaultSystemId: system.value || null,
        },
      });
      closeModal();
      toast('Saved');
      await after();
    } catch (err) {
      toast(err.message, 'bad');
    }
  }, 'small primary'));
  body.append(actions);

  openModal('Change this item', body);
}

function addSecurityItem(area, shape, after) {
  const body = document.createElement('div');
  body.className = 'form';
  body.append(text('p', `Under ${area.name}, on every client.`, 'muted'));

  const filed = new Set(shape.items.filter((i) => i.featureId).map((i) => String(i.featureId)));

  const kindWrap = document.createElement('label');
  kindWrap.append(text('span', 'What kind of item'));
  const kind = document.createElement('select');
  for (const [value, label] of [
    ['feature', 'A plan feature, so the entitlement comes from the plan'],
    ['standalone', 'Something we check that nobody sells as a line item'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    kind.append(option);
  }
  kindWrap.append(kind);
  body.append(kindWrap);

  const featureWrap = document.createElement('label');
  featureWrap.append(text('span', 'Which feature'));
  const feature = document.createElement('select');
  // Only the ones not already filed. A feature belongs under exactly one
  // heading, and offering one that is already somewhere else would be
  // offering an error the database is about to refuse.
  const free = shape.features.filter((f) => !filed.has(String(f.id)));
  for (const entry of free) {
    const option = document.createElement('option');
    option.value = entry.id;
    option.textContent = entry.name;
    feature.append(option);
  }
  featureWrap.append(feature);
  body.append(featureWrap);
  if (!free.length) {
    featureWrap.append(text('span', 'Every plan feature is already under a heading.', 'muted'));
  }

  const nameWrap = document.createElement('label');
  nameWrap.append(text('span', 'What it is called'));
  const name = document.createElement('input');
  name.type = 'text';
  name.placeholder = 'Network segmentation';
  nameWrap.append(name);
  body.append(nameWrap);

  const detailWrap = document.createElement('label');
  detailWrap.append(text('span', 'What somebody checking it should look at'));
  const detail = document.createElement('input');
  detail.type = 'text';
  detail.placeholder = 'VLANs separated, and the rules between them written down';
  detailWrap.append(detail);
  body.append(detailWrap);

  const applyKind = () => {
    featureWrap.hidden = kind.value !== 'feature';
    nameWrap.hidden = kind.value === 'feature';
  };
  kind.addEventListener('change', applyKind);
  applyKind();

  const actions = document.createElement('div');
  actions.className = 'toolbar';
  actions.append(cpButton('Add it', async () => {
    const asFeature = kind.value === 'feature';
    if (asFeature && !feature.value) return toast('Pick a feature', 'bad');
    if (!asFeature && !name.value.trim()) return toast('An item needs a name', 'bad');
    try {
      await api('/api/security/items', {
        method: 'POST',
        body: {
          areaId: area.id,
          featureId: asFeature ? feature.value : null,
          name: asFeature ? null : name.value.trim(),
          detail: detail.value.trim() || null,
        },
      });
      closeModal();
      toast('Item added');
      await after();
    } catch (err) {
      toast(err.message, 'bad');
    }
    return undefined;
  }, 'small primary'));
  body.append(actions);

  openModal('Add an item', body);
}


// Where the last column's answers came from, and what it still cannot
// answer. One block under the table rather than a repeated line on every
// row, but never nothing: a column with no stated source is a column
// nobody should trust.
function securityProvenance(result, rows) {
  const note = document.createElement('div');
  note.className = 'notice';
  note.append(text('div', 'Entitled to it and running it are two different questions.'));

  // One line per system, because they are joined and read
  // independently. Huntress being a day old says nothing about whether
  // EasyDMARC has ever been asked, and one sentence covering both
  // would be wrong about one of them.
  //
  // Only the systems something on this screen actually depends on. A
  // system nothing is mapped to has nothing to be stale about.
  const inUse = new Set(rows.map((r) => r.inPlace?.source).filter(Boolean));
  for (const source of result.sources ?? []) {
    if (!inUse.has(source.key)) continue;

    if (!source.link) {
      note.append(text('div',
        `Nothing in ${source.label} is joined to this client, so ${source.label} has not been asked about them. That is a gap in our mapping, not a statement about the client. Admin, Integrations, then that system's Mapping tab, is where they are joined.`,
        'muted'));
      continue;
    }

    const where = source.link.orgName ?? `organisation ${source.link.orgId}`;
    const read = source.reading?.fetchedAt ?? null;
    note.append(text('div',
      read
        ? `Read from ${source.label}, ${where}, on ${when(read)}.`
        : `Joined to ${source.label}, ${where}, and nothing has been read yet. Admin, Integrations, then its import, is where that is run.`,
      'muted'));

    if (source.link.matchedBy !== 'person') {
      note.append(text('div',
        `That ${source.label} match was made on a name and nobody has confirmed it.`,
        'muted'));
    }
    if (source.reading?.lastError) {
      note.append(text('div', `The last ${source.label} read failed: ${source.reading.lastError}`, 'muted'));
    }
  }

  // The gap, stated on the screen that has it rather than only in the
  // docs. Some of what Lindentech sells under Security still has
  // nothing that could answer it.
  const unanswerable = rows.filter((r) => r.inPlace?.state === 'notMapped').length;
  if (unanswerable > 0) {
    note.append(text('div',
      `${unanswerable} of these ${unanswerable === 1 ? 'has' : 'have'} no source at all. Huntress sells Managed Email Security but publishes no per organisation count of it, and the password manager is a vendor nothing here reads, so those rows say nobody has checked rather than drawing a tick.`,
      'muted'));
  }

  return note;
}

const IN_PLACE_WORD = {
  active: 'running',
  partial: 'partly',
  inactive: 'not running',
  pending: 'counted, not confirmed',
  notSynced: 'not read yet',
  notJoined: 'not joined',
  notMapped: 'nobody has checked',
};

const IN_PLACE_CHIP = {
  active: 'chip ok',
  partial: 'chip warn',
  inactive: 'chip bad',
  pending: 'chip warn',
};

function inPlaceCell(row) {
  const cell = document.createElement('td');
  const state = row.inPlace?.state ?? 'notMapped';
  const word = IN_PLACE_WORD[state] ?? 'nobody has checked';
  const chip = IN_PLACE_CHIP[state] ?? null;

  // The four states nobody has answered are drawn as absent, not as a
  // cross. "Huntress says they are not running it" and "nobody asked"
  // are opposite facts and must never render the same.
  if (chip) cell.append(text('span', word, chip));
  else cell.append(text('span', word, 'muted'));

  // EasyDMARC gives a sentence of its own, because "3 of 4 sending
  // domains at enforcement" says more than a bare number and a unit.
  const detail = row.inPlace?.detail ?? null;
  const product = row.inPlace?.product ?? null;
  if (detail) {
    cell.append(text('div', detail, 'muted'));
  } else if (row.inPlace?.count !== null && row.inPlace?.count !== undefined && product) {
    cell.append(text('div', `${row.inPlace.count} ${product.unit}`, 'muted'));
  }

  // A compliance percentage is never shown without the dates it covers.
  // On its own it is a number nobody can check.
  const compliance = row.inPlace?.compliance ?? null;
  const window = row.inPlace?.window ?? null;
  if (compliance !== null && window) {
    cell.append(text('div',
      `${compliance}% of mail compliant, ${window.start} to ${window.end}`,
      'muted'));
  }

  const health = row.inPlace?.health ?? null;
  if (health) {
    const problems = [];
    if ((health.unresponsiveAgents ?? 0) > 0) problems.push(`${health.unresponsiveAgents} not calling home`);
    if ((health.outdatedAgents ?? 0) > 0) problems.push(`${health.outdatedAgents} out of date`);
    if ((health.isolatedAgents ?? 0) > 0) problems.push(`${health.isolatedAgents} isolated`);
    // Deployed and working are different, and this is the only place the
    // difference shows.
    if (problems.length > 0) cell.append(text('div', problems.join(', '), 'warn-text'));
  }

  if (state === 'pending') {
    cell.append(text('div', 'the quick read has a count, not a product', 'muted'));
  }

  if (row.inPlace?.sourceLabel && ['active', 'partial', 'inactive', 'pending'].includes(state)) {
    cell.append(text('div', `per ${row.inPlace.sourceLabel}`, 'muted'));
  }

  // A number on its own is a dead end. Which three of the four, and
  // which one is not, is a click away on the section that lists them.
  if (row.inPlace?.source === 'easydmarc' && ['active', 'partial', 'inactive'].includes(state)) {
    const go = text('a', 'See the domains', 'link');
    openable(go, routeHref('clients', state.client.id, 'domains'),
      () => showClientSection('domains'));
    cell.append(go);
  }

  return cell;
}

// One word for an inclusion, used in a sentence rather than as a chip.
function inclusionWord(included) {
  switch (included) {
    case 'yes': return 'included';
    case 'no': return 'not included';
    case 'addon': return 'an add on';
    case 'optional': return 'optional';
    case 'payg': return 'pay as you go';
    case 'quoted': return 'quoted';
    default: return 'nothing';
  }
}

function inclusionCell(row) {
  const cell = document.createElement('td');
  // Undecided is drawn as undecided. A cross would say somebody
  // considered it and said no, and nobody did.
  if (!row.decided) {
    cell.append(text('span', 'undecided', 'chip'));
    return cell;
  }
  const kind = row.included === 'yes' ? 'ok' : (row.included === 'no' ? '' : 'warn');
  cell.append(text('span', inclusionWord(row.included), `chip ${kind}`.trim()));
  return cell;
}


// --- joining clients, and saying what a product answers -----------------
//
// Two pieces of configuration, and the client Security section can say
// nothing until both are done.
//
//   1. which record over there is which client here
//   2. which of their products answers which plan feature
//
// Both belong to an integration rather than to any one import, so they
// are drawn on that integration's own page under Import. There is no
// screen of their own: a vendor is set up in Integrations and
// everything else about it is in its block, which is the same for
// every vendor added after.
//
// Neither job is guessed. A name match is offered as a proposal and
// recorded as a proposal; nothing here decides on its own that two
// names being equal makes two records the same company.

const MATCH_STATE_CHIP = {
  linked: 'chip ok',
  proposed: 'chip warn',
  ambiguous: 'chip warn',
  unmatched: 'chip',
};

// --- joining -------------------------------------------------------------

async function drawMatching(source, card) {
  let title = `Clients and ${source.label}`;
  card.replaceChildren(text('h2', title));
  card.append(text('p', `Reading ${source.label}...`, 'muted'));

  let view;
  try {
    view = await api(`/api/security/sources/${source.key}/organisations`);
  } catch (err) {
    card.replaceChildren(text('h2', title));
    card.append(cpEmpty(
      err.payload?.needsConnector ? `${source.label} is not connected` : `${source.label} could not be read`,
      err.payload?.needsConnector
        ? 'Credentials is the tab above. Create them with read access only.'
        : err.message,
    ));
    return;
  }

  // The server names the thing, so a vendor that calls it something
  // else again needs no change here.
  title = `Clients and ${source.label} ${view.noun ?? 'records'}`;
  card.replaceChildren(text('h2', title));

  const counts = document.createElement('div');
  counts.className = 'stat-row';
  counts.append(
    stat(view.counts.organisations, `in ${source.label}`),
    stat(view.counts.linked, 'joined', view.counts.linked > 0 ? 'good' : ''),
    stat(view.counts.proposed, 'same name, unconfirmed', view.counts.proposed > 0 ? 'warn' : ''),
    stat(view.counts.ambiguous, 'cannot be guessed', view.counts.ambiguous > 0 ? 'warn' : ''),
    stat(view.counts.unmatched, 'no client here'),
    stat(view.counts.unjoined, 'clients not joined'),
  );
  card.append(counts);

  if (view.counts.missing > 0) {
    // Not deleted. A short list from a half failed call must not unjoin
    // forty clients, so this is said out loud and left for a person.
    const warn = document.createElement('div');
    warn.className = 'notice warn';
    const noun = view.noun ?? 'records';
    const one = noun.replace(/s$/, '');
    warn.append(text('div', `${view.counts.missing} joined ${view.counts.missing === 1 ? `${one} is` : `${noun} are`} no longer in ${source.label}.`));
    warn.append(text('div',
      view.missing.map((m) => `${m.clientName ?? 'a client'} is joined to ${m.externalName ?? m.externalId}`).join('; '),
      'muted'));
    warn.append(text('div',
      'Nothing has been unjoined. Their reading will keep getting older and the client page says so.',
      'muted'));
    card.append(warn);
  }

  if (view.counts.proposed > 0) {
    const row = document.createElement('div');
    row.className = 'toolbar';
    const accept = document.createElement('button');
    accept.className = 'primary';
    accept.textContent = `Join the ${view.counts.proposed} that match by name`;
    accept.addEventListener('click', async () => {
      accept.disabled = true;
      try {
        const result = await api(`/api/security/sources/${source.key}/organisations/accept`, { method: 'POST' });
        toast(`Joined ${result.linked}${result.refused.length > 0 ? `, refused ${result.refused.length}` : ''}`, 'ok');
        await drawMatching(source, card);
      } catch (err) {
        toast(err.message, 'bad');
        accept.disabled = false;
      }
    });
    row.append(accept);
    row.append(text('span',
      'These are recorded as matched by name, not confirmed by a person, and the rows keep saying so.',
      'muted'));
    card.append(row);
  }

  const unconfirmed = view.rows.filter((r) => r.state === 'linked' && r.matchedBy !== 'person');
  if (unconfirmed.length > 0) {
    const bar = document.createElement('div');
    bar.className = 'toolbar';

    const count = text('span', '', 'muted');
    const confirmSelected = document.createElement('button');
    confirmSelected.className = 'primary';

    const selected = () => [...card.querySelectorAll('.confirm-pick:checked')]
      .map((box) => box.value);

    const refresh = () => {
      const n = selected().length;
      confirmSelected.textContent = n === 0
        ? `Confirm all ${unconfirmed.length}`
        : `Confirm ${n} selected`;
      count.textContent = n === 0
        ? `${unconfirmed.length} joined by name that nobody has looked at. Tick the ones you have checked, or confirm the lot.`
        : '';
    };
    card.addEventListener('change', (event) => {
      if (event.target.classList?.contains('confirm-pick')) refresh();
    });

    confirmSelected.addEventListener('click', async () => {
      confirmSelected.disabled = true;
      try {
        // No selection means all of them, which is what the button
        // says at that point rather than something it does quietly.
        const result = await api(`/api/security/sources/${source.key}/clients/confirm`, {
          method: 'POST',
          body: { clientIds: selected() },
        });
        toast(`Confirmed ${result.confirmed}`, 'ok');
        await drawMatching(source, card);
      } catch (err) {
        toast(err.message, 'bad');
        confirmSelected.disabled = false;
      }
    });

    const all = document.createElement('button');
    all.textContent = 'Select all';
    all.addEventListener('click', () => {
      const boxes = [...card.querySelectorAll('.confirm-pick')];
      const every = boxes.every((b) => b.checked);
      for (const box of boxes) box.checked = !every;
      all.textContent = every ? 'Select all' : 'Clear';
      refresh();
    });

    bar.append(confirmSelected, all, count);
    card.append(bar);
    refresh();
  }

  if (view.rows.length === 0) {
    card.append(cpEmpty(
      `${source.label} reports no ${view.noun ?? 'records'}`,
      'The credentials work and the account has nothing in it, which is a different thing from the connector being wrong.',
    ));
    return;
  }

  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of ['', `In ${source.label}`, 'State', 'Client here', '']) hr.append(text('th', h));
  thead.append(hr);
  const tbody = document.createElement('tbody');

  for (const row of view.rows) tbody.append(matchRow(source, row, view, card));
  table.append(thead, tbody);

  const flush = document.createElement('div');
  flush.className = 'card flush';
  flush.append(table);
  card.append(flush);
}

function matchRow(source, row, view, card) {
  const tr = document.createElement('tr');

  // Only the rows a bulk confirm would touch get a box. An empty cell
  // on the others says they are not part of that decision, which a
  // disabled box would not.
  const pick = document.createElement('td');
  if (row.state === 'linked' && row.matchedBy !== 'person') {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'confirm-pick';
    box.value = row.clientId;
    box.setAttribute('aria-label', `Confirm ${row.externalName ?? row.externalId}`);
    pick.append(box);
  }
  tr.append(pick);

  const org = document.createElement('td');
  org.append(text('div', row.externalName ?? row.externalId));
  // Which organisation the group sits under. Two organisations can
  // hold a group of the same name, and a row that cannot say which is
  // a row nobody can act on.
  if (row.context) org.append(text('div', `under ${row.context}`, 'muted'));
  if (row.renamedFrom) {
    // Named rather than silently accepted. A renamed organisation may be
    // the same company or a reused shell, and only a person knows which.
    org.append(text('div', `Was "${row.renamedFrom}" when it was joined.`, 'muted'));
  }
  tr.append(org);

  const state = document.createElement('td');
  state.append(text('span', matchStateWord(row), MATCH_STATE_CHIP[row.state] ?? 'chip'));
  if (row.sentence) state.append(text('div', row.sentence, 'muted'));
  tr.append(state);

  const client = document.createElement('td');
  if (row.clientName) {
    client.append(text('div', row.clientName));
    if (row.state === 'linked') {
      client.append(text('div',
        row.matchedBy === 'person'
          ? `Confirmed by a person${row.confirmedAt ? ` on ${when(row.confirmedAt)}` : ''}.`
          : 'Matched by name. Nobody has looked at it.',
        'muted'));
    }
  } else {
    client.append(text('span', 'nobody', 'muted'));
  }
  tr.append(client);

  const actions = document.createElement('td');
  actions.className = 'right';

  if (row.state === 'linked') {
    if (row.matchedBy !== 'person') {
      actions.append(secButton('Confirm', async () => {
        await api(`/api/security/sources/${source.key}/clients/${row.clientId}/confirm`, { method: 'POST' });
        toast('Confirmed', 'ok');
        await drawMatching(source, card);
      }));
    }
    actions.append(secButton('Unjoin', async () => {
      await api(`/api/security/sources/${source.key}/clients/${row.clientId}/link`, { method: 'DELETE' });
      toast('Unjoined, and the reading with it', 'ok');
      await drawMatching(source, card);
    }));
  } else {
    if (row.state === 'proposed') {
      actions.append(secButton('Join', async () => {
        await joinOrganisation(source, row.clientId, row, card);
      }, 'primary'));
    }
    actions.append(secButton('Choose a client', () => {
      openClientPicker(source, row, view, card);
    }));
  }

  tr.append(actions);
  return tr;
}

function matchStateWord(row) {
  if (row.state === 'linked') return 'joined';
  if (row.state === 'proposed') return 'same name';
  if (row.state === 'ambiguous') return 'cannot be guessed';
  return 'no match';
}

function secButton(label, onClick, className = '') {
  const el = document.createElement('button');
  el.textContent = label;
  if (className) el.className = className;
  el.addEventListener('click', async () => {
    el.disabled = true;
    try {
      await onClick();
    } catch (err) {
      toast(err.message, 'bad');
      el.disabled = false;
    }
  });
  return el;
}

async function joinOrganisation(source, clientId, row, card) {
  await api(`/api/security/sources/${source.key}/clients/${clientId}/link`, {
    method: 'PUT',
    body: { externalId: row.externalId, externalName: row.externalName },
  });
  toast('Joined', 'ok');
  closeModal();
  await drawMatching(source, card);
}

// A search rather than a select. There are around 1,500 clients and a
// select holding all of them, once per row, is a screen nobody can use.
function openClientPicker(source, row, view, card) {
  const body = document.createElement('div');
  body.append(text('p',
    `Which client is "${row.externalName ?? row.externalId}"? Only clients that are not already joined to something in ${source.label} are listed.`,
    'muted'));

  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Search the client list';
  body.append(search);

  const list = document.createElement('div');
  list.className = 'pick-list';
  body.append(list);

  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const matches = view.unjoined
      .filter((c) => q === '' || c.name.toLowerCase().includes(q))
      .slice(0, 50);

    list.replaceChildren();
    if (matches.length === 0) {
      list.append(text('p', 'No client here matches that, and none of them are joined already.', 'muted'));
      return;
    }
    for (const client of matches) {
      const button = secButton(client.name, async () => {
        await joinOrganisation(source, client.id, row, card);
      });
      button.className = 'link';
      const line = document.createElement('div');
      line.append(button);
      if (client.status && client.status !== 'active') {
        line.append(text('span', client.status, 'chip'));
      }
      list.append(line);
    }
    if (view.unjoined.length > matches.length) {
      list.append(text('p', `${view.unjoined.length - matches.length} more. Narrow the search.`, 'muted'));
    }
  };

  search.addEventListener('input', draw);
  draw();
  openModal(`Join to a client`, body);
}

// --- which product answers which feature ---------------------------------

async function drawFeatureMapping(card, onlySource = null) {
  const title = onlySource ? 'What its products answer' : 'Vendor products and plan features';
  card.replaceChildren(text('h2', title));
  card.append(text('p', 'Reading...', 'muted'));

  let view;
  try {
    view = await api('/api/security/mapping');
  } catch (err) {
    card.replaceChildren(text('h2', title));
    card.append(cpEmpty('That could not be read', err.message));
    return;
  }

  const products = onlySource
    ? view.products.filter((p) => p.source === onlySource)
    : view.products;

  card.replaceChildren(text('h2', title));
  card.append(text('p',
    'The vendors report products. Lindentech sells features. Which one answers which is stored here rather than matched on a name, because "Endpoint Protection" is our word for it and somebody else calls theirs something else.',
    'muted'));

  if (products.length === 0) {
    card.append(cpEmpty(
      'This one reports nothing the Security section asks about',
      'It still imports, it just has no product that answers a plan feature.',
    ));
    return;
  }

  if (view.features.length === 0) {
    card.append(cpEmpty(
      'There are no plan features yet',
      'Plans is where features come from, imported from the Halo agreements. Until there are some, there is nothing for a vendor product to answer.',
    ));
    return;
  }

  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  const headings = onlySource
    ? ['Reports', 'Counted in', 'Answers this feature', '']
    : ['System', 'Reports', 'Counted in', 'Answers this feature', ''];
  for (const h of headings) hr.append(text('th', h));
  thead.append(hr);
  const tbody = document.createElement('tbody');

  for (const product of products) {
    const tr = document.createElement('tr');

    if (!onlySource) tr.append(text('td', product.sourceLabel));

    const what = document.createElement('td');
    what.append(text('div', product.name));
    what.append(text('div', product.blurb, 'muted'));
    tr.append(what);

    tr.append(text('td', product.unit));

    const pick = document.createElement('td');
    const select = document.createElement('select');
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = 'nobody has said';
    select.append(blank);
    for (const feature of view.features) {
      // A feature another vendor already answers is not offered. Two
      // systems answering one row would need a rule for when they
      // disagree, and there is no honest one.
      const spokenFor = feature.takenBy && feature.takenBy !== product.source;
      if (spokenFor && String(feature.id) !== String(product.featureId)) continue;

      const option = document.createElement('option');
      option.value = feature.id;
      option.textContent = feature.security
        ? feature.name
        : `${feature.name} (${feature.groupName ?? 'no group'})`;
      if (String(feature.id) === String(product.featureId)) option.selected = true;
      select.append(option);
    }
    select.addEventListener('change', async () => {
      select.disabled = true;
      try {
        if (select.value === '') {
          if (product.featureId) {
            await api(`/api/security/mapping/feature/${product.featureId}`, { method: 'DELETE' });
          }
          toast(`${product.name} answers nothing`, 'ok');
        } else {
          await api(`/api/security/mapping/${product.source}/${product.key}`, {
            method: 'PUT',
            body: { featureId: select.value },
          });
          toast(`${product.name} answers that feature`, 'ok');
        }
        await drawFeatureMapping(card);
      } catch (err) {
        toast(err.message, 'bad');
        select.disabled = false;
      }
    });
    pick.append(select);
    tr.append(pick);

    const note = document.createElement('td');
    if (!product.featureId) {
      note.append(text('span', 'the client Security section says nothing for this', 'muted'));
    }
    tr.append(note);

    tbody.append(tr);
  }
  table.append(thead, tbody);

  const flush = document.createElement('div');
  flush.className = 'card flush';
  flush.append(table);
  card.append(flush);

  // The gap, stated. Two of the things Lindentech sells under Security
  // still cannot be answered by anything, and a screen that did not say
  // so would look like it had simply not been finished.
  if (onlySource) return;
  const note = document.createElement('div');
  note.className = 'notice';
  note.append(text('div', 'These two systems cannot answer everything under Security.'));
  note.append(text('div',
    'Huntress sells Managed Email Security but publishes no per organisation count of it, only incidents, so a client with the product and no incidents would look identical to a client without it. The password manager is a vendor nothing here reads. Those rows keep saying nobody has checked until there is a source that can honestly answer them.',
    'muted'));
  card.append(note);
}


// --- domains, ours against EasyDMARC's ----------------------------------
//
// A join, not an import. The asset came from Halo and may have a
// technician's notes on it; EasyDMARC knows the policy and how much
// mail is passing. Neither overwrites the other, and the screen says
// which system said which thing.

const DMARC_POLICY_CHIP = {
  reject: 'chip ok',
  quarantine: 'chip ok',
  none: 'chip warn',
  missing: 'chip bad',
  invalid: 'chip bad',
};

function dmarcCell(row) {
  const cell = document.createElement('td');

  if (!row) { cell.append(text('span', 'not known', 'muted')); return cell; }

  if (row.notADomainName) {
    // Said rather than hidden. An asset called "Main website" cannot be
    // looked up, and that is a thing to fix in the name.
    cell.append(text('span', 'name is not a domain', 'muted'));
    return cell;
  }
  if (row.ambiguous) {
    cell.append(text('span', 'cannot be matched', 'muted'));
    cell.append(text('div', `shares a name with ${row.ambiguousWith.join(', ')}`, 'muted'));
    return cell;
  }
  if (!row.easydmarc) {
    // Documented here and EasyDMARC has never heard of it. Either
    // nobody put it in, or it is not theirs any more.
    cell.append(text('span', 'not in EasyDMARC', 'muted'));
    return cell;
  }

  const d = row.easydmarc;
  cell.append(text('span', d.policyWord ?? d.policy, DMARC_POLICY_CHIP[d.policy] ?? 'chip'));
  if (d.type) {
    // A parked domain at reject is correct and expected. A sending one
    // at none is not, and the two must not read the same.
    cell.append(text('div', d.type === 'sending' ? 'they send from it' : 'parked', 'muted'));
  }
  return cell;
}

function dmarcMailCell(row) {
  const cell = document.createElement('td');
  const d = row?.easydmarc ?? null;
  if (!d) { cell.append(text('span', '', 'muted')); return cell; }

  if (d.type !== 'sending') {
    cell.append(text('span', 'no mail expected', 'muted'));
    return cell;
  }
  const bits = [];
  if (d.spfPassRate !== null && d.spfPassRate !== undefined) bits.push(`SPF ${d.spfPassRate}%`);
  if (d.dkimPassRate !== null && d.dkimPassRate !== undefined) bits.push(`DKIM ${d.dkimPassRate}%`);
  if (bits.length === 0) {
    cell.append(text('span', 'nothing reported', 'muted'));
    return cell;
  }
  cell.append(text('div', bits.join(', ')));
  if (d.compliance !== null && d.compliance !== undefined) {
    cell.append(text('div', `${d.compliance}% compliant`, 'muted'));
  }
  if (d.volume !== null && d.volume !== undefined) {
    cell.append(text('div', `${d.volume} messages seen`, 'muted'));
  }
  return cell;
}

function renderDmarcExtras(pane, data, dmarc) {
  const card = cpCard('EasyDMARC');

  if (!dmarc) {
    card.append(text('p', 'EasyDMARC could not be read just now, so this section is only what Halo has.', 'muted'));
    pane.append(card);
    return;
  }

  if (!dmarc.joined) {
    card.append(text('p',
      'No EasyDMARC domain group is joined to this client, so nothing here can say whether these domains are protected. That is a gap in our mapping, not a statement about the client. Admin, Integrations, then the EasyDMARC Mapping tab, is where they are joined.',
      'muted'));
    pane.append(card);
    return;
  }

  if (!dmarc.read) {
    const where = dmarc.link?.groupName ?? `group ${dmarc.link?.groupId}`;
    card.append(text('p',
      `Joined to the EasyDMARC domain group ${where}, and nothing has been read yet. Admin, Integrations, then its import, is where that is run.`,
      'muted'));
    pane.append(card);
    return;
  }

  const counts = document.createElement('div');
  counts.className = 'stat-row';
  counts.append(
    stat(dmarc.counts.watched, 'EasyDMARC watches'),
    stat(dmarc.counts.matched, 'matched to one here', dmarc.counts.matched > 0 ? 'good' : ''),
    stat(dmarc.counts.undocumented, 'not written down here',
      dmarc.counts.undocumented > 0 ? 'warn' : ''),
    stat(dmarc.counts.unwatched, 'here but not in EasyDMARC',
      dmarc.counts.unwatched > 0 ? 'warn' : ''),
  );
  card.append(counts);
  card.append(text('p',
    `Read from the EasyDMARC domain group ${dmarc.link?.groupName ?? 'this client is joined to'}, on ${when(dmarc.fetchedAt)}.`,
    'muted'));
  if (dmarc.lastError) {
    card.append(text('p', `The last read failed: ${dmarc.lastError}`, 'muted'));
  }
  pane.append(card);

  if (dmarc.extra.length === 0) {
    pane.append(cpEmpty(
      'EasyDMARC is watching nothing this client has not already got documented',
      'Every domain over there lines up with one here. The column above says what each one is published at.',
    ));
    return;
  }

  // The list this whole screen exists for.
  const list = cpCard(null);
  list.append(text('h2', `${dmarc.extra.length} ${dmarc.extra.length === 1 ? 'domain' : 'domains'} EasyDMARC watches that nobody has written down here`));
  list.append(text('p',
    'Adding one creates a domain asset against this client, named as EasyDMARC names it, and marked as having come from there. It does not touch anything already documented.',
    'muted'));
  pane.append(list);

  const card2 = document.createElement('div');
  card2.className = 'card flush';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of ['Domain', 'DMARC', 'Sends', '']) hr.append(text('th', h));
  thead.append(hr);
  const tbody = document.createElement('tbody');

  for (const row of dmarc.extra) {
    const tr = document.createElement('tr');
    tr.append(text('td', row.domain));

    const policy = document.createElement('td');
    policy.append(text('span', row.policyWord ?? row.policy, DMARC_POLICY_CHIP[row.policy] ?? 'chip'));
    tr.append(policy);

    tr.append(text('td', row.type === 'sending' ? 'yes' : 'parked',
      row.type === 'sending' ? '' : 'muted'));

    const actions = document.createElement('td');
    actions.className = 'right';
    actions.append(secButton('Add as a domain', async () => {
      await api(`/api/security/clients/${data.client.id}/domains/adopt`, {
        method: 'POST',
        body: { domain: row.domain },
      });
      toast(`${row.domain} written down`, 'ok');
      // Reopened rather than patched in: the asset list the rest of
      // the page is drawn from came down with the client, and a row
      // added to one copy and not the other is how a screen starts
      // disagreeing with itself.
      await openClient(data.client.id, 'domains');
    }));
    tr.append(actions);
    tbody.append(tr);
  }
  table.append(thead, tbody);
  card2.append(table);
  pane.append(card2);
}


// --- machines, ours against Huntress's ----------------------------------
//
// The same three way join the Domains section does for EasyDMARC, for
// the same reason. The asset came from Halo; Huntress knows whether
// there is an agent on it, whether EDR is actually installed and when
// the machine last called home. Neither overwrites the other.
//
// The third list is the one that earns it: machines Huntress is
// protecting that nobody here has documented.

function renderAgentOverlay(pane, agents) {
  if (!agents) return;

  const card = cpCard('Huntress');

  if (!agents.joined) {
    card.append(text('p',
      'No Huntress organisation is joined to this client, so nothing here can say which machines have an agent on them. That is a gap in our mapping, not a statement about the client. Admin, Integrations, then the Huntress Mapping tab, is where they are joined.',
      'muted'));
    pane.append(card);
    return;
  }

  if (!agents.read) {
    const where = agents.link?.orgName ?? `organisation ${agents.link?.orgId}`;
    card.append(text('p',
      `Joined to Huntress, ${where}, and the machine list has not been read yet. Admin, Integrations, HUNTRESS, Machines is where that runs.`,
      'muted'));
    pane.append(card);
    return;
  }

  const c = agents.counts;
  const counts = document.createElement('div');
  counts.className = 'stat-row';
  counts.append(
    stat(c.agents, 'Huntress machines'),
    stat(c.matched, 'matched to one here', c.matched > 0 ? 'good' : ''),
    // Present but not protected. The number that matters most.
    stat(c.withoutEdr, 'no EDR installed', c.withoutEdr > 0 ? 'bad' : ''),
    stat(c.quiet, `quiet ${agents.quietAfterDays}+ days`, c.quiet > 0 ? 'warn' : ''),
    stat(c.undocumented, 'not written down here', c.undocumented > 0 ? 'warn' : ''),
    stat(c.noAgent, 'here with no agent', c.noAgent > 0 ? 'warn' : ''),
    // Without this the arithmetic does not close: documented is
    // matched, plus no agent, plus these.
    stat(c.ambiguous, 'cannot be matched', c.ambiguous > 0 ? 'warn' : ''),
  );
  card.append(counts);
  card.append(text('p',
    `Read from Huntress, ${agents.link?.orgName ?? 'the joined organisation'}, on ${when(agents.fetchedAt)}. Matched on hostname: Huntress reports a serial number and our assets have no serial column to match it against.`,
    'muted'));
  pane.append(card);

  // Documented here, could have an agent, has not got one. Not proof
  // of anything on its own, which is why it is a list and not a
  // verdict.
  const bare = agents.rows.filter((r) => !r.agent && !r.ambiguous);
  if (bare.length > 0) {
    // Active first. A machine that was decommissioned having no agent
    // is expected and should not be at the top of a list somebody is
    // reading as a list of problems.
    const live = bare.filter((r) => r.status === 'active');
    const retired = bare.filter((r) => r.status !== 'active');
    const sorted = [...live, ...retired];
    pane.append(agentTable(
      `${bare.length} ${bare.length === 1 ? 'machine' : 'machines'} here with no Huntress agent`,
      `Servers, workstations, laptops and virtual machines only, so a printer is not counted. ${live.length} of them are active${retired.length > 0 ? `, and ${retired.length} are inactive or archived, where having no agent is what you would expect` : ''}.`,
      sorted.map((r) => ({ name: r.name, status: r.status })),
      ['Asset', 'Status'],
      (row) => [text('td', row.name), text('td', row.status ?? '', 'muted')],
    ));
  }

  if (agents.extra.length > 0) {
    pane.append(agentTable(
      `${agents.extra.length} ${agents.extra.length === 1 ? 'machine' : 'machines'} Huntress protects that nobody has written down here`,
      'Huntress has an agent on these and there is no asset for them. Either they were never documented, or they are not this client\'s any more.',
      agents.extra,
      ['Machine', 'EDR', 'Last heard from', 'OS'],
      (a) => [
        text('td', a.hostname ?? 'unnamed'),
        agentEdrCell(a),
        agentQuietCell(a, agents.quietAfterDays),
        text('td', a.os ?? '', 'muted'),
      ],
    ));
  }

  // Assets that share a hostname with another asset here. Nothing can
  // be attached to either, and the cause is almost always two records
  // for one machine, which is worth finding on its own.
  const tangled = agents.rows.filter((r) => r.ambiguous);
  if (tangled.length > 0) {
    pane.append(agentTable(
      `${tangled.length} that cannot be matched`,
      'These share a name with another asset here, so attaching a machine to one of them would be a guess. Usually two records for one machine.',
      tangled.map((r) => ({ name: r.name, status: r.status })),
      ['Asset', 'Status'],
      (row) => [text('td', row.name), text('td', row.status ?? '', 'muted')],
    ));
  }

  const matched = agents.rows.filter((r) => r.agent);
  if (matched.length > 0) {
    pane.append(agentTable(
      `${matched.length} matched`,
      'The asset here, and what Huntress says about the machine it is.',
      matched,
      ['Asset', 'EDR', 'Last heard from', 'Tamper protection'],
      (r) => [
        text('td', r.name),
        agentEdrCell(r.agent),
        agentQuietCell(r.agent, agents.quietAfterDays),
        agentTamperCell(r.agent),
      ],
    ));
  }
}

function agentTable(title, blurb, rows, headings, cells) {
  const wrap = document.createElement('div');
  const head = cpCard(null);
  head.append(text('h2', title));
  if (blurb) head.append(text('p', blurb, 'muted'));
  wrap.append(head);

  const card = document.createElement('div');
  card.className = 'card flush';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of headings) hr.append(text('th', h));
  thead.append(hr);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const cell of cells(row)) tr.append(cell);
    tbody.append(tr);
  }
  table.append(thead, tbody);
  card.append(table);
  wrap.append(card);
  return wrap;
}

function agentEdrCell(agent) {
  const cell = document.createElement('td');
  if (!agent) { cell.append(text('span', '', 'muted')); return cell; }
  if (agent.edrInstalled) {
    cell.append(text('span', 'installed', 'chip ok'));
    cell.append(text('div', agent.edrVersion, 'muted'));
  } else {
    // An agent with no EDR on it. The machine is in Huntress and is
    // not protected by the thing the client is paying for.
    cell.append(text('span', 'not installed', 'chip bad'));
  }
  return cell;
}

function agentQuietCell(agent, after) {
  const cell = document.createElement('td');
  if (!agent) { cell.append(text('span', '', 'muted')); return cell; }
  if (agent.unknown) {
    // Nobody said. Not the same as never having called home, and not
    // counted as quiet.
    cell.append(text('span', 'not reported', 'muted'));
    return cell;
  }
  const word = agent.days === 0 ? 'today' : `${agent.days} ${agent.days === 1 ? 'day' : 'days'} ago`;
  cell.append(text('span', word, agent.quiet ? 'chip warn' : 'muted'));
  if (agent.quiet) cell.append(text('div', `quiet for ${after} days or more`, 'muted'));
  return cell;
}

function agentTamperCell(agent) {
  const cell = document.createElement('td');
  const { tamperConfigured: want, tamperActual: got } = agent ?? {};
  // Null on either side means the agent cannot do it, which is not a
  // mismatch and must not be drawn as one.
  if (want === null || want === undefined || got === null || got === undefined) {
    cell.append(text('span', 'not reported', 'muted'));
  } else if (want && !got) {
    cell.append(text('span', 'asked for, not on', 'chip warn'));
  } else if (want && got) {
    cell.append(text('span', 'on', 'chip ok'));
  } else {
    cell.append(text('span', 'not asked for', 'muted'));
  }
  return cell;
}


// --- what answers a standard --------------------------------------------
//
// A standard links to a signal, and a signal is something a system has
// declared it can measure. The catalogue comes from the server,
// because reading a value out of a stored reading is code and the
// browser must not have its own idea of what exists.
//
// It never decides anything: it produces a suggestion on an
// assessment, and a person confirms the rating. Glyn, 25/11/2026,
// asked whether a measured standard could answer itself and said no.

async function drawStandardSignal(box, standard, admin) {
  box.replaceChildren(text('h2', 'What can answer it', 'sub'));

  let cat;
  try {
    cat = await api('/api/standards/signals/catalogue');
  } catch {
    box.append(text('p', 'The signal catalogue could not be read.', 'muted'));
    return;
  }

  const mapped = cat.mapped?.[standard.id] ?? null;
  const current = mapped
    ? cat.signals.find((x) => x.source === mapped.source && x.key === mapped.signalKey)
    : null;

  box.append(text('p',
    'A system can measure something and suggest a rating from it. It is only ever a suggestion: a person still confirms, and a standard with no reading gets no suggestion rather than a bad one.',
    'muted hint'));

  const pick = document.createElement('label');
  pick.append(text('span', 'Measured by'));
  const select = document.createElement('select');
  select.disabled = !admin;
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'nothing, it stays manual';
  select.append(none);
  for (const signal of cat.signals) {
    const option = document.createElement('option');
    option.value = `${signal.source}:${signal.key}`;
    option.textContent = `${sourceWord(signal.source)}: ${signal.name}`;
    if (mapped && signal.source === mapped.source && signal.key === mapped.signalKey) {
      option.selected = true;
    }
    select.append(option);
  }
  pick.append(select);
  box.append(pick);

  const detail = document.createElement('div');
  box.append(detail);

  const draw = () => {
    detail.replaceChildren();
    const chosen = cat.signals.find((x) => `${x.source}:${x.key}` === select.value) ?? null;
    if (!chosen) {
      if (mapped && admin) {
        const bar = document.createElement('div');
        bar.className = 'toolbar';
        bar.append(secButton('Stop measuring it', async () => {
          await api(`/api/standards/${standard.id}/signal`, { method: 'DELETE' });
          toast('It stays manual', 'ok');
          drawStandardSignal(box, standard, admin);
        }));
        detail.append(bar);
      }
      return;
    }

    detail.append(text('p', chosen.about, 'muted hint'));

    // Two thresholds for a number, because a standard has three
    // ratings and one comparison only gives two.
    const fields = {};
    if (chosen.type === 'number') {
      const lowerIsBetter = chosen.higherIsBetter === false;
      const unit = chosen.unit ? ` (${chosen.unit})` : '';
      for (const [key, label] of [
        ['satisfactory', lowerIsBetter ? `Satisfactory at or below${unit}` : `Satisfactory at or above${unit}`],
        ['needsAttention', lowerIsBetter ? `Needs attention at or below${unit}` : `Needs attention at or above${unit}`],
      ]) {
        const wrap = document.createElement('label');
        wrap.append(text('span', label));
        const input = document.createElement('input');
        input.type = 'number';
        input.disabled = !admin;
        const ruleKey = lowerIsBetter
          ? (key === 'satisfactory' ? 'satisfactoryAtOrBelow' : 'needsAttentionAtOrBelow')
          : (key === 'satisfactory' ? 'satisfactoryAtOrAbove' : 'needsAttentionAtOrAbove');
        if (mapped && current === chosen) input.value = mapped.rule?.[ruleKey] ?? '';
        wrap.append(input);
        detail.append(wrap);
        fields[ruleKey] = input;
      }
      // Anything worse than the second threshold is at risk, which is
      // said rather than left to be worked out.
      detail.append(text('p', 'Anything worse than that is at risk.', 'muted hint'));
    } else {
      for (const [when, label] of [['whenTrue', 'When it is true'], ['whenFalse', 'When it is false']]) {
        const wrap = document.createElement('label');
        wrap.append(text('span', label));
        const sel = document.createElement('select');
        sel.disabled = !admin;
        for (const [value, word] of [
          ['satisfactory', 'Satisfactory'],
          ['needs_attention', 'Needs attention'],
          ['at_risk', 'At risk'],
        ]) {
          const o = document.createElement('option');
          o.value = value;
          o.textContent = word;
          const fallback = when === 'whenTrue' ? 'satisfactory' : 'at_risk';
          if ((mapped && current === chosen ? mapped.rule?.[when] : fallback) === value) o.selected = true;
          sel.append(o);
        }
        wrap.append(sel);
        detail.append(wrap);
        fields[when] = sel;
      }
    }

    if (!admin) return;

    const bar = document.createElement('div');
    bar.className = 'toolbar';
    bar.append(secButton('Save what answers it', async () => {
      const rule = {};
      for (const [key, field] of Object.entries(fields)) {
        if (field.value === '') continue;
        rule[key] = chosen.type === 'number' ? Number(field.value) : field.value;
      }
      // The server checks the rule as well, and its answer is the one
      // that counts: a rule that could never produce a rating is
      // refused there rather than going quiet at 3am.
      await api(`/api/standards/${standard.id}/signal`, {
        method: 'PUT',
        body: { source: chosen.source, signalKey: chosen.key, rule },
      });
      toast('Saved', 'ok');
      drawStandardSignal(box, standard, admin);
    }, 'primary'));
    detail.append(bar);
  };

  select.addEventListener('change', draw);
  draw();
}

function sourceWord(source) {
  return { huntress: 'Huntress', easydmarc: 'EasyDMARC', inforcer: 'Inforcer' }[source] ?? source;
}

// --- who does what: the RACI across everything ------------------------------
//
// The per subject block above answers "who owns this one thing". This
// screen answers the other direction, which is the one people actually
// ask: what am I on the hook for, and who is on the hook for the rest.
//
// Three things it is built to hold:
//
//   Everybody sees everybody. A RACI only its author can read has not
//   been published. There is no narrowing by who you are, only filtering
//   by who you choose, and Mine is a filter rather than a wall.
//
//   Nobody named is not the same as nobody needed. The empty column for
//   consulted on forty rows is an honest answer; the empty column for
//   accountable on forty rows is forty problems, and only the second is
//   counted as a gap.
//
//   How a row reached you is part of the answer. Named by your own name,
//   through a role you hold, or through the team you are in: three
//   different strengths of claim, and the screen says which rather than
//   flattening them into a tick.

const RACI_LETTER = {
  responsible: 'R', accountable: 'A', consulted: 'C', informed: 'I',
};

// How the row found you. Said in words, because "mine" on its own invites
// the reader to assume the strongest version of it.
const REACHED = {
  name: 'you, by name',
  role: 'a role you hold',
  position: 'a client you look after',
  system: 'a system you own',
  team: 'your team',
};

async function loadRaci() {
  const scope = $('raci-scope');
  const table = $('raci-table');
  scope.textContent = 'Loading';
  table.replaceChildren();

  try {
    const query = state.register.filters.clients ? '?clients=true' : '';
    state.register.data = await api(`/api/accountability/register${query}`);
  } catch (err) {
    scope.textContent = 'Could not load';
    table.append(cpEmpty('That did not load', err.message));
    return;
  }
  drawRaci();
}

function drawRaci() {
  const data = state.register.data;
  if (!data) return;
  const filters = state.register.filters;

  $('raci-scope').textContent = `${data.rows.length} things`;

  drawRaciLegend(data);
  drawRaciCounts(data);
  drawRaciFilters(data);
  drawRaciTable(data, filters);
  drawRaciWho(data);
}

// What the four letters mean, once, on the screen that uses them. An
// acronym everybody half remembers is worse than one nobody does.
function drawRaciLegend(data) {
  const holder = $('raci-legend');
  holder.replaceChildren();
  const card = cpCard(null);
  const list = document.createElement('div');
  list.className = 'raci-legend';
  for (const kind of data.kinds) {
    const item = document.createElement('div');
    item.className = 'raci-legend-item';
    item.append(text('span', kind.letter, `raci-letter ${kind.key}`));
    const words = document.createElement('div');
    words.append(text('b', kind.key));
    words.append(text('div', kind.meaning, 'muted'));
    item.append(words);
    list.append(item);
  }
  card.append(list);

  // Who the reader is, so Mine is not an unexplained switch. Said plainly
  // where it is thin, because one person with no roles and no team is
  // what a new tenant looks like and pretending otherwise helps nobody.
  const me = data.me ?? {};
  // Two different sentences, because there are two different ways a row
  // reaches somebody and running them together produced "anything that
  // names you own 1 system", which is not English. A team and a role
  // are named on the row. A position is not: the row names the slot and
  // you are the one standing in it.
  const bits = [];
  if (me.teamName) bits.push(`you are in ${me.teamName}`);
  if (me.roles?.length) bits.push(`you hold ${me.roles.map((r) => r.name).join(' and ')}`);

  const holds = [];
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (me.managesClients) holds.push(`the ${plural(me.managesClients, 'client')} you manage`);
  if (me.tamClients) holds.push(`the ${plural(me.tamClients, 'client')} you are the TAM for`);
  if (me.ownsSystems) holds.push(`the ${plural(me.ownsSystems, 'system')} you own`);

  let sentence = bits.length
    ? `Mine means anything that names you, ${bits.join(', and anything that names ')}.`
    : 'Mine means anything that names you.';
  if (holds.length) {
    const last = holds.pop();
    const listed = holds.length ? `${holds.join(', ')} and ${last}` : last;
    sentence += ` It also means anything filed against ${listed}.`;
  } else if (!bits.length) {
    sentence += ' You are in no team, hold no role, look after no client and own no system, '
      + 'so nothing reaches you that way yet.';
  }
  card.append(text('p', sentence, 'muted small'));
  holder.append(card);
}

function drawRaciCounts(data) {
  const holder = $('raci-counts');
  holder.replaceChildren();
  const s = data.summary;
  const row = document.createElement('div');
  row.className = 'stat-row';
  row.append(
    stat(s.total, 'things', ''),
    stat(s.mine, 'reach you', s.mine ? 'ok' : ''),
    stat(s.named, 'fully named', s.named ? 'ok' : ''),
    stat(s.noAccountable, 'nobody accountable', s.noAccountable ? 'bad' : ''),
    stat(s.noResponsible, 'nobody responsible', s.noResponsible ? 'warn' : ''),
    stat(s.nobody, 'nobody at all', s.nobody ? 'bad' : ''),
  );
  holder.append(row);
  holder.append(text('p',
    'Consulted and informed are never counted as gaps. Nobody consulted on a routine step is usually the right answer, and a screen that nags about it teaches people to ignore it.',
    'muted small'));
}

function drawRaciFilters(data) {
  const bar = $('raci-filters');
  bar.replaceChildren();
  const filters = state.register.filters;

  const redraw = () => {
    drawRaciTable(state.register.data, state.register.filters);
    drawRaciCounts(state.register.data);
  };

  const mine = text('button', 'Mine');
  mine.type = 'button';
  mine.className = filters.mine ? 'small primary' : 'small';
  mine.addEventListener('click', () => {
    filters.mine = !filters.mine;
    drawRaciFilters(data);
    redraw();
  });
  bar.append(mine);

  const who = document.createElement('select');
  const anyone = document.createElement('option');
  anyone.value = '';
  anyone.textContent = 'Anyone';
  who.append(anyone);
  // Everybody pickable, including a team nobody has named on anything.
  // A team with nothing against it is a real and interesting answer.
  for (const party of data.parties) {
    const option = document.createElement('option');
    option.value = party.who;
    option.textContent = `${party.name} (${party.whoKind})`;
    if (party.who === filters.who) option.selected = true;
    who.append(option);
  }
  who.addEventListener('change', () => { filters.who = who.value; redraw(); });
  bar.append(who);

  const kind = document.createElement('select');
  for (const [value, label] of [
    ['', 'Any column'],
    ...data.kinds.map((k) => [k.key, `${k.letter}: ${k.key}`]),
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    if (value === filters.kind) option.selected = true;
    kind.append(option);
  }
  kind.addEventListener('change', () => { filters.kind = kind.value; redraw(); });
  bar.append(kind);

  const subject = document.createElement('select');
  for (const [value, label] of [
    ['', 'Everything'],
    ...data.subjectKinds.map((s) => [s.key, s.plural]),
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    if (value === filters.subjectType) option.selected = true;
    subject.append(option);
  }
  subject.addEventListener('change', () => { filters.subjectType = subject.value; redraw(); });
  bar.append(subject);

  const gaps = text('button', 'Gaps only');
  gaps.type = 'button';
  gaps.className = filters.gapsOnly ? 'small primary' : 'small';
  gaps.addEventListener('click', () => {
    filters.gapsOnly = !filters.gapsOnly;
    drawRaciFilters(data);
    redraw();
  });
  bar.append(gaps);

  const find = document.createElement('input');
  find.type = 'search';
  find.placeholder = 'Find a thing or a name';
  find.value = filters.q;
  find.addEventListener('input', () => { filters.q = find.value; redraw(); });
  bar.append(find);

  // Clients off by default: four hundred account names would bury the
  // forty things the firm runs. It is a second fetch because the server
  // decides what this person may see.
  const clients = text('button', filters.clients ? 'Clients in' : 'Clients out');
  clients.type = 'button';
  clients.className = filters.clients ? 'small primary' : 'small';
  clients.addEventListener('click', () => {
    state.register.filters.clients = !filters.clients;
    loadRaci();
  });
  bar.append(clients);

  if (filters.mine || filters.who || filters.kind || filters.subjectType
      || filters.gapsOnly || filters.q) {
    const clear = text('button', 'Clear');
    clear.type = 'button';
    clear.className = 'small quiet';
    clear.addEventListener('click', () => {
      const keepClients = filters.clients;
      state.register.filters = {
        mine: false, who: '', subjectType: '', kind: '',
        gapsOnly: false, unnamedOnly: false, q: '', clients: keepClients,
      };
      drawRaciFilters(state.register.data);
      drawRaciTable(state.register.data, state.register.filters);
      drawRaciCounts(state.register.data);
    });
    bar.append(clear);
  }
}

// The filtering is the same rules as the server's, run here, because the
// register is small enough to hold and a filter in two places is a filter
// that will one day disagree with itself.
function narrowRegister(rows, f) {
  const needle = f.q ? f.q.trim().toLowerCase() : null;
  const KINDS = ['responsible', 'accountable', 'consulted', 'informed'];

  return rows.filter((row) => {
    if (f.mine && !row.mine) return false;
    if (f.subjectType && row.subjectType !== f.subjectType) return false;
    if (f.gapsOnly && !row.gaps.length) return false;
    if (f.who) {
      const kinds = f.kind ? [f.kind] : KINDS;
      if (!kinds.some((k) => (row[k] ?? []).some((c) => c.who === f.who))) return false;
    } else if (f.kind && !(row[f.kind] ?? []).length) {
      return false;
    }
    if (needle) {
      const hay = [
        row.name, row.context, row.subjectName,
        ...KINDS.flatMap((k) => (row[k] ?? []).map((c) => c.name)),
      ].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

function drawRaciTable(data, filters) {
  const holder = $('raci-table');
  holder.replaceChildren();
  const rows = narrowRegister(data.rows, filters);

  if (!data.rows.length) {
    holder.append(cpEmpty(
      'Nothing to be accountable for yet',
      'No inclusions, standards or processes have been typed. This table fills itself from them: there is no separate list of items to keep in step.',
    ));
    return;
  }

  if (!rows.length) {
    holder.append(cpEmpty(
      'Nothing matches that',
      `${data.rows.length} things are in the register. None of them match what you have narrowed to.`,
    ));
    return;
  }

  const card = cpCard(null);
  if (rows.length !== data.rows.length) {
    card.append(text('p', `${rows.length} of ${data.rows.length} things`, 'muted small'));
  }

  const table = document.createElement('table');
  table.className = 'banded raci-table';
  const head = document.createElement('thead');
  const hr = document.createElement('tr');
  hr.append(text('th', 'What'));
  for (const kind of data.kinds) {
    hr.append(text('th', `${kind.letter} ${kind.key}`, `raci-col ${kind.key}`));
  }
  head.append(hr);
  table.append(head);

  const body = document.createElement('tbody');
  let lastContext = null;
  for (const row of rows) {
    // A banner row per context, so three hundred rows read as the dozen
    // groups they actually are rather than one wall.
    const group = `${row.subjectName}: ${row.context ?? 'no group'}`;
    if (group !== lastContext) {
      const banner = document.createElement('tr');
      banner.className = 'raci-group';
      const cell = document.createElement('th');
      cell.colSpan = 5;
      cell.append(text('span', group));
      banner.append(cell);
      body.append(banner);
      lastContext = group;
    }
    body.append(raciRow(row, data));
  }
  table.append(body);
  card.append(table);
  holder.append(card);
}

function raciRow(row, data) {
  const tr = document.createElement('tr');
  if (row.mine) tr.className = 'raci-mine';

  const what = document.createElement('th');
  const open = text('button', row.name);
  open.type = 'button';
  open.className = 'row-open';
  open.addEventListener('click', () => openRaciSubject(row));
  what.append(open);
  if (row.mine) {
    // Why it is yours, not only that it is. A row that is yours because
    // forty people share your team is a different fact from one with
    // your name on it.
    what.append(text('div', `Reaches ${REACHED[row.mineHow] ?? 'you'}`, 'muted small'));
  }
  if (row.conflict) {
    what.append(text('div', 'Two accountable, which means nobody is', 'chip bad'));
  }
  tr.append(what);

  for (const kind of data.kinds) {
    const cell = document.createElement('td');
    cell.className = `raci-col ${kind.key}`;
    const names = row[kind.key] ?? [];
    if (!names.length) {
      // Absent is not empty. A gap on the two that carry a rule is said
      // in red; on the two that do not, it is just quiet.
      const missing = row.gaps.includes(kind.key);
      cell.append(text('span', missing ? 'nobody' : '-', missing ? 'chip bad' : 'muted'));
    }
    for (const who of names) {
      const chip = text('span', who.name, `chip who-${who.whoKind}${who.reaches ? ' who-mine' : ''}`);
      chip.title = who.reaches
        ? `${who.whoKind}, and it reaches ${REACHED[who.reaches] ?? 'you'}`
        : who.whoKind;

      // A position and a system owner name a slot rather than a person,
      // so each one gets its own block with the occupant under it.
      // Loose in the cell, three chips and two lines read as a list and
      // then some remarks, and the reader has to guess which line
      // belongs to which slot.
      const slot = who.whoKind === 'position' || who.whoKind === 'system';
      const holder = slot ? document.createElement('div') : cell;
      if (slot) {
        holder.className = 'raci-slot';
        cell.append(holder);
      }
      holder.append(chip);

      // Who is in it, and where nobody is, that said out loud: a slot
      // nobody fills reads as covered otherwise. A position on anything
      // but a client has no one occupant, which is an answer rather
      // than a gap, so it says which.
      if (who.holder) holder.append(text('div', who.holder, 'muted small'));
      else if (who.whoKind === 'position') {
        holder.append(text('div',
          row.subjectType === 'client'
            ? 'nobody holds it for this client'
            : 'whoever that is, per client',
          'muted small'));
      } else if (who.whoKind === 'system') {
        holder.append(text('div', 'nobody owns it yet', 'muted small'));
      }
      if (who.note) holder.append(text('div', who.note, 'muted small'));
    }
    tr.append(cell);
  }

  return tr;
}

// The same editor the subject's own page uses, in a modal. A register you
// can read but not fix is a register that goes stale, and a second editor
// is two editors that drift.
function openRaciSubject(row) {
  const body = document.createElement('div');
  body.append(text('p', `${row.subjectName} in ${row.context ?? 'no group'}`, 'muted'));
  const holder = document.createElement('div');
  body.append(holder);
  openModal(row.name, body, { wide: true });
  renderAccountability(holder, row.subjectType, row.subjectId, {
    reopen: false,
    onChange: () => { loadRaci(); },
  });
}

// Everyone named anywhere, and what they carry. This is the half Glyn
// asked for as "the whole org can see everyone": a name on its own hides
// that one person is accountable for eleven things and another for none.
function drawRaciWho(data) {
  const holder = $('raci-who');
  holder.replaceChildren();
  const card = cpCard('Everyone named, and what they carry');

  if (!data.who.length) {
    card.append(cpEmpty(
      'Nobody is named on anything yet',
      'Teams and roles exist, but nothing has been handed to them. Open any row above and name who is responsible and who answers for it.',
    ));
    holder.append(card);
    return;
  }

  card.append(text('p',
    'Counted per column and never added together: being accountable for eleven things is not the same load as being informed about eleven.',
    'muted small'));

  const table = document.createElement('table');
  table.className = 'banded';
  const head = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const h of ['Who', 'What they are', 'R', 'A', 'C', 'I', 'Things']) hr.append(text('th', h));
  head.append(hr);
  table.append(head);

  const body = document.createElement('tbody');
  for (const party of data.who) {
    const tr = document.createElement('tr');
    const name = document.createElement('th');
    const pick = text('button', party.name);
    pick.type = 'button';
    pick.className = 'row-open';
    pick.addEventListener('click', () => {
      state.register.filters.who = party.who;
      state.register.filters.mine = false;
      drawRaciFilters(data);
      drawRaciTable(data, state.register.filters);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    name.append(pick);
    tr.append(name);
    tr.append(text('td', party.whoKind, `chip who-${party.whoKind}`));
    for (const kind of ['responsible', 'accountable', 'consulted', 'informed']) {
      tr.append(text('td', String(party[kind]), party[kind] ? '' : 'muted'));
    }
    tr.append(text('td', String(party.total)));
    body.append(tr);
  }
  table.append(body);
  card.append(table);
  holder.append(card);
}


// --- the registrar's own pages ----------------------------------------------
//
// Glyn, 08/12/2026: "can we move the domains and SSLs to be under the
// integration like the rest. so it should be under Synergy and there
// should be a seperate one for SSLs and Domains. This keeps our
// integrations and importing and mapping consistent experience across
// all."
//
// Right, and it was a mistake to put them anywhere else. An integration
// already has one place that holds everything about that vendor:
// Setup for the credentials, Mapping for joining its records to our
// clients, then a page per thing it reads. Synergy is not special, and a
// screen of its own under Admin would have been the one vendor somebody
// has to be told where to find.
//
// Two pages rather than one, because they are two jobs. Domains is a
// mapping screen: tick what is unclaimed, say whose it is. SSL
// certificates is a reading screen: there is nothing to decide on it,
// because a certificate's client is decided by its domain and by
// nothing else. Putting them together made the second look like it had
// a decision in it.
//
// One read serves both tabs. The real account takes about ten seconds
// to fetch, and paying that again to move between two views of the same
// answer would teach people not to.

// A date on its own says nothing about whether to worry. 10/12/2026 is
// either fine or an outage depending on what today is, and the person
// reading at 2am should not have to work that out.
function daysUntil(iso) {
  if (!iso) return null;
  const then = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(then)) return null;
  const today = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  return Math.round((then - today) / 86400000);
}

function expiryCell(iso, raw) {
  const td = document.createElement('td');
  if (!iso) {
    // Absent is not empty. "The registrar did not tell us" and "this does
    // not expire" are opposite facts, and where there was text we could
    // not read, the screen shows it rather than pretending there was none.
    td.append(text('span', raw ? 'could not read' : 'not given', 'muted'));
    if (raw) td.append(text('span', raw, 'detail'));
    return td;
  }
  const days = daysUntil(iso);
  td.append(text('span', iso));
  if (days === null) return td;
  const kind = days < 0 ? 'bad' : (days <= 30 ? 'warn' : '');
  const word = days < 0
    ? `${Math.abs(days)} days ago`
    : (days === 0 ? 'today' : `in ${days} days`);
  td.append(text('span', word, `detail ${kind}`.trim()));
  return td;
}

function registrarClientCell(row) {
  const td = document.createElement('td');
  if (row.clientName) {
    td.append(text('span', row.clientName));
    return td;
  }
  if (row.tie) {
    // The one worth saying loudly. Two clients documenting one domain
    // should not happen and does, usually because one of them is wrong.
    td.append(text('span', 'two clients claim it', 'chip bad'));
    td.append(text('span', row.tie.map((t) => t.clientName ?? 'unnamed').join(', '), 'detail'));
    return td;
  }
  td.append(text('span', 'nobody', 'muted'));
  return td;
}

// When it read, on every page, every time. Not synced is not up to date,
// and a ten second read is exactly the kind that gets left open.
// When the registrar was last asked, said where the person is looking.
//
// This screen is served from a stored answer now, which makes it quick and
// makes this line the thing that stops it being a lie. Not synced is not up
// to date, and a cached page looks exactly like a live one unless it says
// otherwise, so the age is drawn in the page rather than tucked in a
// tooltip, and an age the schedule did not intend wears a chip.
function registrarReadLine(data) {
  const p = document.createElement('p');
  p.className = 'registrar-asat';
  const age = data.age ?? null;

  if (!data.reached && !age?.ageMs) {
    // Absent is not empty: could not reach them is not the same as they
    // hold nothing, and the two must never render the same.
    p.append(text('strong', `Could not reach ${data.providerLabel}.`));
    p.append(text('span', data.error?.message ?? ''));
    if (data.error?.detail) p.append(text('span', data.error.detail, 'detail'));
    return p;
  }

  p.append(text('span', `${data.providerLabel} as at ${when(data.fetchedAt)}`));
  // The age once, not twice. The chip already carries it when there is
  // one, and "18 days ago / Read 18 days ago" reads like a bug.
  if (age?.severity) p.append(text('span', age.label, `chip ${age.severity}`));
  else if (age?.age) p.append(text('span', age.age, 'detail'));

  // A read that failed is said out loud even when what is on screen is
  // recent. The data may be an hour old and still be the last thing we
  // got before the credential stopped working.
  if (age?.lastAttemptFailed) {
    p.append(text('span', age.detail, 'detail'));
    if (age.error?.message) p.append(text('span', age.error.message, 'detail'));
  } else if (age?.detail) {
    p.append(text('span', age.detail, 'detail'));
  }
  return p;
}

function registrarHead(title, lede, data) {
  const head = document.createElement('div');
  const bar = document.createElement('div');
  bar.className = 'page-head';
  bar.append(text('h2', title));

  // The only thing on this screen that calls Synergy. Everything else
  // reads the stored answer, which is why opening the page is now
  // instant and why this button has to be here: a cache with no way to
  // get past it is a screen you cannot trust after you have changed
  // something at the registrar.
  const refresh = text('button', 'Read it again now', 'small');
  refresh.type = 'button';
  refresh.addEventListener('click', async () => {
    refresh.disabled = true;
    refresh.textContent = 'Asking Synergy...';
    try {
      state.registrar.data = await api('/api/registrar/synergy/read-again', { method: 'POST' });
      showRegistrarTab(state.registrar.tab);
    } catch (err) {
      toast(err.message, 'bad');
      refresh.disabled = false;
      refresh.textContent = 'Read it again now';
    }
  });
  bar.append(refresh);
  head.append(bar);
  head.append(text('p', lede, 'muted'));
  head.append(registrarReadLine(data));
  return head;
}

// --- the SSL certificates page ----------------------------------------------

function certificateTable(rows) {
  const table = document.createElement('table');
  const head = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const label of ['Certificate', 'Expires', 'Client', 'Found through']) hr.append(text('th', label));
  head.append(hr);
  table.append(head);

  const body = document.createElement('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    name.append(text('span', row.commonName ?? '(no common name)'));
    if (row.wildcard) name.append(text('span', 'wildcard', 'chip'));
    tr.append(name);
    tr.append(expiryCell(row.expiresOn, row.expiresOnRaw));
    const client = registrarClientCell(row);
    // On the client's page, or known to be theirs and not written down.
    // Two different states and the list says which.
    if (row.clientId) {
      client.append(text('span', row.documented ? 'on their page' : 'not written down',
        row.documented ? 'detail' : 'detail warn'));
    }
    tr.append(client);

    // How we decided, in words, because a person has to be able to check
    // it. A certificate reaches a client through a domain and through
    // nothing else, and the step it took is a fact worth showing.
    const how = document.createElement('td');
    if (row.matchedDomainKey) {
      how.append(text('span', row.matchedDomainKey));
      if (row.viaParentDomain) how.append(text('span', 'the parent domain', 'detail'));
    } else if (row.heldBySynergyNotDocumented) {
      how.append(text('span', 'the registrar holds this domain', 'detail warn'));
      how.append(text('span', 'write it down on the Domains tab and this finds its client', 'detail'));
    } else if (row.unreadableSubject) {
      how.append(text('span', 'the common name is not a domain name', 'detail'));
    } else {
      how.append(text('span', 'nobody holds this domain here', 'detail'));
    }
    tr.append(how);
    body.append(tr);
  }
  table.append(body);
  return table;
}

// The certificates that have a client and are not on that client's page
// yet.
//
// Glyn, 08/12/2026: "Now what about SSL documentation on the client?"
//
// No client picker, and that is the whole difference from the Domains
// tab. A certificate belongs to whichever client holds its domain, so
// there is nothing to pick: the only ones here are the ones whose client
// is already decided, and a certificate whose domain nobody has written
// down cannot appear at all. Write the domain down and it turns up here.
function certificateAdoptBlock(data, after) {
  const open = (data.certificates ?? []).filter((c) => c.clientId && !c.documented);
  if (open.length === 0) {
    const matched = data.counts?.certificatesMatched ?? 0;
    if (matched === 0) {
      return cpEmpty('No certificate has a client yet',
        'A certificate reaches a client through its domain. Write the domains down on the '
        + 'Domains tab and the certificates for them turn up here.');
    }
    return cpEmpty('Every certificate with a client is on that client\'s page',
      `All ${matched} of them. Each one carries its expiry and what the supplier calls it, and `
      + 'where it is installed is recorded on the record itself.');
  }

  const wrap = document.createElement('div');
  wrap.className = 'registrar-adopt';

  const bar = document.createElement('div');
  bar.className = 'toolbar registrar-act';
  const find = document.createElement('input');
  find.type = 'search';
  find.placeholder = `Find among ${open.length} certificates`;
  const count = text('span', `${open.length} shown`, 'chip');
  bar.append(find, count);
  wrap.append(bar);

  const card = document.createElement('div');
  card.className = 'card flush';
  const table = document.createElement('table');
  const head = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const label of ['', 'Certificate', 'Goes to', 'Expires', 'Found through']) {
    hr.append(text('th', label));
  }
  head.append(hr);
  table.append(head);

  // Tick all, meaning all of what the filter is showing. Same rule as the
  // domains list: it must never reach a row that is off screen.
  const all = document.createElement('input');
  all.type = 'checkbox';
  all.checked = true;
  all.title = 'Tick everything the filter is showing';
  head.querySelector('th').append(all);

  const body = document.createElement('tbody');
  const boxes = [];
  for (const row of open) {
    const tr = document.createElement('tr');
    tr.dataset.name = String(row.commonName ?? '').toLowerCase();
    const cell = document.createElement('td');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = row.commonName;
    box.checked = true;
    boxes.push(box);
    box.addEventListener('change', () => find.dispatchEvent(new Event('input')));
    cell.append(box);
    tr.append(cell);

    const name = document.createElement('td');
    name.append(text('span', row.commonName ?? '(no common name)'));
    if (row.wildcard) name.append(text('span', 'wildcard', 'chip'));
    tr.append(name);

    tr.append(text('td', row.clientName ?? ''));
    tr.append(expiryCell(row.expiresOn, row.expiresOnRaw));

    // The step it took, on the row where the decision is being made.
    // Nobody should tick a box without being able to check why this
    // certificate is said to be that client's.
    const how = document.createElement('td');
    how.append(text('span', row.matchedDomainKey ?? ''));
    if (row.viaParentDomain) how.append(text('span', 'the parent domain', 'detail'));
    tr.append(how);
    body.append(tr);
  }
  table.append(body);

  find.addEventListener('input', () => {
    const needle = find.value.trim().toLowerCase();
    let shown = 0;
    for (const tr of body.children) {
      const hit = !needle || tr.dataset.name.includes(needle);
      tr.hidden = !hit;
      if (hit) shown += 1;
    }
    const ticked = boxes.filter((b) => b.checked).length;
    count.textContent = `${shown} shown, ${ticked} ticked`;

    const visible = [...body.children].filter((tr) => !tr.hidden);
    const on = visible.filter((tr) => tr.querySelector('input').checked).length;
    all.checked = visible.length > 0 && on === visible.length;
    all.indeterminate = on > 0 && on < visible.length;
  });

  all.addEventListener('change', () => {
    for (const tr of body.children) {
      if (!tr.hidden) tr.querySelector('input').checked = all.checked;
    }
    find.dispatchEvent(new Event('input'));
  });
  find.dispatchEvent(new Event('input'));

  const save = text('button', 'Write these down', 'small');
  save.type = 'button';
  save.addEventListener('click', async () => {
    const names = boxes.filter((b) => b.checked).map((b) => b.value);
    if (names.length === 0) {
      toast('Tick at least one certificate.', 'warn');
      return;
    }
    save.disabled = true;
    try {
      const result = await api('/api/registrar/synergy/certificates', {
        method: 'POST', body: { names },
      });
      toast(result.counts.skipped
        ? `${result.counts.created} written down, ${result.counts.skipped} left alone`
        : `${result.counts.created} written down`,
      result.counts.created ? 'good' : 'warn');
      for (const row of result.skipped) toast(`${row.key}: ${row.why}`, 'warn');
      after();
    } catch (err) {
      toast(err.message, 'bad');
      save.disabled = false;
    }
  });
  bar.append(save);

  const scroller = document.createElement('div');
  scroller.className = 'registrar-list';
  scroller.append(table);
  card.append(scroller);
  wrap.append(card);
  return wrap;
}

function drawRegistrarCertificates(host, data) {
  host.append(registrarHead(
    'SSL certificates',
    'A certificate belongs to whichever client holds its domain, so there is no client to '
    + 'pick here. Write a domain down on the Domains tab and its certificates arrive with a '
    + 'client already decided, ready to go on that client\'s page.',
    data,
  ));

  const stages = data.certificateStages ?? {};
  const row = document.createElement('div');
  row.className = 'stat-row';
  row.append(
    stat(stages.live ?? 0, 'in force'),
    stat(data.counts.certificatesMatched, 'matched to a client',
      data.counts.certificatesMatched ? 'ok' : ''),
    stat(data.counts.certificatesNeedingMapping, 'with no client',
      data.counts.certificatesNeedingMapping ? 'warn' : ''),
    stat(stages.pending ?? 0, 'ordered, not issued'),
  );
  if (data.counts.certificatesTied) {
    row.append(stat(data.counts.certificatesTied, 'claimed by two clients', 'bad'));
  }
  host.append(row);

  if (stages.all) {
    // Why 105 became 10. Without this the page looks like it lost ninety.
    host.append(text('p',
      `${stages.all} certificates have been issued on this account. `
      + `${stages.live} are in force, ${stages.replaced} have been replaced by a reissue, `
      + `${stages.pending} are ordered and not issued, and ${stages.gone + stages.expired} are expired, `
      + 'refunded or revoked. Only the ones in force are listed.', 'muted'));
  }

  if (data.certificates.length) {
    const card = document.createElement('div');
    card.className = 'card flush';
    card.append(certificateTable(data.certificates));
    host.append(card);
  } else {
    host.append(cpEmpty(
      data.reached ? 'No certificates in force' : 'Nothing read',
      data.reached
        ? 'Every certificate on the account is replaced, expired or not yet issued.'
        : 'The registrar could not be reached, so this says nothing either way.'));
  }

  if (data.reached) {
    host.append(text('h2', 'Write these down against their clients', 'sub'));
    host.append(certificateAdoptBlock(data, () => {
      state.registrar.data = null;
      showRegistrarTab('certificates');
    }));
  }

  if (data.pendingCertificates?.length) {
    host.append(text('h2', 'Ordered, not issued yet', 'sub'));
    host.append(text('p', 'Somebody is waiting on these.', 'muted'));
    const list = document.createElement('ul');
    for (const row2 of data.pendingCertificates) {
      list.append(text('li', `${row2.commonName} (${String(row2.status ?? '').toLowerCase()})`));
    }
    host.append(list);
  }
}

// --- the Domains page, which is the mapping ---------------------------------

// The domains nobody has written down, with a tick box each and one
// client picker, because a client with eight domains is the normal case
// and eight round trips is not.
function adoptBlock(data, after) {
  // Caught by driving it on 08/12/2026 with the connector unconfigured:
  // an empty list rendered as "every domain the registrar holds is
  // documented", which is the absent-is-not-empty failure in the one
  // place it does real harm. Nothing was read, so nothing is known, and
  // the reassuring sentence was the opposite of the truth.
  if (!data.reached) {
    return cpEmpty('Nothing to decide from',
      'The registrar could not be reached, so this cannot say which domains are documented '
      + 'and which are not.');
  }

  const open = data.domains.filter((d) => !d.clientId && !d.tie && !d.unreadableName);
  if (open.length === 0) {
    return cpEmpty('Every domain the registrar holds is documented',
      'A certificate bought against any of them finds its client on its own.');
  }

  // Two parts, and the split is the whole point.
  //
  // Glyn, 08/12/2026: “design is not great when you put pickers, and
  // selectors at the bottom. Needs to be add the top and almost scroll
  // with the page so yoiu can see.”
  //
  // Moving the bar to the top was not enough and could not have been.
  // The design system sets overflow-x: auto on .card.flush, so the card
  // is a scroll container, and position: sticky inside a scroll container
  // pins to that container rather than to the page. The bar sat at the
  // top of the card and left the screen with it, which looks exactly
  // like sticky not working and is sticky working on the wrong thing.
  //
  // So the bar is a sibling of the card, sticky in the page, and the card
  // holds nothing but the list.
  const wrap = document.createElement('div');
  wrap.className = 'registrar-adopt';

  const card = document.createElement('div');
  card.className = 'card flush';

  const picker = document.createElement('select');
  picker.append(text('option', 'Choose a client'));
  for (const client of (state.registrar.clients ?? [])) {
    const option = text('option', client.name);
    option.value = client.id;
    picker.append(option);
  }

  const table = document.createElement('table');
  const head = document.createElement('thead');
  const hr = document.createElement('tr');

  // Tick all, and it means all of what you are looking at.
  //
  // Glyn, 08/12/2026: "So if I filter by DYHS i should select a top tick
  // all option to make changes and accept."
  //
  // Scoped to the filter rather than to the list, because the list is 341
  // rows and a client has eight. A tick-all that reached the rows the
  // filter is hiding would be the most expensive button on the page: one
  // click, every domain the registrar holds, against one client.
  const all = document.createElement('input');
  all.type = 'checkbox';
  all.title = 'Tick everything the filter is showing';
  const allCell = text('th', '');
  allCell.append(all);
  hr.append(allCell);
  for (const label of ['Domain', 'Expires', 'Status']) hr.append(text('th', label));
  head.append(hr);
  table.append(head);

  const body = document.createElement('tbody');
  const boxes = [];
  for (const row of open) {
    const tr = document.createElement('tr');
    tr.dataset.name = String(row.name).toLowerCase();
    const cell = document.createElement('td');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = row.name;
    boxes.push(box);
    box.addEventListener('change', () => find.dispatchEvent(new Event('input')));
    cell.append(box);
    tr.append(cell);

    const name = document.createElement('td');
    name.append(text('span', row.name));
    if (row.detailsMissing) {
      // Said on the row, not hidden in a count. The registrar listed the
      // name and told us nothing else about it, and that is not the same
      // as the domain having no expiry.
      name.append(text('span', 'the registrar listed this name and nothing else', 'detail'));
    }
    // Said while the decision is being made, not only on the list above.
    // A domain with auto renew off is one to write down sooner, and
    // somebody ticking boxes should not have to scroll back up to know.
    for (const issue of (row.issues ?? []).filter((i) => i.key !== 'no-detail')) {
      name.append(text('span', issue.label, `chip ${issue.severity}`));
    }
    tr.append(name);
    tr.append(expiryCell(row.expiresOn, row.expiresOnRaw));

    const status = document.createElement('td');
    if (row.status) {
      status.append(text('span', row.status, `chip ${row.status === 'ok' ? '' : 'warn'}`.trim()));
    } else {
      status.append(text('span', 'not given', 'muted'));
    }
    tr.append(status);
    body.append(tr);
  }
  table.append(body);

  // 341 tick boxes on the real account, and a client has eight of them.
  // Without this the page is a list nobody can pick anything out of,
  // which is a different way of being unusable from being wrong.
  const find = document.createElement('input');
  find.type = 'search';
  find.placeholder = `Find among ${open.length} domains`;
  const count = text('span', `${open.length} shown`, 'chip');
  find.addEventListener('input', () => {
    const needle = find.value.trim().toLowerCase();
    let shown = 0;
    for (const tr of body.children) {
      const hit = !needle || tr.dataset.name.includes(needle);
      tr.hidden = !hit;
      if (hit) shown += 1;
    }
    // Ticked and then filtered out is a domain that would be written
    // down without being on screen. The count says what will happen.
    const ticked = boxes.filter((b) => b.checked).length;
    count.textContent = ticked ? `${shown} shown, ${ticked} ticked` : `${shown} shown`;

    // The header box describes the rows on screen and nothing else. Part
    // ticked is drawn as part ticked rather than rounded to one or the
    // other, so clicking it is never a surprise.
    const visible = [...body.children].filter((tr) => !tr.hidden);
    const on = visible.filter((tr) => tr.querySelector('input').checked).length;
    all.checked = visible.length > 0 && on === visible.length;
    all.indeterminate = on > 0 && on < visible.length;
  });

  all.addEventListener('change', () => {
    for (const tr of body.children) {
      if (!tr.hidden) tr.querySelector('input').checked = all.checked;
    }
    find.dispatchEvent(new Event('input'));
  });

  // Everything the act needs, above the list, in one bar.
  //
  // Glyn, 08/12/2026: “I dont actually see the ability to map domains to
  // clients?” He could not, and he was right not to. The picker and the
  // button were under the table, which on the real account is 341 rows and
  // 28,000 pixels tall. A control nobody can find is a control that is not
  // there, and putting the filter at the top had made it worse: it fixed
  // the list and left the act at the bottom of it.
  const bar = document.createElement('div');
  bar.className = 'toolbar registrar-act';
  bar.append(find, count, picker);


  const save = text('button', 'Write these down', 'small');
  save.type = 'button';
  save.addEventListener('click', async () => {
    const names = boxes.filter((b) => b.checked).map((b) => b.value);
    if (!picker.value) {
      toast('Choose a client first.', 'warn');
      return;
    }
    if (names.length === 0) {
      toast('Tick at least one domain.', 'warn');
      return;
    }
    save.disabled = true;
    try {
      const result = await api('/api/registrar/synergy/domains', {
        method: 'POST',
        body: { clientId: picker.value, names },
      });
      toast(result.counts.skipped
        ? `${result.counts.created} written down, ${result.counts.skipped} left alone`
        : `${result.counts.created} written down against ${result.clientName}`,
      result.counts.created ? 'good' : 'warn');
      // Each refusal said out loud, with its reason. A domain that was
      // quietly not created is a domain somebody thinks is documented.
      for (const row of result.skipped) toast(`${row.key}: ${row.why}`, 'warn');
      after();
    } catch (err) {
      toast(err.message, 'bad');
      save.disabled = false;
    }
  });
  bar.append(save);
  wrap.append(bar);

  // And the list itself scrolls inside the card rather than making the
  // page 28,000 pixels long. The count in the bar says how many rows
  // are in there, so a list that scrolls never pretends to be shorter
  // than it is.
  const scroller = document.createElement('div');
  scroller.className = 'registrar-list';
  scroller.append(table);
  card.append(scroller);
  wrap.append(card);
  return wrap;
}

// --- what is wrong ----------------------------------------------------------
//
// Glyn, 08/12/2026: "I would also like some more information on the
// domains, like is auto renew enabled or not, as if it is not if will
// flag as an issue."
//
// The rule that keeps this list worth opening is on the server, in
// registrarFacts.js: an expiry date is only a problem when renewal is
// not guaranteed. Sixteen domains expire within sixty days on the real
// account and fifteen of them renew themselves, so flagging every near
// expiry would bury the one that does not under fourteen that are
// working. Auto renew off is the finding; the date is the urgency.
function issueCell(row) {
  const td = document.createElement('td');
  for (const issue of row.issues ?? []) {
    const line = document.createElement('div');
    line.className = 'issue';
    line.append(text('span', issue.label, `chip ${issue.severity}`));
    line.append(text('span', issue.detail, 'detail'));
    td.append(line);
  }
  return td;
}

// Worst first, then soonest. Ordering only: the severity and the issues
// themselves are decided on the server, so this cannot invent one.
function byUrgency(a, b) {
  const rank = (row) => (row.severity === 'bad' ? 0 : 1);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  const da = daysUntil(a.expiresOn);
  const db = daysUntil(b.expiresOn);
  if (da !== db) {
    if (da === null) return 1;
    if (db === null) return -1;
    return da - db;
  }
  return String(a.name ?? '').localeCompare(String(b.name ?? ''));
}

function issuesBlock(data) {
  const flagged = (data.domains ?? []).filter((d) => (d.issues ?? []).length > 0);
  if (flagged.length === 0) {
    return cpEmpty('Nothing is flagged',
      'Every domain the registrar gave us detail for renews itself and is in good standing.');
  }

  // The 114 name-only rows would otherwise be 114 identical warnings
  // between a person and the eight that matter, so they start hidden and
  // the chip says they are there. Hidden is not dropped: the count is on
  // screen and one click shows them.
  const f = data.flagCounts ?? {};
  const state2 = { noisy: false, q: '' };

  const wrap = document.createElement('div');
  wrap.className = 'registrar-adopt';

  const bar = document.createElement('div');
  bar.className = 'toolbar registrar-act';
  const find = document.createElement('input');
  find.type = 'search';
  find.placeholder = 'Find a domain';
  const count = text('span', '', 'chip');
  bar.append(find, count);

  if (f.noDetail) {
    const toggle = text('button', `Also show ${f.noDetail} the registrar told us nothing about`, 'small');
    toggle.type = 'button';
    toggle.addEventListener('click', () => {
      state2.noisy = !state2.noisy;
      toggle.textContent = state2.noisy
        ? `Hide the ${f.noDetail} with no detail`
        : `Also show ${f.noDetail} the registrar told us nothing about`;
      find.dispatchEvent(new Event('input'));
    });
    bar.append(toggle);
  }
  wrap.append(bar);

  const card = document.createElement('div');
  card.className = 'card flush';
  const table = document.createElement('table');
  const head = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const label of ['Domain', 'Client', 'Expires', 'What is wrong']) hr.append(text('th', label));
  head.append(hr);
  table.append(head);

  const body = document.createElement('tbody');
  for (const row of [...flagged].sort(byUrgency)) {
    const tr = document.createElement('tr');
    tr.dataset.name = String(row.name ?? '').toLowerCase();
    tr.dataset.quiet = (row.issues ?? []).some((i) => i.key === 'no-detail') ? '1' : '';
    tr.append(text('td', row.name ?? '(no name)'));
    tr.append(registrarClientCell(row));
    tr.append(expiryCell(row.expiresOn, row.expiresOnRaw));
    tr.append(issueCell(row));
    body.append(tr);
  }
  table.append(body);

  find.addEventListener('input', () => {
    const needle = find.value.trim().toLowerCase();
    let shown = 0;
    for (const tr of body.children) {
      const quiet = tr.dataset.quiet === '1';
      const hit = (!needle || tr.dataset.name.includes(needle)) && (state2.noisy || !quiet);
      tr.hidden = !hit;
      if (hit) shown += 1;
    }
    count.textContent = `${shown} shown`;
  });
  find.dispatchEvent(new Event('input'));

  const scroller = document.createElement('div');
  scroller.className = 'registrar-list';
  scroller.append(table);
  card.append(scroller);
  wrap.append(card);
  return wrap;
}

// Reading the registrar again for the domains already written down, and
// putting the facts back on the records.
//
// Separate from "Read again" in the heading, which refetches this screen
// and changes nothing. Not synced is not up to date: an expiry written
// in December and never read again is a page that looks current and is
// not, so there has to be a way to ask without adopting anything.
function refreshRecordsBar(data, after) {
  const wrap = document.createElement('div');
  wrap.className = 'toolbar';
  const button = text('button', 'Update the records from the registrar', 'small');
  button.type = 'button';
  button.disabled = !data.reached;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const result = await api('/api/registrar/synergy/refresh', { method: 'POST' });
      toast(result.counts.notHeld
        ? `${result.counts.refreshed} records updated, ${result.counts.notHeld} not held at the registrar`
        : `${result.counts.refreshed} records updated`,
      result.counts.refreshed ? 'good' : 'warn');
      // Named out loud. A domain we document that the registrar does not
      // hold is somebody else's registration or one that has lapsed, and
      // nothing is deleted over it.
      for (const row of result.notHeld.slice(0, 10)) {
        toast(`${row.name}: the registrar does not hold this`, 'warn');
      }
      after();
    } catch (err) {
      toast(err.message, 'bad');
      button.disabled = false;
    }
  });
  wrap.append(button);
  wrap.append(text('span',
    data.reached
      ? `Writes ${(data.writesFields ?? []).join(', ')} onto every domain already written down against a client, and the same for every certificate. Reads the registrar, changes nothing there.`
      : 'The registrar could not be reached, so there is nothing to update from.',
    'muted'));
  return wrap;
}

function drawRegistrarDomains(host, data) {
  host.append(registrarHead(
    'Domains',
    'The registrar holds one flat account with no idea which client anything belongs to. '
    + 'Writing a domain down against a client is the whole mapping, and every certificate for '
    + 'that domain follows it from then on. There is no second list to keep in step.',
    data,
  ));

  const c = data.counts;
  const row = document.createElement('div');
  row.className = 'stat-row';
  row.append(
    stat(c.heldAtSynergy, 'at the registrar'),
    stat(c.domainsMatched, 'matched to a client', c.domainsMatched ? 'ok' : ''),
    stat(c.domainsUndocumented, 'nobody has documented', c.domainsUndocumented ? 'warn' : ''),
  );
  if (c.domainsListedWithoutDetail) {
    row.append(stat(c.domainsListedWithoutDetail, 'listed with no detail'));
  }
  if (c.domainsTied) row.append(stat(c.domainsTied, 'claimed by two clients', 'bad'));
  host.append(row);

  // The flagged ones first, above the mapping. Somebody opening this at
  // 2am wants to know what is broken before they want to know what is
  // unmapped.
  const f = data.flagCounts ?? {};
  if (data.reached) {
    const flags = document.createElement('div');
    flags.className = 'stat-row';
    flags.append(
      stat(f.autoRenewOff ?? 0, 'auto renew off', (f.autoRenewOff ?? 0) ? 'bad' : 'ok'),
      stat(f.bad ?? 0, 'need attention now', (f.bad ?? 0) ? 'bad' : 'ok'),
      stat(f.warn ?? 0, 'worth a look', (f.warn ?? 0) ? 'warn' : ''),
    );
    host.append(flags);

    host.append(text('h2', 'Needs attention', 'sub'));
    host.append(issuesBlock(data));

    host.append(text('h2', 'What a client\'s record holds', 'sub'));
    host.append(refreshRecordsBar(data, () => {
      state.registrar.data = null;
      showRegistrarTab('domains');
    }));
  }

  host.append(text('h2', 'Nobody has written these down', 'sub'));
  host.append(adoptBlock(data, () => {
    state.registrar.data = null;
    showRegistrarTab('domains');
  }));

  // Below the list rather than above it. It explains the rows that say
  // “listed with no detail”, which is context, and context does not go
  // in front of the thing it is about: it was pushing the client picker
  // and the button off the bottom of the screen.
  if (c.domainsListedWithoutDetail) {
    const note = document.createElement('div');
    note.className = 'notice warn';
    note.append(text('strong',
      `${c.domainsListedWithoutDetail} of ${c.heldAtSynergy} domains came back as a name and nothing else`));
    note.append(text('span',
      'No registry id, no status, no expiry, no nameservers. We have not guessed what that means, '
      + 'so they are counted on their own rather than drawn as domains that have no expiry. '
      + 'Worth asking the registrar what those records are.'));
    host.append(note);
  }

  if (data.notADomainName?.length) {
    host.append(text('h2', 'Documented, but not a domain name', 'sub'));
    host.append(text('p',
      'Assets of a domain type whose name cannot be read as a domain, so nothing can ever match '
      + 'them. That is a thing to fix in the name rather than a thing to hide.', 'muted'));
    const list = document.createElement('ul');
    for (const row2 of data.notADomainName) list.append(text('li', row2.name ?? '(no name)'));
    host.append(list);
  }
}

// --- the tab itself ---------------------------------------------------------

// --- the hosting page: our own cPanel & WHM server ---------------------------
//
// Glyn, 09/12/2026, asked for a VentraIP integration. VentraIP sell the
// VPS and have no API of their own; the software on it does. So this
// page is named for the server rather than for the company, and the
// server's hostname is drawn at the top: the system of record is named
// on screen, and here the system of record is a machine.

function hostingHead(data) {
  const head = document.createElement('div');
  const bar = document.createElement('div');
  bar.className = 'page-head';
  bar.append(text('h2', 'Accounts and zones'));

  // The only thing on this screen that reaches the server. Everything
  // else reads the stored answer, which is why opening the page is
  // instant and why this button has to be here: a cache with no way to
  // get past it is a screen you cannot trust after you have changed
  // something on the box.
  const refresh = text('button', 'Read it again now', 'small');
  refresh.type = 'button';
  refresh.addEventListener('click', async () => {
    refresh.disabled = true;
    refresh.textContent = 'Asking the server...';
    try {
      state.hosting.data = await api('/api/hosting/whm/read-again', { method: 'POST' });
      showHostingTab(state.hosting.tab);
    } catch (err) {
      toast(err.message, 'bad');
      refresh.disabled = false;
      refresh.textContent = 'Read it again now';
    }
  });
  bar.append(refresh);
  head.append(bar);

  head.append(text('p',
    data.host
      ? `The cPanel accounts on ${data.host} and the DNS zones it answers for, against the domains we document.`
      : 'The cPanel accounts on our own server and the DNS zones it answers for, against the domains we document.',
    'muted'));
  head.append(registrarReadLine(data));
  return head;
}

// What this connector may write, said out loud. A person about to press
// the button should be able to see that it cannot touch the expiry date
// the registrar put there or the DMARC posture EasyDMARC put there.
function hostingWritesNote(data) {
  const note = document.createElement('div');
  note.className = 'notice';
  note.append(text('div', 'What this writes onto a domain'));
  note.append(text('div',
    (data.writesFields ?? []).map((f) => f.label).join(', '),
    'muted'));
  note.append(text('div',
    "Nothing else. The registration and its expiry stay Synergy's, the email "
    + "posture stays EasyDMARC's, and anything a person typed still wins on "
    + 'screen and raises a conflict rather than being overwritten.',
    'muted'));
  return note;
}

// Absent is not empty, and this is the case it matters most for. Three
// different facts, none of which may render as a blank: the zone is on
// another server, or it is on this one and the read of it failed, or it
// is here and says nothing at the bare name.
function hostingZoneGap(td, hasZone) {
  td.append(text('span', hasZone ? 'zone here, not read' : 'zone not here', 'muted'));
  return td;
}

function hostingPointsAtCell(zone, hasZone = false) {
  const td = document.createElement('td');
  if (!zone) return hostingZoneGap(td, hasZone);
  if (zone.addresses.length > 0) {
    td.append(text('span', zone.addresses.join(', '), 'mono'));
    return td;
  }
  if (zone.alias.length > 0) {
    td.append(text('span', zone.alias.join(', '), 'mono'));
    td.append(text('span', 'CNAME', 'detail'));
    return td;
  }
  td.append(text('span', 'nothing at the bare name', 'muted'));
  return td;
}

function hostingMailCell(zone, hasZone = false) {
  const td = document.createElement('td');
  if (!zone) return hostingZoneGap(td, hasZone);
  if (zone.mail.length === 0) {
    td.append(text('span', 'no MX in the zone', 'muted'));
    return td;
  }
  td.append(text('span', zone.mail[0].host, 'mono'));
  if (zone.mail.length > 1) td.append(text('span', `and ${zone.mail.length - 1} more`, 'detail'));
  return td;
}

function drawHostingAccounts(host, data) {
  host.append(hostingHead(data));

  if (!data.reached && !(data.accounts ?? []).length) {
    host.append(cpEmpty(
      'The server has not answered yet',
      'Nothing has been read from it, so this says nothing about what is on it. '
      + 'Credentials is where the hostname and token go.',
    ));
    return;
  }

  const counts = data.counts ?? {};
  const stats = document.createElement('div');
  stats.className = 'stat-row';
  stats.append(stat(counts.accounts ?? 0, 'cPanel accounts'));
  stats.append(stat(counts.joined ?? 0, 'joined to a client'));
  stats.append(stat(counts.undocumented ?? 0, 'nobody has documented',
    counts.undocumented ? 'warn' : ''));
  stats.append(stat(counts.suspended ?? 0, 'suspended', counts.suspended ? 'warn' : ''));
  stats.append(stat(counts.zones ?? 0, 'DNS zones'));
  host.append(stats);

  if (counts.ties) {
    const warn = document.createElement('div');
    warn.className = 'notice bad';
    warn.append(text('div',
      `${counts.ties} ${counts.ties === 1 ? 'account is' : 'accounts are'} claimed by two clients.`));
    warn.append(text('div',
      'Nothing is written for those until one of the two documented domains is put right. '
      + "Guessing would file one client's hosting under another client's name.",
      'muted'));
    host.append(warn);
  }

  host.append(hostingWritesNote(data));

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  const write = text('button', 'Put this on the domain records', 'primary small');
  write.type = 'button';
  write.addEventListener('click', async () => {
    write.disabled = true;
    write.textContent = 'Reading and writing...';
    try {
      const result = await api('/api/hosting/whm/refresh', { method: 'POST' });
      toast(`${result.counts.refreshed} domains updated, ${result.counts.notHere} not on this server`, 'ok');
      state.hosting.data = await api('/api/hosting/whm/preview');
      showHostingTab(state.hosting.tab);
    } catch (err) {
      toast(err.message, 'bad');
      write.disabled = false;
      write.textContent = 'Put this on the domain records';
    }
  });
  bar.append(write);
  bar.append(text('span',
    `${data.documented ?? 0} domains documented. Only the ones this server hosts or answers for are touched.`,
    'muted'));
  host.append(bar);

  const accounts = data.accounts ?? [];
  if (accounts.length === 0) {
    host.append(cpEmpty('No cPanel accounts on this server',
      'The server answered and had none to give, which is a different fact from not having asked.'));
  } else {
    const card = document.createElement('div');
    card.className = 'card flush';
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const label of ['Domain', 'cPanel account', 'Client', 'Points at', 'Mail goes to', 'State']) {
      hr.append(text('th', label));
    }
    thead.append(hr);
    table.append(thead);

    const tbody = document.createElement('tbody');
    for (const row of accounts) {
      const tr = document.createElement('tr');
      const name = document.createElement('td');
      if (row.key) {
        name.append(text('span', row.domain));
        // How it got to a client. A match found by walking up to a
        // parent domain is a fact somebody should be able to check
        // rather than take on trust.
        if (row.matchedOn && row.matchedOn !== row.key) {
          name.append(text('span', `via ${row.matchedOn}`, 'detail'));
        }
      } else {
        name.append(text('span', row.unreadableName ?? '(no domain)', 'muted'));
        name.append(text('span', 'not a domain name', 'detail'));
      }
      tr.append(name);
      tr.append(text('td', row.user ?? '', 'mono'));
      tr.append(registrarClientCell(row));
      tr.append(hostingPointsAtCell(row.zone, row.hasZone === true));
      tr.append(hostingMailCell(row.zone, row.hasZone === true));

      const where = document.createElement('td');
      if (row.suspended) {
        where.append(text('span', 'suspended', 'chip bad'));
        if (row.suspendReason) where.append(text('span', row.suspendReason, 'detail'));
      } else {
        where.append(text('span', 'active', 'chip ok'));
      }
      if (row.plan) where.append(text('span', row.plan, 'detail'));
      tr.append(where);
      tbody.append(tr);
    }
    table.append(tbody);
    card.append(table);
    host.append(card);
  }

  // Zones with no account behind them. A DNS-only package is exactly
  // this, and it is the case most likely to be forgotten: the server
  // answers for the domain and there is no website to remind anybody.
  const orphans = data.zonesWithoutAccount ?? [];
  if (orphans.length) {
    const card = document.createElement('div');
    card.className = 'card';
    card.append(text('h2', 'Zones with no website here'));
    card.append(text('p',
      'This server answers DNS for these and hosts no site for them. That is what a '
      + 'DNS-only package looks like, and it is worth knowing: the zone is ours to '
      + 'get wrong even though there is nothing here to see.',
      'muted'));
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const label of ['Domain', 'Client', 'Points at', 'Mail goes to']) hr.append(text('th', label));
    thead.append(hr);
    table.append(thead);
    const tbody = document.createElement('tbody');
    for (const row of orphans) {
      const tr = document.createElement('tr');
      tr.append(text('td', row.domain));
      tr.append(registrarClientCell(row));
      tr.append(hostingPointsAtCell(row.zone, true));
      tr.append(hostingMailCell(row.zone, true));
      tbody.append(tr);
    }
    table.append(tbody);
    card.append(table);
    host.append(card);
  }

  // Zones we asked for and could not read. Named rather than quietly
  // missing from the table above.
  const failed = data.zonesFailed ?? [];
  if (failed.length) {
    const warn = document.createElement('div');
    warn.className = 'notice warn';
    warn.append(text('div', failed.length === 1
      ? 'One zone could not be read.'
      : `${failed.length} zones could not be read.`));
    warn.append(text('div', failed.map((f) => f.domain).join(', '), 'muted'));
    warn.append(text('div',
      'Those rows show the account and no DNS, which is what we know rather than a blank.',
      'muted'));
    host.append(warn);
  }

  if (data.zonesCapped) {
    host.append(text('p',
      'This server has more zones than one read will parse, so the list above is the '
      + 'first of them rather than all of them.',
      'muted'));
  }
}

async function showHostingTab(which) {
  // Which render is the live one. Same guard the registrar page needs
  // and for the same reason: two clicks leave two renders in flight and
  // the slower one paints last.
  const token = {};
  state.hosting.token = token;
  state.hosting.tab = which;
  state.import.view = 'hosting';
  state.import.key = 'whm';
  drawIntegrationTabs();
  clearImportPane();

  const head = $('import-head');
  head.replaceChildren(text('p', 'Reading...', 'muted'));

  if (!state.hosting.data) {
    try {
      state.hosting.data = await api('/api/hosting/whm/preview');
    } catch (err) {
      if (state.hosting.token === token) head.replaceChildren(text('p', err.message, 'muted'));
      return;
    }
  }

  if (state.hosting.token !== token) return;

  const host = document.createElement('div');
  host.className = 'registrar';
  drawHostingAccounts(host, state.hosting.data);
  head.replaceChildren(host);
}

async function showRegistrarTab(which) {
  // Which render is the live one.
  //
  // Both tabs await the client list and the registrar read, so two
  // clicks in quick succession leave two renders in flight and the
  // SLOWER one paints last. Seen on 08/12/2026: the tab said Domains,
  // the address said domains, and the pane held the certificates page,
  // because the certificates render had been started first and finished
  // second. A screen that disagrees with its own tab is worse than a
  // slow one, so a render that is no longer the current one does not
  // paint at all.
  const token = {};
  state.registrar.token = token;
  state.registrar.tab = which;
  state.import.view = 'registrar';
  state.import.key = 'synergy';
  drawIntegrationTabs();
  clearImportPane();

  const head = $('import-head');
  head.replaceChildren(text('p', 'Reading...', 'muted'));

  if (state.registrar.clients.length === 0) {
    try {
      const { clients } = await api('/api/clients');
      state.registrar.clients = clients.map((c) => ({ id: c.id, name: c.name }));
    } catch {
      // Not fatal. The pages still read; only the client picker needs it.
      state.registrar.clients = [];
    }
  }

  if (!state.registrar.data) {
    try {
      state.registrar.data = await api('/api/registrar/synergy/preview');
    } catch (err) {
      if (state.registrar.token === token) head.replaceChildren(text('p', err.message, 'muted'));
      return;
    }
  }

  // Switching tabs after this is free, and so is opening the page at all
  // now: the server answers from the stored read rather than calling
  // Synergy. "Read it again now" is the only thing that asks them.
  if (state.registrar.token !== token) return;

  const host = document.createElement('div');
  host.className = 'registrar';
  if (which === 'certificates') drawRegistrarCertificates(host, state.registrar.data);
  else drawRegistrarDomains(host, state.registrar.data);
  head.replaceChildren(host);
}
