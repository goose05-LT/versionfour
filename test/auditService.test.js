import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { safeDetail, Actions } from '../src/audit/auditService.js';

describe('safeDetail', () => {
  it('keeps ordinary facts', () => {
    assert.deepEqual(safeDetail({ method: 'entra', enrolling: false, attempt: 2 }), {
      method: 'entra',
      enrolling: false,
      attempt: 2,
    });
  });

  it('redacts anything that smells like a secret', () => {
    const detail = safeDetail({
      password: 'hunter2',
      id_token: 'ey...',
      access_token: 'ey...',
      refresh_token: 'ey...',
      client_assertion: 'ey...',
      totpSecret: 'JBSWY3DP',
      code_verifier: 'abc',
    });
    for (const value of Object.values(detail)) {
      assert.equal(value, '[redacted]');
    }
  });

  it('redacts by substring and ignores case, so apiToken goes too', () => {
    assert.equal(safeDetail({ apiToken: 'abc' }).apiToken, '[redacted]');
    assert.equal(safeDetail({ NewPassword: 'abc' }).NewPassword, '[redacted]');
  });

  it('keeps a short list of plain values, because that is the answer', () => {
    // "Which top levels were imported" is the question the trail exists to
    // answer, and recording the length instead would fail it.
    assert.deepEqual(safeDetail({ topLevelIds: [482, 722] }).topLevelIds, [482, 722]);
    assert.deepEqual(safeDetail({ names: ['a', 'b'] }).names, ['a', 'b']);
  });

  it('records how many for a long list', () => {
    const many = Array.from({ length: 80 }, (_, i) => i);
    assert.equal(safeDetail({ ids: many }).ids, 80);
  });

  it('records how many, not what came back, for a vendor payload', () => {
    // Never a vendor response wholesale: these carry serial numbers, public
    // IPs, wifi keys and user names.
    assert.equal(safeDetail({ devices: [{ serial: 'ABC' }, { serial: 'DEF' }] }).devices, 2);
  });

  it('truncates a long string rather than storing an essay', () => {
    assert.equal(safeDetail({ reason: 'x'.repeat(900) }).reason.length, 500);
  });

  it('drops null and undefined rather than recording absent as a value', () => {
    assert.deepEqual(safeDetail({ a: null, b: undefined, c: 1 }), { c: 1 });
  });

  it('recurses into a nested object', () => {
    assert.deepEqual(safeDetail({ filters: { action: 'auth.signin.ok', token: 'x' } }), {
      filters: { action: 'auth.signin.ok', token: '[redacted]' },
    });
  });

  it('survives rubbish', () => {
    assert.deepEqual(safeDetail(null), {});
    assert.deepEqual(safeDetail('a string'), {});
    assert.deepEqual(safeDetail(undefined), {});
  });
});

describe('Actions', () => {
  it('names a refusal distinctly from a success, because both get recorded', () => {
    assert.notEqual(Actions.SIGNIN_OK, Actions.SIGNIN_DENIED);
    assert.ok(Actions.SIGNIN_DENIED.startsWith('auth.signin.'));
  });

  it('has an action for reading the audit log itself', () => {
    assert.equal(Actions.AUDIT_READ, 'audit.read');
  });
});
