// An `assignee:` line naming a person reaches that person's assistant (SUPA-254 slice 1,
// `src/projects/object/assigneeRoutes.js`). Fake values only.
//
// Sabotage: drop `inbox()?.add?.(...)` → "a person assignee reaches the assistant" fails; drop the receipt in `sync` →
// "moving the line ends the ask" fails; drop `|| !enabled()` → "the switch off" fails; drop `isBot(name)` → "a bot
// assignee is not routed" fails; ignore `personOf` → "named by their card" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { assigneeLine, assigneeRoutesWatch, assigneeRoutingOn } from "../src/projects/object/assigneeRoutes.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;
const NOW = Date.parse("2026-12-18T12:00:00.000Z");
const PATH = "projects/demo/about.md";
const page = (line) => `---\nkind: project\n${line}\n---\n# Demo\n`;

function world({ enabled = true, orgCore = false } = {}) {
  const { sql } = durableSqlite();
  let clock = NOW;
  const notes = new Map();
  const rows = { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null), byPath: (path) => ({ noteId: [...notes].find(([, n]) => n.path === path)?.[0] }) };
  const inbox = botInbox(sql, { rows, now: () => clock });
  const watch = assigneeRoutesWatch(sql, {
    rows,
    objects: { get: (key) => { const id = /^notes\/(.+)\.md$/.exec(key)?.[1]; return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null; } },
    inbox: () => inbox,
    isBot: (name) => ["workhorse", "grok bot"].includes(name.toLowerCase()),
    delegateOf: (handle) => ({ ada: "grok-bot", cal: "tex" })[handle] ?? null,
    personOf: (name) => (name === "Ada Byron" ? "@ada" : name === "Kim" ? "@kim" : null),
    enabled: () => enabled,
    orgCore: () => orgCore,
    defer: (work) => work(),
    now: () => clock,
  });
  const save = (id, path, text, created = false) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { changed: true, created });
  };
  return { inbox, save, sql, tick: (ms) => (clock += ms) };
}

test("the assignee line is read from front matter only, one name", () => {
  assert.equal(assigneeLine(page("assignee: Ada")), "Ada");
  assert.equal(assigneeLine(page("assignee: [@ada, Workhorse]")), "ada");
  assert.equal(assigneeLine("---\nassignee:\n  - Grok Bot\n---\n"), "Grok Bot");
  assert.equal(assigneeLine("# no front matter\nassignee: Ada\n"), null);
  assert.equal(assigneeLine(page("owner: Ada")), null);
});

test("the switch is on unless it says off", () => {
  assert.equal(assigneeRoutingOn({}), true);
  assert.equal(assigneeRoutingOn({ CONTEXT_ASSIGNEE_ROUTING: "on" }), true);
  assert.equal(assigneeRoutingOn({ CONTEXT_ASSIGNEE_ROUTING: "off" }), false);
});

test("a person assignee reaches the assistant: one ask, listed in its queue, saved twice is still one", { skip }, () => {
  const { inbox, save } = world();
  save("p1", PATH, page("owner: linus"), true);
  assert.equal(inbox.check("grok-bot").length, 0);
  save("p1", PATH, page("assignee: Ada"));
  const items = inbox.check("grok-bot");
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "doc");
  assert.equal(items[0].note, PATH);
  save("p1", PATH, `${page("assignee: Ada")}more\n`);
  assert.equal(inbox.check("grok-bot").length, 1);
});

test("moving the line ends the ask, and an org-core obligation clears with a receipt", { skip }, () => {
  const { inbox, save, sql } = world({ orgCore: true });
  save("p1", PATH, page("owner: linus"), true);
  save("p1", PATH, page("assignee: Ada"));
  const open = () => sql.exec("SELECT owed_by, handled_by, power, via, receipt FROM ws_obligations").toArray();
  assert.deepEqual(open().map((r) => [r.owed_by, r.handled_by, r.power, r.via, r.receipt === null]), [["@ada", "grok-bot", "assignee", "assistant", true]]);
  save("p1", PATH, page("assignee: Workhorse"));
  assert.equal(inbox.check("grok-bot").length, 0);
  assert.equal(open()[0].receipt === null, false);
});

test("a bot assignee is not routed, a person with no assistant reaches nobody, a note already here starts clean", { skip }, () => {
  const { inbox, save } = world();
  save("b1", "projects/a/about.md", page("assignee: Workhorse"), true);
  save("b2", "projects/b/about.md", page("assignee: Nobody"), true);
  save("old", "projects/c/about.md", page("assignee: Ada"));
  assert.equal(inbox.check("grok-bot").length, 0);
  assert.equal(inbox.check("workhorse").length, 0);
  save("old", "projects/c/about.md", page("assignee: Workhorse"));
  save("old", "projects/c/about.md", page("assignee: Ada"));
  assert.equal(inbox.check("grok-bot").length, 1, "a line written after the first read is an ask");
});

test("the switch off tells nobody", { skip }, () => {
  const { inbox, save } = world({ enabled: false });
  save("p1", PATH, page("owner: linus"), true);
  save("p1", PATH, page("assignee: Ada"));
  assert.equal(inbox.check("grok-bot").length, 0);
});

test("a project assigned to a person whose assistant is Tex is an ask on them, in nobody's queue, until the line moves", { skip }, () => {
  const { inbox, save, sql } = world();
  save("p1", PATH, page("owner: linus"), true);
  save("p1", PATH, page("assignee: Cal"));
  const open = () => sql.exec("SELECT owed_by, handled_by FROM ws_obligations WHERE receipt IS NULL").toArray().map((row) => [row.owed_by, row.handled_by]);
  assert.deepEqual(open(), [["@cal", "@cal"]]);
  assert.deepEqual(sql.exec("SELECT bot FROM ws_bot_asks").toArray(), []);
  assert.equal(inbox.check("tex").length, 0);
  save("p1", PATH, page("assignee: Workhorse"));
  assert.deepEqual(open(), []);
});

test("a person named by their card's name, not their handle, reaches their assistant all the same", { skip }, () => {
  const { inbox, save } = world();
  save("p1", PATH, page("owner: linus"), true);
  save("p1", PATH, page("assignee: Ada Byron"));
  assert.equal(inbox.check("grok-bot").length, 1);
});

test("a named person without a delegate receives their project directly", { skip }, () => {
  const { save, sql } = world({ orgCore: true });
  const pending = () => sql.exec("SELECT owed_by FROM ws_obligations WHERE receipt IS NULL").toArray().map(r => r.owed_by);
  save("p1", PATH, page("assignee: Kim"), true);
  save("p1", PATH, page("assignee: Kim"));
  assert.deepEqual(pending(), ["@kim"]);
  save("p1", PATH, page("assignee: Nobody"));
  assert.deepEqual(pending(), []);
});
