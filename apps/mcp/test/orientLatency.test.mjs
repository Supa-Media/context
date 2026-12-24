import test from "node:test";
import assert from 'node:assert/strict';
import { botCheckAnswer } from '../src/orient/botCheck.js';

test('flagged check overlaps only its own card read with binding and waits for authorization before inbox', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const seen = [];
  const store = {
    orientParallelBinding: true,
    actor: { name: '@nora' },
    treeFacts: async ({ ask }) => { seen.push(ask); return ask === 'jobs' ? { served: true, jobs: { areas: 'areas' }, roots: [] } : { served: true, props: [] }; },
    objectBots: { check: async () => { seen.push('inbox'); return { items: [] }; } },
  };
  const pending = botCheckAnswer(store, 'Forge', null, Date.now(), async () => { seen.push('bound'); await gate; return [{ bot: 'forge', name: 'Forge' }]; });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(seen.includes('props'), 'own card read begins before binding returns');
  assert.ok(!seen.includes('inbox'), 'inbox waits for the binding');
  release();
  await pending;
  assert.ok(seen.includes('inbox'));
});

test('unbound flagged caller never reads the inbox', async () => {
  let checked = false;
  const store = { orientParallelBinding: true, actor: { name: '@nora' }, treeFacts: async () => ({ served: false }), objectBots: { check: async () => { checked = true; } } };
  await botCheckAnswer(store, 'Forge', null, Date.now(), async () => []);
  assert.equal(checked, false);
});

test('without the flag the card read waits for binding', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const seen = [];
  const store = { actor: { name: '@nora' }, treeFacts: async ({ ask }) => { seen.push(ask); return { served: false }; }, objectBots: { check: async () => ({ items: [] }) } };
  const pending = botCheckAnswer(store, 'Forge', null, Date.now(), async () => { await gate; return [{ bot: 'forge', name: 'Forge' }]; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(seen, []);
  release();
  await pending;
  assert.ok(seen.includes('jobs'));
});

test('held binding is used only with its flag', async () => {
  const make = (flag) => ({ ...(flag ? { orientHeldBinding: true } : {}), actor: { name: '@nora', workspaceId: 'w', grantId: 'g' + Math.random() }, treeFacts: async () => ({ served: false }), objectBots: { check: async () => ({ items: [] }) } });
  const a = await botCheckAnswer(make(true), 'Forge', null, Date.now());
  const b = await botCheckAnswer(make(false), 'Forge', null, Date.now());
  assert.deepEqual(a, b);
});
