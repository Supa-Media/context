// What turning Projects off stops, what it leaves running, and that turning it back on loses nothing (SUPA-542;
// docs/decisions/app-and-console/app-removal.md). Through the Worker, a real workspace object and a files bucket that
// holds the switch. Fake values only.
import { appDb } from "../src/apps/objectDb.js";
import test from "node:test";
import assert from "node:assert/strict";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { appsOff } from "../src/workspaceStore/appsOff.js";
import worker from "../src/index.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { readEnablement } from "../src/plugins/enablement.js";

import { projectsOnFile } from "./helpers/projectsOn.mjs";

let inSwitched = null;
let skip = false;
try {
  await import("node:sqlite");
  ({ inSwitched } = await import("./projectsSwitchedWorld.mjs"));
} catch (error) {
  if (error?.code !== "ERR_UNKNOWN_BUILTIN_MODULE") throw error;
  skip = "node:sqlite is not in this Node";
}

const TEMPLATE = "id,step,type,owner,done when\nbrief,Write the brief,blocking,project owner,the brief exists\nlive,Go live,blocking,project owner,it is live\n";
const FACTS = "status: in progress\npriority: P2\nestimate: 3 hours\nbuilder: Forge";
const ABOUT = "projects/orbit/about.md";
const SHEET = "projects/orbit/lifecycle.csv";
const project = (title, lines = "status: to do") => `---\n${lines}\n---\n# ${title}\n\nWords.\n`;

/** `many` ordinary notes landed in the workspace's object, as an import leaves them. */
async function imported(w, many) {
  for (let n = 0; n < many; n += 1) {
    const storageKey = `notes/0199b000-0000-7000-8000-${String(n).padStart(12, "0")}.md`;
    const { etag } = await w.store.objects.put(storageKey, `# Import ${n}\n`);
    w.store.rows.put([{ id: `i${n}`, path: `areas/import-${n}.md`, noteId: storageKey.slice(6, -3), storageKey, etag, uploaded: 1, size: 12, kind: "file", at: 3 }]);
  }
}
const idIn = (text) => /^id: (\S+)$/m.exec(text)?.[1] ?? null;
const missing = async (w, path) => (await w.tool("fetch", { id: path })).isError;

test("off: a new project gets no number, owner or lifecycle, from a tool or the app, for one read of the switch", { skip }, () =>
  inSwitched({ "projects/lifecycle.csv": TEMPLATE }, async (w) => {
    await w.turn(false);
    assert.equal(await w.reads(() => w.write({ path: ABOUT, content: project("Orbit") })), 1);
    assert.equal(await w.reads(() => w.app("projects/comet/about.md", project("Comet"))), 1);
    for (const folder of ["orbit", "comet"]) {
      const text = await w.read(`projects/${folder}/about.md`);
      assert.match(text, /^# /m);
      assert.equal(idIn(text), null, folder);
      assert.doesNotMatch(text, /^owner:/m, folder);
      assert.equal(await missing(w, `projects/${folder}/lifecycle.csv`), true, folder);
    }
    // An ID typed by hand is the person's own words, and stays as written.
    await w.write({ path: "projects/typed/about.md", content: project("Typed", "id: ALICE-7\nstatus: to do") });
    assert.equal(idIn(await w.read("projects/typed/about.md")), "ALICE-7");
  }));

test("on: the same saves are numbered, owned and started, and other saves never read the switch", { skip }, () =>
  inSwitched({ "projects/lifecycle.csv": TEMPLATE }, async (w) => {
    assert.equal(await w.reads(() => w.write({ path: ABOUT, content: project("Orbit") })), 1);
    assert.equal(await w.reads(() => w.app("projects/comet/about.md", project("Comet"))), 1);
    for (const folder of ["orbit", "comet"]) {
      assert.match(idIn(await w.read(`projects/${folder}/about.md`)), /^ALICE-[12]$/, folder);
      assert.match(await w.read(`projects/${folder}/about.md`), /^owner: \S/m, folder);
      assert.equal(await missing(w, `projects/${folder}/lifecycle.csv`), false, folder);
    }
    assert.equal(await w.reads(() => w.write({ path: "areas/plain.md", content: "# Plain\n" })), 0);
    assert.equal(await w.reads(() => w.app("areas/plain.md", "# Plain, again\n")), 0);
    // In a projects folder, and no project: the app's save looks at the note first.
    assert.equal(await w.reads(() => w.app("projects/loose.md", "# Loose\n")), 0);
    assert.equal(await w.reads(() => w.write({ path: ABOUT, args: { edits: [{ old: "Words.", new: "More words." }] } })), 0);
  }));

// Sabotage: `startsOff` taken out of packages/projects/presentation.js → "a new workspace" fails; the object's default
// left at on (`startsOff` in apps/catalog.js answering false) → its first alarm check does.
test("a new workspace starts with Projects off, everywhere at once, and turning it on is all it takes", { skip }, () =>
  inSwitched({ "projects/lifecycle.csv": TEMPLATE }, async (w) => {
    const isOn = () => appsOff(w.store.sql).isOn("projects");
    const offered = async () => (await w.tool("orient", {}), await w.tool("manage", { action: "project_ids", args: { dry_run: true } }, w.ownerToken)).isError !== true;
    assert.equal(isOn(), false, "the object, told nothing");
    assert.equal(w.store.apps.of("projects").app.projectStalls.wake(), null);
    assert.equal(await offered(), false);
    assert.deepEqual((await readEnablement(w.settings)).decisions, { enabled: [], disabled: [] });
    await w.write({ path: ABOUT, content: project("Orbit") });
    assert.equal(idIn(await w.read(ABOUT)), null);
    assert.equal(await missing(w, SHEET), true);
    await w.settled();
    assert.equal(isOn(), false, "and told the same by the first read of the settings");

    await w.turn(true);
    assert.equal(await offered(), true, "its tools come on with it");
    await w.write({ path: "projects/comet/about.md", content: project("Comet") });
    assert.equal(idIn(await w.read("projects/comet/about.md")), "ALICE-1");
    assert.equal(await missing(w, "projects/comet/lifecycle.csv"), false);
    // The project made while it was off is numbered by the owner's pass.
    await w.tool("manage", { action: "project_ids", args: {} }, w.ownerToken);
    assert.equal(idIn(await w.read(ABOUT)), "ALICE-2");
  }, { undecided: true }));

test("a workspace whose on was recorded stays on, for its saves, its tools and its object", { skip }, () =>
  inSwitched({}, async (w) => {
    assert.equal(appsOff(w.store.sql).isOn("projects"), true);
    assert.equal((await w.tool("manage", { action: "project_ids", args: { dry_run: true } }, w.ownerToken)).isError, false);
    await w.write({ path: ABOUT, content: project("Orbit") });
    assert.equal(idIn(await w.read(ABOUT)), "ALICE-1");
  }));

test("a big import never costs the projects made after it their numbers", { skip }, () =>
  inSwitched({}, async (w) => {
    await imported(w, 4_000);
    for (let n = 1; n <= 10; n += 1) {
      await w.write({ path: `projects/p${n}/about.md`, content: project(`P${n}`) });
      assert.equal(idIn(await w.read(`projects/p${n}/about.md`)), `ALICE-${n}`);
    }
  }));

test("a switch that can't be reached counts as on", async () => {
  const { appSwitches } = await import("../src/apps/switch.js");
  const isOn = appSwitches({ get: async () => { throw new Error("storage is down"); } })({ id: "projects" });
  assert.equal(await isOn(), true);
});

test("a switch file that can't be read counts as on", { skip }, () =>
  inSwitched({}, async (w) => {
    await w.raw("{ not json");
    await w.write({ path: ABOUT, content: project("Orbit") });
    assert.equal(idIn(await w.read(ABOUT)), "ALICE-1");
  }));

const HEAD = "id,step,type,owner,done when,state,by,at,link,approved,builder";
const PLAN = `${HEAD}
brief,Write the brief,blocking,Forge,the brief exists,done,,,projects/orbit/brief.md,,
fields,Planning and assignment,blocking,Forge,"Estimate, priority and builder are recorded in about.md.",waiting,,,,,
code,Code complete,blocking,Forge,every PR is merged,waiting,,,,,
`;

test("planning closes by itself only while Projects is on; a save asks the switch once", { skip }, async () => {
  for (const on of [true, false]) {
    await inSwitched({ [ABOUT]: project("Orbit", "status: to do") }, async (w) => {
      if (!on) await w.turn(false);
      await w.write({ path: SHEET, content: PLAN });
      // This save numbers the project and closes its planning, before and after it lands: still one read. The
      // sheet that closes is a second save, of a file Projects declares, and asks for itself.
      const text = await w.read(ABOUT);
      const etag = text.match(/^etag: (\S+)/m)[1];
      assert.equal(await w.reads(() => w.write({ path: ABOUT, content: project("Orbit", FACTS), expected_etag: etag })), on ? 2 : 1);
      assert.match(w.sheet(), on ? /^fields,.*,done,Context,/m : /^fields,.*,waiting,,/m);
      assert.equal(idIn(await w.read(ABOUT)), on ? "ALICE-1" : null);
    });
  }
});

test("off: a last fact saved or typed in the app closes no planning", { skip }, async () => {
  for (const way of ["app", "typed"]) {
    await inSwitched({ [ABOUT]: project("Orbit", "id: ALICE-1\nstatus: to do") }, async (w) => {
      await w.write({ path: SHEET, content: PLAN });
      await w.turn(false);
      await w[way](ABOUT, project("Orbit", `id: ALICE-1\n${FACTS}`));
      await w.settled();
      assert.match(w.sheet(), /^fields,.*,waiting,,/m, way);
    });
  }
});

test("off: a finished step still needs its evidence, and the switch isn't asked", { skip }, () =>
  inSwitched({}, async (w) => {
    await w.write({ path: SHEET, content: PLAN });
    const finish = { action: "rows", args: { path: SHEET, update: { match: { id: "code" }, set: { state: "done" } } } };
    const on = await w.tool("write", finish);
    await w.turn(false);
    let off;
    assert.equal(await w.reads(async () => { off = await w.tool("write", finish); }), 0);
    assert.equal(on.isError, true);
    assert.deepEqual(off, on);
  }));

test("off and on again: notes, IDs, permissions, other switches and the count all stand", { skip }, () =>
  inSwitched({ "projects/lifecycle.csv": TEMPLATE }, async (w) => {
    await w.turn(false, "context-meetings");
    await w.write({ path: ABOUT, content: project("Orbit") });
    await w.write({ path: "projects/comet/about.md", content: project("Comet") });
    const kept = () => Promise.all([ABOUT, SHEET, "projects/comet/about.md", "projects/comet/lifecycle.csv"].map((path) => w.read(path)));
    const before = await kept();
    const rules = JSON.stringify(await workspaceClient(w.env, "pAlice").rules.get());
    const record = (await readEnablement(w.settings)).decisions;

    await w.turn(false);
    assert.deepEqual(await kept(), before, "turning it off writes no note");
    // While it is off: a rewrite that drops the ID gets it back, and somebody types the next number by hand.
    const etag = before[0].match(/^etag: (\S+)/m)[1];
    await w.write({ path: ABOUT, content: project("Orbit, renamed"), expected_etag: etag });
    assert.equal(idIn(await w.read(ABOUT)), "ALICE-1");
    await w.app(ABOUT, project("Orbit, renamed in the app"));
    await w.settled();
    assert.equal(idIn(await w.read(ABOUT)), "ALICE-1");
    // Many other notes change first, and nothing lists projects meanwhile, so the typed one waits behind them.
    await imported(w, 260);
    await w.write({ path: "projects/typed/about.md", content: project("Typed", "id: ALICE-3\nstatus: to do") });
    await w.write({ path: "projects/bare/about.md", content: project("Bare") });

    await w.turn(true);
    const now = (await readEnablement(w.settings)).decisions;
    assert.deepEqual([now.disabled, now.apps.projects], [record.disabled, now.apps.projects]);
    assert.ok(now.disabled.includes("context-meetings"));
    assert.equal(JSON.stringify(await workspaceClient(w.env, "pAlice").rules.get()), rules);
    assert.deepEqual((await kept()).slice(1), before.slice(1));
    assert.equal(idIn(await w.read("projects/typed/about.md")), "ALICE-3");
    // The next project passes over the number typed by hand, and one made while it was off is numbered on its next save.
    await w.write({ path: "projects/next/about.md", content: project("Next") });
    assert.equal(idIn(await w.read("projects/next/about.md")), "ALICE-4");
    const bare = (await w.read("projects/bare/about.md")).match(/^etag: (\S+)/m)[1];
    await w.write({ path: "projects/bare/about.md", content: project("Bare, again"), expected_etag: bare });
    assert.equal(idIn(await w.read("projects/bare/about.md")), "ALICE-5");
  }));

test("off: no bot is asked for a step or told of a project, old or new, and on again both are as the notes say", { skip }, () =>
  inSwitched({ "projects/lifecycle.csv": TEMPLATE }, async (w) => {
    const queued = () => w.store.sql.exec("SELECT thread_key FROM ws_bot_asks WHERE bot = 'forge' ORDER BY rowid").toArray().map((row) => row.thread_key);
    const owed = (kind = "lifecycle:%") => w.store.sql.exec("SELECT COUNT(*) AS n FROM ws_obligations WHERE thread LIKE ? AND receipt IS NULL", kind).toArray()[0].n;
    const told = async () => (await w.tool("orient", { about: "tools" }), await w.settled());
    const checkIn = async () => {
      const answer = await w.tool("orient", { for: "Forge", check: true });
      assert.equal(answer.isError, false, answer.text);
      await w.settled();
      return answer.text;
    };
    assert.equal((await w.tool("manage", { action: "area", args: { bind_bot: "forge" } })).isError, false);
    assert.equal((await w.tool("write", { action: "open_project", args: { slug: "opened", title: "Opened", priority: "P2", builder: "Forge" } })).isError, false);
    await w.settled();
    commentPings(w.store.sql).learn("@alice", "user_alice");
    await w.write({ path: "areas/people/alice.md", content: "---\nkind: person\nhandle: \"@alice\"\n---\n# Alice\n" });
    await w.write({ path: "projects/hers/about.md", content: project("Hers", "status: in progress\npriority: P2\nowner: \"@alice\"") });
    // Given to a person: one while Projects is on, one while it is off.
    const given = (slug) => w.write({ path: `projects/${slug}/about.md`, content: project(slug, "status: in progress\npriority: P2\nassignee: \"@alice\"") });
    await given("held");
    await w.settled();
    assert.equal(owed("assignee"), 1);
    assert.match(await checkIn(), /unfinished projects \(2\)/);
    const asked = queued();
    const people = owed();
    assert.deepEqual([asked, people], [["lifecycle:brief", "lifecycle:brief"], 1]);
    // A manager told that a step's bot is away, a project handed to another bot, and an alert that one stands still.
    const noteId = (path) => w.store.rows.byPath(path).noteId;
    const inbox = w.store.areaRoutines.inbox;
    inbox.add({ bot: "boss", noteId: noteId("projects/opened/lifecycle.csv"), note: "projects/opened/lifecycle.csv", kind: "doc", from: "context", at: Date.now(), ask: true, addressed: "one", thread: "lifecycle-relay:brief:forge", threadKey: "lifecycle-relay:brief:forge" });
    inbox.add({ bot: "boss", noteId: noteId("projects/held/about.md"), note: "projects/held/about.md", kind: "doc", at: Date.now(), ask: true, addressed: "one", threadKey: "assignee" });
    inbox.add({ bot: "boss", noteId: noteId("projects/opened/about.md"), note: "projects/opened/about.md", kind: "mail", from: "context", at: Date.now(), ask: true, addressed: "one" });
    w.store.sql.exec("INSERT INTO ws_project_stalls (path, due, note_id, owner_bot, alerted_at) VALUES ('projects/opened/about.md', 1, ?, 'boss', 1)", noteId("projects/opened/about.md"));
    // And on those same notes, what is nobody's but its sender's.
    for (const note of ["projects/opened/about.md", "projects/held/about.md"]) inbox.add({ bot: "boss", noteId: noteId(note), note, kind: "mail", from: "@alice", at: Date.now(), ask: true, addressed: "one", thread: "t1" });
    inbox.add({ bot: "boss", noteId: noteId("projects/opened/about.md"), note: "projects/opened/about.md", kind: "doc", at: Date.now(), ask: true, addressed: "one", threadKey: "line-7" });
    const boss = () => w.store.sql.exec("SELECT thread_key FROM ws_bot_asks WHERE bot = 'boss' ORDER BY thread_key").toArray().map((row) => row.thread_key);
    const hers = ["line-7", "t1", "t1"];
    assert.deepEqual(boss(), ["", "assignee", "lifecycle-relay:brief:forge", ...hers]);
    const words = async () => (await w.read("projects/opened/lifecycle.csv")).replace(/^(etag|mail): .*$/gm, "");
    const sheet = await words();

    await w.turn(false);
    await told();
    assert.deepEqual([queued(), owed(), owed("assignee")], [[], 0, 0]);
    assert.deepEqual(boss(), hers, "only what Projects asked goes");
    assert.equal(w.store.sql.exec("SELECT COUNT(*) AS n FROM ws_bot_events WHERE bot = 'boss' AND event = 'answered'").toArray()[0].n, 0, "and nobody is said to have answered");
    const ended = w.store.sql.exec("SELECT outcome FROM ws_obligation_events WHERE obligation_kind = 'lifecycle' AND bot = 'forge' ORDER BY rowid DESC LIMIT 1").toArray()[0];
    assert.equal(ended.outcome, "withdrawn", "nobody is said to have done it");
    await w.write({ path: "projects/second/lifecycle.csv", content: "id,step,type,owner,done when,status\nbrief,Write it,blocking,Forge,done,to do\n" });
    await w.write({ path: "projects/second/about.md", content: project("Second", "status: in progress\npriority: P2\nbuilder: Forge") });
    await w.settled();
    await given("later");
    await w.settled();
    assert.equal(owed("assignee"), 0);
    assert.doesNotMatch(await checkIn(), /lifecycle step|unfinished projects/);
    assert.deepEqual(queued(), []);
    assert.equal(await words(), sheet, "the sheet is as it was");

    await w.turn(true);
    await told();
    await checkIn();
    assert.match(await checkIn(), /unfinished projects \(3\)/);
    assert.deepEqual([queued(), owed("assignee")], [["lifecycle:brief", "lifecycle:brief", "lifecycle:brief"], 2]);
    assert.ok(owed() >= people);
    assert.deepEqual(boss(), hers, "no alert for a bot whose person may not be known to open it (`projectStalls.test.mjs` sends it again)");

    // Off since before the object knew to let go: it does when it next starts, with no switch and no check-in.
    w.store.sql.exec("UPDATE ws_app_switches SET is_off = 1 WHERE app = 'projects'");
    await w.deploy({ worker, WorkspaceStore });
    await w.tool("fetch", { id: ABOUT });
    await w.settled();
    assert.deepEqual([queued(), owed(), owed("assignee")], [[], 0, 0]);
  }));

/** The switches as the object has them, and an `orient` eleven minutes on: the file is read behind one at most every ten minutes. */
let ahead = 0;
async function inToldLater(work) {
  const real = Date.now;
  // Never back: the gateway remembers when it last told this workspace's object.
  Date.now = () => real() + ahead;
  try {
    await inSwitched({}, async (w) => {
      const isOn = () => appsOff(w.store.sql).isOn("projects");
      ahead += 11 * 60_000;
      await work(w, {
        isOn,
        due: () => w.store.sql.exec("SELECT at FROM ws_due WHERE kind = 'stalls'").toArray()[0]?.at ?? null,
        oriented: async () => {
          ahead += 11 * 60_000;
          assert.equal((await w.tool("orient", {})).isError, false);
          await w.settled();
          return isOn();
        },
      });
    });
  } finally {
    Date.now = real;
  }
}

test("the object learns the switch from whoever next reads it, one turned off before included, and a bad file tells it nothing", { skip }, () =>
  inToldLater(async (w, { isOn, due, oriented }) => {
    // Off in the file, and nobody told the object: a workspace turned off before the object kept this.
    await w.turn(false);
    assert.equal(isOn(), true);
    assert.equal(await oriented(), false);
    assert.equal(due(), null);
    await w.raw("{ not json");
    assert.equal(await oriented(), false);
    await w.raw(projectsOnFile());
    assert.equal(await oriented(), true);
    // The alarm is asked for again, though no project was saved and nothing else is due.
    assert.notEqual(due(), null);
  }));

test("a switch that reached the object late or out of order is put right by the next read of the file, both ways", { skip }, () =>
  inToldLater(async (w, { oriented }) => {
    appsOff(w.store.sql).told(["projects"]);
    assert.equal(await oriented(), true, "the file says on");
    await w.turn(false);
    appsOff(w.store.sql).told([]);
    assert.equal(await oriented(), false, "the file says off");
    // Asked again with nothing changed, nothing is written.
    const rows = () => JSON.stringify(w.store.sql.exec("SELECT * FROM ws_app_switches").toArray());
    const before = rows();
    assert.equal(await oriented(), false);
    assert.equal(rows(), before);
  }));

test("a tell that failed is tried at the next read, not ten minutes later", async () => {
  const { tellOff } = await import("../src/apps/tellOff.js");
  const asked = [];
  let down = true;
  const store = { actor: { workspaceId: "ws_told_again" }, objectFacts: async ({ off }) => { asked.push(off); if (down) throw new Error("not reached"); return { served: true }; } };
  const off = [{ id: "context-app-projects", enabled: false }, { id: "context-forms", enabled: false }];
  const tell = async () => { tellOff(store, off, 1_000); await new Promise((resolve) => setImmediate(resolve)); };
  await tell();
  down = false;
  await tell();
  await tell();
  assert.deepEqual(asked, [["projects"], ["projects"]]);
});

test("when Projects went off, and the last number by then, stand until it next goes off", { skip }, async () => {
  const { projectsOff } = await import("../src/projects/objectRules.js");
  const { atomicCounters } = await import("../src/workspaceStore/atomicCounters.js");
  const { durableSqlite } = await import("./durableSqlite.mjs");
  const { sql } = durableSqlite();
  let clock = 1;
  const kept = projectsOff(appDb(sql), { now: () => clock });
  const said = (isOn) => { clock += 1; kept.switched(isOn); atomicCounters(sql).next("last"); return kept.last(); };
  assert.equal(said(true), null);
  assert.deepEqual(said(false), { at: 3, last: 1 });
  assert.deepEqual(said(false), { at: 3, last: 1 }, "another app's switch");
  assert.deepEqual(said(true), { at: 3, last: 1 });
  assert.deepEqual(said(false), { at: 6, last: 4 });
});
