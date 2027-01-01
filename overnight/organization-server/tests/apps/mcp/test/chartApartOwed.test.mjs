// An ask a position owes is kept while no app keeps a chart, and is owed again, since the same time, when one does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SEAT, withoutChart, world } from "./chartApartWorld.mjs";

const pending = (w) => w.db.exec("SELECT position, thread, at, pending FROM ws_position_mail ORDER BY thread").toArray().map((row) => ({ ...row }));

test("an ask owed by a position survives the chart's app going and coming back", async () => {
  const before = await world();
  const since = before.seats().find((seat) => seat.id === "pos-3").since;
  await before.ask("Which blue?");
  assert.equal((await before.owed("forge")).length, 1);
  const kept = pending(before);
  assert.equal(kept.length, 1);

  await withoutChart(async () => {
    const away = await world({ disk: before.disk });
    assert.deepEqual(away.seats(), []);
    assert.deepEqual(await away.owed("forge"), [], "nobody is asked while there are no positions");
    await away.object.alarm();
    // The position's own note may be saved meanwhile.
    await away.save(SEAT, away.textOf(SEAT) + "\nEdited.\n");
    assert.deepEqual(pending(away), kept, "the ask is still stored, still open");
  });

  const after = await world({ disk: before.disk });
  assert.equal(after.seats(Date.now() + 60_000).find((seat) => seat.id === "pos-3").since, since, "the same holder, since the same time");
  assert.equal((await after.owed("forge")).length, 1);
});
