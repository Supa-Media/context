/**
 * The rerank step (`src/search/rerank.js`, `rerank` in searchConfig.json, the last rank before the answer): the
 * finished list's first notes read beside the query by a cross-encoder, each by its path, title, opening and snippet, and put
 * in the model's order by how much surer it is. Reads only notes the search found, and the list stands when the model fails
 * or is slow.
 *
 * Sabotage record (temporary local edits, reverted, 2026-12-30):
 *   byAnswer comparing scores alone, not places               "near-equal scores keep the search's order…" fails
 *   rerankNotes ignoring `side`                                "a named workspace's notes keep the places…" fails
 *   rerankText dropping the path or the opening                "each note is read by its path, title…" fails
 *   rerankStep reading every opening from this workspace       "across workspaces, one call reads every note…" fails
 *   rerankStep reading a hit's workspace off its key           "a folder named like a workspace…" fails
 *   rerankStep reading openings without canSee                 "an opening is read only while…" fails
 *   scoreTexts reading its scores back from KNOWN              "a full score memory never loses…" fails
 *   fuseStep handing on no spare notes                         "a note crowded out…" fails
 *   rerankStep not cutting the list back                       "a note crowded out…" fails
 *   answerStep keeping the merge's `crossWorkspace`            "a spare note climbs on…" fails
 *   visibleStep ignoring `leaves`                              "a spare note climbs on…" fails
 *   toolSearchNotes not passing `leaves`                       "a search aimed nowhere…" fails
 *   fuseStep dropping `private` from spare notes               "a spare note climbs on…" fails
 *   answerStep leaving `spare` in                              "a note crowded out…" fails
 *   rerankStep without its timer                               "a model slower than rerankWait…" fails
 */
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { RERANK_MODEL, byAnswer, forgetRerankScores, readOpenings, rerankNotes, rerankScores, rerankText } from "../src/search/rerank.js";
import { SEARCH_NODES } from "../src/search/config/nodes.js";
import { laySavePhase } from "../src/mcp/phase.js";
import { mcpEntry } from "../src/mcp/mcpEntryPoint.js";
import { findNotes, toolSearchNotes } from "../src/tools/search.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";
import searchConfig from "../src/search/config/searchConfig.cjs";

const { SEARCH_CONFIG } = searchConfig;
const NODE = SEARCH_CONFIG.nodes.find((n) => n.id === "rerank");
const settings = { rerankTop: 3, rerankWeight: 3, rerankChars: 900 };
const notes = ["a", "b", "c", "d"].map((key) => ({ hit: { key: `${key}.md`, title: key, snippets: [`text ${key}`] }, path: `${key}.md`, opening: `opens ${key}`, side: false }));
const keys = (hits) => hits.map((hit) => hit.key);
const aiScoring = (scoreOf) => ({
  calls: [],
  async run(model, input) {
    this.calls.push({ model, input });
    return { response: input.contexts.map(({ text }, id) => ({ id, score: Array.isArray(scoreOf) ? scoreOf[id] : scoreOf(text) })) };
  },
});
beforeEach(() => forgetRerankScores());

test("the note the model is much surer of leads, and notes past rerankTop stay after them", async () => {
  const ai = aiScoring([0.1, 0.2, 0.99]);
  const { hits, reranked } = await rerankNotes(ai, "find c", notes, settings);
  assert.deepEqual(keys(hits), ["c.md", "b.md", "a.md", "d.md"]);
  assert.equal(ai.calls.length, 1);
  assert.equal(ai.calls[0].model, RERANK_MODEL);
  assert.deepEqual({ calls: reranked.calls, read: reranked.read }, { calls: 1, read: 3 });
});

test("near-equal scores keep the search's order, and weight 0 keeps it whatever the scores", () => {
  assert.deepEqual(byAnswer(["a", "b", "c"], [0.9, 0.91, 0.2], 3), ["a", "b", "c"]);
  assert.deepEqual(byAnswer(["a", "b", "c"], [0.9, 0.99, 0.2], 3), ["b", "a", "c"]);
  assert.deepEqual(byAnswer(["a", "b", "c"], [0, 0.5, 1], 0), ["a", "b", "c"]);
  assert.deepEqual(byAnswer(["a", "b"], [1, 1], 5), ["a", "b"], "a score of exactly 0 or 1 is no infinity");
});

test("each note is read by its path, title, opening and plain snippets, cut to rerankChars", async () => {
  const note = { path: "projects/instant-pages/about.md", opening: "Pages open at once.", title: "About", snippets: ["the **page** opens"] };
  const text = rerankText(note, 900);
  assert.ok(text.startsWith("projects / instant pages / about\nAbout\nPages open at once.\n"), text);
  assert.equal(rerankText(note, 20).length, 20);
  assert.equal(rerankText({ path: "x.md" }, 900), "x", "a note that could not be read is read by its path");
});

test("a failing model, one that answers out of shape, or none leaves the list, and says why", async () => {
  const order = ["a.md", "b.md", "c.md", "d.md"];
  const failed = await rerankNotes({ async run() { throw new Error("down"); } }, "q", notes, settings);
  assert.deepEqual([keys(failed.hits), failed.reranked.skipped], [order, "the reranker failed"]);
  const short = { async run() { return { response: [{ id: 0, score: 1 }] }; } };
  assert.equal(await rerankScores(short, "q", ["a", "b"]), null);
  assert.deepEqual(keys((await rerankNotes(short, "q", notes, settings)).hits), order);
  assert.equal((await rerankNotes(null, "q", notes, settings)).reranked.skipped, "no model here");
  assert.equal((await rerankNotes(aiScoring([1]), "q", notes.slice(0, 1), settings)).reranked.skipped, "fewer than two notes");
});

test("a query and text already scored in this isolate is not sent again", async () => {
  const ai = aiScoring([0.3, 0.7, 0.5]);
  const first = await rerankNotes(ai, "find c", notes, settings);
  const again = await rerankNotes(ai, "find c", notes, settings);
  assert.equal(ai.calls.length, 1);
  assert.equal(again.reranked.calls, 0);
  assert.deepEqual(keys(again.hits), keys(first.hits));
});

test("a full score memory never loses a score this list needs", async () => {
  const ai = aiScoring((text) => (text.includes("opens c") ? 0.99 : 0.1));
  await rerankNotes(ai, "find c", notes, settings);
  // 1,199 more: the memory (1,200) keeps only c's score, the oldest, which goes as soon as a new one is remembered.
  const many = (j) => Array.from({ length: j < 29 ? 40 : 39 }, (_, i) => ({ hit: { key: `${i}.md`, title: `${j}-${i}` }, path: `${i}.md`, opening: "", side: false }));
  for (let j = 0; j < 30; j++) await rerankNotes(ai, "other", many(j), { ...settings, rerankTop: 40 });
  const edited = notes.map((note, i) => (i === 0 ? { ...note, opening: "edited" } : note));
  assert.deepEqual(keys((await rerankNotes(ai, "find c", edited, settings)).hits), ["c.md", "a.md", "b.md", "d.md"]);
});

test("a named workspace's notes keep the places the boost gave them, each side in the model's order", async () => {
  const sided = notes.slice(0, 4).map((note, i) => ({ ...note, side: i < 2 }));
  const { hits } = await rerankNotes(aiScoring([0.1, 0.5, 0.2, 0.99]), "my plan", sided, { ...settings, rerankTop: 4 });
  assert.deepEqual(keys(hits), ["b.md", "a.md", "d.md", "c.md"]);
});

test("openings are read in one call to the object, and a store off its object reads each note", async () => {
  const asked = [];
  const object = {
    objectMeaning: {
      async meaningSnippets(asks, chars) {
        asked.push({ asks, chars });
        return { served: true, snippets: { "a.md": { title: "A", snippets: ["a opens"] }, "b.md": null } };
      },
    },
  };
  const got = await readOpenings(object, ["a.md", "b.md"], 500);
  assert.deepEqual(asked, [{ asks: [{ path: "a.md", chunk: 0 }, { path: "b.md", chunk: 0 }], chars: 500 }]);
  assert.deepEqual([...got], [["a.md", "a opens"], ["b.md", ""]]);
  const bodies = { "a.md": "---\ntitle: A\n---\nAlpha opens here and goes on." };
  const bucket = { async get(path) { if (path === "down.md") throw new Error("down"); return bodies[path] ? { text: async () => bodies[path] } : null; } };
  assert.deepEqual([...(await readOpenings(bucket, ["a.md", "gone.md", "down.md"], 11))], [["a.md", "Alpha opens"], ["gone.md", ""], ["down.md", ""]]);
  assert.equal((await readOpenings(bucket, ["a.md"], 0)).size, 0, "leadChars 0 reads nothing");
});

/** A workspace's notes as a store the search reads. */
function scanned(files, extra = {}) {
  const held = new Map(Object.entries(files));
  return {
    async list({ prefix } = {}) {
      return { objects: [...held.keys()].filter((key) => !prefix || key.startsWith(prefix)).sort().map((key) => ({ key, size: held.get(key).length, uploaded: new Date(0), etag: `e-${key}` })), truncated: false };
    },
    async get(key) { return held.has(key) ? { etag: `e-${key}`, text: async () => held.get(key), size: held.get(key).length } : null; },
    async head(key) { return held.has(key) ? { etag: `e-${key}`, size: held.get(key).length } : null; },
    ...extra,
  };
}

/** The step on a finished list: `bodies` by workspace, this one "@me". */
const storeOf = (bodies) => ({ async get(path) { return bodies[path] ? { text: async () => bodies[path] } : null; } });
const open = { scope: "private", rules: [], overrides: new Map() };
function step(input, { ai, over = {} }) {
  const opened = new Map([
    ["@me", { ...open, store: storeOf({ "plan.md": "# Plan\n\nMine opens.", "same.md": "# Same\n\nMine too." }) }],
    ["@ops", { ...open, store: storeOf({ "same.md": "# Same\n\nTheirs opens." }) }],
  ]);
  const store = { ai, contexts: [{ name: "@me", current: true }] };
  return SEARCH_NODES.rerank(input, { node: { ...NODE, settings: { ...NODE.settings, ...over } }, ctx: { store, opened } });
}
const fused = [["@me", "plan.md"], ["@me", "same.md"], ["@ops", "same.md"]].map(([name, path]) => ({ key: name === "@me" ? path : `${name}/${path}`, title: "T", snippets: [], from: { name, path } }));

test("across workspaces, one call reads every note shown, each opening from its own workspace", async () => {
  const ai = aiScoring((text) => (/Theirs/.test(text) ? 0.99 : 0.1));
  const out = await step({ query: "q", answer: { hits: fused, matchCount: 7, searched: ["@me", "@ops"] } }, { ai });
  assert.equal(ai.calls.length, 1);
  assert.deepEqual(ai.calls[0].input.contexts.map(({ text }) => text), ["plan\nT\nMine opens.", "same\nT\nMine too.", "same\nT\nTheirs opens."]);
  assert.deepEqual(keys(out.answer.hits), ["@ops/same.md", "plan.md", "same.md"]);
  assert.equal(out.answer.matchCount, 7, "the rest of the answer is as it was");
  // With this workspace named, its notes stay above the other's.
  const boosted = await step({ query: "q", boost: "@ME", answer: { hits: fused } }, { ai });
  assert.deepEqual(keys(boosted.answer.hits), ["plan.md", "same.md", "@ops/same.md"]);
});

test("a folder named like a workspace is never read as that workspace: a note held back there stays unread", async () => {
  // The person's own folder "@ops" holds a decoy at the path of a note @ops keeps private from them.
  const HELD = "The renewal is APPROVED";
  const seen = [];
  const note = (body) => withPrivacyAuthority(withServedTree(scanned({ "team/x.md": "# X\n\nrenewal here", "private/plan.md": `# P\n\n${body}` })), {
    rules: { etag: "r", accessVersion: 1, folders: [{ prefix: "team", visibility: "team" }, { prefix: "private", visibility: "private" }], notes: [] },
  });
  const search = async (body) => {
    forgetRerankScores();
    const mine = withPrivacyAuthority(
      withServedTree(scanned({ "a.md": "# A renewal\n\nrenewal a", "@ops/private/plan.md": `# Q\n\nMine opens.\n\n${"Other words here. ".repeat(60)}\n\nrenewal mine` }, {
        ai: aiScoring((text) => (seen.push(text), text.includes(HELD) ? 0.99 : 0.1)),
        contexts: [{ name: "@me", current: true, role: "owner" }, { name: "@ops", role: "member" }],
        openContext: async () => ({ session: { scope: "team" }, store: note(body) }),
      })),
      { rules: { etag: "r", accessVersion: 1, folders: [], notes: [] } },
    );
    return (await findNotes(mine, "private", [], new Map(), "renewal", "")).hits;
  };
  const held = await search(HELD);
  assert.ok(seen.length >= 3 && !seen.some((text) => text.includes(HELD)), "its text never reaches the model");
  assert.ok(seen.some((text) => text.includes("Mine opens.")), "the person's own note is read as theirs");
  assert.deepEqual(keys(held), keys(await search("Nothing here")), "and the order says nothing about it");
  assert.ok(held.every((hit) => !("from" in hit)), "where a hit lives is not part of the answer");
});

test("a note crowded out of the list by other workspaces is read and can climb onto it; the rest never leave the search", async () => {
  // Fourteen notes hold the word more plainly than the one asked about, over two workspaces; the list shows twelve.
  const crowd = (name) => Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`${name}-${i}.md`, `# Renewal ${name} ${i}\n\nrenewal renewal renewal`]));
  const rules = { rules: { etag: "r", accessVersion: 1, folders: [], notes: [] } };
  const search = async (scoreOf) => {
    forgetRerankScores();
    const theirs = withPrivacyAuthority(withServedTree(scanned({ ...crowd("ops"), "right.md": `# Lease\n\nThe one asked about. ${"Other words. ".repeat(80)} renewal` })), rules);
    const mine = withPrivacyAuthority(
      withServedTree(scanned(crowd("mine"), {
        ai: scoreOf && aiScoring(scoreOf),
        contexts: [{ name: "@me", current: true, role: "owner" }, { name: "@ops", role: "owner" }],
        openContext: async () => ({ session: { scope: "private" }, store: theirs }),
      })),
      rules,
    );
    return findNotes(mine, "private", [], new Map(), "renewal", "");
  };
  const unread = await search(null);
  assert.equal(unread.hits.length, 12);
  assert.ok(!keys(unread.hits).includes("@ops/right.md"), "the merge alone leaves it out");
  const read = await search((text) => (text.includes("The one asked about") ? 0.999999 : 0.0001));
  assert.equal(keys(read.hits)[0], "@ops/right.md");
  assert.equal(read.hits.length, 12, "the list is as long as it was");
  for (const answer of [unread, read]) assert.ok(!("spare" in answer) && answer.hits.every((hit) => !("from" in hit)));
});

test("a spare note climbs on with what the merge knew of it, and a note the search leaves out is gone before the reread", async () => {
  const mine = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`mine-${i}.md`, `# Renewal ${i}\n\nrenewal renewal renewal`]));
  const buried = `${"Other words. ".repeat(80)} renewal`;
  const rows = (folders) => ({ rules: { etag: "r", accessVersion: 1, folders, notes: [] } });
  const seen = [];
  const config = structuredClone(SEARCH_CONFIG);
  config.nodes.find((n) => n.id === "fuse").settings.hits = 8;
  const search = async (options = {}) => {
    forgetRerankScores();
    seen.length = 0;
    const theirs = withPrivacyAuthority(withServedTree(scanned({ "held/right.md": `# Lease\n\nThe one asked about. ${buried}` })), rows([{ prefix: "held", visibility: "private" }]));
    const store = withPrivacyAuthority(
      withServedTree(scanned(mine, {
        ai: options.unread ? undefined : aiScoring((text) => (seen.push(text), text.includes("The one asked about") ? 0.999999 : 0.0001)),
        contexts: [{ name: "@me", current: true, role: "owner" }, { name: "@ops", role: "owner" }],
        openContext: async () => ({ session: { scope: "private" }, store: theirs }),
      })),
      rows([]),
    );
    return findNotes(store, "private", [], new Map(), "renewal", "", { config, leaves: options.leaves });
  };
  const unread = await search({ unread: true });
  assert.deepEqual([unread.crossWorkspace, unread.hits.length], [false, 8], "every note shown is from this workspace");
  const read = await search();
  assert.deepEqual([read.hits[0].key, read.hits[0].private, read.crossWorkspace], ["@ops/held/right.md", true, true]);
  const left = await search({ leaves: (path) => path === "held/right.md" });
  assert.ok(!seen.some((text) => text.includes("The one asked about")), "it is never read");
  assert.deepEqual([keys(left.hits), left.matchCount], [keys(unread.hits), unread.matchCount - 1], "and leaves no gap");
});

test("a search aimed nowhere leaves a bot position's records out before the reread", async () => {
  const seen = [];
  const files = { "a.md": "# A\n\nrenewal a", "b.md": "# B\n\nrenewal b", "organization/positions/lead/lessons/renewal.md": "# Lesson\n\nrenewal lesson" };
  const store = withPrivacyAuthority(
    withServedTree(scanned(files, { env: { CONTEXT_ORG_CORE: "on" }, actor: { workspaceSlug: "acme" }, ai: aiScoring((text) => (seen.push(text), 0.5)) })),
    { rules: { etag: "r", accessVersion: 1, folders: [], notes: [] } },
  );
  const { content } = await toolSearchNotes(store, "private", [], new Map(), "renewal");
  assert.match(content[0].text, /^2 matching notes\n/);
  assert.equal(seen.length, 2);
  assert.ok(![content[0].text, ...seen].some((text) => /lesson/i.test(text)));
});

test("an opening is read only while the person may see the note there", async () => {
  const ai = aiScoring(() => 0.5);
  const opened = new Map([["@ops", { scope: "team", rules: [{ prefix: "", visibility: "private" }], overrides: new Map(), store: storeOf({ "same.md": "# Same\n\nHeld back." }) }]]);
  await SEARCH_NODES.rerank({ query: "q", answer: { hits: fused } }, { node: NODE, ctx: { store: { ai }, opened } });
  assert.ok(!ai.calls[0].input.contexts.some(({ text }) => text.includes("Held back")));
});

test("with no model, no opening is read", async () => {
  let reads = 0;
  const counting = { ...open, store: { get: async () => (reads++, null) } };
  const out = await SEARCH_NODES.rerank({ query: "q", answer: { hits: fused } }, { node: NODE, ctx: { store: {}, opened: new Map([["@me", counting], ["@ops", counting]]) } });
  assert.deepEqual([keys(out.answer.hits), reads], [keys(fused), 0]);
});

test("one workspace's own list is read the same way", async () => {
  const hits = fused.slice(0, 2);
  const out = await step({ query: "q", prefix: "", several: false, unreached: [], workspaces: [{ name: "@me", here: true, found: { hits, matchCount: 2 } }] }, { ai: aiScoring((text) => (/too/.test(text) ? 0.99 : 0.1)) });
  assert.deepEqual(keys(out.workspaces[0].found.hits), ["same.md", "plan.md"]);
});

test("a model slower than rerankWait does not hold the answer, and the list stands", async () => {
  const out = await step({ query: "q", answer: { hits: fused } }, { ai: { run: () => new Promise(() => {}) }, over: { rerankWait: 20 } });
  assert.deepEqual(keys(out.answer.hits), keys(fused));
  assert.match(out.log.reranked.skipped, /20 ms/);
  // It is counted, and a bench, which asks many questions at once, waits however long it takes.
  const slowly = { run: async (_model, { contexts }) => (await new Promise((resolve) => setTimeout(resolve, 40)), { response: contexts.map(({ text }, id) => ({ id, score: text.startsWith("same") ? 0.99 : 0.1 })) }) };
  const mcp = mcpEntry({});
  const read = (extra) => SEARCH_NODES.rerank({ query: "slowly", answer: { hits: fused } }, { node: { ...NODE, settings: { ...NODE.settings, rerankWait: 5 } }, ctx: { store: laySavePhase({ ai: slowly, ...extra }, mcp), opened: new Map() } });
  assert.deepEqual(keys((await read({})).answer.hits), keys(fused));
  assert.deepEqual(mcp.points.map((point) => point.name), ["phase:search_rerank_skipped"]);
  assert.deepEqual(keys((await read({ waitsForRerank: true })).answer.hits), ["same.md", "@ops/same.md", "plan.md"]);
  assert.equal(mcp.points.length, 1);
  // Openings slower than the wait: the model is not asked for an answer already given.
  const ai = aiScoring(() => 0.5);
  const slow = { ...open, store: { get: () => new Promise((resolve) => setTimeout(() => resolve(null), 40)) } };
  await SEARCH_NODES.rerank({ query: "q", answer: { hits: fused } }, { node: { ...NODE, settings: { ...NODE.settings, rerankWait: 10 } }, ctx: { store: { ai }, opened: new Map([["@me", slow], ["@ops", slow]]) } });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(ai.calls.length, 0);
});

test("it runs last, once, on main, and reads more notes than an answer shows", () => {
  assert.equal(NODE.on, true);
  assert.deepEqual(Object.keys(NODE.settings).sort(), ["judgeModel", "judgeTop", "judgeWait", "leadChars", "rerankChars", "rerankTop", "rerankWait", "rerankWeight"]);
  assert.ok(NODE.settings.rerankTop > SEARCH_CONFIG.nodes.find((n) => n.id === "fuse").settings.hits, "and some that just missed it");
  const wires = SEARCH_CONFIG.edges.filter((e) => e.from === "rerank" || e.to === "rerank").map((e) => `${e.from}>${e.to}`);
  assert.deepEqual(wires.sort(), ["code>rerank", "fuse>rerank", "rerank>answer"]);
});
