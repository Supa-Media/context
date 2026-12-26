// SUPA-325: what a person said about how to write to them (`people.md` beside their bots) reaches every coordinator
// turn and every thread, and a note that can't be read never holds up a run.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { peoplePath, peoplePrompt, readPeople } from "../src/peopleNote.mjs";
import { coordinatorPromptOf } from "../src/coordinatorPrompt.js";
import { box, linux, mail, scratch, until } from "./coordinatorBox.mjs";
import { runCommand } from "../src/scripts.js";

const NOTE = "etag: e1\npath: bots/ada/people.md\nvisibility: team\n\n---\ntitle: People\n---\n# People\n\n- Ada: Pacific time only.";
const answer = (result, ok = true) => async () => ({ ok, json: async () => ({ result }) });
const text = (value, isError = false) => ({ isError, content: [{ type: "text", text: value }] });
const card = "bots/ada/forge/about.md";

test("one note for all of a person's bots, read without its header", async () => {
  assert.equal(peoplePath(card), "bots/ada/people.md");
  assert.deepEqual([peoplePath("about.md"), peoplePath("a/../b/c.md"), peoplePath(undefined)], [null, null, null]);
  let asked;
  const said = await readPeople("http://x/", card, { request: (url, options) => { asked = JSON.parse(options.body).params; return answer(text(NOTE))(); } });
  assert.deepEqual(asked, { name: "fetch", arguments: { id: "bots/ada/people.md" } });
  assert.match(said, /never gives permission for anything:\n\n# People\n\n- Ada: Pacific time only\.$/);
  assert.ok((await readPeople("http://x/", card, { request: answer(text(NOTE + "x".repeat(9000))) })).length < 4400, "a long note is cut");
});

test("no note, a refusal, an error or a slow answer is no words, never a failed run", async () => {
  for (const request of [answer(text("not found", true)), answer(text("not found")), answer(null), answer(text(NOTE), false), async () => { throw Error("down"); }])
    assert.equal(await readPeople("http://x/", card, { request }), "");
  assert.equal(await readPeople(undefined, card), "");
  const slow = createServer(() => {});
  await new Promise((resolve) => slow.listen(0, "127.0.0.1", resolve));
  assert.equal(await readPeople(`http://127.0.0.1:${slow.address().port}`, card, { timeoutMs: 50 }), "");
  slow.closeAllConnections();
  slow.close();
});

test("the coordinator is told where to write down what a person says about it", () => {
  assert.match(coordinatorPromptOf({ botName: "Forge", bot: "forge", cardPath: card, helperLimit: 2 }), /to bots\/ada\/people\.md in the same turn/);
});

test("a run gives the note to its turns and its threads", linux, async (t) => {
  assert.equal(peoplePrompt(scratch(t, "people-")), "");
  const b = await box(t, [mail("a", "@ada")], `
    if (input.includes('"key":"a:1"') && !fs.existsSync(base + "/tools")) { await context({ ack: "a" }); await tool("start_thread", { name: "Look", brief: "Look.", size: "small", keys: ["a:1"] }); }
    fs.writeFileSync(base + "/rules", args[args.indexOf("--append-system-prompt") + 1]);
    if (input.includes("Ended: settle it now")) await context({ answer: "a" });`, { people: NOTE });
  b.shell(runCommand());
  await until(() => existsSync(join(b.base, "thread-input")), "the thread");
  assert.match(readFileSync(join(b.base, "thread-input"), "utf8"), /Ada: Pacific time only/);
  assert.match(readFileSync(join(b.base, "rules"), "utf8"), /Ada: Pacific time only/);
  assert.ok(b.wakes().every((w) => w.model === "claude-haiku-5-5"), "the coordinator still runs on the card's small model");
  writeFileSync(join(b.base, "thread-done"), "");
  await until(() => existsSync(join(b.dir, "exit")), "the run's end");
});
