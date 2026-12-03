// Which clients a person is allowed to see.
//
// Glyn, 03/12/2026: "grant access to all clients, grant access to all
// clients except XYZ or Only XYZ clients. So, if you add a new client
// and someone is set to only xyz they will not be able to see that
// client. But if someone is allow all except xyz they will see the new
// client."
//
// That last sentence is the whole reason there are two list modes
// rather than one, and it is the thing these tests exist to hold down,
// because it is invisible on the day the setting is made and only
// shows up months later when an import runs.
//
// The other half is direction. Every reading of a broken or unexpected
// setting has to fail closed: a mode nobody meant must not become
// "sees everything", and an empty "only" list must not quietly read as
// "all". Access control that fails open is not access control.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  MODES,
  canSee,
  describe as describeAccess,
  normalise,
  problems,
  seesEverything,
  seesNothing,
  visibleRows,
} from '../src/domain/entitlement.js';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const NEW = '33333333-3333-3333-3333-333333333333';

describe('the three modes', () => {
  it('all sees every client', () => {
    assert.equal(canSee({ mode: 'all', clientIds: [] }, A), true);
    assert.equal(canSee({ mode: 'all', clientIds: [] }, B), true);
  });

  it('only sees the named ones', () => {
    const access = { mode: 'only', clientIds: [A] };
    assert.equal(canSee(access, A), true);
    assert.equal(canSee(access, B), false);
  });

  it('except sees everything but the named ones', () => {
    const access = { mode: 'except', clientIds: [A] };
    assert.equal(canSee(access, A), false);
    assert.equal(canSee(access, B), true);
  });

  it('lists exactly three modes', () => {
    assert.deepEqual([...MODES], ['all', 'except', 'only']);
  });
});

// The reason both list modes exist.
describe('a client that did not exist when the setting was made', () => {
  it('is seen on all', () => {
    assert.equal(canSee({ mode: 'all', clientIds: [] }, NEW), true);
  });

  it('is seen on except, because it was not one of the exceptions', () => {
    assert.equal(canSee({ mode: 'except', clientIds: [A, B] }, NEW), true);
  });

  it('is NOT seen on only, because nobody put it on the list', () => {
    assert.equal(canSee({ mode: 'only', clientIds: [A, B] }, NEW), false);
  });
});

describe('reading a setting that is not what anybody meant', () => {
  it('falls back to all for a mode nobody recognises', () => {
    // 'all' is the behaviour every account had before this existed, so
    // an unreadable setting behaves like the system did yesterday
    // rather than locking somebody out mid shift.
    assert.equal(normalise({ mode: 'everything', clientIds: [A] }).mode, 'all');
  });

  it('drops the list on all, so flipping the mode cannot revive it', () => {
    assert.deepEqual(normalise({ mode: 'all', clientIds: [A, B] }).clientIds, []);
  });

  it('never sees a client with no id', () => {
    assert.equal(canSee({ mode: 'all', clientIds: [] }, null), false);
    assert.equal(canSee({ mode: 'all', clientIds: [] }, undefined), false);
    assert.equal(canSee({ mode: 'except', clientIds: [] }, ''), false);
  });

  it('ignores rubbish in the list rather than matching it', () => {
    const access = normalise({ mode: 'only', clientIds: [A, null, 42, '', A] });
    assert.deepEqual(access.clientIds, [A]);
  });

  it('survives being handed nothing at all', () => {
    assert.equal(normalise(null).mode, 'all');
    assert.equal(normalise(undefined).mode, 'all');
    assert.equal(canSee(undefined, A), true);
  });
});

describe('only with nothing named', () => {
  it('sees no clients, and is not read as all', () => {
    const access = { mode: 'only', clientIds: [] };
    assert.equal(canSee(access, A), false);
    assert.equal(seesNothing(access), true);
    assert.equal(seesEverything(access), false);
  });
});

describe('seesEverything, which is what lets a caller skip the work', () => {
  it('is true on all', () => {
    assert.equal(seesEverything({ mode: 'all', clientIds: [] }), true);
  });

  it('is true on except with no exceptions', () => {
    assert.equal(seesEverything({ mode: 'except', clientIds: [] }), true);
  });

  it('is false the moment there is one exception', () => {
    assert.equal(seesEverything({ mode: 'except', clientIds: [A] }), false);
  });

  it('is false on only, even with every client named', () => {
    // Because "every client" named today is not every client tomorrow,
    // and that difference is the point of the mode.
    assert.equal(seesEverything({ mode: 'only', clientIds: [A, B] }), false);
  });
});

describe('filtering rows that each carry a client', () => {
  const rows = [{ clientId: A, n: 1 }, { clientId: B, n: 2 }, { clientId: NEW, n: 3 }];

  it('keeps everything on all', () => {
    assert.equal(visibleRows({ mode: 'all', clientIds: [] }, rows).length, 3);
  });

  it('keeps only the named ones', () => {
    const kept = visibleRows({ mode: 'only', clientIds: [B] }, rows);
    assert.deepEqual(kept.map((r) => r.n), [2]);
  });

  it('drops the named ones on except', () => {
    const kept = visibleRows({ mode: 'except', clientIds: [B] }, rows);
    assert.deepEqual(kept.map((r) => r.n), [1, 3]);
  });

  it('takes the client from wherever the row keeps it', () => {
    const kept = visibleRows({ mode: 'only', clientIds: [A] },
      [{ id: A }, { id: B }], (row) => row.id);
    assert.deepEqual(kept.map((r) => r.id), [A]);
  });

  it('drops a row with no client rather than keeping it', () => {
    const kept = visibleRows({ mode: 'only', clientIds: [A] }, [{ clientId: null }]);
    assert.deepEqual(kept, []);
  });
});

describe('what an administrator is about to save', () => {
  it('refuses a mode that is not one of the three', () => {
    assert.deepEqual(problems({ mode: 'some', clientIds: [] }),
      ['mode must be all, except or only']);
  });

  it('accepts the three', () => {
    for (const mode of MODES) {
      assert.deepEqual(problems({ mode, clientIds: [A] }, { known: new Set([A]) }), []);
    }
  });

  it('refuses a client nobody has', () => {
    const found = problems({ mode: 'only', clientIds: [A, NEW] }, { known: new Set([A]) });
    assert.deepEqual(found, ['that is not a client']);
  });

  it('refuses a list that is not a list', () => {
    assert.ok(problems({ mode: 'only', clientIds: 'all of them' }).length > 0);
  });

  it('refuses an absurd number of them', () => {
    const many = Array.from({ length: 2001 }, (_, i) => `id-${i}`);
    assert.ok(problems({ mode: 'only', clientIds: many }).includes('too many clients at once'));
  });
});

describe('the sentence a screen shows', () => {
  it('says new clients are included on all', () => {
    assert.match(describeAccess({ mode: 'all', clientIds: [] }), /including new ones/);
  });

  it('says new clients are included on except', () => {
    assert.match(describeAccess({ mode: 'except', clientIds: [A, B] }),
      /except 2, and new clients are included/);
  });

  it('says new clients are NOT added on only', () => {
    assert.match(describeAccess({ mode: 'only', clientIds: [A, B] }),
      /2 clients only, and new clients are not added/);
  });

  it('says plainly that only with nothing named is nobody', () => {
    assert.equal(describeAccess({ mode: 'only', clientIds: [] }), 'No clients at all');
  });

  it('says except with nothing named is everybody, and says why', () => {
    assert.match(describeAccess({ mode: 'except', clientIds: [] }), /no exceptions set/);
  });

  it('counts one client as a client', () => {
    assert.match(describeAccess({ mode: 'only', clientIds: [A] }), /^1 client only/);
  });
});
