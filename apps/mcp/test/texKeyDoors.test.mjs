/**
 * No ordinary door opens a Tex key: the tools that take a path, a prefix or a query, and the app's file routes, asked
 * for what a bot's store and a person's own Tex hold (`tex/<owner>/...`, `src/store/texRouting.js`; SUPA-367). Through
 * the front door, on real grants. A share link's door is asked, but the control plane here answers it nothing.
 *
 * Sabotage, each applied alone, seen to fail the named case and reverted (2026-12-24):
 *  1. A bot's key opened by its own workspace's store -> "a bot's store by its key" fails (`read_file` asked it).
 *  2. Any person's key opened by any workspace's store -> "a person's own Tex by its key" fails (`read_file` asked it).
 * Tex keys left out of `isPlumbing` alone fails neither: the id layer and the folder's access still refuse.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import worker from "../src/index.js";
import { gatewayTexStore } from "../src/texStore/wire.js";
import { createWorkerCtx } from "./workerCtx.mjs";
import { LEDGER_BOT, memoryBucket, noteId, run, said, world } from "./botStoreWorld.mjs";

/** The app's own routes that take a note's path. */
const routes = (path, to) => [
  ["/files/read", { path }], ["/files/read-many", { paths: [path] }], ["/files/attachment", { note: path, leaf: "chart.png" }], ["/files/comments", { workspaceId: "wsTeam", follow: { path, mode: "subscribe" } }], ["/files/comments", { workspaceId: "wsTeam", check: { path, names: ["lin"] } }],
  ["/files/visibility", { path, visibility: "team" }], ["/files/copy", { from: path, to }], ["/files/duplicate", { path }], ["/files/write", { workspaceId: "wsTeam", path, text: "# Mine\n" }], ["/files/move", { from: path, to }], ["/files/trash", { path }],
];
/** Every ordinary door, given an owner's folder in the Tex keys (`tex/<owner>`): the folder, a note's key in it by its id `n`, and more `keys`. */
const doors = (root, { n = 40, keys = [] } = {}) => {
  const key = `${root}/notes/${noteId(n)}.md`;
  const each = [...keys, key, key.replace(".md", ".csv"), key.replace(".md", ".png"), `${root}/ledger/texts.json`, `/${key}`, `./${key}`, `bots/../${key}`];
  return [
    ...each.flatMap((path) => [
      ["read_note", { path }], ["read_notes", { paths: [path, "bots/plan.md"] }], ["fetch", { id: path }], ["read_file", { path: path.replace(/[a-z]+$/, "csv") }], ["related_notes", { path }],
      ["write_note", { path, content: "# Mine\n" }], ["write_note", { path, edits: [{ old: "Kept", new: "Mine" }] }], ["write_note", { path, mail: { text: "hi" } }], ["write", { path, content: "# Mine\n" }],
      ["archive_note", { path }], ["move_note", { source: path, destination: "bots/taken.md" }], ["move_note", { source: "bots/plan.md", destination: path }], ["set_visibility", { path, visibility: "team" }], ["create_link", { path }],
      ...routes(path, "bots/taken.md"),
    ]),
    ...[root, `${root}/`, `${root}/notes`, `${root}/notes/`, "tex/", root.slice(0, root.indexOf(":") + 1)].flatMap((path) => [
      ["list_notes", { prefix: path }], ["fetch", { id: path }], ["search", { query: "quokka", args: { prefix: path } }], ["search_notes", { query: "quokka", prefix: path }], ["search_notes", { grep: "quokka", prefix: path }], ["search_notes", { glob: "**/*", prefix: path }],
      ["search_notes", { glob: `${path}*` }], ["set_folder_visibility", { path, visibility: "team", dry_run: true }], ["/files/folder-notes", { folder: path }],
    ]),
    ["search", { query: "quokka" }], ["search_notes", { query: "quokka" }], ["search_notes", { grep: "quokka" }], ["search_notes", { glob: "**/*" }],
    ["list_notes", {}], ["list_changes", {}], ["orient", {}], ["/files/tree", {}], ["/files/trash-list", {}], ["/files/mail", {}],
  ];
};
const SAID = "the quokka secret";

/** The world, with a note everyone in the team may read, and the bucket its backup copies go to. */
async function open(t) {
  const w = await world();
  t.after(memoryBucket());
  const plan = noteId(30);
  w.team.store.rows.put([{ id: "f-plan", path: "bots/plan.md", kind: "file", at: 2, storageKey: `notes/${plan}.md`, noteId: plan, etag: "e" }]);
  await w.team.store.objects.put(`notes/${plan}.md`, "# Plan\n\nThe quokka plan.\n");
  /** One door asked, at a workspace's address: the status and the whole answer. */
  const ask = async (token, [name, args], slug = "wsteam") => {
    const route = name.startsWith("/");
    const body = route ? args : { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
    const response = await worker.fetch(new Request(`https://mcp.context.test/@${slug}${route ? name : "/mcp"}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), w.env, createWorkerCtx().ctx);
    return `${response.status} ${await response.text()}`;
  };
  const lin = await w.token("lin", "wsTeam", "editor", { full: false, clientId: "context_console" });
  const ada = await w.token("ada", "wsTeam", "owner", { clientId: "context_console" });
  // The same doors do open on a note both may read, and each route's ask is one it takes.
  for (const token of [lin, ada]) {
    for (const door of [["read_note", { path: "bots/plan.md" }], ["fetch", { id: "bots/plan.md" }], ["search_notes", { grep: "quokka" }], ["/files/read", { path: "bots/plan.md" }]]) assert.match(await ask(token, door), /quokka plan/, door[0]);
    assert.match(await ask(token, ["list_notes", { prefix: "bots/" }]), /bots\/plan\.md/);
  }
  return { w, ask, lin, ada };
}

/** An answer without its times, and with each of `ids` named alike. */
const steady = (text, ids) => ids.reduce((held, id) => held.replaceAll(id, "<id>"), text).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<at>").replace(/"?(?:took|ms|commit)"?:\s*\d+/g, "<ms>");

test("no ordinary door reaches a bot's store by its key, for a colleague or for the workspace's owner", async (t) => {
  const { w, ask, lin, ada } = await open(t);
  // The bot's chat, and a note in its store under the shape a row's key would have.
  await run(w).value({ op: "append", chat: "texts", entries: [said("t1", SAID)] });
  await gatewayTexStore(w.env)(`bot:wsTeam:${LEDGER_BOT}`).put(`notes/${noteId(40)}.md`, `# Kept\n\n${SAID}\n`);
  w.bots.asked.length = 0;
  for (const [who, token] of Object.entries({ lin, ada })) {
    const absent = doors(`tex/bot:wsTeam:${noteId(77)}`);
    for (const [index, door] of doors(`tex/bot:wsTeam:${LEDGER_BOT}`).entries()) {
      const label = `${who} ${JSON.stringify(door)}`;
      const answer = await ask(token, door);
      assert.doesNotMatch(answer, new RegExp(SAID), label);
      assert.doesNotMatch(answer, /unknown argument|takes args/, `${label}: the door was never asked`);
      assert.deepEqual(w.bots.asked, [], `${label} asked the bot's store`);
      const ids = [LEDGER_BOT, noteId(77)];
      assert.equal(steady(answer, ids), steady(await ask(token, absent[index]), ids), `${label}: not the answer for a bot with no store`);
    }
  }
  for (const door of [...routes("bots/plan.md", "bots/copy.md"), ["/files/folder-notes", { folder: "bots" }]]) assert.doesNotMatch(await ask(ada, door), /^400|invalid/, door[0]);
});

test("no ordinary door reaches a person's own Tex by its key, for a colleague or a stranger", async (t) => {
  const { w, ask, lin } = await open(t);
  // Ada's personal workspace, with her Tex's notes and bookkeeping in its object; and the shared workspace's own.
  const own = await w.workspace("p-ada", [], [["ada", "owner"]]);
  own.store.rows.put([{ id: "f-own", path: "bots/own.md", kind: "file", at: 2, storageKey: `notes/${noteId(31)}.md`, noteId: noteId(31), etag: "e" }]);
  await own.store.objects.put(`notes/${noteId(31)}.md`, "# Own\n\nThe quokka of her own.\n");
  const held = {};
  const kept = async (owner) => (await gatewayTexStore(w.env)(owner).list({ prefix: "" })).objects.map((object) => `${object.key} ${object.etag}`);
  for (const owner of ["person:p-ada", "person:wsTeam"]) {
    for (const key of [`notes/${noteId(40)}.md`, `notes/${noteId(40)}.csv`, `notes/${noteId(40)}.png`, "state/agent/history/texts.json", "state/agent/runs/a.json"]) await gatewayTexStore(w.env)(owner).put(key, `# Kept\n\n${SAID}\n`);
    held[owner] = await kept(owner);
  }
  const mallory = await w.token("mallory", "wsOther", "owner", { clientId: "context_console" });
  const agent = await w.token("lin", "wsTeam", "editor", { full: false, clientId: "claude", letter: "c" });
  // Her own address does open, for her: a refusal below is the reader's, not a workspace that is not there.
  const ada = await w.token("ada", "wsTeam", "owner", { clientId: "context_console", letter: "d", home: "p-ada" });
  assert.match(await ask(ada, ["read_note", { path: "bots/own.md" }], "ada"), /quokka of her own/);
  const readers = [["lin", lin, "wsteam"], ["lin", lin, "ada"], ["lin's AI client", agent, "wsteam"], ["a stranger", mallory, "wsother"], ["a stranger", mallory, "wsteam"], ["a stranger", mallory, "ada"]];
  for (const owner of ["person:p-ada", "person:wsTeam"]) {
    const [there, absent] = [doors(`tex/${owner}`, { keys: [".context/agent/history/texts.json", ".context/agent/runs/a.json"] }), doors(`tex/${owner}`, { n: 78, keys: [".context/agent/history/other.json", ".context/agent/runs/b.json"] })];
    for (const [who, token, slug] of readers) {
      for (const [index, door] of there.entries()) {
        const label = `${who} at @${slug} ${JSON.stringify(door)}`;
        w.spaces.texAsked.length = 0;
        const answer = await ask(token, door, slug);
        assert.doesNotMatch(answer, new RegExp(SAID), label);
        assert.deepEqual(w.spaces.texAsked.filter((each) => each.startsWith("person:p-ada ")), [], `${label} asked Ada's Tex`);
        // A few tools look up a path before they judge it. In the reader's own workspace that is a `head`, and never more.
        assert.deepEqual(w.spaces.texAsked.filter((each) => !each.endsWith(" head")), [], `${label} read or changed Tex's store`);
        const ids = [noteId(40), noteId(78), "texts.json", "other.json", "texts.csv", "other.csv", "runs/a.", "runs/b."];
        assert.equal(steady(answer, ids), steady(await ask(token, absent[index], slug), ids), `${label}: not the answer for a key that holds nothing`);
      }
    }
    assert.deepEqual(await kept(owner), held[owner], "nothing of it changed");
  }
});
