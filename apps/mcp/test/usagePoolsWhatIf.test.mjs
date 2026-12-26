import test from 'node:test';
import assert from 'node:assert/strict';
import { whatIfUsage } from '../src/usagePools/whatIf.js';

const now = Date.parse('2026-12-26T08:00:00Z');
const pool = () => ({ id: 'paid', companyOwned: true, enabled: true, allowedBots: ['b'], windows: [{
  reading: { leftPercent: 50, at: '2026-12-26T08:00:00Z', source: 'measured', resetAt: '2026-12-26T18:00:00Z' },
  pointsPerHour: 1, rateSource: 'measured', rateAt: '2026-12-26T08:00:00Z', resetAt: '2026-12-26T18:00:00Z',
}] });
const bots = [{ id: 'b', ratings: [{ poolId: 'paid', model: 'model', rank: 1, allowed: true }] }];

test('what-if previews a rate without changing the stored observation or input', () => {
  const pools = [pool()];
  const before = structuredClone(pools);
  const result = whatIfUsage({ pools, bots, now, changes: [{ poolId: 'paid', windowIndex: 0, pointsPerHour: 8 }] });
  assert.deepEqual(pools, before);
  assert.equal(result.baseline.pools[0].pace[0].runsOutEarly, false);
  assert.equal(result.scenario.pools[0].pace[0].runsOutEarly, true);
  assert.equal(result.scenario.pools[0].pace[0].source, 'inferred');
  assert.equal(result.scenario.recommendations[0].requiresProbe, true);
});

test('what-if rejects invalid, unknown and conflicting changes', () => {
  const input = { pools: [pool()], bots, now };
  assert.throws(() => whatIfUsage({ ...input, changes: [{ poolId: 'missing', windowIndex: 0, pointsPerHour: 1 }] }), /unknown pool window/);
  assert.throws(() => whatIfUsage({ ...input, changes: [{ poolId: 'paid', windowIndex: 0, pointsPerHour: -1 }] }), /invalid what-if change/);
  const change = { poolId: 'paid', windowIndex: 0, pointsPerHour: 1 };
  assert.throws(() => whatIfUsage({ ...input, changes: [change, change] }), /duplicate what-if change/);
});

test('what-if applies the new rate only after the preview time', () => {
  const p = pool();
  p.windows[0].reading.at = '2026-12-26T07:00:00Z';
  const result = whatIfUsage({ pools: [p], bots, now, changes: [{ poolId: 'paid', windowIndex: 0, pointsPerHour: 8 }] });
  assert.equal(result.scenario.pools[0].pace[0].hoursUntilEmpty, 49 / 8);
  assert.equal(p.windows[0].reading.leftPercent, 50);
});

test('what-if cannot invent a current rate or grant access to a personal pool', () => {
  const p = pool();
  p.windows[0].rateAt = '2026-12-24T07:00:00Z';
  assert.throws(() => whatIfUsage({ pools: [p], bots, now, changes: [{ poolId: 'paid', windowIndex: 0, pointsPerHour: 8 }] }), /current reading and rate/);
  const personal = pool();
  personal.personal = true;
  const result = whatIfUsage({ pools: [personal], bots, now, changes: [{ poolId: 'paid', windowIndex: 0, pointsPerHour: 8 }] });
  assert.equal(result.scenario.recommendations[0].choice, null);
});
