/**
 * `search_notes` with `boost: "@name"` (`tools/search.js`, decided by the owner, 2026-11-19): every workspace the
 * person reaches is searched and fused by evidence, a boost only raises the named workspace's hits
 * (`fuseEverywhere`'s `boost`, `BOOST_FACTOR`), and the answer says which workspaces actually answered
 * (`Searched: ...`, last paragraph). A workspace the person is not a member of is never searched.
 *
 * Sabotage record (temporary local edits, reverted; each run fails the tests named):
 *   BOOST_FACTOR set to 1                                  → 2 fail: "BOOST_FACTOR is a modest multiplier…", "a boost lifts a hit just below the top…"
 *   `searched` built from `names` instead of who answered  → 1 fails: "a workspace whose open throws is not in Searched…"
 *   the Searched paragraph dropped                         → 3 fail: "a boosted search…", "a workspace whose open throws…", "a workspace the person is not a member of…"
 *   `boostBy` always `ranking.boostFactor`                  → 1 fails: "a first-person query takes mineBoostFactor…"
 *   `boostBy` always `mineBoostFactor` (no first-person test) → 2 fail: "…a query about shared work keeps boostFactor", "mineBoostFactor never weakens…"
 *   the `Math.max` with boostFactor dropped                  → 1 fails: "mineBoostFactor never weakens…"
 *   `staff` ignored (staffMineBoostFactor never read)        → 1 fails: "a staff caller takes staffMineBoostFactor…"
 *   `staff` ignored the other way (always staff)             → 2 fail: "a first-person query takes mineBoostFactor…", "…everyone else keeps mineBoostFactor"
 *   `staffCaller` counts a member of @context-lc as staff    → 1 fails: "staffCaller is an owner or editor of @context-lc…"
 *   `askerFirstPerson` ignored in fuseEverywhere              → 2 fail: "with askerFirstPerson on, the person's own 'my'…", "search_notes's asker_text reaches…"
 *   `askerFirstPerson` applied with the setting at 0          → 2 fail: "askerFirstPerson off (main): …", "search_notes's asker_text reaches…"
 *   dispatcher passes askerFirstPerson: true always          → 1 fails: "search_notes's asker_text reaches…"
 */

import test from "node:test";
import assert from "node:assert/strict";
import { BOOST_FACTOR, fuseEverywhere } from "../src/tools/search.js";
import { firstPersonQuery } from "../src/search/fuse.js";
import { FUSE_RANKING } from "../src/search/ranking.js";
import { staffCaller } from "../src/search/config/nodes.js";
import searchConfig from "../src/search/config/searchConfig.cjs";
import { callToolForSession } from "../src/tools/session.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const hit = (key, { wordRank = null, loose = false, meaningScore = null } = {}) => ({ key, title: key, snippets: [], wordRank, loose, meaningScore });
const keysOf = (fused) => fused.map((entry) => entry.key);

test("BOOST_FACTOR is a modest multiplier, above one", () => {
  assert.ok(BOOST_FACTOR > 1 && BOOST_FACTOR < 2, String(BOOST_FACTOR));
});

test("a boost lifts a hit just below the top of another list above it, and a big gap is not closed", () => {
  // Word ranks 0 and 1 are 1/61 and 1/62 apart by under two per cent: a 1.2 boost closes it.
  const near = () => [[hit("own.md", { wordRank: 0 })], [hit("@kiln/a.md", { wordRank: 1 })]];
  assert.deepEqual(keysOf(fuseEverywhere(near())), ["own.md", "@kiln/a.md"]);
  assert.deepEqual(keysOf(fuseEverywhere(near(), 12, { boost: new Set([1]) })), ["@kiln/a.md", "own.md"]);
  // Rank 20 is far below rank 0: the same boost does not carry it past.
  const far = () => [[hit("own.md", { wordRank: 0 })], [hit("@kiln/far.md", { wordRank: 20 })]];
  assert.deepEqual(keysOf(fuseEverywhere(far(), 12, { boost: new Set([1]) })), ["own.md", "@kiln/far.md"]);
});

test("a boost never removes or adds a hit, and an empty or absent boost changes nothing", () => {
  const lists = () => [
    [hit("own-1.md", { wordRank: 0 }), hit("own-2.md", { wordRank: 3, meaningScore: 0.6 })],
    [hit("@kiln/a.md", { wordRank: 1 }), hit("@kiln/b.md", { meaningScore: 0.7 }), hit("@kiln/c.md", { wordRank: 2, loose: true })],
    [hit("@x/d.md", { wordRank: 0, meaningScore: 0.5 })],
  ];
  const plain = fuseEverywhere(lists());
  const boosted = fuseEverywhere(lists(), 12, { boost: new Set([1]) });
  assert.deepEqual(keysOf(boosted).slice().sort(), keysOf(plain).slice().sort());
  assert.deepEqual(keysOf(fuseEverywhere(lists(), 12, { boost: new Set() })), keysOf(plain));
  assert.deepEqual(keysOf(fuseEverywhere(lists(), 12, { boost: null })), keysOf(plain));
});

test("a first-person query is one that says my, mine, me, myself or I, as a whole word", () => {
  for (const query of ["what are my goals for next year", "My notes on the book", "what did I write about pricing", "I'm looking for the rider", "notes I’ve kept", "remind me", "is this mine", "myself"]) {
    assert.equal(firstPersonQuery(query), true, query);
  }
  for (const query of ["team handbook for leaders", "product decisions", "myth of the team", "Miami trip", "item list", "", undefined, null, 5]) {
    assert.equal(firstPersonQuery(query), false, String(query));
  }
});

// A hit of the boosted list (1) twenty places below the other list's (0): 1.2 does not close the gap, 3 does.
const apart = () => [[hit("@team/shared.md", { wordRank: 0 })], [hit("@me/own.md", { wordRank: 20 })]];
const stronger = { ...FUSE_RANKING, mineBoostFactor: 3 };

test("a first-person query takes mineBoostFactor for a boosted workspace, and a query about shared work keeps boostFactor", () => {
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "my rider", boost: new Set([1]), ranking: stronger })), ["@me/own.md", "@team/shared.md"]);
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "the rider", boost: new Set([1]), ranking: stronger })), ["@team/shared.md", "@me/own.md"]);
  // Without a boost nothing moves, first person or not.
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "my rider", ranking: stronger })), ["@team/shared.md", "@me/own.md"]);
});

test("main's mineBoostFactor equals boostFactor, so main ranks a first-person query as before", () => {
  assert.equal(FUSE_RANKING.mineBoostFactor, FUSE_RANKING.boostFactor);
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "my rider", boost: new Set([1]) })), ["@team/shared.md", "@me/own.md"]);
});

test("mineBoostFactor never weakens a boost: below boostFactor, boostFactor holds", () => {
  const weak = { ...FUSE_RANKING, boostFactor: 3, mineBoostFactor: 1 };
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "my rider", boost: new Set([1]), ranking: weak })), ["@me/own.md", "@team/shared.md"]);
});

// SUPA-212 W2 (Steve Jobs, 2026-12-18): the stronger first-person boost goes to staff first.
const staffOnly = { ...FUSE_RANKING, mineBoostFactor: 1.2, staffMineBoostFactor: 3 };

test("a staff caller takes staffMineBoostFactor on a first-person query, and everyone else keeps mineBoostFactor", () => {
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "my rider", boost: new Set([1]), ranking: staffOnly, staff: true })), ["@me/own.md", "@team/shared.md"]);
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "my rider", boost: new Set([1]), ranking: staffOnly, staff: false })), ["@team/shared.md", "@me/own.md"]);
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "my rider", boost: new Set([1]), ranking: staffOnly })), ["@team/shared.md", "@me/own.md"]);
  // Staff or not, a query about shared work keeps boostFactor.
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "the rider", boost: new Set([1]), ranking: staffOnly, staff: true })), ["@team/shared.md", "@me/own.md"]);
});

test("the promoted staffMineBoostFactor (3) is what a staff caller ranks by; ranking is unchanged for everyone else", () => {
  assert.equal(FUSE_RANKING.staffMineBoostFactor, 3);
  assert.notEqual(FUSE_RANKING.staffMineBoostFactor, FUSE_RANKING.mineBoostFactor);
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "my rider", boost: new Set([1]), staff: true })), ["@me/own.md", "@team/shared.md"]);
});

test("staffCaller is an owner or editor of @context-lc, never a member or another workspace's editor", () => {
  assert.equal(staffCaller({ contexts: [{ name: "@me", current: true }, { name: "@context-lc", role: "editor" }] }), true);
  assert.equal(staffCaller({ contexts: [{ name: "@context-lc", role: "owner" }] }), true);
  assert.equal(staffCaller({ contexts: [{ name: "@me", current: true, role: "owner" }, { name: "@context-lc", role: "member" }] }), false);
  assert.equal(staffCaller({ contexts: [{ name: "@team", role: "editor" }] }), false);
  assert.equal(staffCaller({}), false);
  assert.equal(staffCaller(null), false);
});

// SUPA-212 W4 (Product 2026-12-20, CTO yes 2026-12-21): the person's own words decide first person when the model's
// query dropped the "I" ("Buy Back Your Time" for "what did I think of Buy Back Your Time").
const askerOn = { ...FUSE_RANKING, mineBoostFactor: 1.2, staffMineBoostFactor: 3, askerFirstPerson: 1 };

test("with askerFirstPerson on, the person's own 'my' gives the stronger boost when the query lost it", () => {
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "the rider", boost: new Set([1]), ranking: askerOn, staff: true, askerFirstPerson: true })), ["@me/own.md", "@team/shared.md"]);
  // A plain shared-work question (the person's words not first person) keeps boostFactor: the shared note stays first.
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "the rider", boost: new Set([1]), ranking: askerOn, staff: true, askerFirstPerson: false })), ["@team/shared.md", "@me/own.md"]);
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "the rider", boost: new Set([1]), ranking: askerOn, staff: true })), ["@team/shared.md", "@me/own.md"]);
  // Without a boost nothing moves.
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "the rider", ranking: askerOn, staff: true, askerFirstPerson: true })), ["@team/shared.md", "@me/own.md"]);
});

test("askerFirstPerson off (main): the person's words change nothing, the order is the query's alone", () => {
  assert.equal(FUSE_RANKING.askerFirstPerson, 0);
  const off = { ...askerOn, askerFirstPerson: 0 };
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "the rider", boost: new Set([1]), ranking: off, staff: true, askerFirstPerson: true })), ["@team/shared.md", "@me/own.md"]);
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "the rider", boost: new Set([1]), staff: true, askerFirstPerson: true })), ["@team/shared.md", "@me/own.md"]);
  // A draft from before the setting existed reads as off.
  const { askerFirstPerson: _gone, ...older } = askerOn;
  assert.deepEqual(keysOf(fuseEverywhere(apart(), 12, { query: "the rider", boost: new Set([1]), ranking: older, staff: true, askerFirstPerson: true })), ["@team/shared.md", "@me/own.md"]);
});

/** A workspace's notes as a store the search reads (as `searchEverywhere.test.mjs` builds them). */
function workspaceStore(notes, extra = {}) {
  const files = new Map(Object.entries(notes));
  const store = {
    async list({ prefix } = {}) {
      const objects = [...files.keys()]
        .filter((key) => !prefix || key.startsWith(prefix))
        .sort()
        .map((key) => ({ key, size: files.get(key).length, uploaded: new Date(0), etag: `e-${key}` }));
      return { objects, truncated: false };
    },
    async get(key) {
      if (!files.has(key)) return null;
      const body = files.get(key);
      return { etag: `e-${key}`, text: async () => body, size: body.length };
    },
    async head(key) {
      return files.has(key) ? { etag: `e-${key}`, size: files.get(key).length } : null;
    },
    ...extra,
  };
  return withPrivacyAuthority(withServedTree(store), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });
}

const KILN = "@kiln-guild";
const SESSION = { scope: "private", workspaceId: "ws-maya-home" };
const OWN_NOTES = { "resources/books/mentor-reading-list.md": "# Mentor reading list\n\nBooks for the mentor.\n" };
const KILN_NOTES = { "reading/kiln-guild-reading.md": "# Kiln guild reading\n\nThe reading list for the kiln guild meets on Thursdays.\n" };
// Every search goes through `callToolForSession`, the argument check included, as Tex's and a client's calls do.
const ask = (store, args) => callToolForSession({ name: "search_notes", arguments: args }, store, SESSION);
const askAsClient = ask;

/**
 * The person's own workspace (current) with the given other workspaces reachable. `openContext` opens a
 * workspace by name from `others`; a name in `broken` throws as an unavailable workspace does.
 */
function home({ others = { [KILN]: KILN_NOTES }, contexts = [KILN], broken = [], opened = [] } = {}) {
  return workspaceStore(OWN_NOTES, {
    contexts: [{ name: "@maya-home", current: true }, ...contexts.map((name) => ({ name }))],
    async openContext(name) {
      opened.push(name);
      if (broken.includes(name)) throw new Error("this workspace cannot be opened right now");
      if (!(name in others)) throw new Error("not a workspace this person reaches");
      return { session: { scope: "private", workspaceId: `ws-${name}` }, store: workspaceStore(others[name]) };
    },
  });
}

test("a boosted search still reaches the person's own note and the named workspace's trap note, and says where it searched", async () => {
  const out = await ask(home(), { query: "reading list", boost: "@kiln-guild" });
  const text = out.content[0].text;
  assert.ok(text.includes("resources/books/mentor-reading-list.md\n"), text);
  assert.ok(text.includes("@kiln-guild/reading/kiln-guild-reading.md\n"), text);
  assert.ok(text.endsWith("\n\nSearched: @maya-home, @kiln-guild."), text);
  assert.deepEqual(out.searched, ["@maya-home", "@kiln-guild"]);
  assert.equal(out.unreached, undefined);
});

test("a workspace whose open throws is not in Searched, is named as not reachable, and the rest still answer", async () => {
  const out = await ask(home({ contexts: [KILN, "@broken"], broken: ["@broken"] }), { query: "reading list", boost: "@kiln-guild" });
  const text = out.content[0].text;
  assert.ok(text.endsWith("\n\nSearched: @maya-home, @kiln-guild. Not reachable just now, so not searched: @broken."), text);
  assert.deepEqual(out.searched, ["@maya-home", "@kiln-guild"]);
  assert.deepEqual(out.unreached, ["@broken"]);
  assert.ok(text.includes("resources/books/mentor-reading-list.md\n"), "the own note still answers");
});

test("a workspace the person is not a member of is never searched, boosted or listed", async () => {
  const opened = [];
  const stranger = { "@stranger": { "reading/secret-reading-list.md": "# Secret reading list\n\nNot yours.\n" } };
  const store = home({ others: { ...stranger, [KILN]: KILN_NOTES }, opened });
  const out = await ask(store, { query: "reading list", boost: "@stranger" });
  const text = out.content[0].text;
  assert.ok(!text.includes("stranger"), text);
  assert.ok(!opened.includes("@stranger"), `opened: ${opened.join(", ")}`);
  assert.ok(text.endsWith("\n\nSearched: @maya-home, @kiln-guild."), text);
});

test("a one-workspace search with no boost is byte-identical to before: no Searched line", async () => {
  const store = workspaceStore(OWN_NOTES, { contexts: [{ name: "@maya-home", current: true }] });
  const out = await askAsClient(store, { query: "reading list" });
  const text = out.content[0].text;
  assert.ok(text.startsWith("1 matching note"), text);
  assert.ok(!text.includes("Searched:"), text);
  assert.ok(!text.includes("Not reachable"), text);
  assert.deepEqual(out.searched, ["@maya-home"]);
});

test("a search scoped with context searches that one workspace only, as before", async () => {
  const out = await askAsClient(home(), { query: "reading list", context: KILN });
  const text = out.content[0].text;
  assert.ok(text.includes("reading/kiln-guild-reading.md\n"), text);
  assert.ok(!text.includes("mentor-reading-list.md"), text);
  assert.ok(!text.includes("Searched:"), text);
});

// SUPA-212 W4: the model searched "buy back your time" for a person who asked what they thought of it. `asker_text` goes
// through the tool's argument check and the dispatcher into "Merge across workspaces" as one yes or no.
const BOOK_OWN = { "books/buy-back-notes.md": "# Thoughts\n\nOn buy back your time: delegate more.\n" };
const BOOK_TEAM = { "library/buy-back-your-time.md": "# Buy Back Your Time\n\nBuy back your time, the book. Buy back your time summary.\n" };
const withAsker = (on) => ({
  ...searchConfig.SEARCH_CONFIG,
  nodes: searchConfig.SEARCH_CONFIG.nodes.map((node) => (node.id === "fuse" ? { ...node, settings: { ...node.settings, mineBoostFactor: 10, askerFirstPerson: on } } : node)),
});
const bookSearch = async (on, askerText) => {
  const store = home({ others: { "@team": BOOK_TEAM }, contexts: ["@team"] });
  const own = workspaceStore(BOOK_OWN, { contexts: store.contexts, openContext: store.openContext });
  own.searchConfig = withAsker(on);
  const out = await ask(own, { query: "buy back your time", boost: "@maya-home", ...(askerText === undefined ? {} : { asker_text: askerText }) });
  return out.content[0].text.split("\n").filter((line) => line.endsWith(".md"));
};

test("search_notes's asker_text reaches the ranking: with the setting on, the person's 'I' puts their own note first", async () => {
  const own = "books/buy-back-notes.md";
  const shared = "@team/library/buy-back-your-time.md";
  assert.deepEqual(await bookSearch(1, "what did I think of buy back your time"), [own, shared]);
  // A plain question about shared work, or no asker text: the query alone decides, and the shared note stays first.
  assert.deepEqual(await bookSearch(1, "what does the team say about buy back your time"), [shared, own]);
  assert.deepEqual(await bookSearch(1, undefined), [shared, own]);
  // The setting off: the person's words change nothing.
  assert.deepEqual(await bookSearch(0, "what did I think of buy back your time"), [shared, own]);
});

test("asker_text is checked like any argument: a string of at most 4,000 characters", async () => {
  const store = workspaceStore(OWN_NOTES, { contexts: [{ name: "@maya-home", current: true }] });
  const long = await ask(store, { query: "reading list", asker_text: "my ".repeat(1400) });
  assert.equal(long.isError, true, JSON.stringify(long));
  const wrong = await ask(store, { query: "reading list", asker_text: 5 });
  assert.equal(wrong.isError, true, JSON.stringify(wrong));
});
