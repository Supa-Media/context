// Seat runs, continued from `texSeatRun.test.mjs` (SUPA-254): read-mark ordering, reply asks in existing threads, a
// second ask arriving during a run, the seat person's handles, and notes shared outside the workspace. The fixtures
// are `texSeatRunWorld.mjs`'s. Made-up people only.
import "./gatewayConnected.mjs";
import test from "node:test";
import assert from "node:assert/strict";

import mail from "../../../packages/shared/src/mail.cjs";
import { resolvePresentedSession } from "../src/http/presentedToken.js";
import { seatTurns } from "../src/http/mailRunDoor.js";
import { rootOf } from "../src/tools/notes/mailThread.js";
import { AT, AT2, BOX, NAMED, PATH, TOKEN, doorWorld, mailNote, payload, seatSession, storedRe } from "./texSeatRunWorld.mjs";

// Read-mark ordering (Torvalds's review of #1796, 4e980369): a newer ask answered by its own run, before the follow-up
// for older leftover asks runs, moves the read mark past those leftovers. The follow-up still answers them.
test("a newer ask answered by its own run does not hide older leftover asks from their follow-up", async () => {
  const at = (i) => `2026-12-24T20:${String(i).padStart(2, "0")}:00.000Z`;
  let lines = Array.from({ length: 12 }, (_, i) => ({ at: at(i + 1), from: "steve-jobs", to: "role:pos-12", text: `[topic: Q${i + 1}] Question ${i + 1}?`, kind: "ask" }));
  const asks = lines.map((line) => ({ at: line.at, from: line.from, writer: "user_jon" }));
  let readThrough = "2026-12-24T19:00:00.000Z";
  const advance = (world) => {
    for (const [, mark] of world.read) if (Date.parse(mark) > Date.parse(readThrough)) readThrough = mark;
  };
  let minute = 30;
  const write = (m) => lines.push({ at: `2026-12-24T21:${minute++}:00.000Z`, from: "tex", to: m.to, text: m.text, kind: m.kind, re: storedRe(lines, m.reply_to) });
  // Run one: the oldest five of the twelve, and a follow-up kept for the seven left.
  const kept = [];
  const first = doorWorld({
    session: seatSession({ seatRun: { ...payload().seatRun, asks } }),
    box: { readThrough },
    note: mailNote(lines),
    answers: ["Answered."],
    onWrite: write,
    controlPlane: { askTexSeatMail: async (...args) => (kept.push(args), { owner: "ws_mira", mailboxId: BOX }) },
  });
  assert.equal((await (await first.run()).json()).answered, 5);
  advance(first);
  assert.equal(kept.length, 1);
  assert.equal(kept[0][5], undefined, "a follow-up carries no hand-over id, so the control plane starts a new run");
  const leftovers = kept[0][4];
  assert.deepEqual(leftovers.map((ask) => ask.at), [6, 7, 8, 9, 10, 11, 12].map(at));

  // Before that follow-up runs, a newer ask arrives and its own run answers it, moving the read mark past the leftovers.
  const newer = { at: at(20), from: "grok-bot", to: "role:pos-12", text: "[topic: New] A newer question?", kind: "ask" };
  lines.push(newer);
  const own = doorWorld({
    session: seatSession({ seatRun: { ...payload().seatRun, asks: [{ at: newer.at, from: newer.from, writer: "user_jon" }] } }),
    box: { readThrough },
    note: mailNote(lines),
    answers: ["Answered."],
    onWrite: write,
    controlPlane: { askTexSeatMail: async () => ({ owner: "ws_mira", mailboxId: BOX }) },
  });
  assert.equal((await (await own.run()).json()).answered, 1, "the newer ask is answered by its own run");
  advance(own);
  assert.equal(readThrough, newer.at, "the read mark is now past the older leftovers");

  // The follow-up runs with the mark past its asks, and still answers them, five then the last two.
  let next = leftovers;
  const followAnswered = [];
  for (let run = 0; run < 4 && next !== null; run++) {
    const again = [];
    const world = doorWorld({
      session: seatSession({ seatRun: { ...payload().seatRun, asks: next } }),
      box: { readThrough },
      note: mailNote(lines),
      answers: ["Answered."],
      onWrite: write,
      controlPlane: { askTexSeatMail: async (...args) => (again.push(args), { owner: "ws_mira", mailboxId: BOX }) },
    });
    followAnswered.push((await (await world.run()).json()).answered ?? 0);
    advance(world);
    next = again.length > 0 ? again[0][4] : null;
  }
  assert.deepEqual(followAnswered, [5, 2]);
  const answered = lines.filter((each) => each.from === "tex").map((each) => each.re);
  for (let i = 1; i <= 12; i++) assert.equal(answered.filter((each) => each === at(i)).length, 1, `ask ${i} answered once`);
  assert.equal(answered.filter((each) => each === newer.at).length, 1, "the newer ask answered once");
});

// An ask sent as a reply in an existing thread (Torvalds's review of #1796, 886f353f): Tex's answer is stored with `re`
// set to the thread's first line (`rootOf`), so "already answered" is matched by thread, not by the ask's own time.
for (const [who, opener] of [
  ["the person", { from: "mira", to: "steve-jobs", text: "[topic: Post] Here is the draft.", kind: undefined }],
  ["the asker, with a plain note", { from: "steve-jobs", to: "role:pos-12", text: "[topic: Post] Here is the draft.", kind: undefined }],
]) {
  test(`an ask sent as a reply in a thread ${who} opened is not answered again once Tex answered it`, async () => {
    const OPEN = "2026-12-24T20:05:00.000Z";
    let lines = [
      { at: OPEN, from: opener.from, to: opener.to, text: opener.text },
      { at: AT, from: "steve-jobs", to: "role:pos-12", text: "Can you approve the post?", kind: "ask", re: OPEN },
    ];
    const asks = [{ at: AT, from: "steve-jobs", writer: "user_jon" }];
    assert.equal(rootOf(mail.parseMail(mailNote(lines)).events, AT), OPEN, "the real rootOf stores the reply ask under the thread's first line");
    assert.deepEqual(seatTurns(mailNote(lines), "2026-12-24T19:00:00.000Z", asks).map((turn) => turn.replyTo), [AT], "the reply ask is answered once");
    const kept = [];
    const world = doorWorld({
      session: seatSession({ seatRun: { ...payload().seatRun, asks } }),
      note: mailNote(lines),
      answers: ["Yes, approved."],
      onWrite: (m) => lines.push({ at: "2026-12-24T20:30:00.000Z", from: "tex", to: m.to, text: m.text, kind: m.kind, re: storedRe(lines, m.reply_to) }),
      controlPlane: { askTexSeatMail: async (...args) => (kept.push(args), { owner: "ws_mira", mailboxId: BOX }) },
    });
    assert.equal((await (await world.run()).json()).answered, 1);
    assert.equal(lines.at(-1).re, OPEN, "the answer is stored under the thread's first line");
    // Named again (for example if the write landed but reported a failure), the answered ask is not sent to the model.
    assert.deepEqual(seatTurns(mailNote(lines), "2026-12-24T19:00:00.000Z", asks), [], "Tex's answer in the thread is recognised");
    const again = doorWorld({
      session: seatSession({ seatRun: { ...payload().seatRun, asks } }),
      note: mailNote(lines),
      answers: ["Yes, approved."],
      controlPlane: { askTexSeatMail: async (...args) => (kept.push(args), { owner: "ws_mira", mailboxId: BOX }) },
    });
    assert.deepEqual(await (await again.run()).json(), { outcome: "nothing", sent: false });
    assert.equal(again.calls.filter(([name]) => name === "write_note").length, 0, "no second answer");
  });
}

// Ask 2 from the same bot in the same thread arrives while Tex is still answering ask 1 (Torvalds's review of #1796,
// f6dba025). Tex's answer to ask 1 is written after ask 2, and answers only the asks its run had read.
for (const [who, opener] of [
  ["ask 1 itself", null],
  ["the person", { from: "mira", to: "steve-jobs" }],
]) {
  test("ask 2 from the same bot arrives in the same thread during ask 1's run (thread opened by " + who + "): each is answered once", async () => {
    const OPEN = "2026-12-24T20:05:00.000Z";
    const ASK2 = "2026-12-24T20:06:30.000Z";
    const lines = [
      ...(opener === null ? [] : [{ at: OPEN, from: opener.from, to: opener.to, text: "[topic: Post] Here is the draft." }]),
      { at: AT, from: "steve-jobs", to: "role:pos-12", text: opener === null ? "[topic: Post] Can you approve the post?" : "Can you approve the post?", kind: "ask", ...(opener === null ? {} : { re: OPEN }) },
    ];
    const root = opener === null ? AT : OPEN;
    let minute = 30;
    const arrives = () => {
      if (!lines.some((each) => each.at === ASK2)) lines.push({ at: ASK2, from: "steve-jobs", to: "role:pos-12", text: "And is the budget signed off?", kind: "ask", re: root });
    };
    const write = (m) => lines.push({ at: "2026-12-24T21:" + minute++ + ":00.000Z", from: "tex", to: m.to, text: m.text, kind: m.kind, re: storedRe(lines, m.reply_to) });
    const runWith = async (asks, duringRun) => {
      const world = doorWorld({
        session: seatSession({ seatRun: { ...payload().seatRun, asks } }),
        noteNow: () => mailNote(lines),
        duringRun,
        byAsk: (ask) => (/budget/.test(ask) ? "Yes, the budget is signed." : "Yes, approved."),
        onWrite: write,
        controlPlane: { askTexSeatMail: async () => ({ owner: "ws_mira", mailboxId: BOX }) },
      });
      const result = await (await world.run()).json();
      return { result, modelCalls: world.runs.length, writes: world.calls.filter(([name]) => name === "write_note").length };
    };
    const ask1 = [{ at: AT, from: "steve-jobs", writer: "user_jon" }];
    const ask2 = [{ at: ASK2, from: "steve-jobs", writer: "user_jon" }];
    const first = await runWith(ask1, arrives);
    assert.equal(first.result.answered, 1, "ask 1 is answered");
    assert.ok(lines.some((each) => each.at === ASK2 && Date.parse(each.at) < Date.parse(lines.at(-1).at)), "ask 2 is in the thread before the answer to ask 1");
    const second = await runWith(ask2);
    assert.equal(second.modelCalls, 1, "ask 2 is sent to the model");
    assert.equal(second.result.answered, 1, "ask 2 is answered");
    const answers = () => lines.filter((each) => each.from === "tex");
    assert.equal(answers().length, 2, "two answers, one for each ask");
    const again1 = await runWith(ask1);
    const again2 = await runWith(ask2);
    assert.equal(again1.writes + again2.writes, 0, "neither ask is answered again");
    assert.equal(answers().length, 2);
  });
}

// Torvalds's review of #1796 at 395b6187: the person's handles must survive from the seat token through
// sessionPayload.js into the run. If sessionPayload.js drops `person`, Tex answers an ask the person already answered.
test("the seat person's handles survive from the seat token through sessionPayload into the run", async () => {
  const asks = [{ at: AT, from: "steve-jobs", writer: "user_jon" }];
  const tokenPayload = payload({
    seatRun: { workspaceId: "ws_supa", path: PATH, mailboxId: BOX, asks, person: ["mirako", "mira"] },
  });
  const controlPlane = { resolveSession: async () => tokenPayload };
  const request = () => new Request("https://gateway/tex/mail-run", { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` } });
  const session = await resolvePresentedSession(request(), { pathToken: null, path: "/tex/mail-run", slug: null, controlPlane });
  assert.deepEqual(session.seatRun.person, ["mirako", "mira"], "sessionPayload keeps the person's handles from the seat token");

  const answered = mailNote([
    { at: AT, from: "steve-jobs", to: "role:pos-12", text: "[topic: Post] Can you approve the post?", kind: "ask" },
    { at: AT2, from: "@mira", to: "steve-jobs", text: "Approved.", re: AT },
  ]);
  const settled = doorWorld({ session, note: answered, controlPlane: { askTexSeatMail: async () => null } });
  assert.deepEqual(await (await settled.run()).json(), { outcome: "nothing", sent: false });
  assert.equal(settled.runs.length, 0, "the person's own answer settled the ask, so the model is not called");

  const otherMember = mailNote([
    { at: AT, from: "steve-jobs", to: "role:pos-12", text: "[topic: Post] Can you approve the post?", kind: "ask" },
    { at: AT2, from: "@noor", to: "role:pos-12", text: "Noted.", re: AT },
  ]);
  const open = doorWorld({ session, note: otherMember, controlPlane: { askTexSeatMail: async () => null } });
  assert.equal((await (await open.run()).json()).answered, 1, "another member's plain note does not settle the ask");
  assert.equal(open.runs.length, 1);
});

test("a note shared by name with someone outside the workspace writes no seat answer", async () => {
  const world = doorWorld({ session: seatSession({ seatRun: { ...payload().seatRun, asks: NAMED } }), controlPlane: { seatNoteWorkspaceOnly: async () => false } });
  assert.deepEqual(await (await world.run()).json(), { outcome: "nothing", sent: false });
  assert.equal(world.calls.filter(([name]) => name === "write_note").length, 0);
  assert.equal(world.runs.length, 0);
});

test("a note shared by link writes no seat answer", async () => {
  let checks = 0;
  const world = doorWorld({
    session: seatSession({ seatRun: { ...payload().seatRun, asks: NAMED } }),
    controlPlane: { seatNoteWorkspaceOnly: async () => { checks += 1; return checks === 1; } },
  });
  const answer = await (await world.run()).json();
  assert.equal(answer.sent, false);
  assert.equal(world.calls.filter(([name]) => name === "write_note").length, 0);
  assert.ok(checks >= 2);
});

test("a seat answer is not written when share status cannot be confirmed", async () => {
  const world = doorWorld({ session: seatSession({ seatRun: { ...payload().seatRun, asks: NAMED } }), controlPlane: { seatNoteWorkspaceOnly: async () => { throw new Error("unavailable"); } } });
  assert.deepEqual(await (await world.run()).json(), { outcome: "nothing", sent: false });
  assert.equal(world.calls.filter(([name]) => name === "write_note").length, 0);
});
