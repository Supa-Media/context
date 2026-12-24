// A bot settling a comment that asks nothing (`src/orient/settleComment.js`, SUPA-325), through the gateway's own MCP
// door and a real workspace object. Every person, bot and word is made up.
//
// Sabotage, confirmed (applied, run, named case failing, reverted): the sender or `via` not asked in `serveComments.js`, or
// `position` not asked in `ownComment` → "never" fails; `settledAt` made now → "a newer comment" fails; the version not
// asked in `ownComment` → "a newer comment" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ownComment, workTasks } from "../src/orient/workList.js";
import { actWorld } from "./mailActWorld.mjs";

const NOTE = "areas/kitchen.md";
const T0 = Date.now() - 60 * 60_000;

/** Birch, with these comments waiting on it: `[[thread, more]]`, each from Atlas unless it says otherwise. */
async function office(items) {
  const w = await actWorld();
  await w.put(NOTE, "# Kitchen\n");
  const pings = w.team.commentPings;
  const ping = (thread, more = {}) => assert.equal(pings.ping({ who: "birch", noteId: w.idAt(NOTE), thread, commentKey: `${thread}|atlas|${more.at ?? T0}`, from: "Atlas", at: T0, reason: "mention", ...more }), true);
  for (const [thread, more] of items) ping(thread, more);
  await w.bind("kim", "birch");
  const list = async (more = {}) => {
    const answer = await w.tool("kimAi", "orient", { for: "birch", check: true, work: true, context: "@team", ...more });
    return answer.isError ? answer : { ...answer, ...JSON.parse(answer.text) };
  };
  const threads = (answer) => answer.tasks.filter((task) => task.kind === "comment").map((task) => task.thread).sort();
  const settle = async (task, more = {}) => await list({ block: { id: task.id, version: task.version, done: true, ...more } });
  return { ...w, ping, pings, list, threads, settle };
}

test("a settled comment does not come back, and the others stay", async () => {
  const w = await office([["aaaa"], ["bbbb"]]);
  const first = await w.list();
  assert.deepEqual(w.threads(first), ["aaaa", "bbbb"]);
  const after = await w.settle(first.tasks.find((task) => task.thread === "aaaa"));
  assert.equal(after.settled, true);
  assert.deepEqual(w.threads(after), ["bbbb"]);
  assert.deepEqual(w.threads(await w.list()), ["bbbb"]);
});

test("never: a person's comment, or one it reads for somebody", async () => {
  const w = await office([["aaaa", { from: "@nora" }], ["bbbb", { via: "@nora" }]]);
  const first = await w.list();
  assert.equal((await w.settle(first.tasks.find((task) => task.thread === "aaaa"))).settled, false, "a person's is settled by a reply");
  assert.equal((await w.settle(first.tasks.find((task) => task.thread === "bbbb"))).isError, true);
  assert.deepEqual(w.threads(await w.list()), ["aaaa", "bbbb"]);
  // One asked of a position is answered for the position, by a reply.
  const asked = { kind: "comment", note: NOTE, thread: "cccc", from: "Atlas", at: T0 };
  const [own] = await workTasks("birch", { items: [asked] });
  assert.equal(await ownComment("birch", [asked], own.id, own.version), asked);
  const [role] = await workTasks("birch", { items: [{ ...asked, position: "pos-3" }] });
  assert.equal(await ownComment("birch", [{ ...asked, position: "pos-3" }], role.id, role.version), null);
  // The object asks for itself, whoever calls it.
  const { serveComments } = await import("../src/workspaceStore/serveComments.js");
  const say = (thread, reader = { bot: "birch" }) => serveComments(w.team, "ws.comments.answer", { reader, path: NOTE, thread, settledAt: Date.now() }, { sees: () => true }).answered;
  assert.deepEqual([say("aaaa"), say("bbbb"), say("aaaa", { handle: "@kim", userId: "ukim" })], [0, 0, 0]);
});

test("a newer comment in the thread is still open: the old one's settle is stale", async () => {
  const w = await office([["aaaa"]]);
  const [task] = (await w.list()).tasks.filter((each) => each.kind === "comment");
  w.ping("aaaa", { at: T0 + 60_000 });
  const late = await w.settle(task);
  assert.equal(late.isError, true);
  assert.match(late.text, /^Stale/);
  assert.deepEqual(w.threads(await w.list()), ["aaaa"]);
  const { serveComments } = await import("../src/workspaceStore/serveComments.js");
  assert.equal(serveComments(w.team, "ws.comments.answer", { reader: { bot: "birch" }, path: NOTE, thread: "aaaa", settledAt: T0 }, { sees: () => true }).answered, 0);
});
