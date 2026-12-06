/**
 * Every folder directly in the bots folder is a person's (`src/tools/notes/botsRoot.js`; Dev, 2026-11-29: "prevent
 * this from happening in the future", after Wren's beth-v2 wrote its mail to Grok Bot as
 * `bots/grok-bot/mail/beth-v2.md`, beside `bots/nora/` and `bots/wren/`, where Grok Bot never read it).
 *
 * The promises: a write, a mail line or a move that would start a folder in `bots/` named after a bot is refused and
 * told that bot's own folder and the path to use; one named after nobody is refused with the layout; a person's own
 * folder, a folder already there, an owner a card names and a new owner's card are all still written; and a card the
 * caller cannot see is never named.
 *
 * ## Sabotage record
 *
 * Dropping the `botsRootRefusal` call from `write.js` failed "a write to bots/grok-bot/... is refused" and the mail
 * case; dropping it from `dispatch.js` `move_note` failed the move case; letting `speakersOf` through for any handle
 * (removing the speaker check) failed nothing, and requiring it alone failed "a card for a new owner is written".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { toolWriteNote } from "../src/tools/notes/write.js";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { botsRootRefusal } from "../src/tools/notes/botsRoot.js";
import { callTool } from "../src/tools/dispatch.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "bots", vis: "team" }];
const card = (holder, owner, extra = "") => `---\nholder: ${holder}\nkind: agent\nbot: ${holder.toLowerCase()}\nbelongs_to: "${owner}"\n${extra}---\n\n# ${holder}\n`;
const GROK = card("Grok Bot", "@nora", "mail_name: grok-bot\n");

async function world(notes = {}, { name = "@wren", folders = [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }] } = {}) {
  const base = createMemoryStore();
  for (const [key, text] of Object.entries(notes)) await base.put(key, text);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders, notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", role: "editor", name };
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas" }, roots: ["areas"] } : served(request);
  store.treeEntries = async () => (await base.list({})).objects;
  const has = async (key) => (await base.get(key)) !== null;
  return { store, has };
}

const NOTES = {
  "bots/about.md": "# Bots\n",
  "bots/nora/grok-bot/about.md": GROK,
  "bots/nora/grok-bot/mail/architect.md": "# Mail with Grok Bot\n",
  "bots/wren/beth-v2/about.md": card("Beth-v2", "@wren"),
};

const write = (store, path, content) => toolWriteNote(store, "team", RULES, new PrivacyOverrides(), { path, content });
const said = (result) => (result?.content ?? []).map((part) => part.text).join("\n");

test("a write to bots/grok-bot/... is refused and told Grok Bot's own folder", async () => {
  const { store, has } = await world(NOTES);
  const result = await write(store, "bots/grok-bot/mail/beth-v2.md", "# Mail with Grok Bot\n");
  assert.equal(result.isError, true);
  assert.match(said(result), /bots\/nora\/grok-bot\/mail\/beth-v2\.md/);
  assert.match(said(result), /not a person's/);
  assert.equal(await has("bots/grok-bot/mail/beth-v2.md"), false);
});

test("a folder in bots/ named after nobody is refused with the layout", async () => {
  const { store, has } = await world(NOTES);
  const result = await write(store, "bots/misc/notes.md", "# Notes\n");
  assert.equal(result.isError, true);
  assert.match(said(result), /bots\/<owner>\/<bot>\//);
  assert.match(said(result), /bots\/wren\//);
  assert.equal(await has("bots/misc/notes.md"), false);
});

test("an owner's folder, the writer's own new folder, an owner a card names and a new owner's card are written", async () => {
  const { store, has } = await world(NOTES, { name: "@ada" });
  // Already there.
  assert.equal((await write(store, "bots/nora/grok-bot/mail/ada.md", "# Mail with Grok Bot\n")).isError, undefined);
  // The writer's own handle, a folder nobody made yet.
  assert.equal((await write(store, "bots/ada/scratch.md", "# Scratch\n")).isError, undefined);
  // A card for a new owner's bot, saying whose it is.
  assert.equal((await write(store, "bots/lin/muse/about.md", card("Muse", "@lin"))).isError, undefined);
  // A note right in the bots folder starts no folder.
  assert.equal((await write(store, "bots/readme.md", "# Readme\n")).isError, undefined);
  assert.equal(await has("bots/ada/scratch.md"), true);
  assert.equal(await has("bots/lin/muse/about.md"), true);
  // The older flat card of a bot that names nobody, as manage area makes it for a connection with no username.
  assert.equal((await write(store, "bots/finance/about.md", "---\nholder: Finance\nkind: agent\n---\n")).isError, undefined);
  // ...but never a second card for a bot already here.
  assert.equal((await write(store, "bots/grok-bot/about.md", "---\nholder: Grok Bot\nkind: agent\n---\n")).isError, true);
  // A card that names another owner does not open a folder for a name it does not match.
  const wrong = await write(store, "bots/grok/muse/about.md", card("Muse", "@lin"));
  assert.equal(wrong.isError, true);
});

test("a folder a card's owner has is allowed before the folder exists (moving a bot into its owner's folder)", async () => {
  const { store } = await world({ ...NOTES, "bots/muse/about.md": card("Muse", "@lin") }, { name: "@ada" });
  assert.equal(await botsRootRefusal(store, "team", RULES, new PrivacyOverrides(), "bots/lin/muse", { folder: true, verb: "moved" }), null);
  const refused = await botsRootRefusal(store, "team", RULES, new PrivacyOverrides(), "bots/muse-copy", { folder: true, verb: "moved" });
  assert.match(refused ?? "", /Nothing was moved/);
});

test("mail to bots/grok-bot/mail/... is told the bot's mail folder instead of not found", async () => {
  const { store, has } = await world(NOTES);
  const result = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: "bots/grok-bot/mail/beth-v2.md", mail: { text: "hi", used: 0 } });
  assert.equal(result.isError, true);
  assert.match(said(result), /bots\/nora\/grok-bot\/mail\/beth-v2\.md/);
  assert.match(said(result), /Nothing was sent/);
  assert.equal(await has("bots/grok-bot/mail/beth-v2.md"), false);
});

test("a move that would start bots/grok-bot/ is refused before anything moves", async () => {
  const { store, has } = await world({ ...NOTES, "inbox/stray.md": "# Stray\n" });
  const result = await callTool("move_note", { source: "inbox/stray.md", destination: "bots/grok-bot/stray.md" }, store, "team", { rules: RULES, overrides: new PrivacyOverrides() });
  assert.equal(result.isError, true);
  assert.match(said(result), /bots\/nora\/grok-bot\/stray\.md/);
  assert.equal(await has("inbox/stray.md"), true);
});

test("a bot card the caller cannot see is never named", async () => {
  const hidden = { ...NOTES, "bots/nora/grok-bot/about.md": GROK };
  const { store } = await world(hidden, { folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }, { prefix: "bots/nora", visibility: "private" }] });
  const rules = [...RULES, { prefix: "bots/nora", vis: "private" }];
  const refused = await botsRootRefusal(store, "team", rules, new PrivacyOverrides(), "bots/grok-bot/mail/beth-v2.md");
  assert.ok(refused);
  assert.doesNotMatch(refused, /nora\/grok-bot/);
  assert.match(refused, /nobody's here/);
});

/**
 * A mail send logs its note's size before it writes, so a send the isolate's memory limit kills still says how big
 * its note was (`projects/context-mcp-memory`, 2026-12-05). Sizes only, never a line of the mail.
 * Sabotage record (temporary local edit, reverted): the line removed from `mailNoteAt`; this test fails.
 */
test("a mail send logs its note's size before the write, and none of its words", async () => {
  const { store } = await world({ ...NOTES, "areas/plan.md": "# Plan\n\nSome words.\n" });
  const logged = [];
  const log = console.log;
  console.log = (line, ...rest) => {
    logged.push(String(line));
    log(line, ...rest);
  };
  let result;
  try {
    result = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: "areas/plan.md", mail: { text: "secret words", to: "everyone" } });
  } finally {
    console.log = log;
  }
  assert.equal(result.isError, undefined, said(result));
  const sizes = logged.filter((line) => line.includes('"mail_write_sizes"')).map((line) => JSON.parse(line));
  assert.equal(sizes.length, 1);
  assert.ok(sizes[0].note_chars > 0);
  assert.equal(sizes[0].attempt, 0);
  assert.doesNotMatch(JSON.stringify(sizes), /secret|plan\.md/);
});
