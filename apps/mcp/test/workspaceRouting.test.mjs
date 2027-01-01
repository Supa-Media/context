// Note texts routed to the workspace object by the binding's home
// (src/store/workspaceRouting.js): bucket untouched, dual mirrors, object
// reads the object and keeps the bucket written behind.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { texBucket } from "../src/texStore/wire.js";
import { R2Store } from "../src/store/r2.js";
import { PRUNE_LISTED, PRUNE_PER_SAVE, REMIRROR_MAX_BYTES, REMIRROR_PER_SAVE, namedRevisions, withWorkspaceRouting } from "../src/store/workspaceRouting.js";
import { SWEEP_STATE_MAX_BYTES, forgetSweepCursors } from "../src/store/revisionSweep.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function sqlStore(objectOptions = {}) {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  const store = { objects: texObjects(sql, objectOptions), rows: workspaceRows(sql) };
  return new R2Store(texBucket({ fetch: (request) => serveWorkspaceStore(store, request) }));
}

const KEY = "notes/0199a000-0000-7000-8000-000000000001.md";

function setup(home, backfilledAt = null, objectOptions = {}) {
  const bucket = sqlStore();
  const object = sqlStore(objectOptions);
  let asked = 0;
  const client = { bodies: object, state: async () => (asked++, { home }) };
  const logs = [];
  const routed = withWorkspaceRouting(bucket, { workspaceId: "ws", client, known: { home, backfilledAt }, log: (event) => logs.push(event) });
  return { bucket, object, routed, logs, asked: () => asked };
}

test("with no home on the binding, the store is the bucket's own and the object is never called", { skip }, async () => {
  const bucket = sqlStore();
  const client = { bodies: null, state: async () => assert.fail("asked") };
  assert.equal(withWorkspaceRouting(bucket, { workspaceId: "ws", client, known: {} }), bucket);
  assert.equal(withWorkspaceRouting(bucket, { workspaceId: "ws", client, known: { home: "bucket" } }), bucket);
});

test("dual: the bucket is read and decides conditional writes; every write and delete reaches the object too", { skip }, async () => {
  const { bucket, object, routed } = setup("dual");
  const first = await routed.put(KEY, "one");
  assert.equal(await (await object.get(KEY)).text(), "one");
  await assert.rejects(() => routed.put(KEY, "two", { onlyIf: { etagMatches: "nope" } }).then((answer) => answer ?? Promise.reject(new Error("refused"))));
  assert.equal(await (await bucket.get(KEY)).text(), "one");
  assert.equal((await routed.get(KEY)).etag, first.etag);
  await routed.delete(KEY);
  assert.equal(await object.get(KEY), null);
  assert.equal(await bucket.get(KEY), null);
});

test("object: reads come from the object, and the bucket keeps a copy written behind", { skip }, async () => {
  const { bucket, object, routed } = setup("object", 1);
  await routed.put(KEY, "fresh");
  assert.equal(await (await bucket.get(KEY)).text(), "fresh");
  await bucket.put(KEY, "bucket only");
  assert.equal(await (await routed.get(KEY)).text(), "fresh");
  assert.equal(await (await object.get(KEY)).text(), "fresh");
});

test("a put a beforePut listener rewrites is mirrored to the bucket as it was stored, etag and all", { skip }, async () => {
  const rewrite = (key, bytes) => (key === KEY && new TextDecoder().decode(bytes) === "before" ? new TextEncoder().encode("after") : undefined);
  const { bucket, object, routed } = setup("object", 1, { beforePut: rewrite });
  const written = await routed.put(KEY, "before");
  assert.equal(await (await object.get(KEY)).text(), "after");
  const backup = await bucket.get(KEY);
  assert.equal(await backup.text(), "after");
  assert.equal(backup.etag, written.etag);
  assert.equal((await routed.get(KEY)).etag, written.etag);
});

test("object before backfill: a note missing from the object is read from the bucket and copied in", { skip }, async () => {
  const { bucket, object, routed, logs } = setup("object", null);
  await bucket.put(KEY, "old note");
  assert.equal(await (await routed.get(KEY)).text(), "old note");
  assert.equal(await (await object.get(KEY)).text(), "old note");
  assert.deepEqual(logs, ["workspace_note_copied_on_read"]);
});

test("object after backfill: a note missing from the object is missing, and the bucket is not read", { skip }, async () => {
  const { bucket, routed } = setup("object", 5);
  await bucket.put(KEY, "stale");
  assert.equal(await routed.get(KEY), null);
});

test("a delete removes both copies, so nothing can be read back from the bucket", { skip }, async () => {
  const { bucket, object, routed } = setup("object", null);
  await routed.put(KEY, "x");
  await routed.delete(KEY);
  assert.equal(await bucket.get(KEY), null);
  assert.equal(await object.get(KEY), null);
  assert.equal(await routed.get(KEY), null);
});

test("a failed mirror is logged and never fails the write", { skip }, async () => {
  const bucket = sqlStore();
  const broken = { put: async () => { throw new Error("down"); }, delete: async () => { throw new Error("down"); }, get: async () => null, head: async () => null };
  const logs = [];
  const routed = withWorkspaceRouting(bucket, { workspaceId: "ws", client: { bodies: broken }, known: { home: "dual" }, log: (event) => logs.push(event) });
  await routed.put(KEY, "kept");
  assert.equal(await (await bucket.get(KEY)).text(), "kept");
  assert.deepEqual(logs, ["workspace_mirror_failed"]);
});

test("keys other than note texts and editing history never leave the bucket", { skip }, async () => {
  const { object, routed } = setup("object", 1);
  await routed.put("files/x.png", "img");
  await routed.put("notes/plain-name.md", "legacy");
  assert.equal(await object.get("files/x.png"), null);
  assert.equal(await object.get("notes/plain-name.md"), null);
});

// Saved versions (`.context/collaboration/v1/revisions/`) are never deleted, so they are most of a busy
// workspace's bytes. The object keeps each document's current and pending ones; the bucket keeps them all.
const DOC = "d-0199a000-0000-7000-8000-00000000000d";
const revisionKey = (revision) => `.context/collaboration/v1/revisions/${DOC}/${revision}.json`;
const stateKey = `.context/collaboration/v1/documents/${DOC}.json`;

function objectHome({ later = 0 } = {}) {
  const bucket = sqlStore();
  const object = sqlStore();
  const client = { bodies: object };
  const routed = withWorkspaceRouting(bucket, { workspaceId: "ws", client, known: { home: "object", backfilledAt: 1 }, now: () => Date.now() + later });
  return { bucket, object, routed };
}

test("object: an older saved version the object no longer holds is read from the bucket, and never copied in", { skip }, async () => {
  const { bucket, object, routed } = objectHome();
  await bucket.put(revisionKey("r-old"), "old version");
  assert.equal(await (await routed.get(revisionKey("r-old"))).text(), "old version");
  assert.notEqual(await routed.head(revisionKey("r-old")), null);
  assert.equal(await object.get(revisionKey("r-old")), null);
  assert.equal(await routed.get(revisionKey("r-none")), null);
});

test("object: saving a document's state drops the object's versions it no longer names, once past the grace", { skip }, async () => {
  const { bucket, object, routed } = objectHome({ later: 11 * 60 * 1000 });
  for (const revision of ["r-1", "r-2", "r-3"]) await routed.put(revisionKey(revision), `v ${revision}`, { onlyIf: { absent: true } });
  await routed.put(stateKey, JSON.stringify({ revision: "r-3", pending: { revision: "r-2" } }));
  assert.equal(await object.get(revisionKey("r-1")), null);
  assert.equal(await (await object.get(revisionKey("r-2"))).text(), "v r-2");
  assert.equal(await (await object.get(revisionKey("r-3"))).text(), "v r-3");
  for (const revision of ["r-1", "r-2", "r-3"]) assert.equal(await (await bucket.get(revisionKey(revision))).text(), `v ${revision}`);
  assert.equal(await (await routed.get(revisionKey("r-1"))).text(), "v r-1");
});

test("object: a version younger than the grace is kept even when no state names it yet (a save in flight)", { skip }, async () => {
  const { object, routed } = objectHome();
  await routed.put(revisionKey("r-new"), "in flight", { onlyIf: { absent: true } });
  await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  assert.equal(await (await object.get(revisionKey("r-new"))).text(), "in flight");
});

test("object: a listing that reaches saved versions is the bucket's, which holds them all; notes list the object", { skip }, async () => {
  const { bucket, routed } = objectHome();
  await bucket.put(revisionKey("r-old"), "old");
  await bucket.put(KEY, "bucket only note");
  const keys = async (prefix) => (await routed.list({ prefix })).objects.map((entry) => entry.key);
  assert.deepEqual(await keys(`.context/collaboration/v1/revisions/${DOC}/`), [revisionKey("r-old")]);
  assert.ok((await keys(".context/collaboration/")).includes(revisionKey("r-old")));
  assert.deepEqual(await keys("notes/"), []);
});

test("dual: a document's state saved never prunes anything (the bucket is still the truth)", { skip }, async () => {
  const bucket = sqlStore();
  const object = sqlStore();
  const routed = withWorkspaceRouting(bucket, { workspaceId: "ws", client: { bodies: object }, known: { home: "dual" }, now: () => Date.now() + 11 * 60 * 1000 });
  await routed.put(revisionKey("r-1"), "v1", { onlyIf: { absent: true } });
  await routed.put(stateKey, JSON.stringify({ revision: "r-2" }));
  assert.equal(await (await object.get(revisionKey("r-1"))).text(), "v1");
});

// A mirror write that fails is logged and never fails the caller's write, so the object can hold a version the
// bucket does not. Pruning it then destroys the only copy of customer-owned editing history, and neither parity
// side would see the gap afterwards: side 0 skips the bucket's older revisions, and side 1 no longer has the key.
test("object: a saved version the bucket does not hold is kept, not pruned, and copied to the bucket", { skip }, async () => {
  const { bucket, object, routed } = objectHome({ later: 11 * 60 * 1000 });
  await object.put(revisionKey("r-unmirrored"), "only copy");
  await routed.put(revisionKey("r-current"), "current", { onlyIf: { absent: true } });
  await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  assert.equal(await (await bucket.get(revisionKey("r-unmirrored"))).text(), "only copy", "copied as it is (2026-12-05)");
  assert.equal(await (await object.get(revisionKey("r-unmirrored"))).text(), "only copy");
  assert.equal(await (await routed.get(revisionKey("r-unmirrored"))).text(), "only copy");
});

// A document state can be 10 MB, and parsing it held several times that in the gateway on every save
// (`projects/context-mcp-memory`, 2026-12-05). Sabotage record (temporary local edit, reverted): `namedRevisions`
// made to find only the first match; the pending revision check fails.
test("a state's revisions are found without parsing it, and any extra match only keeps more", () => {
  const state = JSON.stringify({ revision: "r-3", snapshot: "QUJD".repeat(1000), pending: { revision: "r-2" }, note: 'a "quoted" word' });
  assert.deepEqual([...namedRevisions(state)].sort(), ["r-2", "r-3"]);
  assert.deepEqual([...namedRevisions('{ "revision" : "r-9" }')], ["r-9"]);
  assert.deepEqual([...namedRevisions("{}")], []);
});

// A saved version can be tens of MB; one copied back inside a request filled the gateway isolate. Sabotage record
// (temporary local edit, reverted): the size check removed from `remirror`; this test fails.
test("object: a large saved version the bucket lacks is left for a sweep, not copied inside the request", { skip }, async () => {
  const { bucket, object, routed } = objectHome({ later: 11 * 60 * 1000 });
  await object.put(revisionKey("r-large"), "x".repeat(REMIRROR_MAX_BYTES + 1));
  await routed.put(revisionKey("r-current"), "current", { onlyIf: { absent: true } });
  await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  assert.equal(await bucket.get(revisionKey("r-large")), null);
  assert.notEqual(await object.get(revisionKey("r-large")), null, "never pruned while the bucket lacks it");
});

const HISTORY = ".context/collaboration/v1/documents/doc1/operations/op1.json";

test("dual: a conditional delete the bucket refuses keeps the object's copy too", { skip }, async () => {
  const { bucket, object, routed } = setup("dual");
  await routed.put(HISTORY, "op");
  // A newer write won the race: the caller's etag no longer matches, so the bucket keeps the key.
  assert.equal(await routed.delete(HISTORY, { onlyIf: { etagMatches: "an-older-version" } }), null);
  assert.equal(await (await bucket.get(HISTORY)).text(), "op");
  assert.equal(await (await object.get(HISTORY)).text(), "op");
  // The same delete on the current version removes both.
  const current = await routed.get(HISTORY);
  await routed.delete(HISTORY, { onlyIf: { etagMatches: current.etag } });
  assert.equal(await bucket.get(HISTORY), null);
  assert.equal(await object.get(HISTORY), null);
});

test("object: a conditional delete is decided by the object, and the bucket's copy follows only when it went", { skip }, async () => {
  const { bucket, object, routed } = setup("object", 1);
  await routed.put(HISTORY, "op");
  assert.equal(await routed.delete(HISTORY, { onlyIf: { etagMatches: "an-older-version" } }), null);
  assert.equal(await (await object.get(HISTORY)).text(), "op");
  assert.equal(await (await bucket.get(HISTORY)).text(), "op");
  // The caller read its etag from the object; the bucket's copy has its own, and is removed all the same.
  const current = await routed.get(HISTORY);
  await routed.delete(HISTORY, { onlyIf: { etagMatches: current.etag } });
  assert.equal(await object.get(HISTORY), null);
  assert.equal(await bucket.get(HISTORY), null);
});

// The bucket's backup write in `object` home, with the write held until the test opens `release`, so a test can see
// what the caller waits for. `defer` is the request's hand-off (`ctx.waitUntil` in production).
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function gate() {
  let open = () => {};
  const promise = new Promise((resolve) => (open = resolve));
  return { promise, open };
}
function backupHeldBy(bucket, release, { hold = (call) => call === 1 } = {}) {
  const realPut = bucket.put.bind(bucket);
  let calls = 0;
  const done = [];
  bucket.put = async (key, value, options) => {
    const call = ++calls;
    if (hold(call)) await release.promise;
    const answer = await realPut(key, value, options);
    done.push(key);
    return answer;
  };
  return done;
}
function objectHomeWithDefer(defer) {
  const bucket = sqlStore();
  const object = sqlStore();
  const routed = withWorkspaceRouting(bucket, { workspaceId: "ws", client: { bodies: object }, known: { home: "object", backfilledAt: 1 }, defer });
  return { bucket, object, routed };
}

test("object: one document's saved versions are listed and deleted by the version a read gives, sealed backup or not", { skip }, async () => {
  const { bucket, object, routed } = setup("object", 1);
  for (const revision of ["r-held", "r-old"]) await routed.put(revisionKey(revision), `words ${revision}`, { onlyIf: { absent: true } });
  // The backup's copy is sealed, so its version is not the object's; and the older one has left the object.
  await bucket.put(revisionKey("r-held"), "sealed bytes");
  await object.delete(revisionKey("r-old"));
  const prefix = revisionKey("r-held").slice(0, -"r-held.json".length);
  const listed = (await routed.list({ prefix })).objects;
  assert.equal(listed.length, 2);
  for (const { key, etag } of listed) {
    assert.equal(etag, (await routed.head(key)).etag, key);
    assert.equal(await routed.delete(key, { onlyIf: { etagMatches: "an-older-version" } }), null);
    assert.notEqual(await routed.delete(key, { onlyIf: { etagMatches: etag } }), null);
    assert.equal(await bucket.get(key), null, "no copy of the words is left");
    assert.equal(await object.get(key), null);
  }
});

test("defer that declines (false): put() does not resolve until the bucket's backup write has finished", { skip }, async () => {
  const { bucket, routed } = objectHomeWithDefer((work) => { offered.push(work); return false; });
  const offered = [];
  const release = gate();
  const done = backupHeldBy(bucket, release);
  let resolved = false;
  const write = routed.put(KEY, "awaited").then((answer) => { resolved = true; return answer; });
  await later(20);
  assert.equal(resolved, false, "put resolved before the backup write finished");
  assert.equal(offered.length, 1, "defer was asked once and declined");
  release.open();
  await write;
  assert.deepEqual(done, [KEY]);
  assert.equal(await (await bucket.get(KEY)).text(), "awaited");
});

test("defer that accepts: put() resolves before a slow bucket backup write, and that write's promise is handed to defer", { skip }, async () => {
  const offered = [];
  const { bucket, routed } = objectHomeWithDefer((work) => { offered.push(work); return true; });
  const release = gate();
  const done = backupHeldBy(bucket, release);
  const outcome = await Promise.race([routed.put(KEY, "deferred").then(() => "resolved"), later(50).then(() => "pending")]);
  assert.equal(outcome, "resolved", "put waited for the backup write");
  assert.equal(done.length, 0, "the backup write finished before the response");
  assert.equal(offered.length, 1);
  assert.equal(typeof offered[0]?.then, "function", "defer was not handed a promise");
  release.open();
  await offered[0];
  assert.deepEqual(done, [KEY]);
  assert.equal(await (await bucket.get(KEY)).text(), "deferred");
});

test("two deferred puts of one key: the bucket's backup ends with the second value even when the first is slower", { skip }, async () => {
  const offered = [];
  const { bucket, object, routed } = objectHomeWithDefer((work) => { offered.push(work); return true; });
  const release = gate();
  // The first backup write is slow; the second, made after it, would land first if the two were not chained.
  backupHeldBy(bucket, release, { hold: (call) => call === 1 });
  await routed.put(KEY, "first");
  await routed.put(KEY, "second");
  assert.equal(await (await object.get(KEY)).text(), "second");
  release.open();
  await Promise.all(offered);
  assert.equal(await (await bucket.get(KEY)).text(), "second", "an older backup write landed last");
  assert.equal(await (await routed.get(KEY)).text(), "second");
});

// The prune runs behind every save of a document. Walking every older version each time kept a busy note's save
// alive in its isolate long after the answer (gateway memory kills, 2026-12-05): one save removes a bounded few.
test("object: one save prunes a bounded few older versions, from one bounded listing; later saves take the rest", { skip }, async () => {
  const { bucket, object, routed } = objectHome({ later: 11 * 60 * 1000 });
  const listed = [];
  const list = object.list.bind(object);
  object.list = async (options) => { listed.push(options); return await list(options); };
  let heads = 0;
  const head = bucket.head.bind(bucket);
  bucket.head = async (key) => { heads += 1; return await head(key); };
  const old = Array.from({ length: 50 }, (_, i) => `r-${String(i).padStart(3, "0")}`);
  for (const revision of old) await routed.put(revisionKey(revision), `v ${revision}`, { onlyIf: { absent: true } });
  const left = async () => (await object.list({ prefix: `.context/collaboration/v1/revisions/${DOC}/` })).objects.length;
  listed.length = 0;
  heads = 0;
  await routed.put(stateKey, JSON.stringify({ revision: "r-049" }));
  const pruneListings = listed.filter((options) => options.prefix === `.context/collaboration/v1/revisions/${DOC}/`);
  assert.equal(pruneListings.length, 1, "one listing per save");
  assert.equal(pruneListings[0].limit, PRUNE_LISTED);
  assert.ok(listed.every((options) => options.limit <= PRUNE_LISTED), "the sweep lists a bounded page too");
  assert.ok(heads <= PRUNE_PER_SAVE * 2, `bucket checks ${heads}`);
  assert.equal(await left(), 50 - PRUNE_PER_SAVE);
  await routed.put(stateKey, JSON.stringify({ revision: "r-049" }));
  await routed.put(stateKey, JSON.stringify({ revision: "r-049" }));
  assert.equal(await left(), 1, "later saves remove the rest, and the named version stays");
  for (const revision of old) assert.equal(await (await bucket.get(revisionKey(revision))).text(), `v ${revision}`);
});

// A version whose copy behind the response died with its isolate has no bucket copy and no error logged. The prune
// copies it to the bucket, a bounded few per save, and a later save prunes it as usual (2026-12-05).
test("object: a version the bucket lacks is copied there by the next saves, a few at a time, and only then pruned", { skip }, async () => {
  const { bucket, object, routed } = objectHome({ later: 11 * 60 * 1000 });
  const lost = Array.from({ length: 8 }, (_, i) => `r-lost-${i}`);
  for (const revision of lost) await object.put(revisionKey(revision), `v ${revision}`);
  await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  const copied = [];
  for (const revision of lost) if ((await bucket.get(revisionKey(revision))) !== null) copied.push(revision);
  assert.equal(copied.length, REMIRROR_PER_SAVE, "a bounded few per save");
  for (const revision of lost) assert.notEqual(await object.get(revisionKey(revision)), null, "nothing the bucket lacked is deleted");
  await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  for (const revision of lost) assert.equal(await (await bucket.get(revisionKey(revision))).text(), `v ${revision}`, "every version reaches the bucket, exactly");
  await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  assert.equal((await object.list({ prefix: `.context/collaboration/v1/revisions/${DOC}/` })).objects.length, 0, "then pruned from the object");
});

test("object: a version being copied to the bucket while its document is purged is not left there", { skip }, async () => {
  const { bucket, object, routed } = objectHome({ later: 11 * 60 * 1000 });
  await object.put(revisionKey("r-lost"), "the words");
  const put = bucket.put.bind(bucket);
  bucket.put = async (key, ...rest) => {
    // The purge comes between the copy's read and its landing.
    if (key === revisionKey("r-lost")) for (const gone of [stateKey, key]) await object.delete(gone);
    return await put(key, ...rest);
  };
  await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  assert.equal(await bucket.get(revisionKey("r-lost")), null);
});

// A document saved once and never again kept its older versions in the object for good, since only its own save pruned
// them (SUPA-174). Every save now sweeps one other document, round the workspace, under the same caps and checks.
const OTHER = "d-0199a000-0000-7000-8000-0000000000aa";
const otherRevision = (revision) => `.context/collaboration/v1/revisions/${OTHER}/${revision}.json`;
const otherState = `.context/collaboration/v1/documents/${OTHER}.json`;
const otherLeft = async (object) => (await object.list({ prefix: `.context/collaboration/v1/revisions/${OTHER}/` })).objects.map((o) => o.key);

test("object: a document nobody saves again is pruned by saves of other documents", { skip }, async () => {
  forgetSweepCursors();
  const { bucket, object, routed } = objectHome({ later: 11 * 60 * 1000 });
  for (const revision of ["r-1", "r-2", "r-3"]) await routed.put(otherRevision(revision), `v ${revision}`, { onlyIf: { absent: true } });
  await object.put(otherState, JSON.stringify({ revision: "r-3" }));
  for (let i = 0; i < 3; i += 1) await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  assert.deepEqual(await otherLeft(object), [otherRevision("r-3")], "only the named version stays in the object");
  for (const revision of ["r-1", "r-2", "r-3"]) assert.equal(await (await bucket.get(otherRevision(revision))).text(), `v ${revision}`, "the bucket keeps every version");
});

test("object: the sweep copies a version the bucket lacks before anything of it is pruned", { skip }, async () => {
  forgetSweepCursors();
  const { bucket, object, routed } = objectHome({ later: 11 * 60 * 1000 });
  await object.put(otherRevision("r-lost"), "lost copy");
  await object.put(otherState, JSON.stringify({ revision: "r-current" }));
  await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  assert.equal(await (await bucket.get(otherRevision("r-lost"))).text(), "lost copy");
});

test("object: the sweep leaves a document with no state, or a large state, as it is", { skip }, async () => {
  forgetSweepCursors();
  const logs = [];
  const bucket = sqlStore();
  const object = sqlStore();
  const routed = withWorkspaceRouting(bucket, { workspaceId: "ws", client: { bodies: object }, known: { home: "object", backfilledAt: 1 }, now: () => Date.now() + 11 * 60 * 1000, log: (event) => logs.push(event) });
  await routed.put(otherRevision("r-1"), "v r-1", { onlyIf: { absent: true } });
  for (let i = 0; i < 3; i += 1) await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  assert.deepEqual(await otherLeft(object), [otherRevision("r-1")], "no state: nothing is guessed at");
  await object.put(otherState, `${JSON.stringify({ revision: "r-9" })}${" ".repeat(SWEEP_STATE_MAX_BYTES)}`);
  const got = object.get.bind(object);
  let stateReads = 0;
  object.get = async (key, ...rest) => { if (key === otherState) stateReads += 1; return await got(key, ...rest); };
  for (let i = 0; i < 3; i += 1) await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  assert.equal(stateReads, 0, "a large state is never read inside a request");
  assert.deepEqual(await otherLeft(object), [otherRevision("r-1")]);
  assert.ok(logs.includes("workspace_revision_sweep_skipped"));
});

test("dual: the sweep never runs (the bucket is still the truth)", { skip }, async () => {
  forgetSweepCursors();
  const bucket = sqlStore();
  const object = sqlStore();
  const routed = withWorkspaceRouting(bucket, { workspaceId: "ws", client: { bodies: object }, known: { home: "dual" }, now: () => Date.now() + 11 * 60 * 1000 });
  await object.put(otherRevision("r-1"), "v r-1");
  await bucket.put(otherRevision("r-1"), "v r-1");
  await object.put(otherState, JSON.stringify({ revision: "r-3" }));
  for (let i = 0; i < 3; i += 1) await routed.put(stateKey, JSON.stringify({ revision: "r-current" }));
  assert.deepEqual(await otherLeft(object), [otherRevision("r-1")]);
});

// The saver rides on a note write (SUPA-254): a routed key under `notes/`, or one whose name ends in `.md` as written.
// `.MD` got no saver before the check moved to `isNotePath`, and still gets none.
test("put: the saver is passed for note keys and keys ending in .md as written, and not for .MD", async () => {
  const cases = [
    [KEY, true],
    [".context/collaboration/x.md", true],
    [".context/collaboration/.md", true],
    [".context/collaboration/x.MD", false],
    [".context/collaboration/x", false],
  ];
  for (const home of ["object", "dual"]) {
    for (const [key, saved] of cases) {
      const writes = [];
      const side = (name) => ({ put: async (k, v, o) => (writes.push([name, k, o ?? {}]), "e1"), get: async () => null });
      const object = side("object");
      const routed = withWorkspaceRouting(side("bucket"), { workspaceId: "ws", client: { bodies: object, state: async () => ({ home }) }, known: { home }, log: () => {} });
      routed.actor = { userId: "acct-jon" };
      await routed.put(key, "hello");
      const primary = writes.find(([name]) => name === (home === "object" ? "object" : "bucket"));
      assert.ok(primary, `${home} ${key}: the primary side was written`);
      assert.equal(primary[2].saver, saved ? "acct-jon" : undefined, `${home} ${key}`);
    }
  }
});
