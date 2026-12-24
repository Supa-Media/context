/**
 * The start of a bot's run on a lent computer, step by step (`src/botRunner/machineRunGate.js`): a step that never
 * answers is named and given up, and a grant call that failed is not read as a refusal. Found on a preview, where a
 * start stayed "starting" with no reason (SUPA-316). Fake values throughout.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { startComputerRun } from "../src/botRunner/machineRunGate.js";

const WS = "ws_team";
const TOKEN = "cat_" + "a".repeat(64);
const ENV = { WORKSPACE_STORE: {}, PUBLIC_ORIGIN: "https://mcp.example.invalid" };

test("a start step that never answers is given up with its name, and each step is named as it begins", async () => {
  const marks = [];
  const ended = [];
  const never = new Promise(() => {});
  const answer = await startComputerRun(
    ENV,
    { workspaceId: WS, bot: "ledger", owner: "@nora", kind: "mail", note: null, items: 1 },
    async () => ({ ok: false, code: "offline" }),
    {
      stepMs: 20,
      mark: (stage) => void marks.push(stage),
      controlPlane: { botRunGrant: async () => ({ grant: { accessToken: `${TOKEN}nora`, expiresAt: 1, workspaceId: WS } }), botRunEnd: async (...args) => void ended.push(args) },
      resolve: () => never,
    },
  );
  assert.deepEqual(answer, { ok: false, reason: "timeout_session" });
  assert.deepEqual(marks, ["grant", "session"]);
  assert.equal(ended.length, 1, "the grant minted for a start that stalled is ended");
});

test("a grant call that fails is told apart from one the control plane refused", async () => {
  const place = async () => ({ ok: false, code: "offline" });
  const ask = { workspaceId: WS, bot: "ledger", owner: "@nora", kind: "mail", note: null, items: 1 };
  const failed = await startComputerRun(ENV, ask, place, { controlPlane: { botRunGrant: async () => { throw Object.assign(new Error("status 503"), { status: 503 }); }, botRunEnd: async () => null } });
  assert.deepEqual(failed, { ok: false, reason: "controlPlane503" });
  const refused = await startComputerRun(ENV, ask, place, { controlPlane: { botRunGrant: async () => ({ grant: null }), botRunEnd: async () => null } });
  assert.deepEqual(refused, { ok: false, reason: "noGrant" });
});
