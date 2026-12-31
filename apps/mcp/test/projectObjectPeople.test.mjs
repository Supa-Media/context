/**
 * Who Projects reaches from inside the real workspace object, read from the workspace's own cards, seats and person cards
 * (`packages/projects/object/projectObject.js` over `src/apps/objectHost.js` and `objectPeople.js`). The watches' own tests
 * hand them stand-ins for these; here the object does. Fake values only.
 *
 * Sabotage, confirmed, each caught here:
 *  1. `isMail` inverted in `objectHost.js`, or always false → "an assignee".
 *  2. `assistantOf` or `personOf` answering null in `projectObject.js` → "an assignee".
 *  3. `seatNamed` answering null in `projectLadderHere` → "an owner written as a seat".
 *  4. `people` handed to the stall watch with `standInOf` answering null → "a late project".
 *  5. `people` handed to the lifecycle watch with `seatedAt`, `named` or `botOf` answering null, or its `props` → "a step".
 *  6. `seatActor` left out of `objectHost.js` → "a step".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { projectsOnHere } from "./helpers/projectsOn.mjs";
import { cardText, objectOf } from "./texBotsWorld.mjs";

const HOUR = 3_600_000;
const bot = (name) => cardText({ holder: name, mail_name: name.toLowerCase(), bot: name.toLowerCase(), system: null });
const NOTES = {
  "bots/nora/aide/about.md": bot("Aide"),
  "bots/nora/keeper/about.md": bot("Keeper"),
  "areas/people/nora.md": "---\nkind: person\nname: Nora Quill\naka: The Founder\ndelegate: Aide\ndead_letter: Keeper\n---\n",
  "areas/people/ben.md": "---\nkind: person\ndelegate: Tex\n---\n",
  "organization/positions/pos-3/about.md": "---\nid: pos-3\nkind: bot\nholder: Keeper\nactor: keeper\n---\n",
  "organization/positions/pos-4/about.md": '---\nid: pos-4\ntitle: Maker\nkind: bot\nactor: "[[bots/nora/aide/about]]"\n---\n',
};

async function world(t) {
  t.mock.method(console, "log", () => {});
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));
  const w = await objectOf("ws_fake", { lines: { system: null }, env: { CONTEXT_POSITION_ACTOR_LINKS: "on" } });
  projectsOnHere(w.store.sql);
  w.store.members.setMeta("identity", { kind: "personal", slug: "nora" });
  const folders = new Set(["projects/a", "projects/a/mail/x", ...Object.keys(NOTES)].flatMap((path) => path.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"))).filter((path) => !path.endsWith(".md")));
  w.store.rows.put([...folders].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  let n = 10;
  for (const [path, text] of Object.entries(NOTES)) await w.put(n++, path, text);
  await w.settle();
  return { ...w, projects: w.store.apps.of("projects").app };
}

test("an assignee who is a person reaches their assistant, and Tex's person is asked themselves; a mail note asks nobody", async (t) => {
  const w = await world(t);
  const given = async (n, path, who) => {
    const id = await w.put(n, path, `---\nstatus: in progress\nassignee: ${who}\n---\n`);
    w.store.onTreeChange({ paths: [path] });
    await w.settle();
    return w.store.sql.exec("SELECT assignee, bot FROM ws_assignee_routes WHERE note_id = ?", id).toArray().map((row) => [row.assignee, row.bot]);
  };
  assert.deepEqual(await given(30, "projects/a/about.md", "The Founder"), [["nora", "aide"]]);
  assert.deepEqual(await given(31, "projects/b/about.md", '"@ben"'), [["ben", "tex"]]);
  assert.deepEqual(await given(32, "projects/a/mail/about.md", "Nora Quill"), []);
});

test("an owner written as a seat is the bot in it", async (t) => {
  const { projects } = await world(t);
  assert.deepEqual(projects.projectLadder({ owner: "pos-4" }, "projects/a/about.md"), ["aide", "keeper"]);
});

test("a late project of a person's goes to their assistant, then an hour on to whoever gets what their bots left", async (t) => {
  const w = await world(t);
  const due = Date.now() + HOUR;
  await w.put(30, "projects/a/about.md", `---\nstatus: in progress\nowner: "@nora"\n---\n\n## Timeline\n\`\`\`csv\nstep,owner,due\nship,Nora,${new Date(due).toISOString()}\n\`\`\`\n`);
  await w.settle();
  const alerted = () => w.projects.projectStalls.stalls().map((each) => [each.ownerBot, each.deadBot]);
  w.projects.projectStalls.run(due + HOUR);
  assert.deepEqual(alerted(), [["aide", null]]);
  w.projects.projectStalls.run(due + 3 * HOUR);
  assert.deepEqual(alerted(), [["aide", "keeper"]]);
});

test("a step reaches the bot in the seat it names, and a person's step their assistant", async (t) => {
  const w = await world(t);
  await w.put(30, "projects/a/about.md", "---\nstatus: in progress\n---\n");
  const asked = async (text) => {
    w.store.rows.put([{ id: "row-31", noteId: "0199a000-0000-7000-8000-000000000031", path: "projects/a/lifecycle.csv", kind: "file", etag: `e${text.length}`, at: Date.now() }]);
    w.projects.lifecycleAsks.saved({ path: "projects/a/lifecycle.csv", text });
    return w.store.sql.exec("SELECT step, bot FROM ws_lifecycle_asks ORDER BY step").toArray().map((row) => [row.step, row.bot]);
  };
  assert.deepEqual(await asked("id,step,type,owner,approvers,state\nbrief,Write it,blocking,Nora Quill,,active\n"), [["brief", "aide"]]);
  assert.deepEqual(await asked("id,step,assignee,depends_on,state,prompt\nbuild,Build it,position:pos-3,,active,Build\ncheck,Check it,position:pos-4,,active,Check\n"), [["build", "keeper"], ["check", "aide"]]);
  await w.put(30, "projects/a/about.md", "---\nstatus: parked\n---\n", 3);
  w.projects.lifecycleAsks.treeChanged({ paths: ["projects/a/about.md"] });
  assert.deepEqual(w.store.sql.exec("SELECT step FROM ws_lifecycle_asks").toArray(), [], "a parked project asks nobody");
});
