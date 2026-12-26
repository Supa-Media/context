import test from "node:test";
import assert from 'node:assert/strict';
import { botCheckAnswer } from '../src/orient/botCheck.js';
import { cardRead } from './cardRead.mjs';

test('without the flag the card read waits for binding', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const seen = [];
  const store = { actor: { name: '@nora' }, treeFacts: cardRead(), objectBots: { check: async () => ({ items: [] }) } };
  const read = store.treeFacts;
  store.treeFacts = async (request) => { seen.push(request.ask); return await read(request); };
  const pending = botCheckAnswer(store, 'Forge', null, Date.now(), async () => { await gate; return [{ bot: 'forge', name: 'Forge' }]; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(seen, []);
  release();
  await pending;
  assert.deepEqual(seen, ['botCard']);
});

test('an unbound caller reads neither a card nor the inbox', async () => {
  const seen = [];
  const store = { actor: { name: '@nora' }, treeFacts: async ({ ask }) => { seen.push(ask); return { served: false }; }, objectBots: { check: async () => { seen.push('inbox'); } } };
  await botCheckAnswer(store, 'Forge', null, Date.now(), async () => []);
  assert.deepEqual(seen, []);
});
