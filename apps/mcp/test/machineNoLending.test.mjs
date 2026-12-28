/**
 * A group chat's work starts on no person's computer (SUPA-367, Seyi, 2026-12-24;
 * docs/decisions/app-and-console/one-kind-of-bot.md), on the gateway's side: no job, no tool and no page lends one, and
 * a run that began on one before is still found by its asker alone.
 *
 * Sabotage (applied by hand, the named test observed failing, reverted):
 *  - `assign` asking with `started: true` → "a group's job starts on no person's computer";
 *  - `run`, `cancel` or `deliver` asking without it → "a part already running there can still be read, messaged and stopped".
 */
import assert from "node:assert/strict";
import test from "node:test";
import { machinesFor } from "../src/machines/forJobs.js";
import { handleMachineJob } from "../src/machines/jobRoutes.js";
import { computerTools } from "../src/machines/texActions.js";
import { texMachineCall } from "../src/machines/texTools.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { opOf } from "../src/texStore/move.js";
import { COMPUTER_TOOL_DEFINITION } from "../../../packages/shared/src/texContract/computerTool.cjs";
import { machineWorld } from "./machineWorld.mjs";

const ORIGIN = "https://mcp.example.test";
const CHAT = "a".repeat(64);
const LENT = [{ machineId: "mch_1", workspaceId: "ws_a", ownerId: "user_owner" }];

/** One computer, lent to the chat from before lending ended, with a part of the group's already running on it. */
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
  const state = { minted: 0, revoked: [], detached: 0 };
  const controlPlane = {
    texMachinesForChat: async () => LENT,
    async texMachineRunGrant({ expiresAt }) {
      state.minted += 1;
      return { accessToken: `cat_run_${state.minted}_000000000000`, expiresAt };
    },
    async texMachineRunRevoke(runId) {
      state.revoked.push(runId);
      return { revoked: 1 };
    },
    texMachinesOwned: async (userId) => (userId === "user_owner" ? [{ machineId: "mch_1", workspaceId: "ws_a" }] : []),
    async texMachineChatDetach() {
      state.detached += 1;
      return { detached: true };
    },
  };
  const machine = await w.add("mch_1", { name: "Studio Mac" });
  const server = await w.connect(machine);
  const group = (userId = "user_owner") => {
    const session = { actorClientId: "context_texts_group", actorUserId: userId, scopes: ["context:read", "context:write"], texChatId: CHAT, workspaceId: "ws_team", workspaces: [] };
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

/** A part of the group's, as the computer's own store holds one that began before lending ended. */
async function begun(w) {
  const runId = `run_${"b".repeat(24)}`;
  const at = w.clock.at;
  const answer = await w.call("ws.machine.assign", {
    runId, machineId: "mch_1", jobId: "job_1", part: 1, title: "Fix it", tool: "claude", folder: "/srv/code", permission: "edits", brief: "Fix the flaky test.", doneWhen: "It passes.",
    deadline: at + 3_600_000, chat: `group-${CHAT.slice(0, 58)}`, askerId: "user_owner", fromOwner: true, grant: { token: "cat_run_0_000000000000", expiresAt: at + 3_600_000, mcpUrl: `${ORIGIN}/mcp` },
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  return runId;
}

test("a group's job starts on no person's computer, its owner's own ask included", async () => {
  const { env, state, controlPlane, group, own, assign } = await setup();
  for (const who of ["user_owner", "user_ade"]) assert.deepEqual(await assign(group(who), { jobId: "job_2" }), { ok: false, code: "unknown_machine" }, who);
  // No run grant was made for the refused ones, and the turn is told of no computer.
  assert.equal(state.minted, 0);
  assert.deepEqual(await machinesFor(env, group()), []);
  // Their own texts still run on their own computer.
  assert.equal((await assign(own(), { jobId: "job_3" })).ok, true);
});

test("a part already running there can still be read, messaged and stopped, by its asker alone", async () => {
  const { w, state, group, job } = await setup();
  const runId = await begun(w);
  const run = { workspaceId: "ws_a", runId };
  assert.equal((await job("/agent/machine/run", run)).ok, true);
  assert.equal((await job("/agent/machine/deliver", { ...run, messageId: "msg_1", text: "Use the other branch." })).ok, true);
  for (const path of ["/agent/machine/run", "/agent/machine/cancel"]) assert.deepEqual(await job(path, run, group("user_ade")), { ok: false, code: "unknown_run" }, path);
  assert.deepEqual(state.revoked, []);
  assert.equal((await job("/agent/machine/cancel", run)).ok, true);
  assert.deepEqual(state.revoked, [runId]);
});

test("the computers tool lends nothing, and a computer lent before can still be taken back", async () => {
  const { w, state, group, own, computers } = await setup();
  const key = `group-${CHAT.slice(0, 58)}`;
  await w.call("ws.machine.set", { id: "mch_1", patch: { chats: { [key]: { who: "everyone" } } } });
  for (const session of [group(), own()]) {
    const refused = await computers(session, "Tex lend my computer here", { do: "lend", who: "everyone" });
    assert.equal(refused.error, true);
    assert.match(refused.said, /^Say what to do: /);
  }
  const { do: does, who, ask_first: askFirst } = COMPUTER_TOOL_DEFINITION.inputSchema.properties;
  assert.equal(does.enum.includes("lend"), false);
  assert.deepEqual([who, askFirst], [undefined, undefined]);
  // In their own texts there is no group to take it back from.
  assert.equal((await computers(own(), "Tex stop lending my computer", { do: "unlend" })).error, true);
  assert.equal(state.detached, 0);
  assert.equal((await computers(group(), "Tex stop lending my computer here", { do: "unlend" })).error, false);
  assert.equal(state.detached, 1);
  assert.equal(w.machines.get("mch_1").chats[key], undefined);
});

test("a group's job that names a computer is sent to the cloud", async () => {
  const { group } = await setup();
  const { error } = (await texMachineCall("tex_machines", { do: "pick", machines: [], ask: { group: true } }, {}, group())).structuredContent;
  assert.match(error, /in the cloud/);
  assert.doesNotMatch(error, /lend/);
});
