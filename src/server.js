// The Express app and the boot sequence.
//
// Migrations run before app.listen(), so a process that is accepting
// requests is a process whose schema is known good.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';

import config, { validate } from './config.js';
import { closePool, ping } from './db.js';
import { migrate } from './migrate.js';
import { attachSession } from './auth/sessions.js';
import { anyone } from './auth/guards.js';
import { attachEntitlement } from './auth/entitlement.js';
import { attachAuditor } from './audit/auditService.js';
import authRoutes from './auth/routes.js';
import auditRoutes from './audit/routes.js';
import userRoutes from './users/routes.js';
import accessLevelRoutes from './users/accessLevelRoutes.js';
import clientRoutes from './clients/routes.js';
import connectorRoutes from './connectors/routes.js';
import registrarRoutes from './registrar/routes.js';
import hostingRoutes from './hosting/routes.js';
import syncRoutes from './sync/routes.js';
import assetRoutes from './assets/routes.js';
import processRoutes from './processes/routes.js';
import standardRoutes from './standards/routes.js';
import assessmentRoutes from './standards/assessmentRoutes.js';
import planRoutes from './plans/routes.js';
import onboardingRoutes from './onboarding/routes.js';
import accountabilityRoutes from './accountability/routes.js';
import documentRoutes from './documents/routes.js';
import networkRoutes from './documents/networkRoutes.js';
import contactRoutes from './contacts/routes.js';
import linkRoutes from './links/routes.js';
import searchRoutes from './search/routes.js';
import securityRoutes from './security/routes.js';
import catalogueRoutes from './provisioning/routes.js';
import siteRoutes from './sites/routes.js';
import * as assetService from './assets/assetService.js';
import * as scheduler from './sync/scheduler.js';
import * as tenantStore from './stores/tenantStore.js';
import * as clientStore from './stores/clientStore.js';
import { ensureSelf } from './provisioning/provisionService.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));

// Which commit this process is running.
//
// build.json is marked export-subst in .gitattributes, so `git archive`
// writes the real values into the deployed copy and the working tree
// keeps the placeholders. Read once at boot: it cannot change under a
// running process, and a file read per health check is a file read per
// health check.
//
// 26/11/2026: added because a deploy failed on an expired token, the
// failure scrolled past, and the check that was supposed to catch it
// grepped the served file for a phrase that turned out to be split
// across two lines. "Is this running" should not be a guess.
// The subject lives in its own plain text file rather than in build.json.
//
// 08/12/2026: a commit subject with double quotes in it was substituted
// straight into the JSON by git archive, which does no escaping and
// cannot be made to. build.json stopped parsing, /healthz said commit
// "unknown", and the check that exists to catch a failed deploy could no
// longer tell one deploy from another. A file with no syntax in it
// cannot be broken by what somebody writes in a commit message.
//
// Its own try, so a missing or unreadable subject costs the subject and
// not the commit. Which commit is running is the part that matters.
function readSubject() {
  try {
    const text = readFileSync(
      fileURLToPath(new URL('../build-subject.txt', import.meta.url)), 'utf8',
    ).trim();
    return text === '' || text.startsWith('$Format') ? null : text;
  } catch {
    return null;
  }
}

const buildStamp = (() => {
  let stamp;
  return () => {
    if (stamp) return stamp;
    try {
      const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL('../build.json', import.meta.url)), 'utf8'),
      );
      const unresolved = typeof raw.commit !== 'string' || raw.commit.startsWith('$Format');
      stamp = unresolved
        ? { commit: 'local', committedAt: null, subject: 'not deployed, running from a working tree' }
        : { commit: raw.commit.slice(0, 7), committedAt: raw.committedAt, subject: readSubject() };
    } catch {
      // Absent is not empty: a missing stamp is not a claim about
      // which commit this is.
      stamp = { commit: 'unknown', committedAt: null, subject: null };
    }
    return stamp;
  };
})();

// Resolved once at boot. VersionFour serves one tenant per process.
let currentTenant = null;

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "object-src 'none'",
    ].join('; '),
  );
  if (config.publicOrigin.startsWith('https://')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

// The bare domain and www are not the application, they are two more
// ways to type its name. A GET to either is sent to config.publicOrigin
// before a session is read or an audit row is written, because nobody
// has asked for anything yet.
//
// Deliberately a named list rather than "anything that is not the
// canonical host". The azurewebsites.net name has to keep answering as
// itself: it is the way back in when a custom domain or its certificate
// breaks, which is exactly the moment a bounce to the broken name would
// be no help at all.
//
// 302 and not 301. A browser caches a 301 more or less forever, and the
// plan is that versionfour.com.au stops redirecting here one day and
// becomes a marketing site. A permanent redirect would mean everybody
// who ever visited keeps landing on the application instead.
export function redirectAliasHosts(req, res, next) {
  if (!config.redirectHosts.length) return next();
  const host = String(req.headers.host ?? '').toLowerCase().split(':')[0];
  if (!config.redirectHosts.includes(host)) return next();

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(404).json({ error: 'Not found.' });
  }

  // Appended by hand rather than through new URL(). A path beginning
  // "//" is a host to the URL parser, so new URL('//elsewhere.example',
  // origin) resolves to elsewhere.example and this becomes an open
  // redirect. It is the whole reason this is three lines and not one.
  const path = req.originalUrl.startsWith('/') && !req.originalUrl.startsWith('//')
    ? req.originalUrl
    : '/';
  res.setHeader('Cache-Control', 'no-store');
  return res.redirect(302, `${config.publicOrigin}${path}`);
}

export function createApp({ tenant = currentTenant } = {}) {
  const app = express();

  // Behind the App Service proxy. req.protocol still reads http, which is
  // why absolute URLs come from config.publicOrigin and never from here.
  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(securityHeaders);
  app.use(redirectAliasHosts);
  app.use(express.json({ limit: '256kb' }));

  app.use((req, _res, next) => {
    req.id = randomUUID();
    req.tenantId = tenant?.id ?? null;
    next();
  });

  app.use(attachSession);
  app.use(attachAuditor);
  // After the auditor, because the row it writes when a read is
  // refused is the only trace that refusal leaves anywhere.
  app.use(attachEntitlement);

  // No database, no session, no audit. It answers what this process knows
  // about itself and nothing about anybody's data.
  app.get('/healthz', anyone(), async (_req, res) => {
    const health = {
      ok: true,
      service: 'versionfour',
      // Which commit is actually running. `git archive` substitutes it
      // into build.json at deploy time, so this is the deployed code
      // saying so rather than anybody's belief about it. A working tree
      // has the unsubstituted placeholder and says 'local'.
      build: buildStamp(),
      tenant: tenant?.slug ?? null,
      database: 'unknown',
      entra: config.entra.configured ? 'configured' : 'not configured',
      at: new Date().toISOString(),
    };
    try {
      await ping();
      health.database = 'ok';
    } catch (err) {
      health.ok = false;
      health.database = 'unreachable';
      health.detail = err.message;
    }
    return res.status(health.ok ? 200 : 503).json(health);
  });

  app.use('/auth', authRoutes);
  app.use('/api/audit', auditRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/access-levels', accessLevelRoutes);
  app.use('/api/clients', clientRoutes);
  app.use('/api/connectors', connectorRoutes);
  app.use('/api/registrar', registrarRoutes);
  app.use('/api/hosting', hostingRoutes);
  app.use('/api/sync', syncRoutes);
  app.use('/api/assets', assetRoutes);
  app.use('/api/processes', processRoutes);
  app.use('/api/standards', standardRoutes);
  app.use('/api/assessments', assessmentRoutes);
  app.use('/api/plans', planRoutes);
  app.use('/api/onboarding', onboardingRoutes);
  app.use('/api/accountability', accountabilityRoutes);
  app.use('/api/documents', documentRoutes);
  app.use('/api/networks', networkRoutes);
  app.use('/api/contacts', contactRoutes);
  app.use('/api/links', linkRoutes);
  app.use('/api/search', searchRoutes);
  app.use('/api/security', securityRoutes);
  app.use('/api/catalogue', catalogueRoutes);
  app.use('/api/sites', siteRoutes);

  // `no-cache` rather than a time, and the difference matters more than
  // it sounds. It does not mean do not store: it means store it and ask
  // every time, so the usual answer is a 304 with an empty body and the
  // browser reuses what it has.
  //
  // This was `max-age=1h` in production, which means the browser does
  // not ask at all. Glyn deployed four changes on 24/11/2026 and could
  // not see any of them, because his copy of app.js was forty minutes
  // old and had another twenty to run. **A deploy nobody can see is a
  // deploy that did not happen**, and there is no build step here to put
  // a hash in the filename, so revalidation is the lever available.
  //
  // The cost is one conditional request per file per page load. The
  // alternative is shipping a fix and being told it is not there.
  const noCache = (res) => res.setHeader('Cache-Control', 'no-cache');

  app.use(express.static(PUBLIC_DIR, {
    index: 'index.html',
    setHeaders: noCache,
  }));

  // Anything not an API path falls through to the single page app, which
  // decides whether to show the sign in screen.
  app.get(/^(?!\/api\/).*/, anyone(), (req, res, next) => {
    if (req.method !== 'GET') return next();
    // A file that is not there is not the app. See below.
    if (req.path.startsWith('/logos/')) return res.status(404).end();
    noCache(res);
    return res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  // Why /logos/ is excluded above. A vendor whose logo we do not hold
  // would otherwise get index.html back with a 200, the browser would
  // try to decode HTML as an image, and the fall back to the coloured
  // initial would happen by accident rather than by design. The
  // comment is down here rather than inline because a test reads the
  // top of that route to check it still sets a cache header, and a
  // paragraph in the middle pushed the line it looks for out of view.

  app.use((req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  // One error handler. It logs the detail and tells the browser nothing it
  // could use.
  app.use((err, req, res, _next) => {
    const status = err.status ?? 500;
    if (status >= 500) {
      console.error(`[error] ${req.method} ${req.path} ${req.id}: ${err.stack ?? err.message}`);
    }
    if (res.headersSent) return;
    res.status(status).json({
      error: status >= 500 ? 'something went wrong' : err.message,
      requestId: req.id,
    });
  });

  return app;
}

export async function boot({ log = console } = {}) {
  const problems = validate();
  if (problems.length > 0) {
    throw new Error(`Configuration is not usable:\n  - ${problems.join('\n  - ')}`);
  }

  log.info(`[boot] versionfour starting, env ${config.nodeEnv}, origin ${config.publicOrigin}`);
  log.info(`[boot] build ${buildStamp().commit}${buildStamp().subject ? `, ${buildStamp().subject}` : ''}`);

  const result = await migrate({ log });
  if (result.applied.length > 0) {
    log.info(`[boot] migrations applied: ${result.applied.join(', ')}`);
  }

  currentTenant = await tenantStore.requireBySlug(config.tenantSlug);
  log.info(`[boot] tenant ${currentTenant.slug} (${currentTenant.id})`);

  if (!config.entra.configured) {
    log.warn('[boot] Entra sign in is NOT configured. Only the break-glass password path can sign anybody in.');
  }
  if (config.passwordLoginEnabled) {
    log.warn('[boot] break-glass password login is ENABLED');
  }

  // Started after migrations and the tenant resolve, before listen, so a
  // process that cannot serve also does not sync.
  // The starting type list is seeded once. A list somebody has since
  // edited is left exactly as they left it.
  const seeded = await assetService.ensureTypes(currentTenant.id);
  if (seeded.seeded > 0) log.info(`[boot] seeded ${seeded.seeded} asset types`);

  // Somewhere to document ourselves, created once and named after the
  // tenant. Here rather than only behind a button, because the signup
  // path will do exactly this, and a tenant that predates the idea
  // should end up with what a new one gets rather than with a button
  // somebody has to find. Renameable afterwards: the flag is what says
  // which row is us, not the name.
  const existingSelf = await clientStore.findSelf(currentTenant.id);
  if (!existingSelf) {
    const self = await ensureSelf(currentTenant.id);
    log.info(`[boot] created our own company: ${self.name}`);
  }

  scheduler.start(currentTenant.id, { log });

  const app = createApp({ tenant: currentTenant });
  const server = app.listen(config.port, () => {
    log.info(`[boot] listening on ${config.port}`);
  });

  const shutdown = async (signal) => {
    log.info(`[boot] ${signal}, shutting down`);
    scheduler.stop();
    server.close(async () => {
      await closePool().catch(() => {});
      process.exit(0);
    });
    // App Service waits out the shutdown timeout otherwise.
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return { app, server, tenant: currentTenant };
}

const invokedDirectly = process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (invokedDirectly) {
  boot().catch((err) => {
    console.error(`[boot] refused to start: ${err.message}`);
    process.exit(1);
  });
}
