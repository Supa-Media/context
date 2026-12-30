/**
 * Mail between three or more bots in one named group note (`src/mail/botGroups.js`, `src/tools/notes/mailBotGroup.js`;
 * Dev2, 2026-12-16: "groups should just be created when there's three or more ... force the bots to name the group
 * before sending a first message").
 *
 * ## Sabotage record
 *
 * - No `sendBotGroupMail` in `toolMailNote`: "a bot starts a named group" fails (the folder is no note).
 * - No group branch in `botMail.js`: "a group's line reaches its other members" fails (nobody is told).
 * - `groupMembersOf` reading nothing: "a bot that is no member is refused" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { toolMailNote } from "../src/tools/notes/mail.js";
import { groupId, groupMembers, groupMembersOf, groupNoteText, groupSlug, isGroupNote } from "../src/mail/botGroups.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import mail from "../../../packages/shared/src/mail.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const noSqlite = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

const card = (holder) => `---\nholder: ${holder}\nkind: agent\nbot: ${holder.toLowerCase()}\nbelongs_to: "@nora"\nreach: webhook\n---\n\n# ${holder}\n`;
const RULES = [{ prefix: "bots", vis: "team" }, { prefix: "inbox", vis: "team" }];
const GROUP = "inbox/mail/groups/budget-plan.md";

async function world(bots) {
  const base = createMemoryStore();
  for (const [slug, holder] of [["grok-bot", "Grok"], ["muse", "Muse"], ["quill", "Quill"], ["wren", "Wren"]]) await base.put(`bots/nora/${slug}/about.md`, card(holder));
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }, { prefix: "inbox", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Grok · @nora", clientName: "Grok", grantId: "grant-1", role: "editor", name: "@nora" };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  store.objectReading = { client: { mail: { bound: async () => ({ served: true, bots }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: "ws-test", userId: "u1" };
  store.botHooks = async () => ({ bot: null });
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  const put = (key, value) => base.put(key, value);
  const as = (bot, name) => {
    const other = { ...store, actor: { ...store.actor, client: `${name} · @nora`, grantId: `grant-${bot}` }, objectReading: { ...store.objectReading, client: { mail: { bound: async () => ({ served: true, bots: [{ bot, name }] }) } } } };
    Object.setPrototypeOf(other, Object.getPrototypeOf(store));
    return other;
  };
  return { store, text, put, as };
}

const said = (result) => result.content.map((part) => part.text).join("\n");
const linesIn = async (text, key) => mail.parseMail((await text(key)) ?? "").events.filter((event) => event.kind === "mail");
const send = (store, args) => toolMailNote(store, "team", RULES, new PrivacyOverrides(), args);

test("names, members and the note's text", () => {
  assert.equal(groupSlug("CI fallback: while Actions is blocked!"), "ci-fallback-while-actions-is-blocked");
  assert.equal(groupSlug("  ***  "), null);
  assert.equal(isGroupNote("inbox/mail/groups/budget-plan.md"), true);
  assert.equal(isGroupNote("inbox/mail/groups/a/b.md"), false);
  assert.deepEqual(groupMembers(["Quill", "muse", "quill"]), ["muse", "quill"]);
  assert.deepEqual(groupMembers(["muse", "@Lee"]), ["@lee", "muse"], "a person is a member by their handle (Seyi, 2026-12-24)");
  assert.equal(groupMembers(["muse", "role:cto"]), null, "a role is no member");
  assert.match(groupId(), /^g-[0-9a-f]{8}$/);
  assert.equal(groupId("t_seed"), groupId("t_seed"), "a migrated thread's group id is stable");
  const text = groupNoteText({ id: "g-00000001", name: "Budget plan", members: ["grok-bot", "muse", "quill"] });
  assert.deepEqual(groupMembersOf(text), ["grok-bot", "muse", "quill"]);
  assert.deepEqual(groupMembersOf("---\nmembers:\n  - muse\n  - grok-bot\n  - quill\n---\n"), ["grok-bot", "muse", "quill"], "a block list reads too");
});

test("a bot starts a named group, and members write in it", async () => {
  const { store, text, as } = await world([{ bot: "grok-bot", name: "Grok" }]);
  const started = await send(store, { path: "inbox/mail/groups", mail: { group: "Budget plan", members: ["muse", "quill"], topic: "Budget", text: "Where are we?", used: 1 } });
  assert.equal(started.isError, undefined, said(started));
  assert.match(said(started), /started the group Budget plan \(grok-bot, muse, quill\) in inbox\/mail\/groups\/budget-plan\.md/);
  const note = await text(GROUP);
  assert.match(note, /^---\n(?:[\s\S]*\n)?group: g-[0-9a-f]{8}\n/m);
  assert.deepEqual(groupMembersOf(note), ["grok-bot", "muse", "quill"]);
  const opener = (await linesIn(text, GROUP))[0];
  assert.equal(opener.from, "grok-bot");
  assert.equal(opener.to, "everyone");
  // Muse answers Grok by name, in the group's note.
  const reply = await send(as("muse", "Muse"), { path: GROUP, mail: { text: "On track.", to: "grok-bot", reply_to: opener.thread, used: 1 } });
  assert.equal(reply.isError, undefined, said(reply));
  const lines = await linesIn(text, GROUP);
  assert.deepEqual(lines.map((line) => [line.from, line.to]), [["grok-bot", "everyone"], ["muse", "grok-bot"]]);
  assert.equal(lines[1].thread, opener.thread);
  // Starting the same group again writes in it.
  const again = await send(as("quill", "Quill"), { path: "inbox/mail/groups", mail: { group: "Budget plan", members: ["grok-bot", "muse"], topic: "Numbers", text: "Here too.", used: 0 } });
  assert.equal(again.isError, undefined, said(again));
  assert.equal((await linesIn(text, GROUP)).length, 3);
});

test("a group is named first, has three bots or more, and takes no stranger", async () => {
  const { store, as } = await world([{ bot: "grok-bot", name: "Grok" }]);
  const unnamed = await send(store, { path: "inbox/mail/groups", mail: { members: ["muse", "quill"], text: "hi", used: 0 } });
  assert.equal(unnamed.isError, true);
  assert.match(said(unnamed), /name the group before its first line/);
  const pair = await send(store, { path: "inbox/mail/groups", mail: { group: "Two of us", members: ["muse"], text: "hi", used: 0 } });
  assert.match(said(pair), /two in all is a pair/);
  const nobody = await send(store, { path: "inbox/mail/groups", mail: { group: "Ghosts", members: ["muse", "nobody-here"], text: "hi", used: 0 } });
  assert.match(said(nobody), /nobody-here is no bot/);
  const made = await send(store, { path: "inbox/mail/groups", mail: { group: "Budget plan", members: ["muse", "quill"], topic: "Hi", text: "hi", used: 0 } });
  assert.equal(made.isError, undefined, said(made));
  const stranger = await send(as("wren", "Wren"), { path: GROUP, mail: { text: "Me too?", used: 0 } });
  assert.equal(stranger.isError, true);
  assert.match(said(stranger), /you \(wren\) are not in this group \(grok-bot, muse, quill\)/);
  const taken = await send(as("wren", "Wren"), { path: "inbox/mail/groups", mail: { group: "Budget plan", members: ["muse", "quill"], text: "hi", used: 0 } });
  assert.match(said(taken), /already grok-bot, muse, quill/);
  const outside = await send(store, { path: GROUP, mail: { text: "hi", to: "wren", used: 0 } });
  assert.match(said(outside), /"wren" is not in this group/);
});

test("a group note takes tex as a recipient only once tex has joined its mail, and keeps other non-members out", async () => {
  const { store, text, put, as } = await world([{ bot: "grok-bot", name: "Grok" }]);
  const started = await send(store, { path: "inbox/mail/groups", mail: { group: "Budget plan", members: ["muse", "quill"], topic: "Budget", text: "Where are we?", used: 1 } });
  assert.equal(started.isError, undefined, said(started));
  // Before Tex joins, naming it is refused like any other non-member.
  const before = await send(store, { path: GROUP, mail: { text: "For Tex.", to: "tex", topic: "For Tex", used: 1 } });
  assert.equal(before.isError, true);
  assert.match(said(before), /"tex" is not in this group/);
  // Adding tex as a member is still refused: it is no bot with a card here and nobody in this workspace.
  const addTex = await send(store, { path: GROUP, mail: { add: ["tex"] } });
  assert.equal(addTex.isError, true);
  assert.match(said(addTex), /tex is no bot with a card here/);
  const joinedNote = withMail(await text(GROUP), { from: "tex", app: "Texts · @riverfixture", kind: "joined", at: "2026-12-24T15:01:46.710Z" });
  await put(GROUP, joinedNote);
  // Tex is not a member, but once it has joined the note's mail a line may go to it, as in any note.
  const joined = await send(store, { path: GROUP, mail: { text: "For Tex.", to: "tex", topic: "For Tex", used: 1 } });
  assert.equal(joined.isError, undefined, said(joined));
  const lines = await linesIn(text, GROUP);
  assert.deepEqual([lines.at(-1).from, lines.at(-1).to], ["grok-bot", "tex"]);
  // Another non-member bot is still refused, joined to the note or not.
  const other = await send(store, { path: GROUP, mail: { text: "For Wren.", to: "wren", topic: "For Wren", used: 1 } });
  assert.equal(other.isError, true);
  assert.match(said(other), /"wren" is not in this group/);
  // A member send still works.
  const member = await send(as("muse", "Muse"), { path: GROUP, mail: { text: "To Quill.", to: "quill", topic: "To Quill", used: 1 } });
  assert.equal(member.isError, undefined, said(member));
  assert.deepEqual((await linesIn(text, GROUP)).map((line) => [line.from, line.to]), [["grok-bot", "everyone"], ["grok-bot", "tex"], ["muse", "quill"]]);
});

test("a third bot is refused in a pair's note and told how to start a group", async () => {
  const { store, as } = await world([{ bot: "grok-bot", name: "Grok" }]);
  const pair = "inbox/mail/direct/bot-grok-bot--bot-muse.md";
  const ok = await send(store, { path: "inbox/mail/direct", mail: { topic: "Hi", text: "Hello", to: "muse", used: 0 } });
  assert.equal(ok.isError, undefined, said(ok));
  const third = await send(as("quill", "Quill"), { path: pair, mail: { text: "Can I join?", used: 0 } });
  assert.equal(third.isError, true);
  assert.match(said(third), /mail between grok-bot and muse only/);
  assert.match(said(third), /start a group: path "inbox\/mail\/groups"/);
});

function watchWorld(sql) {
  const notes = new Map();
  const told = [];
  const cards = ["grok-bot", "muse", "quill"];
  const watch = botMailWatch(sql, {
    rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null) },
    objects: { get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    } },
    facts: { props: () => ({ served: true, props: [] }) },
    routines: { bots: { cardOfMail: (name) => (cards.includes(name) ? { path: `bots/nora/${name}/about.md` } : null), mailOf: (name) => name, seatOf: () => null } },
    tell: (message) => told.push(message),
    defer: () => {},
  });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { created: false, changed: true });
    watch.drain();
  };
  return { told, save };
}

function withMail(text, entry) {
  const { changes } = mail.appendMail(text, entry);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}

test("a person's line wakes every bot in the group, and nothing is sent to a person", { skip: noSqlite }, () => {
  const { told, save } = watchWorld(durableSql());
  const at = new Date().toISOString();
  const text = groupNoteText({ id: "g-00000002", name: "Regatta", members: ["@ada", "@bo", "muse", "quill"] });
  save("g2", "inbox/mail/groups/regatta.md", withMail(text, { from: "@ada", to: "everyone", text: "[topic: Boats] Who has one?", at }));
  assert.deepEqual(told.map((m) => m.bot).sort(), ["muse", "quill"]);
});

test("a group's line reaches its other members, and an ask to one is owed by it", { skip: noSqlite }, () => {
  const sql = durableSql();
  const { told, save } = watchWorld(sql);
  const at = new Date().toISOString();
  let text = groupNoteText({ id: "g-00000001", name: "Budget plan", members: ["grok-bot", "muse", "quill"] });
  text = withMail(text, { from: "grok-bot", to: "everyone", text: "[topic: Budget] Where are we?", at });
  save("g1", GROUP, text);
  assert.deepEqual(told.map((m) => m.bot).sort(), ["muse", "quill"]);
  assert.equal(told[0].note, GROUP);
  const later = new Date(Date.parse(at) + 1000).toISOString();
  text = withMail(text, { from: "grok-bot", to: "quill", mailKind: "ask", text: "Quill, the numbers?", replyTo: at, at: later });
  save("g1", GROUP, text);
  assert.deepEqual(told.slice(2).map((m) => m.bot), ["quill"]);
  const open = sql.exec("SELECT * FROM ws_obligations WHERE receipt IS NULL").toArray();
  assert.equal(open.length, 1);
  assert.equal(open[0].owed_by, "quill");
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM ws_mail_seats").toArray()[0]?.n ?? 0, 0, "a group keeps no seat");
});
