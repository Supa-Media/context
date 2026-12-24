import { test } from "node:test";
import assert from "node:assert/strict";
import { runnerCard } from "../src/botRunner/cards.js";

const path = "bots/nora/new-folder/about.md";
function storeFor({ owner = "@nora", fail = false } = {}) {
  const folders = [];
  return {
    folders,
    actor: { name: "@nora" },
    treeManifest: async ({ folder }) => {
      folders.push(folder);
      return fail ? { served: false } : { served: true, entries: folder === "bots" ? [{ path }] : [], cursor: null };
    },
    treeFacts: async ({ ask, paths }) => ask === "jobs"
      ? { served: true, jobs: { areas: "areas" }, roots: [] }
      : { served: true, props: paths.filter((p) => p === path).map((p) => ({ path: p, props: JSON.stringify({ properties: { bot: "Ledger", mail_name: "ledger", belongs_to: owner } }) })) },
  };
}

test("runner resolves a mail name whose card folder was renamed, without listing the workspace", async () => {
  const store = storeFor();
  const card = await runnerCard(store, "ledger");
  assert.equal(card.path, path);
  assert.equal(card.mine, true);
  assert.ok(store.folders.includes("bots"));
  assert.ok(!store.folders.includes(undefined));
});

test("runner does not make another owner's card its own", async () => {
  const card = await runnerCard(storeFor({ owner: "@lin" }), "ledger");
  assert.equal(card.mine, false);
});

test("an unavailable listing is not treated as proof that no card exists", async () => {
  await assert.rejects(runnerCard(storeFor({ fail: true }), "ledger"), /lookup unavailable/);
});

test("the person's own bot is found when another owner's card signs with the same mail name", async () => {
  const theirs = "bots/lin/ledger/about.md";
  const owners = { [theirs]: "@lin", [path]: "@nora" };
  const store = {
    actor: { name: "@nora" },
    treeManifest: async ({ folder }) => ({ served: true, entries: folder === "bots" ? Object.keys(owners).map((each) => ({ path: each })) : [], cursor: null }),
    treeFacts: async ({ ask, paths }) => ask === "jobs"
      ? { served: true, jobs: { areas: "areas" }, roots: [] }
      : { served: true, props: paths.filter((p) => owners[p]).map((p) => ({ path: p, props: JSON.stringify({ properties: { bot: "Ledger", mail_name: "ledger", belongs_to: owners[p] } }) })) },
  };
  const card = await runnerCard(store, "ledger");
  assert.equal(card.path, path);
  assert.equal(card.mine, true);
});

for (const ask of ["listing", "props"]) {
  test(`one failed ${ask} read is asked again at once, not left to the runner's five-minute retry`, async () => {
    const store = storeFor();
    let failed = 0;
    const { treeManifest, treeFacts } = store;
    const once = () => failed++ === 0;
    if (ask === "listing") store.treeManifest = async (page) => (once() ? { served: false } : treeManifest(page));
    else store.treeFacts = async (request) => (request.ask === "props" && once() ? { served: false } : treeFacts(request));
    const trace = {};
    const card = await runnerCard(store, "ledger", trace);
    assert.equal(card?.path, path);
    assert.equal(trace.listed, true);
    assert.equal(trace.facts, true);
  });
}
