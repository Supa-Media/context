/**
 * Comments as the four messages (SUPA-493, `packages/shared/src/commentAsks.cjs`, `src/workspaceStore/commentOwed.js`): a
 * tag asks, a reply by whoever was asked answers, that waits with whoever asked, and only they resolve the thread. Read
 * as a thread first, then through the gateway's door over real workspace objects (`mailActWorld.mjs`): Nora and Kim are
 * people, Atlas is Nora's bot and Birch is Kim's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import asksOfComments from "../../../packages/shared/src/commentAsks.cjs";
import comments from "../../../packages/shared/src/comments.cjs";
import { actWorld } from "./mailActWorld.mjs";

const { commentAsks, isThanks, resolvedOnlyBy } = asksOfComments;
const PAGE = "areas/launch/plan.md";
const ON = { settings: { CONTEXT_FOUR_MESSAGES: "on", CONTEXT_UNIFIED_INBOX: "on", CONTEXT_POSITION_ACTOR_LINKS: "on", CONTEXT_POSITION_NUMBERS: "on" } };

/** A thread from `[author, text]` lines, or `[author, null, kind]` for a resolve or a reopen. */
const threadOf = (...lines) => ({ events: lines.map(([author, text, kind = "comment"], index) => ({ kind, author, text: text ?? "", at: `2026-12-27T10:0${index}:00Z` })) });
const stands = (...lines) => commentAsks(threadOf(...lines)).asks.map(({ to, by, answered }) => `${by} ${answered === null ? "waits on" : "accepts"} ${to}`);

test("a tag asks, a reply answers, and only then is it the asker's to accept", () => {
  const ask = ["@nora", "@atlas is Monday right?"];
  assert.deepEqual(stands(["@nora", "Monday looks early."]), [], "no tag, nobody owes");
  assert.deepEqual(stands(ask), ["@nora waits on atlas"]);
  assert.deepEqual(stands(ask, ["Birch", "I think so."]), ["@nora waits on atlas"], "somebody else's words answer nothing");
  assert.deepEqual(stands(ask, ["Atlas", "Yes, Monday."]), ["@nora accepts atlas"]);
  assert.deepEqual(stands(ask, ["Atlas", "Yes @nora, Monday."]), ["@nora accepts atlas"], "naming the asker is still the answer");
  assert.deepEqual(stands(ask, ["Atlas for @nora", "Yes."]), ["@nora accepts atlas"]);
  assert.deepEqual(stands(ask, ["Atlas", "Yes."], ["@nora", null, "resolved"]), []);
  assert.deepEqual(stands(ask, ["Atlas", "Yes."], ["@nora", "Perfect, thanks @atlas!"]), []);
  assert.deepEqual(stands(["@nora", "Thanks @atlas!"]), [], "thanks ask nobody");
});

test("the asker writing again asks the same one, a question to somebody else leaves the first owed, and two tags are two asks", () => {
  const ask = ["@nora", "@atlas is Monday right?"];
  assert.deepEqual(stands(ask, ["Atlas", "Yes."], ["@nora", "Even with the holiday?"]), ["@nora waits on atlas"]);
  assert.deepEqual(stands(ask, ["Atlas", "@birch is the crew free?"]), ["@nora waits on atlas", "atlas waits on birch"]);
  assert.deepEqual(stands(ask, ["Atlas", "@birch is the crew free?"], ["Birch", "They are."]), ["@nora waits on atlas", "atlas accepts birch"]);
  assert.deepEqual(stands(["@nora", "@atlas @birch which day?"], ["Birch", "Monday."]), ["@nora waits on atlas", "@nora accepts birch"]);
  assert.deepEqual(stands(["@nora", "@ada which day?"], ["Grok Bot for @ada", "Monday."]), ["@nora accepts ada"], "an assistant answers for its person");
  assert.deepEqual(stands(ask, ["Atlas", "Yes."], ["@nora", null, "resolved"], ["@nora", null, "reopened"]), ["@nora accepts atlas"]);
});

test("only whoever asked resolves, and a bot never puts away what a person began", () => {
  const by = (author, ...lines) => resolvedOnlyBy(threadOf(...lines), author);
  const answered = [["@nora", "@atlas is Monday right?"], ["Atlas", "Yes."]];
  assert.equal(by("@nora", ...answered), null);
  assert.equal(by("Atlas", ...answered), "@nora");
  assert.equal(by("Atlas for @nora", ...answered), "@nora", "their assistant can't give their yes");
  assert.equal(by("@kim", ...answered), "@nora");
  assert.equal(by("Atlas", ["@nora", "Monday looks early."]), "@nora");
  assert.equal(by("@kim", ["@nora", "Monday looks early."]), null);
  assert.equal(by("Atlas", ["Birch", "Monday looks early."]), null);
  assert.equal(isThanks("Thanks, but what about March?"), false);
});

async function world() {
  const w = await actWorld(ON);
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  await w.put("areas/people/nora.md", '---\nkind: person\nhandle: "@nora"\n---\n# Nora\n');
  await w.bind("nora", "atlas");
  await w.bind("kim", "birch");
  await w.put(PAGE, "# Plan\n\nShip the page.\n");
  // Who may open what is judged by the object's own access rows; nobody here is granted more than the folder's rule.
  w.team.access.put({ version: 1, rows: [] });
  // Known by their handles, as anyone who has opened a note here is.
  for (const name of ["nora", "kim"]) w.team.commentPings.learn(`@${name}`, `u${name}`);
  const called = [];
  const tell = w.team.tellBot;
  const say = (who) => async (args) => {
    const result = await w.tool(who, "write", { action: "comment", path: PAGE, context: "@team", args });
    await new Promise((resolve) => setTimeout(resolve, 5));
    return result;
  };
  const thread = () => comments.parseComments(w.textAt(PAGE)).threads.at(-1);
  // A check-in in the second the chart was made is answered with the whole chart in place of its list.
  const check = async (who, bot) => {
    for (let left = 20; ; left -= 1) {
      const { text } = await w.tool(who, "orient", { for: bot, check: true, context: "@team" });
      if (left === 0 || !text.includes("## How this organization works")) return text;
      await new Promise((done) => setTimeout(done, 100));
    }
  };
  const needs = async (who) => (await w.page(who, { ask: "asks" })).you.filter((ask) => ask.source === "comment").map(({ topic, answer = null, excerpt, ask }) => ({ topic, answer, excerpt, ask }));
  /** Nothing left on `who`: the note is read after the reply is answered, so it is asked for until it is so. */
  const clear = async (who) => {
    for (let left = 40; left > 0 && (await needs(who)).length > 0; left -= 1) await new Promise((done) => setTimeout(done, 25));
    assert.deepEqual(await needs(who), []);
  };
  /** Theirs once the same reading has put it there. */
  const waiting = async (who) => {
    for (let left = 40; left > 0 && (await needs(who)).length === 0; left -= 1) await new Promise((done) => setTimeout(done, 25));
    return await needs(who);
  };
  return { ...w, clear, waiting, called, tell, nora: say("nora"), kim: say("kim"), atlas: say("noraAi"), birch: say("kimAi"), thread, check, needs };
}
/** A comment is known by its writer and its second, so what somebody writes next comes in another. */
const later = () => new Promise((done) => setTimeout(done, 1_100));
const ok = (result) => assert.equal(result.isError, false, result.text);

test("through the door: the answer reaches whoever asked and waits, the bot can't resolve it, and thanks end it", async () => {
  const w = await world();
  ok(await w.kim({ action: "add", quote: "Ship the page.", text: "@atlas is Monday right?" }));
  const { id } = w.thread();
  assert.match(await w.check("noraAi", "atlas"), /is Monday right/);
  await w.clear("kim");
  ok(await w.atlas({ action: "reply", thread: id, text: "Yes, Monday." }));
  assert.doesNotMatch(await w.check("noraAi", "atlas"), /is Monday right/);
  const [waits] = await w.waiting("kim");
  assert.deepEqual([waits.answer, waits.excerpt], ["done", "Yes, Monday."]);
  const refused = await w.atlas({ action: "resolve", thread: id });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /only they resolve it/);
  assert.equal(w.thread().status, "open");
  // Asked again, it is the bot's once more; answered and closed from Needs you, the thread is resolved.
  await later();
  ok(await w.kim({ action: "reply", thread: id, text: "Even with the holiday?" }));
  await w.clear("kim");
  assert.match(await w.check("noraAi", "atlas"), /Even with the holiday/);
  await later();
  ok(await w.atlas({ action: "reply", thread: id, text: "Yes, even then." }));
  const [again] = await w.waiting("kim");
  const closed = await w.act("kim", { closeAsks: { asks: [again.ask], reason: "Accepted" } });
  assert.deepEqual(closed.results?.map((each) => each.outcome), ["closed"], JSON.stringify(closed));
  assert.equal(w.thread().status, "resolved");
  await w.clear("kim");
});

test("a person tagged owes it in Needs you, and a bot's untagged comment is an update", async () => {
  const w = await world();
  ok(await w.birch({ action: "add", quote: "Ship the page.", text: "@nora can it go out Monday?" }));
  const { id } = w.thread();
  assert.deepEqual((await w.waiting("nora")).map(({ answer, excerpt }) => [answer, excerpt]), [[null, "@nora can it go out Monday?"]]);
  ok(await w.nora({ action: "reply", thread: id, text: "It can." }));
  await w.clear("nora");
  assert.match(await w.check("kimAi", "birch"), /answer to your ask/);
  ok(await w.birch({ action: "resolve", thread: id }));
  assert.doesNotMatch(await w.check("kimAi", "birch"), /plan\.md/);
});
