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
