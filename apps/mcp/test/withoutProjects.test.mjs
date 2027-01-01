// Projects deleted from the gateway and put back, over one workspace's stored data (SUPA-542;
// docs/decisions/app-and-console/app-removal.md). The middle build has neither `src/projects/` nor `packages/projects`:
// reaching either fails its import (`withoutApps.mjs`), so nothing here can be served by the app.
import assert from "node:assert/strict";
import { test } from "node:test";

import { INDEX_PATH } from "../src/apps/indexes.js";
import worker from "../src/index.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { inSwitched } from "./projectsSwitchedWorld.mjs";
import { gatewayWithoutApps } from "./withoutApps.mjs";

const about = (slug) => `projects/${slug}/about.md`;
const project = (title, lines = "status: to do") => `---\n${lines}\n---\n# ${title}\n\nWords.\n`;
const TEMPLATE = "id,step,type,owner,done when\nbrief,Write the brief,blocking,project owner,the brief exists\n";
const idIn = (text) => /^id: (\S+)$/m.exec(text)?.[1] ?? null;
const etagIn = (text) => /^etag: (\S+)/m.exec(text)[1];
const FORGE = { for: "Forge", check: true };

test("a gateway without Projects serves the workspace's ordinary work, and Projects put back finds everything it left", () =>
  inSwitched({ "projects/lifecycle.csv": TEMPLATE, "areas/plain.md": "# Plain\n" }, async (w) => {
    const post = async (path, body) => {
      const response = await w.post(path, body, w.token);
      const answer = await response.json();
      await w.settled();
      return { status: response.status, answer };
    };
    const does = async (path, body) => {
      const { status, answer } = await post(path, body);
      assert.equal(status, 200, `${path} ${JSON.stringify(answer)}`);
      return answer;
    };
    const edit = async (path, content) => w.write({ path, content, expected_etag: etagIn(await w.read(path)) });
    const told = async (name, args) => {
      const answer = await w.tool(name, args);
      assert.equal(answer.isError, false, `${name}: ${answer.text}`);
      await w.settled();
      return answer.text;
    };
    const open = (slug) => w.tool("write", { action: "open_project", args: { slug, title: slug, priority: "P2", builder: "Forge" } });
    const page = { folder: "projects", depth: 1, subfolders: true, indexed: true };

    await told("manage", { action: "area", args: { bind_bot: "forge" } });

    // Used.
    for (const slug of ["orbit", "comet"]) await w.write({ path: about(slug), content: project(slug) });
    assert.equal((await open("opened")).isError, false);
    await w.settled();
    const given = { orbit: idIn(await w.read(about("orbit"))), comet: idIn(await w.read(about("comet"))), opened: idIn(await w.read(about("opened"))) };
    assert.deepEqual(Object.values(given).sort(), ["ALICE-1", "ALICE-2", "ALICE-3"]);
    const words = () => Promise.all([about("comet"), about("opened"), "projects/opened/lifecycle.csv"].map(async (path) => (await w.read(path)).replace(/^(etag|document_id): .*\n/gm, "")));
    const before = await words();
    const listed = (answer) => answer.notes.map(({ path }) => path).sort();
    const shown = listed(await does("/files/folder-notes", page));

    // Deleted.
    await w.deploy(await gatewayWithoutApps());
    w.refused.length = 0;
    w.failed.length = 0;
    assert.deepEqual(await words(), before);
    const bare = await does("/files/folder-notes", page);
    assert.deepEqual(listed(bare), shown);
    assert.deepEqual(bare.sheets.filter((sheet) => typeof sheet.text !== "string"), [], "each sheet is read as stored");
    assert.deepEqual(await post("/files/projects", {}), { status: 409, answer: { error: "not_object" } });
    assert.deepEqual(await post(INDEX_PATH, { app: "projects", index: "workspace", version: 1 }), { status: 404, answer: { error: "unknown_index" } });
    assert.equal((await open("refused")).isError, true);
    assert.equal((await w.tool("fetch", { id: given.orbit })).isError, true, "an id is no note's name here");
    await told("orient", {});
    await told("orient", FORGE);
    await told("orient", { ...FORGE, work: true });
    await told("search", { query: "words" });
    await w.write({ path: about("made"), content: project("Made meanwhile") });
    await edit(about("orbit"), project("orbit, edited meanwhile", `id: ${given.orbit}\nstatus: in progress`));
    await edit("areas/plain.md", "# Plain, edited\n");
    await does("/files/copy", { from: about("comet"), to: about("comet-copy") });
    await w.alarm();
    assert.deepEqual(w.failed, [], "a job Projects left due is nobody's now, and stops nothing");
    assert.equal(idIn(await w.read(about("made"))), null, "nobody hands out numbers");
    assert.deepEqual(w.refused, [], "the object was never asked for what it doesn't have");

    // Put back.
    await w.deploy({ worker, WorkspaceStore });
    assert.deepEqual(await words(), before);
    assert.equal(idIn(await w.read(about("orbit"))), given.orbit);
    assert.match(await w.read(about("orbit")), /# orbit, edited meanwhile/);
    const passed = await w.tool("manage", { action: "project_ids", args: {} }, w.ownerToken);
    assert.equal(passed.isError, false, passed.text);
    await w.settled();
    const { complete, notes } = await does(INDEX_PATH, { app: "projects", index: "workspace", version: 1 });
    assert.equal(complete, true);
    const ids = Object.fromEntries(await Promise.all(notes.map(async ({ path }) => [path, idIn(await w.read(path))])));
    assert.deepEqual(Object.keys(ids).sort(), ["comet", "comet-copy", "made", "opened", "orbit"].map(about).sort());
    assert.deepEqual({ orbit: ids[about("orbit")], comet: ids[about("comet")], opened: ids[about("opened")] }, given);
    // No switch says when the app was gone, so the copy isn't told from its project: the owner is, and neither changes.
    assert.equal(ids[about("comet-copy")], given.comet);
    assert.match(passed.text, new RegExp(`${given.comet} by projects/comet(-copy)?/about\\.md and projects/comet(-copy)?/about\\.md`));
    assert.equal(ids[about("made")], "ALICE-4");
    assert.equal((await open("later")).isError, false);
    await w.settled();
    await w.alarm();
    assert.deepEqual(w.failed, []);
  }));

test("a step waiting on a bot is in its queue again once Projects is back, though the queue dropped it meanwhile", () =>
  inSwitched({ "projects/lifecycle.csv": TEMPLATE }, async (w) => {
    const queued = () => w.store.sql.exec("SELECT bot, thread_key FROM ws_bot_asks WHERE thread_key LIKE 'lifecycle:%'").toArray().map((row) => `${row.bot} ${row.thread_key}`);
    const checkIn = async () => {
      const answer = await w.tool("orient", FORGE);
      assert.equal(answer.isError, false, answer.text);
      await w.settled();
    };
    assert.equal((await w.tool("manage", { action: "area", args: { bind_bot: "forge" } })).isError, false);
    assert.equal((await w.tool("write", { action: "open_project", args: { slug: "opened", title: "Opened", priority: "P2", builder: "Forge" } })).isError, false);
    await w.settled();
    const before = queued();
    assert.deepEqual(before, ["forge lifecycle:brief"]);
    w.store.sql.exec("UPDATE ws_bot_asks SET at = at - ?", 15 * 86_400_000);
    await checkIn();
    assert.deepEqual(queued(), before, "Projects keeps a step however old it is");
    await w.deploy(await gatewayWithoutApps());
    await checkIn();
    assert.deepEqual(queued(), [], "with nobody keeping it, it ages out like any other");
    await w.deploy({ worker, WorkspaceStore });
    await checkIn();
    assert.deepEqual(queued(), before);
    const read = () => w.store.sql.exec("SELECT etag, said FROM ws_last_read").toArray();
    const after = read();
    assert.match(after[0].said, /^routing-/);
    await w.deploy({ worker, WorkspaceStore });
    await checkIn();
    assert.deepEqual(read(), after, "read again once, not at every start");
  }));
