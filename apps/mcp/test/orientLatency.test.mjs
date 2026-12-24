import test from "node:test";
import assert from 'node:assert/strict';
import { botCheckAnswer } from '../src/orient/botCheck.js';
import { bindBot, boundBotsHeld } from '../src/mail/boundBot.js';

test('the card read waits for the binding', async () => {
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

test('an unbound caller reads neither a card nor the inbox', async () => {
  const seen = [];
  const store = { actor: { name: '@nora' }, treeFacts: async ({ ask }) => { seen.push(ask); return { served: false }; }, objectBots: { check: async () => { seen.push('inbox'); } } };
  await botCheckAnswer(store, 'Forge', null, Date.now(), async () => []);
  assert.deepEqual(seen, []);
});

/** One bot's check-ins as separate requests on one grant: each has its own actor, and `world.bots` is what the object holds. */
function requests(grantId) {
  const world = { bots: [{ bot: 'forge', name: 'Forge' }], fail: false, inbox: 0 };
  const bound = async () => {
    if (world.fail) throw new Error('busy');
    return { served: true, bots: world.bots };
  };
  const store = () => ({
    actor: { name: '@nora', workspaceId: 'ws-afresh', grantId },
    treeFacts: async () => ({ served: false }),
    objectBots: { check: async () => { world.inbox += 1; return { items: [] }; } },
    objectReading: { client: { mail: { bound, bind: async () => ({ served: true, ok: true }) } }, home: 'object', scope: 'team', names: [], workspaceId: 'ws-afresh', userId: 'u1' },
  });
  return { world, store, checkIn: () => botCheckAnswer(store(), 'Forge', null, Date.now()) };
}

test('a removed binding stops at the next check-in, though fetch still keeps it', async () => {
  const { world, store, checkIn } = requests('removed');
  await checkIn();
  assert.equal(world.inbox, 1);
  assert.equal((await boundBotsHeld(store())).length, 1);
  world.bots = [];
  assert.equal((await boundBotsHeld(store())).length, 1, 'fetch keeps it for a minute');
  await checkIn();
  assert.equal(world.inbox, 1, 'the check-in does not');
});

test('a failed binding read is not kept against the next check-in', async () => {
  const { world, checkIn } = requests('failed');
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
