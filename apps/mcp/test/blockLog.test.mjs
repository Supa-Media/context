// What a block names, as the gateway logs it (`src/orient/blockLog.js`, SUPA-473). The choice is read back from the form
// the runner's list gives it, so this reads the runner's own list: a choice added there without a form here fails.
// The line itself, from a real check-in: `projectHandoff.test.mjs`. Made-up names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WAITS_ON, blockerOf } from "../../../infra/bot-runner/src/blockers.mjs";
import { blockNames } from "../src/orient/blockLog.js";

const RUN = "https://github.com/acme/app/actions/runs/123456";
const NAMED = {
  person: ["@nora", "@nora.b-2"],
  bot: ["checker", "QA lead", "pos-4"],
  date: ["2099-01-01", "2099-01-01T09:30:00Z"],
  pull_request: ["acme/app#12"],
  check: [RUN],
};

test("each choice on the runner's list is read back from what its box sends", () => {
  assert.deepEqual(Object.keys(NAMED).sort(), [...WAITS_ON].sort());
  for (const [kind, names] of Object.entries(NAMED)) {
    for (const name of names) {
      const { on } = blockerOf([kind, name, "2099-01-02", "looked at it"], { self: "worker" });
      assert.deepEqual(blockNames(on), { waitsOn: kind, name });
    }
  }
});

test("a run's link is logged up to its number, and words that are none of these are left out", () => {
  assert.deepEqual(blockNames(RUN + "/job/9?pr=1"), { waitsOn: "check", name: RUN });
  for (const words of ["the client's answer: they said no, see the note", "https://example.com/private", "", undefined, "a".repeat(65)]) {
    assert.deepEqual(blockNames(words), { waitsOn: "other", name: null }, String(words));
  }
});
