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
