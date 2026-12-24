/**
 * A conversion, and its undo, while the control plane's access pushes are behind it (SUPA-286). A run renames notes one
 * after another, and each rename can bring a push the control plane read before it took that rename
 * (`src/workspaceStore/pushBehind.js`). Whatever arrives, and in whatever order, a person who could not open the page
 * can neither open nor find its note, its copy, or the page put back.
 *
 * Nora owns the workspace, Kim edits and Lee reads. Every page is made up.
 *
 * ## Sabotage record
 *
 * Applied, this file run, the checks seen failing, then reverted.
 *
 *   the push not caught up (`serveAccess.js` without `catchUpPush`) → every case fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { copyAt, DINNER, noteAt, page, SECRET, world } from "./convertPagesWorld.mjs";

const HIDDEN = [1, 2, 3].map((n) => `areas/plans/secret-${n}.page.md`);

/** What the control plane would push if it read the workspace now, and `send`, which delivers it as the newest push. */
function readNow({ team }) {
  // The control plane names every row where it stands when it is read, in the set as in the rules.
  const held = team.access.set();
  const liveOf = team.access.liveOf();
  const set = { ...held, rows: held.rows.map((row) => ({ ...row, path: liveOf(row) })) };
  const at = Date.now();
  const rules = Object.fromEntries(["member", "guest"].map((who) => [who, team.access.render(who)]));
  return async () => {
    const version = Math.max(Date.now(), team.access.version(), team.access.minted() ?? 0) + 1;
    const body = { workspaceId: "wTeam", rows: [], removed: [], at, access: { ...set, version }, rules: Object.fromEntries(Object.entries(rules).map(([who, rendered]) => [who, { ...rendered, etag: `p.${version}`, accessVersion: version }])) };
    const response = await serveWorkspaceStore(team, new Request("https://ws.test/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) }, body: JSON.stringify(body) }));
    assert.equal(response.status, 200);
    assert.equal(team.access.version(), version, "the push was taken");
  };
}

/** Neither Kim nor Lee can open any of these pages, notes and copies, or find one. */
async function closed(w, pages, when) {
  const nothing = await w.read("kim", "areas/plans/never-there.md");
  for (const who of ["kim", "lee"]) {
    for (const path of pages.flatMap((name) => [name, noteAt(name), copyAt(name)])) assert.deepEqual(await w.read(who, path), nothing, `${when}: ${who} ${path}`);
    for (const [tool, args] of [["list_notes", {}], ["search_notes", { query: "secret", glob: true }], ["search_notes", { query: "secret offer" }]]) {
      assert.doesNotMatch((await w.tool(who, tool, args)).text, /secret-[\w]+\.(page\.)?md/, `${when}: ${who} ${tool}`);
    }
  }
}

for (const [name, pages, limits] of [["one page", [SECRET], [20]], ["several pages", HIDDEN, [20]], ["a run cut short by its limit", HIDDEN, [2, 20]]]) {
  test(`${name}: pushes read before the conversion or its undo leave private pages private`, async () => {
    const w = await world(Object.fromEntries([DINNER, ...pages].map((path) => [path, page(path === DINNER ? "Dinner" : "Secret offer")])));
    for (const path of pages) await w.hide(path);
    for (const undo of [false, true]) {
      const early = readNow(w);
      for (const limit of limits) {
        const between = readNow(w);
        const said = await w.convert({ dry_run: false, undo, limit });
        assert.equal(said.isError, false, said.text);
        await closed(w, pages, `undo ${undo}, before a push`);
        await between();
        await closed(w, pages, `undo ${undo}, limit ${limit}, after a push`);
      }
      await early();
      await closed(w, pages, `undo ${undo}, after the oldest push`);
      for (const path of pages) assert.notEqual(w.textAt(undo ? path : noteAt(path)), null, `${path} was ${undo ? "put back" : "converted"}`);
      assert.equal((await w.read("kim", undo ? DINNER : noteAt(DINNER))).isError, false, "the team's own page stays the team's");
    }
  });
}
