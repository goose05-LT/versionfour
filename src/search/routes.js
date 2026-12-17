// Search across everything a person is entitled to see.
//
// Thin. The one rule worth stating: a search is a read of client data, so it
// goes in the audit log with what was searched for and how much came back.
// In a documentation platform the interesting event is somebody looking, and
// a search is the broadest kind of looking there is.

import express from 'express';

import * as searchStore from '../stores/searchStore.js';
import { requireAuth, signedIn, holds } from '../auth/guards.js';
import { accessOf } from '../auth/entitlement.js';
import { Actions } from '../audit/auditService.js';
// A site address is stored as jsonb. One formatter, the one the import
// already uses, rather than a second that puts the comma somewhere else.
import { formatAddress } from '../domain/siteImport.js';

const router = express.Router();

router.use(requireAuth);

const MIN_TERM = 2;

// One searchable table, one permission. Not derived from the type name,
// because the names are plural and the areas are not always the same
// word, and a mapping that is nearly right here is a hole.
const SEARCH_PERMISSION = Object.freeze({
  clients: 'clients:view',
  sites: 'sites:view',
  assets: 'assets:view',
  documents: 'documents:view',
  networks: 'networks:view',
});

router.get('/', signedIn(), async (req, res, next) => {
  try {
    const term = String(req.query.q ?? '').trim();
    if (term.length < MIN_TERM) {
      // Not an error. Asking for everything is not a search, and saying so
      // beats returning the first few of each table.
      return res.json({
        term, tooShort: true, results: null, counts: { total: 0 }, found: { total: 0 },
      });
    }

    // Which tables this account may read at all. Entitlement narrows
    // which clients somebody sees; this narrows which kinds of record,
    // and without it one box reaches past every permission in the
    // product. A level holding plans and nothing else searched every
    // client's documents until 17/12/2026.
    const types = searchStore.TYPES.filter((type) => holds(req.user, SEARCH_PERMISSION[type]));
    if (types.length === 0) {
      // Nothing to search is not an error and not an empty result: it
      // is a different fact, and the screen says which.
      return res.status(404).json({ error: 'not found' });
    }

    const perType = req.query.perType ? Number(req.query.perType) : undefined;
    const found = await searchStore.search(req.user.tenantId, term, {
      types,
      perType,
      // Narrowed in the WHERE, not after the rows come back. The counts
      // this route then reports are counts of what this person may see,
      // so "48 found" is 48 for them and not 48 for somebody else.
      access: accessOf(req),
    });

    const results = {};
    const counts = {};
    const shown = {};
    for (const type of searchStore.TYPES) {
      const rows = type === 'sites'
        ? found.sites.rows.map((site) => ({ ...site, address: formatAddress(site.address) }))
        : found[type].rows;
      results[type] = rows;
      // How many there are, which is not how many came back. A screen that
      // cannot tell those apart tells the reader they have seen everything.
      counts[type] = found[type].total;
      shown[type] = rows.length;
    }
    counts.total = searchStore.TYPES.reduce((n, type) => n + counts[type], 0);
    shown.total = searchStore.TYPES.reduce((n, type) => n + shown[type], 0);

    await req.audit({
      action: Actions.SEARCH_RUN, outcome: 'ok',
      detail: { term, ...counts },
    });

    return res.json({
      term,
      tooShort: false,
      results,
      // counts is how many exist, shown is how many are in this response,
      // and the difference is what the screen has to say out loud.
      counts,
      shown,
      more: searchStore.TYPES.filter((type) => counts[type] > shown[type]),
      max: searchStore.MAX_PER_TYPE,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
