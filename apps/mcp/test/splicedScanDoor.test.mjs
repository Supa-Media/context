/**
 * The splice scan's door (`scan/door.js`) and its read-only view of a workspace's notes (`scan/readOnlyNotes.js`),
 * held to Reviewer's security review (2026-12-02):
 *
 * - the gateway secret and a scan ticket, both, and the workspace is the spent ticket's: a binding naming another
 *   workspace is refused before any store is built;
 * - the view below the request stack, an allowlist of one method: no put, delete or copy reaches either fake store,
 *   and a workspace whose notes are not all copied into its object yet is read from its bucket and counted;
 * - the answer is fixed keys of integers and a sealed cursor that opens only for its own workspace; a failure is a
 *   fixed code; nothing is logged; a sentinel planted in a note's text, its key or a thrown error never comes out.
 *
 * ## Sabotage record
 *
 * Dropping the binding check in `door.js` fails "a binding for another workspace is refused". Reading a dual-home
 * workspace from its object fails "a dual-home workspace is read from its bucket". Skipping a sealed body with no key
 * fails "a body sealed with no key to open it fails the page". Reading an object-home
 * workspace from its object whether or not it was copied in (`objectHome` ignoring `notesBackfilledAt`) fails "a
 * workspace not yet copied into its object is read from its bucket". Returning the error's message as the code fails
 * "a store that throws answers a fixed code".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { BEGIN_MARKER } from "../../../packages/shared/src/activity.cjs";
import { handleSplicedScan } from "../src/scan/door.js";
import { openCursor, sealCursor } from "../src/scan/cursorSeal.js";
import { readOnlyNotes } from "../src/scan/readOnlyNotes.js";
import { COUNT_KEYS } from "../src/scan/splicedCounts.js";
import { ManagedCipher } from "../src/store/managedEncryption.js";

const SECRET = "gateway-secret-for-tests";
const WS = "ws_scan";
const SENTINEL = "SENTINEL-do-not-leak-7f3a";
const env = { GATEWAY_SECRET: SECRET };
const dataKey = { current: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } };

const SPLICED_ACTIVITY = [
  "# Activity",
  BEGIN_MARKER,
  `- **12:00** spliced <!--ctx {"at":"2026-12-01T1dware1:00Z","kind":"revised","paths":["inbox/${SENTINEL}.md"],"n":1}-->`,
  "<!-- END CONTEXT ACTIVITY -->",
  "",
].join("\n");

/** A fake store: what it holds, and every method anyone called on it. */
function fakeStore(objects, { pageSize = 1000, throwOnGet = null } = {}) {
  const calls = [];
  const keys = [...objects.keys()].sort();
  const store = {
    calls,
    prefixes: [],
    async list({ cursor, limit, prefix } = {}) {
      calls.push("list");
      store.prefixes.push(prefix ?? null);
      const from = cursor ? Number(cursor) : 0;
      const matching = keys.filter((key) => !prefix || key.startsWith(prefix));
      const size = Math.min(limit ?? pageSize, pageSize);
      const page = matching.slice(from, from + size);
      const more = from + size < matching.length;
      return { objects: page.map((key) => ({ key })), truncated: more, ...(more ? { cursor: String(from + size) } : {}) };
    },
    async get(key) {
      calls.push("get");
      if (throwOnGet) throw new Error(throwOnGet);
      const value = objects.get(key);
      if (value === undefined) return null;
      const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
      return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
    },
  };
  for (const method of ["put", "delete", "copy", "head"]) store[method] = async () => calls.push(method);
  return store;
}

function request({ secret = SECRET, body = { ticket: "t-1" } } = {}) {
  return new Request("https://gateway.test/internal/scan/spliced", {
    method: "POST",
    headers: { "content-type": "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) },
    body: JSON.stringify(body),
  });
}

const binding = (fields = {}) => ({ workspaceId: WS, provider: "s3", ...fields });

function harness(opened, { bucket = fakeStore(new Map()), object = fakeStore(new Map()) } = {}) {
  const spent = [];
  // The spent ticket's scope, `activity` unless a test names another (or, with `scope: undefined`, none).
  if (opened !== null && !("scope" in opened)) opened = { ...opened, scope: "activity" };
  return {
    bucket,
    object,
    spent,
    deps: {
      controlPlane: { openScanTicket: async (ticket) => (spent.push(ticket), opened) },
      buildStore: () => bucket,
      objectBodies: () => object,
    },
  };
}

/** Run the door with console silenced and watched; answer its status, body text and anything logged. */
async function run(req, deps) {
  const logged = [];
  const saved = {};
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    saved[level] = console[level];
    console[level] = (...args) => logged.push(args.map(String).join(" "));
  }
  try {
    const response = await handleSplicedScan(req, env, deps);
    return { status: response.status, text: await response.text(), logged };
  } finally {
    Object.assign(console, saved);
  }
}

const NEVER_WRITES = (store) => assert.deepEqual(store.calls.filter((call) => call !== "list" && call !== "get"), [], "only list and get");

test("without the gateway secret, or without a ticket, nothing is opened", async () => {
  const { deps, spent } = harness({ workspaceId: WS, binding: binding() });
  assert.equal((await run(request({ secret: "wrong" }), deps)).status, 401);
  assert.equal((await run(request({ secret: null }), deps)).status, 401);
  assert.equal((await run(request({ body: {} }), deps)).status, 400);
  assert.deepEqual(spent, [], "no ticket was spent");
});

test("a spent, expired or foreign ticket answers STALE", async () => {
  const { deps } = harness(null);
  assert.deepEqual(JSON.parse((await run(request(), deps)).text), { ok: false, error: "STALE" });
});

test("a binding for another workspace is refused before a store is built", async () => {
  let built = 0;
  const { deps } = harness({ workspaceId: WS, binding: binding({ workspaceId: "ws_other" }) });
  deps.buildStore = () => (built += 1, fakeStore(new Map()));
  deps.objectBodies = () => (built += 1, fakeStore(new Map()));
  assert.deepEqual(JSON.parse((await run(request(), deps)).text), { ok: false, error: "MISMATCH" });
  assert.equal(built, 0);
});

test("a bucket's notes are counted, sealed ones opened, and nothing is written or logged", async () => {
  const cipher = new ManagedCipher(WS, dataKey);
  const sealedActivity = await cipher.seal(new TextEncoder().encode(SPLICED_ACTIVITY));
  const bucket = fakeStore(new Map([
    [`notes/${SENTINEL}.md`, `# ${SENTINEL}\n\na person's own words\n`],
    ["notes/n-activity.md", sealedActivity],
    [".context/collaboration/v1/state.json", SPLICED_ACTIVITY],
    ["files/n-1.png", SPLICED_ACTIVITY],
  ]));
  const { deps, object } = harness({ workspaceId: WS, binding: binding(), managedEncryption: dataKey }, { bucket });
  const { text, logged } = await run(request(), deps);
  const body = JSON.parse(text);
  assert.deepEqual(Object.keys(body), ["ok", "counts", "cursor"]);
  assert.deepEqual(Object.keys(body.counts), [...COUNT_KEYS]);
  assert.ok(Object.values(body.counts).every((value) => Number.isInteger(value) && value >= 0));
  assert.equal(body.counts.notesRead, 2, "only note keys are read: no history, no file");
  assert.equal(body.counts.activityFiles, 1);
  assert.equal(body.counts.activitySplicedLines, 1);
  assert.equal(body.cursor, null);
  assert.ok(!text.includes(SENTINEL), "no note text, key or name in the answer");
  assert.deepEqual(logged, [], "nothing logged");
  NEVER_WRITES(bucket);
  assert.deepEqual(object.calls, [], "the object was not touched");
});

test("a workspace whose notes live in its object is read from there, never its bucket", async () => {
  const object = fakeStore(new Map([["notes/n-activity.md", SPLICED_ACTIVITY]]));
  const bucket = fakeStore(new Map([["notes/n-activity.md", "# stale copy\n"]]));
  const { deps } = harness({ workspaceId: WS, binding: binding({ notesHome: "object", notesBackfilledAt: 1 }) }, { bucket, object });
  const body = JSON.parse((await run(request(), deps)).text);
  assert.equal(body.counts.activitySplicedLines, 1);
  NEVER_WRITES(object);
  assert.deepEqual(bucket.calls, []);
});

test("a workspace not yet copied into its object is read from its bucket", async () => {
  const bucket = fakeStore(new Map([["notes/n-activity.md", SPLICED_ACTIVITY]]));
  const object = fakeStore(new Map());
  const { deps } = harness({ workspaceId: WS, binding: binding({ notesHome: "object" }) }, { bucket, object });
  const body = JSON.parse((await run(request(), deps)).text);
  assert.equal(body.counts.activitySplicedLines, 1, "counted, not missed");
  assert.deepEqual(object.calls, []);
  NEVER_WRITES(bucket);
});

test("pages carry a sealed cursor that opens only for its own workspace", async () => {
  const notes = new Map(Array.from({ length: 5 }, (_, index) => [`notes/n-${index}.md`, SPLICED_ACTIVITY]));
  const bucket = fakeStore(notes, { pageSize: 2 });
  const first = harness({ workspaceId: WS, binding: binding() }, { bucket });
  const page1 = JSON.parse((await run(request(), first.deps)).text);
  assert.equal(page1.counts.activitySplicedLines, 2);
  assert.equal(typeof page1.cursor, "string");
  assert.equal(await openCursor(SECRET, WS, page1.cursor), "2", "it opens for its workspace");
  assert.equal(await openCursor(SECRET, "ws_other", page1.cursor), null, "and for no other");

  const second = harness({ workspaceId: WS, binding: binding(), cursor: page1.cursor }, { bucket });
  const page2 = JSON.parse((await run(request(), second.deps)).text);
  assert.equal(page2.counts.activitySplicedLines, 2);

  const foreign = await sealCursor(SECRET, "ws_other", "0");
  const refused = harness({ workspaceId: WS, binding: binding(), cursor: foreign }, { bucket });
  assert.deepEqual(JSON.parse((await run(request(), refused.deps)).text), { ok: false, error: "BAD_CURSOR" });
});

test("a store that throws answers a fixed code, and the error's words stay inside", async () => {
  const bucket = fakeStore(new Map([["notes/n.md", "x"]]), { throwOnGet: `boom ${SENTINEL}` });
  const { deps } = harness({ workspaceId: WS, binding: binding() }, { bucket });
  const { text, logged } = await run(request(), deps);
  assert.deepEqual(JSON.parse(text), { ok: false, error: "SCAN_FAILED" });
  assert.ok(!text.includes(SENTINEL));
  assert.deepEqual(logged, []);
});

test("a dual-home workspace is read from its bucket, its complete copy, never its object", async () => {
  const bucket = fakeStore(new Map([["notes/n-activity.md", SPLICED_ACTIVITY]]));
  const object = fakeStore(new Map());
  const { deps } = harness({ workspaceId: WS, binding: binding({ notesHome: "dual", notesBackfilledAt: 1 }) }, { bucket, object });
  const body = JSON.parse((await run(request(), deps)).text);
  assert.equal(body.counts.activitySplicedLines, 1);
  assert.deepEqual(object.calls, []);
  NEVER_WRITES(bucket);
});

test("a body sealed with no key to open it fails the page, never goes uncounted", async () => {
  const sealed = await new ManagedCipher(WS, dataKey).seal(new TextEncoder().encode(SPLICED_ACTIVITY));
  const bucket = fakeStore(new Map([["notes/n-activity.md", sealed]]));
  const { deps } = harness({ workspaceId: WS, binding: binding(), managedEncryption: null }, { bucket });
  assert.deepEqual(JSON.parse((await run(request(), deps)).text), { ok: false, error: "UNAVAILABLE" });
});

test("only notes/ is listed, so history and files never take a page's places", async () => {
  const bucket = fakeStore(new Map([["notes/n.md", "# n\n"], [".context/x.md", "x"], ["files/n-1.md", "x"]]));
  const { deps } = harness({ workspaceId: WS, binding: binding() }, { bucket });
  await run(request(), deps);
  assert.deepEqual(bucket.prefixes, ["notes/"]);
});

test("the scope is the spent ticket's: a ticket with none, or an unknown one, opens nothing, and the body's is ignored", async () => {
  for (const scope of [undefined, "everything"]) {
    let built = 0;
    const { deps } = harness({ workspaceId: WS, binding: binding(), scope });
    deps.buildStore = () => (built += 1, fakeStore(new Map()));
    assert.deepEqual(JSON.parse((await run(request(), deps)).text), { ok: false, error: "SCAN_FAILED" });
    assert.equal(built, 0);
  }
  const form = "<!-- context:form responses id=requests layout=table -->\n\n| title |\n|---|\n";
  const bucket = fakeStore(new Map([["notes/n-form.md", form], ["notes/n-activity.md", SPLICED_ACTIVITY]]));
  const { deps } = harness({ workspaceId: WS, binding: binding() }, { bucket });
  const body = JSON.parse((await run(request({ body: { ticket: "t-1", scope: "full" } }), deps)).text);
  assert.equal(body.counts.activitySplicedLines, 1);
  assert.equal(body.counts.formFiles, 0, "the request asked for full; the ticket said activity");
});

test("the read-only view is one method, and nothing that writes", () => {
  const view = readOnlyNotes({ workspaceId: WS, binding: binding(), managedEncryption: null }, env, { buildStore: () => fakeStore(new Map()) });
  assert.deepEqual(Object.keys(view), ["page"]);
  for (const method of ["put", "delete", "copy", "get", "list", "head"]) assert.equal(view[method], undefined);
  assert.ok(Object.isFrozen(view));
});
