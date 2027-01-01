// A person's `delegate:` line names the bot that gets their mail. With no org chart it still does that, and only that:
// the bot may ask for no approval, give none, and read or write no position's memory, the position it used to hold included.
import assert from "node:assert/strict";
import { test } from "node:test";
import { positionMemorySave } from "../src/tools/notes/positionMemorySave.js";
import { withoutChart, world, WS } from "./chartApartWorld.mjs";

const LESSON = "organization/positions/forge-seat/lessons/rollback.md";
const LEADS = "organization/positions/lead/lessons/rollback.md";
let grants = 0;

/** A save to a position's folder from a connection bound as forge, which no owner made. */
const remember = (w, path) =>
  positionMemorySave(
    {
      env: { CONTEXT_ORG_CORE: "on" },
      actor: { workspaceId: WS, workspaceSlug: "team", userId: "acct-other", clientId: "connector", grantId: `g-${(grants += 1)}`, role: "editor" },
      objectReading: { home: "object", workspaceId: WS, scope: "team", userId: "acct-other", client: { readDecision: w.client.readDecision, mail: { bound: async () => ({ served: true, bots: [{ bot: "forge" }] }) } } },
    },
    path,
    "---\ntitle: Rollback\n---\nCheck first.\n",
    { now: Date.now() },
  ).catch((error) => ({ refusal: String(error?.message ?? error) }));

const review = (w, as, id) => w.client.positionReview({ call: "request", actors: ["forge"], as, id, topic: "Paint", revision: 1, require: [{ position: "pos-1" }] });
const vote = (w, as, id) => w.client.positionReview({ call: "vote", actors: ["forge"], as, id, revision: 1, outcome: "approve" });

test("a delegate gets the person's mail without a chart, and no approval, vote or memory", async () => {
  const before = await world();
  const seat = before.raw.areaRoutines.bots.seatOf("@ada");
  assert.equal(seat, "forge", "the delegate line is read today");
  // What forge may do today as pos-3, and may not as the lead.
  const asked = await review(before, "pos-3", "rv-1");
  assert.equal(asked.ok, true, JSON.stringify(asked));
  assert.equal((await vote(before, "pos-1", "rv-1")).error, "access");
  assert.ok((await remember(before, LESSON)).content, "forge keeps its own position's memory");
  assert.ok((await remember(before, LEADS)).refusal);

  await withoutChart(async () => {
    const w = await world({ disk: before.disk });
    assert.equal(w.raw.areaRoutines.bots.seatOf("@ada"), seat, "the same bot gets their mail");
    for (const as of ["pos-1", "pos-3"]) {
      assert.equal((await review(w, as, `rv-${as}`)).error, "access", `${as}: a review was asked for`);
      assert.equal((await vote(w, as, "rv-1")).error, "access", `${as}: a vote was counted`);
      const acts = await w.client.botsPosition({ action: "acts", by: "forge", as, scope: "team" });
      assert.equal(acts.error, "access", `${as}: ${JSON.stringify(acts)}`);
    }
    for (const path of [LESSON, LEADS]) {
      const saved = await remember(w, path);
      assert.ok(saved?.refusal, `${path}: ${JSON.stringify(saved)}`);
    }
  });
});
