import assert from "node:assert/strict";
import test from "node:test";
import { appStore } from "./botAppWorld.mjs";
import { runAct } from "../src/botRunner/appRoute.js";
import { ENV, WS, world } from "./botOnMachineWorld.mjs";

test("only the owner's status includes a Flash receipt state, never a dispatch id", async () => {
  let charge = "ambiguous";
  const w = world({ deps: { flashStatus: () => charge } });
  const store = await appStore('---\nholder: Ledger\nkind: agent\nbelongs_to: "@nora"\nmail_name: ledger\nruns_on: computer\nharness: claude-code\nbilling: openrouter-key\nmodel: deepseek/deepseek-v4.1-flash-1214\n---\n');
  const session = { workspaceId: WS, workspaceSlug: "team", scopes: ["context:read", "context:write"], actorClientId: "context_console" };
  const computers = async (_env, _ws, fields) => (await w.computers.serve(fields)).json();
  const read = async (consoleDoor) => (await runAct({ op: "status", bot: "ledger" }, store, session, ENV, { consoleDoor, computers }))[0];
  assert.equal((await read(true)).charge, "ambiguous");
  assert.equal((await read(false)).charge, undefined);
  charge = "pending";
  assert.equal((await read(true)).charge, "pending");
  charge = "run_id";
  assert.equal((await read(true)).charge, null);
});
