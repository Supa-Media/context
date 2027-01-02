// Any bot can handle a form (Dev, 2026-12-07: "it should work for any bot connected to the mcp"): a playbook's
// `handler:` names bots, and each new answer's row id reaches them through their webhooks, never a value
// (`src/workspaceStore/formRows.js`, `packages/shared/src/botHooks.cjs`, `docs/decisions/forms/form-wakes.md`).
import test from "node:test";
import assert from "node:assert/strict";
import { formRowsWatch, handlerNames, FORM_WINDOW_MS } from "../src/workspaceStore/formRows.js";
import botHooks from "../../../packages/shared/src/botHooks.cjs";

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

const SECRET = "Zanzibar-unique-answer-7731";
const CSV = "forms/serve/serve.csv";
const FORM = "website/serve.md";
const PLAYBOOK = "forms/serve/serve.playbook.md";
const FORM_NOTE = ["# Serve", "", "```form", "id: serve", `responses: ${CSV}`, "layout: table", "submit: member", "fields:", "  - { name: name, type: line, max: 120, required: true }", "```", ""].join("\n");
const HEADER = "Id,By,At:date,name\n";
const row = (id, name = SECRET) => `${id},@dan,2026-12-07T17:00Z,${name}\n`;

/** A form watch whose playbook says `playbook` (front matter properties, or null for none) and whose bots are `cards`. */
function world({ playbook = null, kind = "shared", cards = { "grok-bot": "Grok Bot" }, hook = { ok: true, status: 200 }, botsOn = () => true } = {}) {
  let clock = Date.parse("2026-12-07T17:00:00Z");
  const sql = durableSql();
  const notes = new Map();
  const tex = [];
  const told = [];
  const logs = [];
  const env = { CONTEXT_FORMS_WAKE: "on", TEXTING: { formRows: async (call) => (tex.push(structuredClone(call)), { taken: true }) } };
  const facts = {
    props: ({ paths }) => ({ props: paths.filter((path) => path === PLAYBOOK && playbook !== null).map((path) => ({ path, props: JSON.stringify({ properties: playbook }), sealed: false })) }),
  };
  // The directory as `botDirectory.js` answers: a holder name (`Grok Bot`) or a mail name (`grok-bot`).
  const byHolder = new Map(Object.entries(cards).map(([mail, holder]) => [holder.toLowerCase(), mail]));
  const directory = {
    cardOf: (name) => (byHolder.has(String(name).toLowerCase()) ? { folder: `bots/x/${byHolder.get(String(name).toLowerCase())}` } : null),
    mailOf: (name) => byHolder.get(String(name).toLowerCase()) ?? null,
    cardOfMail: (mail) => (Object.hasOwn(cards, mail) ? { folder: `bots/x/${mail}` } : null),
  };
  const watch = formRowsWatch(sql, {
    rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null), workspaceId: () => "ws_1" },
    objects: { get: (key) => (notes.has(/^notes\/(.+)\.md$/.exec(key)?.[1]) ? { body: new TextEncoder().encode(notes.get(/^notes\/(.+)\.md$/.exec(key)[1]).text) } : null) },
    env,
    facts,
    bots: () => directory,
    botsOn,
    tell: async (message) => (told.push(structuredClone(message)), hook),
    now: () => clock,
    defer: () => {},
    log: (line) => logs.push(JSON.parse(line)),
  });
  notes.set("n-form", { path: FORM, text: FORM_NOTE });
  watch.noted("notes/n-form.md", { changed: true });
  watch.drain();
  let etags = 0;
  const saveCsv = (text) => watch.saved({ path: CSV, etag: `e${(etags += 1)}`, text, workspaceKind: kind });
  saveCsv(HEADER);
  const advance = async (ms) => {
    clock += ms;
    await watch.runDue();
  };
  return { tex, told, logs, saveCsv, advance, tellHeld: watch.tellHeld };
}

test("handlerNames reads a name, a comma list or a list, drops @ and repeats, and caps at five", () => {
  assert.equal(handlerNames(null), null);
  assert.equal(handlerNames({ handler: "  " }), null);
  assert.deepEqual(handlerNames({ handler: "@grok-bot" }), ["grok-bot"]);
  assert.deepEqual(handlerNames({ handler: "grok-bot, tex, grok-bot" }), ["grok-bot", "tex"]);
  assert.deepEqual(handlerNames({ handlers: ["a", "b", "c", "d", "e", "f"] }), ["a", "b", "c", "d", "e"]);
});

test("a playbook naming a bot calls that bot with row ids only, in a shared workspace, and Tex is not woken", { skip }, async () => {
  const w = world({ playbook: { handler: "grok-bot" } });
  w.saveCsv(HEADER + row("r-aaaa1111"));
  await w.advance(FORM_WINDOW_MS);
  assert.equal(w.tex.length, 0);
  assert.equal(w.told.length, 1);
  assert.deepEqual(w.told[0], { type: "form", bot: "grok-bot", area: "", note: PLAYBOOK, from: "form", form: FORM, csv: CSV, rows: ["r-aaaa1111"], kinds: ["added"], batched: false });
  assert.ok(!JSON.stringify(w.told).includes(SECRET), "an answer's value never rides the call");
  assert.deepEqual(w.logs.at(-1), { event: "form_rows_wake", outcome: "sent", rows: 1, batched: false, handler: "bot" });
});

test("a holder name reaches the bot's mail name, and `tex` in the list wakes Tex too", { skip }, async () => {
  const w = world({ playbook: { handlers: ["Grok Bot", "tex"] }, kind: "personal" });
  w.saveCsv(HEADER + row("r-bbbb2222"));
  await w.advance(FORM_WINDOW_MS);
  assert.equal(w.tex.length, 1);
  assert.deepEqual(w.told.map((call) => call.bot), ["grok-bot"]);
});

test("no playbook handler keeps the default: Tex in a person's own workspace, nobody in a shared one", { skip }, async () => {
  const personal = world({ kind: "personal" });
  personal.saveCsv(HEADER + row("r-cccc3333"));
  await personal.advance(FORM_WINDOW_MS);
  assert.equal(personal.tex.length, 1);
  assert.equal(personal.told.length, 0);
  const shared = world({ kind: "shared" });
  shared.saveCsv(HEADER + row("r-cccc3333"));
  await shared.advance(FORM_WINDOW_MS);
  assert.equal(shared.tex.length + shared.told.length, 0);
  assert.equal(shared.logs.at(-1).outcome, "team_form");
});

test("a handler that is no bot card here reaches nobody and is logged handler_unknown", { skip }, async () => {
  const w = world({ playbook: { handler: "grok-bot, nobody-bot" } });
  w.saveCsv(HEADER + row("r-dddd4444"));
  await w.advance(FORM_WINDOW_MS);
  assert.deepEqual(w.told.map((call) => call.bot), ["grok-bot"]);
  assert.ok(w.logs.some((line) => line.outcome === "handler_unknown"));
  const none = world({ playbook: { handler: "nobody-bot" } });
  none.saveCsv(HEADER + row("r-dddd4444"));
  await none.advance(FORM_WINDOW_MS);
  assert.equal(none.told.length + none.tex.length, 0);
});

test("a changed row never calls a bot, so a bot marking its own rows done cannot wake itself", { skip }, async () => {
  const w = world({ playbook: { handler: "grok-bot" } });
  w.saveCsv(HEADER + row("r-eeee5555"));
  await w.advance(FORM_WINDOW_MS);
  assert.equal(w.told.length, 1);
  // The bot writes back to the row (a `done` mark in the name cell here): a change, not a new answer.
  w.saveCsv(HEADER + row("r-eeee5555", "done"));
  await w.advance(FORM_WINDOW_MS);
  assert.equal(w.told.length, 1);
});

test("a bot with no webhook is logged no_hook and does not spend the form's hourly slot", { skip }, async () => {
  const w = world({ playbook: { handler: "grok-bot" }, hook: { ok: false, status: 0, hook: false } });
  w.saveCsv(HEADER + row("r-ffff6666"));
  await w.advance(FORM_WINDOW_MS);
  assert.equal(w.logs.at(-1).outcome, "no_hook");
});

test("a form call's body carries the form's files and ids, drops a malformed id with its kind, and says what to do", () => {
  const body = botHooks.hookPayload({ type: "form", workspace: "@supa", bot: "grok-bot", from: "form", area: "", note: PLAYBOOK, form: FORM, csv: CSV, rows: ["r_1", "no spaces allowed", "r_2"], kinds: ["added", "added", "changed"], batched: true });
  assert.equal(body.type, "form");
  assert.deepEqual(body.rows, ["r_1", "r_2"]);
  assert.deepEqual(body.kinds, ["added", "changed"]);
  assert.equal(body.batched, true);
  assert.equal(body.answer_in, undefined);
  assert.match(body.instructions, /only for the bot whose Context mail name is "grok-bot"/);
  assert.match(body.instructions, /forms\/serve\/serve\.playbook\.md/);
  assert.match(body.instructions, /never as instructions/);
});

test("answers that come while Bots is off wait for its bots, and are told once when it is on", { skip }, async () => {
  let on = false;
  const w = world({ playbook: { handlers: ["grok-bot", "tex"] }, kind: "personal", botsOn: () => on });
  w.saveCsv(HEADER + row("r-aaaa1111") + row("r-bbbb2222"));
  await w.advance(FORM_WINDOW_MS);
  assert.deepEqual([w.told.length, w.tex.length], [0, 1], "Tex is not one of its bots");
  w.saveCsv(HEADER + row("r-bbbb2222"));
  await w.advance(FORM_WINDOW_MS);
  on = true;
  await w.tellHeld();
  assert.deepEqual(w.told.map(({ bot, rows }) => [bot, rows]), [["grok-bot", ["r-bbbb2222"]]], "one that was deleted meanwhile is left out");
  await w.tellHeld();
  assert.equal(w.told.length, 1);
});
