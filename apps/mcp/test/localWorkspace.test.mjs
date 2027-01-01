// The MCP tools over a workspace on its owner's Mac, through the real routing, relay and tool layer.
import assert from "node:assert/strict";
import test from "node:test";
import { surveyOtherContexts } from "../src/orient/workspaces.js";
import { HostedOnMac, noStorageWords } from "../src/http/ownMac.js";
import { validPersonCommand } from "../src/workspaceStore/ownMac.js";
import { localWorld, NAME } from "./localWorld.mjs";

const PLAN = "projects/plan/launch.md";
const TEXT = "---\nstatus: open\n---\n# Launch\n\nGo in spring.\n\n## Money\n\nTen dollars.";
const etagIn = ({ text }) => /etag:? ([^\s)]+)/.exec(text)[1];

async function world() {
  const w = localWorld();
  await w.connect();
  const save = (args, ...rest) => w.tool("write", { action: "save", args }, ...rest);
  const move = (args) => w.tool("manage", { action: "move", args });
  const fetch = (id, args) => w.tool("fetch", { id, ...(args ? { args } : {}) });
  assert.equal((await save({ path: PLAN, content: TEXT })).error, false);
  return { ...w, save, move, fetch };
}

test("orient, list, fetch and search answer as they do anywhere", async () => {
  const w = await world();
  await w.save({ path: "index.md", content: "# Studio front page" });
  const orient = await w.tool("orient", {});
  assert.match(orient.text, /@studio, kept on your computer/);
  assert.match(orient.text, /Studio front page/);
  assert.match(orient.text, /- projects\/ \(1 note\)\n {2}- projects\/plan\/ \(1 note\)/);
  assert.equal((await w.fetch("projects/")).text, PLAN);
  const whole = await w.fetch(PLAN);
  assert.match(whole.text, /^etag: @studio\/([\w-]+):\1-1\npath: projects\/plan\/launch\.md\nvisibility: private\n\n---\n/);
  assert.ok(whole.text.endsWith(TEXT));
  const money = await w.fetch(PLAN, { section: "Money" });
  assert.match(money.text, /;part#[0-9a-f]{8}/);
  assert.ok(money.text.endsWith("## Money\n\nTen dollars."));
  assert.match((await w.fetch("missing.md")).text, /not found/);
  // Several words in any order, a name, and nothing.
  for (const query of ["dollars spring", "launch"]) assert.match((await w.tool("search", { query })).text, /^1 matching note\n\nprojects\/plan\/launch\.md/);
  assert.match((await w.tool("search", { query: "dollars spring" })).text, /Ten dollars\./);
  assert.match((await w.tool("search", { query: "zebra" })).text, /\(no matches\)/);
});

test("a note the team will read in the cloud says so, and one the computer says nothing about is private", async () => {
  const w = await world();
  assert.match((await w.fetch(PLAN)).text, /\nvisibility: private\n/);
  const asked = [];
  const { localNotes } = w.mac;
  const open = (value) => (value && typeof value === "object" && "version" in value ? { ...value, team: true } : value);
  w.mac.localNotes = async (id, command) => {
    asked.push(command);
    const reply = await localNotes(id, command);
    if (!reply.ok) return reply;
    const { value } = reply;
    return { ...reply, value: Array.isArray(value) ? value.map(open) : value?.node ? { ...value, node: open(value.node) } : open(value) };
  };
  assert.match((await w.fetch(PLAN)).text, /\nvisibility: team\n/);
  assert.match((await w.save({ path: PLAN, edits: [{ old: "spring", new: "autumn" }] })).text, /\nvisibility: team/);
  assert.match((await w.move({ source: PLAN, destination: "projects/plan/later.md" })).text, /\nvisibility: team/);
  await w.save({ path: "projects/plan/new.md", content: "new" });
  assert.deepEqual(asked.filter((command) => command.op === "create").map((command) => command.private), [true]);
});

test("a write is conflict-safe: whole, by section, by edits and by property", async () => {
  const w = await world();
  const first = etagIn(await w.fetch(PLAN));
  const part = etagIn(await w.fetch(PLAN, { section: "Money" }));
  assert.match((await w.save({ path: PLAN, content: "over it" })).text, /already exists/);
  assert.match((await w.save({ path: PLAN, content: "over it", expected_etag: part })).text, /part/);
  assert.equal((await w.save({ path: PLAN, edits: [{ old: "spring", new: "autumn" }] })).error, false);
  assert.match((await w.save({ path: PLAN, content: TEXT, expected_etag: first })).text, /^conflict: note changed since you read it \(current etag @studio/);
  // The section itself has not changed since it was read, so it still lands.
  assert.equal((await w.save({ path: PLAN, section: "Money", content: "## Money\n\nTwelve.", expected_etag: part })).error, false);
  assert.equal((await w.save({ path: PLAN, section: "Money", insert: "append", content: "And tax." })).error, false);
  const now = etagIn(await w.fetch(PLAN));
  assert.equal((await w.save({ path: PLAN, properties: [{ key: "status", value: "done" }], expected_etag: now })).error, false);
  assert.match((await w.save({ path: PLAN, properties: [{ key: "status", value: "x" }], expected_etag: now })).text, /^conflict/);
  assert.match((await w.save({ path: PLAN, content: "tiny", expected_etag: etagIn(await w.fetch(PLAN)) })).text, /would remove/);
  const { text } = await w.fetch(PLAN);
  for (const words of ["status: done", "autumn", "Twelve.", "And tax."]) assert.ok(text.includes(words), words);
});

test("a version never lands on another note, or in another workspace", async () => {
  const w = await world();
  const read = etagIn(await w.fetch(PLAN));
  await w.move({ source: PLAN, destination: "old.md" });
  await w.save({ path: PLAN, content: "somebody else's" });
  assert.match((await w.save({ path: PLAN, content: TEXT, expected_etag: read })).text, /not at projects\/plan\/launch\.md any more/);
  assert.match((await w.fetch(PLAN)).text, /somebody else's/);
  assert.match((await w.save({ path: PLAN, content: TEXT, expected_etag: read.replace("@studio", "@cloud") })).text, /version of a note in @cloud/);
});

test("moves and archiving", async () => {
  const w = await world();
  await w.save({ path: "a.md", content: "a" });
  await w.save({ path: "b.md", content: "b" });
  assert.match((await w.move({ source: "a.md", destination: "b.md" })).text, /already exists/);
  // One refused move in a list moves nothing.
  assert.equal((await w.move({ moves: [{ source: "a.md", destination: "x/a.md" }, { source: "nope.md", destination: "x/b.md" }] })).error, true);
  assert.match((await w.fetch("a.md")).text, /^etag/);
  assert.equal((await w.move({ moves: [{ source: "a.md", destination: "x/a.md" }, { source: "projects", destination: "x/projects" }] })).error, false);
  assert.equal((await w.fetch("x/")).text, "x/a.md\nx/projects/plan/launch.md");
  assert.match((await w.move({ source: "x", destination: "x/y" })).text, /into itself/);
  assert.match((await w.tool("manage", { action: "archive", args: { path: "b.md" } })).text, /^archived: b\.md → archive\/b\.md/);
  await w.save({ path: "b.md", content: "b again" });
  assert.match((await w.tool("manage", { action: "archive", args: { path: "b.md" } })).text, /archive\/b 2\.md/);
  assert.match((await w.move({ source: "x/a.md", destination: "b 3.md", destination_context: "@studio" })).text, /^moved: x\/a\.md → b 3\.md/);
});

test("what a computer can't do is said, and nothing is asked of it", async () => {
  const w = await world();
  const before = w.mac.asked.length;
  for (const [tool, args] of [
    ["write", { action: "comment", path: PLAN, args: { action: "mute", thread: "abcd" } }],
    ["write", { action: "comment", path: PLAN, args: { action: "add", quote: "spring", text: "hi", mention: ["alex"] } }],
    ["write", { action: "remember", args: { fact: "x" } }],
    ["write", { action: "save", args: { path: PLAN, content: "x", visibility: "team" } }],
  ]) {
    const answer = await w.tool(tool, args);
    assert.equal(answer.error, true);
    assert.match(answer.text, /@studio is on your computer|argument|on a computer/, JSON.stringify(args));
  }
  assert.match((await w.save({ path: ".context/x.md", content: "x" })).text, /invalid path/);
  assert.equal(w.mac.asked.length, before);
});

test("a note's earlier versions are listed, read and put back, by its owner alone", async () => {
  const w = await world();
  await w.save({ path: PLAN, edits: [{ old: "spring", new: "autumn" }] });
  const list = await w.fetch(PLAN, { versions: true });
  assert.equal(list.error, false, list.text);
  assert.match(list.text, /versions: 2, newest first/);
  const [now, first] = [...list.text.matchAll(/^- (\S+) · .* · (\d+) lines · \d+ characters( · current)?$/gm)];
  assert.deepEqual([now[2], now[3], first[2], first[3]], ["7", " · current", "7", undefined]);
  const read = await w.fetch(PLAN, { version: first[1] });
  assert.ok(read.text.endsWith(TEXT), read.text);
  assert.match((await w.fetch(PLAN, { version: "nope-9" })).text, /no such version/);
  assert.match((await w.save({ path: PLAN, restore: now[1] })).text, /current version: nothing to restore/);
  const put = await w.save({ path: PLAN, restore: first[1] });
  assert.equal(put.error, false, put.text);
  assert.match(put.text, /^restored \S+-1 as a new version\.\nwritten: projects\/plan\/launch\.md \(etag @studio\S*-3\)/);
  assert.ok((await w.fetch(PLAN)).text.endsWith(TEXT));
  assert.match((await w.save({ path: PLAN, restore: first[1], content: "x" })).text, /restore takes only path/);
  // A move is a new version with no new words.
  await w.move({ source: PLAN, destination: "projects/plan/later.md" });
  const etag = etagIn(await w.fetch("projects/plan/later.md"));
  assert.match((await w.fetch("projects/plan/later.md", { versions: true })).text, /-4 · .* · current\n/);
  assert.ok((await w.fetch("projects/plan/later.md", { version: etag })).text.endsWith(TEXT));
  await w.move({ source: "projects/plan/later.md", destination: PLAN });
  // An editor's read may open the note, and its old words may be from before it was open to them.
  const { id } = w.mac.asked.find(({ command }) => command.op === "versions").command;
  const before = w.mac.asked.length;
  for (const call of [["fetch", { id: PLAN, args: { versions: true } }], ["fetch", { id: PLAN, args: { version: first[1] } }], ["write", { action: "save", args: { path: PLAN, restore: first[1] } }]]) {
    const refused = await w.tool(call[0], call[1], "editor");
    assert.equal(refused.error, true);
    assert.match(refused.text, /only the owner/);
  }
  assert.equal(w.mac.asked.length, before);
  assert.equal(validPersonCommand({ op: "versions", id }), false);
  // An app from before this refuses the command.
  const { localNotes } = w.mac;
  w.mac.localNotes = async (space, command) => (command.op === "versions" ? { ok: false, status: 400 } : await localNotes(space, command));
  assert.match((await w.fetch(PLAN, { versions: true })).text, /newest Context app/);
  // What the computer says of the save is told as that, not as an old app.
  w.mac.localNotes = async (space, command) => (command.op === "save" ? { ok: false, status: 400 } : await localNotes(space, command));
  assert.match((await w.save({ path: PLAN, restore: first[1].replace(/-1$/, "-2") })).text, /properties at the top/);
});

test("a computer's own activity.md is not written by a comment or an answer", async () => {
  const w = await world();
  await w.save({ path: "activity.md", content: "# Mine" });
  const comment = (path, quote) => w.tool("write", { action: "comment", path, args: { action: "add", quote, text: "Which month?" } });
  assert.match((await comment(PLAN, "spring")).text, /^written: projects\/plan\/launch\.md/);
  assert.ok((await w.fetch("activity.md")).text.endsWith("# Mine"));
  assert.match((await comment("activity.md", "Mine")).text, /^written: activity\.md/);
});

test("a form is made, answered, changed and voted on, by whoever may edit its answers", async () => {
  const w = await world();
  const POLL = "poll/lunch.md";
  const ANSWERS = "poll/lunch-responses.md";
  const fields = [{ name: "what", type: "line", max: 90, required: true }];
  const act = (action, args, ...rest) => w.tool("write", { action, args: { path: POLL, ...args } }, ...rest);
  const read = async (path) => (await w.fetch(path)).text;
  const made = await w.tool("create_form", { path: POLL, title: "Lunch", votes: "named", notify: "owner", fields });
  assert.equal(made.error, false, made.text);
  assert.match(made.text, /response file created: poll\/lunch-responses\.md \(private\)/);
  assert.match(made.text, /Nobody is emailed/);
  assert.match((await w.tool("create_form", { path: POLL, fields })).text, /already exists/);

  const answered = await act("answer", { values: [{ field: "what", value: "soup" }] });
  assert.equal(answered.error, false, answered.text);
  const response_id = /submitted: (\S+)/.exec(answered.text)[1];
  assert.match(await read(ANSWERS), /soup/);
  assert.match((await act("answer", { values: [] })).text, /what/);
  assert.match((await act("vote", { response_id })).text, /votes: 1/);
  // Two answers at once: the second reads again and both are kept.
  const both = await Promise.all(["rice", "bread"].map((value) => act("answer", { values: [{ field: "what", value }] })));
  assert.deepEqual(both.map(({ error }) => error), [false, false]);
  for (const what of ["soup", "rice", "bread"]) assert.match(await read(ANSWERS), new RegExp(what));
  assert.equal((await act("update_answer", { response_id, values: [{ field: "what", value: "stew" }] })).error, false);
  assert.match(await read(ANSWERS), /stew/);
  assert.equal((await act("retract_answer", { response_id })).error, false);
  assert.doesNotMatch(await read(ANSWERS), /stew/);

  // Written by hand: a broken block is not saved, and an answers file that is somebody's note is left alone.
  const block = (responses) => `# Hand\n\n\`\`\`form\nid: hand\nresponses: ${responses}\nlayout: table\nsubmit: member\nfields:\n  - { name: what, type: line, max: 90 }\n\`\`\`\n`;
  assert.match((await w.save({ path: "hand.md", content: "```form\nid: x\n```\n" })).text, /not valid/);
  assert.match(await read("hand.md"), /not found/);
  const over = await w.save({ path: "hand.md", content: block(PLAN) });
  assert.equal(over.error, false);
  assert.match(over.text, /form not collecting yet: hand/);
  assert.ok((await read(PLAN)).endsWith(TEXT));
  // Context's own file is never one, and a comment on a form makes nothing.
  assert.match((await w.tool("create_form", { path: "poll/c.md", responses: "activity.md", fields })).text, /Context's own/);
  assert.match((await w.save({ path: "own.md", content: block("activity.md") })).text, /not collecting yet: hand \(activity\.md/);
  await w.move({ source: ANSWERS, destination: "elsewhere.md" });
  assert.equal((await w.tool("write", { action: "comment", path: POLL, args: { action: "add", quote: "Lunch", text: "When?" } })).error, false);
  assert.match(await read(ANSWERS), /not found/);
  // The note is saved whatever becomes of its answers file.
  const { localNotes } = w.mac;
  w.mac.localNotes = async (space, command) => (command.op === "create" && command.name === "late.md" ? { ok: false, status: 503 } : await localNotes(space, command));
  const late = await w.save({ path: "late-form.md", content: block("late.md") });
  assert.equal(late.error, false, late.text);
  assert.match(late.text, /^written: late-form\.md .*\n[^]*not collecting yet: hand → late\.md \(it couldn't be made/);
});

test("somebody who may read a form answers it, and learns nothing of the answers", async () => {
  const w = await world();
  await w.tool("create_form", { path: "projects/poll.md", fields: [{ name: "what", type: "line", max: 9 }] });
  const answer = (who) => w.tool("write", { action: "answer", args: { path: "projects/poll.md", values: [{ field: "what", value: "soup" }] } }, who);
  // Nothing of it is open to them, the form included.
  assert.match((await answer("editor")).text, /not found/);
  // The form is, and its answers are still their owner's.
  const { id } = (await (await w.app({ op: "find", path: "projects/poll.md" })).json()).result;
  await w.app({ op: "share", id, kind: "note", base: "team", people: [], expected: 0 });
  assert.match((await w.fetch("projects/poll.md")).text, /visibility: team/);
  const ANSWERS = "projects/poll-responses.md";
  const act = (action, args, who) => w.tool("write", { action, args: { path: "projects/poll.md", ...args } }, who);
  const ids = {};
  for (const who of ["member", "editor"]) {
    const said = await answer(who);
    assert.equal(said.error, false, said.text);
    ids[who] = /submitted: (\S+)/.exec(said.text)[1];
    assert.match((await w.tool("fetch", { id: ANSWERS }, who)).text, /not found/);
  }
  assert.match((await w.fetch(ANSWERS)).text, /@member[^]*@editor/);
  // Their own they may change. An editor of the workspace who can't edit this file is no editor of it.
  assert.match((await act("update_answer", { response_id: ids.member, values: [{ field: "what", value: "mine" }] }, "editor")).text, /permission denied/);
  assert.match((await act("retract_answer", { response_id: ids.member }, "editor")).text, /permission denied/);
  assert.equal((await act("update_answer", { response_id: ids.member, values: [{ field: "what", value: "rice" }] }, "member")).error, false);
  // Two at once are both kept.
  const both = await Promise.all(["member", "editor"].map(answer));
  assert.deepEqual(both.map(({ error }) => error), [false, false]);
  assert.equal((await w.fetch(ANSWERS)).text.match(/r-[0-9a-f]{8}/g).length, 4);
  // No client sends these itself.
  for (const op of ["answers_read", "answers_save"]) {
    assert.equal((await w.app({ op, form: id, path: ANSWERS, ...(op === "answers_save" ? { expected: 1, markdown: "x" } : {}) }, "member")).status, 400);
  }
  // Every fault in the file is one answer: gone, or somebody's note. An older app is said as what it is.
  const unusable = /^this form is not collecting responses right now/;
  const real = (await w.fetch(ANSWERS)).text;
  await w.move({ source: ANSWERS, destination: "kept.md" });
  assert.match((await answer("member")).text, unusable);
  await w.save({ path: ANSWERS, content: "my own words" });
  assert.match((await answer("member")).text, unusable);
  assert.ok((await w.fetch(ANSWERS)).text.endsWith("my own words"));
  assert.ok(real.includes("rice"));
  const { localNotesFor } = w.mac;
  w.mac.localNotesFor = (rules, command) => (command.op === "answers_read" ? { ok: false, status: 400 } : localNotesFor(rules, command));
  assert.match((await answer("member")).text, /needs the newest Context app/);
  w.mac.localNotesFor = localNotesFor;
  // Another note's form that names the same answers and would drop part of them: nothing is saved by it.
  const long = [{ name: "what", type: "text", max: 99 }, { name: "where", type: "line", max: 9 }];
  const made = await w.tool("create_form", { path: "projects/long.md", layout: "sections", votes: "named", fields: long });
  assert.equal(made.error, false, made.text);
  const longId = (await (await w.app({ op: "find", path: "projects/long.md" })).json()).result.id;
  await w.app({ op: "share", id: longId, kind: "note", base: "team", people: [], expected: 0 });
  const values = [{ field: "what", value: "one\n\ntwo" }, { field: "where", value: "here" }];
  const say = (path, who, given = values) => w.tool("write", { action: "answer", args: { path, values: given } }, who);
  const first = await say("projects/long.md", "member");
  assert.equal(first.error, false, first.text);
  const voted = await w.tool("write", { action: "vote", args: { path: "projects/long.md", response_id: /submitted: (\S+)/.exec(first.text)[1] } }, "editor");
  assert.equal(voted.error, false, voted.text);
  const LONG = "projects/long-responses.md";
  const before = (await w.fetch(LONG)).text;
  const real2 = (await w.fetch("projects/long.md")).text.split("\n\n").slice(1).join("\n\n");
  for (const [name, text] of [["fewer", real2.replace(/^.*name: where.*\n/m, "")], ["unvoted", real2.replace("votes: named", "votes: off")]]) {
    assert.notEqual(text, real2);
    const path = `copies/${name}.md`;
    const saved = await w.save({ path, content: text });
    assert.equal(saved.error, false, saved.text + text);
    const copy = (await (await w.app({ op: "find", path })).json()).result.id;
    await w.app({ op: "share", id: copy, kind: "note", base: "team", people: [], expected: 0 });
    assert.match((await say(path, "editor", values.slice(0, name === "fewer" ? 1 : 2))).text, unusable, name);
  }
  assert.equal((await w.fetch(LONG)).text, before);
  // One that asks for more waits for somebody who can edit the file.
  const asks = await w.fetch("projects/long.md");
  const more = real2.replace(/^(.*)name: where(.*)$/m, "$1name: where$2\n$1name: when$2");
  await w.save({ path: "projects/long.md", content: more, expected_etag: /^etag: (\S+)|"etag":"([^"]+)"/m.exec(asks.text).slice(1).find(Boolean) });
  assert.match((await say("projects/long.md", "editor")).text, unusable);
  assert.equal((await say("projects/long.md")).error, false);
  assert.equal((await say("projects/long.md", "editor")).error, false);
  assert.match((await w.fetch(LONG)).text, /one\n\ntwo[^]*@editor/);
  // Two forms of an editor's own: one's answers can be made, the other's name is taken by a note they can't see.
  await w.save({ path: "team/seen.md", content: "x" });
  await w.save({ path: "team/secret.md", content: "mine" });
  const team = (await (await w.app({ op: "find", path: "team" })).json()).result.id;
  await w.app({ op: "share", id: team, kind: "folder", base: "team", people: [], expected: 0 });
  const secret = (await (await w.app({ op: "find", path: "team/secret.md" })).json()).result.id;
  await w.app({ op: "share", id: secret, kind: "note", base: "private", people: [], expected: 0 });
  const block = (name) => `\`\`\`form\nid: ${name}\nresponses: team/${name}.md\nlayout: table\nsubmit: member\nfields:\n  - { name: what, type: line, max: 90 }\n\`\`\`\n`;
  const two = await w.save({ path: "team/two.md", content: `${block("fine")}\n${block("secret")}` }, "editor");
  assert.match(two.text, /response file created: team\/fine\.md[^]*not collecting yet: secret → team\/secret\.md \(that name is taken/);
  assert.ok((await w.fetch("team/secret.md")).text.endsWith("mine"));
});

test("a form's answers may be a sheet, which is its owner's alone and which anybody who reads the form adds to", async () => {
  const w = await world();
  const row = async (path) => (await (await w.app({ op: "find", path })).json()).result;
  const team = async (path, kind) => w.app({ op: "share", id: (await row(path)).id, kind, base: "team", people: [], expected: 0 });
  await w.save({ path: "open/first.md", content: "x" });
  await team("open", "folder");
  const fields = [{ name: "what", type: "line", max: 90 }];
  const made = await w.tool("create_form", { path: "open/ask.md", responses: "open/ask.csv", votes: "named", fields });
  assert.match(made.text, /response file created: open\/ask\.csv \(private\)/);
  await team("open/ask.md", "note");
  const text = async () => (await (await w.app({ op: "read", id: (await row("open/ask.csv")).id })).json()).result.markdown;
  assert.equal(await text(), "Id,By,At:date,what,Votes\n");
  const act = (action, args, who) => w.tool("write", { action, args: { path: "open/ask.md", ...args } }, who);
  const said = await act("answer", { values: [{ field: "what", value: "=1+1" }] }, "member");
  assert.equal(said.error, false, said.text);
  const response_id = /submitted: (\S+)/.exec(said.text)[1];
  assert.match(await text(), /@?member,[^\n]*,'=1\+1,/);
  assert.doesNotMatch((await w.app({ op: "find", path: "open/ask.csv" }, "member").then((r) => r.text())), /ask\.csv/);
  // A column its owner added is kept through everybody's changes.
  const held = await row("open/ask.csv");
  const [head, first] = (await text()).trim().split("\n");
  await w.app({ op: "save", id: held.id, expected: held.version, markdown: `${head},called,Note\n${first},yes,\n` });
  assert.equal((await act("vote", { response_id }, "editor")).error, false);
  assert.match((await act("update_answer", { response_id, values: [{ field: "what", value: "b" }] }, "editor")).text, /permission denied/);
  assert.equal((await act("update_answer", { response_id, values: [{ field: "what", value: "rice" }] }, "member")).error, false);
  assert.equal((await act("answer", { values: [{ field: "what", value: "soup" }] })).error, false);
  assert.match(await text(), /,rice,@?editor,yes,\n[^\n]*,soup,,,\n$/);
  assert.equal((await act("retract_answer", { response_id }, "member")).error, false);
  // Its folder shared again takes the rest along and not the sheet.
  const { id: folder } = await row("open");
  const { version } = (await (await w.app({ op: "access", ids: [folder] })).json()).result;
  assert.equal((await w.app({ op: "share", id: folder, kind: "folder", base: "team", people: [], expected: version })).status, 200);
  assert.equal((await w.app({ op: "read", id: held.id }, "member")).status, 404);
  // A lookalike with a field named as its owner's column leaves that column as it was, or is no form for it.
  const now = await row("open/ask.csv");
  await w.app({ op: "save", id: now.id, expected: now.version, markdown: (await text()).replace(/,soup,,,\n$/, ",soup,,@owner,\n") });
  const like = (field) => `\`\`\`form\nid: like\nresponses: open/ask.csv\nlayout: table\nsubmit: member\nfields:\n  - { name: ${field}, type: line, max: 90 }\n\`\`\`\n`;
  const copy = async (name, field) => {
    await w.save({ path: `open/${name}.md`, content: like(field) }, "editor");
    return await w.tool("write", { action: "answer", args: { path: `open/${name}.md`, values: [{ field, value: "x" }] } }, "editor");
  };
  const same = await copy("same", "called");
  assert.equal(same.error, false, same.text + (await text()));
  assert.match(await text(), /,soup,,@owner,\n/);
  assert.match((await copy("cased", "note")).text, /not collecting responses right now/);
  assert.equal((await act("answer", { values: [{ field: "what", value: "tea" }] }, "member")).error, false);
  // Somebody's own sheet is left alone.
  await w.app({ op: "create", kind: "note", name: "sums.csv", private: true, markdown: "name,sum\nrent,9\n" });
  const block = (path) => `\`\`\`form\nid: hand\nresponses: ${path}\nlayout: table\nsubmit: member\nfields:\n  - { name: what, type: line, max: 90 }\n\`\`\`\n`;
  assert.match((await w.save({ path: "sums.md", content: block("sums.csv") })).text, /not collecting yet: hand → sums\.csv/);
  // What an editor makes in a team folder is the team's to open, so a new sheet waits for the computer's owner.
  const theirs = { path: "open/theirs.md", content: block("open/theirs.csv") };
  assert.match((await w.save(theirs, "editor")).text, /a sheet you can't see[^]*ask them to save this form/);
  assert.equal(await row("open/theirs.csv"), null);
  // Nor where the form is gone by the time its sheet would be made.
  const { localNotesFor } = w.mac;
  let gone = false;
  w.mac.localNotesFor = (rules, command) => {
    if (command.op === "create" && command.name === "gone.md") gone = true;
    return gone && command.op === "find" && command.path === "open/gone.md" ? { ok: true, value: null } : localNotesFor(rules, command);
  };
  await w.save({ path: "open/gone.md", content: block("open/gone.csv") }, "editor");
  w.mac.localNotesFor = localNotesFor;
  assert.ok(gone);
  assert.equal(await row("open/gone.csv"), null);
});

test("a comment is added, answered, resolved and taken back as anywhere, and its people's edits are kept", async () => {
  const w = await world();
  const comment = (args, ...rest) => w.tool("write", { action: "comment", path: PLAN, args }, ...rest);
  const added = await comment({ action: "add", quote: "spring", text: "Which month?" });
  assert.equal(added.error, false, added.text);
  assert.match(added.text, /\(etag @studio[:/]/);
  assert.match(added.text, /visibility: private/);
  const thread = /thread ([\w-]+)/.exec(added.text)[1];
  const read = async () => (await w.fetch(PLAN)).text;
  assert.match(await read(), /Which month\?/);
  assert.match(await read(), /@owner/);
  assert.equal((await comment({ action: "reply", thread, text: "May." })).error, false);
  // Words a person saves between the read and the comment's own save are kept: it reads again and lands on them.
  let once = true;
  w.config.onCommand = ({ op, id }) => {
    if (op !== "read" || !once) return null;
    once = false;
    void w.mac.localNotes("ws_local", { op: "read", id }).then(({ value: { node, markdown } }) => w.mac.localNotes("ws_local", { op: "save", id: node.id, expected: node.version, markdown: `${markdown}\nTyped meanwhile.` }));
    return null;
  };
  assert.equal((await comment({ action: "resolve", thread })).error, false);
  w.config.onCommand = null;
  for (const words of ["Typed meanwhile.", "May.", "resolved"]) assert.ok((await read()).includes(words), words);
  assert.match((await comment({ action: "reply", thread: "none", text: "x" })).text, /no comment thread|there is no/);
  // Nothing but notes was ever asked of the computer: no activity, reads or index.
  assert.doesNotMatch(JSON.stringify(w.mac.asked), /\.context/);
  // Somebody it isn't shared with learns nothing, a reader can't write, and an editor can.
  assert.match((await comment({ action: "add", quote: "spring", text: "x" }, "editor")).text, /not found/);
  const { id } = (await (await w.app({ op: "find", path: "projects/plan" })).json()).result;
  await w.app({ op: "share", id, kind: "folder", base: "team", people: [], expected: 0 });
  assert.match((await comment({ action: "add", quote: "dollars", text: "x" }, "member")).text, /permission denied/);
  const theirs = await comment({ action: "add", quote: "dollars", text: "Too few" }, "editor");
  assert.equal(theirs.error, false, theirs.text);
  assert.match(theirs.text, /visibility: team/);
  // A comment that landed is never told as a failure, whatever comes after it: a retry would add it twice.
  for (const file of ["answers.md", "answers.csv"]) {
    const path = `form-${file}.md`;
    const form = ["Pick one.", "```form", "id: pick", `responses: ${file}`, "layout: table", "submit: member", "fields:", "  - { name: what, type: line, max: 90 }", "```"].join("\n");
    await w.save({ path, content: form });
    const on = (args) => w.tool("write", { action: "comment", path, args });
    const landed = await on({ action: "add", quote: "Pick", text: "@member look" });
    assert.equal(landed.error, false, landed.text);
    assert.match(landed.text, /Nobody is told/);
    let saved = false;
    w.config.onCommand = ({ op }) => ((saved ||= op === "save") && op !== "save" ? "gone" : null);
    assert.equal((await on({ action: "add", quote: "one", text: "And this" })).error, false);
    w.config.onCommand = null;
    await w.connect();
    assert.equal((await w.fetch(path)).text.match(/And this/g).length, 1);
  }
  assert.match((await w.save({ path: PLAN, edits: [{ old: "dollars", new: "euros" }], summary: "x" })).text, /Nothing was written/);
  w.config.onCommand = ({ op }) => (op === "save" ? "gone" : null);
  assert.match((await comment({ action: "reply", thread, text: "Lost?" })).text, /may have been saved: read the note again/);
});

test("other people get the same tools over what is shared, and nothing that says there is more", async () => {
  const w = await world();
  await w.save({ path: "projects/hidden/dollars.md", content: "spring dollars" });
  const { id } = (await (await w.app({ op: "find", path: "projects/plan" })).json()).result;
  const nobody = w.tool("fetch", { id: PLAN }, "member");
  assert.match((await nobody).text, /not found/);
  await w.app({ op: "share", id, kind: "folder", base: "team", people: [], expected: 0 });
  for (const who of ["member", "editor"]) {
    assert.match((await w.tool("fetch", { id: PLAN }, who)).text, /visibility: team[^]*Ten dollars/);
    for (const [tool, args] of [["search", { query: "spring dollars" }], ["orient", {}], ["fetch", { id: "projects/" }], ["fetch", { id: "projects/hidden/dollars.md" }], ["fetch", { id: "projects/hidden/" }]]) {
      const { text } = await w.tool(tool, args, who);
      assert.doesNotMatch(text.replace(args.id ?? "", ""), /hidden|your computer|Test computer/, `${who} ${tool} ${text}`);
    }
    assert.match((await w.tool("orient", {}, who)).text, /kept on its owner's computer\n\n1 note\./);
  }
  const edit = { path: PLAN, edits: [{ old: "spring", new: "autumn" }] };
  assert.match((await w.save(edit, "member")).text, /permission denied/);
  assert.equal((await w.save(edit, "editor")).error, false);
  assert.match((await w.save({ path: "projects/hidden/x.md", content: "x" }, "editor")).text, /permission denied|conflict/);
  const stranger = await w.tool("fetch", { id: PLAN }, "stranger");
  const invented = await w.tool("fetch", { id: PLAN, context: "@nobody-has-this" }, "stranger");
  assert.deepEqual(stranger, invented);
  // The owner's own team-only connection reads what the team does, and a read-only one writes nothing.
  const teamOnly = { grant: { scopes: ["context:read", "context:write"] } };
  assert.equal((await w.tool("fetch", { id: PLAN }, "owner", teamOnly)).error, false);
  assert.match((await w.tool("fetch", { id: "projects/hidden/dollars.md" }, "owner", teamOnly)).text, /not found/);
  const readOnly = { grant: { scopes: ["context:read", "context:private"] } };
  assert.match((await w.save({ path: "x.md", content: "x" }, "owner", readOnly)).text, /read-only/);
  assert.equal((await w.tool("fetch", { id: PLAN }, "owner", readOnly)).error, false);
  // Tex is somebody's assistant here, not a member.
  assert.match((await w.tool("fetch", { id: PLAN }, "member", { grant: { clientId: "context_texts" } })).text, /this connection can't open it/);
  w.config.silent = true;
  assert.equal((await w.tool("orient", {}, "member")).text, "@studio is on its owner's computer, which is asleep or offline. It opens again when that computer is on.");
});

test("a computer that is asleep is said plainly, everywhere", async () => {
  const w = await world();
  const words = `@studio is on your computer (${NAME}), which is asleep or offline. Open the computer to reach it.`;
  w.config.silent = true;
  assert.match((await w.save({ path: "new.md", edits: undefined, content: "x" })).text, /asleep or offline/);
  for (const [tool, args] of [["orient", {}], ["fetch", { id: PLAN }], ["search", { query: "spring" }], ["write", { action: "save", args: { path: "n.md", content: "x" } }]]) {
    assert.deepEqual(await w.tool(tool, args), { error: true, text: words });
  }
  assert.match((await localWorld().tool("orient", {})).text, /hasn't connected from your account yet/);
});

test("a computer that goes away during a save says the save may have landed", async () => {
  const w = await world();
  const etag = etagIn(await w.fetch(PLAN));
  w.config.onCommand = ({ op }) => (op === "save" ? "gone" : null);
  assert.match((await w.save({ path: PLAN, content: `${TEXT}\nmore`, expected_etag: etag })).text, /may have been saved: read the note again/);
  w.config.onCommand = null;
  await w.connect();
  assert.match((await w.save({ path: PLAN, content: `${TEXT}\nmore`, expected_etag: etag })).text, /^conflict/);
});

test("orient's list of other workspaces names it without waiting for the computer", async () => {
  const entry = (role) => ({ name: "@studio", role, tier: "private", canWrite: true });
  const survey = async (role, reachable) => (await surveyOtherContexts({ contexts: [entry(role)] }, async () => {
    throw Object.assign(new HostedOnMac({}, { workspaces: [] }, { workspaceId: "ws_local" }), { reachable });
  })).section;
  assert.match(await survey("owner", true), /Kept on your computer\. It answers while that computer is on and online/);
  assert.match(await survey("member", true), /Kept on its owner's computer\. It answers while/);
  assert.match(await survey("member", false), /this connection can't open it/);
  assert.match(noStorageWords({ workspaceId: "w", workspaceSlug: "studio", workspaces: [{ workspaceId: "w", hosting: "local" }] }), /kept on a computer/);
  assert.match(noStorageWords({ workspaceId: "w", workspaces: [{ workspaceId: "w" }] }), /no reachable storage/);
});

test("somebody answers a form in the app as an AI app does, and nobody reaches another tool that way", async () => {
  const w = await world();
  await w.tool("create_form", { path: "poll.md", votes: "named", fields: [{ name: "what", type: "line", max: 9 }] });
  const { id } = (await (await w.app({ op: "find", path: "poll.md" })).json()).result;
  await w.app({ op: "share", id, kind: "note", base: "team", people: [], expected: 0 });
  const form = async (action, args, who = "member", more) => {
    const answer = await w.app({ op: "form", action, args: { path: "poll.md", ...args } }, who, more);
    return answer.ok ? (await answer.json()).result : answer.status;
  };
  const values = [{ field: "what", value: "soup" }];
  const sent = await form("submit", { values });
  assert.equal(sent.ok, true, sent.text);
  const response_id = /submitted: (\S+)/.exec(sent.text)[1];
  assert.equal((await form("update", { response_id, values: [{ field: "what", value: "rice" }] })).ok, true);
  assert.equal((await form("vote", { response_id, vote: "up" }, "owner")).ok, true);
  assert.match((await w.fetch("poll-responses.md")).text, /@member[^]*rice[^]*@owner/);
  const others = await form("retract", { response_id }, "editor");
  assert.deepEqual([others.ok, /permission denied/.test(others.text)], [false, true]);
  assert.equal((await form("retract", { response_id })).ok, true);
  assert.equal(await form("submit", { values }, "stranger"), 403);
  assert.equal((await form("submit", { values }, "member", { grant: { scopes: ["context:read"] } })).ok, false);
  for (const action of ["write_note", "submit_form", "constructor", undefined]) assert.equal(await form(action, { values }), 400);
  assert.equal((await form("submit", { values, context: "@cloud" })).ok, true, "where it is answered is the workspace asked, whatever it says");
});
