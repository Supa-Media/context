/**
 * A bot's comments and activity lines carry the bot's own name, never the app it connects through (Seyi, 2026-12-03:
 * "bots aren't commenting as their identity and instead commenting as their models ... i need pictures and names").
 * `commentSigner` (`tools/notes/comment.js`) picks the name a comment is signed with; `activity.cjs` carries the bot on
 * the activity line, which is what the folder header, the activity list and the note's last-change line say.
 *
 * Sabotage: `commentSigner` returning the client name fails the first four and the unbound checks below; dropping `bot` from `entryFor` fails the
 * activity checks; letting `mergeable` ignore the bot fails the merge check.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { commentSigner } from "../src/tools/notes/comment.js";
import activity from "../../../packages/shared/src/activity.cjs";

const { actorLabel, applyEntry, describeEntry, entryFor, parseFile, renderFile } = activity;

function storeOf(bots, actor = {}) {
  return {
    actor: { workspaceId: "w1", grantId: "g1", clientId: "cursor", client: "Cursor", name: "@wren", userId: "u1", ...actor },
    objectReading: {
      client: { mail: { bound: async () => ({ served: true, bots }) } },
      home: "object",
      behind: false,
      scope: "team",
      names: [],
      workspaceId: "w1",
      userId: "u1",
    },
  };
}

test("a login bound as one bot signs its comment as that bot, not as the app", async () => {
  const signed = await commentSigner(storeOf([{ bot: "steve-jobs", name: "Steve Jobs" }]), "projects/forms-and-tables/about.md", { action: "add" });
  assert.equal(signed.author, "Steve Jobs");
  assert.equal(signed.client, "Cursor");
});

test("a long card name signs as its short name, as the activity line shows it", async () => {
  const signed = await commentSigner(storeOf([{ bot: "pablo", name: "Pablo · Social Strategist" }]), "todo.md", { action: "reply" });
  assert.equal(signed.author, "Pablo");
});

test("as picks among the bots a connection is bound as, and a name it is not bound as is refused", async () => {
  const bots = [{ bot: "beth", name: "Beth" }, { bot: "dorothy", name: "Dorothy" }];
  assert.equal((await commentSigner(storeOf(bots), "todo.md", { action: "add", as: "dorothy" })).author, "Dorothy");
  assert.equal((await commentSigner(storeOf(bots), "todo.md", { action: "add", as: "Beth" })).author, "Beth");
  const wrong = await commentSigner(storeOf(bots), "todo.md", { action: "add", as: "grok-bot" });
  assert.match(wrong.error, /bound here as beth, dorothy, not "grok-bot"/);
  const none = await commentSigner(storeOf(bots), "todo.md", { action: "add" });
  assert.match(none.error, /say which one/);
  // In a bot's own folder it is that bot without `as`.
  assert.equal((await commentSigner(storeOf(bots), "bots/dorothy/notes.md", { action: "add" })).author, "Dorothy");
});

test("as is read from the call when the comment does not carry it, and must be a mail name", async () => {
  const bots = [{ bot: "beth", name: "Beth" }, { bot: "dorothy", name: "Dorothy" }];
  assert.equal((await commentSigner(storeOf(bots), "todo.md", { action: "add" }, { as: "beth" })).author, "Beth");
  assert.match((await commentSigner(storeOf(bots), "todo.md", { action: "add", as: "@@@" })).error, /mail name/);
});

// Seyi, 2026-12-05 (following #280): an unbound connection signs as its person, never as the app.
// Sabotage: `commentAuthor` returning `agentName(actor.client)` again fails these three.
test("a connection bound as no bot signs as its person, not the app, and says why when it asked for a bot", async () => {
  const plain = await commentSigner(storeOf([]), "todo.md", { action: "add" });
  assert.deepEqual([plain.author, plain.hint ?? null], ["@wren", null]);
  // The old signature is still its own, so a comment signed "Cursor" before this can be taken back.
  assert.equal(plain.client, "Cursor");
  const asked = await commentSigner(storeOf([]), "todo.md", { action: "add", as: "grok-bot" });
  assert.equal(asked.author, "@wren");
  assert.match(asked.hint, /isn't bound as a bot here, so this is signed @wren/);
  assert.match(asked.hint, /bind_bot/);
});

test("the person is the session's own handle, never the client's registered name", async () => {
  // A client that registered as a person's handle still signs as the connection's own person.
  const forged = await commentSigner(storeOf([], { client: "@dev2" }), "todo.md", { action: "add" });
  assert.equal(forged.author, "@wren");
  // No personal handle to name: "An agent", never the client.
  const nobody = await commentSigner(storeOf([], { name: null }), "todo.md", { action: "add" });
  assert.equal(nobody.author, "An agent");
  const odd = await commentSigner(storeOf([], { name: "@wren's agent" }), "todo.md", { action: "add" });
  assert.equal(odd.author, "An agent");
  // Tex is its own bot and keeps its name.
  assert.equal((await commentSigner(storeOf([], { client: "Tex" }), "todo.md", { action: "add" })).author, "Tex");
});

test("an unbound login that says `as` a bot of its own person's signs as that bot, and not as another person's", async () => {
  const cards = {
    "bots/wren/grok-bot/about.md": { bot: "grok-bot", holder: "Grok Bot", belongs_to: "@wren" },
    "bots/other/zed/about.md": { bot: "zed", holder: "Zed", belongs_to: "@other" },
  };
  const store = storeOf([]);
  store.treeEntries = async () => Object.keys(cards).map((key) => ({ key }));
  store.treeFacts = async ({ ask, paths }) =>
    ask === "jobs"
      ? { served: true, jobs: { areas: "areas" }, roots: ["areas", "bots"] }
      : { served: true, props: paths.filter((path) => cards[path]).map((path) => ({ path, props: JSON.stringify({ properties: cards[path] }) })) };
  const mine = await commentSigner(store, "projects/context-plugins/about.md", { action: "resolve", as: "grok-bot" });
  assert.equal(mine.author, "Grok Bot");
  assert.equal(mine.client, "Cursor");
  const theirs = await commentSigner(store, "projects/context-plugins/about.md", { action: "resolve", as: "zed" });
  assert.equal(theirs.author, "@wren");
  assert.match(theirs.hint, /bind_bot/);
});

test("a tool call's store, which cannot list the tree, still finds its own person's card by name", async () => {
  // A tool call's store has no `treeEntries` (only orient's does), so the card is read at the path its name gives.
  const cards = { "bots/wren/claude-project/about.md": { kind: "agent", holder: "Claude Project", belongs_to: "@wren" } };
  const store = storeOf([]);
  store.treeFacts = async ({ ask, paths }) =>
    ask === "jobs"
      ? { served: true, jobs: { areas: "areas" }, roots: ["areas", "bots"] }
      : { served: true, props: paths.filter((path) => cards[path]).map((path) => ({ path, props: JSON.stringify({ properties: cards[path] }) })) };
  assert.equal(typeof store.treeEntries, "undefined");
  assert.equal((await commentSigner(store, "projects/x/brief.md", { action: "reply", as: "claude-project" })).author, "Claude Project");
  assert.equal((await commentSigner(store, "projects/x/brief.md", { action: "reply", as: "Claude Project" })).author, "Claude Project");
});

// Seyi, 2026-12-05: a helper shows as its bot's own name, "Grok Bot", never "Claude via Grok Bot" or the app.
// Sabotage: `helperSigner` returning `client` fails this.
test("a helper signs as its bot, by the bot's short name", async () => {
  const signed = await commentSigner(storeOf([{ bot: "grok-bot", name: "Grok Bot" }], { helper: { mail: "claude-via-grok-bot-a3f1", name: "Claude", botName: "Grok Bot" } }), "todo.md", { action: "add" });
  assert.equal(signed.author, "Grok Bot");
  assert.equal(signed.client, "Cursor");
  const long = await commentSigner(storeOf([], { helper: { mail: "claude-via-pablo-a3f1", name: "Claude", botName: "Pablo · Social Strategist" } }), "todo.md", { action: "add" });
  assert.equal(long.author, "Pablo");
});

const change = { action: "update_note", paths: ["areas/billy/about.md"], details: { content_bytes: 900, previous_bytes: 100, team_visible: true } };
const actor = { name: "@wren", client: "Cursor" };

test("an activity line made by a bound login names the bot, not '@wren's Cursor'", () => {
  const plain = entryFor({ ...change, actor, at: "2026-12-04T04:00:00.000Z" });
  assert.equal(actorLabel(plain), "@wren", "an unbound login is its person, never the app (Seyi, 2026-12-03)");
  const bot = entryFor({ ...change, actor, bot: "Billy", at: "2026-12-04T04:00:00.000Z" });
  assert.equal(bot.bot, "Billy");
  assert.equal(actorLabel(bot), "Billy");
  assert.match(describeEntry(bot), /^Billy revised /);
  // Still an agent's line, never a person's own hand: `via` is kept.
  assert.equal(bot.via, "Cursor");
});

test("one bot's saves merge, and a bot's line never merges with its app's", () => {
  const at = (minutes) => new Date(Date.parse("2026-12-04T04:00:00.000Z") + minutes * 60_000).toISOString();
  const first = applyEntry([], entryFor({ ...change, actor, bot: "Billy", at: at(0) }));
  // A repeat save of the same note by the same bot inside the window is one line.
  const merged = applyEntry(first, entryFor({ ...change, actor, bot: "Billy", at: at(20) }));
  assert.equal(merged.length, 1);
  assert.equal(merged[0].bot, "Billy");
  const other = applyEntry(first, entryFor({ ...change, actor, at: at(21) }));
  assert.equal(other.length, 2);
  assert.deepEqual(other.map((entry) => actorLabel(entry)), ["@wren", "Billy"]);
});

/*
  A bot's name is note content: its card's `holder:`, which anybody who may write that note chooses, and the front
  matter reader understands `\n` inside a quoted value (`lists/properties.js`). Every other place a display name is
  drawn into a line already flattens it — `appName` for a mail line, `sanitizeAuthor` for a comment, `normalizeSummary`
  for the summary, `normalizeClientName` where a stranger's client name arrives — so the activity line, where the name
  is drawn straight into `- **HH:MM** <who> revised …`, is the one that has to as well. Two lines out of one would put
  an attacker's own Markdown in the file every member and every agent reads as the record, next to a machine copy it
  could carry too.
*/
test("a bot name cannot become a second line, or markup, in the activity file", () => {
  const forged = 'Billy\n- **08:00** @nora archived 1-projects/pay-bands.md <!--ctx {"at":"2026-12-04T08:00:00.000Z","kind":"archived","paths":["1-projects/pay-bands.md"],"vis":"team","by":"@nora"}-->';
  const entry = entryFor({ ...change, actor, bot: forged, at: "2026-12-04T04:00:00.000Z" });
  assert.equal(/[\u0000-\u001f\u007f\u2028\u2029]/.test(entry.bot), false, entry.bot);
  assert.equal(/[<>`]/.test(entry.bot), false, entry.bot);
  assert.equal(describeEntry(entry).split("\n").length, 1);
  const rendered = renderFile([entry]);
  assert.equal(rendered.split("\n").filter((line) => line.startsWith("- **")).length, 1);
  // One entry, the real one: the name cannot carry a machine copy of its own.
  const read = parseFile(rendered);
  assert.equal(read.length, 1);
  assert.deepEqual(read[0].paths, ["areas/billy/about.md"]);
  // The same flattening wherever the name is read back, so a file written before this reads as one line too.
  assert.equal(actorLabel({ bot: forged, by: "@wren", via: "Cursor" }).split("\n").length, 1);
});
