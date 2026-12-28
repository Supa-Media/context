// Ask states, webhook retries, escalation and dead letters (`src/workspaceStore/askStates.js`; agent mail v2 changes 4
// and 5, Seyi, 2026-12-05). Two people's bots share one workspace, and nothing crosses between them.
// Fake values only.
//
// Sabotage: in `askStates.js` `run`, escalate to `delegateOfPrincipal(where(), "@nora")` for every bot → "never across
// principals" fails; drop `states.seen(...)` from `withAskStates` `check` → "a check-in delivers it" fails; treat a
// non-2xx as delivered in `delivered` → "a webhook's non-2xx is retried" fails; count an escalated row as escalated in
// `sentBy` once seen → "an ack marks it seen and closes its unseen escalation" fails on the sender's list; drop the overdue
// loop in `run` → the same test fails past its due time; `escalationTarget` always asking the principal again → "an
// escalation goes to one target once" fails on the re-escalation.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { areaRoutinesWatch } from "../src/workspaceStore/areaRoutines.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { askDueAt, easternLabel } from "../src/workspaceStore/askDue.js";
import { DEAD_AFTER_MS, LOOP_LIMIT_MS, PERSON_LIMIT_MS, RETRY_BACKOFF_MS } from "../src/workspaceStore/askStates.js";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { noCard } from "./cardRead.mjs";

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
  const { changes, error } = mail.appendMail(text, entry);
  assert.equal(error, undefined);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}

const NORA_AREA = "areas/ops";
const KIM_AREA = "areas/growth";
const TO_WORKER = `${NORA_AREA}/mail/ada.md`;
const TO_KBOT = `${KIM_AREA}/mail/ada.md`;
const START = "2026-12-06T05:00:00.000Z";
const card = (holder) => ({ bot: holder, holder });

/**
 * Nora's bots: Worker holds ops, Ops Bot is her delegate, Keeper owns her dead letters. Kim's bots: Kbot holds growth,
 * Helper Bot is her delegate and owns her dead letters (no `dead_letter:`).
 */
function world({ webhook = () => ({ ok: false, status: 0, hook: false }) } = {}) {
  let clock = Date.parse(START);
  const notes = new Map([
    ["c1", { path: "bots/nora/worker/about.md", text: "" }],
    ["c2", { path: "bots/nora/ops-bot/about.md", text: "" }],
    ["c3", { path: "bots/nora/keeper/about.md", text: "" }],
    ["c4", { path: "bots/kim/kbot/about.md", text: "" }],
    ["c5", { path: "bots/kim/helper-bot/about.md", text: "" }],
    ["p1", { path: "areas/people/nora.md", text: "" }],
    ["p2", { path: "areas/people/kim.md", text: "" }],
  ]);
  const props = new Map([
    [`${NORA_AREA}/about.md`, { owner: "Worker" }],
    [`${KIM_AREA}/about.md`, { owner: "Kbot" }],
    ["bots/nora/worker/about.md", card("Worker")],
    ["bots/nora/ops-bot/about.md", card("Ops Bot")],
    ["bots/nora/keeper/about.md", card("Keeper")],
    ["bots/kim/kbot/about.md", card("Kbot")],
    ["bots/kim/helper-bot/about.md", card("Helper Bot")],
    ["areas/people/nora.md", { kind: "person", holder: "@nora", delegate: "Ops Bot", dead_letter: "Keeper" }],
    ["areas/people/kim.md", { kind: "person", holder: "@kim", delegate: "Helper Bot" }],
  ]);
  const rows = {
    filesUnder: (prefix) => [...notes].filter(([, note]) => note.path.startsWith(prefix)).map(([noteId, note]) => ({ path: note.path, noteId })),
    byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null),
    byPath: (path) => {
      const found = [...notes].find(([, note]) => note.path === path);
      return found === undefined ? null : { noteId: found[0], path };
    },
  };
  const objects = {
    get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    },
  };
  const facts = {
    props: ({ paths }) => ({ served: true, props: paths.filter((path) => props.has(path)).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: props.get(path) }) })) }),
    jobs: () => ({ jobs: { areas: "areas" } }),
  };
  const sql = durableSql();
  const told = [];
  const tell = (message) => {
    told.push(message);
    return Promise.resolve(webhook(message));
  };
  let armed = 0;
  const routines = areaRoutinesWatch(sql, { rows, objects, facts, findAreasRoot: () => "areas", tell, arm: () => (armed += 1), defer: (work) => work(), now: () => clock });
  const mailWatch = botMailWatch(sql, { rows, objects, facts, routines, tell, defer: () => {}, now: () => clock });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    routines.noted(`notes/${id}.md`, { changed: true });
    mailWatch.noted(`notes/${id}.md`, { changed: true });
    mailWatch.drain();
  };
  const ask = (id, path, entry) => {
    const at = new Date(clock).toISOString();
    save(id, path, withMail(notes.get(id)?.text ?? "", { mailKind: "ask", at, ...entry }));
    return at;
  };
  const states = () => routines.inbox.states;
  const row = (bot) => sql.exec("SELECT * FROM ws_ask_states WHERE bot = ?", bot).toArray()[0];
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { routines, states, save, ask, notes, props, sql, told, row, settle, armed: () => armed, at: (ms) => (clock = ms), now: () => clock };
}

test("an ask moves sent > seen > accepted > done, with its due time", { skip }, async () => {
  const w = world();
  const asked = w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Ship the report by 3 PM", topic: "report" });
  const sent = w.row("worker");
  assert.ok(sent, "a v2 ask has a state");
  assert.equal(sent.seen_at, null);
  assert.equal(sent.due_at, askDueAt("by 3 PM", Date.parse(START)));
  assert.ok(w.armed() > 0, "its seen limit is on the alarm");
  // A check-in delivers it.
  w.at(Date.parse(START) + 5 * 60_000);
  const [item] = w.routines.inbox.check("Worker").filter((each) => each.kind === "mail");
  assert.equal(item.state, "seen");
  assert.equal(item.dueAt, sent.due_at);
  assert.equal(w.row("worker").seen_by, "check");
  // An [ack] in its thread accepts it, and leaves it waiting.
  w.at(Date.parse(START) + 6 * 60_000);
  w.save("m1", TO_WORKER, withMail(w.notes.get("m1").text, { from: "worker", mailKind: "ack", text: "On it.", at: new Date(w.now()).toISOString(), replyTo: asked }));
  assert.equal(w.row("worker").accepted_at, w.now());
  assert.equal(w.routines.inbox.check("Worker").filter((each) => each.kind === "mail")[0].state, "accepted");
  // A reply in its thread is done.
  w.at(Date.parse(START) + 9 * 60_000);
  w.save("m1", TO_WORKER, withMail(w.notes.get("m1").text, { from: "worker", text: "Here it is.", at: new Date(w.now()).toISOString(), replyTo: asked }));
  assert.equal(w.row("worker").done_by, "thread");
  assert.notEqual(w.row("worker").done_at, null);
  assert.deepEqual(w.routines.inbox.check("Worker").filter((each) => each.kind === "mail"), []);
});

test("unseen past 20 minutes escalates to the bot's principal's delegate, then dead-letters an hour later", { skip }, () => {
  const w = world();
  w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS - 1000);
  assert.deepEqual(w.routines.run().length >= 0 && w.row("worker").escalated_at, null);
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  assert.ok(w.routines.wake() <= w.now());
  w.routines.run();
  assert.equal(w.row("worker").escalated_to, "ops-bot");
  // The delegate's check lists it, only where its connection may read the note.
  const held = w.states().heldBy("ops-bot", () => true);
  assert.deepEqual(held.map(({ kind, bot, note }) => ({ kind, bot, note })), [{ kind: "escalation", bot: "worker", note: TO_WORKER }]);
  assert.deepEqual(w.states().heldBy("ops-bot", (path) => path !== TO_WORKER), []);
  // The sender sees where it stands.
  assert.deepEqual(w.states().sentBy("@ada", () => true).map(({ bot, escalatedTo }) => ({ bot, escalatedTo })), [{ bot: "worker", escalatedTo: "ops-bot" }]);
  // Still unseen an hour later: Nora's dead-letter list (Keeper), not the delegate's.
  w.at(Date.parse(START) + LOOP_LIMIT_MS + DEAD_AFTER_MS);
  w.routines.run();
  assert.equal(w.row("worker").dead_owner, "keeper");
  assert.equal(w.row("worker").dead_reason, "unseen");
  assert.deepEqual(w.states().heldBy("ops-bot", () => true), []);
  assert.deepEqual(w.states().heldBy("keeper", () => true).map(({ kind }) => kind), ["dead_letter"]);
  // Keeper closes it: it leaves the list.
  const closed = w.routines.inbox.close("keeper", { noteId: "m1", note: TO_WORKER });
  assert.equal(closed.closed, 1);
  assert.deepEqual(w.states().heldBy("keeper", () => true), []);
});

/** The `ask_states_run` line one alarm turn logs at `at`. */
function runLog(w, at) {
  w.at(at);
  const logged = [];
  const log = console.log;
  console.log = (line) => logged.push(String(line));
  try {
    w.routines.run();
  } finally {
    console.log = log;
  }
  return logged.map((line) => JSON.parse(line)).find((line) => line.event === "ask_states_run");
}

// SUPA-277 Live read: the run's log names each dead letter (bot, note id, thread, reason) and whether the ask was signed
// with its own recipient's name, so a read can tell the sender bug (#1117) from a dark seat. Names and ids only.
test("the run's log names each dead letter and flags one signed with its recipient's own name", { skip }, () => {
  const w = world();
  w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  // As the pre-#1117 lifecycle runner left it: the ask signed with its recipient's own name.
  w.sql.exec("UPDATE ws_ask_states SET sender = 'Worker' WHERE bot = 'worker'");
  const run = runLog(w, Date.parse(START) + LOOP_LIMIT_MS + DEAD_AFTER_MS);
  assert.equal(run.dead, 1);
  assert.equal(run.selfAddressed, 1);
  assert.deepEqual(run.deadLetters, [{ bot: "worker", noteId: "m1", thread: w.row("worker").thread_key || null, reason: "unseen", self: true }]);
  assert.ok(!JSON.stringify(run).includes("Anything?"), "never the ask's words");
});

test("a dead letter from another sender is not flagged self-addressed", { skip }, () => {
  const w = world();
  w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  const run = runLog(w, Date.parse(START) + LOOP_LIMIT_MS + DEAD_AFTER_MS);
  assert.equal(run.selfAddressed, 0);
  assert.deepEqual(run.deadLetters.map(({ bot, self }) => ({ bot, self })), [{ bot: "worker", self: false }]);
});

test("an ack marks it seen and closes its unseen escalation; past due with no answer it escalates again", { skip }, () => {
  const w = world();
  const asked = w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything by 6 PM?", topic: "check" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  assert.equal(w.row("worker").escalated_to, "ops-bot");
  assert.deepEqual(w.states().sentBy("@ada", () => true).map(({ escalatedTo }) => escalatedTo), ["ops-bot"]);
  w.at(Date.parse(START) + LOOP_LIMIT_MS + 60_000);
  w.save("m1", TO_WORKER, withMail(w.notes.get("m1").text, { from: "worker", mailKind: "ack", text: "On it.", at: new Date(w.now()).toISOString(), replyTo: asked }));
  assert.equal(w.row("worker").seen_by, "ack");
  assert.equal(w.row("worker").escalation_closed_at, w.now());
  assert.deepEqual(w.states().heldBy("ops-bot", () => true), [], "off the delegate's list");
  assert.deepEqual(w.states().sentBy("@ada", () => true), [], "off the sender's list: not unseen, not escalated");
  // Before its due time an acked ask stays put.
  const due = w.row("worker").due_at;
  w.at(due - 1000);
  w.routines.run();
  assert.deepEqual(w.states().heldBy("ops-bot", () => true), []);
  // Past its due time with no answer or close it escalates again, as past due (Steve, t_yhi3), once; never dead-lettered.
  assert.ok(w.routines.wake() <= due, "its due time is on the alarm");
  w.at(due + 1000);
  // The run counts the overdue escalation it pushed to the delegate (Bug Basher on #483: dropping that push passed).
  const logged = [];
  const log = console.log;
  console.log = (line) => logged.push(String(line));
  try {
    w.routines.run();
  } finally {
    console.log = log;
  }
  const runs = logged.map((line) => JSON.parse(line)).filter((line) => line.event === "ask_states_run");
  assert.deepEqual(runs.map(({ escalated }) => escalated), [1], "one overdue escalation, pushed to the delegate");
  assert.equal(w.row("worker").escalated_to, "ops-bot");
  assert.deepEqual(w.states().heldBy("ops-bot", () => true).map(({ kind, overdue }) => ({ kind, overdue })), [{ kind: "escalation", overdue: true }]);
  assert.deepEqual(w.states().sentBy("@ada", () => true).map(({ state, escalatedTo, overdue }) => ({ state, escalatedTo, overdue })), [{ state: "accepted", escalatedTo: "ops-bot", overdue: true }]);
  const escalatedAt = w.row("worker").escalated_at;
  w.at(due + DEAD_AFTER_MS);
  w.routines.run();
  assert.equal(w.row("worker").escalated_at, escalatedAt, "escalated once");
  assert.equal(w.row("worker").dead_at, null);
  // An answer in its thread ends it.
  w.save("m1", TO_WORKER, withMail(w.notes.get("m1").text, { from: "worker", text: "Done.", at: new Date(w.now()).toISOString(), replyTo: asked }));
  assert.deepEqual(w.states().sentBy("@ada", () => true), []);
});

test("an ask acked before its limit never escalates for being unseen, nor before its due time", { skip }, () => {
  const w = world();
  const asked = w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  w.at(Date.parse(START) + 60_000);
  w.save("m1", TO_WORKER, withMail(w.notes.get("m1").text, { from: "worker", mailKind: "ack", text: "On it.", at: new Date(w.now()).toISOString(), replyTo: asked }));
  w.at(Date.parse(START) + LOOP_LIMIT_MS + DEAD_AFTER_MS);
  w.routines.run();
  assert.equal(w.row("worker").escalated_at, null);
  assert.equal(w.row("worker").dead_at, null);
  assert.deepEqual(w.states().sentBy("@ada", () => true), []);
});

test("an escalation goes to one target once: a newer line or a changed delegate never moves it", { skip }, () => {
  const w = world();
  const asked = w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  const first = w.row("worker");
  assert.equal(first.escalated_to, "ops-bot");
  // Nora's delegate changes, and the sender writes again in the still-unseen thread: it stays where it went, once.
  w.props.set("areas/people/nora.md", { kind: "person", holder: "@nora", delegate: "Keeper", dead_letter: "Keeper" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS + 5 * 60_000);
  w.save("m1", TO_WORKER, withMail(w.notes.get("m1").text, { from: "@ada", to: "worker", mailKind: "ask", text: "Still need this.", at: new Date(w.now()).toISOString(), replyTo: asked }));
  w.routines.run();
  assert.equal(w.row("worker").escalated_to, "ops-bot");
  assert.equal(w.row("worker").escalated_at, first.escalated_at, "not escalated again");
  assert.deepEqual(w.states().heldBy("keeper", () => true), [], "never on the new delegate's list");
  // Seen, then asked again in its thread: past its limit it escalates again, to the same target.
  w.routines.inbox.check("Worker");
  w.at(w.now() + 60_000);
  w.save("m1", TO_WORKER, withMail(w.notes.get("m1").text, { from: "@ada", to: "worker", mailKind: "ask", text: "And this?", at: new Date(w.now()).toISOString(), replyTo: asked }));
  assert.equal(w.row("worker").escalated_at, null, "its clock starts anew");
  w.at(w.now() + LOOP_LIMIT_MS);
  w.routines.run();
  assert.equal(w.row("worker").escalated_to, "ops-bot", "the same target, not the new delegate");
});

test("an ask acked after it escalated, before acks closed escalations, leaves both lists when the object starts", { skip }, () => {
  const w = world();
  w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  // As an ack left it before: seen, its escalation still open.
  w.sql.exec("UPDATE ws_ask_states SET seen_at = ?, seen_by = 'ack', accepted_at = ?, escalation_closed_at = NULL", w.now() + 1000, w.now() + 1000);
  assert.equal(w.states().heldBy("ops-bot", () => true).length, 1);
  areaRoutinesWatch(w.sql, { rows: { filesUnder: () => [], byNoteId: () => null, byPath: () => null }, objects: { get: () => null }, facts: null, findAreasRoot: () => "areas", now: () => w.now() });
  assert.equal(w.row("worker").escalation_closed_at, w.now() + 1000);
  assert.deepEqual(w.states().heldBy("ops-bot", () => true), []);
  assert.deepEqual(w.states().sentBy("@ada", () => true), []);
});

test("never across principals: Kim's bot escalates and dead-letters inside Kim's own bots", { skip }, () => {
  const w = world();
  w.ask("m2", TO_KBOT, { from: "@ada", to: "kbot", text: "Anything?", topic: "check" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  assert.equal(w.row("kbot").escalated_to, "helper-bot");
  w.at(Date.parse(START) + LOOP_LIMIT_MS + DEAD_AFTER_MS);
  w.routines.run();
  // No `dead_letter:` on Kim's card: her delegate owns her list. Never Nora's Keeper or Ops Bot.
  assert.equal(w.row("kbot").dead_owner, "helper-bot");
  assert.deepEqual(w.states().heldBy("keeper", () => true), []);
  assert.deepEqual(w.states().heldBy("ops-bot", () => true), []);
});

test("a check-in delivers it, so nothing escalates", { skip }, () => {
  const w = world();
  w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  w.at(Date.parse(START) + 10 * 60_000);
  w.routines.inbox.check("worker");
  w.at(Date.parse(START) + 2 * DEAD_AFTER_MS);
  w.routines.run();
  assert.equal(w.row("worker").escalated_at, null);
  assert.equal(w.row("worker").dead_at, null);
  assert.equal(w.states().wake(), null);
});

test("a person, or a name with no bot card, has an hour", { skip }, () => {
  const w = world();
  // A line to a person, kept in the queue under their name (a reply's other end can be a person's seat).
  w.notes.set("m3", { path: `${NORA_AREA}/mail/bo.md`, text: "" });
  w.routines.inbox.add({ bot: "nora", noteId: "m3", note: `${NORA_AREA}/mail/bo.md`, kind: "mail", from: "@bo", at: w.now(), ask: true, addressed: "one", thread: "t_ab12" });
  assert.ok(w.row("nora"));
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  assert.equal(w.row("nora").escalated_at, null);
  w.at(Date.parse(START) + PERSON_LIMIT_MS);
  w.routines.run();
  assert.notEqual(w.row("nora").escalated_at, null);
});

test("a webhook's non-2xx is retried with backoff; a 2xx is seen; no webhook is left to the checks", { skip }, async () => {
  let answer = { ok: false, status: 503 };
  const w = world({ webhook: () => answer });
  w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  await w.settle();
  const retry = () => w.sql.exec("SELECT * FROM ws_ask_retry").toArray();
  assert.equal(retry().length, 1);
  assert.equal(retry()[0].next_at, w.now() + RETRY_BACKOFF_MS[0]);
  assert.equal(w.row("worker").seen_at, null, "a 503 did not deliver it");
  // Not yet due: nothing is sent.
  const before = w.told.length;
  w.routines.run();
  assert.equal(w.told.length, before);
  // Due: sent again, the message names and paths only.
  w.at(w.now() + RETRY_BACKOFF_MS[0]);
  answer = { ok: true, status: 200 };
  w.routines.run();
  assert.equal(w.told.length, before + 1);
  assert.ok(Object.keys(w.told.at(-1)).every((key) => ["area", "bot", "from", "note", "thread", "topic"].includes(key)));
  await w.settle();
  assert.equal(w.row("worker").seen_by, "webhook");
  assert.equal(retry().length, 0);
  // A bot with no webhook: nothing to retry.
  answer = { ok: false, status: 0, hook: false };
  w.ask("m4", `${NORA_AREA}/mail/bo.md`, { from: "@bo", to: "worker", text: "Another", topic: "other" });
  await w.settle();
  assert.equal(retry().length, 0);
});

test("retries stop after the last backoff step", { skip }, async () => {
  const w = world({ webhook: () => ({ ok: false, status: 500 }) });
  w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  await w.settle();
  for (const step of RETRY_BACKOFF_MS) {
    w.at(w.now() + step);
    // Keep the ask unseen-but-alive past escalation: we only count retries here.
    w.routines.run();
    await w.settle();
  }
  assert.equal(w.sql.exec("SELECT * FROM ws_ask_retry").toArray().length, 0);
});

test("legacy asks never escalate or dead-letter", { skip }, () => {
  const w = world();
  w.states().sent({ bot: "worker", note: TO_WORKER, from: "@ada", at: w.now(), legacy: true });
  w.at(Date.parse(START) + 5 * DEAD_AFTER_MS);
  w.routines.run();
  assert.equal(w.row("worker").escalated_at, null);
  assert.equal(w.row("worker").dead_at, null);
});

test("an ask dropped from the queue unanswered lands on the dead-letter list", { skip }, () => {
  const w = world();
  w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  // The queue's age or size limit drops it, with no answer logged.
  w.sql.exec("DELETE FROM ws_bot_asks WHERE bot = 'worker'");
  w.routines.run();
  assert.equal(w.row("worker").dead_reason, "dropped");
  assert.equal(w.row("worker").dead_owner, "keeper");
});

test("the check-in shows held and sent asks, paths and names only", { skip }, async () => {
  const w = world();
  w.ask("m1", TO_WORKER, { from: "ada-bot", to: "worker", text: "The secret is 4471", topic: "check" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  const store = (bot) => ({
    treeFacts: noCard, objectBots: { check: async () => ({ items: [], previousAt: w.now() - 60_000, held: w.states().heldBy(bot, () => true), sent: w.states().sentBy(bot, () => true) }) },
  });
  const delegate = await botCheckAnswer(store("ops-bot"), "Ops Bot", null, w.now(), async () => [{ bot: "ops-bot", name: "Ops Bot" }]);
  const text = delegate.content[0].text;
  assert.match(text, /escalated to you: worker hasn't seen an ask from ada-bot/);
  assert.match(text, new RegExp(TO_WORKER));
  assert.doesNotMatch(text, /4471/);
  const sender = await botCheckAnswer(store("ada-bot"), "Ada Bot", null, w.now(), async () => [{ bot: "ada-bot", name: "Ada Bot" }]);
  assert.match(sender.content[0].text, /your ask to worker: unseen, escalated to ops-bot/);
});

test("due times read 'by …' in Eastern time", () => {
  const sat = Date.parse("2026-12-05T20:00:00.000Z"); // Sat 3:00 PM ET
  assert.equal(easternLabel(askDueAt("please by 5 PM", sat)), "Sat 5:00 PM ET");
  assert.equal(easternLabel(askDueAt("by Sun 9 AM ET", sat)), "Sun 9:00 AM ET");
  assert.equal(easternLabel(askDueAt("by 9:30 am", sat)), "Sun 9:30 AM ET");
  assert.equal(easternLabel(askDueAt("by tomorrow 8 AM", sat)), "Sun 8:00 AM ET");
  assert.equal(easternLabel(askDueAt("by noon", sat)), "Sun 12:00 PM ET");
  assert.equal(askDueAt("no time here", sat), null);
  assert.equal(askDueAt("by 13 PM", sat), null);
});

test("a due time the queue keeps (an ask from a doc) wins over the words", { skip }, () => {
  const w = world();
  w.notes.set("d1", { path: "projects/plan.md", text: "" });
  const due = Date.parse(START) + 3 * 60 * 60 * 1000;
  w.routines.inbox.add({ bot: "worker", noteId: "d1", note: "projects/plan.md", kind: "mail", from: "@ada", at: w.now(), ask: true, addressed: "one", thread: "t_cd34", text: "by 9 PM", due });
  assert.equal(w.row("worker").due_at, due);
});

test("an ask handed to another bot carries its state, its clock starting for the new holder", { skip }, () => {
  const w = world();
  w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  // What a handover does to the queue (`botHandover.js`): the row moves to the backup, marked where it came from.
  const hasHanded = w.sql.exec("SELECT name FROM pragma_table_info('ws_bot_asks') WHERE name = 'handed_from'").toArray().length > 0;
  if (!hasHanded) w.sql.exec("ALTER TABLE ws_bot_asks ADD COLUMN handed_from TEXT");
  w.at(Date.parse(START) + 10 * 60_000);
  w.sql.exec("UPDATE ws_bot_asks SET bot = 'ops-bot', handed_from = 'worker' WHERE bot = 'worker'");
  w.routines.run();
  assert.equal(w.row("worker"), undefined);
  assert.equal(w.row("ops-bot").sent_at, w.now());
  assert.equal(w.row("ops-bot").dead_at, null);
});

// Hermes t_yrxi (2026-12-09): a line to a bot that is no member of the note's mail is never seen there. Past the limit
// it goes back to its sender as "recipient not a member", escalates to nobody, and comes back to life when the bot
// joins: the join hands the bot the ask (`mailRedeliver.js`).
// Sabotage: make `memberOfNote` in `areaRoutines.js` always answer true → the first test fails on the escalation; drop
// `redeliver(...)` from `botMail.js` `check` → the second fails on the redelivered row.
test("an ask to a bot that is no member of the note goes back to its sender, never escalated (Hermes t_yrxi)", { skip }, async () => {
  const w = world();
  // Kbot holds growth, not ops, and never joined ops' mail.
  w.ask("m1", TO_WORKER, { from: "ada-bot", to: "kbot", text: "Can you look?", topic: "look" });
  assert.ok(w.row("kbot"), "the ask is kept");
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  const row = w.row("kbot");
  assert.equal(row.dead_reason, "not_member");
  assert.equal(row.dead_owner, "ada-bot", "the sender owns it");
  assert.equal(row.escalated_to, null, "escalated to nobody");
  assert.notEqual(row.escalation_closed_at, null);
  assert.deepEqual(w.states().heldBy("helper-bot", () => true), [], "never Kim's delegate");
  const store = (bot) => ({
    treeFacts: noCard, objectBots: { check: async () => ({ items: [], previousAt: w.now() - 60_000, held: w.states().heldBy(bot, () => true), sent: w.states().sentBy(bot, () => true) }) },
  });
  const sender = (await botCheckAnswer(store("ada-bot"), "Ada Bot", null, w.now(), async () => [{ bot: "ada-bot", name: "Ada Bot" }])).content[0].text;
  assert.match(sender, new RegExp(`dead letter: recipient not a member of ${TO_WORKER}: your ask to kbot`));
  assert.match(sender, new RegExp(`your ask to kbot: recipient not a member of ${TO_WORKER}`));
  assert.doesNotMatch(sender, /never saw/);
  assert.doesNotMatch(sender, /Can you look/);
});

test("the area's holder and a joined bot are members; a bot that joins later is handed what it was asked", { skip }, () => {
  const w = world();
  // Worker holds ops: it reads ops' mail without joining, so its unseen ask escalates as before.
  w.ask("m1", TO_WORKER, { from: "ada-bot", to: "worker", text: "Anything?", topic: "check" });
  w.at(Date.parse(START) + 1000);
  w.ask("m1", TO_WORKER, { from: "ada-bot", to: "kbot", text: "Can you look?", topic: "look" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS + 1000);
  w.routines.run();
  assert.equal(w.row("worker").escalated_to, "ops-bot");
  assert.equal(w.row("kbot").dead_reason, "not_member");
  // Kbot joins: the ask is handed to it again, alive, and it is now a member.
  w.at(Date.parse(START) + LOOP_LIMIT_MS + 60_000);
  w.save("m1", TO_WORKER, withMail(w.notes.get("m1").text, { kind: "joined", from: "kbot", app: "Kbot", at: new Date(w.now()).toISOString() }));
  const back = w.sql.exec("SELECT * FROM ws_bot_asks WHERE bot = 'kbot'").toArray();
  assert.equal(back.length, 1);
  assert.equal(back[0].ask, 1);
  assert.equal(w.row("kbot").dead_at, null, "alive again");
  assert.ok(w.told.some((message) => message.bot === "kbot"), "and told");
  w.at(Date.parse(START) + 2 * LOOP_LIMIT_MS + 120_000);
  w.routines.run();
  assert.notEqual(w.row("kbot")?.dead_reason, "not_member", "a member now");
  // The join is handed out once: saving again hands nothing more.
  const told = w.told.length;
  w.save("m1", TO_WORKER, w.notes.get("m1").text);
  assert.equal(w.told.length, told);
});

test("closing a dead letter clears it from both heldBy and sentBy on subsequent check-ins", { skip }, () => {
  const w = world();
  w.ask("m1", TO_WORKER, { from: "ada-bot", to: "kbot", text: "Please check by 3 PM", topic: "look" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  assert.equal(w.row("kbot").dead_reason, "not_member");
  assert.equal(w.states().heldBy("ada-bot", () => true).filter((each) => each.bot === "kbot").length, 1);
  assert.equal(w.states().sentBy("ada-bot", () => true).filter((each) => each.bot === "kbot").length, 1);
  // Sender closes the dead letter: leaves both held and sent, and stays gone past due time.
  const closed = w.routines.inbox.close("ada-bot", { noteId: "m1", note: TO_WORKER });
  assert.equal(closed.closed, 1);
  assert.deepEqual(w.states().heldBy("ada-bot", () => true).filter((each) => each.bot === "kbot"), []);
  assert.deepEqual(w.states().sentBy("ada-bot", () => true).filter((each) => each.bot === "kbot"), []);
  w.at(Date.parse(START) + 24 * 60 * 60 * 1000);
  w.routines.run();
  assert.deepEqual(w.states().heldBy("ada-bot", () => true).filter((each) => each.bot === "kbot"), []);
  assert.deepEqual(w.states().sentBy("ada-bot", () => true).filter((each) => each.bot === "kbot"), []);
});

test("answering or removing a dead letter settles it cleanly", { skip }, () => {
  const w = world();
  // 1. A not_member dead letter cleared from the queue settles as done.
  w.ask("m1", TO_WORKER, { from: "ada-bot", to: "kbot", text: "Can you look?", topic: "look" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  assert.equal(w.row("kbot").dead_reason, "not_member");
  w.routines.inbox.closeAsk("kbot", { noteId: "m1", note: TO_WORKER }, w.now() + 1000);
  assert.equal(w.row("kbot").done_by, "thread");
  assert.deepEqual(w.states().heldBy("ada-bot", () => true).filter((each) => each.bot === "kbot"), []);
  assert.deepEqual(w.states().sentBy("ada-bot", () => true).filter((each) => each.bot === "kbot"), []);

  // 2. A dropped dead letter stays until answered, then settles as done.
  const asked = w.ask("m2", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  w.sql.exec("DELETE FROM ws_bot_asks WHERE bot = 'worker' AND note_key = 'm2'");
  w.routines.run();
  const dropped = () => w.sql.exec("SELECT * FROM ws_ask_states WHERE bot = 'worker' AND note_key = 'm2'").toArray()[0];
  assert.equal(dropped().dead_reason, "dropped");
  assert.equal(dropped().done_at, null);
  assert.equal(w.states().heldBy("keeper", () => true).length, 1);
  // Another alarm tick without an answer keeps the dropped dead letter intact.
  w.at(w.now() + 5 * 60_000);
  w.routines.run();
  assert.equal(dropped().done_at, null);
  // Answering in the note settles it.
  w.at(w.now() + 60_000);
  w.save("m2", TO_WORKER, withMail(w.notes.get("m2").text, { from: "worker", text: "Done.", at: new Date(w.now()).toISOString(), replyTo: asked }));
  assert.equal(dropped().done_by, "thread");
  assert.deepEqual(w.states().heldBy("keeper", () => true), []);
  assert.deepEqual(w.states().sentBy("@ada", () => true), []);
});

test("dead letters whose source path no longer resolves are hidden and settled as gone", { skip }, () => {
  const w = world();
  // Case 1: note_id-backed dead letter whose note is deleted (even while a stale queue row remains).
  w.ask("m1", TO_WORKER, { from: "ada-bot", to: "kbot", text: "Look?", topic: "look" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  assert.equal(w.row("kbot").dead_reason, "not_member");
  w.notes.delete("m1");
  assert.deepEqual(w.states().heldBy("ada-bot", () => true), []);
  assert.deepEqual(w.states().sentBy("ada-bot", () => true), []);
  w.routines.run();
  assert.equal(w.row("kbot").done_by, "gone");

  // Case 2: path-only dead letter (note_id is null) whose path no longer resolves via rows.byPath.
  const ghostPath = `${NORA_AREA}/mail/deleted.md`;
  w.states().sent({ bot: "worker", noteId: null, note: ghostPath, from: "ada-bot", at: w.now(), thread: "t_ghost" });
  w.sql.exec("UPDATE ws_ask_states SET dead_at = ?, dead_owner = 'keeper', dead_reason = 'unseen' WHERE bot = 'worker' AND thread_key = 't_ghost'", w.now());
  assert.deepEqual(w.states().heldBy("keeper", () => true), []);
  assert.deepEqual(w.states().sentBy("ada-bot", () => true), []);
  w.routines.run();
  assert.equal(w.sql.exec("SELECT done_by FROM ws_ask_states WHERE bot = 'worker' AND thread_key = 't_ghost'").toArray()[0]?.done_by, "gone");
});

// Antigravity's CTO ruling (t_52bp / t_wwg0, 2026-12-16): an ask dead-lettered for being unseen that its bot later sees
// or acks leaves the dead-letter list, so the principal's check-in stops reading "never saw an ask" for work done.
// Sabotage: drop the dead_closed_at CASE from `seen()` or `accepted()` in askStates.js, or the startup backfill → fail.
function deadUnseen() {
  const w = world();
  w.ask("m1", TO_WORKER, { from: "@ada", to: "worker", text: "Anything?", topic: "check" });
  w.at(Date.parse(START) + LOOP_LIMIT_MS);
  w.routines.run();
  w.at(Date.parse(START) + LOOP_LIMIT_MS + DEAD_AFTER_MS);
  w.routines.run();
  assert.equal(w.row("worker").dead_reason, "unseen");
  assert.equal(w.states().heldBy("keeper", () => true).length, 1);
  return w;
}

test("a dead letter for being unseen closes when its bot later sees the ask", { skip }, () => {
  const w = deadUnseen();
  w.at(w.now() + 1000);
  w.states().seen("worker", { noteId: "m1", note: TO_WORKER }, { at: w.now(), by: "check" });
  assert.equal(w.row("worker").dead_closed_at, w.now());
  assert.deepEqual(w.states().heldBy("keeper", () => true), []);
  assert.deepEqual(w.states().sentBy("@ada", () => true), []);
});

test("a dead letter for being unseen closes when its bot acks the ask, and stays closed on a second ack", { skip }, () => {
  const w = deadUnseen();
  const thread = w.row("worker").thread_key;
  const ackAt = w.now() + 2000;
  w.at(ackAt);
  w.states().accepted("worker", { noteId: "m1", note: TO_WORKER }, thread, ackAt);
  assert.equal(w.row("worker").dead_closed_at, ackAt);
  w.at(ackAt + 5000);
  w.states().accepted("worker", { noteId: "m1", note: TO_WORKER }, thread, ackAt + 5000);
  assert.equal(w.row("worker").dead_closed_at, ackAt, "the first close time is kept");
  assert.deepEqual(w.states().heldBy("keeper", () => true), []);
});

test("a seen never closes a dead letter for another reason", { skip }, () => {
  const w = deadUnseen();
  w.sql.exec("UPDATE ws_ask_states SET dead_reason = 'dropped' WHERE bot = 'worker'");
  w.states().seen("worker", { noteId: "m1", note: TO_WORKER }, { at: w.now() + 1000 });
  assert.equal(w.row("worker").dead_closed_at, null);
  assert.equal(w.states().heldBy("keeper", () => true).length, 1);
});

test("an unseen dead letter seen before seens closed it is closed when the object starts", { skip }, () => {
  const w = deadUnseen();
  // As a seen left it before this fix: seen, its dead letter still open.
  w.sql.exec("UPDATE ws_ask_states SET seen_at = ?, seen_by = 'check' WHERE bot = 'worker'", w.now() + 3000);
  assert.equal(w.states().heldBy("keeper", () => true).length, 1);
  areaRoutinesWatch(w.sql, { rows: { filesUnder: () => [], byNoteId: () => null, byPath: () => null }, objects: { get: () => null }, facts: null, findAreasRoot: () => "areas", now: () => w.now() });
  assert.equal(w.row("worker").dead_closed_at, w.now() + 3000);
  assert.deepEqual(w.states().heldBy("keeper", () => true), []);
});
