// Administrators pre-create users. Before there is an administrator to do
// that, there is this.
//
//   node --env-file=.env scripts/user.js list
//   node --env-file=.env scripts/user.js create glyn@example.com "Glyn Wilks" --admin
//   node --env-file=.env scripts/user.js break-glass glyn@example.com
//   node --env-file=.env scripts/user.js suspend glyn@example.com
//   node --env-file=.env scripts/user.js activate glyn@example.com
//   node --env-file=.env scripts/user.js delete glyn@example.com
//
// A break-glass password is printed once, here, to the operator who ran the
// command. It is never stored in a readable form and never goes in chat.

import config from '../src/config.js';
import { closePool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import * as tenantStore from '../src/stores/tenantStore.js';
import * as userStore from '../src/stores/userStore.js';
import * as auditStore from '../src/stores/auditStore.js';
import { hashPassword, generatePassword, passwordProblems } from '../src/auth/password.js';

const [, , command, ...args] = process.argv;

const flags = new Set(args.filter((a) => a.startsWith('--')));
const positional = args.filter((a) => !a.startsWith('--'));

function usage() {
  console.log(`versionfour user administration

  list                                 every user in the tenant
  create <email> <name> [--admin]      pre-create an account
  break-glass <email>                  issue a one-time password, reset TOTP
  suspend <email>                      suspend, and end their sessions
  activate <email>                     undo a suspension
  delete <email>                       soft delete

Run with: node --env-file=.env scripts/user.js <command>`);
}

async function auditFromCli(tenantId, action, detail, objectId = null) {
  await auditStore.record({
    tenantId,
    action,
    outcome: 'ok',
    actorLabel: `cli:${process.env.USERNAME ?? process.env.USER ?? 'unknown'}`,
    objectType: 'user',
    objectId,
    detail,
  });
}

function requireEmail(index = 0) {
  const email = positional[index];
  if (!email) {
    console.error('An email address is required');
    process.exit(1);
  }
  return email.trim().toLowerCase();
}

async function main() {
  if (!command || flags.has('--help')) {
    usage();
    return;
  }
  if (!config.databaseUrl) {
    console.error('DATABASE_URL is not set. Run with: node --env-file=.env scripts/user.js ...');
    process.exit(1);
  }

  await migrate({ log: { info: () => {}, warn: console.warn } });
  const tenant = await tenantStore.requireBySlug(config.tenantSlug);

  if (command === 'list') {
    const users = await userStore.list(tenant.id);
    if (users.length === 0) {
      // Absent is not empty, and saying so is the whole point.
      console.log(`No users exist in tenant "${tenant.slug}" yet.`);
      return;
    }
    console.log(`${users.length} user(s) in "${tenant.slug}":\n`);
    for (const user of users) {
      const bits = [
        user.accessLevel === 'admin' ? 'admin' : 'member',
        user.status,
        user.entraOid ? 'sso linked' : 'sso not linked',
        user.passwordHash ? 'has break-glass password' : 'no password',
        user.totpConfirmedAt ? 'totp confirmed' : (user.totpSecret ? 'totp pending' : 'no totp'),
      ];
      const seen = user.lastLoginAt
        ? `last in ${new Date(user.lastLoginAt).toISOString()} by ${user.lastLoginMethod}`
        : 'never signed in';
      console.log(`  ${user.email}  ${user.name}`);
      console.log(`    ${bits.join(', ')}`);
      console.log(`    ${seen}`);
    }
    return;
  }

  if (command === 'create') {
    const email = requireEmail(0);
    const name = positional.slice(1).join(' ').trim();
    if (name === '') {
      console.error('A name is required: create <email> "<name>"');
      process.exit(1);
    }
    const existing = await userStore.findByEmail(tenant.id, email);
    if (existing) {
      console.error(`${email} already has an account`);
      process.exit(1);
    }
    const accessLevel = flags.has('--admin') ? 'admin' : 'member';
    const user = await userStore.create(tenant.id, { email, name, accessLevel });
    await auditFromCli(tenant.id, 'user.created', { email, accessLevel, via: 'cli' }, user.id);
    console.log(`Created ${accessLevel} ${email}.`);
    console.log('They sign in with their Lindentech account. No password was set.');
    console.log('If they need the break-glass path, run: break-glass ' + email);
    return;
  }

  if (command === 'break-glass') {
    const email = requireEmail();
    const user = await userStore.findByEmail(tenant.id, email);
    if (!user) {
      console.error(`${email} has no account. Create it first.`);
      process.exit(1);
    }
    const password = generatePassword();
    const problems = passwordProblems(password);
    if (problems.length > 0) throw new Error(`Generated password is not usable: ${problems.join('; ')}`);
    await userStore.update(tenant.id, user.id, user.version, {
      passwordHash: await hashPassword(password),
      totpSecret: null,
      totpConfirmedAt: null,
    });
    await auditFromCli(tenant.id, 'user.updated', { breakGlassPasswordIssued: true, totpReset: true, via: 'cli' }, user.id);
    console.log(`Break-glass password for ${email}:\n`);
    console.log(`    ${password}\n`);
    console.log('Shown once. It is stored only as a hash.');
    console.log('They will be asked to set up an authenticator app on first use.');
    console.log('PASSWORD_LOGIN_ENABLED must be true for this path to work.');
    return;
  }

  if (command === 'suspend' || command === 'activate') {
    const email = requireEmail();
    const user = await userStore.findByEmail(tenant.id, email);
    if (!user) {
      console.error(`${email} has no account`);
      process.exit(1);
    }
    const status = command === 'suspend' ? 'suspended' : 'active';
    await userStore.update(tenant.id, user.id, user.version, { status });
    await auditFromCli(tenant.id, 'user.updated', { status, via: 'cli' }, user.id);
    console.log(`${email} is now ${status}.`);
    return;
  }

  if (command === 'delete') {
    const email = requireEmail();
    const user = await userStore.findByEmail(tenant.id, email);
    if (!user) {
      console.error(`${email} has no account`);
      process.exit(1);
    }
    await userStore.softDelete(tenant.id, user.id, user.version);
    await auditFromCli(tenant.id, 'user.deleted', { email, via: 'cli' }, user.id);
    console.log(`${email} is deleted. The row is kept with deleted_at set, and the audit trail stands.`);
    return;
  }

  console.error(`Unknown command "${command}"`);
  usage();
  process.exit(1);
}

try {
  await main();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await closePool().catch(() => {});
}
