/**
 * Read-only mail, a memo (`packages/shared/src/memoMail.cjs`, `src/mail/memo.js`; Dev, 2026-11-30: "can you make some
 * threads read only? where only the area owner or the delegate can post"). A mail note with `read_only: true` takes new
 * lines only from its area's owner and delegate; everyone else, people and bots, reads it and is refused with words
 * naming who can post. Only they turn it on or off.
 *
 * ## Sabotage record
 *
 * Dropping the gate from `toolWriteNote` failed "someone else's line is refused…" and "only the owner or delegate turns
 * a memo off…". Letting a bound bot post as its person failed "a bot posts as itself, never as its person".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { toolMailNote } from "../src/tools/notes/mail.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { memoGate } from "../src/mail/memo.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import mail from "../../../packages/shared/src/mail.cjs";
import memoMail from "../../../packages/shared/src/memoMail.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "bots", vis: "team" }, { prefix: "projects", vis: "team" }];
const AREA = '---\nowner: "@wren"\ndelegate: billy\n---\n\n# Product\n';
const MEMO = "areas/product/mail/launch-memo.md";
const MEMO_TEXT =
  "---\nread_only: true\n---\n\n# Launch memo\n\n```mail\n- 2026-11-30T10:00:00.000Z billy (Billy · @wren) to everyone: We launch Monday.\n```\n";
const OPEN = "areas/product/mail/kim.md";
const LOOSE = "projects/loose/notes.md";

async function world({ bot = null, botName = null, ...actor } = {}) {
  const base = createMemoryStore();
  await base.put("areas/product/about.md", AREA);
  await base.put(MEMO, MEMO_TEXT);
  await base.put(OPEN, "# Mail with Kim\n");
  await base.put(LOOSE, "# Loose\n");
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: {
      etag: "rows-v1",
      accessVersion: 1,
      folders: RULES.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })),
      notes: [],
    },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Claude", clientName: "Claude", grantId: "grant-1", role: "editor", ...actor };
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  store.treeEntries = async () => (await base.list({})).objects;
  const held = new Map(bot ? [["grant-1", [{ bot, name: botName ?? bot }]]] : []);
  store.objectReading = {
    client: { mail: { bound: async ({ grantId }) => ({ served: true, bots: held.get(grantId) ?? [] }), bind: async () => ({ served: true, ok: true }) } },
    home: "object",
    behind: false,
    scope: "team",
    names: [],
    workspaceId: "ws-test",
    userId: "u1",
  };
  store.botHooks = async () => ({ bot: null });
  store.defer = () => {};
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  return { store, text };
}

const said = (result) => result.content.map((part) => part.text).join("\n");
const send = (store, path, words, extra = {}) =>
  toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path, mail: { ...(extra.reply_to || extra.replyTo ? {} : { topic: "Memo" }), text: words, used: 0, ...extra } });
const setMemo = (store, path, on) => toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path, mail: { read_only: on } });
const lines = async (text, key) => mail.parseMail((await text(key)) ?? "").events.filter((event) => event.kind === "mail").map((event) => event.text.replace(/^\[topic: [^\]]*\] ?/, ""));

test("someone else's line in a memo is refused, naming who can post, and nothing lands", async () => {
  const { store, text } = await world({ name: "@kim" });
  const result = await send(store, MEMO, "Can we move it to Tuesday?");
  assert.equal(result.isError, true, said(result));
  assert.match(said(result), /read-only \(a memo\), so only @wren and billy can post here/);
  assert.deepEqual(await lines(text, MEMO), ["We launch Monday."]);
});

test("the area's owner posts in its memo", async () => {
  const { store, text } = await world({ name: "@wren" });
  const result = await send(store, MEMO, "Monday it is.");
  assert.equal(result.isError, undefined, said(result));
  assert.deepEqual(await lines(text, MEMO), ["We launch Monday.", "Monday it is."]);
});

test("the area's delegate, a bound bot, posts in its memo", async () => {
  const { store, text } = await world({ name: "@wren", bot: "billy", botName: "Billy" });
  const result = await send(store, MEMO, "Checklist is in the note.");
  assert.equal(result.isError, undefined, said(result));
  assert.deepEqual(await lines(text, MEMO), ["We launch Monday.", "Checklist is in the note."]);
});

test("a bot posts as itself, never as its person: the owner's other bot is refused", async () => {
  const { store, text } = await world({ name: "@wren", bot: "pablo", botName: "Pablo" });
  const result = await send(store, MEMO, "Posting the launch video.");
  assert.equal(result.isError, true, said(result));
  assert.match(said(result), /only @wren and billy can post here/);
  assert.deepEqual(await lines(text, MEMO), ["We launch Monday."]);
});

test("anyone may still join and read a memo's mail", async () => {
  const { store } = await world({ name: "@kim" });
  const stub = store;
  stub.mail = { workspaceId: "ws-test", join: async (path, name) => ({ mailbox: { mailboxId: "mb_kim", path, name } }) };
  const joined = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: MEMO, mail: { join: "kim" } });
  assert.equal(joined.isError, undefined, said(joined));
});

test("only the owner or delegate turns a memo on or off, by mail { read_only } or by a hand edit", async () => {
  const kim = await world({ name: "@kim" });
  const refusedOn = await setMemo(kim.store, OPEN, true);
  assert.equal(refusedOn.isError, true, said(refusedOn));
  assert.match(said(refusedOn), /only @wren and billy can make this mail read-only or open it again/);
  const refusedOff = await setMemo(kim.store, MEMO, false);
  assert.equal(refusedOff.isError, true, said(refusedOff));
  // A whole-note save that drops the flag is the same change, and refused the same way.
  const handEdit = await toolWriteNote(kim.store, "team", RULES, new PrivacyOverrides(), { path: MEMO, content: MEMO_TEXT.replace("read_only: true\n", "") });
  assert.equal(handEdit.isError, true, said(handEdit));
  assert.match(said(handEdit), /can make this mail read-only or open it again/);
  assert.match(await kim.text(MEMO), /read_only: true/);
  // Editing the memo's words, flag kept, is any editor's as before.
  const words = await toolWriteNote(kim.store, "team", RULES, new PrivacyOverrides(), { path: MEMO, content: MEMO_TEXT.replace("# Launch memo", "# Launch memo (v2)") });
  assert.equal(words.isError, undefined, said(words));

  const billy = await world({ name: "@wren", bot: "billy", botName: "Billy" });
  const on = await setMemo(billy.store, OPEN, true);
  assert.equal(on.isError, undefined, said(on));
  assert.match(said(on), /read-only now; only @wren and billy can post/);
  assert.match(await billy.text(OPEN), /^---\nread_only: true\n---\n/);
  const off = await setMemo(billy.store, MEMO, false);
  assert.equal(off.isError, undefined, said(off));
  assert.doesNotMatch(await billy.text(MEMO), /read_only/);
});

// Since areas take no mail (2026-12-16), an area's note that is no memo takes answers in its threads, never new ones.
test("a memo opened again takes anyone's answer in its thread", async () => {
  const { store, text } = await world({ name: "@wren" });
  assert.equal((await setMemo(store, MEMO, false)).isError, undefined);
  store.actor = { ...store.actor, name: "@kim" };
  const thread = mail.parseMail((await text(MEMO)) ?? "").events.find((event) => event.kind === "mail").thread;
  const result = await send(store, MEMO, "Thanks!", { reply_to: thread });
  assert.equal(result.isError, undefined, said(result));
  assert.deepEqual(await lines(text, MEMO), ["We launch Monday.", "Thanks!"]);
});

test("a note in no area can't be made a memo: nobody is named to post", async () => {
  const { store } = await world({ name: "@wren" });
  const result = await setMemo(store, LOOSE, true);
  assert.equal(result.isError, true, said(result));
  assert.match(said(result), /no about\.md above this note names one/);
});

test("memoGate asks nothing of an ordinary save", async () => {
  let reads = 0;
  const store = { get: async () => { reads += 1; return null; } };
  assert.equal(await memoGate(store, { path: OPEN, stored: "# a\n", next: "# b\n", who: async () => { throw new Error("not asked"); } }), null);
  assert.equal(reads, 0);
});

test("the pure rules: flag, added lines, posters and who they are", () => {
  const { isReadOnly, addedMail, areaAboutPaths, postersOf, mayPost, memoRefusal } = memoMail;
  assert.equal(isReadOnly(MEMO_TEXT), true);
  assert.equal(isReadOnly("---\nread_only: 'yes'\n---\n"), true);
  assert.equal(isReadOnly("---\nread_only: false\n---\n"), false);
  assert.equal(isReadOnly("read_only: true\n"), false, "only front matter counts");
  const next = mail.appendMail(MEMO_TEXT, { at: "2026-11-30T11:00:00.000Z", from: "@kim", kind: "mail", to: "everyone", text: "hi" });
  let withLine = MEMO_TEXT;
  for (const change of [...next.changes].sort((a, b) => b.from - a.from)) withLine = withLine.slice(0, change.from) + change.insert + withLine.slice(change.to);
  assert.deepEqual(addedMail(MEMO_TEXT, withLine).map((event) => event.text), ["hi"]);
  assert.deepEqual(addedMail(withLine, MEMO_TEXT), [], "a dropped line is not a post");
  assert.deepEqual(areaAboutPaths("areas/product/Tex/mail/x.md"), ["areas/product/Tex/about.md", "areas/product/about.md", "areas/about.md"]);
  assert.deepEqual(postersOf({ owner: "@wren", delegate: "billy" }), ["@wren", "billy"]);
  assert.deepEqual(postersOf({ owner: "Architect" }), ["Architect"]);
  assert.deepEqual(postersOf({ owner: "@nora", helper: "Grok Bot" }), ["@nora", "Grok Bot"]);
  assert.deepEqual(postersOf({ bot: "grok", holder: "Tex Quality · Tex reply quality" }), ["Tex Quality"]);
  assert.equal(postersOf({ title: "x" }), null);
  assert.equal(mayPost(["@nora", "Grok Bot"], { bots: [{ bot: "grok-bot", name: "Grok Bot" }] }), true);
  assert.equal(mayPost(["@nora", "Grok Bot"], { person: "nora" }), true, "the control plane's bare handle");
  assert.equal(mayPost(["@nora", "Grok Bot"], { person: "@NORA" }), true);
  assert.equal(mayPost(["@nora"], { person: "@nora", bots: [{ bot: "workhorse" }] }), false);
  assert.equal(mayPost(null, { person: "@nora" }), false);
  assert.equal(memoRefusal({ stored: MEMO_TEXT, next: withLine, posters: ["@wren"], who: { person: "@wren" } }), null);
  assert.match(memoRefusal({ stored: MEMO_TEXT, next: withLine, posters: ["@wren"], who: { person: "@kim" } }), /only @wren can post here/);
});
