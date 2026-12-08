// Test connection, for whichever connector was asked about.
//
// Glyn, 08/12/2026, on pressing Test connection against Synergy Wholesale:
// "still saying not found". It was not Synergy. The route had the provider
// name written into it:
//
//   if (req.params.provider !== 'halo') return res.status(404)...
//
// so every connector but Halo answered the Express catch-all, which says
// `{"error":"not found"}`. Huntress and EasyDMARC had the same button and
// the same answer, and nobody had pressed it since they were built. The
// screen drew a Test connection control for four connectors and three of
// them could never do anything.
//
// That is a worse bug than it looks, because of what the message said. A
// person reads "not found" and goes to check the key, the reseller ID and
// the whitelist, which is exactly where Synergy's own refusal would have
// pointed them too. An error that sends somebody to re-check three things
// that were all correct costs more than no button at all.
//
// So the provider name comes out of the code and the catalogue decides.
// `available: false` entries are still a 404, honestly this time: NinjaRMM
// has no client written, and there is nothing to test.

import * as connectorStore from '../stores/connectorStore.js';
import { CATALOGUE, catalogueFor, getConnector } from './index.js';
import { Actions } from '../audit/auditService.js';

// Whether this connector can be tested at all, and under which kind. Pure,
// and separated out because it is the rule that was wrong: a test asserts
// it against the catalogue rather than against a list written twice.
export function testableConnector(provider) {
  const entry = catalogueFor(provider);
  if (!entry || !entry.available) return null;
  return { kind: entry.kind, provider: entry.provider, label: entry.label };
}

export function testableProviders() {
  return CATALOGUE.filter((entry) => entry.available).map((entry) => entry.provider);
}

// Returns the result, or null when there is nothing to test, which the
// route turns into a 404.
export async function testConnector(req, tenantId, provider) {
  const target = testableConnector(provider);
  if (!target) return null;

  let result;
  try {
    const connector = await getConnector(tenantId, target);
    if (typeof connector.testConnection !== 'function') {
      // A connector in the catalogue as available but with no way to
      // prove itself. Said plainly rather than thrown, because it is our
      // mistake and not the vendor's.
      result = { ok: false, error: `${target.label} has no connection test` };
    } else {
      result = await connector.testConnection();
    }
  } catch (err) {
    // Including ConnectorNotConfigured, which is the honest answer when
    // somebody presses Test on a connector they have not filled in.
    result = { ok: false, error: err.message, detail: err.detail ?? null };
  }

  // Recorded against the row it was actually a test of. The screen reads
  // these three columns to say when the connection last worked, so writing
  // them under the wrong kind would make one connector vouch for another.
  await connectorStore.recordTest(tenantId, target.kind, provider, {
    ok: result.ok,
    detail: result.ok ? result.detail : result.error,
  }).catch(() => {});

  await req.audit({
    tenantId,
    action: Actions.CONNECTOR_TESTED,
    outcome: result.ok ? 'ok' : 'error',
    objectType: 'connector',
    objectId: provider,
    detail: { ok: result.ok, detail: result.detail ?? result.error ?? null },
  });

  return result;
}
