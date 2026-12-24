// Wake push for webhook bots (`src/workspaceStore/botWake.js`; agent mail v2, change 9, Seyi, 2026-12-05):
// an ask still unread five minutes after its first call wakes its bot once more, on the alarm, naming no note.
// Fake values only.
//
// Sabotage: drop the `read_at` test from `botInbox.js` `unread` → "a bot that read its mail is not woken" fails; drop
// the `newest` comparison in `botWake.js` `owed` → "the same asks never wake it twice" fails; send `note` in a wake's
// payload's prompt (`botHooks.cjs`) → "a wake's prompt names no note" fails; let `wakeAsk` name a note the bot does not
// read → "a wake names the most urgent ask the bot reads" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { botWake, MAX_WAKES_PER_RUN, WAKE_AFTER_MS, WAKE_WINDOW_MS } from "../src/workspaceStore/botWake.js";
import botHooks from "../../../packages/shared/src/botHooks.cjs";

let durableSqlite = null;
try {
  ({ durableSqlite } = await import("./durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

const T0 = Date.parse("2026-12-06T05:00:00Z");
const MIN = 60 * 1000;

function world() {
  const { sql } = durableSqlite();
  let clock = T0;
  const now = () => clock;
  const inbox = botInbox(sql, { now });
  const told = [];
  let armed = 0;
  const wake = botWake(sql, { inbox, tell: (message) => told.push(message), arm: () => armed++, now });
  const ask = (bot, note, at = clock, extra = {}) => inbox.add({ bot, noteId: `id-${note}`, note, kind: "mail", area: "areas/ops", from: "kim", at, addressed: "one", ...extra });
  return { inbox, wake, told, ask, armed: () => armed, at: (t) => (clock = t), now };
}

test("an ask still unread five minutes after it landed wakes its bot once, naming only the bot", { skip }, () => {
  const w = world();
  w.ask("finance", "areas/ops/mail/kim.md");
  assert.equal(w.wake.wake(), T0 + WAKE_AFTER_MS);
  w.at(T0 + WAKE_AFTER_MS - 1);
  assert.deepEqual(w.wake.run(), []);
  w.at(T0 + WAKE_AFTER_MS);
  assert.deepEqual(w.wake.run(), [{ bot: "finance" }]);
  assert.deepEqual(w.told, [{ type: "wake", bot: "finance" }]);
  // The same asks never wake it twice.
  w.at(T0 + 30 * MIN);
  assert.deepEqual(w.wake.run(), []);
  assert.equal(w.wake.wake(), null);
  assert.equal(w.told.length, 1);
});

test("a later ask starts a new wake, never sooner than five minutes after the last", { skip }, () => {
  const w = world();
  w.ask("finance", "areas/ops/mail/kim.md");
  w.at(T0 + WAKE_AFTER_MS);
  w.wake.run();
  w.at(T0 + WAKE_AFTER_MS + MIN);
  w.ask("finance", "areas/ops/mail/ana.md");
  assert.equal(w.wake.wake(), T0 + WAKE_AFTER_MS * 2 + MIN);
  w.at(T0 + WAKE_AFTER_MS * 2 + MIN);
  assert.deepEqual(w.wake.run(), [{ bot: "finance" }]);
  assert.equal(w.told.length, 2);
});

test("a bot that read its mail is not woken", { skip }, () => {
  const w = world();
  w.ask("finance", "areas/ops/mail/kim.md");
  w.at(T0 + MIN);
  w.inbox.read("finance", { noteId: "id-areas/ops/mail/kim.md", note: "areas/ops/mail/kim.md" });
  w.at(T0 + WAKE_AFTER_MS * 2);
  assert.equal(w.wake.wake(), null);
  assert.deepEqual(w.wake.run(), []);
  assert.deepEqual(w.told, []);
});

test("only what is owed an answer wakes: a note to everyone and a line in a helper's note do not", { skip }, () => {
  const w = world();
  w.ask("finance", "areas/ops/mail/kim.md", T0, { addressed: "everyone" });
  w.ask("finance", "bots/finance/helpers/2026-12-06-search.md", T0);
  w.at(T0 + WAKE_AFTER_MS);
  assert.deepEqual(w.wake.run(), []);
  assert.deepEqual(w.told, []);
});

test("an ask older than the window is the check's to show, not a wake (no burst at launch)", { skip }, () => {
  const w = world();
  w.ask("finance", "areas/ops/mail/kim.md", T0);
  w.at(T0 + WAKE_WINDOW_MS + MIN);
  assert.equal(w.wake.wake(), null);
  assert.deepEqual(w.wake.run(), []);
});

test("one run wakes each bot once, and at most a bounded number of bots", { skip }, () => {
  const w = world();
  for (let i = 0; i < MAX_WAKES_PER_RUN + 3; i++) {
    w.ask(`bot-${i}`, "areas/ops/mail/kim.md");
    w.ask(`bot-${i}`, "areas/ops/mail/ana.md");
  }
  w.at(T0 + WAKE_AFTER_MS);
  assert.equal(w.wake.run().length, MAX_WAKES_PER_RUN);
  assert.equal(w.wake.run().length, 3);
  assert.equal(new Set(w.told.map((message) => message.bot)).size, MAX_WAKES_PER_RUN + 3);
  assert.deepEqual(w.wake.run(), []);
});

test("new mail arms the alarm at most once a minute, and a failing call never fails the run", { skip }, () => {
  const w = world();
  w.wake.told();
  w.wake.told();
  assert.equal(w.armed(), 1);
  w.at(T0 + MIN);
  w.wake.told();
  assert.equal(w.armed(), 2);
  const { sql } = durableSqlite();
  const inbox = botInbox(sql, { now: w.now });
  const failing = botWake(sql, { inbox, tell: () => { throw new Error("down"); }, now: w.now });
  inbox.add({ bot: "finance", note: "areas/ops/mail/kim.md", kind: "mail", at: T0 + MIN, addressed: "one" });
  w.at(T0 + MIN + WAKE_AFTER_MS);
  assert.deepEqual(failing.run(), [{ bot: "finance" }]);
});

test("a wake's prompt names no note, area or thread: only the bot, and tells it to run its own check", () => {
  const bare = botHooks.hookPayload({ type: "wake", workspace: "@supa-bots", bot: "finance", from: "context", area: "areas/x" });
  assert.deepEqual(Object.keys(bare).sort(), ["at", "bot", "from", "instructions", "sender_type", "type", "urgent", "workspace"]);
  assert.equal(bare.from, "context");
  const body = botHooks.hookPayload({ type: "wake", workspace: "@supa-bots", bot: "finance", from: "@kim", area: "areas/x", note: "areas/x/mail/kim.md", thread: "t_ab12", text: "Budget?", urgent: true });
  assert.equal(body.type, "wake");
  assert.equal(body.area, undefined);
  assert.ok(body.instructions.startsWith('This call is only for the bot whose Context mail name is "finance"'));
  assert.ok(body.instructions.includes('orient { context: "@supa-bots", for: "finance", check: true }'));
  assert.ok(!body.instructions.includes("areas/x"));
  assert.ok(!body.instructions.includes("Budget?"));
  // The prompt is the same with or without the ask (GB-276): a filter reads the fields, never the prompt.
  assert.equal(body.instructions, bare.instructions);
  assert.deepEqual({ from: body.from, note: body.note, thread: body.thread, text: body.text, urgent: body.urgent, sender_type: body.sender_type }, { from: "@kim", note: "areas/x/mail/kim.md", thread: "t_ab12", text: "Budget?", urgent: true, sender_type: "human" });
});

test("a wake names the most urgent ask the bot reads: a person's first, with its words, and every note it reads", { skip }, () => {
  const { sql } = durableSqlite();
  let clock = T0;
  const now = () => clock;
  const inbox = botInbox(sql, { now });
  const told = [];
  const reads = (bot, path) => bot === "finance" && !path.startsWith("private/");
  const line = (ask) => (ask.note === "inbox/mail/direct/pos-1--pos-9.md" ? { text: "Are you there?", topic: "Budget" } : { text: "fyi" });
  // Nora's line was staged by her own session (`mailUrgency.js`); Ana's is only signed "@ana".
  const urgent = (bot, ask) => bot === "finance" && ask.note === "inbox/mail/direct/pos-1--pos-9.md" && ask.thread === "t_iyr6";
  const wake = botWake(sql, { inbox, tell: (message) => told.push(message), now, reads, line, urgent });
  inbox.add({ bot: "finance", noteId: "n-atlas", note: "areas/ops/mail/atlas.md", kind: "mail", area: "areas/ops", from: "atlas", at: T0, addressed: "one", thread: "t_aaaa" });
  inbox.add({ bot: "finance", noteId: "n-hidden", note: "private/nora.md", kind: "mail", area: "private", from: "@ana", at: T0, addressed: "one", thread: "t_bbbb" });
  inbox.add({ bot: "finance", noteId: "n-nora", note: "inbox/mail/direct/pos-1--pos-9.md", kind: "mail", area: "inbox/mail/direct", from: "@nora", at: T0 + MIN, addressed: "one", thread: "t_iyr6" });
  clock = T0 + WAKE_AFTER_MS + MIN;
  assert.deepEqual(wake.run(), [{ bot: "finance" }]);
  assert.deepEqual(told, [{
    type: "wake", bot: "finance", from: "@nora", note: "inbox/mail/direct/pos-1--pos-9.md", thread: "t_iyr6", topic: "Budget", text: "Are you there?", urgent: true,
    notes: ["inbox/mail/direct/pos-1--pos-9.md", "areas/ops/mail/atlas.md"], senders: ["@nora", "atlas"],
  }]);
  assert.doesNotMatch(JSON.stringify(told), /private\/nora|@ana/);
});

test("a wake for asks the bot reads none of names only the bot, as before", { skip }, () => {
  const { sql } = durableSqlite();
  const inbox = botInbox(sql, { now: () => T0 + WAKE_AFTER_MS });
  const told = [];
  const wake = botWake(sql, { inbox, tell: (message) => told.push(message), now: () => T0 + WAKE_AFTER_MS, reads: () => false, line: () => ({ text: "secret" }) });
  inbox.add({ bot: "finance", noteId: "n1", note: "private/a.md", kind: "mail", area: "private", from: "@ana", at: T0, addressed: "one" });
  wake.run();
  assert.deepEqual(told, [{ type: "wake", bot: "finance" }]);
});
