import test from 'node:test';
import assert from 'node:assert/strict';
import { planUsage } from '../src/usagePools/planner.js';

const now = Date.parse('2026-12-26T08:00:00Z');
const window = (leftPercent, pointsPerHour = 1) => ({ reading: { leftPercent, at: '2026-12-26T08:00:00Z', source: 'measured', resetAt: '2026-12-26T18:00:00Z' }, pointsPerHour, rateSource: 'measured', rateAt: '2026-12-26T08:00:00Z', resetAt: '2026-12-26T18:00:00Z' });
const pool = (id, extra = {}) => ({ id, companyOwned: true, enabled: true, allowedBots: ['builder', 'b'], windows: [window(50)], ...extra });
const rating = (poolId, rank = 1) => ({ poolId, rank, model: 'model', allowed: true });

test('excludes personal, stale and explicitly disallowed pools', () => {
  const stale = window(50); stale.reading.at = '2026-12-24T00:00:00Z';
  const result = planUsage({ now, pools: [pool('personal', { personal: true }), pool('stale', { windows: [stale] }), pool('other-bot', { allowedBots: ['else'] }), pool('safe')], bots: [{ id: 'builder', ratings: [rating('personal'), rating('stale'), rating('other-bot'), rating('safe')] }] });
  assert.equal(result.recommendations[0].choice.poolId, 'safe');
  assert.equal(result.recommendations[0].requiresProbe, true);
  assert.equal(result.pools.find((p) => p.id === 'stale').usable, false);
});

test('avoids a pool predicted to run out before reset and retains unsure', () => {
  const result = planUsage({ now, pools: [pool('short', { windows: [window(1)] }), pool('long')], bots: [{ id: 'b', ratings: [rating('short', 0), { ...rating('long', 1), unsure: true }] }] });
  assert.equal(result.recommendations[0].choice.poolId, 'long');
  assert.equal(result.recommendations[0].choice.unsure, true);
  assert.equal(result.recommendations[0].alternatives[0].runsOutEarly, true);
});

test('never recommends without observations, a permitted rating or company ownership', () => {
  const result = planUsage({ now, pools: [pool('empty', { windows: [] }), pool('unknown', { companyOwned: undefined }), pool('denied')], bots: [{ id: 'b', ratings: [rating('empty'), rating('unknown'), { ...rating('denied'), allowed: false }] }] });
  assert.equal(result.recommendations[0].choice, null);
});

test('prefers viable free pools and rejects ambiguous or absent identities', () => {
  const pools = [pool('paid'), pool('free', { free: true })];
  const bots = [{ id: 'b', ratings: [rating('paid', 0), rating('free', 1)] }];
  assert.equal(planUsage({ now, pools, bots }).recommendations[0].choice.poolId, 'free');
  assert.throws(() => planUsage({ now, pools: [pool('same'), pool('same')], bots }), /duplicate pool id/);
  assert.equal(planUsage({ now, pools, bots: [{ ratings: [rating('free')] }] }).recommendations[0].choice, null);
});

test('does not recommend a pool without explicit bot access', () => {
  const result = planUsage({ now, pools: [pool('unknown-access', { allowedBots: undefined })], bots: [{ id: 'b', ratings: [rating('unknown-access')] }] });
  assert.equal(result.recommendations[0].choice, null);
});


test('does not choose a pool projected empty since its last observation', () => {
  const oldWindow = window(1, 2);
  oldWindow.reading.at = '2026-12-26T07:00:00Z';
  const result = planUsage({ now, pools: [pool('exhausted', { windows: [oldWindow] }), pool('idle', { windows: [window(1, 0)] })], bots: [{ id: 'b', ratings: [rating('exhausted', 0), rating('idle', 1)] }] });
  assert.equal(result.pools.find((p) => p.id === 'exhausted').usable, false);
  assert.equal(result.recommendations[0].choice.poolId, 'idle');
  assert.deepEqual(result.recommendations[0].alternatives, []);
});
