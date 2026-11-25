// The machines Huntress knows about, against the assets we have
// documented. Pure, so no network.
//
// Field names are from the published Huntress OpenAPI document, read
// 25/11/2026. The one that carries the weight is edr_version, which
// Huntress documents as null when EDR is not installed: an agent can
// be present on a machine EDR does not protect.

import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  QUIET_AFTER_DAYS,
  agentFrom,
  daysSince,
  groupByOrganisation,
  matchAgents,
  normaliseHost,
  quietFor,
  summarise,
} from '../src/domain/huntressAgents.js';

const NOW = new Date('2026-11-25T12:00:00Z');

function raw(overrides = {}) {
  return {
    id: 1,
    organization_id: 7,
    hostname: 'QSM-SRV1',
    serial_number: 'ABC123',
    platform: 'windows',
    os: 'Windows Server 2022',
    edr_version: '0.14.3',
    defender_status: 'Enabled',
    firewall_status: 'Enabled',
    tamper_protection_configured: true,
    tamper_protection_actual: true,
    last_callback_at: '2026-11-25T06:00:00Z',
    ...overrides,
  };
}

describe('agentFrom', () => {
  it('reads a null edr_version as EDR not installed', () => {
    assert.equal(agentFrom(raw()).edrInstalled, true);
    assert.equal(agentFrom(raw({ edr_version: null })).edrInstalled, false);
    assert.equal(agentFrom(raw({ edr_version: null })).edrVersion, null);
  });

  it('keeps the fields that say whether it is actually protected', () => {
    const a = agentFrom(raw());
    assert.equal(a.defenderStatus, 'Enabled');
    assert.equal(a.firewallStatus, 'Enabled');
    assert.equal(a.tamperConfigured, true);
    assert.equal(a.tamperActual, true);
  });

  it('reads an absent boolean as null, not false', () => {
    // Huntress documents tamper protection as null where the agent
    // does not support it, which is not the same as switched off.
    const a = agentFrom(raw({ tamper_protection_configured: null, tamper_protection_actual: undefined }));
    assert.equal(a.tamperConfigured, null);
    assert.equal(a.tamperActual, null);
  });
});

describe('quiet', () => {
  it('counts the days since it last called home', () => {
    assert.equal(daysSince('2026-11-18T12:00:00Z', NOW), 7);
    assert.equal(daysSince(null, NOW), null);
    assert.equal(daysSince('rubbish', NOW), null);
  });

  it('is quiet at the threshold and not before it', () => {
    const at = agentFrom(raw({ last_callback_at: '2026-11-18T12:00:00Z' }));
    const before = agentFrom(raw({ last_callback_at: '2026-11-19T12:00:00Z' }));
    assert.equal(quietFor(at, NOW).quiet, true, `${QUIET_AFTER_DAYS} days is quiet`);
    assert.equal(quietFor(before, NOW).quiet, false);
  });

  it('never heard from is not the same as quiet', () => {
    const never = agentFrom(raw({ last_callback_at: null }));
    assert.equal(quietFor(never, NOW).unknown, true);
    assert.equal(quietFor(never, NOW).quiet, false, 'nobody said, so it is not a finding about the machine');
  });
});

describe('summarise', () => {
  const agents = [
    agentFrom(raw({ hostname: 'a', edr_version: '1' })),
    agentFrom(raw({ hostname: 'b', edr_version: null })),
    agentFrom(raw({ hostname: 'c', last_callback_at: '2026-10-01T00:00:00Z' })),
    agentFrom(raw({ hostname: 'd', tamper_protection_configured: true, tamper_protection_actual: false })),
    agentFrom(raw({ hostname: 'e', last_callback_at: null })),
  ];

  it('counts present but not protected apart from everything else', () => {
    const s = summarise(agents, NOW);
    assert.equal(s.total, 5);
    assert.equal(s.withEdr, 4);
    assert.equal(s.withoutEdr, 1);
  });

  it('counts quiet, and keeps never heard from out of it', () => {
    const s = summarise(agents, NOW);
    assert.equal(s.quiet, 1);
    assert.equal(s.neverHeardFrom, 1);
  });

  it('counts tamper protection asked for and not reported back', () => {
    assert.equal(summarise(agents, NOW).tamperMismatch, 1);
  });

  it('does not count an agent that cannot do tamper protection', () => {
    const cannot = [agentFrom(raw({ tamper_protection_configured: null, tamper_protection_actual: null }))];
    assert.equal(summarise(cannot, NOW).tamperMismatch, 0);
  });
});

test('one sweep splits by organisation', () => {
  const byOrg = groupByOrganisation([
    raw({ organization_id: 7, hostname: 'a' }),
    raw({ organization_id: 8, hostname: 'b' }),
    raw({ organization_id: 7, hostname: 'c' }),
  ]);
  assert.equal(byOrg.size, 2);
  assert.equal(byOrg.get('7').length, 2);
});

describe('normaliseHost', () => {
  it('ignores case and the domain suffix', () => {
    assert.equal(normaliseHost('QSM-SRV1.qsm.local'), 'qsm-srv1');
    assert.equal(normaliseHost('qsm-srv1'), 'qsm-srv1');
  });

  it('is empty for nothing, and empty never matches', () => {
    assert.equal(normaliseHost(''), '');
    assert.equal(normaliseHost(null), '');
  });
});

describe('matchAgents', () => {
  const assets = [
    { id: 'a1', name: 'QSM-SRV1', status: 'active' },
    { id: 'a2', name: 'QSM-PC9', status: 'active' },
    { id: 'a3', name: 'Reception printer', status: 'active' },
  ];

  it('puts the machine against the asset it is', () => {
    const r = matchAgents({
      assets,
      agents: [agentFrom(raw({ hostname: 'qsm-srv1.qsm.local' }))],
    }, NOW);
    assert.equal(r.rows[0].agent.hostname, 'qsm-srv1.qsm.local');
    assert.equal(r.counts.matched, 1);
  });

  it('counts an asset with no agent, without calling it unprotected', () => {
    const r = matchAgents({ assets, agents: [] }, NOW);
    assert.equal(r.counts.noAgent, 3);
    assert.equal(r.counts.matched, 0);
    // A printer has no agent and never will. The count is a list to
    // look down, not an accusation.
    assert.equal(r.rows[2].agent, null);
  });

  it('attaches to neither when two assets share a hostname', () => {
    const twins = [...assets, { id: 'a4', name: 'qsm-srv1.other.local' }];
    const r = matchAgents({ twins: null, assets: twins, agents: [agentFrom(raw())] }, NOW);
    assert.equal(r.rows[0].agent, null);
    assert.equal(r.rows[3].agent, null);
    assert.equal(r.rows[0].ambiguous, true);
    assert.equal(r.counts.ambiguous, 2);
  });

  it('attaches to neither when two agents share a hostname', () => {
    const r = matchAgents({
      assets,
      agents: [agentFrom(raw({ id: 1 })), agentFrom(raw({ id: 2 }))],
    }, NOW);
    assert.equal(r.rows[0].agent, null);
    assert.equal(r.rows[0].ambiguous, true);
  });

  it('lists machines Huntress protects that nobody has documented', () => {
    const r = matchAgents({
      assets,
      agents: [agentFrom(raw({ hostname: 'QSM-SRV1' })), agentFrom(raw({ hostname: 'GHOST-01' }))],
    }, NOW);
    assert.deepEqual(r.extra.map((a) => a.hostname), ['GHOST-01']);
    assert.equal(r.counts.undocumented, 1);
  });

  it('puts the undocumented machines without EDR at the top', () => {
    const r = matchAgents({
      assets: [],
      agents: [
        agentFrom(raw({ hostname: 'fine', edr_version: '1' })),
        agentFrom(raw({ hostname: 'quiet', edr_version: '1', last_callback_at: '2026-01-01T00:00:00Z' })),
        agentFrom(raw({ hostname: 'bare', edr_version: null })),
      ],
    }, NOW);
    assert.deepEqual(r.extra.map((a) => a.hostname), ['bare', 'quiet', 'fine']);
  });

  it('carries how quiet a matched machine is', () => {
    const r = matchAgents({
      assets,
      agents: [agentFrom(raw({ hostname: 'QSM-SRV1', last_callback_at: '2026-11-01T12:00:00Z' }))],
    }, NOW);
    assert.equal(r.rows[0].agent.quiet, true);
    assert.equal(r.rows[0].agent.days, 24);
  });

  it('survives an empty call', () => {
    const r = matchAgents();
    assert.deepEqual(r.rows, []);
    assert.deepEqual(r.extra, []);
    assert.equal(r.counts.agents, 0);
  });
});
