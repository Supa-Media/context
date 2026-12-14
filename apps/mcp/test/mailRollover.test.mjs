// A mail note's rollover (`src/mail/rollover.js`): past the cap, its history goes to an archive copy and the live note
// keeps its open threads and joins (t_mok8, 2026-12-14: a 960K-character mail note rewritten whole on every post queued a
// workspace object). Synthetic mail only.
//
// Sabotage record (applied, run, named test observed failing, reverted; 2026-12-14):
//  1. The `rollOver` call in `tools/notes/mail.js` removed
//     → "a post that takes a mail note past the cap rolls it over" fails (red on revert).
//  2. The read-back check in `rollOver` dropped (`back.text !== live.text` → `false`)
//     → "a copy that reads back differently stops the roll, and the live note is untouched" fails.
//  3. The churn guard dropped (`keptChars > KEEP_CHARS && !forced` → `false`)
//     → "a note whose open threads alone are over half the cap does not roll" fails.
//  4. `archiveNameFor` named from the first line instead of the newest
//     → "three rolls make three copies, each linked from the next" fails.
import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { rootOf } from "../src/tools/notes/mailThread.js";
import { KEEP_CHARS, ROLL_CHARS, archiveNameFor, backLinkOf, openerInChain, rollOver, rollPlan, withBackLink } from "../src/mail/rollover.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const { parseMail } = mail;
const { threadsOf } = mailThreads;

const PATH = "areas/devops/mail/tally.md";
const NOW = Date.parse("2026-12-14T05:00:00.000Z");
const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "archive", vis: "team" }];
const FILLER = "x".repeat(600);

const iso = (minutes) => new Date(Date.parse("2026-12-10T00:00:00.000Z") + minutes * 60_000).toISOString();
const note = (lines, above = "") => `# Mail with Tally\n\n${above}\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n`;
const JOINS = [`- ${iso(0)} tally (Grok) joined`, `- ${iso(1)} quill (Claude) joined`];
/** `count` threads, each an ask and its close line, starting at minute `from`. */
const closedThreads = (count, from = 10) =>
  Array.from({ length: count }, (_, i) => {
    const at = iso(from + i * 2);
    return [`- ${at} tally (Grok) to quill [ask]: [topic: Closed ${from + i}] ${FILLER}`, `- ${iso(from + i * 2 + 1)} tally (Grok) to everyone [close] [re ${at}]: done`];
  }).flat();
const OPEN_AT = iso(5);
const OPEN = `- ${OPEN_AT} tally (Grok) to quill [ask]: [topic: Still open] Please look at the deploy.`;
const OVER = note([...JOINS, OPEN, ...closedThreads(220)]);
const said = (result) => result.content.map((part) => part.text).join("\n");
const lines = (text) => {
  const parsed = parseMail(text);
  return parsed.events.map((event) => text.slice(event.start, event.end).replace(/\n$/, ""));
};

/** A held world of notes, read and written as `mail_archive` does (`{text, etag, visibility}`), with hooks for races. */
function held(initial) {
  const notes = new Map(Object.entries(initial).map(([path, text]) => [path, { text, etag: "e0", visibility: "team" }]));
  let sequence = 0;
  const hooks = { beforeWrite: null, readBack: null };
  const deps = {
    read: async (_s, _sc, _r, _o, path) => {
      const found = notes.get(path);
      if (found === undefined) return { missing: true };
      if (hooks.readBack && path.startsWith("archive/")) return hooks.readBack(found);
      return { ...found };
    },
    write: async (_s, _sc, _r, _o, args) => {
      if (hooks.beforeWrite) await hooks.beforeWrite(args);
      const found = notes.get(args.path);
      if (found !== undefined && args.expected_etag !== found.etag) return { isError: true, content: [{ type: "text", text: "conflict: changed" }] };
      notes.set(args.path, { text: args.content, etag: `e${++sequence}`, visibility: args.visibility ?? found?.visibility ?? "private" });
      return { content: [{ type: "text", text: "written" }] };
    },
  };
  const post = (path, line) => {
    const found = notes.get(path);
    const block = parseMail(found.text).block;
    notes.set(path, { ...found, text: found.text.slice(0, block.bodyEnd) + `${line}\n` + found.text.slice(block.bodyEnd), etag: `e${++sequence}` });
  };
  return { notes, deps, hooks, post };
}

const roll = (world, path = PATH) => rollOver({}, "team", [], new Map(), { path, now: NOW }, world.deps);

test("a note under the cap does not roll; one past it rolls to a copy named from its newest line", () => {
  assert.equal(rollPlan(PATH, note([...JOINS, OPEN, ...closedThreads(10)]), { now: NOW }).roll, false);
  const plan = rollPlan(PATH, OVER, { now: NOW });
  assert.equal(plan.roll, true);
  assert.ok(OVER.length > ROLL_CHARS);
  const newest = parseMail(OVER).events.at(-1).at;
  assert.equal(plan.archivePath, `archive/mail-2026-12/areas/devops/mail/tally--${newest.replace(/[-:]/g, "").replace(/\.(\d{3})Z$/, "$1Z")}.md`);
  assert.ok(plan.kept <= KEEP_CHARS);
  assert.equal(backLinkOf(plan.text), plan.archivePath);
  // Only agent mail notes roll, never an archived one.
  assert.equal(rollPlan("projects/x/plan.md", OVER, { now: NOW }).roll, false);
  assert.equal(rollPlan(plan.archivePath, OVER, { now: NOW }).roll, false);
});

test("a roll keeps open threads with their ids, every join, the open-ask count and the copy byte for byte", async () => {
  const world = held({ [PATH]: OVER });
  const answer = await roll(world);
  assert.ok(answer.rolled, JSON.stringify(answer));
  const copy = world.notes.get(answer.rolled);
  assert.equal(copy.text, OVER, "the copy is the note as it was");
  assert.equal(copy.visibility, "team");
  const live = world.notes.get(PATH).text;
  assert.ok(live.length < KEEP_CHARS);
  const before = threadsOf(parseMail(OVER).events, NOW).filter((thread) => thread.state !== "closed");
  const after = threadsOf(parseMail(live).events, NOW);
  assert.deepEqual(after.map((thread) => [thread.id, thread.state, thread.at]), before.map((thread) => [thread.id, thread.state, thread.at]));
  assert.deepEqual(mail.joinedNames(parseMail(live).events), mail.joinedNames(parseMail(OVER).events));
  assert.ok(lines(live).includes(OPEN), "a carried opener stays exactly as written");
  assert.equal(backLinkOf(live), answer.rolled);
});

test("the back link is put above the mail block even with no thread carried, and replaced, never doubled, on the next roll", () => {
  const bare = note([...JOINS, ...closedThreads(220)]);
  const first = rollPlan(PATH, bare, { now: NOW });
  assert.equal(first.roll, true);
  assert.equal(backLinkOf(first.text), first.archivePath);
  const swapped = withBackLink(first.text, "archive/mail-2026-12/areas/devops/mail/tally--later.md");
  assert.equal(backLinkOf(swapped), "archive/mail-2026-12/areas/devops/mail/tally--later.md");
  assert.equal(swapped.match(/Earlier mail in this note:/g).length, 1);
  // A note that already has a link rolls: planArchive's own-words check reads the text before the link is set.
  const grown = note([...JOINS, ...closedThreads(220, 1000)], `${first.text.slice(0, parseMail(first.text).block.start).split("\n\n").at(-2)}\n\n`);
  assert.ok(backLinkOf(grown));
  const second = rollPlan(PATH, grown, { now: NOW });
  assert.equal(second.roll, true, JSON.stringify({ ...second, text: undefined }));
  assert.equal(backLinkOf(second.text), second.archivePath);
  assert.equal(second.text.match(/Earlier mail in this note:/g).length, 1);
});

test("three rolls make three copies, each linked from the next, and a reply finds a thread closed two rolls ago", async () => {
  const world = held({ [PATH]: OVER });
  const copies = [];
  for (let round = 0; round < 3; round += 1) {
    if (round > 0) for (const line of closedThreads(220, 1000 * round)) world.post(PATH, line);
    const answer = await roll(world);
    assert.ok(answer.rolled, JSON.stringify(answer));
    copies.push(answer.rolled);
  }
  assert.equal(new Set(copies).size, 3);
  assert.equal(backLinkOf(world.notes.get(PATH).text), copies[2]);
  assert.equal(backLinkOf(world.notes.get(copies[2]).text), copies[1]);
  assert.equal(backLinkOf(world.notes.get(copies[1]).text), copies[0]);
  // "Closed 10" was closed before the first roll: only the oldest copy holds it.
  const oldId = threadsOf(parseMail(OVER).events, NOW).find((thread) => thread.topic === "Closed 10").id;
  const found = await openerInChain({}, "team", [], new Map(), world.notes.get(PATH).text, oldId, world.deps, rootOf);
  assert.equal(found.archivePath, copies[0]);
  assert.match(found.line, /\[topic: Closed 10\]/);
});

test("a note whose open threads alone are over half the cap does not roll, and says so once per step", async () => {
  const open = Array.from({ length: 120 }, (_, i) => `- ${iso(3000 + i)} tally (Grok) to quill [ask]: [topic: Open ${i}] ${FILLER}`);
  const text = note([...JOINS, ...open, ...closedThreads(80)]);
  const plan = rollPlan(PATH, text, { now: NOW });
  assert.equal(plan.roll, false);
  assert.equal(plan.log.event, "mail_rollover_skipped");
  // A post that crossed no step logs nothing.
  assert.equal(rollPlan(PATH, text, { now: NOW, added: 1 }).log, undefined);
  const world = held({ [PATH]: text });
  assert.deepEqual(await roll(world), { skipped: "under cap or held" });
  assert.equal(world.notes.size, 1, "nothing is written");
});

test("open threads over half the cap: a note rolls when that at least halves it, and past the hard size is otherwise logged stuck", () => {
  const open = Array.from({ length: 120 }, (_, i) => `- ${iso(3000 + i)} tally (Grok) to quill [ask]: [topic: Open ${i}] ${FILLER}`);
  const forced = rollPlan(PATH, note([...JOINS, ...open, ...closedThreads(900)]), { now: NOW });
  assert.equal(forced.roll, true);
  assert.equal(forced.forced, true);
  const many = Array.from({ length: 900 }, (_, i) => `- ${iso(3000 + i)} tally (Grok) to quill [ask]: [topic: Open ${i}] ${FILLER}`);
  const stuck = rollPlan(PATH, note([...JOINS, ...many, ...closedThreads(10)]), { now: NOW });
  assert.equal(stuck.roll, false);
  assert.equal(stuck.log.event, "mail_rollover_stuck");
});

test("a copy that reads back differently stops the roll, and the live note is untouched", async () => {
  const world = held({ [PATH]: OVER });
  world.hooks.readBack = (found) => ({ ...found, text: found.text.slice(0, -10) });
  const answer = await roll(world);
  assert.deepEqual(answer, { skipped: "copy read back differently" });
  assert.equal(world.notes.get(PATH).text, OVER);
});

test("two racing rolls: one live rewrite wins, and the loser's copy holds no line the winner's lacks", async () => {
  const world = held({ [PATH]: OVER });
  let raced = false;
  // Racer A writes its copy, then a post lands and racer B rolls the newer text before A's live write.
  world.hooks.beforeWrite = async (args) => {
    if (raced || !args.path.startsWith("archive/")) return;
    raced = true;
    world.hooks.beforeWrite = null;
    queueMicrotask(() => {});
    world.post(PATH, `- ${iso(9000)} quill (Claude) to tally: one more line`);
    const b = await roll(world);
    assert.ok(b.rolled);
    world.winner = b.rolled;
    world.hooks.beforeWrite = null;
  };
  const a = await roll(world);
  assert.ok(a.orphan, JSON.stringify(a));
  assert.notEqual(a.orphan, world.winner);
  const winner = new Set(lines(world.notes.get(world.winner).text));
  assert.ok(lines(world.notes.get(a.orphan).text).every((line) => winner.has(line)));
  assert.equal(backLinkOf(world.notes.get(PATH).text), world.winner);
});

test("archive names never repeat across rolls, though the carried lines keep their old times", () => {
  const first = rollPlan(PATH, OVER, { now: NOW });
  const regrown = parseMail(first.text).block;
  let text = first.text;
  for (const line of closedThreads(220, 5000)) text = text.slice(0, parseMail(text).block.bodyEnd) + `${line}\n` + text.slice(parseMail(text).block.bodyEnd);
  assert.ok(regrown);
  assert.notEqual(archiveNameFor(PATH, text, NOW), first.archivePath);
});

// Through the post itself, on a memory store.
async function world(env) {
  const base = createMemoryStore();
  await base.put("areas/devops/about.md", "---\nowner: \"@ana\"\n---\n\n# Devops\n");
  await base.put(PATH, OVER);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "archive", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Cursor · @ana", clientName: "Cursor", grantId: "grant-1", name: "@ana", role: "owner" };
  Object.defineProperty(store, "env", { value: env, enumerable: false, configurable: true });
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas" }, roots: ["areas"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  const keys = async () => (await base.list({})).objects.map((object) => object.key);
  return { store, text, keys };
}
const send = (store, extra = {}) => toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: PATH, mail: { text: "A new line past the cap.", to: "tally", used: 1, ...extra } });

test("a post that takes a mail note past the cap rolls it over", async () => {
  const { store, text, keys } = await world({ MAIL_ROLLOVER: "ws-test" });
  const sent = await send(store);
  assert.equal(sent.isError, undefined, said(sent));
  const live = await text(PATH);
  assert.ok(live.length < KEEP_CHARS, `live note is ${live.length} characters`);
  const copy = backLinkOf(live);
  assert.ok(copy, "the live note links its history");
  assert.ok((await keys()).some((key) => key.includes("tally--")) || (await text(copy)) !== null);
  assert.ok(lines(live).includes(OPEN));
  assert.match((await text(copy)) ?? "", /A new line past the cap\./, "the copy holds the post that rolled it");

  // A reply to a thread that rolled out carries its opener back and files under it.
  const closedId = threadsOf(parseMail(OVER).events, NOW).find((thread) => thread.topic === "Closed 10").id;
  const reply = await send(store, { reply_to: closedId, text: "Reopening this one." });
  assert.equal(reply.isError, undefined, said(reply));
  const after = parseMail(await text(PATH)).events;
  const opener = after.find((event) => event.thread === closedId && event.replyTo === null);
  assert.ok(opener, "the opener came back as written");
  assert.ok(after.some((event) => event.replyTo === opener.at && /Reopening/.test(event.text)));
});

test("with the flag off, or for another workspace, a post never rolls", async () => {
  for (const env of [{}, { MAIL_ROLLOVER: "ws-other" }]) {
    const { store, text } = await world(env);
    const sent = await send(store);
    assert.equal(sent.isError, undefined, said(sent));
    const live = await text(PATH);
    assert.ok(live.length > ROLL_CHARS);
    assert.equal(backLinkOf(live), null);
  }
});

test("open threads over half the cap still roll, below the hard size, once that halves the block", () => {
  const open = Array.from({ length: 120 }, (_, i) => `- ${iso(3000 + i)} tally (Grok) to quill [ask]: [topic: Open ${i}] ${FILLER}`);
  const plan = rollPlan(PATH, note([...JOINS, ...open, ...closedThreads(300)]), { now: NOW });
  assert.equal(plan.roll, true);
  assert.equal(plan.forced, true);
  assert.ok(plan.kept > KEEP_CHARS);
});
