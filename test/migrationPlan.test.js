import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  parseMigrationName,
  planMigrations,
  refusalReason,
} from '../src/domain/migrationPlan.js';

const file = (filename, checksum) => ({ filename, checksum });

describe('parseMigrationName', () => {
  it('reads NNN_name.sql', () => {
    assert.deepEqual(parseMigrationName('001_foundation.sql'), {
      filename: '001_foundation.sql',
      version: 1,
    });
  });

  it('refuses anything else', () => {
    for (const bad of ['foundation.sql', '1_x.sql', '001-foundation.sql', '001_Foundation.sql', '001_foundation.txt']) {
      assert.equal(parseMigrationName(bad), null, bad);
    }
  });
});

describe('planMigrations', () => {
  it('finds nothing to do when everything is applied', () => {
    const files = [file('001_a.sql', 'aaa'), file('002_b.sql', 'bbb')];
    const plan = planMigrations(files, files);
    assert.deepEqual(plan.pending, []);
    assert.deepEqual(plan.changed, []);
    assert.equal(refusalReason(plan), null);
  });

  it('orders pending migrations by version, not by string', () => {
    const files = [file('010_j.sql', 'j'), file('002_b.sql', 'b'), file('001_a.sql', 'a')];
    const plan = planMigrations(files, []);
    assert.deepEqual(plan.pending.map((f) => f.filename), ['001_a.sql', '002_b.sql', '010_j.sql']);
  });

  it('refuses when an applied file changed on disk', () => {
    const plan = planMigrations([file('001_a.sql', 'edited')], [file('001_a.sql', 'original')]);
    assert.deepEqual(plan.changed.map((f) => f.filename), ['001_a.sql']);
    assert.match(refusalReason(plan), /append only/);
  });

  it('refuses a migration slotted in behind one that already ran', () => {
    const files = [file('001_a.sql', 'a'), file('002_sneaked_in.sql', 'b'), file('003_c.sql', 'c')];
    const applied = [file('001_a.sql', 'a'), file('003_c.sql', 'c')];
    const plan = planMigrations(files, applied);
    assert.deepEqual(plan.outOfOrder.map((f) => f.filename), ['002_sneaked_in.sql']);
    assert.match(refusalReason(plan), /out of order/);
  });

  it('refuses two files claiming the same version', () => {
    const plan = planMigrations([file('001_a.sql', 'a'), file('001_b.sql', 'b')], []);
    assert.match(refusalReason(plan), /share version 1/);
  });

  it('refuses a badly named file rather than skipping it quietly', () => {
    const plan = planMigrations([file('oops.sql', 'x')], []);
    assert.match(refusalReason(plan), /not named NNN_name\.sql/);
  });

  it('reports an applied migration with no file, without refusing', () => {
    // A code rollback is a legitimate way to get here.
    const plan = planMigrations([file('001_a.sql', 'a')], [
      file('001_a.sql', 'a'),
      file('002_gone.sql', 'b'),
    ]);
    assert.deepEqual(plan.unknown, ['002_gone.sql']);
    assert.equal(refusalReason(plan), null);
  });

  it('treats the first run as everything pending', () => {
    const files = [file('001_a.sql', 'a'), file('002_b.sql', 'b')];
    const plan = planMigrations(files, []);
    assert.equal(plan.pending.length, 2);
    assert.deepEqual(plan.outOfOrder, []);
    assert.equal(refusalReason(plan), null);
  });
});
