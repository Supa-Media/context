// Reading due times (src/workspaceStore/projectSteps.js): a zone's formatter is made once and still reads every day in its
// own offset (SUPA-322; a bot's check-in reads a due time for each project it holds).
//
// Sabotage, confirmed: making a formatter for each read failed "made once"; one formatter for every zone failed "own offset".
import test from "node:test";
import assert from "node:assert/strict";
import { parseDue } from "../src/workspaceStore/projectSteps.js";

const iso = (words, zone) => new Date(parseDue(words, zone)).toISOString();

test("a due time is read in its zone's own offset, summer and winter, one zone after another", () => {
  for (let round = 0; round < 2; round += 1) {
    assert.equal(iso("2026-12-25 5:00 PM ET"), "2026-12-25T22:00:00.000Z");
    assert.equal(iso("2026-07-04 5:00 PM ET"), "2026-07-04T21:00:00.000Z");
    assert.equal(iso("2026-07-04 17:00", "Europe/Paris"), "2026-07-04T15:00:00.000Z");
    assert.equal(iso("2026-12-25"), "2026-12-26T04:59:00.000Z");
  }
});

test("a zone's formatter is made once", (t) => {
  const made = t.mock.method(Intl, "DateTimeFormat");
  for (let day = 10; day < 30; day += 1) parseDue(`2026-11-${day} 9:00`, "America/Denver");
  assert.equal(made.mock.callCount(), 1);
});
