// What a site page shows, and the one question it keeps having to ask:
// is this record this site's, or is it the client's and nobody has said
// where it lives.
//
// Pure. No database, no network.
//
// Glyn, 26/11/2026: "network information etc should be filtered to that
// site if it is site only internet. Or if you are at the top level you
// will see both site internet connections etc."
//
// So the client page keeps showing everything, and a site page shows
// that site's. The part worth being careful about is the third pile: a
// record with no site on it. It is not this site's, and it is not
// nothing. Absent is not empty, so it is shown and labelled rather than
// claimed or hidden.

// What we know about a site's address, which is four states and not
// two. A site Halo listed but whose detail was never fetched has no
// address because nobody asked, which is a different fact from a site
// that genuinely has none on file.
//
// The fourth arrived with hand-written sites on 08/12/2026. A site
// nobody imported was never going to have its detail fetched, so the
// Halo sentence would have been not just unhelpful but untrue.
export function addressState(site = {}) {
  const lines = site.address?.lines;
  const hasAny = Array.isArray(lines)
    && lines.some((line) => typeof line === 'string' && line.trim() !== '');
  if (hasAny) return 'recorded';
  if (site.source === 'hand') return 'notTyped';
  if (!site.detailFetchedAt) return 'notFetched';
  return 'none';
}

export const ADDRESS_SENTENCE = Object.freeze({
  recorded: null,
  none: 'Halo has no address for this site.',
  notFetched: 'The address has never been fetched from Halo, so this is what we have not pulled rather than what is not there.',
  notTyped: 'This site was written down here rather than imported, and nobody has typed an address for it. That is a gap in our documentation, not a site without an address.',
});

// Split anything that carries an optional site_id into what belongs to
// this site and what belongs to the client with no site named.
//
// `elsewhere` is counted but not returned as rows: a site page saying
// "four more are filed to other sites" is useful, and listing another
// site's networks on this one is the kind of helpful that gets somebody
// reading the wrong subnet at 2am.
export function splitBySite(rows = [], siteId = null) {
  const atSite = [];
  const unfiled = [];
  let elsewhere = 0;

  for (const row of rows) {
    const rowSite = row?.siteId ?? null;
    if (rowSite === null) unfiled.push(row);
    else if (siteId && String(rowSite) === String(siteId)) atSite.push(row);
    else elsewhere += 1;
  }

  return { atSite, unfiled, elsewhere };
}

// The sentence that goes above the unfiled pile. Deliberately not "this
// site's": nobody has said that, and saying it here would be inventing
// something about a real client.
export function unfiledSentence(one, many, n) {
  return `${n} ${n === 1 ? one : many} ${n === 1 ? 'is' : 'are'} recorded for the client without a site. `
    + `${n === 1 ? 'It' : 'They'} may or may not be here.`;
}

// Is this site worth calling documented yet. Counted rather than scored,
// because a score hides which of the four is the nought.
export function completeness({ contacts = [], networks = [], documents = [], assets = [] } = {}) {
  return {
    contacts: contacts.length,
    networks: networks.length,
    documents: documents.length,
    assets: assets.length,
    empty: contacts.length === 0 && networks.length === 0
      && documents.length === 0 && assets.length === 0,
  };
}
