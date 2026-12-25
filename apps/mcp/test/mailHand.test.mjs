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
  assert.ok(line.text.includes(`\`${PAIR}\`, thread ${own}`));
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

test("a topic that would not close is still handed over, and says so", async () => {
  const event = { kind: "mail", at: ago(5), from: "atlas", to: "everyone", text: "[topic: Plan] Go?", thread: "t_aaaa", replyTo: null, topic: "Plan" };
  const open = {
    store: { env: {} },
    session: { scope: "private", scopes: ["context:write"], workspaceSlug: "team" },
    privacy: { rules: [{ prefix: "inbox", visibility: "team" }], overrides: new Map() },
    note: async () => ({ events: [event] }),
    send: async () => { throw new Error("away"); },
  };
  const taken = { path: TAKEN, at: ago(0), thread: "t_bbbb" };
  const steps = { threadAt: async () => ({ path: PAIR, id: "t_aaaa" }), start: async () => taken, stop: (words) => { throw new Error(words); } };
  assert.deepEqual(await handOver(open, { thread: "x", to: "pos-3", name: "Birch" }, steps), { taken, closed: false });
});
