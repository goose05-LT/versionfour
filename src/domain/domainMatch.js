// Joining the domains we have documented to the domains EasyDMARC is
// watching. Pure: no database, no network.
//
// This is a join and not an import. A domain asset came from Halo and
// may have a technician's notes on it; EasyDMARC knows its DMARC policy
// and how much of its mail is passing. Neither is the other's source of
// truth, so nothing here overwrites anything. It lines the two up and
// names what is on one side and not the other.
//
// The list that is actually worth having is the third one: domains
// EasyDMARC is watching that nobody here has documented. That is a real
// gap, found for free out of two things already in the database.

// The comparison key for a domain name.
//
// Strips a scheme, any path, a port, a trailing dot and a leading www.
// so that an asset somebody typed as "https://www.example.com/" lines up
// with EasyDMARC's "example.com".
//
// Stripping www is the one judgement call. www.example.com and
// example.com are different DNS names, but as the name of a documented
// domain they are the same company's domain, and an asset named one way
// should find the other. Where that creates a tie it is reported as a
// tie rather than guessed, below.
export function normaliseDomain(value) {
  let name = String(value ?? '').trim().toLowerCase();
  if (name === '') return '';

  name = name.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  // Anything after the host: path, query, fragment.
  name = name.split(/[/?#]/)[0];
  // User info and port.
  name = name.split('@').pop();
  name = name.split(':')[0];
  name = name.replace(/\.+$/, '');
  name = name.replace(/^www\./, '');

  // A name with no dot in it is not a domain. An asset called "Website"
  // should match nothing rather than everything called "website".
  if (!name.includes('.')) return '';
  return name;
}

function policyWord(policy) {
  switch (policy) {
    case 'reject': return 'at reject';
    case 'quarantine': return 'at quarantine';
    case 'none': return 'monitoring only';
    case 'missing': return 'no DMARC record';
    case 'invalid': return 'DMARC record does not parse';
    default: return null;
  }
}

// assets   our domain assets      [{ id, name, status, typeName }]
// domains  EasyDMARC's domains    [{ domain, type, policy, enforcing, ... }]
//
// Returns a row per asset with whatever EasyDMARC says about it, the
// EasyDMARC domains nothing here documents, and the counts.
export function matchDomains({ assets = [], domains = [] } = {}) {
  // Several assets can normalise onto one name: "example.com" and
  // "www.example.com" documented separately, which happens. Neither is
  // given the reading, because attaching a DMARC policy to the wrong
  // one of a pair is worse than attaching it to neither.
  const assetsByKey = new Map();
  for (const asset of assets) {
    const key = normaliseDomain(asset.name);
    if (key === '') continue;
    if (!assetsByKey.has(key)) assetsByKey.set(key, []);
    assetsByKey.get(key).push(asset);
  }

  const domainsByKey = new Map();
  for (const domain of domains) {
    const key = normaliseDomain(domain.domain);
    if (key === '') continue;
    // Two EasyDMARC rows for one key would be the same ambiguity the
    // other way. The first wins and the second falls into `extra`,
    // where a person can see both.
    if (!domainsByKey.has(key)) domainsByKey.set(key, domain);
  }

  const claimed = new Set();

  const rows = assets.map((asset) => {
    const key = normaliseDomain(asset.name);
    const siblings = key === '' ? [] : (assetsByKey.get(key) ?? []);
    const ambiguous = siblings.length > 1;
    const found = (!ambiguous && key !== '') ? (domainsByKey.get(key) ?? null) : null;
    if (found) claimed.add(key);

    return {
      assetId: asset.id,
      name: asset.name,
      key: key === '' ? null : key,
      status: asset.status ?? null,
      // Named rather than silently skipped. An asset whose name is not
      // a domain name cannot be looked up, and that is a thing to fix
      // in the name rather than a thing to hide.
      notADomainName: key === '',
      ambiguous,
      ambiguousWith: ambiguous ? siblings.filter((s) => s.id !== asset.id).map((s) => s.name) : [],
      easydmarc: found
        ? { ...found, policyWord: policyWord(found.policy) }
        : null,
    };
  });

  // What EasyDMARC watches and nobody here has written down. The point
  // of the whole exercise.
  const extra = [];
  for (const [key, domain] of domainsByKey) {
    if (claimed.has(key)) continue;
    extra.push({ ...domain, key, policyWord: policyWord(domain.policy) });
  }
  // The ones that send first, then the ones at the weakest policy,
  // because an undocumented sending domain at p=none is the row
  // somebody should look at first.
  const rank = { missing: 0, invalid: 1, none: 2, quarantine: 3, reject: 4 };
  extra.sort((a, b) => (Number(b.type === 'sending') - Number(a.type === 'sending'))
    || ((rank[a.policy] ?? 9) - (rank[b.policy] ?? 9))
    || String(a.domain).localeCompare(String(b.domain)));

  return {
    rows,
    extra,
    counts: {
      documented: assets.length,
      watched: domainsByKey.size,
      matched: rows.filter((r) => r.easydmarc).length,
      // Documented here, and EasyDMARC has never heard of it. Either a
      // domain nobody put into EasyDMARC, or one that is no longer
      // theirs. Both are worth seeing.
      unwatched: rows.filter((r) => !r.easydmarc && !r.ambiguous && !r.notADomainName).length,
      ambiguous: rows.filter((r) => r.ambiguous).length,
      notADomainName: rows.filter((r) => r.notADomainName).length,
      undocumented: extra.length,
    },
  };
}
