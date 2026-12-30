// A new line in an area's mail, noticed where the note is saved (`src/workspaceStore/botMail.js`): the bot that holds
// the area is told once per new line, never about its own reply, an edit elsewhere in the note, a person's area, or a
// note outside `mail/` (decided by Dev2 2026-11-25).
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { activateUrgency, closeUrgency, markUrgent, stageUrgency } from "../src/workspaceStore/mailUrgency.js";
import { areaOfMailNote, botMailWatch } from "../src/workspaceStore/botMail.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

function withMail(text, entry) {
  const { changes } = mail.appendMail(text, entry);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}

/**
 * What a bot was told, without the thread each line names (checked on its own below) and the line's words, which ride
 * along to the clearance gate (`hookClearance.js`, GB-276) and are checked on their own too.
 */
const untagged = (told) => told.map(({ thread, topic: _topic, text: _text, ...rest }) => {
  assert.match(thread, /^t_[a-z0-9]{4}$/);
  return rest;
});

function world({ owner = "Finance", delegate, unified, sql = durableSql() } = {}) {
  const notes = new Map(); // noteId → {path, text}
  const told = [];
  const watch = botMailWatch(sql, {
    unified,
    rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null) },
    objects: { get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    } },
    facts: { props: ({ paths }) => ({ served: true, props: paths.filter((p) => p === "areas/finance/about.md").map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: { owner, ...(delegate === undefined ? {} : { delegate }) } }) })) }) },
    tell: (message) => told.push(message),
    defer: () => {},
  });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { created: false, changed: true });
    watch.drain();
  };
  return { notes, told, save };
}

test("which notes are an area's mail", () => {
  assert.equal(areaOfMailNote("areas/finance/mail/nora.md"), "areas/finance");
  assert.equal(areaOfMailNote("areas/finance/budget.md"), null);
  assert.equal(areaOfMailNote("areas/finance/mail/picture.png"), null);
});

test("a person's new line tells the area's bot once, and never the bot's own reply", { skip }, () => {
  const { told, save } = world();
  let text = withMail("# Mail with Finance\n", { from: "@nora", text: "Can you check the budget?", at: "2026-11-25T03:00:00.000Z" });
  save("n1", "areas/finance/mail/nora.md", text);
  assert.deepEqual(untagged(told), [{ bot: "finance", area: "areas/finance", note: "areas/finance/mail/nora.md", from: "@nora" }]);
  // The line's own words go with it to the gate, which lets them leave only where the bot reads the note (GB-276).
  assert.equal(told[0].text, "Can you check the budget?");
  assert.equal(told[0].mailOriginId, "n1:" + Date.parse("2026-11-25T03:00:00.000Z"));
  assert.equal(JSON.stringify(told[0]).includes("mailOriginId"), false);
  // Saved again with a heading edit: the newest line is the same, so nobody is told.
  save("n1", "areas/finance/mail/nora.md", text.replace("# Mail with Finance", "# Mail with the Finance bot"));
  assert.equal(told.length, 1);
  // The bot answers in the note: not told about itself.
  text = withMail(text, { from: "finance", app: "Grok", text: "Done: we're under.", at: "2026-11-25T03:01:00.000Z" });
  save("n1", "areas/finance/mail/nora.md", text);
  assert.equal(told.length, 1);
  // The person writes back: told again.
  text = withMail(text, { from: "@nora", text: "Thanks", at: "2026-11-25T03:02:00.000Z" });
  save("n1", "areas/finance/mail/nora.md", text);
  assert.equal(told.length, 2);
});

test("a person's area tells its one delegate bot, never Tex or a person", { skip }, () => {
  // The owner, 2026-11-25: "does mailing a bot attached to an area work?" with @nora owning Finance and the Finance
  // bot as its delegate.
  const delegated = world({ owner: "@nora", delegate: "Finance" });
  delegated.save("n1", "areas/finance/mail/kim.md", withMail("", { from: "@kim", text: "How much are we spending?", at: "2026-11-25T03:00:00.000Z" }));
  assert.deepEqual(untagged(delegated.told), [{ bot: "finance", area: "areas/finance", note: "areas/finance/mail/kim.md", from: "@kim" }]);
  for (const delegate of ["Tex", "@ana"]) {
    const other = world({ owner: "@nora", delegate });
    other.save("n1", "areas/finance/mail/kim.md", withMail("", { from: "@kim", text: "hi", at: "2026-11-25T03:00:00.000Z" }));
    assert.equal(other.told.length, 0, delegate);
  }
});

test("a person's area, a note outside mail, and a note with no mail tell nobody", { skip }, () => {
  const person = world({ owner: "@nora" });
  person.save("n1", "areas/finance/mail/kim.md", withMail("", { from: "@kim", text: "hi", at: "2026-11-25T03:00:00.000Z" }));
  assert.equal(person.told.length, 0);
  const bot = world();
  bot.save("n2", "areas/finance/budget.md", withMail("", { from: "@kim", text: "hi", at: "2026-11-25T03:00:00.000Z" }));
  bot.save("n3", "areas/finance/mail/kim.md", "# Nothing yet\n");
  bot.save("n4", "areas/other/mail/kim.md", withMail("", { from: "@kim", text: "hi", at: "2026-11-25T03:00:00.000Z" }));
  assert.equal(bot.told.length, 0);
});

test("mail in a bot's own folder tells that bot, named by its card", { skip }, () => {
  // The owner, 2026-11-25: "maybe even talk to a bot directly inside of context". `bots/<bot>/about.md` is its card.
  const notes = new Map();
  const told = [];
  const card = { holder: "Grok Bot", kind: "agent", bot: "grok", belongs_to: "@nora" };
  const watch = botMailWatch(durableSql(), {
    rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null) },
    objects: { get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    } },
    facts: { props: ({ paths }) => ({ served: true, props: paths.filter((p) => p === "areas/bots/grok-bot/about.md").map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: card }) })) }) },
    tell: (message) => told.push(message),
    defer: () => {},
  });
  notes.set("n1", { path: "areas/bots/grok-bot/mail/nora.md", text: withMail("", { from: "@nora", text: "Refresh your logo please", at: "2026-11-25T21:00:00.000Z" }) });
  watch.noted("notes/n1.md", { changed: true });
  watch.drain();
  assert.deepEqual(untagged(told), [{ bot: "grok-bot", area: "areas/bots/grok-bot", note: "areas/bots/grok-bot/mail/nora.md", from: "@nora" }]);
});

test("a bot's own folder names the bot by its folder, whatever its card's holder words say", { skip }, () => {
  // Dev2, 2026-11-26: Refresh to Tex Quality never reached it. Its card said "Tex Quality · Tex reply quality", whose
  // mail name is not the `tex-quality` its webhook is saved under.
  const notes = new Map();
  const told = [];
  const card = { holder: "Tex Quality · Tex reply quality", kind: "agent", bot: "grok", belongs_to: "@nora" };
  const watch = botMailWatch(durableSql(), {
    rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null) },
    objects: { get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    } },
    facts: { props: ({ paths }) => ({ served: true, props: paths.filter((p) => p === "bots/tex-quality/about.md").map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: card }) })) }) },
    tell: (message) => told.push(message),
    defer: () => {},
  });
  notes.set("n1", { path: "bots/tex-quality/mail/nora.md", text: withMail("", { from: "@nora", text: "Please check your card", at: "2026-11-26T15:47:34.182Z" }) });
  watch.noted("notes/n1.md", { changed: true });
  watch.drain();
  assert.deepEqual(untagged(told), [{ bot: "tex-quality", area: "bots/tex-quality", note: "bots/tex-quality/mail/nora.md", from: "@nora" }]);
  // Its own reply, signed with the folder's name, tells nobody.
  notes.set("n1", { path: "bots/tex-quality/mail/nora.md", text: withMail(notes.get("n1").text, { from: "tex-quality", text: "Done", at: "2026-11-26T15:50:00.000Z" }) });
  watch.noted("notes/n1.md", { changed: true });
  watch.drain();
  assert.equal(told.length, 1);
});

// Dev2, 2026-11-28: bots grouped by owner. Two Muses: Nora's signs `muse` (its folder's name, as every bot had), and
// Wren's, in `bots/wren/muse/`, signs `muse-wren` as its card says. Each one's mail reaches its own webhook.
function ownersWorld() {
  const notes = new Map();
  const told = [];
  const props = {
    "areas/growth/AEO/about.md": { owner: "Muse (@wren)" },
    "areas/operations/about.md": { owner: "@nora", delegate: "Muse" },
    "bots/nora/muse/about.md": { holder: "Muse", kind: "agent", bot: "muse", belongs_to: "@nora" },
    "bots/wren/muse/about.md": { holder: "Muse", kind: "agent", bot: "grok", mail_name: "muse-wren" },
  };
  const tree = Object.keys(props).map((path) => ({ path }));
  const watch = botMailWatch(durableSql(), {
    rows: {
      byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null),
      filesUnder: (prefix) => [...tree, ...[...notes.values()].map(({ path }) => ({ path }))].filter(({ path }) => path.startsWith(prefix)),
    },
    objects: { get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    } },
    facts: { props: ({ paths }) => ({ served: true, props: paths.filter((p) => props[p]).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: props[path] }) })) }) },
    findAreasRoot: () => "areas",
    tell: (message) => told.push(message),
    defer: () => {},
  });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { created: false, changed: true });
    watch.drain();
  };
  return { told, save };
}

test("an owner line naming Wren's Muse reaches muse-wren; plain Muse reaches the one it always did", { skip }, () => {
  const { told, save } = ownersWorld();
  save("n1", "areas/growth/AEO/mail/nora.md", withMail("", { from: "@nora", text: "AEO numbers?", at: "2026-11-28T03:00:00.000Z" }));
  save("n2", "areas/operations/mail/kim.md", withMail("", { from: "@kim", text: "Ops?", at: "2026-11-28T03:00:00.000Z" }));
  assert.deepEqual(told.map(({ bot, area }) => [bot, area]), [["muse-wren", "areas/growth/AEO"], ["muse", "areas/operations"]]);
});

test("mail and helpers in a bot's own owner folder wake that bot by its card's mail name", { skip }, () => {
  const { told, save } = ownersWorld();
  save("n1", "bots/wren/muse/mail/nora.md", withMail("", { from: "@nora", text: "Hi Muse", at: "2026-11-28T03:00:00.000Z" }));
  save("n2", "bots/nora/muse/mail/kim.md", withMail("", { from: "@kim", text: "Hi Muse", at: "2026-11-28T03:00:00.000Z" }));
  save("n3", "bots/wren/muse/helpers/2026-11-28-aeo.md", withMail("", { from: "claude-via-muse", text: "done", at: "2026-11-28T03:00:00.000Z" }));
  assert.deepEqual(told.map(({ bot, area }) => [bot, area]), [["muse-wren", "bots/wren/muse"], ["muse", "bots/nora/muse"], ["muse-wren", "bots/wren/muse"]]);
});

test("a bot is told the thread and topic a line is in; an ack, a close or a rename tells nobody (draft 3)", { skip }, () => {
  const { told, save } = world();
  const opener = "2026-11-25T03:00:00.000Z";
  let text = withMail("# Mail with Finance\n", { from: "@nora", text: "[topic: Budget check] Can you check the budget?", at: opener });
  save("n9", "areas/finance/mail/nora.md", text);
  const thread = mail.threadIdOf(opener);
  assert.deepEqual(told, [{ bot: "finance", area: "areas/finance", note: "areas/finance/mail/nora.md", from: "@nora", thread, topic: "Budget check", text: told[0].text }]);
  assert.match(told[0].text, /Can you check the budget\?/);
  text = withMail(text, { from: "@nora", text: "Also last month?", replyTo: opener, at: "2026-11-25T03:02:00.000Z" });
  save("n9", "areas/finance/mail/nora.md", text);
  assert.deepEqual(told[1], { bot: "finance", area: "areas/finance", note: "areas/finance/mail/nora.md", from: "@nora", thread, topic: "Budget check", text: "Also last month?" });
  for (const [mailKind, words, minute] of [["ack", "thanks", "03"], ["close", "done", "04"], ["topic", "Budget, Nov and Oct", "05"]]) {
    text = withMail(text, { from: "@nora", text: words, mailKind, replyTo: opener, at: `2026-11-25T03:${minute}:30.000Z` });
    save("n9", "areas/finance/mail/nora.md", text);
  }
  assert.equal(told.length, 2, "silent lines wake nobody");
});

test("only a trusted direct assignment carries its urgency to the next owner", { skip }, () => {
  const sql = durableSql();
  const now = Date.now();
  const path = "areas/finance/mail/ledger.md";
  const { told, save } = world({ sql, unified: () => true });
  const root = { path, sender: "ledger", to: "finance", at: new Date(now).toISOString(), reason: "closing deadline" };
  const first = { ...root, reason: undefined };
  assert.equal(stageUrgency(sql, first, now).ok, false);
  assert.equal(stageUrgency(sql, root, now).ok, true);
  const text = withMail("", { from: root.sender, to: root.to, text: "Check", mailKind: "ask", at: root.at });
  save("n1", path, text);
  assert.equal(told.length, 1);
  assert.equal(told[0].urgent, true);
  assert.equal(told[0].version, root.at);
  assert.equal(JSON.stringify(told).includes(root.reason), false);

  const urgentFrom = { note: path, thread: told[0].thread };
  const items = [{ kind: "mail", ...urgentFrom }, { kind: "doc", ...urgentFrom }];
  assert.deepEqual(markUrgent(sql, "finance", items, now), [{ ...items[0], urgency: "urgent" }, items[1]]);
  assert.deepEqual(markUrgent(sql, "other", items, now), items);
  const child = { path: "areas/qa/mail/finance.md", sender: "finance", to: "qa", urgentFrom, at: new Date(now + 1000).toISOString() };
  assert.equal(stageUrgency(sql, { ...child, sender: "other" }, now).ok, false);
  assert.equal(stageUrgency(sql, { ...child, urgentFrom: { ...urgentFrom, note: "unrelated.md" } }, now).ok, false);
  assert.equal(stageUrgency(sql, child, now + 1000, 0).ok, true);
  const line = { mailKind: "ask", thread: "t_1234", from: "finance", at: child.at, to: "qa" };
  assert.equal(activateUrgency(sql, child.path, line, "other", now + 1000), null);
  assert.deepEqual(activateUrgency(sql, child.path, line, "qa", now + 1000), { human: false, wake: "wake" });
  assert.equal(activateUrgency(sql, child.path, line, "qa", now + 1000), null);
  const next = { ...child, sender: "qa", to: "review", urgentFrom: { note: child.path, thread: line.thread } };
  assert.equal(stageUrgency(sql, { ...next, at: new Date(now + 3_600_001).toISOString() }, now + 3_600_001).ok, false);
  closeUrgency(sql, path, urgentFrom.thread);
  assert.equal(stageUrgency(sql, next, now + 2000).ok, false);
});

test("bot escalation retries spend one slot, human override bypasses quota, broadcasts stay quiet", { skip }, () => {
  const sql = durableSql();
  const now = Date.now();
  const root = { path: "areas/finance/mail/ledger.md", sender: "ledger", to: "finance", at: new Date(now).toISOString(), reason: "closing deadline" };
  for (let i = 0; i < 3; i++) assert.equal(stageUrgency(sql, root, now, 1).ok, true);
  assert.equal(stageUrgency(sql, { ...root, at: new Date(now + 1).toISOString() }, now, 1).ok, false);
  assert.equal(stageUrgency(sql, { ...root, human: true, sender: "@owner" }, now, 0).ok, true);
  const { told, save } = world({ sql, unified: () => true });
  save("n1", root.path, withMail("", { from: "ledger", text: "FYI", at: root.at }));
  assert.deepEqual(told, []);
});
