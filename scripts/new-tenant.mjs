// Create a tenant and furnish it from the catalogue.
//
//   node --env-file=.env scripts/new-tenant.mjs <slug> "<Name>"
//
// One deployment per tenant, so this runs against that tenant's own
// database. It does not create a user: administrators pre-create
// users, and signing in with an SSO account proves who you are rather
// than deciding you should have an account.
//
// Safe to run again on an existing slug: it furnishes what is missing
// and leaves alone what is there.

import * as tenantStore from '../src/stores/tenantStore.js';
import { provision } from '../src/provisioning/provisionService.js';

const [slug, name] = process.argv.slice(2);

if (!slug || !name) {
  console.error('usage: node --env-file=.env scripts/new-tenant.mjs <slug> "<Name>"');
  process.exit(1);
}

if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) {
  console.error('A slug is lower case letters, numbers and hyphens, and it goes in a URL.');
  process.exit(1);
}

let tenant = await tenantStore.findBySlug(slug);
if (tenant) {
  console.log(`${slug} already exists. Furnishing what is missing.`);
} else {
  tenant = await tenantStore.create({ slug, name });
  console.log(`created ${tenant.slug} (${tenant.id})`);
}

const detail = await provision(tenant.id, { log: console });
console.log(JSON.stringify(detail));

console.log('');
console.log('Set TENANT_SLUG for the deployment that serves it:');
console.log(`  TENANT_SLUG=${tenant.slug}`);
console.log('Then pre-create its first administrator. Nobody is created here.');

process.exit(0);
