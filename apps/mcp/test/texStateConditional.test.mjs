import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolTexState } from '../src/tools/texState.js';

const key = '.context/agent/nudges.json';
const session = { workspaceKind: 'personal', role: 'owner' };
function store() {
  let item = null, n = 0;
  return {
    capabilities: { conditionalWrite: true, conditionalCreate: true },
    async get() { const saved = item; return saved && { etag: saved.etag, text: async () => saved.text }; },
    async put(_key, text, options) {
      const c = options?.onlyIf;
      if ((c?.absent && item) || (c?.etagMatches && c.etagMatches !== item?.etag)) return null;
      item = { text, etag: `v${++n}` }; return { etag: item.etag };
    },
  };
}
const call = (s, args) => toolTexState(s, args, session);
const data = async (s, args) => (await call(s, args)).structuredContent;
const read = s => data(s, { op: 'get', key, versioned: true });
const put = (s, value, ifVersion) => data(s, { op: 'put', key, value, ifVersion });
const legacyPut = (s, value) => data(s, { op: 'put', key, value });
test('conditional create and stale concurrent updates preserve the winning record', async () => {
  const s = store();
  assert.deepEqual(await read(s), { found: false, text: null, version: null });
  assert.deepEqual(await put(s, 'initial', null), { done: true });
  assert.deepEqual(await put(s, 'racing create', null), { done: false, conflict: true });
  const a = await read(s), b = await read(s);
  assert.deepEqual(await put(s, 'newer', a.version), { done: true });
  assert.deepEqual(await put(s, 'stale', b.version), { done: false, conflict: true });
  assert.equal((await read(s)).text, 'newer');
});
test('conditional writes fail closed if unsupported and are restricted to nudge state', async () => {
  const s = store(); s.capabilities.conditionalWrite = false;
  assert.equal((await call(s, { op: 'put', key, value: 'x', ifVersion: null })).isError, true);
  assert.equal((await call(s, { op: 'put', key: '.context/agent/memory-nudge.json', value: 'x', ifVersion: null })).isError, true);
  assert.equal((await call(s, { op: 'put', key, value: 'unsafe' })).isError, true);
  assert.equal((await call(s, { op: 'delete', key })).isError, true);
  assert.equal((await read(s)).found, false);
});
test('a legacy unconditional write is accepted but cannot erase newer shared state', async () => {
  const s = store();
  const current = {
    v: 1, firstAt: 100, texts: 2, days: ['2026-12-29'], has: { Calendar: 50 },
    offers: [
      { capability: 'Calendar', at: 50, outcome: 'declined', answeredAt: 80 },
      { capability: 'Claude', line: 'btw', at: 300, outcome: 'pending', via: 'own_text' },
    ],
    claude: { lastAt: 200, past: true, offeredAt: 300 },
    otherWriter: { revision: 7, pending: ['a'] },
  };
  assert.deepEqual(await put(s, JSON.stringify(current), null), { done: true });
  const before = (await read(s)).version;
  // What an older Tex build sends: no ifVersion, a stale read without the Claude state or the newer progress.
  const legacy = {
    v: 1, firstAt: 100, texts: 1, days: ['2026-12-28'], has: { Calendar: 60, 'Reading email': 70 },
    offers: [
      { capability: 'Calendar', at: 50, outcome: 'pending' },
      { capability: 'Reading email', at: 140, outcome: 'pending', seen: 1 },
    ],
  };
  assert.deepEqual(await legacyPut(s, JSON.stringify(legacy)), { done: true });
  const merged = JSON.parse((await read(s)).text);
  assert.deepEqual(merged.claude, current.claude, 'the Claude offer state survives the legacy write');
  assert.deepEqual(merged.otherWriter, current.otherWriter, 'fields owned by another writer survive');
  assert.equal(merged.texts, 2, 'the text count never goes backwards');
  assert.deepEqual(merged.days, ['2026-12-28', '2026-12-29'], 'days merge');
  assert.deepEqual(merged.has, { Calendar: 50, 'Reading email': 70 }, 'used capabilities merge, earliest kept');
  assert.deepEqual(merged.offers.map(o => [o.capability, o.outcome]), [['Calendar', 'declined'], ['Claude', 'pending'], ['Reading email', 'pending']]);
  assert.equal(merged.firstAt, 100);
  assert.notEqual((await read(s)).version, before, 'a legacy write moves the version');
  // A conditional writer that read the version before the legacy write now conflicts instead of erasing it.
  assert.deepEqual(await put(s, JSON.stringify({ ...current, claude: { offeredAt: 200 } }), before), { done: false, conflict: true });
});
test('a legacy write racing another writer retries its merge and keeps both updates', async () => {
  const base = store();
  await base.put(key, JSON.stringify({ v: 1, firstAt: 1, texts: 1, days: [], has: {}, offers: [], claude: { past: true } }), { onlyIf: { absent: true } });
  let injected = false;
  const racing = {
    capabilities: base.capabilities,
    async get() {
      const snapshot = await base.get();
      if (!injected) {
        injected = true;
        // Another writer lands between this legacy writer's read and its conditional merge write.
        await base.put(key, JSON.stringify({ v: 1, firstAt: 1, texts: 1, days: [], has: {}, offers: [], claude: { past: true, offeredAt: 400 }, otherWriter: { revision: 8 } }), { onlyIf: { etagMatches: snapshot.etag } });
      }
      return snapshot;
    },
    put: base.put,
  };
  const legacy = { v: 1, firstAt: 1, texts: 2, days: ['2026-12-30'], has: {}, offers: [] };
  assert.deepEqual(await data(racing, { op: 'put', key, value: JSON.stringify(legacy) }), { done: true });
  const merged = JSON.parse((await read(base)).text);
  assert.equal(merged.texts, 2);
  assert.deepEqual(merged.days, ['2026-12-30']);
  assert.deepEqual(merged.claude, { past: true, offeredAt: 400 });
  assert.deepEqual(merged.otherWriter, { revision: 8 });
});
test('a legacy write that is not a JSON object is refused and leaves the record untouched', async () => {
  const s = store();
  await put(s, JSON.stringify({ v: 1, firstAt: 1, texts: 1, days: [], has: {}, offers: [], claude: { offeredAt: 9 } }), null);
  const before = (await read(s)).text;
  for (const bad of ['not json', '[]', 'null', '"text"']) assert.equal((await call(s, { op: 'put', key, value: bad })).isError, true, bad);
  assert.equal((await read(s)).text, before);
});
