// The search try-out, `op: "try"` on the bench route (src/searchBench/tryout.js; Dev2, 2026-11-21: a draft's search
// config run next to main's, unrecorded, with no timing point either). Fake ids, words and workspaces only.
//
// Sabotage (temporary local edits, reverted, 2026-11-21):
//   not taking the store's timing reporter off in tryout.js  "a try-out writes no timing point" fails
//   skipping draftSearchOf's problems check                  "a draft out of bounds is refused before any store opens" fails
//   answering `changed` from the draft against itself        "the settings that differ are named" fails
//   letting GitHub's workflow token `try` (no person)        "a try-out takes a developer's own grant" fails
// (2026-12-06) searchConfigFromDraft not filling main's settings  "draftSearchOf: no search steps is null; …" fails

import "./stubSessions.mjs";
import test from "node:test";
import { forgetRerankScores } from "../src/search/rerank.js";
import assert from "node:assert/strict";
import { handleBench } from "../src/searchBench/route.js";
import { changedSettings, draftSearchOf, searchAnswer, searchInput } from "../src/searchBench/tryout.js";
import { SEARCH_CONFIG } from "../src/search/config/searchConfig.cjs";
import { labSearchGraph } from "../src/search/config/labDraft.cjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const ALICE = "tok_alice_example_000000000000";
const STRANGER = "tok_nobody_example_0000000000";
const SIGNED = "eyJhbGciOiJSUzI1NiJ9.eyJ3b3JrZmxvdyI6Im1haW4ifQ.c2ln";
const ME = { userId: "u_alice", workspaceId: "ws_alice" };

/** Fake control plane answers: who is a developer, and the caller's own session. The retired lab-sandbox route is gone. */
function routeWorld() {
  const asked = [];
  const env = { SEARCH_BENCH: {}, CONTROL_PLANE_URL: "https://control.example.invalid", GATEWAY_SECRET: "gw-secret-example-not-real-000000" };
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    asked.push(body.action);
    const answer = (value) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
    // Who is a developer: the control plane's `/gateway/tex/lab-developer` (the test chats' `who` left with them).
    if (String(url).endsWith("/gateway/tex/lab-developer")) return answer(body.accessToken === ALICE ? { status: "ok" } : { status: "refused" });
    // The caller's own grant's session, as at the MCP door (the test chats' `session { chat: "me" }` left with them).
    if (String(url).endsWith("/gateway/session")) {
      asked.push("session");
      if (body.accessToken !== ALICE) return answer({ session: null });
      return answer({ session: { grantId: "g1", clientId: "context_texts", actorUserId: ME.userId, scopes: ["context:read"], defaultWorkspaceId: ME.workspaceId, workspaces: [] } });
    }
    if (String(url).endsWith("/gateway/tex/lab-sandbox")) return new Response("gone", { status: 404 });
    return answer({});
  };
  const verify = async (token) => (token === SIGNED ? { claims: {} } : { refused: "not GitHub's" });
  const call = async (token, body) => {
    const response = await handleBench(new Request("https://gateway.example.invalid/tex-lab/bench", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ op: "try", ...body }) }), env, null, { gateway: () => null, verify });
    return { status: response.status, body: await response.json() };
  };
  return { call, asked, restore: () => (globalThis.fetch = original) };
}

/** A copy of search's config with one step's settings laid over. */
function configWith(id, settings) {
  const config = structuredClone(SEARCH_CONFIG);
  const node = config.nodes.find((n) => n.id === id);
  node.settings = { ...node.settings, ...settings };
  return config;
}

test("a try-out takes a developer's own grant: a stranger and GitHub's workflow are refused", async () => {
  const w = routeWorld();
  try {
    assert.equal((await w.call(STRANGER, { query: "renewal" })).status, 403);
    const github = await w.call(SIGNED, { query: "renewal" });
    assert.equal(github.status, 403);
    assert.match(github.body.error, /your own grant/);
    assert.ok(!w.asked.includes("session"), "no session is asked for a refused caller");
  } finally {
    w.restore();
  }
});

test("a missing or long query and a bad only are refused before any session is opened", async () => {
  const w = routeWorld();
  try {
    const none = await w.call(ALICE, {});
    assert.equal(none.status, 400);
    assert.match(none.body.error, /query is the words to search for, at most 300 characters/);
    assert.equal((await w.call(ALICE, { query: "x".repeat(301) })).status, 400);
    assert.equal((await w.call(ALICE, { query: "   " })).status, 400);
    const badOnly = await w.call(ALICE, { query: "renewal", only: ["ops"] });
    assert.equal(badOnly.status, 400);
    assert.match(badOnly.body.error, /only is a list of @names/);
    assert.ok(!w.asked.includes("session"), "no session is asked for a refused search");
  } finally {
    w.restore();
  }
});

test("a draft whose search config is out of bounds is refused with the problem, before any store opens", async () => {
  const w = routeWorld();
  try {
    const refused = await w.call(ALICE, { query: "renewal", graph: labSearchGraph(configWith("fuse", { hits: 500 })) });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /hits must be from 1 to 50/);
    const asConfig = await w.call(ALICE, { query: "renewal", config: configWith("fuse", { hits: 500 }) });
    assert.equal(asConfig.status, 400, "a search config is checked the same way");
    assert.ok(!w.asked.includes("session"), "no session is asked for a refused draft");
  } finally {
    w.restore();
  }
});

test("a draft with no search steps is not refused: it searches as main does", async () => {
  // A draft holding only Tex's steps: searchConfigFromDraft finds none, so the draft side is null, not an error.
  const w = routeWorld();
  try {
    const got = await w.call(ALICE, { query: "renewal", graph: { nodes: [{ id: "fd", label: "Front door", on: true, model: "code" }], edges: [] } });
    assert.notEqual(got.status, 400, "a draft with no search steps is not a bad draft");
    assert.ok(w.asked.includes("session"), "it goes on to open the caller's own session");
    // This fake's session names no workspace, which the gateway refuses as it would at the MCP door.
    assert.equal(got.status, 401);
  } finally {
    w.restore();
  }
});

test("searchInput checks the query and the only list", () => {
  assert.deepEqual(searchInput({ query: "renewal", only: ["@ops"] }), { query: "renewal", only: ["@ops"], boost: null });
  assert.deepEqual(searchInput({ query: "renewal" }), { query: "renewal", only: null, boost: null });
  assert.equal(searchInput({ query: "renewal", boost: "@sam" }).boost, "@sam");
  assert.match(searchInput({ query: "renewal", boost: "sam" }).error, /boost is one @name/);
  assert.match(searchInput({ query: "a".repeat(300 + 1) }).error, /at most 300/);
  assert.match(searchInput({ query: "renewal", only: "@ops" }).error, /only is a list/);
});

test("draftSearchOf: no search steps is null; a sound config is kept; a broken one names its problem", () => {
  assert.deepEqual(draftSearchOf({ nodes: [{ id: "fd" }], edges: [] }), { config: null });
  const sound = labSearchGraph(SEARCH_CONFIG);
  assert.equal(draftSearchOf(sound).config.nodes.length, SEARCH_CONFIG.nodes.length);
  assert.equal(draftSearchOf(sound).config.edges.length, SEARCH_CONFIG.edges.length, "every wire goes to the Lab and back");
  assert.match(draftSearchOf(labSearchGraph(configWith("meaning", { minScore: 9 }))).error, /minScore/);
  // A Lab built before a setting existed names none of it: the step reads main's value, not a refusal.
  const older = labSearchGraph();
  const rerank = older.nodes.find((n) => n.id === "rerank");
  const mainLead = rerank.settings.leadChars;
  delete rerank.settings.leadChars;
  rerank.settings.rerankTop = 5;
  const kept = draftSearchOf(older).config.nodes.find((n) => n.id === "rerank").settings;
  assert.equal(kept.leadChars, mainLead);
  assert.equal(kept.rerankTop, 5, "what the draft does set is kept");
  // A Lab built before a step was retired still draws it: the draft is tried on main's steps, with what it set on them,
  // but "Rerank" keeps main's settings, whose names meant other things on that Lab's step.
  const before = labSearchGraph(configWith("fuse", { hits: 4 }));
  before.nodes.push({ id: "rerankWords", label: "Rerank word hits", on: true, model: "code", graph: "search", settings: { rerankTop: 8, rerankChars: 400, waitAfterMeaning: 5000 } });
  before.nodes.find((n) => n.id === "rerank").settings = { leadChars: 0, readLate: 0, rerankChars: 400, rerankTop: 8, rerankWeight: 1 };
  before.nodes.find((n) => n.id === "prior").on = false;
  before.edges = before.edges.filter((e) => e.to !== "rerank").concat({ from: "words", to: "rerankWords", mode: "uses", when: ["*"] });
  const { config, error } = draftSearchOf(before);
  assert.equal(error, undefined);
  assert.deepEqual(config.edges, SEARCH_CONFIG.edges);
  assert.deepEqual(config.nodes.map((n) => n.id), SEARCH_CONFIG.nodes.map((n) => n.id));
  assert.equal(config.nodes.find((n) => n.id === "fuse").settings.hits, 4);
  assert.equal(config.nodes.find((n) => n.id === "prior").on, false);
  assert.deepEqual(changedSettings(config), ["fuse.hits"], "nothing is named as a change the person did not make");
  const alsoBroken = { ...before, nodes: before.nodes.filter((n) => n.id !== "words") };
  assert.match(draftSearchOf(alsoBroken).error, /no "words" step/, "from that Lab too");
  // Any other step that is missing or unknown is still refused by name.
  const broken = labSearchGraph();
  broken.nodes = broken.nodes.filter((n) => n.id !== "words");
  assert.match(draftSearchOf(broken).error, /no "words" step/);
});

test("the settings that differ from main are named per step", () => {
  const draft = { nodes: configWith("fuse", { hits: 2 }).nodes, edges: [] };
  assert.deepEqual(changedSettings(draft), ["fuse.hits"]);
  assert.deepEqual(changedSettings({ nodes: SEARCH_CONFIG.nodes, edges: [] }), []);
});

// --- The answer for one person's store (a fake store as `searchTelemetry.test.mjs` builds one) ---

function scannedStore(notes, extra = {}) {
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
  return withServedTree(store);
}

/** Home with three renewal notes and @ops with two: a search across workspaces runs `fuse`, which the draft tunes. */
function homeStore() {
  const others = {
    "@ops": withPrivacyAuthority(scannedStore({ "areas/renewal.md": "# Workers comp renewal\n\nCarrier quote due in March.\n", "areas/renewal-notes.md": "# Notes\n\nThe renewal call went fine.\n" }), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } }),
  };
  const home = withPrivacyAuthority(
    scannedStore(
      {
        "inbox/todo.md": "# Todo\n\nCall the carrier about the renewal quote.\n",
        "projects/renewal.md": "# Renewal\n\nThe renewal plan.\n",
        "archive/old-renewal.md": "# Old renewal\n\nLast year's renewal.\n",
      },
      {
        contexts: [{ name: "@me", current: true, role: "owner" }, { name: "@ops", role: "member" }],
        async openContext(name) {
          if (!others[name]) throw new Error("not reachable");
          return { session: { scope: "private" }, store: others[name] };
        },
      },
    ),
    { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } },
  );
  home.reportSearchTiming = async (fields) => {
    home.rows.push(fields);
  };
  home.rows = [];
  return home;
}

test("a try-out answers main and the draft, ranked, with each step's time, and names the settings that differ", async () => {
  const store = homeStore();
  const config = configWith("fuse", { hits: 2 });
  const answer = await searchAnswer({ store, scope: "private", rules: [], overrides: new Map(), query: "renewal", config });
  assert.equal(answer.query, "renewal");
  const ORDER = SEARCH_CONFIG.nodes.filter((n) => n.on).map((n) => n.id);
  const path = answer.main.steps.map((s) => s.node).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  assert.deepEqual(path, ORDER, "a search across workspaces runs every step that is on, fuse included");
  // Each step says how many notes it handed on, so the Lab shows where notes were added and removed.
  const notes = Object.fromEntries(answer.main.steps.map((s) => [s.node, s.notes]));
  assert.equal(notes.search, undefined, "the query hands on no notes");
  assert.ok(notes.words > 0, "words nominated notes");
  assert.equal(notes.answer, answer.main.hits.length, "the answer's count is its hits");
  assert.deepEqual(answer.main.searched, ["@me", "@ops"]);
  assert.ok(answer.main.steps.every((s) => s.ok === true && typeof s.ms === "number"));
  assert.ok(answer.main.hits.length > 2, "main shows its whole fused list");
  assert.equal(answer.draft.hits.length, 2, "the draft's hits setting is the most it shows");
  assert.deepEqual(answer.draft.hits.map((h) => h.key), answer.main.hits.slice(0, 2).map((h) => h.key));
  assert.deepEqual(answer.changed, ["fuse.hits"]);
  assert.equal(store.rows.length, 0, "a try-out writes no timing point");
});

test("a try-out says what the pick read, or why it read nothing, and main picks nothing", async () => {
  const run = async (ai) => {
    forgetRerankScores();
    const store = homeStore();
    store.ai = ai;
    return searchAnswer({ store, scope: "private", rules: [], overrides: new Map(), query: "renewal", config: configWith("rerank", { judgeModel: 1 }) });
  };
  const rerank = (input) => ({ response: input.contexts.map((_, id) => ({ id, score: 0.5 })) });
  const says = (best) => ({ run: async (model, input) => (/reranker/.test(model) ? rerank(input) : { choices: [{ message: { content: JSON.stringify({ best }) } }], usage: { prompt_tokens: 50, completion_tokens: 7 } }) });
  const picked = await run(says(2));
  assert.equal(picked.draft.hits[0].key, picked.main.hits[1].key);
  assert.deepEqual([picked.draft.picked.from, picked.draft.picked.input], [1, 50]);
  assert.ok(!("picked" in picked.main));
  assert.equal((await run(says(99))).draft.picked.skipped, "the model named no note on the list");
  const down = await run({ run: async () => { throw new Error("down"); } });
  assert.equal(down.draft.picked.skipped, "the list was not reread: the reranker failed");
});

test("a real search's steps still count their notes when the log cuts their long output", async () => {
  // Forty renewal notes with long bodies: each step's rows run far past the runner's log size (3,500 characters),
  // so a count taken from the logged output would be lost, as it was on the live Lab (2026-11-21).
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`projects/renewal-${i}.md`, `# Renewal ${i}\n\n${"The renewal quote and carrier call. ".repeat(20)}\n`]));
  const store = withPrivacyAuthority(scannedStore(many, { contexts: [{ name: "@me", current: true, role: "owner" }] }), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });
  const answer = await searchAnswer({ store, scope: "private", rules: [], overrides: new Map(), query: "renewal", config: null });
  const notes = Object.fromEntries(answer.main.steps.map((s) => [s.node, s.notes]));
  assert.ok(notes.words > 0, `words counted its notes (${notes.words})`);
  for (const step of ["visible", "probes", "floor", "code"]) assert.equal(typeof notes[step], "number", `${step} counted its notes`);
  assert.equal(notes.answer, answer.main.hits.length, "the answer's count is its hits");
});

test("a draft with no search config answers draft null and changes nothing", async () => {
  const store = homeStore();
  const answer = await searchAnswer({ store, scope: "private", rules: [], overrides: new Map(), query: "renewal", config: null });
  assert.equal(answer.draft, null);
  assert.deepEqual(answer.changed, []);
  assert.ok(answer.main.hits.length > 0);
  assert.equal(store.rows.length, 0);
});
