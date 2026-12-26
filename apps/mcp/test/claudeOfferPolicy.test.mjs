import { strict as assert } from "node:assert";
import { mayOfferClaude, recordClaudeOfferEvent, countClaudeOffers } from "../src/tools/claudeOfferPolicy.js";

const eligible = { rollout: "team", team: true, ownChat: true, aiConnection: "none", offered: false };
assert.equal(mayOfferClaude(eligible), true);
for (const change of [
  { rollout: "off" }, { rollout: "invalid" }, { team: false }, { team: undefined },
  { ownChat: false }, { ownChat: undefined }, { aiConnection: "connected" },
  { aiConnection: "unknown" }, { aiConnection: undefined }, { offered: true }, { offered: undefined },
]) assert.equal(mayOfferClaude({ ...eligible, ...change }), false, JSON.stringify(change));
assert.equal(mayOfferClaude({ ...eligible, rollout: "everyone", team: false }), false);
assert.equal(mayOfferClaude({ ...eligible, rollout: "everyone", team: false, textConnectionProved: true }), true);
assert.equal(mayOfferClaude(), false);

let row = recordClaudeOfferEvent(null, "yes", 1);
assert.deepEqual(row, {});
row = recordClaudeOfferEvent(row, "offered", 100);
assert.deepEqual(recordClaudeOfferEvent(row, "offered", 200), row);
assert.deepEqual(recordClaudeOfferEvent(row, "yes", 99), row);
row = recordClaudeOfferEvent(row, "yes", 101);
row = recordClaudeOfferEvent(row, "connected", 102);
assert.deepEqual(countClaudeOffers([row, { offeredAt: 10, connectedAt: 10 + 7 * 86400000 + 1 }, {}]), { offers: 2, yeses: 1, connections: 1 });
assert.throws(() => recordClaudeOfferEvent(row, "bad", 100), TypeError);
assert.throws(() => recordClaudeOfferEvent(row, "offered", NaN), TypeError);
console.log("Claude offer policy checks passed");

// The control is registered for the console and cannot turn on by default.
const { FLAGS, flagProblems } = await import("../../../packages/shared/src/texShared/flags.cjs").then((mod) => mod.default);
const flag = FLAGS["tex.claude-offer"];
assert.equal(flag.defaultOn, false);
assert.equal(flag.guarded, true);
assert.deepEqual(flagProblems({ "tex.claude-offer": flag }, "2026-12-26"), []);
