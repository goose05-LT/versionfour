// Search across everything a person is entitled to see.
//
// Thin. The one rule worth stating: a search is a read of client data, so it
// goes in the audit log with what was searched for and how much came back.
// In a documentation platform the interesting event is somebody looking, and
// a search is the broadest kind of looking there is.

import express from 'express';

import * as searchStore from '../stores/searchStore.js';
import { requireAuth } from '../auth/guards.js';
import { Actions } from '../audit/auditService.js';
// A site address is stored as jsonb. One formatter, the one the import
// already uses, rather than a second that puts the comma somewhere else.
import { formatAddress } from '../domain/siteImport.js';

const router = express.Router();

router.use(requireAuth);

const MIN_TERM = 2;

router.get('/', async (req, res, next) => {
  try {
    const term = String(req.query.q ?? '').trim();
    if (term.length < MIN_TERM) {
      // Not an error. Asking for everything is not a search, and saying so
      // beats returning the first eight of each table.
      return res.json({
        term, tooShort: true, results: null, counts: { total: 0 },
      });
    }

    const found = await searchStore.search(req.user.tenantId, term);
    const results = {
      ...found,
      sites: found.sites.map((site) => ({ ...site, address: formatAddress(site.address) })),
    };
    const counts = {
      clients: results.clients.length,
      sites: results.sites.length,
      assets: results.assets.length,
      documents: results.documents.length,
      networks: results.networks.length,
    };
    counts.total = Object.values(counts).reduce((a, b) => a + b, 0);

    await req.audit({
      action: Actions.SEARCH_RUN, outcome: 'ok',
      detail: { term, ...counts },
    });

    return res.json({
      term,
      tooShort: false,
      results,
      counts,
      // Each list is capped, so a full one means there are probably more.
      // Saying so is better than letting somebody believe they saw it all.
      capped: Object.entries(counts)
        .filter(([key, n]) => key !== 'total' && n >= 8)
        .map(([key]) => key),
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
