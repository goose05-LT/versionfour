// Search across everything a person is entitled to see.
//
// Thin. The one rule worth stating: a search is a read of client data, so it
// goes in the audit log with what was searched for and how much came back.
// In a documentation platform the interesting event is somebody looking, and
// a search is the broadest kind of looking there is.

import express from 'express';

import * as searchStore from '../stores/searchStore.js';
import { requireAuth, signedIn } from '../auth/guards.js';
import { accessOf } from '../auth/entitlement.js';
import { Actions } from '../audit/auditService.js';
// A site address is stored as jsonb. One formatter, the one the import
// already uses, rather than a second that puts the comma somewhere else.
import { formatAddress } from '../domain/siteImport.js';

const router = express.Router();

router.use(requireAuth);

const MIN_TERM = 2;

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

    const perType = req.query.perType ? Number(req.query.perType) : undefined;
    const found = await searchStore.search(req.user.tenantId, term, {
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
