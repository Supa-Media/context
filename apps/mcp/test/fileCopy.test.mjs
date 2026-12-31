/**
 * The app's Copy and Duplicate of one note, made by the gateway (`src/live/fileCopy.js`), and the route that serves
 * them (`POST /files/copy`, `/files/duplicate` in `src/live/fileOpsRoute.js`, `serveCopy`).
 *
 * Proven here:
 * - a copy is put under a new name, exactly, and nothing else is written to the rows; a file that is no note keeps its
 *   bytes and its type;
 * - what is not open to the team stays private in a team folder, closed before it is put, and an owner alone may make
 *   such a copy; in a folder with a list, a copy takes that folder's list; a chat's note stays in its chat;
 * - the source is judged first: what the caller cannot see is `not_found` whatever the destination holds, and a
 *   destination the caller cannot see gives the same answer whether or not it exists (no existence leak);
 * - a folder's hidden notes are left out and never mentioned, and a folder of nothing else is `not_found`;
 * - Duplicate picks the first free "… copy" name, a hidden note's name counted;
 * - a failed audit entry never fails a copy that landed;
 * - the route answers the copy in the app's shape, refuses unknown body keys, and serves only a workspace whose notes
 *   live in its object, without touching the store or the object otherwise.
 *
 * Sabotage, each confirmed to fail a case here: drop the source's `canSee`, `mayAdd`, the refusal for a copy that would
 * have to be private, the close before the put, its `newOnly`, the put's `onlyIf: absent`, or the names asked first.
 *
 * On a real object, folders and what is kept private in them: `fileCopyFolder.test.mjs`.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { COPY_FILES, copyPath, duplicateNames, duplicatePath } from "../src/live/fileCopy.js";
import { handleFileOp } from "../src/live/fileOpsRoute.js";
import { PRE_PARSED_RULES, PRIVACY_KEY, PrivacyOverrides, SEALED } from "../src/privacy/engine.js";
import { withServedTree } from "./servedTree.mjs";
import { ENABLEMENT_KEY, projectsOnFile } from "./helpers/projectsOn.mjs";
import { NoteCapReached } from "../src/store/noteCap.js";
import { SCOPE_READ, SCOPE_WRITE } from "../src/session.js";

// The workspace's rules as the access rows render them: a team folder, a private folder, and a group-held folder.
const RULES = [
  { prefix: "projects", vis: "team" },
  { prefix: "secret", vis: "private" },
  { prefix: "design", vis: "@design" },
  { prefix: "tex/groups", vis: SEALED },
  { prefix: "tex/groups/one", vis: "@#chat-one-row" },
  { prefix: "tex/groups/two", vis: "@#chat-two-row" },
];
const AUDIT = ".context/audit/";

/**
 * A store with the access rules loaded the way `loadPrivacyState` reads them (`PRE_PARSED_RULES` on the privacy
 * object), an in-memory bucket with conditional create, and a row-tier stand-in that records each call. `log` is one
 * ordered list of the puts and row writes, so an order can be asserted.
 */
function fakeStore({ files = {}, rules = RULES, overrides = [], throwOnAudit = false, tierAnswer = () => ({ ok: true, version: 1 }), conflictAt = null } = {}) {
  const objects = new Map(Object.entries(files));
  const types = new Map();
  const log = [];
  const overrideMap = new PrivacyOverrides();
  for (const [path, visibility] of overrides) overrideMap.set(path, visibility);
  let version = 0;
  const store = {
    // No `conditionalCreate`: `collaborationSupported` is false, so the stored text is the note's text.
    capabilities: { conditionalWrite: true },
    objects,
    log,
    async get(key) {
      if (key === PRIVACY_KEY) return { etag: "rules-1", [PRE_PARSED_RULES]: { rules, overrides: overrideMap } };
      if (!objects.has(key)) return null;
      const held = objects.get(key);
      const bytes = typeof held === "string" ? new TextEncoder().encode(held) : held;
      return { etag: `e-${key}`, contentType: types.get(key), text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bytes.slice().buffer };
    },
    async list({ prefix = "" } = {}) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      return { objects: keys.map((key) => ({ key, etag: `e-${key}`, size: objects.get(key).length })), truncated: false };
    },
    async head(key) {
      return objects.has(key) ? { etag: `e-${key}`, size: objects.get(key).length } : null;
    },
    async put(key, value, options = {}) {
      log.push({ op: "put", key, options });
      if (throwOnAudit && key.startsWith(AUDIT)) throw new Error("audit store unavailable");
      if (key === conflictAt || (options.onlyIf?.absent === true && objects.has(key))) return null;
      objects.set(key, typeof value === "string" ? value : new Uint8Array(value));
      if (options.contentType) types.set(key, options.contentType);
      return { etag: `v${++version}` };
    },
    rowAccess: {
      async setTier(path, tier, opts) {
        log.push({ op: "setTier", path, tier, opts });
        return tierAnswer(path);
      },
    },
    types,
    // The workspace object's own rows, which say what is at a name (`workspaceStore/namesTaken.js`).
    objectReading: {
      client: {
        rows: {
          async names({ paths, canWrite }) {
            assert.equal(canWrite, true);
            assert.ok(paths.length <= 100);
            const live = [...objects.keys()].filter((key) => !key.startsWith("."));
            return { served: true, files: paths.filter((path) => live.includes(path)), folders: paths.filter((path) => live.some((key) => key.startsWith(`${path}/`))) };
          },
        },
      },
    },
  };
  return withServedTree(store);
}

const caller = (scope, groups = []) => ({ scope, groups: new Set(groups) });
const putsTo = (store, key) => store.log.filter((entry) => entry.op === "put" && entry.key === key);
const rowWrites = (store) => store.log.filter((entry) => entry.op === "setTier");

test("a team caller's copy of a team note lands under the new name, exactly, with no row written", async () => {
  const body = "# A\n\nSome *text*.\n";
  const store = fakeStore({ files: { "projects/a.md": body } });
  const answer = await copyPath(store, caller("team"), "projects/a.md", "projects/b.md");
  assert.deepEqual(answer, { ok: true, from: "projects/a.md", to: "projects/b.md", paths: ["projects/b.md"] });
  assert.equal(store.objects.get("projects/b.md"), body);
  assert.equal(store.objects.get("projects/a.md"), body, "the source is untouched");
  const [put] = putsTo(store, "projects/b.md");
  assert.deepEqual(put.options, { onlyIf: { absent: true }, tier: "team" });
  assert.deepEqual(rowWrites(store), [], "no tier persisted for a copy that takes its folder's tier");
});

test("a note private only by its folder stays private in a team folder, its row written before the put", async () => {
  const store = fakeStore({ files: { "secret/a.md": "held back\n" } });
  const answer = await copyPath(store, caller("private"), "secret/a.md", "projects/a.md");
  assert.deepEqual(answer, { ok: true, from: "secret/a.md", to: "projects/a.md", paths: ["projects/a.md"] });
  const rowIndex = store.log.findIndex((entry) => entry.op === "setTier");
  const putIndex = store.log.findIndex((entry) => entry.op === "put" && entry.key === "projects/a.md");
  assert.ok(rowIndex >= 0, "the exact row is written");
  assert.ok(rowIndex < putIndex, "the narrowing lands before the copy is put");
  assert.equal(store.log[rowIndex].path, "projects/a.md");
  assert.equal(store.log[rowIndex].tier, "private");
  const [put] = putsTo(store, "projects/a.md");
  assert.equal(put.options.tier, "private");
});

test("a source the caller cannot see is not_found, and nothing is put even when the destination is taken", async () => {
  const store = fakeStore({ files: { "secret/a.md": "held back\n", "projects/b.md": "already here\n" } });
  const answer = await copyPath(store, caller("team"), "secret/a.md", "projects/b.md");
  assert.deepEqual(answer, { ok: false, code: "not_found" });
  assert.deepEqual(
    store.log.filter((entry) => entry.op === "put" || entry.op === "setTier"),
    [],
    "nothing put and no row written",
  );
});

test("a destination that already exists is taken, for an owner and for a team caller alike", async () => {
  const files = { "projects/a.md": "a\n", "projects/b.md": "b\n" };
  const owner = fakeStore({ files });
  assert.deepEqual(await copyPath(owner, caller("private"), "projects/a.md", "projects/b.md"), { ok: false, code: "taken", message: "Something already exists at projects/b.md." });
  assert.equal(store_text(owner, "projects/b.md"), "b\n", "the existing note is not overwritten");
  const team = fakeStore({ files });
  assert.deepEqual(await copyPath(team, caller("team"), "projects/a.md", "projects/b.md"), { ok: false, code: "taken", message: "Something already exists at projects/b.md." });
  assert.equal(store_text(team, "projects/b.md"), "b\n");
});

test("a destination the caller cannot see answers the same whether or not it exists, so existence does not leak", async () => {
  // A team caller aimed at a private folder is `forbidden` before the destination is probed, so the answer is the
  // same with or without a note there.
  const empty = fakeStore({ files: { "projects/a.md": "a\n" } });
  const occupied = fakeStore({ files: { "projects/a.md": "a\n", "secret/b.md": "hidden\n" } });
  const without = await copyPath(empty, caller("team"), "projects/a.md", "secret/b.md");
  const withNote = await copyPath(occupied, caller("team"), "projects/a.md", "secret/b.md");
  assert.deepEqual(without, { ok: false, code: "forbidden" });
  assert.deepEqual(withNote, without);
});

test("a team caller copying into a private folder is forbidden, and nothing is put", async () => {
  const store = fakeStore({ files: { "projects/a.md": "a\n" } });
  assert.deepEqual(await copyPath(store, caller("team"), "projects/a.md", "secret/a.md"), { ok: false, code: "forbidden" });
  assert.deepEqual(putsTo(store, "secret/a.md"), []);
});

test("Duplicate takes the first free \"copy\" name, and a plain one when none is taken", async () => {
  const files = { "projects/a.md": "a\n", "projects/a copy.md": "earlier\n" };
  const taken = fakeStore({ files });
  assert.deepEqual(await duplicatePath(taken, caller("team"), "projects/a.md"), {
    ok: true,
    from: "projects/a.md",
    to: "projects/a copy 2.md",
    paths: ["projects/a copy 2.md"],
  });
  assert.equal(store_text(taken, "projects/a copy 2.md"), "a\n");
  assert.equal(store_text(taken, "projects/a copy.md"), "earlier\n", "the earlier copy is not touched");

  const free = fakeStore({ files: { "projects/a.md": "a\n" } });
  assert.deepEqual(await duplicatePath(free, caller("team"), "projects/a.md"), {
    ok: true,
    from: "projects/a.md",
    to: "projects/a copy.md",
    paths: ["projects/a copy.md"],
  });
});

test("Duplicate steps past a \"copy\" name held in other capitals, to the next one", async () => {
  const store = fakeStore({ files: { "projects/a.md": "a\n", "projects/A Copy.md": "earlier\n" } });
  const answer = await duplicatePath(store, caller("team"), "projects/a.md");
  assert.equal(answer.to, "projects/a copy 2.md");
});

test("a chat's note inside a copied folder is refused outside its chat, as it is on its own", async () => {
  const rules = [...RULES, { prefix: "tex", vis: "team" }];
  for (const [scope, to] of [["team", "design/x"], ["private", "design/x"], ["private", "projects/x"]]) {
    const store = fakeStore({ files: { "tex/a.md": "a\n", "tex/groups/one/plan.md": "the chat's\n" }, rules });
    const answer = await copyPath(store, caller(scope, ["@#chat-one-row", "@design"]), "tex", to);
    assert.equal(answer.code, "copy_not_allowed", `${scope} ${to}`);
    assert.deepEqual(store.log, [], "nothing was written");
  }
});

test("a folder copied into one that is there keeps to that folder's own list, and closes nothing", async () => {
  const rules = [...RULES, { prefix: "projects/d", vis: "@design" }, { prefix: "projects/p", vis: "private" }];
  const files = { "design/s/a.md": "a\n", "secret/s/a.md": "s\n", "projects/d/here.md": "d\n", "projects/p/here.md": "p\n" };
  const editor = fakeStore({ files, rules });
  assert.equal((await copyPath(editor, caller("team", ["@design"]), "design/s", "projects/d")).ok, true);
  const owner = fakeStore({ files, rules });
  assert.equal((await copyPath(owner, caller("private"), "secret/s", "projects/p")).ok, true);
  assert.deepEqual(rowWrites(owner), []);
});

test("duplicateNames yields \"x copy\", \"x copy 2\", \"x copy 3\" beside the note, and at the top level", () => {
  const names = duplicateNames("projects/x.md")();
  assert.deepEqual([names.next().value, names.next().value, names.next().value], [
    "projects/x copy.md",
    "projects/x copy 2.md",
    "projects/x copy 3.md",
  ]);
  const top = duplicateNames("x.md")();
  assert.deepEqual([top.next().value, top.next().value, top.next().value], ["x copy.md", "x copy 2.md", "x copy 3.md"]);
  const bare = duplicateNames("projects/notes")();
  assert.equal(bare.next().value, "projects/notes copy", "a name with no extension keeps none");
});

test("a copy that landed still answers ok when its audit entry cannot be written", async () => {
  const store = fakeStore({ files: { "projects/a.md": "a\n" }, throwOnAudit: true });
  const answer = await copyPath(store, caller("team"), "projects/a.md", "projects/b.md");
  assert.deepEqual(answer, { ok: true, from: "projects/a.md", to: "projects/b.md", paths: ["projects/b.md"] });
  assert.equal(store_text(store, "projects/b.md"), "a\n");
});

test("a plumbing path, a source the same as its destination, or a folder into itself is refused, and nothing is put", async () => {
  const store = fakeStore({ files: { "projects/a.md": "a\n", "projects/set/b.md": "b\n" } });
  for (const [from, to] of [[".context/x.md", "projects/b.md"], ["projects/a.md", ".context/x.md"], ["projects/a.md", "projects/a.md"], ["/", "projects/b.md"], ["projects/set", "projects/set/in"]]) {
    assert.deepEqual(await copyPath(store, caller("private"), from, to), { ok: false, code: "invalid_path" });
  }
  assert.deepEqual(store.log, []);
});

const COPY_REFUSED = { ok: false, code: "copy_not_allowed", message: "You can't copy this here, because some people here can't open the original." };
const CHAT_REFUSED = { ok: false, code: "copy_not_allowed", message: "You can't copy this here, because some people here aren't in its group chat." };

test("in a team folder an owner's copy of a note not open to the team is private, and anybody else's is refused", async () => {
  for (const [path, overrides] of [["projects/a.md", [["projects/a.md", "@design"]]], ["design/a.md", []]]) {
    const owned = fakeStore({ files: { [path]: "a\n" }, overrides });
    assert.equal((await copyPath(owned, caller("private", ["@design"]), path, "projects/b.md")).ok, true);
    assert.deepEqual(rowWrites(owned).map(({ path: at, tier, opts }) => [at, tier, opts.newOnly]), [["projects/b.md", "private", true]]);
    assert.equal(putsTo(owned, "projects/b.md")[0].options.tier, "private");
    const theirs = fakeStore({ files: { [path]: "a\n" }, overrides });
    assert.deepEqual(await copyPath(theirs, caller("team", ["@design"]), path, "projects/b.md"), COPY_REFUSED);
    assert.deepEqual(theirs.log, [], "nothing put, no row written");
  }
});

test("in a folder with a list, whoever is on it copies there, and the copy takes the folder's list", async () => {
  const store = fakeStore({ files: { "projects/a.md": "a\n", "design/b.md": "b\n" } });
  assert.equal((await copyPath(store, caller("team", ["@design"]), "projects/a.md", "design/a.md")).ok, true);
  assert.equal((await duplicatePath(store, caller("team", ["@design"]), "design/b.md")).to, "design/b copy.md");
  assert.deepEqual(rowWrites(store), []);
  assert.deepEqual(await copyPath(store, caller("team"), "projects/a.md", "design/c.md"), { ok: false, code: "forbidden" });
  // A setting left at a free name is somebody else's.
  const left = fakeStore({ files: { "projects/a.md": "a\n" }, overrides: [["projects/b.md", "team"]] });
  assert.deepEqual(await copyPath(left, caller("team"), "projects/a.md", "projects/b.md"), { ok: false, code: "forbidden" });
});

test("a group chat's note is copied within its chat alone, by an owner too, and one copied in opens to the chat", async () => {
  const files = { "tex/groups/one/plan.md": "plan\n", "projects/a.md": "a\n", "secret/s.md": "s\n" };
  const store = fakeStore({ files });
  const both = ["@#chat-one-row", "@#chat-two-row"];
  assert.equal((await copyPath(store, caller("team", ["@#chat-one-row"]), "tex/groups/one/plan.md", "tex/groups/one/two.md")).ok, true);
  assert.deepEqual(await copyPath(store, caller("private", both), "tex/groups/one/plan.md", "projects/b.md"), CHAT_REFUSED);
  assert.deepEqual(await copyPath(store, caller("private", both), "tex/groups/one/plan.md", "tex/groups/two/b.md"), CHAT_REFUSED);
  assert.equal((await copyPath(store, caller("private", both), "secret/s.md", "tex/groups/one/s.md")).ok, true);
  assert.deepEqual(rowWrites(store), []);
  // An owner who isn't in the chat is told it is not there.
  assert.deepEqual(await copyPath(store, caller("private"), "tex/groups/one/plan.md", "projects/c.md"), { ok: false, code: "not_found" });
  assert.deepEqual(await copyPath(store, caller("private"), "projects/a.md", "tex/groups/one/a.md"), { ok: false, code: "forbidden" });
});

test("a file that is no note is copied as its bytes, with its type, or as an attachment where a store may not write it", async () => {
  const bytes = new Uint8Array([0x89, 0x50, 0xff, 0x00, 0xfe]);
  const store = fakeStore({ files: { "projects/set/a.png": bytes, "projects/set/b.bin": bytes, "projects/set/c.md": "c\n" } });
  store.types.set("projects/set/a.png", "image/png");
  store.types.set("projects/set/b.bin", "text/html");
  const answer = await copyPath(store, caller("team"), "projects/set", "projects/set 2");
  assert.deepEqual(answer, { ok: true, from: "projects/set", to: "projects/set 2", paths: ["projects/set 2/a.png", "projects/set 2/b.bin", "projects/set 2/c.md"] });
  assert.deepEqual(store.objects.get("projects/set 2/a.png"), bytes);
  assert.equal(store.types.get("projects/set 2/a.png"), "image/png");
  assert.equal(store.types.get("projects/set 2/b.bin"), "application/octet-stream");
  assert.equal(store.types.has("projects/set 2/c.md"), false);
});

test("a folder's hidden notes are left out with no word of them, and a folder of nothing else is not there", async () => {
  const files = { "projects/set/a.md": "a\n", "projects/set/held.md": "secret\n" };
  const store = fakeStore({ files, overrides: [["projects/set/held.md", "private"]] });
  const answer = await copyPath(store, caller("team"), "projects/set", "projects/new");
  assert.deepEqual(answer, { ok: true, from: "projects/set", to: "projects/new", paths: ["projects/new/a.md"] });
  assert.doesNotMatch(JSON.stringify(store.log), /held/);
  const closed = fakeStore({ files: { "projects/set/held.md": "secret\n" }, overrides: [["projects/set/held.md", "private"]] });
  assert.deepEqual(await copyPath(closed, caller("team"), "projects/set", "projects/new"), await copyPath(closed, caller("team"), "projects/none", "projects/new"));
});

test("an owner's folder copy closes the held-back subfolder first, and each held-back note before its own text", async () => {
  const files = { "projects/set/a.md": "a\n", "projects/set/held.md": "h\n", "projects/set/in/deep.md": "d\n" };
  const store = fakeStore({ files, rules: [...RULES, { prefix: "projects/set/in", vis: "@design" }], overrides: [["projects/set/held.md", "private"]] });
  assert.equal((await copyPath(store, caller("private", ["@design"]), "projects/set", "projects/new")).ok, true);
  const order = store.log.filter(({ key }) => key === undefined || key.startsWith("projects/"));
  assert.deepEqual([order[0].op, order[0].path, order[0].tier, order[0].opts], ["setTier", "projects/new/in", "private", { folder: true, newOnly: true }]);
  assert.deepEqual(rowWrites(store).map(({ path }) => path), ["projects/new/in", "projects/new/held.md"], "what the folder holds back needs no setting of its own");
  const at = (op, name) => order.findIndex((entry) => entry.op === op && (entry.path ?? entry.key) === name);
  assert.ok(at("setTier", "projects/new/held.md") < at("put", "projects/new/held.md"));
  assert.equal(putsTo(store, "projects/new/in/deep.md")[0].options.tier, "private");
  assert.equal(putsTo(store, "projects/new/a.md")[0].options.tier, "team");
});

test("one name taken stops the whole copy before it starts; one taken while it runs is named and not touched", async () => {
  const files = { "projects/set/a.md": "a\n", "projects/set/b.md": "b\n" };
  const before = fakeStore({ files: { ...files, "projects/new/b.md": "theirs\n" } });
  assert.deepEqual(await copyPath(before, caller("team"), "projects/set", "projects/new"), { ok: false, code: "taken", message: "Something already exists at projects/new/b.md." });
  assert.deepEqual(before.log, []);
  const during = fakeStore({ files, conflictAt: "projects/new/b.md" });
  assert.deepEqual(await copyPath(during, caller("team"), "projects/set", "projects/new"), { ok: false, code: "taken", message: "Something already exists at projects/new/b.md." });
  // A note that took the name of a copy about to be closed keeps its own access.
  const closing = fakeStore({ files: { "secret/a.md": "a\n" }, tierAnswer: () => ({ ok: false, code: "TAKEN" }) });
  assert.equal((await copyPath(closing, caller("private"), "secret/a.md", "projects/a.md")).code, "taken");
  assert.deepEqual(putsTo(closing, "projects/a.md"), []);
  // One that could not be closed is not written.
  const refused = fakeStore({ files: { "secret/a.md": "a\n" }, tierAnswer: () => ({ ok: false, code: "PENDING_FULL" }) });
  await assert.rejects(copyPath(refused, caller("private"), "secret/a.md", "projects/a.md"));
  assert.deepEqual(putsTo(refused, "projects/a.md"), []);
});

test("a name that differs only in capitals from one there is taken", async () => {
  const store = fakeStore({ files: { "projects/a.md": "a\n", "projects/Plan.md": "p\n" } });
  assert.equal((await copyPath(store, caller("team"), "projects/a.md", "projects/plan.md")).code, "taken");
  assert.deepEqual(putsTo(store, "projects/plan.md"), []);
});

test("a folder past the most one copy takes is refused, and nothing is copied", async () => {
  const files = Object.fromEntries(Array.from({ length: COPY_FILES + 1 }, (_, n) => [`projects/set/${n}.md`, "x"]));
  const store = fakeStore({ files });
  assert.equal((await copyPath(store, caller("team"), "projects/set", "projects/new")).code, "too_large");
  assert.deepEqual(store.log, []);
});

test("Duplicate steps over a name only a hidden note, or a folder, has", async () => {
  const hidden = fakeStore({ files: { "projects/a.md": "a\n", "projects/a copy.md": "h\n" }, overrides: [["projects/a copy.md", "private"]] });
  assert.equal((await duplicatePath(hidden, caller("team"), "projects/a.md")).to, "projects/a copy 2.md");
  const folder = fakeStore({ files: { "projects/a.md": "a\n", "projects/a copy.md/in.md": "f\n" } });
  assert.equal((await duplicatePath(folder, caller("team"), "projects/a.md")).to, "projects/a copy 2.md");
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, n) => [`projects/a copy${n === 0 ? "" : ` ${n + 1}`}.md`, "c"]));
  assert.equal((await duplicatePath(fakeStore({ files: { "projects/a.md": "a\n", ...many } }), caller("team"), "projects/a.md")).to, "projects/a copy 61.md");
  assert.deepEqual(await duplicatePath(hidden, caller("team"), "secret/x.md"), { ok: false, code: "not_found" });
});

test("a folder's projects each get a number of their own, in one ask", async () => {
  const store = counted(fakeStore({ files: { "projects/menu/about.md": MENU, "projects/menu/tasting/about.md": MENU.replace("SUPA-12", "SUPA-13"), "projects/menu/notes.md": "# Notes\n" } }));
  assert.equal((await copyPath(store, caller("team"), "projects/menu", "projects/menu 2")).ok, true);
  const ids = ["about.md", "tasting/about.md"].map((name) => /^id: (.*)$/m.exec(store.objects.get(`projects/menu 2/${name}`))[1]);
  assert.deepEqual(ids.sort(), ["SUPA-41", "SUPA-42"]);
  assert.equal(store.objects.get("projects/menu 2/notes.md"), "# Notes\n");
  assert.equal(store.asks.filter(({ ask }) => ask === "projectIdNext").length, 1);
});

// --- The route (`handleFileOp`, as the gateway serves it) ----------------------------------------------------------

const TEAM = { scope: "team", grantedGroups: new Set(), actorUserId: "user_1", scopes: [SCOPE_READ, SCOPE_WRITE] };

/** The request's store with the object's client, which must never be asked for a copy. */
function routeStore(files, { home = "object", behind = false } = {}) {
  const store = fakeStore({ files });
  const objectCalls = [];
  const record = (op) => async () => (objectCalls.push(op), { ok: false, code: "NOT_FOUND" });
  store.objectReading = {
    client: { rows: store.objectReading.client.rows, write: { trash: record("trash"), restore: record("restore"), move: record("move") } },
    home,
    behind,
  };
  store.objectCalls = objectCalls;
  return store;
}

const post = (path, body) =>
  new Request(`https://gateway.example${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("POST /files/copy in an object-home workspace answers the app's moved shape, and the object is not asked", async () => {
  const store = routeStore({ "projects/a.md": "a\n" });
  const response = await handleFileOp(post("/files/copy", { from: "projects/a.md", to: "projects/b.md" }), "/files/copy", store, TEAM);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { kind: "moved", from: "projects/a.md", to: "projects/b.md", paths: ["projects/b.md"] });
  assert.equal(store_text(store, "projects/b.md"), "a\n");
  assert.deepEqual(store.objectCalls, []);
});

test("POST /files/copy refuses a body key it does not take with 400, and copies nothing", async () => {
  const store = routeStore({ "projects/a.md": "a\n" });
  const response = await handleFileOp(
    post("/files/copy", { from: "projects/a.md", to: "projects/b.md", expectedEtag: "e1" }),
    "/files/copy",
    store,
    TEAM,
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_path" });
  assert.deepEqual(store.log.filter((entry) => entry.op === "put"), []);
});

test("a workspace not served by its object answers 409 not_object without touching the store", async () => {
  for (const options of [{ home: "bucket" }, { home: "dual" }, { home: "object", behind: true }]) {
    const store = routeStore({ "projects/a.md": "a\n" }, options);
    const reads = [];
    const get = store.get;
    store.get = async (key) => (reads.push(key), get(key));
    const response = await handleFileOp(post("/files/copy", { from: "projects/a.md", to: "projects/b.md" }), "/files/copy", store, TEAM);
    assert.equal(response.status, 409, JSON.stringify(options));
    assert.deepEqual(await response.json(), { error: "not_object" });
    assert.deepEqual(reads, [], JSON.stringify(options));
    assert.deepEqual(store.log, [], JSON.stringify(options));
  }
});

test("a copy's refusals keep the control plane's statuses: not_found 404, taken 409", async () => {
  const hidden = routeStore({ "secret/a.md": "x\n", "projects/b.md": "y\n" });
  const missing = await handleFileOp(post("/files/copy", { from: "secret/a.md", to: "projects/b.md" }), "/files/copy", hidden, TEAM);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "not_found" });

  const taken = routeStore({ "projects/a.md": "x\n", "projects/b.md": "y\n" });
  const answer = await handleFileOp(post("/files/copy", { from: "projects/a.md", to: "projects/b.md" }), "/files/copy", taken, TEAM);
  assert.equal(answer.status, 409);
  assert.deepEqual(await answer.json(), { error: "taken", message: "Something already exists at projects/b.md." });
});

test("a refusal the person can act on carries its words: copy_not_allowed 403, too_large 409", async () => {
  const chat = routeStore({ "tex/groups/one/plan.md": "x\n" });
  const answer = await handleFileOp(post("/files/copy", { from: "tex/groups/one/plan.md", to: "projects/b.md" }), "/files/copy", chat, { ...TEAM, grantedGroups: new Set(["@#chat-one-row"]) });
  assert.equal(answer.status, 403);
  assert.deepEqual(await answer.json(), { error: "copy_not_allowed", message: CHAT_REFUSED.message });
  const big = routeStore(Object.fromEntries(Array.from({ length: COPY_FILES + 1 }, (_, n) => [`projects/set/${n}.md`, "x"])));
  const large = await handleFileOp(post("/files/copy", { from: "projects/set", to: "projects/new" }), "/files/copy", big, TEAM);
  assert.equal(large.status, 409);
  assert.equal((await large.json()).error, "too_large");
});

test("a workspace at its plan's note cap answers its own words, not that it should be tried again", async () => {
  const store = routeStore({ "projects/a.md": "x\n" });
  store.put = async () => { throw new NoteCapReached(20); };
  const answer = await handleFileOp(post("/files/duplicate", { path: "projects/a.md" }), "/files/duplicate", store, TEAM);
  assert.equal(answer.status, 403);
  assert.deepEqual(await answer.json(), { error: "note_cap_reached", message: new NoteCapReached(20).message });
});

test("POST /files/duplicate answers the moved shape, and refuses any key but path", async () => {
  const store = routeStore({ "projects/a.md": "a\n" });
  const response = await handleFileOp(post("/files/duplicate", { path: "projects/a.md" }), "/files/duplicate", store, TEAM);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { kind: "moved", from: "projects/a.md", to: "projects/a copy.md", paths: ["projects/a copy.md"] });

  const extra = routeStore({ "projects/a.md": "a\n" });
  const refused = await handleFileOp(post("/files/duplicate", { path: "projects/a.md", to: "projects/z.md" }), "/files/duplicate", extra, TEAM);
  assert.equal(refused.status, 400);
  assert.deepEqual(extra.log, [], "nothing was read or put for a refused body");
});

test("a session with only read scope is refused 403 before anything is read", async () => {
  const store = routeStore({ "projects/a.md": "a\n" });
  const reader = { ...TEAM, scopes: [SCOPE_READ] };
  const copy = await handleFileOp(post("/files/copy", { from: "projects/a.md", to: "projects/b.md" }), "/files/copy", store, reader);
  assert.equal(copy.status, 403);
  const duplicate = await handleFileOp(post("/files/duplicate", { path: "projects/a.md" }), "/files/duplicate", store, reader);
  assert.equal(duplicate.status, 403);
  assert.deepEqual(store.log, []);
});

/** The text at `key` in a fake store (the stored text, read back). */
function store_text(store, key) {
  return store.objects.get(key);
}

/** `store` with a workspace object that hands out numbers after 40, and what it was asked. */
function counted(store, answer = ({ count }) => ({ served: true, n: 41, ns: Array.from({ length: count }, (_, i) => 41 + i) })) {
  const asks = [];
  if (!store.objects.has(ENABLEMENT_KEY)) store.objects.set(ENABLEMENT_KEY, projectsOnFile());
  return Object.assign(store, { actor: { workspaceId: "ws_one", workspaceSlug: "supa" }, asks, objectFacts: async (ask) => (asks.push(ask), answer(ask)) });
}
const MENU = "---\nstatus: active\nid: SUPA-12\n---\n# Menu\n";

test("a copied project gets an ID of its own in the same step, and the original keeps its own", async () => {
  const store = counted(fakeStore({ files: { "projects/menu.md": MENU } }));
  assert.equal((await copyPath(store, caller("team"), "projects/menu.md", "projects/menu 2.md")).ok, true);
  assert.equal(store_text(store, "projects/menu 2.md"), MENU.replace("SUPA-12", "SUPA-41"));
  assert.equal(putsTo(store, "projects/menu 2.md").length, 1, "one write, never the shared ID first");
  assert.equal(store_text(store, "projects/menu.md"), MENU);
  assert.deepEqual((await duplicatePath(store, caller("team"), "projects/menu.md")).to, "projects/menu copy.md");
  assert.doesNotMatch(store_text(store, "projects/menu copy.md"), /SUPA-12/);
});

test("a copy that brings no project asks the object for nothing", async () => {
  const store = counted(fakeStore({ files: { "projects/a.md": "# A\n", "secret/ticket.md": "---\nid: ENG-42\n---\n" } }));
  await copyPath(store, caller("team"), "projects/a.md", "projects/b.md");
  await copyPath(store, caller("private"), "secret/ticket.md", "secret/ticket 2.md");
  assert.equal(store_text(store, "secret/ticket 2.md"), "---\nid: ENG-42\n---\n", "another tracker's id is its own");
  assert.deepEqual(store.asks, []);
});

test("a copy made while no number can be given keeps no ID, and with Projects off it stays exactly as it was", async () => {
  const down = counted(fakeStore({ files: { "projects/menu.md": MENU } }), () => { throw new Error("down"); });
  assert.equal((await copyPath(down, caller("team"), "projects/menu.md", "projects/b.md")).ok, true);
  assert.equal(store_text(down, "projects/b.md"), MENU.replace("id: SUPA-12\n", ""));
  const off = counted(fakeStore({ files: { "projects/menu.md": MENU, ".context/plugins/enabled.json": JSON.stringify({ version: 1, enabled: [], disabled: ["context-app-projects"] }) } }));
  await copyPath(off, caller("team"), "projects/menu.md", "projects/b.md");
  assert.equal(store_text(off, "projects/b.md"), MENU);
  assert.deepEqual(off.asks.filter(({ ask }) => ask === "projectIdNext"), []);
});

test("a refused copy takes no number", async () => {
  const store = counted(fakeStore({ files: { "projects/menu.md": MENU, "projects/b.md": "b\n", "secret/a.md": MENU } }));
  await copyPath(store, caller("team"), "projects/menu.md", "projects/b.md");
  await copyPath(store, caller("team"), "secret/a.md", "projects/c.md");
  assert.deepEqual(store.asks, []);
});
