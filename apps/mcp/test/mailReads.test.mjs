// Read receipts: the object's table (`workspaceStore/mailReads.js`) and the gateway's AI reads (`mail/reads.js`).
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. The upsert made a plain INSERT → "one reader is one row, its newest read" fails.
//  2. The mail check dropped from `countAiMailRead` → "an AI read of a note without mail keeps nothing" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { hasMailBlock, mailReads } from "../src/workspaceStore/mailReads.js";
import { mailBots } from "../src/workspaceStore/mailBots.js";
import { MAIL_OPS, serveMail } from "../src/workspaceStore/mailOps.js";
import { HOMES, workspaceClient } from "../src/workspaceStore/api.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { texObjects } from "../src/texStore/objects.js";
import { countAiMailRead, countPersonMailRead } from "../src/mail/reads.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function sqlOf() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

test("only a real mail block counts as mail", () => {
  assert.equal(hasMailBlock("# A\n\n```mail\n- x\n```\n"), true);
  assert.equal(hasMailBlock("Says ```mail in passing.\n"), false);
  assert.equal(hasMailBlock(null), false);
});

test("one reader is one row, its newest read, newest reader first", { skip }, () => {
  let clock = 1_000;
  const reads = mailReads(sqlOf(), { now: () => clock });
  assert.equal(reads.record("n1", { reader: "person:u1", name: "@nora", by: "person" }), true);
  clock = 2_000;
  assert.equal(reads.record("n1", { reader: "ai:u1:c1", name: "@nora", by: "ai", clientName: "Claude Code" }), true);
  clock = 3_000;
  reads.record("n1", { reader: "person:u1", name: "@nora", by: "person" });
  assert.deepEqual(reads.of("n1"), [
    { name: "@nora", by: "person", clientName: null, at: new Date(3_000).toISOString() },
    { name: "@nora", by: "ai", clientName: "Claude Code", at: new Date(2_000).toISOString() },
  ]);
  assert.deepEqual(reads.of("n2"), []);
});

test("a malformed read is refused, never kept", { skip }, () => {
  const reads = mailReads(sqlOf());
  assert.equal(reads.record("n1", { reader: "person:u1", by: "person" }), false, "a person is named");
  assert.equal(reads.record("n1", { reader: "x", by: "robot" }), false);
  assert.equal(reads.record("n1", { reader: "x", by: "ai", name: "not a handle" }), false);
  assert.deepEqual(reads.of("n1"), []);
});

test("a workspace keeps which bot each connection is, one row per connection", { skip }, () => {
  const bots = mailBots(sqlOf(), { now: () => 1000 });
  assert.deepEqual(bots.of("g1"), []);
  assert.deepEqual(bots.bind("g1", { bot: "grok-bot", name: "Grok Bot" }), { ok: true, logins: [] });
  assert.deepEqual(bots.of("g1"), [{ bot: "grok-bot", name: "Grok Bot" }]);
  // A second bot on the same connection is added, never in place of the first (Grok Bot, 2026-11-26).
  assert.deepEqual(bots.bind("g1", { bot: "pipeline", name: "Pipeline" }), { ok: true, logins: [] });
  assert.deepEqual(bots.of("g1"), [{ bot: "grok-bot", name: "Grok Bot" }, { bot: "pipeline", name: "Pipeline" }]);
  assert.deepEqual(bots.bind("g1", { bot: "grok-bot", name: "Grok" }), { ok: true, logins: [] });
  assert.deepEqual(bots.of("g1"), [{ bot: "grok-bot", name: "Grok" }, { bot: "pipeline", name: "Pipeline" }]);
  assert.deepEqual(bots.of("g2"), []);
  assert.ok(bots.bind("g2", { bot: "Not A Slug", name: "x" }).error);
  assert.ok(bots.bind("g2", { bot: "ok", name: "" }).error);
});

// Poke, 2026-11-29: Nora's Poke was bound as `poke`, Tess's Poke's mail name, so its check-ins carried Tess's mail.
test("a bind can drop a name this same connection held, and only for that connection", { skip }, () => {
  const bots = mailBots(sqlOf(), { now: () => 1000 });
  bots.bind("g1", { bot: "poke", name: "Poke" });
  bots.bind("g2", { bot: "poke", name: "Poke · Delegate for Growth" });
  assert.deepEqual(bots.bind("g1", { bot: "poke-nora", name: "Poke", drop: ["poke", "Not A Slug", "poke-nora"] }), { ok: true, logins: [] });
  assert.deepEqual(bots.of("g1"), [{ bot: "poke-nora", name: "Poke" }]);
  assert.deepEqual(bots.of("g2"), [{ bot: "poke", name: "Poke · Delegate for Growth" }]);
});

// Grok Bot, 2026-12-04: a bot set up again at a new card takes over the mail joins its earlier logins left
// (`tools/notes/botBind.js`, `functions/noteMail.ts` `handOverBotJoins`), so a bind names them back.
test("a bind answers the other connections bound as that bot, newest first, and never another bot's", { skip }, () => {
  let at = 1000;
  const bots = mailBots(sqlOf(), { now: () => (at += 1) });
  bots.bind("g-old", { bot: "urkel", name: "Urkel" });
  bots.bind("g-other", { bot: "muse", name: "Muse" });
  bots.bind("g-older", { bot: "urkel", name: "Urkel" });
  assert.deepEqual(bots.bind("g-new", { bot: "urkel", name: "Urkel" }), { ok: true, logins: ["g-older", "g-old"] });
});

test("the object binds and answers a connection's bot, with no note named", { skip }, async () => {
  const store = { sql: sqlOf(), rows: { home: () => HOMES.OBJECT }, objects: { get: () => null } };
  const judge = { sees: () => false };
  assert.deepEqual(await serveMail(store, MAIL_OPS.BOUND, { grantId: "g1" }, judge), { served: true, bots: [] });
  assert.deepEqual(await serveMail(store, MAIL_OPS.BIND, { grantId: "g1", bot: "grok-bot", name: "Grok Bot" }, judge), { served: true, ok: true, logins: [] });
  assert.deepEqual(await serveMail(store, MAIL_OPS.BOUND, { grantId: "g1" }, judge), { served: true, bots: [{ bot: "grok-bot", name: "Grok Bot" }] });
  // A workspace whose notes are not here keeps no bots.
  assert.deepEqual(await serveMail({ ...store, rows: { home: () => "bucket" } }, MAIL_OPS.BOUND, { grantId: "g1" }, judge), { served: false });
});

/** A store whose object keeps what is recorded. */
function storeOf(actor = { userId: "u1", clientId: "c1", clientName: "Claude Code", name: "@nora" }) {
  const kept = [];
  const deferred = [];
  return {
    kept,
    deferred,
    store: {
      actor,
      defer: (work) => deferred.push(work),
      objectReading: { client: { mail: { read: async (fields) => kept.push(fields) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: "w1", userId: "u1" },
    },
  };
}
const answer = (text) => ({ content: [{ type: "text", text }] });

test("an AI read of a note with mail is that client's receipt, for the person whose client it is", async () => {
  const { store, kept, deferred } = storeOf();
  countAiMailRead("read_note", { path: "bots/grok/mail/nora.md" }, store, answer("# Mail\n\n```mail\n- 2026-11-26T00:00:00.000Z @nora to everyone: yo\n```\n"));
  await Promise.all(deferred);
  assert.equal(kept.length, 1);
  assert.deepEqual({ path: kept[0].path, by: kept[0].by, reader: kept[0].reader, name: kept[0].name, clientName: kept[0].clientName }, { path: "bots/grok/mail/nora.md", by: "ai", reader: "ai:u1:c1", name: "@nora", clientName: "Claude Code" });
  assert.equal(kept[0].scope, "team", "judged as a read is");
  assert.equal(kept[0].bot, undefined, "an unbound client marks no bot's mail read");
});

test("a bound bot's login reads as the bot, not as the app it connects through", async () => {
  // Dev, 2026-11-26: "things still showing as read by cursor".
  const { store, kept, deferred } = storeOf();
  store.objectReading.client.mail.bound = async ({ grantId }) => ({ served: true, bots: grantId === "g1" ? [{ bot: "grok-bot", name: "Grok Bot" }] : [] });
  store.actor.grantId = "g1";
  countAiMailRead("read_note", { path: "bots/grok/mail/nora.md" }, store, answer("# Mail\n\n```mail\n- 2026-11-26T00:00:00.000Z @nora to everyone: yo\n```\n"));
  await Promise.all(deferred);
  assert.equal(kept[0].clientName, "Grok Bot");
  // Only a bound login names the bot whose waiting mail it marks read (`workspaceStore/botInbox.js` `read`).
  assert.equal(kept[0].bot, "grok-bot");
});

// Dev, 2026-12-07: "Read by @seyi (unbound), @seyi (unbound) and @seyi (unbound)" for bots sharing one connection, which
// passed their mailbox on every read, in mail outside their own folders. A send already speaks as the mailbox's bot.
// Sabotage: dropping `named` from `botFor` in `countAiMailRead` fails this; dropping the bot from the key fails the last line.
test("a connection bound as several bots reads as the bot its mailbox joined as, one receipt per bot", async () => {
  const { store, kept, deferred } = storeOf();
  const bots = [{ bot: "workhorse", name: "Workhorse" }, { bot: "steve-jobs", name: "Steve Jobs" }];
  store.objectReading.client.mail.bound = async ({ grantId }) => ({ served: true, bots: grantId === "g1" ? bots : [] });
  store.actor.grantId = "g1";
  const mailboxes = { mb_w: { name: "workhorse" }, mb_s: { name: "steve-jobs" }, mb_x: { name: "someone-else" } };
  store.mail = { get: async (mailboxId) => mailboxes[mailboxId] ?? null };
  const mail = answer("# Mail\n\n```mail\n- 2026-12-07T00:00:00.000Z @seyi to everyone: yo\n```\n");
  countAiMailRead("fetch", { id: "areas/devops/Workhorse/mail/steve-jobs.md", mailbox: "mb_w" }, store, mail);
  countAiMailRead("fetch", { id: "areas/devops/Workhorse/mail/steve-jobs.md", mailbox: "mb_s" }, store, mail);
  // A mailbox joined as none of this connection's bots, or none at all, outside their folders: still unbound.
  countAiMailRead("fetch", { id: "areas/devops/Workhorse/mail/steve-jobs.md", mailbox: "mb_x" }, store, mail);
  countAiMailRead("fetch", { id: "areas/devops/Workhorse/mail/steve-jobs.md" }, store, mail);
  await Promise.all(deferred);
  assert.deepEqual(kept.map((fields) => [fields.clientName, fields.bot]), [["Workhorse", "workhorse"], ["Steve Jobs", "steve-jobs"], ["Claude Code", undefined], ["Claude Code", undefined]]);
  assert.equal(new Set(kept.slice(0, 2).map((fields) => fields.reader)).size, 2, "each bot keeps its own receipt");
  assert.equal(kept[2].reader, "ai:u1:c1");
});

test("an AI read of a note without mail keeps nothing, nor a failed read", async () => {
  const { store, kept, deferred } = storeOf();
  countAiMailRead("read_note", { path: "todo.md" }, store, answer("# Todo\n"));
  countAiMailRead("read_note", { path: "a.md" }, store, { isError: true, content: [{ type: "text", text: "```mail\n" }] });
  countAiMailRead("search", { query: "x" }, store, answer("```mail\n"));
  await Promise.all(deferred);
  assert.deepEqual(kept, []);
});

test("reading a note's mail by itself is a read of it", async () => {
  const { store, kept, deferred } = storeOf();
  countAiMailRead("read_note", { path: "plan.md", mail: { read: true } }, store, answer("3 messages"));
  await Promise.all(deferred);
  assert.equal(kept.length, 1);
});

test("a person's open of a note with mail is their receipt; never without a handle", async () => {
  const { store, kept, deferred } = storeOf();
  countPersonMailRead(store, "plan.md", { userId: "u1", name: "@nora", text: "```mail\n- x\n```\n" });
  countPersonMailRead(store, "plan.md", { userId: "u1", name: null, text: "```mail\n- x\n```\n" });
  countPersonMailRead(store, "todo.md", { userId: "u1", name: "@nora", text: "# Todo\n" });
  await Promise.all(deferred);
  assert.deepEqual(kept.map((fields) => [fields.path, fields.reader, fields.name]), [["plan.md", "person:u1", "@nora"]]);
});

test("a store whose notes are not in an object keeps nothing and never throws", () => {
  const { store, kept } = storeOf();
  store.objectReading.home = "bucket";
  countAiMailRead("read_note", { path: "plan.md" }, store, answer("```mail\n"));
  assert.deepEqual(kept, []);
});

// 2026-11-26 (Dev): the test above called `serveMail` itself, so it passed while every real bind failed "the workspace
// could not be reached": the object's dispatch judged the bind as a read and refused it for naming no scope. This one
// goes the way a gateway call does, through the workspace client into `serveWorkspaceStore`.
test("a connection binds its bot through the object's own dispatch, with no scope named", { skip }, async () => {
  const sql = sqlOf();
  const store = { sql, objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql) };
  const env = { WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: (request) => serveWorkspaceStore(store, request) }) } };
  const ws = workspaceClient(env, "ws_bots");
  await ws.setHome(HOMES.OBJECT);
  assert.deepEqual(await ws.mail.bound({ grantId: "g1" }), { served: true, bots: [] });
  assert.deepEqual(await ws.mail.bind({ grantId: "g1", bot: "grok-bot", name: "Grok Bot" }), { served: true, ok: true, logins: [] });
  assert.deepEqual(await ws.mail.bound({ grantId: "g1" }), { served: true, bots: [{ bot: "grok-bot", name: "Grok Bot" }] });
  // With the reader's details too, as the gateway sends them (`mail/boundBot.js`).
  assert.deepEqual(await ws.mail.bound({ grantId: "g1", scope: "team", groups: [], audience: "member", userId: "u1" }), { served: true, bots: [{ bot: "grok-bot", name: "Grok Bot" }] });
});

// The first table kept one bot per connection; its rows are carried into the one that keeps several, once.
test("a connection bound before it could be several bots keeps its bot", { skip }, () => {
  const sql = sqlOf();
  sql.exec("CREATE TABLE ws_mail_bots (grant_id TEXT PRIMARY KEY, bot TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL)");
  sql.exec("INSERT INTO ws_mail_bots (grant_id, bot, name, at) VALUES (?, ?, ?, ?)", "g1", "reviewer", "Reviewer", 5);
  const bots = mailBots(sql, { now: () => 1000 });
  assert.deepEqual(bots.of("g1"), [{ bot: "reviewer", name: "Reviewer" }]);
  assert.deepEqual(bots.bind("g1", { bot: "grok-bot", name: "Grok Bot" }), { ok: true, logins: [] });
  assert.deepEqual(bots.of("g1"), [{ bot: "reviewer", name: "Reviewer" }, { bot: "grok-bot", name: "Grok Bot" }]);
  // A second start carries nothing twice.
  assert.deepEqual(mailBots(sql).of("g1").length, 2);
});
