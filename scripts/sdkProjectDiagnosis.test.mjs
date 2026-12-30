import test from "node:test";
import assert from "node:assert/strict";
import { diagnoseProject } from "../packages/projects/diagnoseProject.js";

const sheet = (rows) => ["id,step,type,state,estimate_min,link,owner,due,waiting_on,block_reason,seat", ...rows].join("\n");
const code = "code,Build,blocking,done,45,https://github.com/example/site/pull/12,builder";
const review = "review,Review,subagent approval,waiting,15,,builder,,,,cto";
const read = (rows, props = {}) => diagnoseProject({ status: "in progress", builder: "builder", ...props }, sheet(rows));

test("weighted progress and current-version checks never assume a helper is running", () => {
  const d = read([code, review]);
  assert.equal(d.percent, 75);
  assert.equal(d.state, "review");
  assert.equal(read([code, review.replace("waiting", "active")]).state, "verify");
  assert.equal(read([code, review.replace("waiting", "blocked")]).state, "unknown");
  assert.equal(read([code, review.replace("waiting", "failed")]).state, "failed");
  assert.equal(read([code, review.replace(",,,,cto", ",,Ada,,cto")]).state, "dependency");
  assert.equal(read([code, review], { status: "on hold" }).state, "paused");
});
test("missing evidence or a missing sheet cannot yield completion", () => {
  assert.equal(read([code.replace("https://github.com/example/site/pull/12", "")]).state, "unknown");
  assert.equal(diagnoseProject({ status: "finished" }, null).state, "unavailable");
  assert.equal(read([code, review.replace("15", "")]).percent, null);
  assert.equal(read([code], { status: "finished" }).state, "complete");
  assert.equal(read([code, review], { status: "finished" }).state, "inconsistent");
});
test("observation is distinct from closure and failures take precedence", () => {
  const monitor = "audit,Observe,monitoring,waiting,15,,builder,2027-01-04";
  assert.equal(read([code, monitor]).state, "monitoring");
  assert.equal(read([code, monitor, review]).state, "review");
  assert.equal(read([monitor.replace("waiting", "failed")]).state, "failed");
  assert.equal(read([monitor.replace("01-04", "02-30")]).state, "unknown");
});
test("unrecognized blocks ask for a diagnosis without dispatching", () => {
  const block = "qa,Verify,blocking,blocked,10,,builder";
  assert.match(read([block]).next, /Ask builder/);
  assert.equal(read([block + ",,,access: preview"]).state, "access");
  assert.equal(read([block + ",,,hold: owner"]).state, "hold");
});

test("a missing due column does not abort diagnosis", () => {
  const text = "id,step,type,state,owner\naudit,Observe,monitoring,waiting,Ada";
  assert.equal(diagnoseProject({}, text).state, "unknown");
  assert.equal(diagnoseProject({ status: "finished" }, text).state, "inconsistent");
});

test("only a documented retrospective brief can count as historical", () => {
  const finished = { status: "finished" };
  const live = "live,Release,blocking,done,15,delivery.md,builder";
  const brief = "brief,Plan,blocking,historical,15,brief.md,builder";
  assert.equal(read([brief, live], finished).state, "complete");
  assert.equal(read([brief, code], finished).state, "inconsistent");
  const invalid = read([brief.replace("brief,", "qa,"), live], finished);
  assert.equal(invalid.state, "inconsistent");
  assert.equal(invalid.percent, 50);
});

test("completion requires evidence and all blocking approvals", () => {
  const invalid = read([code.replace(/https:[^,]+/, "TBD")], { status: "finished" });
  assert.equal(invalid.state, "unknown");
  assert.equal(invalid.percent, 0);
  const assess = (approved) =>
    diagnoseProject({ status: "finished" }, "id,step,state,approvers,approved,link\nqa,Check,done,Ada;Bob;Fay (FYI)," + approved + ",qa.md");
  assert.equal(assess("Ada").state, "unknown");
  assert.equal(assess("Ada (yesterday);@bob").state, "complete");
  assert.equal(diagnoseProject({}, "id,step,state,approvers\nqa,Check,waiting,Fay (FYI)").state, "ready");
});

test("raw and projected failure counts escalate the third failed seat check", () => {
  const row = "qa,Review,subagent approval,failed,cto,";
  const assess = (column, value) => diagnoseProject({}, "id,step,type,state,seat," + column + "\n" + row + value);
  const projected = assess("check_failures", "3");
  assert.deepEqual(assess("check_run", "for reviewer · fails 3"), projected);
  assert.equal(projected.state, "decision");
  assert.match(projected.next, /lead/i);
  assert.equal(assess("check_failures", "2").state, "failed");
});

test("malformed sheets never certify delivery", () => {
  for (const csv of [
    'id,step,state,link\nb,Build,done,"result.md\nq,QA,waiting,',
    "id,step,state,state,link\nb,Build,done,failed,result.md",
    "id,step,state,link\nb,Build,done,result.md,failed",
  ]) {
    assert.equal(diagnoseProject({ status: "finished" }, csv).state, "unavailable");
  }
});

test("a PR review needs a seat and the reviewed commit, and cannot cover a later build", () => {
  const pr = "https://github.com/example/site/pull/12";
  const build = code.replace(pr, pr + " abcdef12345");
  const checked = review.replace("waiting", "done").replace("15,,", "15," + pr + ",");
  const assess = (row) => read([build, row], { status: "finished" });
  assert.equal(assess(checked).state, "unknown");
  assert.equal(assess(checked.replace(pr, pr + " 7654321")).percent, 75);
  const matching = checked.replace(pr, pr + " abcdef1");
  assert.equal(assess(matching).state, "complete");
  assert.equal(assess(matching.replace("cto", "")).state, "unknown");
});

test("a blocked project needs an explicit matching independent review request", () => {
  const block = "qa,Verify,blocking,blocked,10,,builder";
  const candidate = review.replace("Review", "Review #12");
  const ask = "Start independent review #12";
  assert.equal(read([block, candidate], { ask }).state, "review");
  assert.equal(read([block, candidate], { ask: ask + "3" }).state, "unknown");
  assert.equal(read([block, candidate.replace("cto", "")], { ask }).state, "unknown");
});

test("a scheduled pilot followed by rollout is observation, not an early launch", () => {
  const sheet = "id,step,state,owner,due\npilot,Live read,waiting,Ada,2027-01-01\nrollout,Launch,waiting,Ada,2027-01-02";
  const diagnosis = diagnoseProject({}, sheet);
  assert.equal(diagnosis.state, "monitoring");
  assert.equal(diagnosis.due, "2027-01-01");
});

test("a merge receipt identifies the reviewed PR head separately from the merge commit", () => {
  const pr = "https://github.com/example/site/pull/12";
  const receipt = code.replace(pr, pr + " — merged as aaaaaaa111; head bbbbbbb222; checks passed");
  const checked = review.replace("waiting", "done").replace("15,,", "15," + pr + "/commits/bbbbbbb222,");
  assert.equal(read([receipt, checked]).percent, 100);
  assert.equal(read([receipt, checked.replace("bbbbbbb222", "aaaaaaa111")]).percent, 75);
  assert.equal(read([receipt, checked.replace("bbbbbbb222", "ccccccc333")]).percent, 75);
  assert.equal(read([receipt, checked.replace("bbbbbbb222", "ccccccc333 head bbbbbbb222")]).percent, 75);
  const different = code.replace(pr, pr + " aaaaaaa111 " + pr + "3 head bbbbbbb222");
  assert.equal(read([different, checked]).percent, 75);
});

test("assigned dated monitoring stays visible without consuming delivery minutes", () => {
  const monitor = "audit,Observe,monitoring,waiting,15,,builder,2027-01-04";
  const d = read([code, monitor], { status: "finished" });
  assert.deepEqual([d.state, d.percent, d.total, d.remaining], ["monitoring", 100, 45, 0]);
  assert.equal(read([code, monitor.replace("waiting", "done")]).percent, 100);
  assert.equal(read([monitor]).percent, null);
  assert.equal(read([code, monitor.replace("monitoring", "blocking")]).percent, 75);
  assert.equal(read([code, monitor.replace("builder", "")]).percent, 75);
  assert.equal(read([code, monitor.replace("waiting", "failed")]).state, "failed");
  assert.equal(read([code, monitor.replace("waiting", "failed")], { status: "finished" }).state, "inconsistent");
});

const universal = (rows, props = {}) => diagnoseProject({ builder: "Ava", ...props },
  ["id,step,type,assignee,estimate_min,state,depends_on,blocked_by,done_when,instructions,evidence", ...rows].join("\n"));
const plan = "plan,Plan,work,builder,20,done,,,,,notes/plan.md";
const venue = "venue,Choose,work,@Nia,20,pending,plan,,,,";
test("completed dependencies free work and preserve generic evidence", () => {
  const d = universal([venue, plan]);
  assert.deepEqual([d.state,d.percent,d.stepId,d.owner], ["ready",50,"venue","@Nia"]);
  assert.equal(universal([venue]).state, "inconsistent");
  assert.equal(universal([venue, plan.replace("done,,","pending,venue,")]).state, "inconsistent");
  assert.equal(universal([venue, plan.replace("done", "cancelled")]).state, "dependency");
});
test("independent reviews stay available when release is blocked", () => {
  const blocked = venue.replace("pending,plan,,", "blocked,plan,Missing access,");
  const review = "mix,Listen,review,subagent:producer,10,ready,plan,,,,";
  assert.equal(universal([blocked, plan]).reason, "Missing access");
  assert.equal(universal([blocked, plan, review]).state, "review");
  assert.equal(universal([plan,review.replace("ready", "done") + "review.mp3"]).percent, 100);
  assert.equal(universal([plan,review.replace("ready", "waiting")]).state, "waiting");
});
