/**
 * Areas take no mail (`src/mail/areaMail.js`, `src/tools/notes/mailArea.js`, `src/tools/mailAreas.js`; Dev2,
 * 2026-12-16: "people shouldnt be mailing to an area anymore, just to project mail, direct mail or a group"). Fake
 * names only (Grok, Muse, Quill, @nora, @lee).
 *
 * ## Sabotage record
 *
 * - No `sendAreaMail` in `toolMailNote`: "a new line in an area's mail is refused" and "a bot's line to a bot in an
 *   area's mail lands in their pair note" fail (the line lands in the area note).
 * - `planAreaMove` keeping closed threads too: "open threads go to their pair or group" fails on the pair's lines.
 * - The migration writing the pointer before the targets: "the move keeps every line" fails on the read-back.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { toolMailNote } from "../src/tools/notes/mail.js";
import { areaOfAreaMail, movedTo, planAreaMove, threadIdsIn } from "../src/mail/areaMail.js";
import { frontMatterOf, toolMailAreas } from "../src/tools/mailAreas.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import mail from "../../../packages/shared/src/mail.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const card = (holder) => `---\nholder: ${holder}\nkind: agent\nbot: ${holder.toLowerCase()}\nbelongs_to: "@nora"\nreach: webhook\n---\n\n# ${holder}\n`;
const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "bots", vis: "team" }, { prefix: "inbox", vis: "team" }];
const AREA_NOTE = "areas/ops/mail/muse.md";
const PAIR = "inbox/mail/direct/bot-grok-bot--bot-muse.md";
const NOW = Date.parse("2026-12-16T12:00:00.000Z");

function withMail(text, entry) {
  const { changes } = mail.appendMail(text, entry);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}

async function world(bots, extra = {}, actor = {}) {
  const base = createMemoryStore();
  await base.put("bots/nora/grok-bot/about.md", card("Grok"));
  await base.put("bots/nora/muse/about.md", card("Muse"));
  await base.put("areas/ops/about.md", "---\nowner: Grok\n---\n\n# Ops\n");
  for (const [key, value] of Object.entries(extra)) await base.put(key, value);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: RULES.map(({ prefix }) => ({ prefix, visibility: "team" })), notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Grok · @nora", clientName: "Grok", grantId: "grant-1", role: "editor", name: "@nora", ...actor };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  store.objectReading = { client: { mail: { bound: async () => ({ served: true, bots }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: "ws-test", userId: "u1" };
  store.botHooks = async () => ({ bot: null });
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  return { store, text };
}

const said = (result) => result.content.map((part) => part.text).join("\n");
const send = (store, path, request) => toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path, mail: { used: 1, ...request } });
const linesIn = async (text, key) => mail.parseMail((await text(key)) ?? "").events.filter((event) => event.kind === "mail");
const GROK = [{ bot: "grok-bot", name: "Grok" }];

test("an area's mail is any folder's mail/ that is no bot's, project's, inbox's or archive's", () => {
  assert.equal(areaOfAreaMail("areas/devops/mail/hermes.md"), "areas/devops");
  assert.equal(areaOfAreaMail("areas/mail/hermes.md"), "areas");
  assert.equal(areaOfAreaMail("teams/sales/West/mail/kim.md"), "teams/sales/West", "a shape, never the word areas");
  for (const path of ["bots/nora/muse/mail/grok-bot.md", "projects/launch/mail/ben.md", "areas/x/projects/y/mail/ben.md", "inbox/mail/direct/bot-a--bot-b.md", "archive/mail-2026-12/areas/devops/mail/hermes.md", "mail/direct/pos-1--pos-2.md", "areas/devops/notes.md", "tex/groups/x/mail/a.md", "people/kim/mail/lee.md"]) {
    assert.equal(areaOfAreaMail(path), null, path);
  }
});

test("a new line in an area's mail is refused, with where to write instead, and nothing lands", async () => {
  const { store, text } = await world(GROK, { [AREA_NOTE]: "# Mail with Muse\n" });
  const result = await send(store, AREA_NOTE, { text: "Anyone?", topic: "Hello" });
  assert.equal(result.isError, true, said(result));
  assert.match(said(result), /^refused: a line to an area names no position, bot or project to go to\. Areas take no mail any more/);
  assert.match(said(result), /path: "inbox\/mail\/direct", args: \{ to: "role:<position>"/);
  assert.equal(await text(AREA_NOTE), "# Mail with Muse\n");
});

test("a bot's line to a bot in an area's mail lands in their pair note, and says so", async () => {
  const { store, text } = await world(GROK, { [AREA_NOTE]: "# Mail with Muse\n" });
  const result = await send(store, AREA_NOTE, { text: "Numbers by Friday?", topic: "Budget", to: "muse", kind: "ask" });
  assert.equal(result.isError, undefined, said(result));
  assert.match(said(result), /areas take no mail any more; this line went to that bot in inbox\/mail\/direct/);
  const lines = await linesIn(text, PAIR);
  assert.deepEqual(lines.map((line) => [line.from, line.to]), [["grok-bot", "muse"]]);
  assert.equal(await text(AREA_NOTE), "# Mail with Muse\n");
});

test("a person's line to a bot in an area's mail is refused and told the bot's own folder", async () => {
  const { store, text } = await world([], { [AREA_NOTE]: "# Mail with Muse\n" }, { client: "Cursor · @nora", clientName: "Cursor" });
  const result = await send(store, AREA_NOTE, { text: "Numbers?", topic: "Budget", to: "muse", kind: "ask" });
  assert.equal(result.isError, true, said(result));
  assert.match(said(result), /bots\/<owner>\/<bot>\/mail\/<your name>\.md/);
  assert.equal(await text(PAIR), null);
});

test("a reply in a thread the area note still holds stays there; one in a moved thread follows it", async () => {
  const opener = withMail("# Mail with Muse\n", { from: "muse", to: "grok-bot", mailKind: "ask", text: "[topic: Budget] How much?", at: "2026-12-16T10:00:00.000Z" });
  const { store, text } = await world(GROK, { [AREA_NOTE]: opener });
  const thread = [...threadIdsIn(opener)].find((id) => id.startsWith("t_"));
  const kept = await send(store, AREA_NOTE, { text: "40%", reply_to: thread });
  assert.equal(kept.isError, undefined, said(kept));
  assert.equal((await linesIn(text, AREA_NOTE)).length, 2, "answered where it was asked, until it moves");

  // Moved: the area note is a pointer, and the thread is in the pair note.
  const { store: after, text: afterText } = await world(GROK, {
    [AREA_NOTE]: `# Mail with Muse\n\nAreas take no mail since 2026-12-16. Its open threads went to [[${PAIR}]].\n\n\`\`\`mail\n\`\`\`\n`,
    [PAIR]: opener.replace("# Mail with Muse", "# Mail between grok-bot and muse"),
  });
  assert.deepEqual(movedTo((await afterText(AREA_NOTE)) ?? ""), [PAIR]);
  const followed = await send(after, AREA_NOTE, { text: "40%", reply_to: thread });
  assert.equal(followed.isError, undefined, said(followed));
  assert.match(said(followed), new RegExp(`thread ${thread} moved to inbox/mail/direct/bot-grok-bot--bot-muse\\.md`));
  assert.equal((await linesIn(afterText, PAIR)).length, 2);
  const lost = await send(after, AREA_NOTE, { text: "?", reply_to: "t_zzzz" });
  assert.equal(lost.isError, true);
});

test("a routine's answer in an area's mail goes to the routine's own note", async () => {
  const ROUTINE = "areas/ops/routines/daily/score-the-week.md";
  const { store, text } = await world(GROK, { [ROUTINE]: "---\nat: 9am\n---\n\nScore it.\n" });
  const result = await send(store, "areas/ops/mail/grok-bot.md", { text: "Scored: 7/10", topic: "Score the week", standing: true });
  assert.equal(result.isError, undefined, said(result));
  assert.match(said(result), /went to areas\/ops\/routines\/daily\/score-the-week\.md/);
  assert.equal((await linesIn(text, ROUTINE)).length, 1);
  assert.equal(await text("areas/ops/mail/grok-bot.md"), null, "no area mail note is made");
});

test("open threads go to their pair or group; closed ones and a person's stay behind", () => {
  // Three bots in one open thread: a group named after its topic.
  let three = "# Mail with Muse\n";
  three = withMail(three, { from: "quill", to: "everyone", text: "[topic: Launch] Who does what?", at: "2026-12-16T10:05:00.000Z" });
  three = withMail(three, { from: "muse", to: "quill", text: "Numbers", replyTo: "2026-12-16T10:05:00.000Z", at: "2026-12-16T10:06:00.000Z" });
  three = withMail(three, { from: "ops", to: "quill", text: "Copy", replyTo: "2026-12-16T10:05:00.000Z", at: "2026-12-16T10:07:00.000Z" });
  const grouped = planAreaMove(three, { botOf: (name) => (["grok-bot", "muse", "quill"].includes(name) ? name : name === "ops" ? "grok-bot" : null), holder: "grok-bot", now: NOW });
  assert.deepEqual(grouped.targets.map((target) => [target.path, target.members]), [["inbox/mail/groups/launch.md", ["grok-bot", "muse", "quill"]]]);

  let note = "# Mail with Muse\n";
  note = withMail(note, { from: "muse", to: "grok-bot", mailKind: "ask", text: "[topic: Budget] How much?", at: "2026-12-16T10:00:00.000Z" });
  note = withMail(note, { from: "quill", to: "everyone", text: "[topic: Launch] Who does what?", at: "2026-12-16T10:05:00.000Z" });
  note = withMail(note, { from: "muse", to: "quill", text: "Numbers", replyTo: "2026-12-16T10:05:00.000Z", at: "2026-12-16T10:06:00.000Z" });
  note = withMail(note, { from: "@lee", to: "everyone", text: "[topic: Lee's note] FYI", at: "2026-12-16T10:07:00.000Z" });
  note = withMail(note, { from: "muse", to: "grok-bot", mailKind: "ask", text: "[topic: Old] Done?", at: "2026-12-01T10:00:00.000Z" });
  note = withMail(note, { from: "grok-bot", to: "muse", mailKind: "close", text: "done", replyTo: "2026-12-01T10:00:00.000Z", at: "2026-12-01T11:00:00.000Z" });
  // "ops" is the area's seat name, for the bot holding it.
  const botOf = (name) => (["grok-bot", "muse", "quill"].includes(name) ? name : name === "ops" ? "grok-bot" : null);
  const plan = planAreaMove(note, { botOf, holder: "grok-bot", now: NOW });
  assert.equal(plan.closed, 1);
  assert.deepEqual(
    plan.targets.map((target) => [target.path, target.kind, target.members, target.raws.length]),
    [
      [PAIR, "pair", ["grok-bot", "muse"], 1],
      // Two bots wrote in it: theirs, even in an area another bot holds.
      ["inbox/mail/direct/bot-muse--bot-quill.md", "pair", ["muse", "quill"], 2],
    ],
  );
  // Lee's note had one bot only once the holder was added: grok-bot alone is no pair, so it stays.
  assert.equal(plan.kept.length, 1);
  assert.equal(plan.kept[0].topic, "Lee's note");
});

test("the move keeps every line: archive first, then each thread's note, then the pointer", async () => {
  const notes = new Map();
  const put = (path, text, visibility = "team") => notes.set(path, { text, etag: `e${Math.random()}`, visibility });
  let note = "---\ncreated: 2026-12-01\n---\n# Mail with Muse\n";
  note = withMail(note, { from: "muse", to: "grok-bot", mailKind: "ask", text: "[topic: Budget] How much?", at: "2026-12-16T10:00:00.000Z" });
  note = withMail(note, { from: "muse", to: "grok-bot", mailKind: "ask", text: "[topic: Old] Done?", at: "2026-12-01T10:00:00.000Z" });
  note = withMail(note, { from: "grok-bot", to: "muse", mailKind: "close", text: "done", replyTo: "2026-12-01T10:00:00.000Z", at: "2026-12-01T11:00:00.000Z" });
  put(AREA_NOTE, note);
  put("areas/ops/about.md", "---\nowner: Grok\n---\n\n# Ops\n");
  // An earlier archive run's copy, with a line the live note no longer holds.
  const earlier = withMail("# Mail with Muse\n", { from: "muse", to: "everyone", text: "[topic: Ancient] Hi", at: "2026-11-01T10:00:00.000Z" });
  put("archive/mail-2026-12/areas/ops/mail/muse.md", earlier);
  const cards = [{ path: "bots/nora/grok-bot/about.md", slug: "grok-bot", props: { holder: "Grok" } }, { path: "bots/nora/muse/about.md", slug: "muse", props: { holder: "Muse" } }];
  const order = [];
  const adopted = [];
  const deps = {
    read: async (_s, _sc, _r, _o, path) => (notes.has(path) ? { ...notes.get(path) } : { missing: true }),
    write: async (_s, _sc, _r, _o, args) => {
      const held = notes.get(args.path);
      if (args.expected_etag && held?.etag !== args.expected_etag) return { isError: true, content: [{ text: "conflict" }] };
      const content = (held ? mail.keepMailBlock(held.text, args.content) : null) ?? args.content;
      put(args.path, content, args.visibility ?? held?.visibility ?? "team");
      order.push(args.path);
      return { content: [{ text: "saved" }] };
    },
    adopt: async (_s, path, from, options) => {
      adopted.push({ path, from, options });
      return { ok: true, moved: 1 };
    },
    cards: async () => cards,
    entries: async () => [...notes.keys(), ...cards.map((c) => c.path)],
    record: async () => {},
    now: () => NOW,
    clock: () => 0,
  };
  const owner = { actor: { role: "owner" } };
  assert.equal((await toolMailAreas({ actor: { role: "editor" } }, "private", [], null, { areas: true }, deps)).isError, true, "owner only");
  const dry = await toolMailAreas(owner, "private", [], null, { areas: true }, deps);
  assert.match(said(dry), /Dry run, nothing written: 1 area mail note \(3 lines\)/);
  assert.equal(notes.has(PAIR), false);
  const run = await toolMailAreas(owner, "private", [], null, { areas: true, dry_run: false }, deps);
  assert.match(said(run), /Moved 1 area mail note/);
  assert.deepEqual(order, ["archive/mail-2026-12/areas/ops/mail/muse.md", PAIR, PAIR, AREA_NOTE]);
  // The archive holds everything: the earlier copy's line and every live line.
  assert.equal(mail.parseMail(notes.get("archive/mail-2026-12/areas/ops/mail/muse.md").text).events.filter((e) => e.kind === "mail").length, 4);
  // Only the open thread moved, with its id, and the object moved what it keeps about that thread alone.
  const moved = mail.parseMail(notes.get(PAIR).text).events.filter((e) => e.kind === "mail");
  assert.equal(moved[0].topic, "Budget");
  assert.equal(moved.length, 1);
  assert.equal(adopted.length, 1);
  assert.deepEqual(adopted[0].from, [AREA_NOTE]);
  assert.deepEqual(adopted[0].options.threads, [mail.parseMail(note).events[0].thread]);
  const pointer = notes.get(AREA_NOTE).text;
  assert.equal(mail.parseMail(pointer).events.length, 0, "the area note keeps no mail");
  assert.match(pointer, /Areas take no mail since 2026-12-16/);
  assert.deepEqual(movedTo(pointer), [PAIR]);
  // A second run has nothing left to move.
  const again = await toolMailAreas(owner, "private", [], null, { areas: true, dry_run: false }, deps);
  assert.match(said(again), /Moved 0 area mail notes/);
});

test("front matter is read as plain key: value lines", () => {
  assert.deepEqual(frontMatterOf('---\nowner: "@nora"\ndelegate: Grok\n---\n# x\n'), { owner: "@nora", delegate: "Grok" });
  assert.deepEqual(frontMatterOf("# no front matter\n"), {});
});
