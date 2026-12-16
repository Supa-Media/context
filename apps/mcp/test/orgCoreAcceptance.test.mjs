// Acceptance fixtures for the three projects that build on the SUPA-228 Step 0 shared core, written before they are
// built (`projects/organization-and-authority/` in the team workspace; builds go in order SUPA-234, SUPA-236,
// SUPA-235, behind CONTEXT_ORG_CORE):
//   - `fixtures/org-core/supa234-wrong-thread.json`: the SUPA-225 wrong-thread incident replayed, plus aliases,
//     assistant mail, vacancy, holder change and a legacy thread;
//   - `fixtures/org-core/supa236-handover.json`: reviews through a handover, vacancy and revision change, one vote
//     per principal, assistant `routine` vs `personal`, reserved calls and independent holds;
//   - `fixtures/org-core/supa235-handover.json`: position memory across a holder change and a two-job bot.
//
// Today they run against `orgCoreReference.mjs`, a small model of the rules, so the fixtures are consistent and the
// harness is proven. Each build adds an adapter with the same `create`/`apply` shape over the real workspace store
// and runs the same fixture; a fixture is changed only with the brief it comes from. SUPA-236's runs on the real store
// in `positionReviews.test.mjs` (`orgCoreStoreAdapter.mjs`).
//
// ## Sabotage record
//
// Each switch below breaks one rule in the reference model; the test asserts the fixtures catch it, naming the step.
// - `mergeBySubject` (a reply with no reference settles the open ask with the same topic): SUPA-225 itself.
// - `skipRefCheck` (any reference settles, whoever holds it): another position settles an ask it cannot see.
// - `skipHolderCheck` (a vote is taken from whoever names a position): the former holder votes after a handover.
// - `countTwice` (no one-vote-per-principal check): one bot in two roles, or its helper, votes twice.
// - `noManagerFallback` (a person with no mail assistant wakes nobody): the Product lead's ask goes unseen.
// - `leakAcrossPositions` (search ignores the acting position): a two-job bot sees the other job's lesson.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { runFixture } from "./orgCoreHarness.mjs";
import { createReference } from "./orgCoreReference.mjs";
import { createStoreAdapter } from "./orgCoreStore.mjs";

const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/org-core/${name}.json`, import.meta.url), "utf8"));
const FIXTURES = ["supa234-wrong-thread", "supa236-handover", "supa235-handover"].map(load);
const byId = Object.fromEntries(FIXTURES.map((f) => [f.id, f]));

for (const fixture of FIXTURES) {
  test(`${fixture.project}: the reference model passes ${fixture.id}`, () => {
    assert.deepEqual(runFixture(fixture, createReference()), []);
  });
}

// SUPA-234 is built: its fixture also runs against the real store (`orgCoreStore.mjs`), unchanged. Sabotage record for
// the store (each tried by hand on 2026-12-16, then put back): dropping the "worked by the acting position" check in
// `answerable` fails step 9 (another position's reference) and discloses its topic; letting the former holder act as the
// position fails step 18; reading an FYI line in a conversation as an ask fails steps 19 and 22.
test("SUPA-234 position messaging: the real store passes supa234-wrong-thread", () => {
  assert.deepEqual(runFixture(byId["supa234-wrong-thread"], createStoreAdapter()), []);
});

const SABOTAGE = [
  ["mergeBySubject", "supa234-wrong-thread", /step 3 \(reply: the SUPA-225 mistake/],
  ["skipRefCheck", "supa234-wrong-thread", /step 9 \(reply: another position cannot use a reference/],
  ["skipHolderCheck", "supa236-handover", /step 14 \(vote: the former holder cannot vote on the new revision/],
  ["countTwice", "supa236-handover", /step 5 \(vote: one principal in two roles is one vote\)/],
  ["noManagerFallback", "supa234-wrong-thread", /\(send: a person with no mail assistant.*wakes is \[\], want \["Quill"\]/],
  ["leakAcrossPositions", "supa235-handover", /step 2 \(search: the same bot in its other job/],
];
for (const [bug, id, caught] of SABOTAGE) {
  test(`${byId[id].project}: the fixture catches ${bug}`, () => {
    const failures = runFixture(byId[id], createReference({ bugs: [bug] }));
    assert.ok(failures.some((f) => caught.test(f)), `expected a failure matching ${caught}, got:\n${failures.join("\n")}`);
  });
}

test("fixtures use pos-N ids, run on more than one client, and capture before they read", () => {
  for (const fixture of FIXTURES) {
    for (const p of fixture.seed.positions) assert.match(p.id, /^pos-[1-9]\d*$/, `${fixture.id}: ${p.id}`);
    assert.ok((fixture.clients ?? []).length >= 2, `${fixture.id} names its clients`);
    const captured = new Set();
    for (const step of fixture.steps) {
      for (const ref of JSON.stringify({ ...step, capture: undefined }).match(/"\$\w+"/g) ?? []) {
        assert.ok(captured.has(ref.slice(2, -1)), `${fixture.id}: ${ref} read before it is captured`);
      }
      for (const name of Object.keys(step.capture ?? {})) captured.add(name);
    }
  }
});

test("a fixture that reads a value it never captured fails loudly, not silently", () => {
  const broken = { id: "x", seed: { positions: [] }, steps: [{ op: "inbox", actor: "$nobody", as: "pos-1" }] };
  assert.throws(() => runFixture(broken, createReference()), /reads \$nobody before capturing it/);
});
