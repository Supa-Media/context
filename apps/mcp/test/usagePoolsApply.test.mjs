import test from 'node:test';
import assert from 'node:assert/strict';
import { applyUsageSwitch } from '../src/usagePools/apply.js';

const args = () => ({ enabled: true, killed: false, automatic: false, pool: { companyOwned: true, enabled: true, allowedBots: ['b'], provider: 'claude', accountId: 'a' }, target: { botId: 'b', model: 'm', accountId: 'a' } });

test('probes the exact candidate before switching', async () => {
  const events = [];
  const result = await applyUsageSwitch({ ...args(), probe: async (x) => { events.push(['probe', x]); return true; }, switchTo: async (x) => events.push(['switch', x]) });
  assert.deepEqual(result, { applied: true });
  assert.equal(events[0][0], 'probe');
  assert.equal(events[1][0], 'switch');
  assert.strictEqual(events[0][1], events[1][1]);
  assert.ok(Object.isFrozen(events[0][1]));
});

test('failed probes and exceptions cannot switch', async () => {
  for (const probe of [async () => false, async () => { throw Error('offline'); }, async () => ({ ok: true })]) {
    let switches = 0;
    assert.deepEqual(await applyUsageSwitch({ ...args(), probe, switchTo: async () => switches++ }), { applied: false, reason: 'probe failed' });
    assert.equal(switches, 0);
  }
});

test('defaults off, kill switch, personal accounts and automatic paid pools fail closed', async () => {
  const base = args();
  const variants = [{ ...base, enabled: undefined }, { ...base, killed: true }, { ...base, killed: undefined }, { ...base, pool: { ...base.pool, personal: true } }, { ...base, automatic: true }, { ...base, target: { ...base.target, botId: 'other' } }, { ...base, target: { ...base.target, accountId: 'other' } }];
  for (const variant of variants) {
    let calls = 0;
    const result = await applyUsageSwitch({ ...variant, probe: async () => { calls++; return true; }, switchTo: async () => calls++ });
    assert.equal(result.applied, false);
    assert.equal(calls, 0);
  }
});

test('allows automatic operation only for an explicitly eligible Antigravity pool', async () => {
  const base = args();
  const result = await applyUsageSwitch({ ...base, automatic: true, pool: { ...base.pool, provider: 'antigravity' }, probe: async () => true, switchTo: async () => {} });
  assert.equal(result.applied, true);
});
