/**
 * A chat's turn and a helper on the person's own computer (docs/decisions/app-and-console/node-runs.md), as whatever
 * drives them in the cloud asks for them: only on a computer the asking person owns, one run for one attempt, an
 * older attempt and its grant ended first, and a message that never lands twice.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { sha256Hex } from "../src/controlPlane.js";
import { routeMachineEvent } from "../src/botRunner/machineRun.js";
import { handleMachineJob, MACHINE_JOB_PATHS } from "../src/machines/jobRoutes.js";
import { opOf } from "../src/texStore/move.js";
import { failures } from "../src/workspaceStore/nodeRuns.js";
import { MACHINE_OPS, serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { FACTS, machineWorld, protocol } from "./machineWorld.mjs";

const ORIGIN = "https://mcp.example.test";
const NODE_FACTS = { ...FACTS, botRuns: true, turnRuns: true, helperRuns: true, messageAcks: true, runChecks: true };
const GROUP = "a".repeat(64);
const ON = ["bots.own-computers"];

function fakeControlPlane(machines) {
  const grants = new Map();
  return {
    grants,
    revokeFails: false,
    async texMachineRunGrant({ runId, expiresAt }) {
      const accessToken = `cat_run_${grants.size + 1}_000000000000`;
      grants.set(runId, { accessToken, revoked: false });
      return { accessToken, expiresAt };
    },
    async texMachineRunRevoke(runId) {
      if (this.revokeFails) return null;
      if (grants.has(runId)) grants.get(runId).revoked = true;
      return { revoked: 1 };
    },
    async texMachinesForChat() {
      return machines.map((machineId) => ({ machineId, workspaceId: "ws_a", ownerId: "user_owner" }));
    },
  };
}

function session(fields = {}) {
  const made = { actorClientId: "context_texts", actorUserId: "user_owner", scopes: ["context:read", "context:write", "context:private"], flags: ON, workspaceId: "ws_a", workspaces: [{ workspaceId: "ws_a", slug: "nora", role: "owner", kind: "personal" }], ...fields };
  Object.defineProperty(made, "accessToken", { value: "cat_parent_token_000000", enumerable: false });
  return made;
}

async function setup({ facts = NODE_FACTS, machine = {} } = {}) {
  const w = machineWorld({ workspaceId: "ws_a" });
  const namespace = {
    idFromName: (name) => name,
    get: () => ({ fetch: async (request) => await serveMachineCall({ machines: w.machines, machineSockets: w.sockets }, opOf(request), JSON.parse(await request.text())) }),
  };
  const env = { WORKSPACE_STORE: namespace, APP_ORIGIN: "https://app.example.test" };
  const mac = await w.add("mch_1", machine);
  const server = await w.connect(mac, { hello: { facts } });
  const controlPlane = fakeControlPlane(["mch_1"]);
  const ask = async (path, body, who = session()) => {
    assert.ok(MACHINE_JOB_PATHS.has(path));
    const response = await handleMachineJob(new Request(`${ORIGIN}${path}`, { method: "POST", body: JSON.stringify(body) }), env, who, { path, controlPlane, origin: ORIGIN, store: null, now: () => w.clock.at });
    return await response.json();
  };
  const turn = (fields = {}) => ({ workspaceId: "ws_a", machineId: "mch_1", kind: "turn", turnId: "chat 1 / turn 9", attempt: 1, tool: "claude", permission: "full", brief: "What's on today?", system: "Who you are.", ...fields });
  const helper = (fields = {}) => ({ workspaceId: "ws_a", machineId: "mch_1", kind: "helper", jobId: "thread_1", part: 1, tool: "claude", permission: "full", brief: "Fix the flaky test.", ...fields });
  const assigned = () => server.sent.filter((frame) => frame.type === "assign");
  /** The runner answers each message as it comes, with `state`. */
  const answering = (state) => {
    const send = server.send;
    server.send = function (raw) {
      send.call(server, raw);
      const frame = JSON.parse(raw);
      if (frame.ack === true && state !== null) queueMicrotask(() => void w.frame(server, { type: "delivered", runId: frame.runId, messageId: frame.messageId, state }));
    };
    return () => (server.send = send);
  };
  return { w, env, mac, server, controlPlane, ask, turn, helper, assigned, answering };
}

test("a turn starts on the person's own computer, in the work folder, with its words and its grant named", async () => {
  const { w, server, controlPlane, ask, turn } = await setup();
  const body = await ask("/agent/machine/assign", turn({ folder: "/srv/code", computerUse: true }));
  assert.equal(body.ok, true, JSON.stringify(body));
  const frame = server.last();
  assert.equal(protocol.parseServerFrame(JSON.stringify(frame)).ok, true);
  assert.deepEqual([frame.type, frame.kind, frame.folder, frame.system, frame.brief, frame.fromOwner, frame.computerUse, "forBot" in frame], ["assign", "turn", "@work", "Who you are.", "What's on today?", true, false, false]);
  // Whatever folder the object itself is given, a turn stays out of it.
  const direct = await w.call(MACHINE_OPS.ASSIGN, w.assignment("mch_1", { kind: "turn", jobId: "t2", folder: "/srv/code" }));
  assert.deepEqual([direct.ok, server.sent.pop().folder], [true, "@work"]);
  // The hash names the grant to whoever must end it; the token itself goes to the runner alone.
  const { accessToken } = controlPlane.grants.get(body.runId);
  assert.equal(frame.grant.token, accessToken);
  assert.equal(body.grant, await sha256Hex(accessToken));
  assert.equal(JSON.stringify(body).includes(accessToken), false);
});

test("nobody's turn or helper runs on a computer they do not own, however it was lent", async () => {
  const everyone = { who: "everyone", askFirst: false, slots: 2, network: true, helpers: true };
  const { w, server, controlPlane, ask, turn, helper, assigned } = await setup();
  await w.call("ws.machine.set", { id: "mch_1", by: "user_owner", patch: { bots: "workspace", chats: { "texts-user_other": everyone, [`group-${GROUP.slice(0, 58)}`]: everyone } } });
  const other = session({ actorUserId: "user_other" });
  // The control: a plain job of theirs is let in by those very rules.
  const job = await ask("/agent/machine/assign", { workspaceId: "ws_a", machineId: "mch_1", jobId: "job_1", part: 1, tool: "claude", folder: "/srv/code", permission: "edits", brief: "x", doneWhen: "" }, other);
  assert.equal(job.ok, true, JSON.stringify(job));
  const before = { sent: server.sent.length, grants: controlPlane.grants.size };
  const group = session({ actorClientId: "context_texts_group", texChatId: GROUP });
  for (const body of [turn(), helper(), turn({ fromOwner: true, askerId: "user_owner" })]) {
    assert.equal((await ask("/agent/machine/assign", body, other)).code, "not_owner");
    // A group's turn, even one the computer's owner tagged Tex for.
    assert.equal((await ask("/agent/machine/assign", body, group)).code, "not_owner");
  }
  // And the workspace object itself, asked past the gateway's check: refused again there.
  for (const kind of ["turn", "helper"]) {
    const direct = await w.call(MACHINE_OPS.ASSIGN, w.assignment("mch_1", { kind, askerId: "user_other", fromOwner: true, folder: "@work" }));
    assert.equal(direct.code, "not_owner");
  }
  assert.deepEqual({ sent: server.sent.length, grants: controlPlane.grants.size }, before, "something was sent or minted");
  assert.equal(assigned().length, 1);
});

test("a body cannot say its work is a bot's, nor pick a tool the runner has no driver for", async () => {
  const { server, controlPlane, ask, turn, helper } = await setup();
  const response = await ask("/agent/machine/assign", helper({ bot: { ownerId: "user_owner", name: "x" } }));
  assert.equal(response.error, "invalid_request");
  for (const tool of ["pi", "antigravity", undefined]) assert.equal((await ask("/agent/machine/assign", turn({ tool }))).code, "tool");
  assert.equal(server.sent.some((frame) => frame.type === "assign"), false);
  assert.equal(controlPlane.grants.size, 0);
});

test("with the flag off nothing new is reachable, and a job is as it was", async () => {
  const { server, controlPlane, ask, turn, helper } = await setup();
  for (const flags of [[], undefined, ["some.other"]]) {
    const off = session({ flags });
    for (const body of [turn(), helper()]) assert.deepEqual(await ask("/agent/machine/assign", body, off), { ok: false, code: "notOn" });
    assert.deepEqual(await ask("/agent/machine/status", { workspaceId: "ws_a", runId: `run_${"0".repeat(24)}` }, off), { ok: false, code: "notOn" });
  }
  assert.equal(controlPlane.grants.size, 0);
  // The same job, the flag off and on: the same frame, answer, read and delivery, with none of the new fields.
  const shapes = [];
  for (const flags of [[], ON]) {
    const who = session({ flags });
    const answer = await ask("/agent/machine/assign", { workspaceId: "ws_a", machineId: "mch_1", jobId: "job_1", part: 1, tool: "claude", folder: "/srv/code", permission: "edits", brief: "Fix it.", doneWhen: "" }, who);
    const frame = server.last();
    const deliver = await ask("/agent/machine/deliver", { workspaceId: "ws_a", runId: answer.runId, messageId: "m1", text: "also this" }, who);
    const message = server.last();
    const { run } = await ask("/agent/machine/run", { workspaceId: "ws_a", runId: answer.runId }, who);
    const cancel = await ask("/agent/machine/cancel", { workspaceId: "ws_a", runId: answer.runId }, who);
    shapes.push([answer, frame, deliver, message, run, cancel].map((held) => Object.keys(held).sort()));
    assert.deepEqual([deliver, cancel], [{ ok: true }, { ok: true }]);
  }
  assert.deepEqual(shapes[0], shapes[1]);
  assert.deepEqual(shapes[0][0], ["deadline", "ok", "powers", "runId"]);
  for (const key of ["kind", "forBot", "system", "ack"]) for (const held of shapes[0]) assert.equal(held.includes(key), key === "kind" && held.includes("messageId"), key);
});

test("a runner that does not say it takes them is sent nothing it would choke on", async () => {
  for (const missing of ["turnRuns", "messageAcks", "runChecks"]) {
    const { [missing]: _gone, ...facts } = NODE_FACTS;
    const { server, controlPlane, ask, turn } = await setup({ facts });
    const sent = server.sent.length;
    assert.equal((await ask("/agent/machine/assign", turn())).code, "runnerTooOld", missing);
    assert.equal(server.sent.length, sent);
    assert.ok([...controlPlane.grants.values()].every((grant) => grant.revoked));
  }
});

test("the same attempt asked for again, even at the same moment, is one run", async () => {
  const { controlPlane, ask, turn, assigned } = await setup();
  const [a, b] = await Promise.all([ask("/agent/machine/assign", turn()), ask("/agent/machine/assign", turn())]);
  const c = await ask("/agent/machine/assign", turn({ brief: "changed" }));
  assert.deepEqual([a.ok, b.ok, c.ok], [true, true, true]);
  assert.equal(new Set([a.runId, b.runId, c.runId]).size, 1);
  assert.equal([a, b, c].filter((answer) => answer.already === true).length, 2);
  // Each names the one grant that works, and any other made on the way was taken back.
  assert.equal(new Set([a.grant, b.grant, c.grant]).size, 1);
  const live = [...controlPlane.grants].filter(([, grant]) => !grant.revoked);
  assert.deepEqual(live.map(([runId]) => runId), [a.runId]);
  assert.equal(assigned().length, 1);
});

test("a newer attempt ends the older one and its grant before its own grant exists", async () => {
  const { server, controlPlane, ask, turn, assigned } = await setup();
  const first = await ask("/agent/machine/assign", turn());
  // Its grant can't be taken back: nothing new starts while it might act.
  controlPlane.revokeFails = true;
  assert.deepEqual(await ask("/agent/machine/assign", turn({ attempt: 2 })), { ok: false, code: "supersede_failed" });
  assert.equal(assigned().length, 1);
  assert.equal(controlPlane.grants.size, 1);
  assert.deepEqual(server.last(), { type: "cancel", runId: first.runId, reason: "superseded" });
  // Asked again, that grant is still named, though its run ended the first time.
  controlPlane.revokeFails = false;
  const mint = controlPlane.texMachineRunGrant.bind(controlPlane);
  controlPlane.texMachineRunGrant = async (fields) => {
    assert.equal(controlPlane.grants.get(first.runId).revoked, true, "a second grant beside a live one");
    return await mint(fields);
  };
  const second = await ask("/agent/machine/assign", turn({ attempt: 2 }));
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal((await ask("/agent/machine/run", { workspaceId: "ws_a", runId: first.runId })).run.result.error, "superseded");
  // The older attempt, late: refused, and the newer one is let be.
  assert.equal((await ask("/agent/machine/assign", turn())).code, "superseded");
  assert.equal((await ask("/agent/machine/assign", turn({ attempt: 2 }))).runId, second.runId);
  assert.equal((await ask("/agent/machine/assign", turn({ attempt: 3 }))).ok, true);
  const other = await ask("/agent/machine/assign", turn({ turnId: "another", attempt: 1 }));
  assert.equal(other.ok, true, "another turn is its own");
});

test("an attempt below one that ran is refused, and one the runner refused may be asked for again", async () => {
  const { w, server, ask, turn } = await setup();
  assert.equal((await ask("/agent/machine/assign", turn({ attempt: 2 }))).ok, true);
  assert.equal((await ask("/agent/machine/assign", turn({ attempt: 1 }))).code, "superseded");
  const refused = await ask("/agent/machine/assign", turn({ turnId: "t2" }));
  await w.frame(server, { type: "refuse", runId: refused.runId, code: "busy" });
  const again = await ask("/agent/machine/assign", turn({ turnId: "t2" }));
  assert.equal(again.ok, true);
  assert.notEqual(again.runId, refused.runId);
  // One that started and ended is spent: never run a second time.
  await w.frame(server, { type: "accept", runId: again.runId });
  await w.frame(server, { type: "result", runId: again.runId, outcome: "failed", error: "failed", wallMs: 5 });
  const spent = await ask("/agent/machine/assign", turn({ turnId: "t2" }));
  assert.deepEqual([spent.already, spent.runId], [true, again.runId]);
});

test("one person's thread id never finds, ends or names the folder of somebody else's", async () => {
  const { w, server, ask, helper } = await setup();
  await w.call("ws.machine.set", { id: "mch_1", by: "user_owner", patch: { bots: "workspace" } });
  const mine = await ask("/agent/machine/assign", helper({ jobId: "bot_b" }));
  const frame = server.last();
  // What names a stranger's folder on the computer: never a word a caller picked.
  assert.notEqual(frame.jobId, "bot_b");
  // Somebody else's bot's helper, the same thread id, a later part.
  const theirs = { kind: "helper", jobId: "bot_b", part: 5, bot: { ownerId: "user_other", name: "theirs" } };
  assert.deepEqual((await w.call(MACHINE_OPS.CLAIM, theirs)).earlier, []);
  const started = await w.call(MACHINE_OPS.ASSIGN, w.assignment("mch_1", { ...theirs, askerId: "user_owner", fromOwner: true, folder: "@work" }));
  assert.equal(started.ok, true, JSON.stringify(started));
  const sent = server.last();
  assert.deepEqual([sent.forBot, sent.fromOwner, sent.computerUse, sent.helpers], [true, false, false, false]);
  assert.notEqual(sent.jobId, frame.jobId);
  assert.equal(w.machines.run(mine.runId).state, "assigned", "it ended another person's helper");
  // Two bots of one person are two.
  const second = await w.call(MACHINE_OPS.CLAIM, { ...theirs, part: 6, bot: { ownerId: "user_other", name: "second" } });
  assert.deepEqual(second.earlier, []);
  // Held to its bot's own rules: refused where bots are not let in, and never in the owner's folder with another tool.
  const at = (fields) => w.call(MACHINE_OPS.ASSIGN, w.assignment("mch_1", { ...theirs, jobId: "t9", folder: "@work", ...fields }));
  assert.equal((await at({ tool: "codex" })).code, "tool");
  assert.equal((await at({ kind: "turn" })).code, "bad_assign");
  assert.equal((await at({ bot: { name: "nobody's" } })).code, "bad_assign");
  await w.call("ws.machine.set", { id: "mch_1", by: "user_owner", patch: { bots: "mine" } });
  assert.equal((await at({})).code, "botsNotAllowed");
});

test("a message is ok only once the runner took it, and the same one is never sent on again", async () => {
  const { server, ask, turn, answering } = await setup();
  const { runId } = await ask("/agent/machine/assign", turn());
  const say = (messageId, fields = {}) => ask("/agent/machine/deliver", { workspaceId: "ws_a", runId, messageId, text: "the blue one", ...fields });
  const heard = (id) => server.sent.filter((frame) => frame.messageId === id).length;
  let stop = answering("written");
  assert.deepEqual(await say("m1"), { ok: true, state: "written" });
  assert.deepEqual(server.last(), { type: "message", runId, messageId: "m1", kind: "note", from: "the person", text: "the blue one", ack: true });
  assert.deepEqual(await say("m1"), { ok: true, state: "written" });
  assert.equal(heard("m1"), 1);
  // A name an object already has is only a name.
  assert.deepEqual(await say("constructor"), { ok: true, state: "written" });
  stop();
  stop = answering("queued");
  assert.deepEqual(await say("m2", { interrupt: true }), { ok: true, state: "queued" });
  assert.deepEqual([server.last().type, server.last().ack], ["interrupt", true]);
  stop();
  stop = answering("gone");
  assert.deepEqual(await say("m3"), { ok: false, code: "gone" });
  stop();
  server.close(1000);
  assert.deepEqual(await say("m4"), { ok: false, code: "offline" });
});

test("a message nobody answers for is not said to have landed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { w, server, ask, turn } = await setup();
  const { runId } = await ask("/agent/machine/assign", turn());
  const waiting = ask("/agent/machine/deliver", { workspaceId: "ws_a", runId, messageId: "m1", text: "x" });
  while (server.last().messageId !== "m1") await new Promise((resolve) => setImmediate(resolve));
  // Another computer's word on it is nobody's.
  const theirs = await w.connect(await w.add("mch_2", { ownerId: "user_other" }), { hello: { facts: NODE_FACTS } });
  await w.frame(theirs, { type: "delivered", runId, messageId: "m1", state: "written" });
  // An answer for a message never sent is no answer, and keeps nothing.
  await w.frame(server, { type: "delivered", runId, messageId: "m9", state: "written" });
  assert.deepEqual(w.machines.run(runId).mail, { m1: "sent" });
  t.mock.timers.tick(10_000);
  assert.deepEqual(await waiting, { ok: false, code: "no_answer" });
  // Said late, it is known when asked again, and is not sent a second time.
  await w.frame(server, { type: "delivered", runId, messageId: "m1", state: "written" });
  assert.deepEqual(await ask("/agent/machine/deliver", { workspaceId: "ws_a", runId, messageId: "m1", text: "x" }), { ok: true, state: "written" });
  assert.equal(server.sent.filter((frame) => frame.messageId === "m1").length, 1);
});

test("asked after a run, the runner itself answers; one it no longer has ends as lost", async (t) => {
  const { w, server, ask, turn } = await setup();
  const { runId } = await ask("/agent/machine/assign", turn());
  await w.frame(server, { type: "accept", runId });
  const status = (who) => ask("/agent/machine/status", { workspaceId: "ws_a", runId }, who);
  const asked = async (waiting) => {
    while (server.last().type !== "checkRun") await new Promise((resolve) => setImmediate(resolve));
    const { askId } = server.last();
    server.sent.pop();
    return { waiting, askId };
  };
  let held = await asked(status());
  await w.frame(server, { type: "runState", askId: held.askId, runId, state: "running", idleMs: 1200 });
  assert.deepEqual(await held.waiting, { ok: true, answered: true, online: true, state: "running", idleMs: 1200 });
  // Somebody else's question about it is about no run.
  assert.deepEqual(await status(session({ actorUserId: "user_other" })), { ok: false, code: "unknown_run" });
  // Another computer's word on it changes nothing.
  const theirs = await w.connect(await w.add("mch_2", { ownerId: "user_other" }), { hello: { facts: NODE_FACTS } });
  await w.frame(theirs, { type: "runState", askId: "ask_x", runId, state: "unknown" });
  await w.frame(theirs, { type: "delivered", runId, messageId: "m1", state: "written" });
  assert.equal(w.machines.run(runId).state, "running");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  held = await asked(status());
  t.mock.timers.tick(5_000);
  assert.deepEqual(await held.waiting, { ok: true, answered: false, online: true, state: "running" });
  held = await asked(status());
  await w.frame(server, { type: "runState", askId: held.askId, runId, state: "unknown" });
  assert.deepEqual(await held.waiting, { ok: true, answered: true, online: true, state: "ended" });
  assert.equal(w.machines.run(runId).result.outcome, "lost");
});

test("a read says every different step it took, and never hides that one was missed", async () => {
  const { w, server, ask, turn } = await setup();
  const { runId } = await ask("/agent/machine/assign", turn());
  await w.frame(server, { type: "accept", runId });
  const step = (seq, tool, action) => w.frame(server, { type: "step", runId, seq, tool, action, at: w.clock.at });
  // More steps than the row keeps: the first is still among what it ran.
  await step(1, "context", "write");
  for (let seq = 2; seq <= 60; seq += 1) await step(seq, "shell", "run");
  w.clock.at += 5000;
  await w.frame(server, { type: "said", runId, seq: 61, kind: "text", text: "Done.", at: w.clock.at });
  const read = async () => (await ask("/agent/machine/run", { workspaceId: "ws_a", runId })).run;
  let run = await read();
  assert.equal(run.steps.some((held) => held.action === "write"), false);
  assert.deepEqual(run.ran, [{ tool: "context", action: "write" }, { tool: "shell", action: "run" }]);
  assert.deepEqual([run.kind, run.lastProgressAt, run.stepsMissed], ["turn", w.clock.at, false]);
  await step(63, "file", "read");
  run = await read();
  assert.equal(run.stepsMissed, true);
  // The runner's own count at the end is held against what came, too.
  const second = await ask("/agent/machine/assign", turn({ turnId: "t2" }));
  await w.frame(server, { type: "result", runId: second.runId, outcome: "finished", answer: "ok", lastStep: 3, wallMs: 5 });
  assert.equal((await ask("/agent/machine/run", { workspaceId: "ws_a", runId: second.runId })).run.stepsMissed, true);
});

test("a call that failed is said once the run ends, on its step and on what it ran", async () => {
  const { w, server, ask, turn } = await setup();
  const { runId } = await ask("/agent/machine/assign", turn());
  const calls = [["context", "write"], ["context", "fetch"], ["web", undefined], ["context", "fetch"]];
  for (const [at, [tool, action]] of calls.entries()) await w.frame(server, { type: "step", runId, seq: at + 1, tool, ...(action ? { action } : {}), at: w.clock.at });
  const read = async () => (await ask("/agent/machine/run", { workspaceId: "ws_a", runId })).run;
  assert.equal(JSON.stringify(await read()).includes("failed"), false);
  // A tool it never ran here is not added, whatever the runner says; neither is a step.
  await w.frame(server, { type: "result", runId, outcome: "finished", answer: "Saved it.", lastStep: 4, wallMs: 5, failedSteps: [1, 2, 3, 9], failedCalls: [{ tool: "context", action: "write" }, { tool: "web" }, { tool: "mail", action: "send" }, { tool: "context" }] });
  const run = await read();
  assert.deepEqual(run.ran, [{ tool: "context", action: "write", failed: true }, { tool: "context", action: "fetch" }, { tool: "web", action: null, failed: true }]);
  assert.deepEqual(run.steps.map((step) => [step.seq, step.failed]), [[1, true], [2, true], [3, true], [4, undefined]]);
  assert.equal(run.stepsMissed, false);
  // Said again after a reconnect, it changes nothing.
  await w.frame(server, { type: "result", runId, outcome: "finished", answer: "Saved it.", lastStep: 4, wallMs: 5 });
  assert.deepEqual((await read()).ran, run.ran);
  // An ordinary job's row is as it was.
  const row = { steps: [{ seq: 1 }], ran: [{ tool: "web", action: null }] };
  assert.deepEqual(failures({ ...row, kind: "job" }, { failedSteps: [1], failedCalls: [{ tool: "web" }] }), {});
});

test("a stop names its own grant, is done when the run already ended, and says when the grant would not go", async () => {
  const { w, server, controlPlane, ask, turn } = await setup();
  const { runId } = await ask("/agent/machine/assign", turn());
  const stop = () => ask("/agent/machine/cancel", { workspaceId: "ws_a", runId });
  controlPlane.revokeFails = true;
  assert.deepEqual(await stop(), { ok: false, code: "grant_not_ended" });
  controlPlane.revokeFails = false;
  await w.frame(server, { type: "result", runId, outcome: "cancelled", wallMs: 5 });
  assert.deepEqual(await stop(), { ok: true });
  assert.equal(controlPlane.grants.get(runId).revoked, true);
});

test("a frame past what a runner is sent is refused before a run is made", async () => {
  const { w, controlPlane, ask, turn, assigned } = await setup();
  // Under the schema's 200,000 characters, over a megabyte as JSON.
  const answer = await ask("/agent/machine/assign", turn({ system: "\u0001".repeat(199_000) }));
  assert.equal(answer.code, "too_large");
  assert.equal(assigned().length, 0);
  assert.deepEqual(w.machines.liveRuns("mch_1"), []);
  assert.ok([...controlPlane.grants.values()].every((grant) => grant.revoked));
  assert.equal((await ask("/agent/machine/assign", turn({ system: "x".repeat(200_000) }))).ok, true);
});

test("Tex's job objects hear of jobs only: a turn's or a helper's events stay here", async () => {
  const { w, ask, turn, helper } = await setup();
  const ids = [(await ask("/agent/machine/assign", turn())).runId, (await ask("/agent/machine/assign", helper())).runId];
  const job = await w.call(MACHINE_OPS.ASSIGN, w.assignment("mch_1"));
  // Two slots, both taken by the turn and the helper; a job run stands in for the control.
  assert.equal(job.code, "busy");
  w.machines.start({ runId: `run_${"1".repeat(24)}`, machineId: "mch_1", jobId: "job_1", chat: "c", fromOwner: true, askerId: "user_owner", part: 1 });
  const told = [];
  for (const runId of [...ids, `run_${"1".repeat(24)}`]) await routeMachineEvent({ kind: "result", runId }, { machines: w.machines, computers: null, tex: async (event) => told.push(event.runId) });
  assert.deepEqual(told, [`run_${"1".repeat(24)}`]);
});

test("a helper at work in silence reads as moving, and one only spending does not", async () => {
  const { w, server, ask, helper } = await setup();
  const { runId } = await ask("/agent/machine/assign", helper());
  await w.frame(server, { type: "accept", runId });
  const moved = async () => (await ask("/agent/machine/run", { workspaceId: "ws_a", runId })).run.lastProgressAt;
  const began = await moved();
  w.clock.at += 60_000;
  await w.frame(server, { type: "usage", runId, wallMs: 60_000 });
  assert.equal(await moved(), began);
  await w.frame(server, { type: "usage", runId, wallMs: 60_000, busy: true });
  assert.equal(await moved(), began + 60_000);
  // A job's row gains nothing by it.
  const job = await ask("/agent/machine/assign", { workspaceId: "ws_a", machineId: "mch_1", jobId: "job_1", part: 1, tool: "claude", folder: "/srv/code", permission: "edits", brief: "x", doneWhen: "" });
  await w.frame(server, { type: "usage", runId: job.runId, wallMs: 5, busy: true });
  assert.equal("progressAt" in w.machines.run(job.runId), false);
});
