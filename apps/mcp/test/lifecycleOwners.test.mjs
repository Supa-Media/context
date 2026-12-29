// A lifecycle step's owner must reach an inbox (`src/projects/lifecycleOwners.js`, Hermes t_0leb and t_wwg0,
// 2026-12-15/16): a save that gives an open step an owner with no inbox is refused at write, and an ask from a step
// whose owner still has none (a sheet from before the rule) is sent from the project's area holder, then Hermes.
// Fake values only.
//
// Sabotage: return [] from `changedOwners` → "a new owner with no inbox is refused" fails; drop `areaHolderOf(sheetPath) ??`
// from `lifecycleAsks.js` `senderOf` → "sent from the area holder" fails; return [] from `unreached` → "reach no inbox"
// fails; drop the `lifecycleOwnerProblem` call from `tools/notes/write.js` → "the write tool refuses" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { changedOwners, lifecycleOwnerProblem } from "../src/projects/lifecycleOwners.js";
import { lifecycleAsksWatch } from "../src/workspaceStore/lifecycleAsks.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { askStates, withAskStates } from "../src/workspaceStore/askStates.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

const PATH = "projects/demo/lifecycle.csv";
const HEAD = "id,step,type,owner,approvers,due,state,by,at,link,approved";
const sheet = (...lines) => [HEAD, ...lines].join("\n") + "\n";
const NOBODY = new Set(["ghost bot", "claude project"]);
const unreached = async (names) => names.filter((name) => NOBODY.has(name.toLowerCase()));

test("only open steps whose owner is new or changed are checked", () => {
  const before = sheet("brief,Brief,blocking,Ghost Bot,,,active,,,,", "qa,QA,verification,Urkel,,,waiting,,,,");
  assert.deepEqual(changedOwners(PATH, before, before), [], "a sheet from before the rule still saves as it is");
  assert.deepEqual(changedOwners(PATH, before, sheet("brief,Brief,blocking,Ghost Bot,,,active,,,,", "qa,QA,verification,Ghost Bot (temp),,,waiting,,,,")).map((each) => [each.id, each.names]), [["qa", ["Ghost Bot"]]]);
  assert.deepEqual(changedOwners(PATH, null, sheet("old,Old,blocking,Ghost Bot,,,done,,,,")), [], "a closed step is not checked");
  assert.deepEqual(changedOwners("projects/demo/budget.csv", null, sheet("qa,QA,verification,Ghost Bot,,,waiting,,,,")), [], "other sheets are untouched");
  assert.deepEqual(changedOwners("projects/_templates/demo/lifecycle.csv", null, sheet("qa,QA,verification,Ghost Bot,,,waiting,,,,")), [], "a template's placeholders are untouched");
});

test("a new owner with no inbox is refused; one name that reaches someone is enough", async () => {
  assert.match(await lifecycleOwnerProblem(PATH, null, sheet("qa,QA,verification,Ghost Bot,,,waiting,,,,"), unreached), /nothing was written: step qa \(owner Ghost Bot\) has no inbox/);
  assert.equal(await lifecycleOwnerProblem(PATH, null, sheet("qa,QA,verification,Ghost Bot; Urkel,,,waiting,,,,"), unreached), null);
  assert.equal(await lifecycleOwnerProblem(PATH, null, sheet("qa,QA,verification,Urkel,,,waiting,,,,"), unreached), null);
  assert.equal(await lifecycleOwnerProblem(PATH, null, sheet("qa,QA,verification,Ghost Bot,,,waiting,,,,"), async () => null), null, "where the object can't tell, nothing is refused");
});

test("the write tool refuses the save and writes nothing; a reachable owner saves", async () => {
  const base = createMemoryStore();
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", role: "editor", name: "@wren" };
  const asked = [];
  store.objectBots = { lifecycleUnreached: async (names) => (asked.push(names), unreached(names)) };
  const write = (content) => toolWriteNote(store, "team", [{ prefix: "projects", vis: "team" }], new PrivacyOverrides(), { path: PATH, content });
  const said = (result) => (result?.content ?? []).map((part) => part.text).join("\n");
  const refused = await write(sheet("qa,QA,verification,Ghost Bot,,,waiting,,,,"));
  assert.equal(refused.isError, true);
  assert.match(said(refused), /step qa \(owner Ghost Bot\) has no inbox/);
  assert.equal(await base.get(PATH), null, "nothing was written");
  const ok = await write(sheet("qa,QA,verification,Urkel,,,waiting,,,,"));
  assert.notEqual(ok.isError, true, said(ok));
  assert.ok(asked.length >= 2);
});

const CARDS = new Map([
  ["urkel", { slug: "urkel", path: "bots/ada/urkel/about.md", ownerFolder: "ada", props: { holder: "Urkel" } }],
  ["workhorse", { slug: "workhorse", path: "bots/ada/workhorse/about.md", ownerFolder: "ada", props: { holder: "Workhorse" } }],
  ["hermes", { slug: "hermes", path: "bots/ada/hermes/about.md", ownerFolder: "ada", props: { holder: "Hermes" } }],
]);
const bots = {
  cardOfMail: (mail) => CARDS.get(mail) ?? null,
  cardOf: (name) => [...CARDS.values()].find((card) => card.props.holder.toLowerCase() === String(name).toLowerCase()) ?? null,
};

function world(properties) {
  const { sql } = durableSqlite();
  sql.exec("CREATE TABLE ws_rows (note_id TEXT, path TEXT, etag TEXT)");
  const rows = {
    byPath: (path) => {
      const row = sql.exec("SELECT note_id, etag FROM ws_rows WHERE path = ?", path).toArray()[0];
      return row ? { noteId: row.note_id, path, etag: row.etag } : null;
    },
    byNoteId: (id) => {
      const row = sql.exec("SELECT path FROM ws_rows WHERE note_id = ?", id).toArray()[0];
      return row ? { path: row.path } : null;
    },
    filesUnder: () => [],
  };
  const facts = {
    props: ({ paths }) => ({ props: paths.filter((path) => properties.has(path)).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: properties.get(path) }) })) }),
  };
  const now = () => Date.parse("2026-12-16T20:00:00.000Z");
  const states = askStates(sql, { bots: () => bots, facts, areasRoot: () => "areas", rows, now });
  const inbox = withAskStates(botInbox(sql, { rows, now }), states, sql, { rows, now });
  const watch = lifecycleAsksWatch(sql, { rows, facts, inbox: () => inbox, bots: () => bots, areasRoot: () => "areas", now });
  const save = (text, path) => {
    if (rows.byPath(path) === null) sql.exec("INSERT INTO ws_rows (note_id, path, etag) VALUES (?, ?, 'e1')", `n-${path}`, path);
    return watch.saved({ path, text });
  };
  const sender = (bot, thread, path) => sql.exec("SELECT sender FROM ws_bot_asks WHERE bot = ? AND thread_key = ? AND note_key = ?", bot, thread, `n-${path}`).toArray()[0]?.sender;
  return { watch, save, sender };
}

test("the object names the owners that reach no inbox", { skip }, () => {
  const { watch } = world(new Map());
  assert.deepEqual(watch.unreached(["Ghost Bot (temp); Urkel", "Workhorse", "@ghost bot", ""]), ["Ghost Bot"]);
});

test("an ask whose owner has no inbox is sent from the project's area holder, then Hermes", { skip }, () => {
  const properties = new Map([
    ["projects/held/about.md", { area: "devops/Workhorse" }],
    ["areas/devops/Workhorse/about.md", { owner: "Workhorse" }],
    ["projects/loose/about.md", {}],
  ]);
  const { save, sender } = world(properties);
  save(sheet("mystery,Mystery,blocking,Claude Project,Urkel,,active,,,,"), "projects/held/lifecycle.csv");
  assert.equal(sender("urkel", "lifecycle:mystery", "projects/held/lifecycle.csv"), "workhorse", "sent from the area holder");
  save(sheet("mystery,Mystery,blocking,Claude Project,Urkel,,active,,,,"), "projects/loose/lifecycle.csv");
  assert.equal(sender("urkel", "lifecycle:mystery", "projects/loose/lifecycle.csv"), "hermes", "a project with no area falls back to Hermes");
});

test("graph assignees validate named inboxes without treating positions or subagents as people", async () => {
  const csv = "id,step,type,assignee,state,depends_on,blocked_by,evidence\na,Song,work,builder,active,,,\nb,Review,review,subagent:cto,pending,a,,\nc,Book,decision,@ghost,pending,b,,\nd,Pay,decision,position:cfo,pending,c,,";
  assert.deepEqual(changedOwners(PATH, null, csv), [{ id: "c", owner: "@ghost", names: ["ghost"] }]);
  assert.match(await lifecycleOwnerProblem(PATH, null, csv, async names => names), /no inbox/);
  assert.deepEqual(changedOwners(PATH, csv, csv), []);
  assert.deepEqual(changedOwners(PATH, null, csv.replace("@ghost,pending", "@ghost,cancelled")), []);
});
