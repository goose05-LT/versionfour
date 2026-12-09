// Lindentech's own asset types, and how a vendor's vocabulary is suggested
// into them. Pure: no database, no network.
//
// The starting list is seeded once and then owned by whoever edits it on
// screen. It is not a constant the code reads: the right list is a business
// decision and it will change.

export const KINDS = Object.freeze(['device', 'record', 'service']);

// Proposed 19/11/2026 from a probe of the live tenant. See docs/ASSETS.md.
export const SEED_TYPES = Object.freeze([
  // Devices, the things with serial numbers.
  { key: 'router', name: 'Router', kind: 'device', sort: 10 },
  { key: 'switch', name: 'Switch', kind: 'device', sort: 20 },
  { key: 'firewall', name: 'Firewall', kind: 'device', sort: 30 },
  { key: 'access_point', name: 'Access Point', kind: 'device', sort: 40 },
  { key: 'server', name: 'Server', kind: 'device', sort: 50 },
  { key: 'virtualisation_host', name: 'Virtualisation Host', kind: 'device', sort: 60 },
  { key: 'virtual_machine', name: 'Virtual Machine', kind: 'device', sort: 70 },
  { key: 'workstation', name: 'Workstation', kind: 'device', sort: 80 },
  { key: 'laptop', name: 'Laptop', kind: 'device', sort: 90 },
  { key: 'printer', name: 'Printer', kind: 'device', sort: 100 },
  { key: 'nas', name: 'NAS', kind: 'device', sort: 110 },
  { key: 'san', name: 'SAN', kind: 'device', sort: 120 },
  { key: 'ups', name: 'UPS', kind: 'device', sort: 130 },
  { key: 'ip_phone', name: 'IP Phone', kind: 'device', sort: 140 },
  { key: 'ip_camera', name: 'IP Camera', kind: 'device', sort: 150 },
  { key: 'nvr', name: 'NVR', kind: 'device', sort: 160 },
  { key: 'monitor', name: 'Monitor', kind: 'device', sort: 170 },
  { key: 'docking_station', name: 'Docking Station', kind: 'device', sort: 180 },
  { key: 'mobile_device', name: 'Mobile Device', kind: 'device', sort: 190 },
  // One type for every out-of-band controller, not one per vendor.
  // iLO, iDRAC, IPMI, XCC and CIMC are five names for the same idea,
  // and five types would mean five mappings per connector for one
  // thing. The vendor belongs in a field on the type, which is what
  // asset_type_fields is for.
  { key: 'out_of_band_management', name: 'Out-of-band Management', kind: 'device', sort: 195 },
  // A Teams or Zoom room is a room, not a device: compute unit, camera,
  // microphone, panel. The type is the room system and the parts hang
  // off it with a `part_of` relationship.
  { key: 'meeting_room_system', name: 'Meeting Room System', kind: 'device', sort: 196 },
  { key: 'other_hardware', name: 'Other Hardware', kind: 'device', sort: 200 },

  // Records: documentation Halo happens to store as an asset.
  { key: 'backup_information', name: 'Backup Information', kind: 'record', sort: 310 },
  { key: 'network_information', name: 'Network Information', kind: 'record', sort: 320 },
  { key: 'voice_information', name: 'Voice Information', kind: 'record', sort: 330 },
  { key: 'new_user_setup', name: 'New User Setup', kind: 'record', sort: 340 },
  { key: 'workstation_setup', name: 'Workstation Setup', kind: 'record', sort: 350 },
  { key: 'offboarding_process', name: 'Offboarding Process', kind: 'record', sort: 360 },

  // Services: bought rather than racked.
  { key: 'domain', name: 'Domain', kind: 'service', sort: 410 },
  // Beside Domain rather than under Security Product, because what a
  // certificate is for is a name, and the name is a domain. Added
  // 08/12/2026 with the Synergy Wholesale connector, and seeded for
  // existing tenants by migration 058.
  { key: 'ssl_certificate', name: 'SSL Certificate', kind: 'service', sort: 415 },
  { key: 'website', name: 'Website', kind: 'service', sort: 420 },
  { key: 'internet_isp', name: 'Internet and ISP', kind: 'service', sort: 430 },
  { key: 'vpn', name: 'VPN', kind: 'service', sort: 440 },
  { key: 'saas_product', name: 'SaaS Product', kind: 'service', sort: 450 },
  { key: 'client_application', name: 'Client Application', kind: 'service', sort: 460 },
  { key: 'wireless_network', name: 'Wireless Network', kind: 'service', sort: 470 },
  { key: 'security_product', name: 'Security Product', kind: 'service', sort: 480 },
  { key: 'sim_card', name: 'SIM Card', kind: 'service', sort: 490 },
]);

// The sections those types appear under on a client page, and which
// heading each sits below.
//
// Seeded beside the types for the same reason and with the same rule:
// the starting list is a decision, and from the moment it exists it
// belongs to whoever edits it on screen rather than to this file. See
// migration 062, which gave the tenants that already existed the same
// list without moving anything.
//
// `key` is what the address bar carries, so it is stable. Renaming a
// section is renaming what the rail says and nothing else.
export const SEED_SECTIONS = Object.freeze([
  { key: 'domains', name: 'Domains', group: 'Infrastructure', sort: 10 },
  { key: 'certificates', name: 'Certificates', group: 'Infrastructure', sort: 20 },
  { key: 'internet', name: 'Internet', group: 'Infrastructure', sort: 30 },
  { key: 'vpn', name: 'VPN', group: 'Infrastructure', sort: 40 },
  { key: 'voice', name: 'Voice', group: 'Infrastructure', sort: 50 },
  { key: 'backups', name: 'Backups', group: 'Infrastructure', sort: 60 },
  { key: 'client_apps', name: 'Client applications', group: 'Applications', sort: 10 },
  { key: 'saas_apps', name: 'SaaS applications', group: 'Applications', sort: 20 },
]);

// The headings a section may sit under. Not every heading on the client
// page: only the two that hold lists of assets. The others are screens of
// their own, and a section of assets under How we work would be a
// category error rather than a choice somebody meant to make.
export const SECTION_GROUPS = Object.freeze(['Infrastructure', 'Applications']);

// Which section each seeded type starts in. A type that is not here has
// none, which is a real answer: it is in Assets and nowhere else.
export const SEED_TYPE_SECTIONS = Object.freeze({
  domain: 'domains',
  website: 'domains',
  ssl_certificate: 'certificates',
  internet_isp: 'internet',
  vpn: 'vpn',
  voice_information: 'voice',
  ip_phone: 'voice',
  sim_card: 'voice',
  backup_information: 'backups',
  client_application: 'client_apps',
  saas_product: 'saas_apps',
});

// Halo's 59 types, read live on 19/11/2026, against the list above.
//
// These are SUGGESTIONS. Nothing here is applied on its own: a person
// confirms every mapping, which is the same rule the identity phase sets,
// for the same reason. A name that looks obvious is how the wrong link gets
// made and never questioned.
const SUGGESTIONS = Object.freeze({
  NMS_ROUTER: 'router',
  Router: 'router',
  NMS_SWITCH: 'switch',
  Switch: 'switch',
  'NMS Backhaul': 'switch',
  NMS_FIREWALL: 'firewall',
  NMS_WAP: 'access_point',
  'Access Point': 'access_point',
  NMS_SERVER: 'server',
  WINDOWS_SERVER: 'server',
  LINUX_SERVER: 'server',
  'Print Server': 'server',
  HYPERV_VMM_HOST: 'virtualisation_host',
  VMWARE_VM_HOST: 'virtualisation_host',
  HYPERV_VMM_GUEST: 'virtual_machine',
  VMWARE_VM_GUEST: 'virtual_machine',
  WINDOWS_WORKSTATION: 'workstation',
  Workstations: 'workstation',
  Macbook: 'laptop',
  NMS_PRINTER: 'printer',
  Printer: 'printer',
  'Network Storage (NAS)': 'nas',
  SAN: 'san',
  UPS: 'ups',
  'IP Phone': 'ip_phone',
  'IP Camera': 'ip_camera',
  NVR: 'nvr',
  Monitor: 'monitor',
  'Docking Station': 'docking_station',
  'Mobile Device': 'mobile_device',
  APPLE_IPADOS: 'mobile_device',
  'Other Hardware': 'other_hardware',
  'External Hard Drive': 'other_hardware',
  'Remote Mgmt (IPMI)': 'other_hardware',
  'Video Conference Equipment': 'other_hardware',
  'Backup Information': 'backup_information',
  'Network Information': 'network_information',
  'Voice Information': 'voice_information',
  'New User Setup': 'new_user_setup',
  'Workstation Setup': 'workstation_setup',
  'Disable User Process': 'offboarding_process',
  Domain: 'domain',
  Website: 'website',
  'Internet/ISP': 'internet_isp',
  'VPN - Client VPN': 'vpn',
  'VPN - Site-to-Site': 'vpn',
  'SaaS Product': 'saas_product',
  'Client Application': 'client_application',
  'Application Deployment': 'client_application',
  'Wireless Network': 'wireless_network',
  'Sim Cards': 'sim_card',
});

// Types deliberately left without a suggestion, with the reason, so the
// screen can say why rather than looking like the rules missed them.
export const DELIBERATELY_UNSUGGESTED = Object.freeze({
  MAC: 'a Mac could be a desktop or a laptop, and guessing wrong puts it in the wrong list forever',
  ProjectService: 'nobody has said what Lindentech puts in this one',
  'Security Products': 'could be a device or a subscription, and the two are documented differently',
  Vehicle: 'not infrastructure, so it needs a decision rather than a guess',
  AgentDevice: 'a monitoring agent rather than a thing, so it may not belong here at all',
  NMS_APPLIANCE: 'too vague to place: appliance covers firewalls, NAS and more',
  NMS_OTHER: 'Halo’s own catch all, so it carries no meaning to map',
  CLOUD_MONITOR_TARGET: 'a monitoring target rather than an asset',
  'Cloud Service': 'needs a decision on whether cloud services are assets here',
});

// Normalising for comparison only. The suggestion still has to be confirmed,
// so a near match is a prompt rather than an answer.
export function normaliseTypeName(name) {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    // The NMS_ prefix is a monitoring system's doing, not a type.
    .replace(/^nms[\s_-]+/, '')
    .replace(/[\s_-]+/g, ' ')
    .trim();
}

// Suggests a VersionFour type for one vendor type. Returns the type key and
// why, or null and why not. Never decides.
export function suggestFor(sourceName, types = SEED_TYPES) {
  const raw = String(sourceName ?? '').trim();
  if (raw === '') return { key: null, reason: 'the vendor type has no name' };

  if (Object.prototype.hasOwnProperty.call(DELIBERATELY_UNSUGGESTED, raw)) {
    return { key: null, reason: DELIBERATELY_UNSUGGESTED[raw], deliberate: true };
  }

  const known = SUGGESTIONS[raw];
  if (known && types.some((t) => t.key === known)) {
    return { key: known, reason: `"${raw}" is a known Halo name for this type` };
  }

  // Fall back to comparing normalised names, which catches a new Halo type
  // that happens to be called the same thing.
  const target = normaliseTypeName(raw);
  const match = types.find((t) => normaliseTypeName(t.name) === target);
  if (match) {
    return {
      key: match.key,
      reason: target === raw.toLowerCase()
        ? `the name matches "${match.name}"`
        : `"${raw}" normalises to "${target}", which matches "${match.name}"`,
    };
  }

  return { key: null, reason: 'no type matches this name, so somebody has to decide' };
}

// Every vendor type seen, with its suggestion, counts and whether it is
// already settled. This is the mapping screen's whole payload.
export function buildMappingView(sourceTypes, existingMappings = [], types = SEED_TYPES) {
  const byKey = new Map(types.map((t) => [t.key, t]));
  const existing = new Map(existingMappings.map((m) => [String(m.sourceId), m]));

  return (sourceTypes ?? []).map((sourceType) => {
    const sourceId = String(sourceType.id);
    const current = existing.get(sourceId) ?? null;
    const suggestion = suggestFor(sourceType.name, types);
    const suggested = suggestion.key ? byKey.get(suggestion.key) ?? null : null;

    return {
      sourceId,
      sourceName: sourceType.name,
      assetCount: sourceType.assetCount ?? 0,
      mappedTypeKey: current?.assetTypeKey ?? null,
      mappedTypeName: current?.assetTypeName ?? null,
      confirmed: Boolean(current?.confirmedAt),
      // Excluded is a decision, not an absence of one. "We have not decided"
      // and "we decided we do not want this" are opposite facts and must
      // never render the same.
      excluded: Boolean(current?.excludedAt),
      excludedReason: current?.excludedReason ?? null,
      suggestedTypeKey: suggested?.key ?? null,
      suggestedTypeName: suggested?.name ?? null,
      suggestionReason: suggestion.reason,
      // Said plainly, so "we chose not to guess" does not read as "the rules
      // could not cope".
      deliberatelyUnsuggested: Boolean(suggestion.deliberate),
    };
  }).sort((a, b) => {
    // Undecided first, biggest first. The row worth dealing with is at the
    // top, and a settled row, mapped or excluded, is out of the way.
    const aOpen = !a.mappedTypeKey && !a.excluded;
    const bOpen = !b.mappedTypeKey && !b.excluded;
    if (aOpen !== bOpen) return aOpen ? -1 : 1;
    return b.assetCount - a.assetCount;
  });
}

export function mappingSummary(view) {
  const mapped = view.filter((row) => row.mappedTypeKey);
  const excluded = view.filter((row) => row.excluded);
  const undecided = view.filter((row) => !row.mappedTypeKey && !row.excluded);
  return {
    types: view.length,
    mapped: mapped.length,
    excluded: excluded.length,
    unmapped: undecided.length,
    // The number that actually matters: not how many types are undecided
    // but how many assets are sitting behind them.
    assetsUnmapped: undecided.reduce((sum, row) => sum + row.assetCount, 0),
    assetsMapped: mapped.reduce((sum, row) => sum + row.assetCount, 0),
    assetsExcluded: excluded.reduce((sum, row) => sum + row.assetCount, 0),
    suggestionsWaiting: undecided.filter((row) => row.suggestedTypeKey).length,
    // Nobody has asked Halo what its types are yet. An empty map and a
    // finished one both have nothing left to decide, and rendering them
    // the same put "all decided" above six noughts on a tenant that had
    // never run an import. Nothing decided is not everything decided.
    neverAsked: view.length === 0,
    // Nothing left to decide, which is different from everything mapped.
    settled: view.length > 0 && undecided.length === 0,
  };
}
