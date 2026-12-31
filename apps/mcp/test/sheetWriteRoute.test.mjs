// The app saving a sheet (`.csv`) through the gateway (`src/live/sheetWrite.js`), by the control plane's rules.
// Sabotage, confirmed (applied, run, named case failing, reverted):
// In `sheetWrite.js`, each taken out alone fails a sheet case here or in `noteWriteRoute.test.mjs`: the locked, size,
// memo, twin, etag, Tex's store and team reader's folder checks, `etagMatches`, `recordChange`, and the hand-over to the object. Three are held by a second guard
// below them, so taking one out fails nothing: `absent` (a new file has a key of its own), the group folder check
// (the team reader's comes next) and the tier (the object judges it again).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFLICT_MESSAGES } from "../src/live/noteWriteRoute.js";
import { writeSheet } from "../src/live/sheetWrite.js";
import { renderEncryptedNote } from "../src/encryption/format.js";
import { skip, world, withBucket, save, NOT_SERVED } from "./noteWriteWorld.mjs";

const sheetIn = (kept) => [...kept].filter(([key]) => key.endsWith(".csv")).map(([, bytes]) => new TextDecoder().decode(bytes));

// The control plane's rules for a sheet, kept (`live/sheetWrite.js`): never merged, never checked, never cut.
test("a sheet the app saves lands through the gateway, over the version it was typed against and no other", { skip }, withBucket(async (kept) => {
  const w = await world();
  const path = "areas/plan.csv";
  const made = await save(w, { path, text: "id,step\na,One\n" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.kind, "written");
  assert.equal(made.body.path, path);
  const again = await save(w, { path, text: "id\n" });
  assert.deepEqual([again.status, again.body.code, again.body.currentEtag, again.body.message], [409, "CONFLICT", made.body.etag, CONFLICT_MESSAGES.exists]);
  // A ragged row and a value of another kind are kept: nothing here judges a sheet no app declares.
  const ragged = "id,step,due:date\na,One,someday\nb\nc,Two,2026-01-02,extra\n";
  const next = await save(w, { path, text: ragged, expectedEtag: made.body.etag });
  assert.equal(next.status, 200, JSON.stringify(next.body));
  assert.equal(next.body.bytes, ragged.length);
  assert.deepEqual(sheetIn(kept), [ragged]);
  const stale = await save(w, { path, text: "id,step\na,Late\n", expectedEtag: made.body.etag });
  assert.deepEqual([stale.status, stale.body.code, stale.body.currentEtag, stale.body.message], [409, "CONFLICT", next.body.etag, CONFLICT_MESSAGES.changed]);
  assert.deepEqual(sheetIn(kept), [ragged], "a stale save changes nothing");
  const gone = await save(w, { path: "areas/none.csv", text: "id\n", expectedEtag: made.body.etag });
  assert.deepEqual([gone.status, gone.body.message, "currentEtag" in gone.body], [409, CONFLICT_MESSAGES.gone, false]);
}));

test("a sheet's save is handed to the workspace object, as an agent's is", { skip }, withBucket(async () => {
  const w = await world();
  w.env.CONTEXT_FORMS_WAKE = "on";
  assert.equal((await save(w, { path: "areas/plan.csv", text: "id\na\n" })).status, 200);
  assert.equal(w.ns.ops.filter((op) => op === "ws.form.saved").length, 1);
  assert.equal((await save(w, { path: "areas/plan.csv", text: "id\nb\n", expectedEtag: "stale" })).status, 409);
  assert.equal(w.ns.ops.filter((op) => op === "ws.form.saved").length, 1, "a refused save hands nothing over");
}));

test("a sheet this route does not settle goes to the control plane: locked, too big, twinned, a cell save, a link's press", { skip }, withBucket(async () => {
  const w = await world();
  await save(w, { path: "areas/mine.csv", text: "id\n" });
  const envelope = renderEncryptedNote({ v: 1, kdf: { name: "x" }, iv: "i", ciphertext: "c" });
  for (const fields of [
    { path: "areas/locked.csv", text: envelope },
    { path: "areas/big.csv", text: "x".repeat(2_000_001) },
    { path: "areas/Mine.csv", text: "id\n" },
    { path: "areas/cell.csv", text: "id\n", expectedEtag: "e", onlyCurrent: true, expectedNoteId: "n" },
    { path: "areas/link.csv", text: "id\n", pressedAt: Date.now() },
    { path: "tex/mine.csv", text: "id\n" },
    { path: "areas/memo.csv", text: "---\nread_only: true\n---\nid\n" },
  ]) assert.deepEqual(await save(w, fields), NOT_SERVED, fields.path);
}));

test("a locked sheet stays locked, and a sheet changed between the look and the save is not written over", { skip }, withBucket(async (kept, versions) => {
  const w = await world();
  const path = "areas/plan.csv";
  const made = await save(w, { path, text: "id\na\n" });
  const key = [...kept.keys()].find((each) => each.endsWith(".csv"));
  const plain = kept.get(key);
  const locked = renderEncryptedNote({ v: 1, kdf: { name: "x" }, iv: "i", ciphertext: "c" });
  kept.set(key, new TextEncoder().encode(locked));
  const lines = [];
  const realLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(" ")); };
  try {
    assert.deepEqual(await save(w, { path, text: "id\nb\n", expectedEtag: made.body.etag }), NOT_SERVED);
  } finally {
    console.log = realLog;
  }
  const logged = lines.map((line) => { try { return JSON.parse(line); } catch { return null; } }).find((entry) => entry?.event === "app_save_not_served");
  assert.equal(logged?.reason, "encrypted");
  assert.deepEqual(sheetIn(kept), [locked]);
  kept.set(key, plain);
  // Somebody else's save lands after this one looked and before it puts.
  const other = "id\nsomebody\n";
  const raced = async (fields) => {
    const real = globalThis.fetch;
    let landed = false;
    globalThis.fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const at = new URL(request.url).pathname;
      if (!landed && request.method === "PUT" && at.endsWith(".csv")) {
        landed = true;
        kept.set(at, new TextEncoder().encode(other));
        versions.set(at, '"theirs"');
      }
      return await real(request);
    };
    try {
      return await save(w, fields);
    } finally {
      globalThis.fetch = real;
    }
  };
  const late = await raced({ path, text: "id\nmine\n", expectedEtag: made.body.etag });
  assert.deepEqual([late.status, late.body.code], [409, "CONFLICT"]);
  const twice = await raced({ path: "areas/new.csv", text: "id\nmine\n" });
  assert.deepEqual([twice.status, twice.body.code], [409, "CONFLICT"]);
  assert.deepEqual(sheetIn(kept), [other, other]);
}));

test("a sheet whose text is in Tex's own store is handed back, whatever folder its row says", async () => {
  const said = (name) => (...words) => [name, ...words];
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true },
    get: async () => ({ key: "tex/person:u1/files/0199a000-0000-7000-8000-000000000009.csv", etag: "e1", text: async () => "id\n" }),
    put: () => assert.fail("nothing is put"),
  };
  const answers = { conflict: said("conflict"), written: said("written"), notServed: (why) => ["notServed", why] };
  assert.deepEqual(await writeSheet(store, { scope: "private" }, [], new Map(), { path: "areas/plan.csv", text: "id\na\n", expectedEtag: "e1" }, answers), ["notServed", "tex"]);
});

test("a sheet's save is recorded like a note's", { skip }, withBucket(async (kept) => {
  const w = await world();
  await save(w, { path: "areas/plan.csv", text: "id\n" });
  const audited = [...kept].filter(([key]) => key.includes("/.context/audit/")).map(([, bytes]) => new TextDecoder().decode(bytes));
  assert.ok(audited.some((entry) => entry.includes("create_note") && entry.includes("areas/plan.csv")), String(audited.length));
}));
