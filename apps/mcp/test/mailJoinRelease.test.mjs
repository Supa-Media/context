/**
 * A mail join can be released (Grok Bot, 2026-12-04: a bot moved between two people's cards, its old card archived,
 * and could not join its own notes under its own name). Three rules, the gateway's half of each:
 *
 *  - `write { action: "mail", args: { leave: true } }` leaves a note's mail: the control plane drops this connection's
 *    joins (`functions/noteMail.ts` `leaveMailbox`), the note gets a `left` line, the roster drops the name, and a
 *    thread waiting on it stops waiting (`mail.cjs` `joinedNames`, `openAsk`; `mailThreads.cjs` `threadsOf`).
 *  - `setup_bot` / `bind_bot` from the card's own person's login asks the control plane to hand that login the joins
 *    its earlier logins (the other connections the workspace's object has bound as that bot, `mailBots.js`) left under
 *    its mail name (`botBind.js`, `handOverBotJoins`); an owner binding someone else's bot takes nobody's.
 *  - A dead connection's join no longer answers `name_taken` (the control plane's half, `joinRelease.test.ts`); a live
 *    one's refusal now says how a moved bot takes its joins over.
 *
 * ## Sabotage record
 *
 * Reading the roster from every `joined` line again (dropping `joinedNames`) failed "a leave writes a left line, and
 * the roster no longer lists the name". Taking the `left` branch out of `threadsOf` failed "a thread waiting on a name
 * that left stops waiting". Calling the hand-over for any binder failed "an owner binding someone else's bot takes
 * nobody's joins".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { toolSetArea } from "../src/tools/notes/setArea.js";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { toolReadMail } from "../src/tools/notes/mailRead.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import mail from "../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import comments from "../../../packages/shared/src/comments.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "bots", vis: "team" }, { prefix: "projects", vis: "team" }];
// The bot's card now, in its new person's folder; its earlier card was archived, so no other card signs "urkel".
const CARD = "---\nholder: Urkel\nkind: agent\nbot: claude\nmail_name: urkel\nbelongs_to: \"@nora\"\n---\n\n# Urkel\n";
const NOTE = "projects/design/mail/urkel.md";

function send(text, entry) {
  const outcome = mail.appendMail(text, entry);
  assert.ok(!outcome.error, outcome.error);
  return comments.applyChanges(text, outcome.changes);
}

async function world(actor, { bot = null } = {}) {
  const base = createMemoryStore();
  await base.put("bots/nora/urkel/about.md", CARD);
  await base.put(NOTE, "# Mail with Urkel\n");
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }, { prefix: "projects", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Claude · @nora", clientName: "Claude", grantId: "grant-1", ...actor };
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  store.treeEntries = async () => (await base.list({})).objects;
  const held = new Map(bot ? [["grant-1", [{ bot, name: "Urkel" }]]] : []);
  store.objectReading = {
    client: {
      mail: {
        async bound({ grantId }) {
          return { served: true, bots: held.get(grantId) ?? [] };
        },
        async bind({ grantId, bot: as, name }) {
          held.set(grantId, [...(held.get(grantId) ?? []).filter((each) => each.bot !== as), { bot: as, name }]);
          // The bot's earlier login, bound here while its card was in another person's folder.
          return { served: true, ok: true, logins: ["grant-earlier"] };
        },
      },
    },
    home: "object",
    behind: false,
    scope: "team",
    names: [],
    workspaceId: "ws-test",
    userId: "u1",
  };
  store.botHooks = async (request) => (request.action === "carried" ? { bot: null } : { error: "not asked" });
  // The control plane's mailboxes for this one connection, as `functions/noteMail.ts` keeps them.
  const boxes = new Map();
  const asked = { leave: [], handOver: [] };
  store.mail = {
    workspaceId: "ws-test",
    async join(path, name) {
      const id = `mb_${name.replace(/-/g, "")}0000`;
      boxes.set(id, { mailboxId: id, workspaceId: "ws-test", path, name, readThrough: null });
      return { mailbox: boxes.get(id) };
    },
    async get(id) {
      return boxes.get(id) ?? null;
    },
    async read() {},
    async leave(path, name) {
      asked.leave.push({ path, name });
      const left = [];
      for (const [id, box] of boxes) if (box.path === path && (name === undefined || box.name === name)) (boxes.delete(id), left.push(box.name));
      return { left };
    },
    async handOver(name, fromGrants) {
      asked.handOver.push({ name, fromGrants });
      return { moved: 2 };
    },
  };
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  return { store, text, asked, boxes };
}

const said = (result) => result.content.map((part) => part.text).join("\n");

test("a left line parses, and the roster is who joined and has not left since", () => {
  let text = "# Plan\n";
  text = send(text, { at: "2026-12-04T10:00:00.000Z", from: "urkel", app: "Urkel · @nora", kind: "joined" });
  text = send(text, { at: "2026-12-04T10:01:00.000Z", from: "muse", app: "Grok", kind: "joined" });
  text = send(text, { at: "2026-12-04T10:02:00.000Z", from: "urkel", app: "Urkel · @nora", kind: "left" });
  assert.match(text, /- 2026-12-04T10:02:00\.000Z urkel \(Urkel · @nora\) left\n/);
  const { events } = mail.parseMail(text);
  assert.deepEqual(events.map((event) => [event.from, event.kind]), [["urkel", "joined"], ["muse", "joined"], ["urkel", "left"]]);
  assert.equal(mail.describeEntry(events[2]), "- 2026-12-04T10:02:00.000Z urkel (Urkel · @nora) left");
  assert.deepEqual(mail.joinedNames(events), ["muse"]);
  // Joining again after a leave is in again.
  text = send(text, { at: "2026-12-04T10:03:00.000Z", from: "urkel", app: "Urkel · @nora", kind: "joined" });
  assert.deepEqual(mail.joinedNames(mail.parseMail(text).events), ["urkel", "muse"]);
});

test("a thread waiting on a name that left stops waiting, and so does the Mail page's open ask", () => {
  let text = "# Plan\n";
  text = send(text, { at: "2026-12-04T10:00:00.000Z", from: "muse", kind: "mail", to: "urkel", text: "[topic: Colours] Which blue?", mailKind: "ask" });
  const before = mail.parseMail(text).events;
  assert.equal(mailThreads.threadsOf(before, Date.parse("2026-12-04T10:05:00.000Z"))[0].state, "waiting");
  assert.equal(mail.openAsk(before)?.to, "urkel");
  text = send(text, { at: "2026-12-04T10:04:00.000Z", from: "urkel", kind: "left" });
  const after = mail.parseMail(text).events;
  const [thread] = mailThreads.threadsOf(after, Date.parse("2026-12-04T10:05:00.000Z"));
  assert.equal(thread.state, "open");
  assert.equal(thread.waitingOn, null);
  assert.equal(mail.openAsk(after), null);
});

test("a leave writes a left line, and the roster no longer lists the name", async () => {
  const { store, text, asked } = await world({ role: "editor", name: "@nora" }, { bot: "urkel" });
  const joined = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: NOTE, mail: { join: "urkel" } });
  assert.equal(joined.isError, undefined, said(joined));
  const box = /mailbox: (mb_[a-z0-9]+)/.exec(said(joined))[1];
  const left = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: NOTE, mailbox: box, mail: { leave: true } });
  assert.equal(left.isError, undefined, said(left));
  assert.match(said(left), /mail: left projects\/design\/mail\/urkel\.md as urkel/);
  assert.deepEqual(asked.leave, [{ path: NOTE, name: "urkel" }]);
  const events = mail.parseMail(await text(NOTE)).events;
  assert.deepEqual(events.map((event) => [event.from, event.kind, event.app]), [["urkel", "joined", "Urkel · @nora"], ["urkel", "left", "Urkel · @nora"]]);
  const roster = await toolReadMail(store, "team", RULES, new PrivacyOverrides(), { path: NOTE, mail: "all" });
  assert.match(said(roster), /joined: nobody yet/);
  // Leaving again is harmless: nothing to leave, and no second line.
  const again = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: NOTE, mail: { leave: true } });
  assert.equal(again.isError, undefined, said(again));
  assert.match(said(again), /had not joined .* nothing to leave/);
  assert.equal(mail.parseMail(await text(NOTE)).events.length, 2);
  // Joining again writes a new joined line.
  await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: NOTE, mail: { join: "urkel" } });
  assert.deepEqual(mail.joinedNames(mail.parseMail(await text(NOTE)).events), ["urkel"]);
});

test("leave goes alone, and leave: false beside a join is a join", async () => {
  const { store, asked } = await world({ role: "editor", name: "@nora" });
  const mixed = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: NOTE, mail: { leave: true, text: "bye" } });
  assert.equal(mixed.isError, true);
  assert.match(said(mixed), /mail\.leave goes alone/);
  const filled = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: NOTE, mail: { join: "builder", leave: false } });
  assert.equal(filled.isError, undefined, said(filled));
  assert.match(said(filled), /joined as builder/);
  assert.deepEqual(asked.leave, []);
});

test("setup_bot from the card's own person's login takes over its earlier card's joins, and says so", async () => {
  const { store, asked } = await world({ role: "editor", name: "@nora" });
  const result = await toolSetArea(store, "team", RULES, new PrivacyOverrides(), { setup_bot: "Urkel" });
  assert.equal(result.isError, undefined, said(result));
  assert.deepEqual(asked.handOver, [{ name: "urkel", fromGrants: ["grant-earlier"] }]);
  assert.match(said(result), /took over 2 joins your earlier card left as "urkel"/);
  const bound = await toolSetArea(store, "team", RULES, new PrivacyOverrides(), { bind_bot: "Urkel" });
  assert.equal(bound.isError, undefined, said(bound));
  assert.equal(asked.handOver.length, 2);
});

test("an owner binding someone else's bot takes nobody's joins", async () => {
  const { store, asked } = await world({ role: "owner", name: "@kim" });
  const result = await toolSetArea(store, "team", RULES, new PrivacyOverrides(), { bind_bot: "Urkel" });
  assert.equal(result.isError, undefined, said(result));
  assert.deepEqual(asked.handOver, []);
  assert.doesNotMatch(said(result), /took over/);
});

test("a name a live connection holds says how a moved bot takes its joins over", async () => {
  const { store } = await world({ role: "editor", name: "@nora" }, { bot: "urkel" });
  store.mail.join = async () => ({ error: "name_taken" });
  const result = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: NOTE, mail: { join: "urkel" } });
  assert.equal(result.isError, true);
  assert.match(said(result), /another live connection already joined .* as "urkel"/);
  assert.match(said(result), /setup_bot/);
});

test("write_note's schema takes mail.leave and documents it", async () => {
  const { noteWriteToolDefinitions } = await import("../src/tools/schemas/notes.js");
  const { validateArguments } = await import("../src/toolArguments.js");
  const writeNote = noteWriteToolDefinitions().find((tool) => tool.name === "write_note");
  assert.equal(validateArguments(writeNote.inputSchema, { path: NOTE, mail: { leave: true } }), null);
  assert.match(writeNote.inputSchema.properties.mail.description, /\{ leave: true \} leaves this note's mail/);
  assert.match(writeNote.description, /Leave a note's mail you are done with by mail: \{ leave: true \}/);
});

test("orient about bots tells a bot how to leave, and how a moved card takes its joins over", async () => {
  const { botGuideAnswer } = await import("../src/orient/botGuide.js");
  const guide = botGuideAnswer("bots");
  assert.match(guide, /args: \{ leave: true \}/);
  assert.match(guide, /no longer blocks your name/);
  assert.match(guide, /takes over the joins your earlier card left under that name/);
});
