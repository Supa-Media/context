import assert from "node:assert/strict";
import test from "node:test";
import { runAct } from "../src/botRunner/appRoute.js";
import { WS, ENV, running } from "./botOnMachineWorld.mjs";
import { appStore } from "./botAppWorld.mjs";

test("MCP restart on a computer cancels the current run and queues a wake", async () => {
  const { w, server } = await running();
  const store = await appStore('---\nholder: Ledger\nkind: agent\nbelongs_to: "@nora"\nmail_name: ledger\nruns_on: computer\nharness: claude-code\n---\n');
  Object.assign(store.actor, { clientId: "client", grantId: "grant" });
  const session = { workspaceId: WS, workspaceSlug: "team", scopes: ["context:read", "context:write"], actorClientId: "client", actorUserId: "user_nora", grantId: "grant" };
  store.objectReading = { home: "object", scope: "private", workspaceId: WS, names: [],
    client: { mail: { bound: async () => ({ served: true, bots: [] }) } } };
  const asked = [];
  const computers = async (_env, _workspaceId, fields) => {
    asked.push(fields.action);
    return (await w.computers.serve(fields)).json();
  };
  const restart = () => runAct({ op: "restart", bot: "ledger" }, store, session, ENV, { computers });
  assert.deepEqual(await restart(), [{ ok: true }, 200]);
  assert.deepEqual(asked, ["stop", "wake"]);
  assert.ok(server.sent.some(frame => frame.type === "cancel"));
  assert.equal(w.row().kind, "wake");
  store.objectReading.client.mail.bound = async () => ({ served: false });
  assert.equal((await restart())[1], 409);
  assert.deepEqual(asked, ["stop", "wake"]);
});

test("Tex computer threads never restart via the legacy queue", async () => {
  const store = await appStore('---\nholder: Ledger\nkind: agent\nbelongs_to: "@nora"\nmail_name: ledger\nsystem: tex\nruns_on: computer\nharness: claude-code\n---\n');
  const session = { workspaceId: WS, workspaceSlug: "team", scopes: ["context:read", "context:write"] };
  const [body] = await runAct({ op: "restart", bot: "ledger" }, store, session, ENV, { computers: async () => assert.fail() });
  assert.match(body.message, /work-act/);
});
