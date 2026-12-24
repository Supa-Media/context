/**
 * Lending a computer to a group chat has ended (`tex.no-group-lending`, SUPA-367, Seyi, 2026-12-24;
 * docs/decisions/app-and-console/one-kind-of-bot.md), on the gateway's side.
 *
 * The control plane decides what is lent (`apps/convex/__tests__/noGroupLending.test.ts`); its fake here answers as it
 * does with the flag on: nothing, except for a run already going there.
 *
 * Sabotage (applied by hand, the named test observed failing, reverted):
 *  - `assign` asking with `started: true` → "a group's job starts on no person's computer";
 *  - `run`, `cancel` or `deliver` asking without it → "a part already running there can still be read, messaged and stopped";
 *  - `lend` leaving out its flag check → "with the flag on, the computers tool neither lends nor mentions it".
 */
import assert from "node:assert/strict";
import test from "node:test";
import { handleMachineApp } from "../src/machines/appRoutes.js";
import { machinesFor } from "../src/machines/forJobs.js";
import { handleMachineJob } from "../src/machines/jobRoutes.js";
import { computerTools } from "../src/machines/texActions.js";
import { texMachineCall } from "../src/machines/texTools.js";
import { createTexMachineMethods } from "../src/controlPlane/texMachines.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { opOf } from "../src/texStore/move.js";
import { COMPUTER_TOOL_DEFINITION, computerToolDefinition, NO_GROUP_LENDING_FLAG } from "../../../packages/shared/src/texContract/computerTool.cjs";
import { isFlagId } from "../../../packages/shared/src/flags.cjs";
import { machineWorld } from "./machineWorld.mjs";

const ORIGIN = "https://mcp.example.test";
const CHAT = "a".repeat(64);
const LENT = [{ machineId: "mch_1", workspaceId: "ws_a", ownerId: "user_owner" }];

/** One computer, already lent to the chat, and a control plane whose lending ends when `state.ended` is set. */
async function setup() {
  const w = machineWorld({ workspaceId: "ws_a" });
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: () => ({
        fetch: async (request) => serveMachineCall({ machines: w.machines, machineSockets: w.sockets }, opOf(request), JSON.parse(await request.text())),
      }),
    },
  };
  const state = { ended: false, minted: 0, revoked: [], attached: 0, detached: 0 };
  const controlPlane = {
    async texMachinesForChat(session, { started = false } = {}) {
      return state.ended && !started ? [] : LENT;
    },
    async texMachineRunGrant({ expiresAt }) {
      state.minted += 1;
      return { accessToken: `cat_run_${state.minted}_000000000000`, expiresAt };
    },
    async texMachineRunRevoke(runId) {
      state.revoked.push(runId);
      return { revoked: 1 };
    },
    texMachinesOwned: async (userId) => (userId === "user_owner" ? [{ machineId: "mch_1", workspaceId: "ws_a" }] : []),
    async texMachineChatAttach() {
      if (state.ended) return { refused: 410 };
      state.attached += 1;
      return { attached: true, workspaceId: "ws_a" };
    },
    async texMachineChatDetach() {
      state.detached += 1;
      return { detached: true };
    },
    texMachineChatPeople: async () => [{ userId: "user_owner", handle: "nora" }],
  };
  const machine = await w.add("mch_1", { name: "Studio Mac" });
  const server = await w.connect(machine);
  const flags = () => (state.ended ? [NO_GROUP_LENDING_FLAG] : []);
  const group = (userId = "user_owner") => {
    const session = { actorClientId: "context_texts_group", actorUserId: userId, scopes: ["context:read", "context:write"], texChatId: CHAT, workspaceId: "ws_team", workspaces: [], flags: flags() };
    Object.defineProperty(session, "accessToken", { value: "cat_group_token_000000", enumerable: false });
    return session;
  };
  const own = () => ({ ...group(), actorClientId: "context_texts", texChatId: undefined, accessToken: "cat_texts", workspaceId: "ws_a", workspaces: [{ workspaceId: "ws_a", role: "owner", kind: "personal" }] });
  const job = async (path, body, session = group()) => {
    const response = await handleMachineJob(new Request(`${ORIGIN}${path}`, { method: "POST", body: JSON.stringify(body) }), env, session, { path, controlPlane, origin: ORIGIN, store: { contexts: [] }, now: () => w.clock.at });
    return await response.json();
  };
  const assign = (session, fields = {}) =>
    job("/agent/machine/assign", { workspaceId: "ws_a", machineId: "mch_1", jobId: "job_1", part: 1, tool: "claude", folder: "/srv/code", permission: "edits", brief: "Fix the flaky test.", doneWhen: "It passes.", ...fields }, session);
  const computers = async (session, words, args) => {
    const [offered] = computerTools({ env, session, controlPlane, group: session.actorClientId === "context_texts" ? null : { key: CHAT }, words });
    const answer = await offered.call(args);
    return { error: answer.isError === true, said: answer.content[0].text, tool: offered.tool };
  };
  return { w, env, state, controlPlane, server, group, own, job, assign, computers };
}

test("the flag's name is one on the list", () => {
  assert.equal(isFlagId(NO_GROUP_LENDING_FLAG), true);
});

test("a group's job starts on no person's computer, its owner's own ask included", async () => {
  const { env, state, controlPlane, group, own, assign } = await setup();
  assert.equal((await assign(group())).ok, true);
  const minted = state.minted;
  state.ended = true;
  for (const who of ["user_owner", "user_ade"]) assert.deepEqual(await assign(group(who), { jobId: "job_2" }), { ok: false, code: "unknown_machine" }, who);
  // No run grant was made for the refused ones, and the turn is told of no computer.
  assert.equal(state.minted, minted);
  assert.deepEqual(await machinesFor(env, group(), controlPlane), []);
  // Their own texts still run on their own computer.
  assert.equal((await assign(own(), { jobId: "job_3" })).ok, true);
});

test("a part already running there can still be read, messaged and stopped, by its asker alone", async () => {
  const { state, group, job, assign } = await setup();
  const { runId } = await assign(group());
  state.ended = true;
  const run = { workspaceId: "ws_a", runId };
  assert.equal((await job("/agent/machine/run", run)).ok, true);
  assert.equal((await job("/agent/machine/deliver", { ...run, messageId: "msg_1", text: "Use the other branch." })).ok, true);
  for (const path of ["/agent/machine/run", "/agent/machine/cancel"]) assert.deepEqual(await job(path, run, group("user_ade")), { ok: false, code: "unknown_run" }, path);
  assert.deepEqual(state.revoked, []);
  assert.equal((await job("/agent/machine/cancel", run)).ok, true);
  assert.deepEqual(state.revoked, [runId]);
});

test("the control plane is told `started` only when it is asked for", async () => {
  const bodies = [];
  const methods = createTexMachineMethods({ post: async (path, body) => (bodies.push(body), { machines: LENT }) });
  const session = { accessToken: "cat_group_token_000000" };
  await methods.texMachinesForChat(session);
  await methods.texMachinesForChat(session, { started: true });
  assert.deepEqual(bodies.map((body) => body.started), [undefined, true]);
});

test("with the flag on, the computers tool neither lends nor mentions it, and a computer can still be taken back", async () => {
  const { state, group, own, computers } = await setup();
  state.ended = true;
  const refused = await computers(group(), "Tex lend my computer here", { do: "lend", who: "everyone" });
  assert.equal(refused.error, true);
  assert.match(refused.said, /Lending a computer to a group is going away/);
  assert.equal(state.attached, 0);
  // In their own texts too, where they were sent to the group to lend it.
  assert.match((await computers(own(), "lend my computer", { do: "lend" })).said, /Lending a computer to a group is going away/);
  assert.deepEqual(refused.tool, computerToolDefinition({ lending: false, bots: false }));
  for (const [session, args] of [[group(), { do: "list" }], [group(), { do: "setup_prompt", system: "mac" }], [group("user_ade"), { do: "list" }], [own(), { do: "list" }]]) {
    assert.doesNotMatch((await computers(session, "my computer", args)).said, /\b(lend|lent)\b/i, `${session.actorClientId} ${args.do}`);
  }
  assert.equal((await computers(group(), "Tex stop lending my computer here", { do: "unlend" })).error, false);
  assert.equal(state.detached, 1);
});

test("a session that hasn't heard of the flag yet is still refused by the control plane, in the same words", async () => {
  const { state, group, computers } = await setup();
  const behind = group();
  state.ended = true;
  const refused = await computers(behind, "Tex lend my computer here", { do: "lend" });
  assert.equal(refused.error, true);
  assert.match(refused.said, /Lending a computer to a group is going away/);
});

test("the app's lend is refused as lending_off, and leaves the computer's rules alone", async () => {
  const { w, env, state, controlPlane } = await setup();
  state.ended = true;
  const session = { actorClientId: "context_console", actorUserId: "user_owner", scopes: ["context:read", "context:write"], workspaceId: "ws_a", workspaces: [{ workspaceId: "ws_a", role: "owner", kind: "personal" }] };
  const before = (await w.call("ws.machine.get", { id: "mch_1" })).machine.chats;
  const path = "/machines/app/lend";
  const response = await handleMachineApp(new Request(`${ORIGIN}${path}`, { method: "POST", body: JSON.stringify({ workspaceId: "ws_a", machineId: "mch_1", chat: CHAT, who: "everyone" }) }), env, session, { path, controlPlane });
  assert.deepEqual(await response.json(), { ok: false, code: "lending_off", message: "Lending a computer to a group is going away. A group's long work runs in Tex's cloud, with nothing to set up." });
  assert.deepEqual((await w.call("ws.machine.get", { id: "mch_1" })).machine.chats, before);
});

test("a group's job that names a computer is sent to the cloud, and told to lend one only while that is possible", async () => {
  const { group, state } = await setup();
  const pick = async () => (await texMachineCall("tex_machines", { do: "pick", machines: [], ask: { group: true } }, {}, group())).structuredContent.error;
  assert.match(await pick(), /lend my computer here/);
  state.ended = true;
  assert.match(await pick(), /in the cloud/);
  assert.doesNotMatch(await pick(), /lend/);
});

test("the tool without lending differs only by lending, and the whole tool is unchanged", () => {
  assert.equal(computerToolDefinition(), COMPUTER_TOOL_DEFINITION);
  const without = computerToolDefinition({ lending: false });
  assert.doesNotMatch(JSON.stringify(without), /lend|ask_first|"who"/);
  const whole = COMPUTER_TOOL_DEFINITION.inputSchema.properties;
  assert.deepEqual(whole.do.enum.filter((does) => !without.inputSchema.properties.do.enum.includes(does)), ["lend", "unlend"]);
  assert.deepEqual(Object.keys(whole).filter((name) => !(name in without.inputSchema.properties)), ["who", "ask_first"]);
  assert.match(without.description, /their own texts only\), rename \(name\)/);
});
