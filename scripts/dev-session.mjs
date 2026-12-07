// A signed-in session on the local development server, for driving the
// screens without a password and without a TOTP code.
//
//   node --env-file=.env scripts/dev-session.mjs
//
// It prints a cookie to paste into a browser pointed at localhost. It
// refuses to run against anything but a local database and a local
// origin, and it refuses in production, because a script that mints a
// session is exactly the thing that must never work anywhere real.
//
// The user it signs in as is created here if it is missing, is named
// so nobody mistakes it for a person, and has no password: there is
// nothing to guess, because the only way in as this account is to be
// standing at this machine with the .env file.

import config from '../src/config.js';
import { closePool, query } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import * as tenantStore from '../src/stores/tenantStore.js';
import { newSessionId, sign } from '../src/domain/sessionToken.js';

const LOCAL = /^(postgres(ql)?:\/\/)?[^@]*@?(localhost|127\.0\.0\.1)(:|\/)/i;

function refuse(why) {
  console.error(`dev-session refuses to run: ${why}`);
  process.exit(1);
}

if (config.isProduction) refuse('NODE_ENV is production');
if (!LOCAL.test(String(config.databaseUrl ?? ''))) {
  refuse('DATABASE_URL does not point at localhost');
}
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(String(config.publicOrigin ?? ''))) {
  refuse(`PUBLIC_ORIGIN is ${config.publicOrigin}, which is not local`);
}

const EMAIL = 'dev-session@localhost.invalid';
const NAME = 'Local development session';

await migrate();

const tenant = await tenantStore.findBySlug(config.tenantSlug);
if (!tenant) refuse(`no tenant for slug ${config.tenantSlug}`);

const { rows: existing } = await query(
  'SELECT id FROM users WHERE tenant_id = $1 AND email = $2',
  [tenant.id, EMAIL],
);

let userId = existing[0]?.id;
if (userId) {
  // Undo a suspension or a soft delete from a previous run, so the
  // script is safe to run twice.
  await query(
    `UPDATE users SET status = 'active', deleted_at = NULL, role = 'admin', updated_at = now()
      WHERE id = $1`,
    [userId],
  );
} else {
  const { rows } = await query(
    `INSERT INTO users (tenant_id, email, name, role, status)
     VALUES ($1, $2, $3, 'admin', 'active')
     RETURNING id`,
    [tenant.id, EMAIL, NAME],
  );
  userId = rows[0].id;
}

const id = newSessionId();
const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
await query(
  `INSERT INTO sessions (id, tenant_id, user_id, auth_method, expires_at, ip, user_agent)
   VALUES ($1, $2, $3, 'password', $4, '127.0.0.1', 'scripts/dev-session.mjs')`,
  [id, tenant.id, userId, expiresAt],
);

console.log(`${config.sessionCookieName}=${sign(id, config.appSecret)}`);
console.log(`# ${NAME} <${EMAIL}>, admin, expires ${expiresAt.toISOString()}`);

await closePool();
