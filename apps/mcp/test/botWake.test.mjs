// Wake push for webhook bots (`src/workspaceStore/botWake.js`; agent mail v2, change 9, approved by Seyi 2026-12-05):
// an ask still unread five minutes after its first call wakes its bot once more, on the alarm, naming no note.
// Fake values only.
//
// Sabotage: drop the `read_at` test from `botInbox.js` `unread` → "a bot that read its mail is not woken" fails; drop
// the `newest` comparison in `botWake.js` `owed` → "the same asks never wake it twice" fails; send `note` in a wake's
// payload (`botHooks.cjs`) → "a wake names no note" fails.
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

test("a wake names no note, area or thread: only the bot, and tells it to run its own check", () => {
  const body = botHooks.hookPayload({ type: "wake", workspace: "@supa-bots", bot: "finance", from: "context", area: "areas/x", note: "areas/x/mail/kim.md", thread: "t_ab12" });
  assert.deepEqual(Object.keys(body).sort(), ["at", "bot", "from", "instructions", "type", "workspace"]);
  assert.equal(body.type, "wake");
  assert.ok(body.instructions.startsWith('This call is only for the bot whose Context mail name is "finance"'));
  assert.ok(body.instructions.includes('orient { context: "@supa-bots", for: "finance", check: true }'));
  assert.ok(!body.instructions.includes("areas/x"));
});
