// Teaching a standing rule for asks through the gateway's own door (`src/tools/askRules.js`, SUPA-292): a real session,
// store and workspace object, and the note it leaves. Every person, bot and word is made up.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. The `positionMemorySave` refusal dropped from `tools/notes/write.js` → "attack: somebody who does not act" fails.
//  2. `settingsOf(kept)` dropped from `saidOf` → "a change says only what changes" fails.
//  3. `withRules` dropped from `workspaceStore/asks/list.js` → "one sentence, and the next ask like it" fails.
//  4. The `canSee` check dropped from `rulesNamed` → "attack: a rule the session's own rules hold back" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { obligations } from "../src/workspaceStore/obligations.js";
import { toolAskRules } from "../src/tools/askRules.js";
import { parsedRules } from "../src/workspaceStore/serve.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const MAIL = "inbox/mail/direct/pos-1--pos-2.md";
const HOME = "organization/positions/founder/ask-rules";
const NOTE = `${HOME}/weekly-status-needs-no-answer.md`;
const at = (minute) => new Date(Math.floor(Date.now() / 60_000) * 60_000 - 5 * 3_600_000 + minute * 60_000).toISOString();
const RULE = { name: "Weekly status needs no answer", from: "Atlas", about: "weekly status", then: "close", say: "No reply needed." };

/** Nora is asked two things by Atlas: a weekly status, and about money. */
async function office() {
  const w = await actWorld();
  const noteId = await w.put(MAIL, mailNote("Mail", [
    { at: at(1), from: "atlas", to: "role:pos-1", mailKind: "ask", text: "[topic: Weekly status] All green, anything to add?" },
    { at: at(2), from: "atlas", to: "role:pos-1", mailKind: "ask", text: "[topic: Budget] Can we spend more?" },
  ]));
  const { sql } = w.team;
  for (const row of sql.exec("SELECT id, last_at FROM ws_mail_threads WHERE note_id = ?", noteId).toArray()) {
    obligations(sql).open({ source: "mail", noteId, thread: row.id.slice(noteId.length + 1), position: "pos-1", owedBy: "unora", at: row.last_at });
  }
  const asks = async (who, args) => {
    const answer = await w.tool(who, "manage", { action: "asks", args, context: "@team" });
    return { isError: answer.isError, text: answer.text, ...(answer.isError ? {} : JSON.parse(answer.text)) };
  };
  return { ...w, asks };
}

test("one sentence, and the next ask like it is matched by a plain note", async () => {
  const w = await office();
  const taught = await w.asks("noraAi", { op: "teach", ...RULE, said: "Weekly status mail never needs me." });
  assert.equal(taught.isError, false, taught.text);
  assert.equal(taught.note, NOTE);
  assert.deepEqual([taught.of, taught.fits_now.map(({ topic, then }) => [topic, then])], [2, [["Weekly status", "close"]]]);
  const text = w.textAt(NOTE);
  assert.match(text, /^from: Atlas$/m);
  assert.match(text, /^written_by: "unora for pos-1"$/m);
  assert.match(text, /Weekly status mail never needs me\./);
  const listed = await w.asks("noraAi", { op: "list" });
  const of = (topic) => listed.you.find((ask) => ask.topic === topic);
  assert.deepEqual([of("Weekly status").rule.rule.name, of("Weekly status").rule.then], [RULE.name, "close"]);
  assert.equal(of("Weekly status").looked, null, "a rule that fits is not somebody having looked");
  assert.equal("rule" in of("Budget"), false);
});

test("a change says only what changes, keeps the note's words, and off stops it", async () => {
  const w = await office();
  await w.asks("noraAi", { op: "teach", ...RULE, said: "My words." });
  const wider = await w.asks("noraAi", { op: "teach", rule: "weekly status needs no answer", about: "weekly status, budget" });
  assert.equal(wider.fits_now.length, 2, wider.text);
  assert.deepEqual([wider.rule.from, wider.rule.say], [["Atlas"], RULE.say]);
  assert.match(w.textAt(NOTE), /My words\./);
  assert.deepEqual((await w.asks("noraAi", { op: "teach", rule: NOTE, on: false })).fits_now, []);
  const { rules, folders } = await w.asks("noraAi", { op: "rules" });
  assert.deepEqual([rules.length, rules[0].on, folders[0].folder], [1, false, HOME]);
});

test("a rule as wide as every ask, a second one the same, and a name in use save nothing", async () => {
  const w = await office();
  assert.match((await w.asks("noraAi", { op: "teach", ...RULE, from: "anyone", about: "" })).text, /match every ask/);
  assert.equal(w.idAt(NOTE), null);
  await w.asks("noraAi", { op: "teach", ...RULE });
  assert.match((await w.asks("noraAi", { op: "teach", ...RULE })).text, /already have a rule by that name/);
  assert.match((await w.asks("noraAi", { op: "teach", ...RULE, name: "Another" })).text, /already says exactly that/);
  assert.match((await w.asks("noraAi", { op: "teach", rule: "nothing", on: false })).text, /no rule by that name/);
  assert.equal((await w.asks("noraAi", { op: "rules" })).rules.length, 1);
});

test("two rules that answer an ask differently say so as the second is taught", async () => {
  const w = await office();
  await w.asks("noraAi", { op: "teach", ...RULE });
  const second = await w.asks("noraAi", { op: "teach", ...RULE, name: "Status goes on the board", say: "It is on the board." });
  assert.equal(second.fits_now[0].then, "ask me");
  assert.deepEqual(second.fits_now[0].conflict.sort(), ["Status goes on the board", RULE.name]);
});

test("attack: somebody who does not act for the position saves no rule of theirs", async () => {
  const w = await office();
  const tried = await w.asks("kimAi", { op: "teach", for: "pos-1", ...RULE });
  assert.equal(tried.isError, true);
  assert.match(tried.text, /does not act for that position/);
  assert.equal(w.idAt(NOTE), null);
  assert.match((await w.asks("kimAi", { op: "teach", ...RULE })).text, /hold no position/);
});

test("attack: a rule the session's own rules hold back refuses the whole answer", async () => {
  const held = parsedRules({ etag: "m.2", accessVersion: 2, folders: [{ prefix: "organization", visibility: "private" }], notes: [] });
  const client = { mailRows: { rules: async () => ({ served: true, folders: [], rules: [{ id: "n", name: "Zebra", note: NOTE, problems: [], about: [], unless: [] }] }) } };
  const answer = await toolAskRules({ store: { objectReading: {} }, scope: "team", rules: held.rules, overrides: held.overrides, reader: { client, settledBehind: () => false }, who: {} }, { op: "rules" });
  assert.equal(answer.isError, true);
  assert.ok(!answer.content[0].text.includes("Zebra"));
});
