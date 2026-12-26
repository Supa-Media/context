/**
 * A bot's own run in its own private folder, in its person's personal workspace (Seyi, 2026-12-25,
 * `docs/decisions/privacy-and-sharing/bots-own-folder.md`): it reads and writes there, everything stays private, and
 * nothing else private opens. Each refusal here is a way in or out that must stay shut. Fake values throughout.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { canSee, inOwnFolder, ownFolderName, PrivacyOverrides, rulesForMoves, withoutOwnFolder } from "../src/privacy/engine.js";
import { ControlPlaneError, sha256Hex } from "../src/controlPlane/client.js";
import { openForBot, saveTranscript } from "../src/botRunner/gate.js";
import { sessionForContext, sessionFromPayload } from "../src/session.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { callTool } from "../src/tools/dispatch.js";
import { readersLine } from "../src/tools/notes/mailReaders.js";
import { folderVisibleAtScope } from "../src/workspaceStore/listing.js";
import { judgeFor } from "../src/workspaceStore/serve.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const OWN = "bots/nora/ledger";
const NAME = `@#own-folder:${OWN}`;
const HOME = { workspaceId: "ws_nora", slug: "nora", role: "owner", kind: "personal", grantedNames: [] };
const TEAM = { workspaceId: "ws_team", slug: "team", role: "owner", kind: "shared", grantedNames: [] };

const payload = (over = {}) => ({
  grantId: "grant_1",
  clientId: "context_bot_runner_ledger",
  actorUserId: "user_nora",
  scopes: ["context:read", "context:write"],
  workspaces: [HOME, TEAM],
  defaultWorkspaceId: "ws_nora",
  flags: ["bots.own-folder"],
  ...over,
});
const session = (over, slug = null) => sessionFromPayload(payload(over), slug, "cat_fake", { ownFolder: true });
const names = (over, slug) => [...session(over, slug).grantedGroups];

test("a bot's own run, and its helper's, hold their own folder in their person's personal workspace", () => {
  assert.deepEqual(names(), [NAME]);
  assert.equal(session().scope, "team", "the tier does not change");
  assert.deepEqual(names({ clientId: "context_bot_runner_ledger.helper" }), [NAME]);
});

test("nobody else holds one", () => {
  assert.deepEqual(names({ flags: [] }), [], "the switch is off");
  for (const clientId of ["context_texts", "client_someones_app", "context_bot_runner_", "xcontext_bot_runner_ledger"]) assert.deepEqual(names({ clientId }), [], clientId);
  assert.deepEqual(names({ workspaces: [{ ...HOME, kind: "shared" }] }), [], "a shared workspace");
  assert.deepEqual(names({ workspaces: [{ ...HOME, role: "editor" }] }), [], "somebody else's personal workspace");
});

test("a run of a bot in another workspace opens no folder of the same name here, by address or by argument", () => {
  const elsewhere = { defaultWorkspaceId: "ws_team" };
  assert.deepEqual(names(elsewhere), []);
  assert.deepEqual(names(elsewhere, "nora"), [], "the personal workspace named in the address");
  assert.deepEqual([...sessionForContext(session(elsewhere), "@nora").grantedGroups], [], "and as an argument");
  assert.deepEqual([...sessionForContext(session(), "@team").grantedGroups], [], "a run here carries nothing there");
});

test("no grant or group name the control plane sends is ever read as one", () => {
  assert.throws(() => session({ workspaces: [{ ...HOME, grantedNames: ["#own-folder:bots/nora/ledger"] }] }));
  for (const path of ["bots", "bots/nora", "bots/nora/", "bots/nora/ledger/x", "bots/nora/../me", "journal/a/b", "bots//ledger", ""]) assert.equal(ownFolderName(path), null, path);
  assert.equal(inOwnFolder("journal/day.md", new Set(["@#own-folder:journal"])), false, "a malformed name opens nothing");
});

const RULES = [{ prefix: "", vis: "private" }, { prefix: "bots", vis: "private" }, { prefix: "open", vis: "team" }, { prefix: `${OWN}/family`, vis: "@close-family" }];
const HELD = new Set([NAME]);

test("only what is private in that folder opens", () => {
  const sees = (path, held = HELD) => canSee(path, "team", RULES, new PrivacyOverrides(), held);
  assert.equal(sees(`${OWN}/about.md`), true);
  assert.equal(sees(`${OWN}/mail/claude.md`), true);
  assert.equal(sees("Bots/Nora/Ledger/about.md"), true, "compared folded, as every rule is");
  for (const path of ["bots/nora/ledger-two/about.md", "bots/nora/money/about.md", "bots/nora/about.md", "bots/kim/ledger/about.md", "journal/day.md", "privacy.md", `${OWN}/.context/x.md`]) assert.equal(sees(path), false, path);
  assert.equal(sees(`${OWN}/family/plan.md`), false, "kept for a group it is not in");
  assert.equal(sees(`${OWN}/about.md`, new Set()), false, "without the name nothing opens");
  assert.equal(canSee(`${OWN}/about.md`, "team", [{ prefix: "bots", vis: "@#sealed-chats" }], new PrivacyOverrides(), HELD), false, "a seal outranks it");
});

test("a listing shows the way to it and nothing beside it", () => {
  const shows = (path) => folderVisibleAtScope(path, { scope: "team", names: HELD }, RULES, new PrivacyOverrides());
  for (const path of ["bots", "bots/nora", OWN, `${OWN}/mail`]) assert.equal(shows(path), true, path);
  for (const path of ["bots/kim", "bots/nora/money", "bots/nora/ledger-two", "journal", `${OWN}/family`]) assert.equal(shows(path), false, path);
});

test("the workspace object judges a run the same way, and a member who is not the owner's run not at all", () => {
  const held = { accessVersion: 1, etag: "e1", folders: RULES.map(({ prefix, vis }) => ({ prefix, visibility: vis })), notes: [] };
  const rows = { rules: () => held };
  const judge = judgeFor(rows, { scope: "team", groups: [NAME], userId: "user_nora" });
  assert.equal(judge.sees({ path: `${OWN}/about.md` }), true);
  assert.equal(judge.sees({ path: "bots/nora/money/about.md" }), false);
  assert.equal(judgeFor(rows, { scope: "team", groups: [], userId: "user_nora" }).sees({ path: `${OWN}/about.md` }), false);
});

async function world({ held = HELD } = {}) {
  const base = createMemoryStore();
  await base.put(`${OWN}/about.md`, "---\nholder: Ledger\n---\n\nKeeps the books.\n");
  await base.put(`${OWN}/MEMORY.md`, "secret words\n");
  await base.put("bots/nora/money/about.md", "another bot\n");
  await base.put("journal/day.md", "dear diary\n");
  const tiers = [];
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: RULES.map(({ prefix, vis }) => ({ prefix, visibility: vis })), notes: [] },
    async setAccess(change) {
      tiers.push(change);
      return { ok: false, code: "FORBIDDEN" };
    },
  }, { names: held });
  store.actor = { workspaceId: "ws_nora", workspaceKind: "personal", role: "owner", userId: "user_nora", clientId: "context_bot_runner_ledger", grantId: "grant_1", name: "@nora" };
  const call = async (name, args) => {
    const result = await callTool(name, args, store, "team", {});
    return { error: result.isError === true, text: (result.content ?? []).map((part) => part.text ?? "").join("\n") };
  };
  return { base, store, call, tiers, text: async (path) => (await base.get(path))?.text() };
}
const etagIn = (text) => /etag: (\S+)/.exec(text)[1];

test("it reads and writes its own notes, and they stay private", async () => {
  const { call, tiers, text } = await world();
  const read = await call("read_note", { path: `${OWN}/MEMORY.md` });
  assert.match(read.text, /secret words/);
  assert.match(read.text, /visibility: private/);
  const saved = await call("write_note", { path: `${OWN}/MEMORY.md`, content: "learned more\n", expected_etag: etagIn(read.text) });
  assert.equal(saved.error, false, saved.text);
  assert.match(saved.text, /visibility: private/);
  assert.match(await text(`${OWN}/MEMORY.md`), /learned more/);
  // The tier it was told the note has, passed back, asks for nothing new.
  const again = await call("write_note", { path: `${OWN}/MEMORY.md`, content: "and more\n", expected_etag: etagIn(saved.text.replace("(etag ", "etag: ").replace(")", " ")), visibility: "private" });
  assert.equal(again.error, false, again.text);
  assert.match(await text(`${OWN}/MEMORY.md`), /and more/);
  const made = await call("write_note", { path: `${OWN}/sessions/one.md`, content: "a run\n" });
  assert.equal(made.error, false, made.text);
  assert.match(made.text, /visibility: private/);
  assert.deepEqual(tiers, [], "no tier was asked for");
});

test("it sends mail and comments on a note in it as on a team note, and removes nothing", async () => {
  const { base, store, call, text } = await world();
  const lines = "# Mail\n\nA line.\n";
  for (const path of [`${OWN}/mail/claude.md`, "open/claude.md"]) {
    await base.put(path, lines);
    const asks = [{ mail: { text: "hello there", to: "everyone", used: 1 } }, { comment: { action: "add", quote: "A line.", text: "a thought" } }];
    for (const ask of asks) {
      const said = await call("write_note", { path, ...ask });
      assert.equal(said.error, false, `${path} ${JSON.stringify(ask)}: ${said.text}`);
    }
    assert.match(await text(path), /hello there/, path);
  }
  const own = `${OWN}/mail/claude.md`;
  await assert.rejects(() => store.delete(own), { code: "READ_ONLY_ROW" });
  assert.match(await text(own), /hello there/);
});

test("nothing else private is read or written", async () => {
  const { call, text } = await world();
  for (const path of ["journal/day.md", "bots/nora/money/about.md"]) {
    assert.match((await call("read_note", { path })).text, /not found/, path);
    const before = await text(path);
    assert.equal((await call("write_note", { path, content: "x\n" })).error, true, path);
    assert.equal(await text(path), before);
  }
  assert.equal((await call("write_note", { path: "journal/new.md", content: "x\n" })).error, true);
  assert.equal((await call("write_note", { path: `${OWN}/family/new.md`, content: "x\n" })).error, true, "a group's folder inside it");
});

test("it never publishes one: no team save, no link, no visibility change, no move, no archive", async () => {
  const { call, tiers, text } = await world();
  const path = `${OWN}/MEMORY.md`;
  const etag = etagIn((await call("read_note", { path })).text);
  for (const extra of [{ visibility: "team" }, { visibility: "team", confirm_team_publish: true }, { share: "anyone" }]) {
    assert.equal((await call("write_note", { path, content: "x\n", expected_etag: etag, ...extra })).error, true, JSON.stringify(extra));
  }
  assert.equal((await call("set_visibility", { path, visibility: "team", confirm_team_publish: true })).error, true);
  assert.equal((await call("set_folder_visibility", { path: OWN, visibility: "team", confirm_team_publish: true })).error, true);
  // Each says what it says of a note that isn't there: a move never sees the private ones.
  for (const [tool, args] of [
    ["move_note", { source: path, destination: "open/MEMORY.md" }],
    ["move_notes", { moves: [{ source: path, destination: "open/MEMORY.md", expected_source_etag: etag }], dry_run: true }],
    ["move_folder", { source: OWN, destination: "open/ledger" }],
    ["archive_note", { path, expected_etag: etag }],
  ]) {
    const said = await call(tool, args);
    assert.equal(said.error, true, tool);
    assert.match(said.text, /^not found/, `${tool}: ${said.text}`);
  }
  assert.match(await text(path), /secret words/);
  assert.equal(await text("open/MEMORY.md"), undefined);
  assert.deepEqual(tiers, []);
});

test("a move is judged without the name, and everybody else's rules are left as they are", () => {
  assert.equal(rulesForMoves(RULES), RULES);
  assert.deepEqual([...withoutOwnFolder(new Set(["@nora", NAME]))], ["@nora"], "what the workspace object is asked a move with");
});

test("a sender is told a private card stops a bot only where it does", async () => {
  const reader = { name: "ledger", kind: "bot", sees: true, runtime: "context", presence: "live", lastCheck: null, cardPrivate: true, ownFolder: true };
  const line = (personal, over = {}) => readersLine({ to: "ledger", root: null, events: [], from: "@nora", personal, readersOf: async () => [{ ...reader, ...over }] });
  assert.doesNotMatch(await line(true), /NOTHING WILL WAKE IT/);
  assert.match(await line(false), /its card is private/);
  assert.match(await line(true, { ownFolder: undefined }), /its card is private/);
});

/**
 * Starts a run of `ledger` from the card at `path`, over a store of its own: `cards` are the notes there, `vis` the
 * tier of the bot's own folder, `kept` what the workspace object answers when the folder is recorded.
 */
async function startOf(path, { cards = [path], vis = "private", kept = { ok: true }, busy = false, again = null } = {}) {
  const base = createMemoryStore();
  for (const card of cards) await base.put(card, "---\nholder: Ledger\n---\n\nKeeps the books.\n");
  const seen = { ended: 0, rows: [], opened: [] };
  const rules = { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "", visibility: "private" }, { prefix: OWN, visibility: vis }], notes: [] };
  const store = withPrivacyAuthority(withServedTree(base), { rules, async setAccess() { return { ok: false }; } }, { names: HELD });
  store.head = async (key) => (cards.includes(key) ? { etag: "1" } : null);
  if (busy) store.head = async () => { throw new Error("busy"); };
  store.objectReading = { client: { runFolder: { keep: async (row) => (seen.rows.push(row), kept) } } };
  const run = await openForBot({ workspaceId: "ws_nora", bot: "ledger" }, "nora", { owner: "@nora", bot: "ledger" }, {}, {
    controlPlane: { botRunGrant: async () => ({ grant: { accessToken: "cat_fake", workspaceId: "ws_nora", expiresAt: 99 } }), botRunEnd: async () => void seen.ended++, resolveSession: async () => { throw again; } },
    resolve: async (_token, _slug, cp, _transport, { ownFolder }) => {
      seen.opened.push(ownFolder);
      // As the real one: whatever the control plane fails with, a 401 of its own.
      if (again !== null && !ownFolder) await cp.resolveSession().catch(() => { throw new Error("401"); });
      return sessionFromPayload(payload(), null, "cat_fake", { ownFolder });
    },
    openStore: async () => store,
    attach: () => {},
    findCard: async () => ({ path, mine: true, owner: "@nora", name: "Ledger", props: {} }),
  });
  return { ...seen, card: run.card?.path, names: [...(run.session?.grantedGroups ?? [])], skip: run.skipped ? (await run.skipped.json()).skip : null };
}

test("a run started from the private card in its own folder holds it, recorded by its token until that ends", async () => {
  for (const path of [`${OWN}/about.md`, `${OWN}/About.md`, "bots/Nora/Ledger/about.md"]) {
    const run = await startOf(path);
    assert.deepEqual([run.card, run.names, run.rows], [path, [NAME], [{ run: await sha256Hex("cat_fake"), folder: OWN, until: 99 }]], path);
  }
  assert.equal((await startOf(`${OWN}/about.md`, { kept: { ok: false } })).skip, "workspace busy", "unrecorded, it waits");
});

test("a run started from any other card reads no private folder, and none starts beside the private card", async () => {
  const elsewhere = "bots/nora/look-alike/about.md";
  const beside = await startOf(elsewhere, { cards: [elsewhere, `${OWN}/about.md`] });
  assert.deepEqual([beside.skip, beside.ended], ["not their bot", 1]);
  assert.equal((await startOf(elsewhere, { busy: true })).skip, "workspace busy", "unread is never read as absent");
  // The folder has no card of its own, or one whose name is spelled another way: the run is one like any other.
  for (const cards of [[elsewhere], [elsewhere, `${OWN}/About.md`]]) {
    const run = await startOf(elsewhere, { cards });
    assert.deepEqual([run.card, run.names, run.rows], [elsewhere, [], []], cards.join());
    assert.deepEqual(run.opened, [true, false], "opened again without the name");
  }
  for (const [status, skip] of [[503, "workspace busy"], [401, "no session"]]) {
    const run = await startOf(elsewhere, { cards: [elsewhere], again: new ControlPlaneError(`status ${status}`, status) });
    assert.deepEqual([run.skip, run.ended, run.opened], [skip, 1, [true, false]], `opened again, answered ${status}`);
  }
});

test("a card the workspace shares opens nothing private: others can write what the run is told", async () => {
  const run = await startOf(`${OWN}/about.md`, { vis: "team" });
  assert.deepEqual([run.card, run.names, run.rows], [`${OWN}/about.md`, [], []]);
});

test("a run that read its private folder leaves what its tools answered out of its transcript", async () => {
  const events = [{ who: "bot", text: "I looked it up." }, { who: "tool", name: "read_note", input: "MEMORY.md", result: "secret words" }];
  const diagnostics = { helpers: { limit: 2, started: 1, running: 0, peak: 1, failed: 1, failures: [{ group: 1, reason: "exit", stderr: "helper words" }] } };
  const write = async (held, recent, path = `${OWN}/about.md`) => {
    const saved = [];
    const holder = sessionFromPayload(payload(), null, "cat_fake", { ownFolder: held });
    const store = { objectReading: { client: { runFolder: { recent } } } };
    const call = async (...args) => (saved.push(JSON.stringify(args.filter((arg) => arg !== store && arg !== holder))), { content: [] });
    await saveTranscript({ bot: "ledger", workspaceId: "ws_nora", startedAt: 1, events, diagnostics }, { store, session: holder, card: { path, name: "Ledger" } }, { controlPlane: { botRunEnd: async () => {} }, end: (word) => word, bind: async () => ({ ok: true }), mine: {}, callTool: call });
    return saved.join("\n");
  };
  const never = async () => ({ recent: false });
  const usual = await write(false, never);
  assert.match(usual, /secret words/, "a bot that holds none is written as before");
  assert.match(usual, /helper words/);
  // Asked by the bot's name, so a card renamed or replaced while it ran changes nothing.
  const asked = [];
  assert.doesNotMatch(await write(false, async (ask) => (asked.push(ask), { recent: true }), "bots/nora/renamed/about.md"), /secret words/);
  assert.deepEqual(asked, [{ bot: "ledger" }]);
  for (const [held, recent] of [[true, never], [false, async () => ({ recent: true })], [false, async () => { throw new Error("busy"); }]]) {
    const text = await write(held, recent);
    assert.doesNotMatch(text, /secret words|helper words/);
    assert.match(text, /1 failed/);
    assert.match(text, /read_note/);
    assert.match(text, /I looked it up/);
  }
});
