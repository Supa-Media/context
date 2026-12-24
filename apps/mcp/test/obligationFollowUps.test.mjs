// SUPA-228 Step 0 follow-ups: a person's own reply to their role mail is the receipt (by the account the gateway
// staged, never by a mail name), and an obligation the assistant leaves past its due time goes back to the person.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import mail from "../../../packages/shared/src/mail.cjs";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { obligations, obligationsDue, ROLE_MAIL_DUE_MS } from "../src/workspaceStore/obligations.js";
import { stagePersonLine, takePersonLine } from "../src/workspaceStore/personLines.js";
import { stagePersonMail } from "../src/tools/notes/urgentMail.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { judgeFor } from "../src/workspaceStore/serve.js";
import { serveMail, MAIL_OPS } from "../src/workspaceStore/mailOps.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { seedChart } from "./orgSeats.mjs";

function sqlite() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(q, ...args) {
      const result = db.prepare(q).all(...args);
      return { toArray: () => result };
    },
  };
}

// Invented positions and people only.
const seat = (id, kind, actor, parent = null) => ({ id, kind, actor, parent, areas: [], path: `organization/positions/${id}.md` });
const SEATS = [
  seat("chief", "human", "user-chief"),
  seat("chief-assistant", "bot", "aide", "chief"),
  seat("other-lead", "human", "user-other", "chief"),
  seat("chief-vacancy", "human", null, "chief"),
];
const MAIL_POWER = { from: "chief-assistant", to: "chief", areas: [], actions: [], exclusions: [], expiresAt: null, powers: ["mail", "obligations"], grantedBy: "chief" };

function world() {
  const sql = sqlite();
  assert.equal(seedChart(sql, { mailSeats: SEATS, links: [MAIL_POWER] }).ok, true);
  const bots = {
    cardOfMail: (name) => (["aide"].includes(name) ? { props: { belongs_to: "@chief" } } : null),
    mailOf: (v) => v,
  };
  const rows = { byNoteId: (id) => ({ path: "areas/test/mail/" + id + ".md" }) };
  const orgCore = { hold: [] };
  const inbox = () => botInbox(sql, { rows, directory: () => bots, orgCore: () => orgCore });
  const routines = { inbox: inbox(), bots, budget: () => null };
  let text = "# Test\n";
  const watch = botMailWatch(sql, {
    rows,
    objects: { get: () => ({ body: new TextEncoder().encode(text) }) },
    facts: { props: () => ({ props: [] }) },
    tell: () => {},
    defer: () => {},
    orgCore: () => orgCore,
    routines,
  });
  let clock = Date.now() - 5000;
  // `account`: the gateway staged this line as that person's own (`personLines.js`), as `stagePersonMail` does.
  function send(from, to, replyTo, mailKind = "ask", account = null) {
    const at = new Date(++clock).toISOString();
    if (account !== null) assert.equal(stagePersonLine(sql, { noteId: "n", sender: from, at, account }, clock), true);
    const outcome = mail.appendMail(text, { from, to, at, replyTo, mailKind, text: "Check this request" });
    assert.equal(outcome.error, undefined);
    for (const change of outcome.changes) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
    watch.noted("notes/n.md", { created: false, changed: true });
    watch.drain();
    return at;
  }
  const pending = () => sql.exec("SELECT pending FROM ws_position_mail").toArray().map((r) => r.pending);
  return { sql, send, inbox, pending, store: obligations(sql) };
}

test("the person's own reply, staged with their account, is the receipt and clears the position's mail", () => {
  const { send, inbox, store, pending } = world();
  const root = send("@sender", "role:chief");
  const [open] = store.openFor("aide");
  assert.equal(open.owed_by, "user-chief");
  // A line that merely names the person's account as its mail name proves nothing.
  send("user-chief", "everyone", root, "note");
  assert.equal(store.openFor("aide").length, 1, "a mail name equal to the account id is not the person");
  // The person's own line, staged by the gateway with their account, is the receipt: theirs, for nobody else.
  send("chief", "everyone", root, "note", "user-chief");
  assert.equal(store.openFor("aide").length, 0);
  const done = store.get(open.id);
  assert.deepEqual([done.receipt.by, done.receipt.for_whom, done.receipt.power, done.receipt.kind], ["user-chief", null, null, "reply"]);
  assert.deepEqual(pending(), [0], "the position's mail is answered too");
  assert.equal(inbox().check("aide").length, 0);
});

test("the manager's own reply answers a vacancy's routed ask, and only that ask leaves the assistant's queue", () => {
  const { send, inbox, store, pending } = world();
  const vacant = send("@sender", "role:chief-vacancy");
  send("@sender", "role:chief");
  assert.equal(inbox().check("aide").length, 2);
  send("chief", "everyone", vacant, "note", "user-chief");
  assert.deepEqual(pending().sort(), [0, 1]);
  const left = inbox().check("aide");
  assert.deepEqual(left.map((a) => a.position), ["chief"]);
  assert.equal(store.openFor("aide").length, 1);
});

test("another person's staged reply clears nothing; the assistant's mail name still answers for the person", () => {
  const { send, store, pending } = world();
  const root = send("@sender", "role:chief");
  send("other", "everyone", root, "note", "user-other");
  assert.equal(store.openFor("aide").length, 1);
  assert.deepEqual(pending(), [1]);
  send("aide", "everyone", root, "note");
  assert.equal(store.openFor("aide").length, 0);
});

test("a staged line is taken once, only for its exact note, sender and time, and a stale one is refused", () => {
  const sql = sqlite();
  const now = Date.now();
  const at = new Date(now).toISOString();
  assert.equal(stagePersonLine(sql, { noteId: "n", sender: "chief", at, account: "user-chief" }, now), true);
  assert.equal(stagePersonLine(sql, { noteId: "n", sender: "chief", at, account: "bad account!" }, now), false);
  assert.equal(stagePersonLine(sql, { noteId: "n", sender: "chief", at: new Date(now - 120_000).toISOString(), account: "user-chief" }, now), false);
  assert.equal(takePersonLine(sql, "other-note", { from: "chief", at }), null);
  assert.equal(takePersonLine(sql, "n", { from: "someone", at }), null);
  assert.equal(takePersonLine(sql, "n", { from: "chief", at }), "user-chief");
  assert.equal(takePersonLine(sql, "n", { from: "chief", at }), null);
});

test("the gateway stages only a person's own line: never a bot's, a helper's, a job's or Tex's", async () => {
  const staged = [];
  const storeOf = (actor, extra = {}) => ({ actor, objectMail: { person: async (path, fields) => staged.push({ path, ...fields }) }, ...extra });
  const line = { path: "areas/a/mail/x.md", at: "2026-12-16T00:00:00.000Z", entry: { kind: "mail", from: "nora" }, bots: [], helper: null, speakingBot: null };
  await stagePersonMail(storeOf({ clientId: "c1" }), line);
  assert.deepEqual(staged, [{ path: line.path, sender: "nora", at: line.at }]);
  await stagePersonMail(storeOf({ clientId: "c1" }), { ...line, bots: [{ bot: "aide" }] });
  await stagePersonMail(storeOf({ clientId: "c1" }), { ...line, speakingBot: { bot: "aide" } });
  await stagePersonMail(storeOf({ clientId: "c1" }), { ...line, helper: { mail: "x-via-aide" } });
  await stagePersonMail(storeOf({ clientId: "context_texts" }), line);
  await stagePersonMail(storeOf({ clientId: "c1" }, { mailTurn: { job: "j1" } }), line);
  await stagePersonMail(storeOf({ clientId: "c1" }), { ...line, entry: { kind: "joined", from: "nora" } });
  assert.equal(staged.length, 1);
});

test("role mail an assistant leaves past its due time goes back to the person on the alarm", () => {
  const { sql, send, inbox, store } = world();
  const root = send("@sender", "role:chief");
  const [open] = store.openFor("aide");
  assert.equal(open.due_at, open.opened_at + ROLE_MAIL_DUE_MS);
  const due = obligationsDue(sql);
  assert.equal(due.wake(), open.due_at);
  assert.deepEqual(due.run(open.due_at - 1), [], "not before it is due");
  assert.equal(due.run(open.due_at + 1).length, 1);
  const back = store.get(open.id);
  assert.deepEqual([back.handled_by, back.owed_by, back.via, back.power, back.receipt], ["user-chief", "user-chief", "returned", null, null]);
  assert.equal(due.wake(), null, "nothing else to wake for");
  assert.equal(inbox().check("aide").length, 0, "the assistant's queue no longer lists it");
  assert.deepEqual(store.openFor("user-chief").map((o) => o.id), [open.id]);
  // Once handed back, only the person (by account) or a close clears it, never the assistant's late reply.
  send("aide", "everyone", root, "note");
  assert.equal(store.openFor("user-chief").length, 1);
  send("chief", "everyone", root, "note", "user-chief");
  assert.equal(store.openFor("user-chief").length, 0);
  assert.equal(store.get(open.id).receipt.by, "user-chief");
});

test("a returned obligation cannot be opened directly, and a newer ask goes to the assistant again", () => {
  const store = obligations(sqlite());
  assert.equal(store.open({ source: "mail", noteId: "n", thread: "t", owedBy: "user-chief", via: "returned", at: 1 }), null);
  const id = store.open({ source: "mail", noteId: "n", thread: "t", owedBy: "user-chief", handledBy: "aide", power: "mail", via: "assistant", at: 100, due: 200 });
  assert.equal(store.handBack(300).length, 1);
  assert.equal(store.returned("mail", "n", "t", "user-chief"), true);
  store.open({ source: "mail", noteId: "n", thread: "t", owedBy: "user-chief", handledBy: "aide", power: "mail", via: "assistant", at: 400, due: 500 });
  assert.deepEqual([store.get(id).handled_by, store.get(id).via], ["aide", "assistant"]);
  assert.equal(store.returned("mail", "n", "t", "user-chief"), false);
});

test("the object stages a person's line only for a member who can see the note, with the account the gateway sent", async () => {
  const NOTE = "0199a000-0000-7000-8000-0000000000b1";
  const SECRET = "0199a000-0000-7000-8000-0000000000b2";
  const { sql, transact } = durableSqlite();
  const store = { sql, transact, objects: texObjects(sql), rows: workspaceRows(sql) };
  store.rows.pinWorkspace("ws");
  store.rows.put([
    { id: "f1", path: "areas", kind: "folder", at: 1 },
    { id: "f2", path: "private", kind: "folder", at: 1 },
    { id: "r1", noteId: NOTE, path: "areas/a/mail/x.md", kind: "file", at: 1, storageKey: `notes/${NOTE}.md` },
    { id: "r2", noteId: SECRET, path: "private/x.md", kind: "file", at: 1, storageKey: `notes/${SECRET}.md` },
  ]);
  store.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "private", visibility: "private" }], notes: [] }, "member");
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  const at = new Date().toISOString();
  const member = { scope: "team", groups: [], audience: "member", userId: "user-chief" };
  const ask = async (fields, judged = member) => await serveMail(store, MAIL_OPS.PERSON, { sender: "chief", at, ...fields, ...judged }, judgeFor(store.rows, judged, null));
  assert.deepEqual(await ask({ path: "areas/a/mail/x.md" }), { served: true, ok: true });
  assert.equal(takePersonLine(sql, NOTE, { from: "chief", at }), "user-chief");
  // A note the reader may not see, a reading with no account, and a guest's or a chat's reading stage nothing.
  assert.deepEqual(await ask({ path: "private/x.md" }), { served: true, ok: false });
  assert.deepEqual(await ask({ path: "areas/a/mail/x.md" }, { scope: "team", groups: [], audience: "member" }), { served: true, ok: false });
  // A guest's or a chat's reading is never a member's own line, even where its rules let it see the note.
  for (const audience of ["guest", "chat"]) {
    const fields = { path: "areas/a/mail/x.md", sender: "chief", at, scope: "team", groups: [], audience, userId: "user-chief" };
    assert.deepEqual(await serveMail(store, MAIL_OPS.PERSON, fields, { sees: () => true }), { served: true, ok: false });
  }
  assert.equal(takePersonLine(sql, SECRET, { from: "chief", at }), null);
});
