// A new ask on a person wakes their executive assistant (`src/workspaceStore/asks/personWake.js`, SUPA-254).
// Seyi, 2026-12-23: "ok, lets have a new ask wake my EA whoever it is, thats important". Made-up people and mail only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `personWake.noted()` dropped from the object's `onPut` (`workspaceStore.js`) → "the object wires it" fails; the
//     whole module removed → every case here fails (the main case fails on main without this change).
//  2. The `told` check removed from `sweep` → "re-saving wakes nobody" fails.
//  3. `version < at - FRESH_MS` removed → "an ask from before the window wakes nobody" fails.
//  4. `sender NOT IN (?, ?)` dropped from `versionOf` → "the assistant's own reply" fails.
//  5. `viaMailPower` made always false → "the mail power" fails.
//  6. `for_person` dropped from `messageFor` → "says whose" fails.
//  7. `checked >= row.at` check dropped from `again` → "a second wake only when it did not check in" fails.
//  8. `judgeFor` in `personAskWakeHere` made to ask `handleSees` for each row → "works out what the person may read once" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import mail from "../../../packages/shared/src/mail.cjs";
import botHooks from "../../../packages/shared/src/botHooks.cjs";
import { seedChart, seedSeats } from "./orgSeats.mjs";
import { at, line, note, workspace } from "./mailRowsFixture.mjs";
import { AGAIN_AFTER_MS, DEBOUNCE_MS, FRESH_MS, personAskWake, personAskWakeHere, personAskWakeOn } from "../src/workspaceStore/asks/personWake.js";
import { serveAsksLeave } from "../src/workspaceStore/asks/looks.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { mailBots } from "../src/workspaceStore/mailBots.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { indexPositionLine } from "../src/workspaceStore/positionMail.js";
import { clearForHook, forRunner } from "../src/workspaceStore/hookClearance.js";
import { texSitsFor } from "../src/workspaceStore/texAssistant.js";

const MAIL = "inbox/mail/direct/pos-1--pos-2.md";
const NOTE = "0199a000-0000-7000-8000-000000000001";
const PROJECT = "0199a000-0000-7000-8000-000000000002";
const DAY = 21;
const seat = (id, kind, actor, parent) => ({ id, kind, actor, parent, title: id, areas: [], path: `organization/positions/${id}.md` });
const card = (slug, owner = "ada", runsOn = null) => ({ path: `bots/${owner}/${slug}/about.md`, folder: `bots/${owner}/${slug}`, slug, ownerFolder: owner, props: { bot: slug, holder: slug, belongs_to: `@${owner}`, ...(runsOn ? { runs_on: runsOn } : {}) } });
const ROUTING = { hold: [] };
const SEES = { sees: () => true };
const ask = (minute, topic, from = "planner") => line(at(minute, DAY), from, "role:pos-1", `[topic: ${topic}] Which one?`, { kind: "ask" });

async function office({ asks = [], power = false, delegate = "helper" } = {}) {
  const space = workspace({ now: Date.parse(at(30, DAY)) });
  const seats = [seat("pos-1", "human", "acct-ada", null), seat("pos-2", "bot", "planner", "pos-1"), seat("pos-3", "bot", "helper", "pos-1")];
  if (power) seedChart(space.sql, { mailSeats: seats, links: [{ from: "pos-3", to: "pos-1", areas: [], actions: [], exclusions: [], expiresAt: null, powers: ["mail", "obligations"], grantedBy: "pos-1" }] });
  else seedSeats(space.sql, seats);
  let lines = asks.map(([minute, topic, from]) => ask(minute, topic, from));
  await space.make(NOTE, MAIL, note(lines));
  const people = commentPings(space.sql);
  people.learn("@ada", "acct-ada");
  const cards = [card("planner"), card("helper"), card("runner-bot", "ada", "cloudflare"), card("stranger", "kim")];
  const props = { "areas/people/ada.md": { kind: "person", ...(delegate ? { delegate } : {}) } };
  const facts = {
    jobs: () => ({ jobs: { areas: "areas" } }),
    props: ({ paths }) => ({ props: paths.filter((path) => props[path]).map((path) => ({ path, props: JSON.stringify({ properties: props[path] }) })) }),
    projectList: () => ({ projects: [] }),
  };
  const bots = { cards: () => cards, cardOf: (name) => cards.find((each) => each.slug === name) ?? null, cardOfMail: (name) => cards.find((each) => each.slug === name) ?? null, texSits: (handle) => texSitsFor(space.sql, handle) };
  const mailRows = workspaceMailRows(space.sql, { CONTEXT_MAIL_ROWS: "on" }, { rows: space.rows, objects: space.objects, transact: space.transact });
  const inbox = botInbox(space.sql, { rows: space.rows, now: () => space.clock.now, directory: () => bots, orgCore: () => (power ? ROUTING : false) });
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, mailRows, facts, mailBots: mailBots(space.sql), areaRoutines: { bots, inbox } };
  const owed = obligations(space.sql);
  const file = (text) => mail.parseMail(text).events.forEach((each) => indexPositionLine(space.sql, bots, NOTE, each, { orgCore: ROUTING, now: space.clock.now, path: MAIL }));
  const told = [];
  const flags = { on: true, judge: SEES, fail: false };
  const wake = personAskWake(store, {
    tell: (message) => {
      if (flags.fail === "throw") throw new Error("down");
      told.push(message);
      return flags.fail ? Promise.reject(new Error("down")) : Promise.resolve({ ok: true, status: 200 });
    },
    judgeFor: () => flags.judge,
    enabled: () => flags.on,
    lastCheck: (bot) => inbox.lastCheck(bot),
    now: () => space.clock.now,
  });
  /** Lines added to the note and saved, as the mail tool does; obligations opened as the mail watch opens them. */
  const send = async (...more) => {
    lines = [...lines, ...more];
    const text = note(lines);
    await space.put(NOTE, text);
    if (power) file(text);
    wake.noted(space.clock.now);
  };
  const tick = (ms) => (space.clock.now += ms);
  /** The alarm, once its debounce has passed. */
  const alarm = () => {
    tick(DEBOUNCE_MS);
    return wake.run(space.clock.now);
  };
  const leave = (id) => serveAsksLeave(store, { helper: "helper", asks: [id], seen: space.clock.now, why: "Yours" }, SEES, { now: space.clock.now });
  return { space, store, props, owed, wake, told, flags, send, tick, alarm, leave, inbox };
}

test("a new mail ask on the person wakes their assistant once, saying whose it is, who asked, the note and thread", async () => {
  const w = await office();
  await w.send(ask(20, "Tent"));
  assert.deepEqual(w.wake.run(w.space.clock.now).woke, [], "not before the debounce");
  assert.deepEqual(w.alarm().woke, ["helper"]);
  assert.equal(w.told.length, 1);
  const [message] = w.told;
  assert.equal(message.type, "wake");
  assert.equal(message.bot, "helper");
  assert.equal(message.for_person, "@ada", "says whose");
  assert.equal(message.from, "planner");
  assert.equal(message.note, MAIL);
  assert.match(message.thread, /^t_[a-z0-9]{4}$/);
  assert.equal(message.topic, "Tent");
  assert.deepEqual(w.alarm().woke, [], "nothing new, nobody woken");
});

test("re-saving wakes nobody; a new message on the ask wakes again; the assistant's own reply, an ack or a close does not", async () => {
  const w = await office();
  await w.send(ask(20, "Tent"));
  // Owed by the person as role mail to her position opens it, so it stays on her whoever writes in the thread.
  const [thread] = w.space.threads(NOTE);
  w.owed.open({ source: "mail", noteId: NOTE, thread: thread.id.split(":")[1], position: "pos-1", owedBy: "acct-ada", at: thread.since });
  w.alarm();
  assert.equal(w.told.length, 1);
  await w.send();
  w.alarm();
  assert.equal(w.told.length, 1, "the same note saved again");
  await w.send(line(at(21, DAY), "helper", "planner", "Looking.", { re: at(20, DAY) }));
  w.alarm();
  assert.equal(w.told.length, 1, "its own reply");
  await w.send(line(at(22, DAY), "planner", "role:pos-1", "Noted.", { re: at(20, DAY), kind: "ack" }));
  w.alarm();
  assert.equal(w.told.length, 1, "an ack");
  await w.send(line(at(23, DAY), "planner", "role:pos-1", "It is windy, which tent?", { re: at(20, DAY) }));
  w.alarm();
  assert.equal(w.told.length, 2, "a new message on it");
  assert.equal(w.told[1].topic, "Tent");
});

test("several asks arriving together make one wake, naming the newest and every sender", async () => {
  const w = await office();
  await w.send(ask(20, "Tent"));
  await w.send(ask(21, "Chairs", "stranger"));
  await w.send(ask(22, "Food"));
  w.alarm();
  assert.equal(w.told.length, 1);
  assert.equal(w.told[0].topic, "Food");
  assert.deepEqual([...w.told[0].senders].sort(), ["planner", "stranger"]);
  assert.deepEqual(w.told[0].notes, [MAIL]);
});

test("changing the assistant wakes the new one: it is read from the person card at wake time", async () => {
  const w = await office();
  await w.send(ask(20, "Tent"));
  w.alarm();
  w.props["areas/people/ada.md"].delegate = "runner-bot";
  await w.send(ask(24, "Chairs"));
  w.alarm();
  assert.deepEqual(w.told.map((each) => each.bot), ["helper", "runner-bot"]);
  // A Context-managed runner is woken by name alone (`forRunner`), and runs its check, which lists the ask.
  assert.deepEqual(forRunner(w.told[1]), { type: "wake", bot: "runner-bot" });
});

test("no assistant, Tex as the assistant, or an assistant that is someone else's bot: no bot is woken", async () => {
  for (const delegate of [null, "Tex", "stranger"]) {
    const w = await office({ delegate });
    await w.send(ask(20, "Tent"));
    w.alarm();
    assert.deepEqual(w.told, [], String(delegate));
  }
});

test("an ask the assistant made itself, or one left for the person with nothing new, wakes nobody", async () => {
  const w = await office();
  await w.send(ask(20, "Tent", "helper"));
  w.alarm();
  assert.deepEqual(w.told, [], "its own ask");
  await w.send(ask(21, "Chairs"));
  const id = `wait-${NOTE}:${w.space.threads(NOTE).find((row) => row.topic === "Chairs").id.split(":")[1]}`;
  assert.equal(w.leave(id).results[0].outcome, "left");
  w.alarm();
  assert.deepEqual(w.told, [], "left before the alarm");
  await w.send(line(at(25, DAY), "planner", "role:pos-1", "Any news?", { re: at(21, DAY) }));
  w.alarm();
  assert.equal(w.told.length, 1, "something new on what was left brings it back");
});

test("a closed ask wakes nobody", async () => {
  const w = await office();
  await w.send(ask(20, "Tent"), line(at(21, DAY), "planner", "role:pos-1", "Never mind.", { re: at(20, DAY), kind: "close" }));
  w.alarm();
  assert.deepEqual(w.told, []);
});

test("an ask from before the window wakes nobody, so a backlog or a first run is the check's to show", async () => {
  const w = await office({ asks: [[0, "Old"]] });
  w.tick(FRESH_MS);
  w.wake.noted(w.space.clock.now);
  w.alarm();
  assert.deepEqual(w.told, []);
});

test("an ask in a note the person can't open wakes nobody; one the assistant can't read is never named in its wake", async () => {
  const w = await office();
  w.flags.judge = { sees: () => false };
  await w.send(ask(20, "Tent"));
  w.alarm();
  assert.deepEqual(w.told, []);
  w.flags.judge = SEES;
  w.wake.noted(w.space.clock.now);
  w.alarm();
  assert.equal(w.told.length, 1);
  // The object's one gate (`hookClearance.js`): an assistant that can't read the note gets whose and nothing of it.
  const cleared = clearForHook({ ...w.told[0], text: "Which one?" }, () => false);
  assert.deepEqual(cleared, { type: "wake", bot: "helper", for_person: "@ada" });
  assert.equal(clearForHook(w.told[0], () => true).note, MAIL);
});

test("an assistant that gets the person's role mail through the mail power is not woken twice for it", async () => {
  const w = await office({ power: true });
  await w.send(ask(20, "Tent"));
  w.alarm();
  assert.deepEqual(w.told, []);
});

test("a project assigned to the person wakes their assistant, as the list shows it", async () => {
  const w = await office();
  await w.space.make(PROJECT, "projects/tent/about.md", "---\nassignee: ada\n---\n# Tent\n");
  // As `assigneeRoutes.js` opens it under the org core: owed by the person, handled by their assistant.
  w.owed.open({ source: "comment", noteId: PROJECT, thread: "assignee", position: null, owedBy: "@ada", handledBy: "helper", power: "assignee", via: "assistant", at: w.space.clock.now });
  w.wake.noted(w.space.clock.now);
  w.alarm();
  assert.equal(w.told.length, 1);
  assert.equal(w.told[0].note, "projects/tent/about.md");
  assert.equal(w.told[0].thread, undefined, "no mail thread to name");
  assert.equal(w.told[0].for_person, "@ada");
  // Nothing was added to the assistant's own queue: no place taken, nothing owed by it.
  assert.equal(w.inbox.counts(() => true).find((each) => each.bot === "helper")?.count ?? 0, 0);
});

test("a second wake only when it did not check in after the first; a failed wake fails nothing", async () => {
  const w = await office();
  await w.send(ask(20, "Tent"));
  w.alarm();
  w.tick(AGAIN_AFTER_MS);
  assert.deepEqual(w.wake.run(w.space.clock.now).again, ["helper"]);
  assert.deepEqual(w.told[1], { type: "wake", bot: "helper" });
  w.tick(AGAIN_AFTER_MS);
  assert.deepEqual(w.wake.run(w.space.clock.now).again, [], "once");
  await w.send(ask(40, "Chairs"));
  w.alarm();
  w.inbox.seen("helper", w.space.clock.now);
  w.tick(AGAIN_AFTER_MS);
  assert.deepEqual(w.wake.run(w.space.clock.now).again, [], "it checked in");
  for (const fail of [true, "throw"]) {
    w.flags.fail = fail;
    await w.send(ask(41 + (fail === true ? 0 : 1), `Food ${fail}`));
    assert.doesNotThrow(() => w.alarm());
  }
});

test("the switch: off by CONTEXT_PERSON_ASK_WAKE, on otherwise", async () => {
  assert.equal(personAskWakeOn({}), true);
  assert.equal(personAskWakeOn({ CONTEXT_PERSON_ASK_WAKE: "on" }), true);
  for (const off of ["off", "0", "false", "no", " OFF "]) assert.equal(personAskWakeOn({ CONTEXT_PERSON_ASK_WAKE: off }), false);
  const w = await office();
  w.flags.on = false;
  await w.send(ask(20, "Tent"));
  assert.equal(w.wake.wake(), null, "nothing armed");
  w.alarm();
  assert.deepEqual(w.told, []);
});

test("the webhook's words say the ask is the person's, not the bot's; an ordinary wake is unchanged", () => {
  const theirs = botHooks.hookPayload({ type: "wake", workspace: "@team", bot: "helper", from: "planner", for_person: "@ada", note: MAIL, thread: "t_ab12" });
  assert.equal(theirs.for_person, "@ada");
  assert.match(theirs.instructions, /A new ask is waiting on @ada, the person you are the executive assistant for\. It is their ask, not yours/);
  const plain = botHooks.hookPayload({ type: "wake", workspace: "@team", bot: "helper" });
  assert.equal(plain.for_person, undefined);
  assert.match(plain.instructions, /Asks are waiting for you in Context/);
  assert.equal(botHooks.hookPayload({ type: "wake", workspace: "@team", bot: "helper", for_person: "acct-ada" }).for_person, undefined, "a handle only");
  assert.equal(botHooks.hookPayload({ type: "mail", workspace: "@team", bot: "helper", for_person: "@ada", note: MAIL }).for_person, undefined, "a wake only");
});

test("the object wires it: every save marks it, and the alarm runs it", async () => {
  const source = readFileSync(new URL("../src/workspaceStore.js", import.meta.url), "utf8");
  assert.match(source, /this\.store\?\.personWake\?\.noted\(\)/);
  assert.match(source, /runIfDue\("personwake", "person_ask_wake_failed", \(\) => store\.personWake\.run\(\)\)/);
  assert.match(source, /store\.personWake = personAskWakeHere\(store, \{ env: this\.env, tell: tellBot,/);
  const store = { sql: (await office()).store.sql, objects: {}, rows: {} };
  assert.equal(personAskWakeHere(store, { env: { CONTEXT_PERSON_ASK_WAKE: "off" }, tell: () => null, inbox: null }).wake(), null);
});

test("a sweep works out what the person may read once, however many asks wait, and still names no note they can't open", async () => {
  const swept = async (count, folders = []) => {
    const w = await office();
    const read = { rules: 0, judged: 0 };
    const rows = Object.create(w.space.rows, {
      home: { value: () => "object" },
      rules: { value: () => ((read.rules += 1), { folders, notes: [] }) },
    });
    const store = {
      ...w.store,
      rows,
      commentPings: { userOf: (handle) => (handle === "@ada" ? "acct-ada" : null) },
      members: { home: () => "object", member: (id) => (id === "acct-ada" ? { role: "member", groups: [] } : null), groupTokens: () => new Set(), getMeta: () => null },
      access: { judgedNaming: () => ((read.judged += 1), []) },
    };
    const told = [];
    const wake = personAskWakeHere(store, { env: {}, tell: (message) => void told.push(message), inbox: null });
    await w.send(...Array.from({ length: count }, (_, n) => ask(n % 30, `Topic ${n}`)));
    wake.noted(w.space.clock.now);
    wake.run(w.space.clock.now + DEBOUNCE_MS);
    return { read, told };
  };
  const team = [{ prefix: "inbox", visibility: "team" }];
  const few = await swept(1, team);
  const many = await swept(25, team);
  assert.deepEqual([few.told.length, many.told.length], [1, 1]);
  assert.deepEqual(few.read, { rules: 1, judged: 1 });
  assert.deepEqual(many.read, few.read);
  assert.deepEqual((await swept(3, [{ prefix: "inbox", visibility: "private" }])).told, [], "a note they can't open");
});

test("the gateway's control-plane call carries whose ask a wake is, a handle only", async () => {
  const { createBotMailMethods } = await import("../src/controlPlane/botMail.js");
  const posted = [];
  const methods = createBotMailMethods({ post: async (path, body) => (posted.push({ path, body }), { ok: true, status: 200 }) });
  await methods.botMail("ws_fake", { type: "wake", bot: "helper", for_person: "@ada", from: "planner", note: MAIL, thread: "t_ab12" });
  await methods.botMail("ws_fake", { type: "wake", bot: "helper", for_person: "acct-ada" });
  assert.equal(posted[0].path, "/gateway/bots/mail");
  assert.deepEqual(posted[0].body, { workspaceId: "ws_fake", bot: "helper", type: "wake", for_person: "@ada", from: "planner", note: MAIL, thread: "t_ab12" });
  assert.deepEqual(posted[1].body, { workspaceId: "ws_fake", bot: "helper", type: "wake" });
});
