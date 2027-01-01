// With no app that keeps an org chart, the workspace object still starts, saves, moves, runs its alarm and answers a bot.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CARD, withoutChart, world } from "./chartApartWorld.mjs";

test("the object works with no org chart app", () =>
  withoutChart(async () => {
    const w = await world();
    assert.deepEqual(w.seats(), [], "no app, so no positions");
    await w.save("projects/plan.md", "# Plan\n");
    await w.save("projects/plan.md", "# Plan, again\n");
    assert.equal(w.textOf("projects/plan.md"), "# Plan, again\n");
    const moved = await w.client.write.move({ from: "projects/plan.md", to: "projects/later.md", scope: "team", groups: [], userId: null });
    assert.equal(moved.ok, true, JSON.stringify(moved));
    assert.equal(w.textOf("projects/later.md"), "# Plan, again\n");
    // A bot's card and a position's note move like any other note.
    const card = await w.client.write.move({ from: CARD.replace("/about.md", ""), to: "bots/ada/smith", scope: "team", groups: [], userId: null });
    assert.equal(card.ok, true, JSON.stringify(card));
    await w.object.alarm();
    const check = await w.client.botsCheck({ bot: "forge", scope: "team" });
    assert.ok(Array.isArray(check?.items), JSON.stringify(check));
  }));
