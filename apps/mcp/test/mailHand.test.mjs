/**
 * A topic handed to somebody else (`src/live/mailHand.js`), against real workspace objects and the gateway's own mail
 * tool (`mailActWorld.mjs`).
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. the visibility check dropped → "a private topic is not handed over";
 *  2. the close sent before the new topic → "a refused hand-over changes nothing";
 *  3. a failed close thrown → "a topic that would not close is still handed over, and says so".
 *  4. the new topic's own visibility not asked → "the old topic never names a private one";
 *  5. a landing nobody knows called a failure → "one that landed nobody knows where still closes the old one".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import mail from "../../../packages/shared/src/mail.cjs";
import { handOver } from "../src/live/mailHand.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const TAKEN = "inbox/mail/direct/pos-1--pos-3.md";
const HUSH = "inbox/mail/direct/bot-atlas--bot-hush.md";
const NORA_TO_ATLAS = "bots/nora/atlas/mail/nora.md";

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const standing = (w, path) => threads.threadsOf(mail.parseMail(w.textAt(path)).events);

/** A topic Atlas asked Nora in, and its id. */
async function asked(w) {
  const id = await w.put(PAIR, mailNote("Mail", [{ at: ago(30), from: "atlas", to: "role:pos-1", text: "[topic: Slipway plan] Approve it?", mailKind: "ask" }]));
  return { id, thread: `${id}:${w.lines(PAIR)[0].thread}`, own: w.lines(PAIR)[0].thread };
}

test("whoever takes it gets the subject and a link to all of it, and the old topic says who has it", async () => {
  const w = await actWorld({ settings: { APP_ORIGIN: "https://app.example" } });
  const { thread, own } = await asked(w);
  const sent = await w.act("nora", { hand: { thread, to: "pos-3", name: "Birch" } });
  assert.equal(sent.status, 200, JSON.stringify(sent));
  const [line] = w.lines(TAKEN);
  assert.deepEqual([line.from, line.to, line.topic], ["@nora", "role:pos-3", "Slipway plan"]);
  assert.match(line.text, new RegExp(`\\(https://app\\.example/mail/team/${PAIR}\\?thread=${own}\\)`));
  assert.doesNotMatch(line.text, /`|, thread /);
  assert.deepEqual([sent.thread, sent.chat, sent.open], [`${w.idAt(TAKEN)}:${line.thread}`, "pos-1--pos-3", undefined]);
  const [old] = standing(w, PAIR);
  assert.deepEqual([old.state, old.closedBy], ["closed", "@nora"]);
  assert.match(w.lines(PAIR).at(-1).text, new RegExp(`^Handed to Birch \\(answer: https://app\\.example/mail/team/${TAKEN}\\?thread=${line.thread}\\)$`));
  assert.equal(standing(w, TAKEN)[0].waitingOn, "role:pos-3");
});

test("a refused hand-over changes nothing", async () => {
  const w = await actWorld();
  const { thread } = await asked(w);
  const before = w.textAt(PAIR);
  for (const [hand, status] of [
    [{ thread, to: "nobody-here", name: "Nobody" }, 400],
    [{ thread, name: "Birch" }, 400],
    [{ thread, to: "pos-1", name: "Nora" }, 400],
    [{ thread, to: "pos-3" }, 400],
    [{ thread, to: "pos-3", name: "Birch\nand more" }, 400],
    [{ thread, to: "pos-3", name: "x".repeat(81) }, 400],
    [{ thread, to: "pos-3", name: "Birch", text: "extra" }, 400],
    [{ thread: `${thread.split(":")[0]}:t_zzzz`, to: "pos-3", name: "Birch" }, 404],
  ]) {
    const refused = await w.act("nora", { hand });
    assert.equal(refused.status, status, JSON.stringify([hand, refused]));
    assert.doesNotMatch(refused.problem, /refused|mail\./);
  }
  assert.equal(w.textAt(PAIR), before);
  assert.equal(w.textAt(TAKEN), null);
});

test("someone who may only read hands nothing over, and neither does an AI app", async () => {
  const w = await actWorld();
  const { thread } = await asked(w);
  for (const who of ["lee", "noraAi"]) assert.equal((await w.act(who, { hand: { thread, to: "birch", name: "Birch" } })).status, 403, who);
  assert.equal(standing(w, PAIR)[0].state, "waiting");
});

test("a private topic is not handed over, and one a reader can't see answers as missing", async () => {
  const w = await actWorld();
  const id = await w.put(HUSH, mailNote("Mail", [{ at: ago(5), from: "atlas", to: "hush", text: "[topic: Quiet] Shh" }]));
  const thread = `${id}:${w.lines(HUSH)[0].thread}`;
  const own = await w.act("nora", { hand: { thread, to: "birch", name: "Birch" } });
  assert.deepEqual([own.status, own.problem], [403, "This topic is private, so nobody else could open it."]);
  const other = await w.act("kim", { hand: { thread, to: "birch", name: "Birch" } });
  assert.equal(other.status, 404);
  assert.equal(w.lines(HUSH).length, 1);
  assert.equal(w.textAt("bots/nora/birch/mail/nora.md"), null);
});

test("one that is done is not handed over", async () => {
  const w = await actWorld();
  const { thread } = await asked(w);
  await w.act("nora", { close: thread });
  const refused = await w.act("nora", { hand: { thread, to: "pos-3", name: "Birch" } });
  assert.deepEqual([refused.status, /open it again/.test(refused.problem)], [409, true]);
  assert.equal(w.textAt(TAKEN), null);
});

test("one with no subject goes by its first words", async () => {
  const w = await actWorld();
  const id = await w.put(NORA_TO_ATLAS, mailNote("Mail with Atlas", [{ at: ago(5), from: "atlas", to: "everyone", text: "See [the plan] first" }]));
  const sent = await w.act("nora", { hand: { thread: `${id}:${w.lines(NORA_TO_ATLAS)[0].thread}`, to: "birch", name: "Birch" } });
  assert.equal(sent.status, 200, JSON.stringify(sent));
  assert.equal(w.lines("bots/nora/birch/mail/nora.md")[0].topic, "See the plan first");
});

test("a second one under the same subject is refused in words that fit, and the old topic stays open", async () => {
  const w = await actWorld();
  const { thread } = await asked(w);
  await w.act("nora", { start: { to: "pos-3", topic: "Slipway plan", text: "Look?" } });
  const refused = await w.act("nora", { hand: { thread, to: "pos-3", name: "Birch" } });
  assert.equal(refused.status, 409);
  assert.match(refused.problem, /already have an open topic with this subject/);
  assert.equal(standing(w, PAIR)[0].state, "waiting");
});

/** `handOver` alone, over a topic whose note is the team's. */
async function alone({ taken, send = async () => {} }) {
  const event = { kind: "mail", at: ago(5), from: "atlas", to: "everyone", text: "[topic: Plan] Go?", thread: "t_aaaa", replyTo: null, topic: "Plan" };
  const sent = [];
  const open = {
    store: { env: {} },
    session: { scope: "private", scopes: ["context:write"], workspaceSlug: "team" },
    privacy: { rules: [{ prefix: "inbox", vis: "team" }], overrides: new Map() },
    note: async () => ({ events: [event] }),
    send: async (path, line) => (sent.push(line), await send()),
  };
  const steps = { threadAt: async () => ({ path: PAIR, id: "t_aaaa" }), start: async () => taken, stop: (words) => { throw new Error(words); } };
  return { came: await handOver(open, { thread: "x", to: "pos-3", name: "Birch" }, steps), sent };
}

test("the old topic never names a private one", async () => {
  const landed = (path) => ({ path, at: ago(0), thread: "t_bbbb" });
  assert.equal("where" in (await alone({ taken: landed("bots/nora/birch/mail/nora.md") })).sent[0], false);
  assert.match((await alone({ taken: landed(TAKEN) })).sent[0].where, /pos-1--pos-3\.md\?thread=t_bbbb$/);
});

test("one that landed nobody knows where still closes the old one", async () => {
  const { came, sent } = await alone({ taken: null });
  assert.deepEqual([came, sent], [{ taken: null, closed: true }, [{ close: "t_aaaa", reason: "Handed to Birch" }]]);
});

test("a topic that would not close is still handed over, and says so", async () => {
  const taken = { path: TAKEN, at: ago(0), thread: "t_bbbb" };
  const { came } = await alone({ taken, send: async () => { throw new Error("away"); } });
  assert.deepEqual(came, { taken, closed: false });
});
