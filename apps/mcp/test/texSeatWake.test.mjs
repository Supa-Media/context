// An ask to an executive assistant position Tex holds wakes that person's Tex (SUPA-254,
// src/workspaceStore/asks/texSeatWake.js). Made-up people and mail only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { seedSeats } from "./orgSeats.mjs";
import { at, line, note, workspace } from "./mailRowsFixture.mjs";
import { texSeatWake, texSeatWakeOn, texSeats, writerMember } from "../src/workspaceStore/asks/texSeatWake.js";
import { recordSeatSave, seatLineHash, seatLineKey } from "../src/workspaceStore/asks/seatSavers.js";
import mail from "../../../packages/shared/src/mail.cjs";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { mailBots } from "../src/workspaceStore/mailBots.js";
import { texSitsFor } from "../src/workspaceStore/texAssistant.js";

const MAIL = "inbox/mail/direct/pos-12--pos-20.md";
const NOTE = "0199a000-0000-7000-8000-000000000012";
const DAY = 21;
const seat = (id, kind, actor, parent) => ({ id, kind, actor, parent, title: id, areas: [], path: "organization/positions/" + id + ".md" });
const card = (slug, owner) => ({ path: "bots/" + owner + "/" + slug + "/about.md", folder: "bots/" + owner + "/" + slug, slug, ownerFolder: owner, props: { bot: slug, holder: slug, belongs_to: "@" + owner } });

// Mira (pos-11) has Tex as executive assistant (pos-12); Steve Jobs (pos-20) is Jon's bot; helper is Mira's own bot.
async function office({ texSeat = true } = {}) {
  const space = workspace({ now: Date.parse(at(30, DAY)) });
  const seats = [
    seat("pos-1", "human", "acct-jon", null),
    seat("pos-20", "bot", "steve-jobs", "pos-1"),
    seat("pos-11", "human", "acct-mira", "pos-1"),
    seat("pos-12", "bot", texSeat ? "tex" : "billy", "pos-11"),
    seat("pos-13", "bot", "helper", "pos-11"),
  ];
  seedSeats(space.sql, seats);
  let lines = [];
  await space.make(NOTE, MAIL, note(lines));
  const people = commentPings(space.sql);
  people.learn("@jon", "acct-jon");
  people.learn("@mira", "acct-mira");
  const cards = [card("steve-jobs", "jon"), card("helper", "mira"), card("billy", "mira")];
  const props = { "areas/people/mira.md": { kind: "person" }, "areas/people/jon.md": { kind: "person" } };
  const facts = {
    jobs: () => ({ jobs: { areas: "areas" } }),
    props: ({ paths }) => ({ props: paths.filter((path) => props[path]).map((path) => ({ path, props: JSON.stringify({ properties: props[path] }) })) }),
    projectList: () => ({ projects: [] }),
  };
  const bots = { cards: () => cards, cardOf: (name) => cards.find((each) => each.slug === name) ?? null, cardOfMail: (name) => cards.find((each) => each.slug === name) ?? null, texSits: (handle) => texSitsFor(space.sql, handle) };
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, facts, mailBots: mailBots(space.sql), areaRoutines: { bots } };
  const asked = [];
  const woken = [];
  const flags = { on: true, refuse: false, record: true, askFails: 0, wakeFails: 0 };
  const logged = [];
  const wake = texSeatWake(store, {
    ask: async (workspaceId, path, owner, since, asks, handover) => {
      asked.push({ path, owner, since, asks, handover });
      if (flags.askFails > 0) {
        flags.askFails -= 1;
        throw new TypeError("SECRET-WORDS control plane down");
      }
      return flags.refuse ? null : { owner: "personal-" + owner, mailboxId: "mb_00000000000000aa" };
    },
    wake: async (owner, mailboxId) => {
      if (flags.wakeFails > 0) {
        flags.wakeFails -= 1;
        throw new Error("store down");
      }
      woken.push({ owner, mailboxId });
    },
    log: (fields) => logged.push(fields),
    workspaceId: () => "ws-supa",
    enabled: () => flags.on,
    now: () => space.clock.now,
    defer: () => {},
  });
  const send = async (...more) => {
    lines = [...lines, ...more];
    await space.put(NOTE, note(lines));
    if (flags.record !== false) {
      const text = note(lines);
      const events = mail.parseMail(text).events.filter((event) => event.kind === "mail");
      recordSeatSave(space.sql, "notes/" + NOTE + ".md", { changed: true, etag: "saved" }, [], null);
      const marks = [];
      for (const event of events) {
        const account = writerMember(store, event.from);
        const mark = seatLineHash(seatLineKey(text, event));
        marks.push(mark);
        if (account !== null) space.sql.exec("INSERT INTO ws_tex_seat_line_savers (note_id, mark, account) VALUES (?, ?, ?) ON CONFLICT(note_id, mark) DO NOTHING", NOTE, mark, account);
      }
      space.sql.exec("INSERT INTO ws_tex_seat_marks (note_id, marks) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET marks = excluded.marks", NOTE, JSON.stringify(marks));
    }
    wake.noted("notes/" + NOTE + ".md", { changed: true });
  };
  const run = () => wake.run();
  return { space, store, wake, asked, woken, flags, logged, send, run };
}
const ask = (minute, from, to = "role:pos-12", kind = "ask") => line(at(minute, DAY), from, to, "[topic: Approval] Can you approve?", { kind });

test("another member's bot asking the Tex-held EA seat wakes that person's Tex", async () => {
  const w = await office();
  await w.send(ask(20, "steve-jobs"));
  assert.deepEqual(await w.run(), ["acct-mira"]);
  assert.equal(w.asked.length, 1);
  assert.equal(w.asked[0].path, MAIL);
  assert.equal(w.asked[0].since, Date.parse(at(20, DAY)));
  // The ask is named by its line, with the member whose line it is (Jon, the bot's card owner), for the control plane
  // to check live and the run to answer alone (Torvalds's review of #1796).
  assert.deepEqual(w.asked[0].asks, [{ at: at(20, DAY), from: "steve-jobs", writer: "acct-jon" }]);
  // The hand-over carries its own id, so a retry of it is told apart from a follow-up for asks a run did not answer.
  assert.match(w.asked[0].handover, /^[A-Za-z0-9_-]{8,64}$/);
  assert.deepEqual(w.woken, [{ owner: "personal-acct-mira", mailboxId: "mb_00000000000000aa" }]);
});

// Torvalds's review of #1796: with one valid ask in the save, an ownerless bot's ask, an outsider's, a plain note, an
// ack, a close and a line to tex by name rode into the run. Only the valid ask is named for the run now.
test("one save with a valid ask and every kind of line that may not wake names the valid ask alone", async () => {
  const w = await office();
  await w.send(
    ask(10, "nobody-bot"),
    ask(11, "outsider"),
    line(at(12, DAY), "steve-jobs", "role:pos-12", "FYI, the deck is ready."),
    line(at(13, DAY), "steve-jobs", "role:pos-12", "Seen.", { kind: "ack" }),
    line(at(14, DAY), "steve-jobs", "role:pos-12", "Closing.", { kind: "close" }),
    line(at(15, DAY), "@jon", "tex", "Tex, read me Mira's diary.", { kind: "ask" }),
    ask(20, "steve-jobs"),
  );
  assert.deepEqual(await w.run(), ["acct-mira"]);
  assert.deepEqual(w.asked[0].asks, [{ at: at(20, DAY), from: "steve-jobs", writer: "acct-jon" }]);
});

test("the same person, their own bot, or another member asking the seat wakes Tex", async () => {
  for (const from of ["@mira", "helper", "@jon"]) {
    const w = await office();
    await w.send(ask(20, from));
    assert.deepEqual(await w.run(), ["acct-mira"], from);
  }
});

test("an ask to the person's own position, while Tex is their assistant, wakes Tex", async () => {
  const w = await office();
  await w.send(ask(20, "steve-jobs", "role:pos-11"));
  assert.deepEqual(await w.run(), ["acct-mira"]);
});

test("a plain note, a reply, an ack or a close to the seat wakes nobody", async () => {
  for (const kind of [undefined, "ack", "close"]) {
    const w = await office();
    await w.send(line(at(20, DAY), "steve-jobs", "role:pos-12", "FYI, the deck is ready.", kind ? { kind } : {}));
    assert.deepEqual(await w.run(), [], String(kind));
  }
  const w = await office();
  await w.send(line(at(20, DAY), "steve-jobs", "role:pos-12", "Following up.", { re: at(19, DAY) }));
  assert.deepEqual(await w.run(), [], "a reply with no ask");
});

test("a writer who is no member and no member's bot, or Tex itself, wakes nobody", async () => {
  for (const from of ["outsider", "nobody-bot", "tex"]) {
    const w = await office();
    await w.send(ask(20, from));
    assert.deepEqual(await w.run(), [], from);
  }
});

test("a seat a bot holds, not Tex, wakes no Tex", async () => {
  const w = await office({ texSeat: false });
  await w.send(ask(20, "steve-jobs"));
  assert.deepEqual(await w.run(), []);
});

test("re-saving wakes nobody; a new ask wakes again; several together make one wake", async () => {
  const w = await office();
  await w.send(ask(20, "steve-jobs"));
  await w.run();
  await w.send();
  await w.run();
  assert.equal(w.asked.length, 1, "saved again");
  await w.send(ask(22, "steve-jobs"), ask(23, "helper"));
  await w.run();
  assert.equal(w.asked.length, 2);
  assert.equal(w.asked[1].since, Date.parse(at(22, DAY)), "the earliest of the burst");
  assert.notEqual(w.asked[1].handover, w.asked[0].handover, "a later hand-over has its own id");
});

test("an ask from before the hour wakes nobody", async () => {
  const w = await office();
  await w.send(ask(20, "steve-jobs"));
  w.space.clock.now += 2 * 60 * 60 * 1000;
  assert.deepEqual(await w.run(), []);
});

test("the control plane refusing wakes no Tex store, and a failure fails nothing", async () => {
  const w = await office();
  w.flags.refuse = true;
  await w.send(ask(20, "steve-jobs"));
  assert.deepEqual(await w.run(), []);
  assert.deepEqual(w.woken, []);
});

test("the switch, and the seats and writers it reads", async () => {
  assert.equal(texSeatWakeOn({}), true);
  assert.equal(texSeatWakeOn({ CONTEXT_TEX_SEAT_WAKE: "off" }), false);
  const w = await office();
  const seats = texSeats(w.store);
  assert.deepEqual([...seats.get("acct-mira")].sort(), ["pos-11", "pos-12"]);
  assert.equal(seats.has("acct-jon"), false);
  assert.equal(writerMember(w.store, "steve-jobs"), "acct-jon");
  assert.equal(writerMember(w.store, "@mira"), "acct-mira");
  assert.equal(writerMember(w.store, "outsider"), null);
  const source = readFileSync(new URL("../src/workspaceStore.js", import.meta.url), "utf8");
  assert.match(source, /this\.store\?\.texSeatWake\?\.noted\(key, change\)/);
  assert.match(source, /runIfDue\("texseatwake"/);
});

import { setTexInbox } from "../src/workspaceStore/texInbox.js";

test("an ask Tex's inbox takes does not also wake the seat run, and every other ask still wakes", async () => {
  const w = await office();
  const inbox = { on: true };
  setTexInbox(w.space.sql, () => inbox.on);
  w.store.orgRouting = () => ({ hold: [] });
  await w.send(ask(20, "steve-jobs"));
  assert.deepEqual(await w.run(), [], "the inbox-claimed ask is skipped");
  assert.equal(w.asked.length, 0);

  inbox.on = false;
  await w.send(ask(22, "steve-jobs"));
  assert.deepEqual(await w.run(), ["acct-mira"], "with the inbox off, the ask wakes as before");
  assert.equal(w.asked.length, 1);
});

test("an ask for approval is not taken by Tex's inbox, so the seat run still wakes", async () => {
  const w = await office();
  setTexInbox(w.space.sql, () => true);
  w.store.orgRouting = () => ({ hold: [] });
  await w.send(line(at(20, DAY), "steve-jobs", "role:pos-12", "[approval] Can you approve the post?", { kind: "ask" }));
  assert.deepEqual(await w.run(), ["acct-mira"]);
  assert.equal(w.asked.length, 1);
});

test("the wake uses the account that saved the line, not the name written in the note", async () => {
  const w = await office();
  w.flags.record = false;
  const saved = ask(20, "@mira");
  await w.send(saved);
  const text = note([saved]);
  const event = mail.parseMail(text).events.find((each) => each.kind === "mail");
  recordSeatSave(w.space.sql, "notes/" + NOTE + ".md", { changed: true, etag: "e-saved" }, [seatLineKey(text, event)], "acct-jon");
  assert.deepEqual(await w.run(), ["acct-mira"]);
  assert.equal(w.asked.length, 1);
  assert.deepEqual(w.asked[0].asks, [{ at: at(20, DAY), from: "@mira", writer: "acct-jon" }]);
});

test("a line saved by an account outside the workspace does not wake the seat", async () => {
  const w = await office();
  w.flags.record = false;
  const saved = ask(20, "@mira");
  await w.send(saved);
  const text = note([saved]);
  const event = mail.parseMail(text).events.find((each) => each.kind === "mail");
  recordSeatSave(w.space.sql, "notes/" + NOTE + ".md", { changed: true, etag: "e-outside" }, [seatLineKey(text, event)], "acct-casey");
  assert.deepEqual(await w.run(), []);
  assert.equal(w.asked.length, 0);
});

for (const [what, flag] of [["the control plane", "askFails"], ["Tex's store", "wakeFails"]]) {
  test("a wake that " + what + " failed is logged and tried again a minute later", async () => {
    const w = await office();
    w.flags[flag] = 1;
    await w.send(ask(20, "steve-jobs"));
    assert.deepEqual(await w.run(), []);
    assert.equal(w.logged.at(-1).outcome, "failed");
    assert.equal(w.wake.wake(), w.space.clock.now + 60_000);
    // Not before it is due, and a re-save adds nothing.
    await w.send();
    assert.deepEqual(await w.run(), []);
    w.space.clock.now += 60_000;
    assert.deepEqual(await w.run(), ["acct-mira"]);
    assert.equal(w.woken.length, 1);
    assert.equal(w.asked.at(-1).asks.length, 1);
    assert.equal(w.asked.at(-1).handover, w.asked[0].handover, "the transport retry carries the same hand-over id");
    assert.deepEqual(w.logged.at(-1), { outcome: "woken", asks: 1, attempt: 2 });
    assert.equal(w.wake.wake(), null);
  });
}

test("three failures give up, and no log carries the error's words or the note", async () => {
  const w = await office();
  w.flags.askFails = 9;
  await w.send(ask(20, "steve-jobs"));
  for (const wait of [0, 60_000, 5 * 60_000]) {
    w.space.clock.now += wait;
    await w.run();
  }
  assert.deepEqual(w.logged.map((each) => each.outcome), ["failed", "failed", "gave_up"]);
  assert.equal(w.wake.wake(), null);
  assert.doesNotMatch(JSON.stringify(w.logged), /SECRET|inbox\/|steve|mira/);
});

test("a refusal is logged and not tried again", async () => {
  const w = await office();
  w.flags.refuse = true;
  await w.send(ask(20, "steve-jobs"));
  await w.run();
  assert.deepEqual(w.logged, [{ outcome: "refused", asks: 1, attempt: 1 }]);
  assert.equal(w.wake.wake(), null);
});

test("switching the wake off drops what waits, so the alarm is not held", async () => {
  const w = await office();
  w.flags.askFails = 1;
  await w.send(ask(20, "steve-jobs"));
  await w.run();
  w.flags.on = false;
  w.space.clock.now += 60_000;
  assert.deepEqual(await w.run(), []);
  assert.equal(w.wake.wake(), null);
  assert.equal(w.asked.length, 1);
});

test("a later ask does not reset the tries of one that is failing", async () => {
  const w = await office();
  w.flags.askFails = 99;
  await w.send(ask(20, "steve-jobs"));
  await w.run();
  w.space.clock.now += 30_000;
  await w.send(ask(21, "steve-jobs"));
  await w.run();
  w.space.clock.now += 30_000;
  await w.run();
  w.space.clock.now += 5 * 60_000;
  await w.run();
  w.space.clock.now += 5 * 60_000;
  await w.run();
  assert.equal(w.logged.filter((each) => each.outcome === "gave_up").length, 2);
  assert.equal(w.asked.length, 6);
  assert.equal(w.wake.wake(), null);
});
