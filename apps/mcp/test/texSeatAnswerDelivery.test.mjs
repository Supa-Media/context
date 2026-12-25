// A seat run's answer reaches the bot that asked and wakes it, while the ask stays open on the person's list until the
// person answers or closes it (Torvalds's review of #1796, 25d5a567). Made-up people and mail only.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { rootOf } from "../src/tools/notes/mailThread.js";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { seedSeats } from "./orgSeats.mjs";
import { at, line, note, workspace } from "./mailRowsFixture.mjs";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { mailBots } from "../src/workspaceStore/mailBots.js";
import { workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { serveAsksList } from "../src/workspaceStore/asks/list.js";
import { texSitsFor } from "../src/workspaceStore/texAssistant.js";

const MAIL = "inbox/mail/direct/pos-12--pos-20.md";
const NOTE = "0199a000-0000-7000-8000-000000000012";
const DAY = 21;
const seat = (id, kind, actor, parent) => ({ id, kind, actor, parent, title: id, areas: [], path: "organization/positions/" + id + ".md" });
const card = (slug, owner) => ({ path: "bots/" + owner + "/" + slug + "/about.md", folder: "bots/" + owner + "/" + slug, slug, ownerFolder: owner, props: { bot: slug, holder: slug, belongs_to: "@" + owner } });
const SEES = { sees: () => true };

async function office() {
  const space = workspace({ now: Date.parse(at(30, DAY)) });
  seedSeats(space.sql, [
    seat("pos-1", "human", "acct-jon", null),
    seat("pos-20", "bot", "steve-jobs", "pos-1"),
    seat("pos-11", "human", "acct-mira", "pos-1"),
    seat("pos-12", "bot", "tex", "pos-11"),
  ]);
  let lines = [];
  await space.make(NOTE, MAIL, note(lines));
  const people = commentPings(space.sql);
  people.learn("@jon", "acct-jon");
  people.learn("@mira", "acct-mira");
  const cards = [card("steve-jobs", "jon")];
  const props = { "areas/people/mira.md": { kind: "person", delegate: "Tex" }, "areas/people/jon.md": { kind: "person" } };
  const facts = {
    jobs: () => ({ jobs: { areas: "areas" } }),
    props: ({ paths }) => ({ props: paths.filter((path) => props[path]).map((path) => ({ path, props: JSON.stringify({ properties: props[path] }) })) }),
    projectList: () => ({ projects: [] }),
  };
  const bots = { cards: () => cards, cardOf: (name) => cards.find((each) => each.slug === name) ?? null, cardOfMail: (name) => cards.find((each) => each.slug === name) ?? null, texSits: (handle) => texSitsFor(space.sql, handle) };
  const inbox = botInbox(space.sql, { rows: space.rows, now: () => space.clock.now, directory: () => bots, orgCore: () => ({ hold: [] }) });
  const told = [];
  const watch = botMailWatch(space.sql, {
    rows: space.rows,
    objects: space.objects,
    facts,
    tell: (message) => told.push(message),
    defer: () => {},
    orgCore: () => ({ hold: [] }),
    routines: { inbox, bots, budget: () => null },
    now: () => space.clock.now,
  });
  const mailRows = workspaceMailRows(space.sql, { CONTEXT_MAIL_ROWS: "on" }, { rows: space.rows, objects: space.objects, transact: space.transact });
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, mailRows, facts, mailBots: mailBots(space.sql), areaRoutines: { bots, inbox } };
  const send = async (...more) => {
    lines = [...lines, ...more];
    await space.put(NOTE, note(lines));
    watch.noted("notes/" + NOTE + ".md", { changed: true });
    watch.drain();
  };
  const events = () => mail.parseMail(space.text(NOTE)).events;
  const personList = () => serveAsksList(store, { userId: "acct-mira", handles: ["@mira"], grantId: "g" }, SEES, { now: space.clock.now });
  return { space, store, inbox, told, send, events, personList };
}

test("a seat run's answer reaches the asker and wakes it, the ask stays on the person's list, and the person's reply closes it", async () => {
  const w = await office();
  const ASK = at(5, DAY);
  await w.send(line(ASK, "steve-jobs", "role:pos-12", "[topic: Approval] Can you approve the post?", { kind: "ask" }));
  const before = w.personList();
  assert.equal((before.you ?? []).length, 1, "the ask is on the person's list");
  const wokenBefore = w.told.filter((m) => m.bot === "steve-jobs").length;
  const inboxBefore = w.inbox.check("steve-jobs", () => true, undefined, true).length;

  // Tex's seat run answers the asker with an ack reply in the asker's thread.
  await w.send(line(at(6, DAY), "tex", "steve-jobs", "Yes, approved for Friday.", { kind: "ack", re: ASK }));

  // (a) the asker receives the answer and is woken.
  const woken = w.told.filter((m) => m.bot === "steve-jobs");
  assert.ok(woken.length > wokenBefore, "the asker is woken by the seat answer: " + JSON.stringify(w.told));
  assert.match(JSON.stringify(woken.at(-1)), /approved for Friday/, "the wake carries the answer");
  const items = w.inbox.check("steve-jobs", () => true, undefined, true);
  assert.ok(items.length > inboxBefore, "the answer is in the asker's inbox: " + JSON.stringify(items));

  // (b) the ask stays open on the person's list.
  const after = w.personList();
  assert.equal((after.you ?? []).length, 1, "the ask stays open on the person's list: " + JSON.stringify(after));
  const states = threads.threadsOf(w.events(), w.space.clock.now, MAIL);
  assert.ok(states.some((t) => t.state !== "closed"), "the thread is not closed by the ack");

  // (c) the person's own reply closes the ask.
  await w.send(line(at(9, DAY), "mira", "steve-jobs", "Approved, go ahead.", { re: ASK }));
  const closed = w.personList();
  assert.equal((closed.you ?? []).length, 0, "the person's own reply closes the ask: " + JSON.stringify(closed));
});

test("a Tex ack that is not a seat answer wakes nobody: a reply to a line not addressed to a position, or to someone else", async () => {
  const w = await office();
  const ASK = at(5, DAY);
  // An ask to a bot by name, not to a position.
  await w.send(line(ASK, "steve-jobs", "mira", "[topic: Notes] Can you look?", { kind: "ask" }));
  await w.send(line(at(6, DAY), "tex", "steve-jobs", "Looked.", { kind: "ack", re: ASK }));
  assert.deepEqual(w.told.filter((m) => m.bot === "steve-jobs"), [], "a Tex ack to an ask not addressed to a position wakes nobody");
  const OTHER = at(7, DAY);
  await w.send(line(OTHER, "steve-jobs", "role:pos-12", "[topic: Post] Approve?", { kind: "ask" }));
  // Tex's ack replies to the position ask, but is addressed to somebody other than that ask's writer.
  await w.send(line(at(8, DAY), "tex", "mira", "Noted.", { kind: "ack", re: OTHER }));
  assert.deepEqual(w.told.filter((m) => m.bot === "mira"), [], "a Tex ack not addressed back to the ask's writer wakes nobody");
});

// An ask sent as a reply in an existing thread (Torvalds's review of #1796, 886f353f). The writer stores the answer's
// `re` as the thread's first line (`mailThread.js` `rootOf`), so the asker is found by thread, not by that line.
for (const [who, openerFrom, openerTo] of [
  ["the person", "mira", "steve-jobs"],
  ["the asker, with a plain note", "steve-jobs", "role:pos-12"],
]) {
  test(`a seat answer to an ask sent as a reply in a thread ${who} opened still reaches the asker and wakes it`, async () => {
    const w = await office();
    const OPEN = at(4, DAY);
    const ASK = at(5, DAY);
    await w.send(line(OPEN, openerFrom, openerTo, "[topic: Approval] Here is the draft."));
    await w.send(line(ASK, "steve-jobs", "role:pos-12", "Can you approve the post?", { kind: "ask", re: OPEN }));
    const root = rootOf(w.events(), ASK);
    assert.equal(root, OPEN, "the real rootOf stores the reply ask under the thread's first line");
    const wokenBefore = w.told.filter((m) => m.bot === "steve-jobs").length;
    const inboxBefore = w.inbox.check("steve-jobs", () => true, undefined, true).length;

    await w.send(line(at(6, DAY), "tex", "steve-jobs", "Yes, approved for Friday.", { kind: "ack", re: root }));

    const woken = w.told.filter((m) => m.bot === "steve-jobs");
    assert.ok(woken.length > wokenBefore, "the asker is woken by the seat answer: " + JSON.stringify(w.told));
    assert.match(JSON.stringify(woken.at(-1)), /approved for Friday/, "the wake carries the answer");
    assert.ok(w.inbox.check("steve-jobs", () => true, undefined, true).length > inboxBefore, "the answer is in the asker's inbox");
  });
}
