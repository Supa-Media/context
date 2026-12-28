/**
 * A converted page's original, for somebody who loses the note: they can no longer open it, list it or find it in
 * search, however the note was taken from them (`src/workspaceStore/pageCopies.js`), and whoever took it is told where
 * the original did not follow (`src/notes/originalsTold.js`). Through the gateway's own door over a real workspace
 * object. Nora owns the workspace, Kim edits and Lee reads. Every page is made up.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { originalsLine } from "../src/notes/originalsTold.js";
import { copyAt, DINNER, noteAt, page, world } from "./convertPagesWorld.mjs";

const NOTE = noteAt(DINNER);
const COPY = copyAt(DINNER);

async function converted() {
  const w = await world({ [DINNER]: page("Dinner") });
  const said = await w.convert({ dry_run: false });
  assert.equal(said.totals.pages, 1, said.text);
  for (const who of ["kim", "lee"]) assert.equal((await w.read(who, COPY)).isError, false, `${who} opens the team's original`);
  return w;
}

/** Neither Kim nor Lee opens `path`, or finds it by listing, by name or by its words. */
async function lost(w, path) {
  const nothing = await w.read("kim", "archive/pages/never-there.md");
  for (const who of ["kim", "lee"]) {
    assert.deepEqual(await w.read(who, path), nothing, who);
    for (const [tool, args] of [["list_notes", {}], ["list_notes", { prefix: "archive/" }], ["search_notes", { query: "archive/**/dinner*", glob: true }], ["search_notes", { query: "Lantern", prefix: "archive/" }]]) {
      assert.ok(!(await w.tool(who, tool, args)).text.includes(path), `${who} ${tool} ${JSON.stringify(args)}`);
    }
  }
}

for (const [how, take] of [
  ["made private", (w) => w.tool("nora", "set_visibility", { path: NOTE, visibility: "private" })],
  ["its folder made private", async (w) => {
    const asked = { path: "areas/plans", visibility: "private" };
    const etag = (await w.tool("nora", "set_folder_visibility", { ...asked, dry_run: true })).text.match(/^privacy_etag: (\S+)$/m)?.[1];
    return w.tool("nora", "set_folder_visibility", { ...asked, expected_privacy_etag: etag });
  }],
]) {
  test(`a note ${how}: whoever loses it loses its original, and opened again it brings nothing back`, async () => {
    const w = await converted();
    const said = await take(w);
    assert.equal(said.isError, false, said.text);
    assert.equal((await w.read("kim", NOTE)).isError, true, "Kim lost the note");
    await lost(w, COPY);
    assert.doesNotMatch(said.text, /original/, "nothing to tell: it followed");
    assert.equal((await w.read("nora", COPY)).isError, false, "its owner still opens it");
    const back = await w.tool("nora", "set_visibility", { path: NOTE, visibility: "team", confirm_team_publish: true });
    assert.equal(back.isError, false, back.text);
    assert.equal((await w.read("kim", NOTE)).isError, false, "Kim has the note again");
    await lost(w, COPY);
  });
}

test("a page is left as it is where its original cannot be tied to it", async () => {
  const w = await world({ [DINNER]: page("Dinner") });
  const object = w.env.WORKSPACE_STORE.get(w.env.WORKSPACE_STORE.idFromName("workspace:wTeam"));
  const asked = object.fetch.bind(object);
  object.fetch = async (input, init) => {
    const request = new Request(input, init);
    return new URL(request.url).pathname === "/ws.write.pageCopy" ? Response.json({ ok: false, code: "NOT_READY" }) : await asked(request);
  };
  const said = await w.convert({ dry_run: false });
  assert.equal(said.totals.pages, 0, said.text);
  assert.match(said.text, /could not be tied/);
  assert.notEqual(w.textAt(DINNER), null);
  assert.equal(w.textAt(NOTE), null);
  assert.equal((await w.read("kim", COPY)).isError, true, "an untied copy is never left readable to an editor");
  assert.match((await w.read("nora", COPY)).text, /^visibility: private$/m, "the refused copy stays private until a later tie");
});

test("a workspace not served by its object keeps a refused tie's copy private too", async () => {
  const w = await world({ [DINNER]: page("Dinner") });
  const said = await w.direct({ dry_run: false }, (store) => {
    Object.defineProperty(store, "objectReading", { value: { ...store.objectReading, home: "control" }, configurable: true });
  });
  assert.match(said, /could not be tied/);
  assert.notEqual(w.textAt(DINNER), null);
  assert.equal(w.textAt(NOTE), null);
  assert.equal((await w.read("kim", COPY)).isError, true);
  assert.match((await w.read("nora", COPY)).text, /^visibility: private$/m);
});

test("what is said names an original to an owner alone", () => {
  const open = { open: 1, paths: [COPY] };
  assert.match(originalsLine(open, true), /archive\/pages\/areas\/plans\/dinner\.page\.md/);
  assert.doesNotMatch(originalsLine(open, false), /dinner/);
  assert.match(originalsLine({ open: 7, paths: Array(7).fill(COPY) }, true), /and 2 more/);
  assert.equal(originalsLine({ open: 0, paths: [] }, true), null);
});
