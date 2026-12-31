// SUPA-281: a position note saved without pos: gets the next permanent number (organization/positionNumbering.js).
//
// Sabotage record: returning the writer's text when pos: is missing failed "a position saved with no pos: is numbered";
// skipping the stored-number restore failed "a rewrite that drops the number gets it back" and "changes the number";
// dropping isPositionAbout failed "other notes are untouched"; keeping any typed number failed "a copied number";
// dropping the flag check failed "off unless CONTEXT_POSITION_NUMBERS".
import assert from "node:assert/strict";
import { test } from "node:test";
import { positionNumberForWrite, positionNumbersOn, isPositionAbout, stampPositionNumberAfterSave } from "../src/organization/positionNumbering.js";

const ON = { CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_NUMBERS: "on" };
const store = ({ n = 12, held = [], env = ON } = {}) => ({
  env,
  actor: { workspaceSlug: "acme" },
  asks: [],
  async objectFacts(request) {
    this.asks.push(request);
    if (request.ask === "positionHeld") return { served: true, held: held.includes(request.id) };
    return { served: true, n };
  },
});
const PATH = "organization/positions/forge/about.md";
const BARE = "---\nkind: seat\n---\n# Forge\n";

test("a position saved with no pos: is numbered", async () => {
  const s = store();
  const out = await positionNumberForWrite(s, PATH, BARE, null);
  assert.match(out, /pos: pos-12/);
  assert.deepEqual(s.asks, [{ ask: "positionNext" }]);
});

test("a typed number no other position holds is left as written, and no number is spent", async () => {
  const s = store();
  const text = "---\npos: pos-5\n---\n# Forge\n";
  assert.equal(await positionNumberForWrite(s, PATH, text, null), text);
  assert.deepEqual(s.asks, [{ ask: "positionHeld", id: "pos-5", path: PATH }]);
});

test("a copied number another position holds is replaced with the next one", async () => {
  const s = store({ held: ["pos-3"] });
  const out = await positionNumberForWrite(s, PATH, "---\npos: pos-3\n---\n# Forge, copied from the CTO seat\n", null);
  assert.match(out, /pos: pos-12/);
  assert.doesNotMatch(out, /pos-3\b/);
});

test("a rewrite that drops the number gets it back", async () => {
  const s = store();
  const out = await positionNumberForWrite(s, PATH, BARE, "---\npos: pos-7\n---\n# Forge\n");
  assert.match(out, /pos: pos-7/);
  assert.equal(s.asks.length, 0);
});

test("a rewrite that changes the number gets the stored one back", async () => {
  const s = store();
  const out = await positionNumberForWrite(s, PATH, "---\npos: pos-8\n---\n# Forge\n", "---\npos: pos-7\n---\n# Forge\n");
  assert.match(out, /pos: pos-7/);
  assert.doesNotMatch(out, /pos-8/);
  assert.equal(s.asks.length, 0);
});

test("a rewrite that keeps the number is untouched", async () => {
  const s = store();
  const text = "---\npos: pos-7\n---\n# Forge, renamed\n";
  assert.equal(await positionNumberForWrite(s, PATH, text, "---\npos: pos-7\n---\n# Forge\n"), text);
  assert.equal(s.asks.length, 0);
});

test("other notes are untouched", async () => {
  const s = store();
  for (const path of ["projects/x/about.md", "organization/positions/forge/routines/a.md", "organization/positions/forge/memory.md", "organization/positions/forge.md"]) {
    assert.equal(await positionNumberForWrite(s, path, BARE, null), BARE);
  }
  assert.equal(s.asks.length, 0);
  assert.equal(isPositionAbout(PATH), true);
});

test("off unless CONTEXT_POSITION_NUMBERS and CONTEXT_ORG_CORE both cover the workspace", async () => {
  for (const env of [{}, { CONTEXT_ORG_CORE: "on" }, { CONTEXT_POSITION_NUMBERS: "on" }, { CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_NUMBERS: "off" }, { CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_NUMBERS: "@other" }]) {
    const s = store({ env });
    assert.equal(await positionNumberForWrite(s, PATH, BARE, null), BARE, JSON.stringify(env));
    assert.equal(s.asks.length, 0);
  }
  assert.equal(positionNumbersOn({ CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_NUMBERS: "@acme" }, "acme"), true);
  assert.equal(positionNumbersOn({ CONTEXT_ORG_CORE: "@acme", CONTEXT_POSITION_NUMBERS: "on" }, "other"), false);
});

test("a sealed note is left alone", async () => {
  const s = store();
  const sealed = "---\ncontext_encryption: v1\n---\nciphertext\n";
  assert.equal(await positionNumberForWrite(s, PATH, BARE, sealed), BARE);
  assert.equal(await positionNumberForWrite(s, PATH, sealed, null), sealed);
  assert.equal(s.asks.length, 0);
});

test("no answer from the object leaves the save as written", async () => {
  const down = { env: ON, actor: { workspaceSlug: "acme" }, async objectFacts() { throw new Error("down"); } };
  assert.equal(await positionNumberForWrite(down, PATH, BARE, null), BARE);
  const typed = "---\npos: pos-5\n---\n# Forge\n";
  assert.equal(await positionNumberForWrite(down, PATH, typed, null), typed);
});

test("an app save: nothing to do asks nothing; off asks nothing", () => {
  const s = store();
  const committed = { text: "---\npos: pos-7\n---\n# Forge\n", etag: "e1" };
  assert.equal(stampPositionNumberAfterSave(s, PATH, committed, "---\npos: pos-7\n---\n# Forge\n", { workspaceSlug: "acme" }), null);
  assert.equal(stampPositionNumberAfterSave(store({ env: {} }), PATH, { text: BARE, etag: "e1" }, null, { workspaceSlug: "acme" }), null);
  assert.equal(stampPositionNumberAfterSave(s, "projects/x/about.md", { text: BARE, etag: "e1" }, null, { workspaceSlug: "acme" }), null);
  assert.equal(s.asks.length, 0);
});

test("an app save that brings a free typed number keeps it", async () => {
  const s = store();
  const work = stampPositionNumberAfterSave(s, PATH, { text: "---\npos: pos-5\n---\n# Forge\n", etag: "e1" }, null, { workspaceSlug: "acme" });
  assert.equal(await work, "kept");
  assert.deepEqual(s.asks, [{ ask: "positionHeld", id: "pos-5", path: PATH }]);
});
