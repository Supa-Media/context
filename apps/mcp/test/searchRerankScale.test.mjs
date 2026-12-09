// "Rank across workspaces" with `rerankScale` (src/search/fuse.js; search quality, hard-28 class): the reranker's
// scores from different workspaces are not on one scale a person can trust, so an unrelated note from another
// workspace could top the right one on its rerank score alone. With rerankScale 1 each workspace's rows are ordered by
// the reranker only against their own workspace's rows; words, meaning and title evidence decide between workspaces.
// Sabotage: in fuse.js, rank rerank places across every workspace whatever rerankScale says
// ("with rerankScale 1, another workspace's higher rerank score no longer tops the right note" fails).
import { test } from "node:test";
import assert from "node:assert/strict";

import { fuseEverywhere } from "../src/search/fuse.js";
import { FUSE_RANKING, rankingOf } from "../src/search/ranking.js";
import searchConfig from "../src/search/config/searchConfig.cjs";

// The right note leads its own workspace on words and meaning; the other workspace's note matches fewer words and is
// further in meaning, but the reranker scored it higher on the shared scale.
const lists = () => [
  [
    { key: "collections/fall-test-log.md", title: "Fall test log", wordRank: 0, meaningScore: 0.71, rerankScore: 0.32 },
    { key: "collections/fabrics.md", title: "Fabrics", wordRank: 1, meaningScore: 0.6, rerankScore: 0.2 },
  ],
  [
    { key: "@day-job/projects/vendor-migration.md", title: "Vendor migration", wordRank: 1, meaningScore: 0.55, rerankScore: 0.9 },
    { key: "@day-job/projects/wash-plan.md", title: "Wash plan", wordRank: 0, meaningScore: 0.5, rerankScore: 0.1 },
  ],
];
const keys = (hits) => hits.map((h) => h.key);

test("main keeps one rerank scale across workspaces (rerankScale 0), as before", () => {
  assert.equal(FUSE_RANKING.rerankScale ?? 0, 0);
  const shared = fuseEverywhere(lists(), 12, { ranking: { ...FUSE_RANKING, rerankWeight: 5 } });
  assert.equal(shared[0].key, "@day-job/projects/vendor-migration.md");
});

test("with rerankScale 1, another workspace's higher rerank score no longer tops the right note", () => {
  const own = fuseEverywhere(lists(), 12, { ranking: { ...FUSE_RANKING, rerankWeight: 5, rerankScale: 1 } });
  assert.equal(own[0].key, "collections/fall-test-log.md");
  // Inside each workspace the reranker's order still counts: vendor-migration stays above wash-plan in its own list.
  const day = keys(own).filter((k) => k.startsWith("@day-job/"));
  assert.deepEqual(day, ["@day-job/projects/vendor-migration.md", "@day-job/projects/wash-plan.md"]);
  // Never adds or drops a note.
  assert.deepEqual([...keys(own)].sort(), [...keys(fuseEverywhere(lists()))].sort());
});

test("rerankScale is a fuse setting from 0 to 1, whole numbers only, 0 on main", () => {
  assert.equal(searchConfig.settingProblem("rerankScale", 1), null);
  assert.match(searchConfig.settingProblem("rerankScale", 2), /from 0 to 1/);
  assert.match(searchConfig.settingProblem("rerankScale", 0.5), /whole number/);
  assert.equal(rankingOf({ rerankScale: 1 }, FUSE_RANKING).rerankScale, 1);
});
