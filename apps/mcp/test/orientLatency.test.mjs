import test from "node:test";
import assert from 'node:assert/strict';
import { botCheckAnswer } from '../src/orient/botCheck.js';
import { bindBot, boundBotsHeld } from '../src/mail/boundBot.js';
import { cardRead, noCard } from './cardRead.mjs';

test('unbound caller never reads the inbox', async () => {
  let checked = false;
  const store = { actor: { name: '@nora' }, treeFacts: async () => ({ served: false }), objectBots: { check: async () => { checked = true; } } };
  await botCheckAnswer(store, 'Forge', null, Date.now(), async () => []);
  assert.equal(checked, false);
});

test('the card read waits for binding', async () => {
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

/** One bot's check-ins as separate requests on one grant: each has its own actor, and `world.bots` is what the object holds. */
function requests(grantId) {
  const world = { bots: [{ bot: 'forge', name: 'Forge' }], fail: false, boundCalls: 0, inbox: 0 };
  const bound = async () => {
    world.boundCalls += 1;
    if (world.fail) throw new Error('busy');
    return { served: true, bots: world.bots };
  };
  const store = () => ({
    actor: { name: '@nora', workspaceId: 'ws-held', grantId },
    treeFacts: noCard,
    objectBots: { check: async () => { world.inbox += 1; return { items: [] }; } },
    objectReading: { client: { mail: { bound, bind: async () => ({ served: true, ok: true }) } }, home: 'object', scope: 'team', names: [], workspaceId: 'ws-held', userId: 'u1' },
  });
  return { world, store, checkIn: () => botCheckAnswer(store(), 'Forge', null, Date.now()) };
}

test('each check-in reads the binding afresh, so a removed one stops at the next', async () => {
  const { world, checkIn } = requests('afresh');
  await checkIn();
  await checkIn();
  assert.deepEqual([world.boundCalls, world.inbox], [2, 2]);
  world.bots = [];
  await checkIn();
  assert.deepEqual([world.boundCalls, world.inbox], [3, 2]);
});

test('that holds while fetch still keeps the binding for its minute', async () => {
  const { world, store, checkIn } = requests('fetch-keeps');
  assert.equal((await boundBotsHeld(store())).length, 1);
  world.bots = [];
  await checkIn();
  assert.equal(world.inbox, 0);
  assert.equal((await boundBotsHeld(store())).length, 1);
});

test('a failed binding read is not kept against the next check-in', async () => {
  const { world, checkIn } = requests('failure');
  world.fail = true;
  await checkIn();
  assert.equal(world.inbox, 0);
  world.fail = false;
  await checkIn();
  assert.equal(world.inbox, 1);
});

test('binding a bot drops what fetch kept for its login', async () => {
  const { world, store } = requests('bind');
  world.bots = [{ bot: 'other', name: 'Other' }];
  assert.equal((await boundBotsHeld(store())).length, 1);
  world.bots = [{ bot: 'other', name: 'Other' }, { bot: 'forge', name: 'Forge' }];
  assert.equal((await bindBot(store(), { bot: 'forge', name: 'Forge' })).ok, true);
  assert.equal((await boundBotsHeld(store())).length, 2);
});
