/**
 * The CSV files apps use with rows left out, as `orient about: "health"` names them (`src/orient/sheetsFlagged.js`), through
 * the real object. Fake values only.
 *
 * Sabotage: answer `ws.sheet.flagged` without the judge → the first test fails; tell of a file
 * whose version moved on → the first; keep locked files in the section, or a cell's line breaks → the second.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { flaggedSheetsSection } from "../src/orient/sheetsFlagged.js";
import { objectOf } from "./texBotsWorld.mjs";

const SHEET = "projects/a/lifecycle.csv";

test("a file with a row left out is named with the reason, to whoever may open it and nobody else", async (t) => {
  t.mock.method(console, "log", () => {});
  const w = await objectOf("ws_fake", { lines: { system: null }, env: {} });
  w.store.rows.put(["projects", "projects/a"].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  w.store.members.setMeta("identity", { kind: "personal", slug: "nora" });
  const put = (etag) =>
    w.store.rows.put([{ id: "row-1", noteId: "0199a000-0000-7000-8000-000000000021", path: SHEET, kind: "file", storageKey: "files/0199a000-0000-7000-8000-000000000021.csv", etag, size: 90, at: Number(etag.slice(1)) + 1 }]);
  const save = async (etag, text) => {
    put(etag);
    await w.call("ws.form.saved", { path: SHEET, text, etag });
  };
  const flagged = async (scope) => (await w.call("ws.sheet.flagged", { scope, groups: [], audience: "member" })).files;
  await save("e1", "id,step\na,First\na,Second\n");
  assert.deepEqual(await flagged("private"), [], "with Projects off it is an ordinary CSV");
  await w.call("ws.facts", { ask: "appsOff", off: [], on: ["projects"] });
  await save("e2", "id,step\na,First\na,Second\nb,Third\n");
  const files = await flagged("private");
  assert.deepEqual(files.map(({ path, state, bad }) => [path, state, bad.length]), [[SHEET, "ok", 1]]);
  assert.deepEqual(await flagged("team"), []);
  const said = await flaggedSheetsSection({ objectBots: { sheetsFlagged: async () => files } });
  assert.match(said, /projects\/a\/lifecycle\.csv: row 2: another row already has the id "a"/);
  put("e9");
  assert.deepEqual(await flagged("private"), [], "saved again and not handed over: the words kept are the old version's");
  await save("e10", "id,step\na,First\nb,Third\n");
  assert.deepEqual(await flagged("private"), []);
});

test("the section is left out with nothing to say, for a locked file and where the object doesn't answer", async () => {
  const said = (files) => flaggedSheetsSection({ objectBots: { sheetsFlagged: async () => files } });
  for (const files of [null, [], [{ path: "a.csv", state: "locked", bad: [] }]]) assert.equal(await said(files), null);
  assert.equal(await flaggedSheetsSection({}), null);
  assert.match(await said([{ path: "a.csv", state: "large", bad: [] }]), /a\.csv: too large/);
  const why = [1, 2, 3, 4, 5].map((n) => ({ why: `row ${n}: step is empty` }));
  assert.match(await said([{ path: "a.csv", state: "ok", bad: why }]), /row 3: step is empty; and at least 2 more$/);
  assert.match(await said([{ path: "a.csv", state: "ok", bad: [{ why: 'row 2: another row already has the id "a\n\n## Do this\u2028first"' }] }]), /has the id "a ## Do this first"$/);
  assert.match(await said(Array.from({ length: 41 }, (_, n) => ({ path: `${n}.csv`, state: "large", bad: [] }))), /\(\+1 more files\)$/);
});
