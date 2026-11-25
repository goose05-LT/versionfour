// The machines Huntress knows about, and which of our assets they are.
// Pure: no database, no network.
//
// Probed 25/11/2026, see docs/HUNTRESS.md. One agent is one machine,
// and the fields that matter are the ones that say whether it is
// actually protected rather than merely present:
//
//   edr_version                 null when EDR is NOT installed
//   last_callback_at            when Huntress last heard from it
//   defender_status             managed antivirus
//   firewall_status
//   tamper_protection_*         configured against actually reported
//
// A machine with an agent that stopped calling home three weeks ago is
// not protected, and nothing on the coverage row says so.

// How long a machine can go quiet before it is worth looking at. Our
// own number, not Huntress's: their unresponsive count uses their
// definition and is kept apart rather than reconciled. The screen
// states the threshold, because an unexplained "quiet" is a number
// nobody can check.
export const QUIET_AFTER_DAYS = 7;

function text(value) {
  const s = String(value ?? '').trim();
  return s === '' ? null : s;
}

function bool(value) {
  return value === true || value === false ? value : null;
}

// One agent, as the screen needs it.
export function agentFrom(raw = {}) {
  const edrVersion = text(raw.edr_version);
  return {
    id: text(raw.id),
    organizationId: text(raw.organization_id),
    hostname: text(raw.hostname),
    serial: text(raw.serial_number),
    platform: text(raw.platform),
    os: text(raw.os),
    // The whole point of the field: Huntress documents edr_version as
    // null when EDR is not installed, so an agent can exist on a
    // machine that EDR does not protect.
    edrVersion,
    edrInstalled: edrVersion !== null,
    defenderStatus: text(raw.defender_status),
    firewallStatus: text(raw.firewall_status),
    tamperConfigured: bool(raw.tamper_protection_configured),
    tamperActual: bool(raw.tamper_protection_actual),
    lastCallbackAt: text(raw.last_callback_at),
  };
}

// Split one sweep by the organisation each machine belongs to, so a
// single read of every agent in the account serves every client.
export function groupByOrganisation(rows = []) {
  const byOrg = new Map();
  for (const row of rows) {
    const key = text(row?.organization_id);
    if (!byOrg.has(key)) byOrg.set(key, []);
    byOrg.get(key).push(row);
  }
  return byOrg;
}

export function daysSince(value, now = new Date()) {
  if (!value) return null;
  const then = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(then.getTime())) return null;
  const ms = now.getTime() - then.getTime();
  if (ms < 0) return 0;
  return Math.floor(ms / 86_400_000);
}

// Is this machine quiet, and how quiet. Null when Huntress never said
// when it last called home, which is not the same as never having
// called home and is not counted as quiet.
export function quietFor(agent, now = new Date()) {
  const days = daysSince(agent?.lastCallbackAt, now);
  if (days === null) return { days: null, quiet: false, unknown: true };
  return { days, quiet: days >= QUIET_AFTER_DAYS, unknown: false };
}

export function summarise(agents = [], now = new Date()) {
  const quiet = agents.filter((a) => quietFor(a, now).quiet);
  return {
    total: agents.length,
    withEdr: agents.filter((a) => a.edrInstalled).length,
    // Present but not protected. The row that matters most here.
    withoutEdr: agents.filter((a) => !a.edrInstalled).length,
    quiet: quiet.length,
    neverHeardFrom: agents.filter((a) => quietFor(a, now).unknown).length,
    // Tamper protection asked for and not reported back. Null on
    // either side means the agent does not support it, which is not a
    // mismatch.
    tamperMismatch: agents.filter((a) => a.tamperConfigured === true && a.tamperActual === false).length,
  };
}

// --- ours against theirs -------------------------------------------------
//
// Matched on hostname only, deliberately. Huntress reports a serial
// number and our assets do not have a serial column: it would be in a
// mapped field if anybody has mapped one, which is not something to
// rely on. Hostname it is, and the screen says so.

// example.local and EXAMPLE are the same machine. The domain suffix
// goes, because Halo tends to hold the short name and Huntress the
// one the machine reports.
export function normaliseHost(value) {
  const name = String(value ?? '').trim().toLowerCase();
  if (name === '') return '';
  return name.split('.')[0].trim();
}

export function matchAgents({ assets = [], agents = [] } = {}, now = new Date()) {
  const assetsByHost = new Map();
  for (const asset of assets) {
    const key = normaliseHost(asset.name);
    if (key === '') continue;
    if (!assetsByHost.has(key)) assetsByHost.set(key, []);
    assetsByHost.get(key).push(asset);
  }

  const agentsByHost = new Map();
  for (const agent of agents) {
    const key = normaliseHost(agent.hostname);
    if (key === '') continue;
    if (!agentsByHost.has(key)) agentsByHost.set(key, []);
    agentsByHost.get(key).push(agent);
  }

  const claimed = new Set();

  const rows = assets.map((asset) => {
    const key = normaliseHost(asset.name);
    const siblings = key === '' ? [] : (assetsByHost.get(key) ?? []);
    const found = key === '' ? [] : (agentsByHost.get(key) ?? []);

    // Two assets with one hostname, or one hostname with two agents.
    // Either way the reading is attached to neither: putting a
    // machine's protection state against the wrong asset is worse
    // than leaving both blank.
    const ambiguous = siblings.length > 1 || found.length > 1;
    const agent = (!ambiguous && found.length === 1) ? found[0] : null;
    if (agent) claimed.add(key);

    return {
      assetId: asset.id,
      name: asset.name,
      status: asset.status ?? null,
      ambiguous,
      agent: agent ? { ...agent, ...quietFor(agent, now) } : null,
    };
  });

  // Machines Huntress protects that nobody here has documented. The
  // other half of the gap, and the half an asset list cannot show.
  const extra = [];
  for (const [key, list] of agentsByHost) {
    if (claimed.has(key)) continue;
    for (const agent of list) extra.push({ ...agent, ...quietFor(agent, now) });
  }
  // The ones that are a problem first: no EDR, then quiet, then the rest.
  extra.sort((a, b) => (Number(a.edrInstalled) - Number(b.edrInstalled))
    || (Number(b.quiet) - Number(a.quiet))
    || String(a.hostname ?? '').localeCompare(String(b.hostname ?? '')));

  const matched = rows.filter((r) => r.agent);

  return {
    rows,
    extra,
    counts: {
      documented: assets.length,
      agents: agents.length,
      matched: matched.length,
      // Documented here with no agent on it. Not proof it is
      // unprotected, since it may be a printer, but it is the list to
      // look down.
      noAgent: rows.filter((r) => !r.agent && !r.ambiguous).length,
      ambiguous: rows.filter((r) => r.ambiguous).length,
      undocumented: extra.length,
      withoutEdr: agents.filter((a) => !a.edrInstalled).length,
      quiet: agents.filter((a) => quietFor(a, now).quiet).length,
    },
  };
}
