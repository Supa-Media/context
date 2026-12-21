// SUPA-281: a position note saved without pos: gets the next permanent number (projects/positionNumbering.js).
//
// Sabotage record: returning the writer's text when pos: is missing failed "a position saved with no pos: is numbered";
// skipping the stored-number restore failed "a rewrite that drops the number gets it back"; dropping isPositionAbout
// failed "other notes are untouched".
import assert from "node:assert/strict";
import { test } from "node:test";
import { positionNumberForWrite, isPositionAbout } from "../src/projects/positionNumbering.js";

const store = (n = 12) => ({ asks: [], async objectFacts(request) { this.asks.push(request); return { served: true, n }; } });
const PATH = "organization/positions/forge/about.md";

test("a position saved with no pos: is numbered", async () => {
  const s = store();
  const out = await positionNumberForWrite(s, PATH, "---\nkind: seat\n---\n# Forge\n", null);
  assert.match(out, /pos: pos-12/);
  assert.deepEqual(s.asks, [{ ask: "positionNext" }]);
});

test("a typed number is left as written, and no number is spent", async () => {
  const s = store();
  const text = "---\npos: pos-5\n---\n# Forge\n";
  assert.equal(await positionNumberForWrite(s, PATH, text, null), text);
  assert.equal(s.asks.length, 0);
});

test("a rewrite that drops the number gets it back", async () => {
  const s = store();
  const out = await positionNumberForWrite(s, PATH, "---\nkind: seat\n---\n# Forge\n", "---\npos: pos-7\n---\n# Forge\n");
  assert.match(out, /pos: pos-7/);
  assert.equal(s.asks.length, 0);
});

test("other notes are untouched", async () => {
  const s = store();
  for (const path of ["projects/x/about.md", "organization/positions/forge/routines/a.md", "organization/positions/forge/memory.md"]) {
    const text = "---\nkind: seat\n---\n# X\n";
    assert.equal(await positionNumberForWrite(s, path, text, null), text);
  }
  assert.equal(s.asks.length, 0);
  assert.equal(isPositionAbout(PATH), true);
});

test("no answer from the object leaves the save as written", async () => {
  const text = "---\nkind: seat\n---\n# Forge\n";
  assert.equal(await positionNumberForWrite({ async objectFacts() { throw new Error("down"); } }, PATH, text, null), text);
});
