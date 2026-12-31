import test from "node:test";
import assert from "node:assert/strict";
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import { currentSteps, lifecycleAsksWatch, lifecycleSteps, waitsOn } from "../src/projects/object/lifecycleAsks.js";

import { botInbox } from "../src/workspaceStore/botInbox.js";

const sqlite = await import("./durableSqlite.mjs").catch((error) => {
  if (error.code !== "ERR_UNKNOWN_BUILTIN_MODULE") throw error;
  return null;
});

const sheet = (...rows) =>
  ["id,step,type,owner,builder,approvers,fyi,state,link", ...rows].join("\n");

test("failed verification only waits on the builder or falls back to the owner", () => {
  const [failed, neighbour] = lifecycleSteps(sheet(
    "qa,QA,verification,Lead,Builder,Reviewer,,failed,",
    "ux,UX,verification,Lead,,Reviewer,,active,",
  ));
  assert.equal(failed.state, "failed");
  assert.deepEqual(currentSteps([failed, neighbour]), [failed, neighbour]);
  assert.deepEqual(waitsOn(failed), [{ name: "Builder", role: "owner" }]);
  assert.deepEqual(waitsOn({ ...failed, builder: "" }), [{ name: "Lead", role: "owner" }]);
  assert.deepEqual(waitsOn({ ...failed, state: "active" }), [
    { name: "Lead", role: "owner" },
    { name: "Reviewer", role: "approve" },
  ]);
});

test("FYI and self-review placeholders leave genuine approvers and parked holds in place", () => {
  const steps = lifecycleSteps(sheet(
    "qa,QA,verification,Lead,,Urkel/Self Review UI Subagent; Builder's QA subagent; Bug Basher keeps blocking power (FYI); Bug Basher; Urkel (UX); Reviewer (FYI),Casey,active,",
    "ux,UX,verification,Lead,,Reviewer,,parked,",
    "live,Live,blocking,Lead,,,,waiting,",
  ));
  assert.deepEqual(steps[0].approvers, ["Bug Basher", "Urkel (UX)"]);
  assert.deepEqual(steps[0].fyi, ["Casey", "Bug Basher", "Reviewer"]);
  assert.deepEqual(steps[0].selfReview, ["Urkel/Self Review UI Subagent", "Builder's QA subagent"]);
  assert.deepEqual(currentSteps(steps).map(({ id }) => id), ["qa"]);
  assert.deepEqual(currentSteps(steps.slice(1)), []);
});

test("historical requires evidence and a completed live row and never supplies approvals", () => {
  const brief = "brief,Brief,blocking,Lead,,Reviewer,,historical,";
  const live = "live,Live,blocking,Lead,,,,done,https://example.com/deploy";
  const [recorded] = lifecycleSteps(sheet(brief + "https://example.com/rollout", live));
  assert.equal(recorded.state, "historical");
  assert.deepEqual(recorded.approved, []);
  assert.deepEqual(currentSteps(lifecycleSteps(sheet(brief + "https://example.com/rollout", live))), []);
  for (const rows of [[brief, live], [brief + "https://example.com/rollout"], [brief + "https://example.com/rollout", live, live], [brief + "https://example.com/rollout", live.split("https:")[0]]]) {
    assert.equal(currentSteps(lifecycleSteps(sheet(...rows)))[0].id, "brief");
  }
});

test("only complete skipped annotations close a step", () => {
  const valid = 'ux,UX,verification,Lead,,,,"skipped (no UI, Urkel Dec 13)",';
  const live = "live,Live,blocking,Lead,,,,waiting,";
  assert.equal(currentSteps(lifecycleSteps(sheet(valid, live)))[0].id, "live");
  for (const invalid of ["skipped (", "skipped ()", "skipped (reason) extra"]) {
    const steps = lifecycleSteps(sheet(`ux,UX,verification,Lead,,,,${invalid},`, live));
    assert.equal(currentSteps(steps)[0].id, "ux");
  }
});

test("saving failed verification retires approval asks and sends the builder the failure", { skip: !sqlite }, () => {
  const { sql } = sqlite.durableSqlite();
  const path = "projects/rollout/lifecycle.csv";
  const row = { path, noteId: "rollout" };
  const rows = { byPath: () => row, byNoteId: () => row };
  const inbox = botInbox(sql, { rows });
  const cards = new Map(["lead", "builder", "reviewer", "waiting", "delegate"].map((slug) => [slug, { slug }]));
  const watch = lifecycleAsksWatch(appDb(sql), {
    rows,
    ...objectPeople({ facts: null, rows }),
    inbox: () => inbox,
    bots: () => ({ cardOfMail: (mail) => cards.get(mail) }),
    areasRoot: () => null,
    pinned: () => true,
    waitingOn: () => true,
  });
  const save = (state, waitingOn = "") => watch.saved({
    path,
    text: `id,step,type,owner,builder,approvers,state,waiting_on,done when\nqa,QA,verification,Lead,Builder,Reviewer,${state},${waitingOn},QA passes`,
  });
  save("active");
  assert.equal(inbox.check("reviewer").length, 1);
  inbox.add({ bot: "delegate", noteId: row.noteId, note: path, kind: "doc", thread: "lifecycle:qa", threadKey: "lifecycle:qa", ask: true });
  save("failed");
  assert.equal(inbox.check("delegate").length, 0);
  assert.equal(inbox.check("reviewer").length, 0);
  assert.equal(inbox.check("lead").length, 0);
  assert.equal(inbox.check("waiting").length, 0);
  const [item] = watch.describe("builder", inbox.check("builder"));
  assert.equal(item.lifecycle.state, "failed");
  assert.equal(item.lifecycle.owner, "Builder");
  assert.match(item.lifecycle.unblock.action, /record the result in the qa row with by, at and link/);
  assert.doesNotMatch(item.lifecycle.unblock.action, /requesting approval/);
  save("failed", "Waiting");
  assert.equal(inbox.check("builder").length, 0);
  assert.equal(inbox.check("waiting").length, 1);
  assert.equal(inbox.check("reviewer").length, 0);
  save("failed");
  assert.equal(inbox.check("waiting").length, 0);
  assert.equal(inbox.check("builder").length, 1);
  save("active");
  assert.equal(inbox.check("builder").length, 0);
  assert.equal(inbox.check("reviewer").length, 1);
});

test("deferral also suspends deadline alerts", async () => {
  const { isResting } = await import("../src/projects/rules.js");
  assert.equal(isResting("Deferred"), true);
  assert.equal(isResting("in progress"), false);
});
