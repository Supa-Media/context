// One answer's repeated lookups, asked once (`src/workspaceStore/askedOnce.js`).
//
// Sabotage, confirmed (applied, run, named case failing, reverted): `running.delete` left out → "nothing is kept after" fails;
// the org chart's seats handed out uncopied → "changes nobody else's" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { askedOnce, lookedUp } from "../src/workspaceStore/askedOnce.js";
import { orgChart, registerOrgSource } from "../src/workspaceStore/orgChart.js";
import { durableSqlite } from "./durableSqlite.mjs";

test("a question is asked once inside, an empty answer too, and nothing is kept after", () => {
  const [sql, other] = [{}, {}];
  let asked = 0;
  const ask = (handle) => lookedUp(handle, "note n1", () => void (asked += 1));
  ask(sql);
  ask(sql);
  assert.equal(asked, 2, "outside, every time");
  askedOnce(sql, () => {
    ask(sql);
    askedOnce(sql, () => ask(sql));
    ask(sql);
    assert.equal(asked, 3);
    ask(other);
    assert.equal(asked, 4, "another object's question is its own");
  });
  ask(sql);
  assert.equal(asked, 5);
  assert.throws(() => askedOnce(sql, () => { ask(sql); throw new Error("stopped"); }), /stopped/);
  ask(sql);
  assert.equal(asked, 7, "nothing is kept after an answer that failed");
});

test("the org chart is read once an answer, and a caller that changes its copy changes nobody else's", () => {
  const { sql } = durableSqlite();
  let read = 0;
  let actor = "atlas";
  registerOrgSource(sql, { seats: () => ((read += 1), [{ id: "pos-2", kind: "bot", actor, path: "organization/positions/pos-2.md", parent: null, areas: ["a"] }]) });
  askedOnce(sql, () => {
    const first = orgChart(sql);
    first.seats[0].actor = "changed";
    first.seats[0].areas.push("b");
    assert.deepEqual(orgChart(sql).seats.map((seat) => [seat.actor, seat.areas]), [["atlas", ["a"]]]);
    assert.equal(read, 1);
  });
  actor = "birch";
  assert.equal(orgChart(sql).seats[0].actor, "birch", "the next answer reads it as it is now");
});
