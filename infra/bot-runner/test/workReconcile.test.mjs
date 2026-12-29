import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { work } from "../src/work.mjs";

test("end preserves the inbox when a paginated work list changes during helper writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "context-work-reconcile-"));
  const inbox = join(dir, "inbox");
  mkdirSync(inbox);
  writeFileSync(join(inbox, "mail.json"), JSON.stringify({ type: "wake", unified: "1" }));
  writeFileSync(join(dir, "tasks.json"), JSON.stringify({ view: { snapshot: "OLD", tasks: [] }, jobs: {}, forms: {}, urgent: [] }));
  let calls = 0;
  const tasks = Array.from({ length: 45 }, (_, index) => ({ id: String(index), version: `v${index}`, disposition: "actionable" }));
  const call = async (fields) => {
    calls++;
    if (fields.workPage) return { snapshot: "CHANGED", total: 46, tasks: tasks.slice(20, 40), nextPage: "CHANGED:40" };
    return { snapshot: "A", total: 45, tasks: tasks.slice(0, 20), nextPage: "A:20" };
  };
  try {
    assert.equal(await work(dir, call, ["end"]), "pending");
    assert.ok(calls >= 6, `expected retries, got ${calls}`);
    assert.equal(readFileSync(join(dir, "inbox-stage"), "utf8"), "end");
    assert.equal(readFileSync(join(dir, "inbox-error"), "utf8"), "changed");
    assert.equal(existsSync(join(inbox, "mail.json")), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const harness of ["claude-code", "codex", "antigravity"]) test(harness + " waits for a large inbox and retries only the initial read before any claims", async t => {
  const { runEnvOf } = await import("../src/scripts.js");
  const { orient } = await import("../src/work.mjs");
  const dir = mkdtempSync(join(tmpdir(), "direct-check-"));
  const inbox = join(dir, "inbox");
  mkdirSync(inbox);
  const old = process.env.SLOW_INBOX_READ;
  t.after(() => {
    if (old === undefined) delete process.env.SLOW_INBOX_READ;
    else process.env.SLOW_INBOX_READ = old;
    rmSync(dir, {recursive:true,force:true});
  });
  const timeout = t.mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  const read = () => orient("https://test.invalid", "worker", {}, async () => Response.json({result:{content:[{text:"{}"}]}}));
  delete process.env.SLOW_INBOX_READ;
  await read();
  assert.equal(timeout.mock.calls[0].arguments[0],20000);
  let calls = 0;
  const busy = async () => {calls++; throw Object.assign(Error(), { name:"TimeoutError" });};
  await assert.rejects(work(dir,busy,["start"]));
  assert.equal(calls,1);
  const env = runEnvOf({ harness }, {});
  assert.equal(env.SLOW_INBOX_READ, "1");
  process.env.SLOW_INBOX_READ = env.SLOW_INBOX_READ;
  await read();
  assert.equal(timeout.mock.calls.at(-1).arguments[0],90000);
  const task = {kind:"mail", note:"mail/s.md", thread:"t_1", at:1797352226032, id:"new", version:"v", disposition:"actionable"};
  const page = {snapshot:"s",total:2,tasks:[task,{...task,id:"old",at:task.at-1}]};
  assert.equal(await work(dir,async () => calls===1 ? busy() : page,["start"]),"pending");
  assert.equal(calls,2);
  assert.deepEqual((await work(dir,read,["overview"])).map(x=>x.claim).sort(),["new:v","old:v"]);
  await assert.rejects(work(dir,busy,["start"]));
  assert.equal(calls,4);
  let denied=0;
  await assert.rejects(work(dir,async () => {denied++;throw Object.assign(Error(),{status:403});},["start"]));
  assert.equal(denied,1);
});

test("migrated bot receives current position work and a new comment on refresh", async t => {
  const dir = mkdtempSync(join(tmpdir(), "context-role-inbox-"));
  mkdirSync(join(dir, "inbox"));
  const prior = process.env.SLOW_INBOX_READ;
  t.after(() => {
    rmSync(dir, {recursive:true,force:true});
    if (prior === undefined) delete process.env.SLOW_INBOX_READ;
    else process.env.SLOW_INBOX_READ = prior;
  });
  const at = Date.now();
  process.env.SLOW_INBOX_READ = "1";
  const stale = {kind:"mail",thread:"before",at:at-864000000,id:"stale",version:"1",disposition:"actionable"};
  const review = {kind:"decision",authority:{id:"decision1",positions:["cto"]},id:"review",version:"1",disposition:"review"};
  const comment = {...stale,kind:"comment",thread:"after",id:"comment",at:at+1};
  let tasks = [stale,review];
  const read = async () => ({snapshot:tasks.map(t=>t.id).join("-"),total:tasks.length,tasks});
  const run = (...args) => work(dir,read,args);
  assert.equal(await run("start"),"pending");
  assert.equal((await run("claim","stale:1")).thread,"before");
  await run("verified","stale:1","prior answer confirmed in original thread");
  assert.deepEqual((await run("claim","review:1")).authority,review.authority);
  await run("verified","review:1","verified decision record");
  tasks = [stale,comment];
  assert.deepEqual((await run("refresh","--overview")).map(row=>row.claim).sort(),["comment:1","stale:1"]);
  assert.equal((await run("claim","comment:1")).thread,"after");
  await run("verified","comment:1","verified comment thread");
  tasks = [stale];
  assert.equal(await run("end"),"idle");
});

test("overview carries routing evidence for the helper without exposing raw claim internals", async t => {
  const dir = mkdtempSync(join(tmpdir(), "context-route-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "inbox"));
  const task = { id: "a", version: "1", kind: "doc", disposition: "actionable", roles: ["waiting"],
    stepOwner: "Requester", via: ["Lead"], since: 100, blocker: { owner: "Lead", due: 200 }, workKey: "private" };
  const run = (...args) => work(dir, async () => ({ snapshot: "v1", total: 1, tasks: [task] }), args);
  await run("start");
  const [row] = await run("overview");
  assert.deepEqual(row.blocker, task.blocker);
  assert.equal(row.since, 100);
  assert.equal(row.stepOwner, "Requester");
  assert.deepEqual(row.via, ["Lead"]);
  assert.equal("workKey" in row, false);
});

test("a busy refresh retries only the read, preserving held claims and consuming signals once", async t => {
  const dir = mkdtempSync(join(tmpdir(), "busy-refresh-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for (const folder of ["taken","inbox"]) mkdirSync(join(dir,folder));
  const tasks=[{id:"x",version:"1",kind:"doc",disposition:"actionable"}];
  const page=async()=>({snapshot:"a",total:1,tasks});
  await work(dir,page,["start"]);
  await work(dir,page,["claim","x:1"]);
  writeFileSync(join(dir,"inbox","mail.json"),'{"type":"wake"}');
  let calls=0;
  const busy=async()=>{if (++calls===1) throw Object.assign(Error(),{status:503}); return page();};
  await work(dir,busy,["refresh"]);
  assert.equal(calls,2);
  assert.equal((await work(dir,page,["claimed"]))[0].claim,"x:1");
  assert.ok(existsSync(join(dir,"taken","mail.json")));
  let denied=0;
  await assert.rejects(work(dir,async()=>{denied++;throw Object.assign(Error(),{status:403});},["refresh"]));
  assert.equal(denied,1);
});

// Sabotage, confirmed: without the save in `work.mjs`, or with it for mail too, this fails.
test("settling a comment is saved in Context, and nothing else is; a save that fails still settles it for this run", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "context-settle-"));
  mkdirSync(join(dir, "inbox"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tasks = ["comment", "comment", "comment", "mail"].map((kind, i) => ({ kind, note: "areas/kitchen.md", thread: `aaa${i}`, id: `t${i}`, version: "v1", disposition: "actionable" }));
  const saved = [];
  const call = async ({ block }) => {
    if (!block) return { snapshot: "s", total: tasks.length, tasks };
    saved.push(block);
    if (block.id === "t2") throw Error("no answer");
    return { snapshot: "s2", total: 0, tasks: [], settled: block.id === "t0" };
  };
  await work(dir, call, ["start"]);
  const settle = async (id) => (await work(dir, call, ["claim", `${id}:v1`]), await work(dir, call, ["verified", `${id}:v1`, "read it, it asks nothing"]));
  assert.equal(await settle("t0"), "verified");
  assert.match(await settle("t1"), /^verified \(for this run only: a person's comment/);
  assert.equal(await settle("t2"), "verified");
  assert.equal(await settle("t3"), "verified");
  assert.deepEqual(saved, ["t0", "t1", "t2"].map((id) => ({ id, version: "v1", done: true })));
  assert.deepEqual(await work(dir, call, ["list"]), []);
});

// SUPA-473. Sabotage, confirmed: `handedOver` not called in the first catch → the block reads as recorded.
for (const words of [
  "Keep it: a project you hold can't be blocked on another bot. Have a fresh subagent do it.",
  "Hand it over: a project you hold can't be blocked on a person with a mailbox. In its about.md set assignee: nora.",
]) test(`a held project's refused block keeps its claim, and the bot is told what to do instead (${words.slice(0, 7)})`, async (t) => {
  const { correctiveHint } = await import("../src/work.mjs");
  const dir = mkdtempSync(join(tmpdir(), "context-work-handoff-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ["inbox", "taken"]) mkdirSync(join(dir, name));
  writeFileSync(join(dir, "inbox", "1.json"), JSON.stringify({ type: "wake" }));
  const task = { id: "a".repeat(24), version: "b".repeat(24), kind: "project", note: "projects/p/about.md", disposition: "actionable", holds: true };
  const call = async ({ block }) => {
    if (block) throw Object.assign(Error("Check-in unavailable"), { detail: words });
    return { cursor: "1", snapshot: "s", total: 1, tasks: [task] };
  };
  await work(dir, call, ["start"]);
  const [{ claim }] = await work(dir, call, ["list"]);
  await work(dir, call, ["claim", claim]);
  await assert.rejects(work(dir, call, ["blocked", claim, "bot", "checker", "2027-01-15", "waiting on its review"]), (error) => correctiveHint(error) === words);
  assert.equal(JSON.parse(readFileSync(join(dir, "tasks.json"), "utf8")).jobs[claim].status, "claimed");
});
