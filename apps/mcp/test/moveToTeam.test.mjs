// `toTeam` on a move's answer (src/workspaceStore/moveToTeam.js): whether everything it moved is the team's where it
// landed, by the rules the object holds after the move. The gateway tells a team's change list of a move only on it.
import { test } from "node:test";
import assert from "node:assert/strict";

import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { WS, OWNER, TEAM, SET_ROWS, objectStore, setOf, push } from "./moveWrites.helpers.mjs";

async function ask(store, op, fields) {
  const response = await serveWorkspaceStore(store, new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
    body: JSON.stringify({ workspaceId: WS, ...OWNER, ...fields }),
  }));
  const answer = await response.json();
  assert.equal(answer.ok, true, JSON.stringify(answer));
  return answer;
}

/** The workspace of the move tests, with a team folder of its own setting inside the private `projects/secret`, trashed. */
async function world() {
  const { store } = objectStore();
  store.rows.put([{ id: "row-shown", path: "projects/secret/Layoffs", kind: "folder", at: 1 }]);
  await push(store, setOf(5, [...SET_ROWS, { token: "row-shown", kind: "folder", path: "projects/secret/Layoffs", base: "team", grantees: [] }]));
  await ask(store, "ws.write.trash", { path: "projects/secret/Layoffs" });
  // The rule stays at the old name for Restore, which is what makes that name look like the team's.
  assert.ok(store.rows.rules("member").folders.some(({ prefix, visibility }) => prefix === "projects/secret/Layoffs" && visibility === "team"));
  return store;
}
const NOTE = "projects/team-note.md";

for (const [what, from, to, toTeam, caller = OWNER] of [
  ["a team note renamed beside itself", NOTE, "projects/renamed.md", true],
  ["a teammate's rename", NOTE, "projects/renamed.md", true, TEAM],
  ["a private note renamed", "projects/plan.md", "projects/renamed.md", false],
  ["a team note put in a private folder", NOTE, "projects/secret/note.md", false],
  ["a team note put in a folder named as a trashed team one", NOTE, "projects/secret/Layoffs/note.md", false],
  ["a team folder given the name of a trashed team one", "projects/launch", "projects/secret/Layoffs", false],
  ["a team folder renamed beside itself", "projects/launch", "projects/landed", true],
]) {
  test(`${what}: ${toTeam ? "the team sees it there" : "the team does not see it there"}, alone and in a list`, async () => {
    assert.equal((await ask(await world(), "ws.write.move", { from, to, ...caller })).toTeam, toTeam);
    assert.equal((await ask(await world(), "ws.write.moveMany", { moves: [{ from, to }], ...caller })).toTeam, toTeam);
  });
}

test("one private landing in a list is enough to hold the whole list back", async () => {
  const moves = [{ from: "projects/launch", to: "projects/landed" }, { from: NOTE, to: "projects/secret/note.md" }];
  assert.equal((await ask(await world(), "ws.write.moveMany", { moves })).toTeam, false);
});
