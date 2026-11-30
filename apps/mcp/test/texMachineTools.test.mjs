/**
 * TEX REACHES A PERSON'S COMPUTERS OVER MCP (`src/machines/texTools.js`; docs/decisions/texting-assistant/tex-service.md).
 *
 * What Tex does with a person's computers is three tools of the gateway's, never listed, reached through the one MCP
 * dispatcher (`callToolForSession`), the way Tex's own turn calls them:
 *
 *  - only Tex's texting clients may call them: an AI client's grant is told they don't exist;
 *  - the computers a session may name are its own person's, never another workspace's;
 *  - the judge still decides a change: the first call changes nothing and asks, and a change goes ahead only with the
 *    judge's yes laid under `_tex` (Tex's judge, Tex's words).
 *
 * Sabotage (applied by hand, the named test observed failing, reverted):
 *  - `mayCallTexMachines` answering true for any client → "an AI client's grant is told Tex's machine tools don't exist";
 *  - `texMachineCall` answering a change without its `_tex` judge → "a change waits for Tex's judge".
 */
import assert from "node:assert/strict";
import test from "node:test";
import { callToolForSession } from "../src/tools/session.js";
import { MACHINE_DOOR, machineDoorFor } from "../src/machines/texTools.js";
import { MACHINE_ASK_OPENING, machineAskLine } from "../src/machines/groupAsk.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { opOf } from "../src/texStore/move.js";
import { FACTS, machineWorld } from "./machineWorld.mjs";

const CHAT = "c".repeat(64);

/** The ask a job's report reads as the gateway's own (the value Tex's job report matches the ask by). */
const MACHINE_ASK = /Give this a 👍 and I'll start/u;

function world() {
  const w = machineWorld({ workspaceId: "ws_personal" });
  const reads = [];
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: (name) => ({
        async fetch(request) {
          const fields = JSON.parse(await request.text());
          reads.push({ object: name, workspaceId: fields.workspaceId });
          // One workspace's object holds its own computers only: any other workspace's has none.
          if (fields.workspaceId !== "ws_personal") return Response.json({ ok: true, machines: [] });
          return await serveMachineCall({ machines: w.machines, machineSockets: w.sockets }, opOf(request), fields);
        },
      }),
    },
  };
  const controlPlane = {
    async texMachinesOwned(userId) {
      return userId === "user_owner" ? [{ machineId: "mch_1", workspaceId: "ws_personal" }] : [];
    },
  };
  // An empty bucket under it, so an invented name's routing runs to its end as it would for any client.
  const store = { get: async () => null, head: async () => null, list: async () => ({ objects: [], delimitedPrefixes: [], truncated: false }), [MACHINE_DOOR]: machineDoorFor(env, controlPlane) };
  return { w, env, controlPlane, store, reads };
}

const ownTexts = (overrides = {}) => ({ actorClientId: "context_texts", actorUserId: "user_owner", accessToken: "cat_fake_texts", workspaceId: "ws_personal", workspaces: [{ workspaceId: "ws_personal", role: "owner", kind: "personal" }], ...overrides });
/** A Tex turn's call of one of the machine tools, as Tex's client makes it: the tool's arguments, nothing else. */
const machineCall = (store, session, name, args) => callToolForSession({ name, arguments: args }, store, session);

async function setup() {
  const made = world();
  const machine = await made.w.add("mch_1", { name: "Studio Mac" });
  await made.w.connect(machine, { hello: { facts: { ...FACTS } } });
  return made;
}

test("an AI client's grant is told Tex's machine tools don't exist", async () => {
  const { store } = await setup();
  const claude = ownTexts({ actorClientId: "some_ai_client", scopes: ["context:read", "context:write", "context:private"] });
  for (const [name, args] of [["tex_machines", { do: "list" }], ["tex_machine_thumb", { quoted: { tapback: "Liked", words: MACHINE_ASK_OPENING } }], ["tex_computers", { do: "list" }]]) {
    const answer = await callToolForSession({ name, arguments: args }, store, claude);
    assert.equal(answer.isError, true, name);
    // Answered as an invented name is, by the same routing, so the answer tells nothing of the tool.
    const invented = await callToolForSession({ name: "tex_invented", arguments: args }, store, claude);
    assert.equal(answer.content[0].text, invented.content[0].text.replaceAll("tex_invented", name), name);
    assert.equal(answer.structuredContent, undefined, name);
  }
});

test("the computers a texted turn may name are its own person's, read over MCP", async () => {
  const { store, reads } = await setup();
  const listed = (await machineCall(store, ownTexts(), "tex_machines", { do: "list" })).structuredContent;
  assert.deepEqual(listed.machines.map((machine) => machine.id), ["mch_1"]);
  assert.match(listed.delegated ?? "", /on_computer \{ name: "Studio Mac" \}/);
  // Another workspace's person, on their own texts: none of these, and this workspace's object is never read for them.
  reads.length = 0;
  const other = (await machineCall(store, ownTexts({ actorUserId: "user_other", workspaceId: "ws_other", workspaces: [{ workspaceId: "ws_other", role: "owner", kind: "personal" }] }), "tex_machines", { do: "list" })).structuredContent;
  assert.deepEqual(other.machines, []);
  assert.ok(reads.every((read) => read.workspaceId !== "ws_personal"), "another workspace's object is never read");
  // The pick and the words are the gateway's.
  const picked = (await machineCall(store, ownTexts(), "tex_machines", { do: "pick", machines: listed.machines, ask: { name: "studio" } })).structuredContent;
  assert.equal(picked.machine.machineId, "mch_1");
  assert.match((await machineCall(store, ownTexts(), "tex_machines", { do: "pick", machines: [], ask: {} })).structuredContent.error, /no computer paired/);
  assert.match((await machineCall(store, ownTexts(), "tex_machines", { do: "words", machines: listed.machines, planning: true })).structuredContent.line, /split there with send action plan/);
  assert.equal((await machineCall(store, ownTexts(), "tex_machines", { do: "words", machines: [], own: false })).structuredContent.line, "", "nothing to tell, nothing asked");
});

test("a change waits for Tex's judge: the first call changes nothing and asks, and only the judge's yes changes it", async () => {
  const { store, w } = await setup();
  const words = "rename my computer to Dev Box";
  const asked = await machineCall(store, ownTexts(), "tex_computers", { do: "rename", name: "Dev Box", _tex: { words, judged: true } });
  assert.equal(asked.structuredContent.judge, "rename the person's own computer");
  assert.equal(w.machines.get("mch_1").name, "Studio Mac", "nothing changed before the judge answers");
  // Without the turn's facts there are no words of the person's own: refused, and nothing changes.
  assert.equal((await machineCall(store, ownTexts(), "tex_computers", { do: "rename", name: "Owned" })).isError, true);
  assert.equal(w.machines.get("mch_1").name, "Studio Mac");
  const renamed = await machineCall(store, ownTexts(), "tex_computers", { do: "rename", name: "Dev Box", _tex: { words, judged: true, consent: true } });
  assert.notEqual(renamed.isError, true);
  assert.equal(w.machines.get("mch_1").name, "Dev Box");
  // The judge says no: nothing changes.
  const refused = await machineCall(store, ownTexts(), "tex_computers", { do: "rename", name: "Box", _tex: { words: "rename my computer to Box", judged: true, consent: false } });
  assert.equal(refused.isError, true);
  assert.equal(w.machines.get("mch_1").name, "Dev Box");
});

test("a group chat's tapback that isn't an owner's ask answers nothing", async () => {
  const { store } = await setup();
  const group = { actorClientId: "context_texts_group", actorUserId: "user_owner", texChatId: CHAT, workspaceId: "ws_personal", workspaces: [] };
  assert.deepEqual((await machineCall(store, group, "tex_machine_thumb", { quoted: { tapback: "Liked", words: "nice" } })).structuredContent, { answered: null });
});

test("a job's report reads the gateway's ask by its opening", () => {
  assert.ok(MACHINE_ASK.test(MACHINE_ASK_OPENING));
  assert.ok(MACHINE_ASK.test(machineAskLine({ title: "Fix it", machineName: "Studio Mac", ownerHandle: "maya" })));
  assert.ok(!MACHINE_ASK.test("Give this a look and I'll start"));
});
