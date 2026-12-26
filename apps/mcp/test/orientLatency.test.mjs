import test from "node:test";
import assert from 'node:assert/strict';
import { botCheckAnswer } from '../src/orient/botCheck.js';
import { bindBot } from '../src/mail/boundBot.js';
import { cardRead, noCard } from './cardRead.mjs';

test('flagged check overlaps only its own card read with binding and waits for authorization before inbox', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const seen = [];
  const store = {
    // Only the earlier card lookup overlaps the two; the card's answer needs the binding first (`mcp.orient-card-answer`).
    orientCardAnswerOff: true,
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
function requests({ held, grantId }) {
  const world = { bots: [{ bot: 'forge', name: 'Forge' }], fail: false, boundCalls: 0, inbox: 0 };
  const bound = async () => {
    world.boundCalls += 1;
    if (world.fail) throw new Error('busy');
    return { served: true, bots: world.bots };
  };
  const store = () => ({
    ...(held ? { orientHeldBinding: true } : {}),
    actor: { name: '@nora', workspaceId: 'ws-held', grantId },
    treeFacts: noCard,
    objectBots: { check: async () => { world.inbox += 1; return { items: [] }; } },
    objectReading: { client: { mail: { bound, bind: async () => ({ served: true, ok: true }) } }, home: 'object', scope: 'team', names: [], workspaceId: 'ws-held', userId: 'u1' },
  });
  return { world, store, checkIn: () => botCheckAnswer(store(), 'Forge', null, Date.now()) };
}

test('with the flag a second check-in on the same grant reuses the binding; without it each one asks', async () => {
  const on = requests({ held: true, grantId: 'held-reuse' });
  await on.checkIn();
  await on.checkIn();
  assert.equal(on.world.boundCalls, 1);
  assert.equal(on.world.inbox, 2, 'both check-ins still read the inbox');
  const off = requests({ held: false, grantId: 'held-off' });
  await off.checkIn();
  await off.checkIn();
  assert.equal(off.world.boundCalls, 2);
});

test('with the flag an unbound bot stops reading the inbox once the minute is over', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { world, checkIn } = requests({ held: true, grantId: 'held-expiry' });
  await checkIn();
  world.bots = [];
  t.mock.timers.tick(59_999);
  await checkIn();
  assert.equal(world.inbox, 2, 'the kept binding is used inside the minute');
  t.mock.timers.tick(1);
  await checkIn();
  assert.equal(world.inbox, 2, 'the change shows after 60 seconds');
  assert.equal(world.boundCalls, 2);
});

test('with the flag a failed binding read is not kept against the next check-in', async () => {
  const { world, checkIn } = requests({ held: true, grantId: 'held-failure' });
  world.fail = true;
  await checkIn();
  assert.equal(world.inbox, 0);
  world.fail = false;
  await checkIn();
  assert.equal(world.inbox, 1);
});

test('binding a bot drops what was kept for its login', async () => {
  const { world, store, checkIn } = requests({ held: true, grantId: 'held-bind' });
  world.bots = [{ bot: 'other', name: 'Other' }];
  await checkIn();
  assert.equal(world.inbox, 0);
  world.bots = [{ bot: 'other', name: 'Other' }, { bot: 'forge', name: 'Forge' }];
  assert.equal((await bindBot(store(), { bot: 'forge', name: 'Forge' })).ok, true);
  await checkIn();
  assert.equal(world.inbox, 1);
});
