// The only module in VersionFour that reads process.env.
// Everything else imports the typed object below.

const env = process.env;

function str(name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw;
}

function int(name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) throw new Error(`${name} must be an integer, got "${raw}"`);
  return n;
}

function bool(name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const v = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  throw new Error(`${name} must be a boolean, got "${raw}"`);
}

// A comma separated setting, lowercased. Empty entries are dropped, so a
// trailing comma is a typo rather than an outage.
function list(name, fallback) {
  const raw = str(name, null);
  if (raw === null) return fallback;
  return raw.split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
}

// A PEM pasted into an App Service setting arrives with literal \n sequences.
function pem(name) {
  const raw = str(name, null);
  if (raw === null) return null;
  const escapedNewline = String.fromCharCode(92) + 'n';
  return raw.includes(escapedNewline) ? raw.split(escapedNewline).join('\n') : raw;
}

const nodeEnv = str('NODE_ENV', 'development');
const isProduction = nodeEnv === 'production';

const publicOrigin = str('PUBLIC_ORIGIN', `http://localhost:${int('PORT', 4040)}`)
  .replace(/\/+$/, '');

const entra = {
  tenantId: str('ENTRA_TENANT_ID', null),
  clientId: str('ENTRA_CLIENT_ID', null),
  // Certificate client assertion. Lindentech tenant policy blocks client
  // secrets on app registrations, so there is deliberately no secret here.
  privateKey: pem('ENTRA_PRIVATE_KEY'),
  certificate: pem('ENTRA_CERTIFICATE'),
  // Optional override. Normally derived from the certificate above.
  x5t: str('ENTRA_CERT_X5T', null),
  scopes: str('ENTRA_SCOPES', 'openid profile email'),
};
entra.configured = Boolean(entra.tenantId && entra.clientId && entra.privateKey &&
  (entra.certificate || entra.x5t));
entra.redirectUri = `${publicOrigin}/auth/callback`;
entra.issuer = entra.tenantId ? `https://login.microsoftonline.com/${entra.tenantId}/v2.0` : null;
entra.discoveryUrl = entra.tenantId
  ? `https://login.microsoftonline.com/${entra.tenantId}/v2.0/.well-known/openid-configuration`
  : null;

const config = {
  nodeEnv,
  isProduction,
  port: int('PORT', 4040),
  publicOrigin,
  // Names that are not the application, only ways somebody types it:
  // the bare domain and www. A GET to one is sent to publicOrigin and
  // nothing else happens. Empty by default, because a redirect nobody
  // configured is a redirect nobody can be surprised by.
  redirectHosts: list('REDIRECT_HOSTS', []),
  // VersionFour launches for Lindentech alone. The tenant row still exists,
  // and this names which one this process serves.
  tenantSlug: str('TENANT_SLUG', 'lindentech'),
  databaseUrl: str('DATABASE_URL', null),
  databaseSsl: bool('DATABASE_SSL', isProduction),
  databasePoolMax: int('DATABASE_POOL_MAX', 10),
  // Signs the session cookie. Not an encryption key.
  appSecret: str('APP_SECRET', null),
  // 32 bytes, base64. Encrypts secrets at rest through secretbox.js.
  encryptionKey: str('ENCRYPTION_KEY', null),
  sessionTtlHours: int('SESSION_TTL_HOURS', 12),
  sessionIdleHours: int('SESSION_IDLE_HOURS', 4),
  sessionCookieName: str('SESSION_COOKIE_NAME', 'v4sid'),
  // The break-glass path. TOTP is mandatory on it, and it is off by default
  // in production so it is an explicit decision to open it.
  passwordLoginEnabled: bool('PASSWORD_LOGIN_ENABLED', !isProduction),
  trustProxy: bool('TRUST_PROXY', isProduction),
  // The off switch defaults to on in production and off locally. A setting
  // that must be remembered in production is a setting that will be
  // forgotten.
  syncEnabled: bool('SYNC_ENABLED', isProduction),
  entra,
};

const REQUIRED_IN_PRODUCTION = ['databaseUrl', 'appSecret', 'encryptionKey'];

export function validate(c = config) {
  const problems = [];
  if (c.isProduction) {
    for (const key of REQUIRED_IN_PRODUCTION) {
      if (!c[key]) problems.push(`${key} is required in production`);
    }
    if (!c.publicOrigin.startsWith('https://')) {
      problems.push('publicOrigin must be https in production');
    }
    if (!c.entra.configured) {
      problems.push('Entra sign in is required in production: set ENTRA_TENANT_ID, ENTRA_CLIENT_ID, ENTRA_PRIVATE_KEY and ENTRA_CERTIFICATE');
    }
  }
  // The application's own name in the redirect list sends it to itself
  // forever. Cheap to check here, miserable to diagnose in a browser.
  let canonicalHost = null;
  try {
    canonicalHost = new URL(c.publicOrigin).hostname.toLowerCase();
  } catch {
    problems.push(`publicOrigin is not a URL: "${c.publicOrigin}"`);
  }
  if (canonicalHost && c.redirectHosts.includes(canonicalHost)) {
    problems.push(`REDIRECT_HOSTS contains ${canonicalHost}, which is the application's own host`);
  }
  if (c.appSecret && c.appSecret.length < 32) {
    problems.push('APP_SECRET must be at least 32 characters');
  }
  if (c.encryptionKey) {
    const bytes = Buffer.from(c.encryptionKey, 'base64');
    if (bytes.length !== 32) {
      problems.push('ENCRYPTION_KEY must be 32 bytes, base64 encoded');
    }
  }
  return problems;
}

export default config;
