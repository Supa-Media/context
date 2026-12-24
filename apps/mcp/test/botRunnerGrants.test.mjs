/**
 * Each run's own grant at the runner's door (`src/botRunner/gate.js`, SUPA-367): the gateway names the grant it minted
 * by its token's hash, so what a transcript, an alert, a refused start or a run's end ends is that one and never the
 * grant of a run still going. The control plane here keeps grants as the real one does with `bots.grant-per-run` on
 * (`apps/convex/__tests__/botRunGrants.test.ts` holds the real one). Fake values throughout.
 *
 * Sabotage, confirmed: ending by the bot alone (`where`) in `alert.js`, `saveTranscript` or `openForBot` fails the
 * matching test.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { serveRunnerGate } from "../src/botRunner/gate.js";

const WS = "workspace1";
const CLOUD = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", daily_limit: "10" };
const env = { CONTEXT_BOT_RUNNER: "on", PUBLIC_ORIGIN: "https://mcp.example.invalid" };
const hashOf = (token) => createHash("sha256").update(token).digest("hex");

function world() {
  const live = new Set();
  const ends = [];
  let made = 0;
  const state = { bound: { ok: true } };
  const deps = {
    controlPlane: {
      botRunGrant: async () => {
        const accessToken = `cat_${String(++made).padStart(64, "0")}`;
        live.add(hashOf(accessToken));
        return { grant: { accessToken, grantId: `g${made}`, expiresAt: 1 } };
      },
      botRunEnd: async (_workspace, { grants }) => {
        ends.push(grants);
        for (const hash of grants ?? [...live]) live.delete(hash);
        return { status: "ended" };
      },
    },
    resolve: async () => ({ workspaceId: WS, flags: ["bots.runner"] }),
    openStore: async () => ({}),
    attach: (store) => {
      store.treeFacts = async () => ({ served: true, props: [] });
    },
    findCard: async () => ({ path: "bots/nora/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@nora", mine: true }),
    openKey: async () => ({ billing: "subscription", token: "sk-ant-oat01-" + "b".repeat(40) }),
    bind: async () => state.bound,
    callTool: async () => ({ content: [] }),
    extraSecrets: async () => [],
    wait: async () => undefined,
  };
  const ask = async (path, body = {}) => {
    const response = await serveRunnerGate(new Request(`https://gate${path}`, { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", botName: "Ledger", ...body }) }), env, deps);
    return { status: response.status, body: await response.json() };
  };
  const start = async () => (await ask("/runner/start", { spentUsd: 0, raisedUsd: 0, inject: true })).body;
  return { live, ends, state, ask, start };
}

test("a start names its grant by the token's hash, and the token itself only in the secrets", async () => {
  const w = world();
  const { run } = await w.start();
  const bearer = run.secrets.find((each) => each.host === "mcp.example.invalid").value.replace("Bearer ", "");
  assert.equal(run.grant, hashOf(bearer));
  assert.equal(JSON.stringify({ ...run, secrets: [] }).includes(bearer), false);
});

test("two runs at once: ending one leaves the other, and the log says how many were named, never which", async (t) => {
  const w = world();
  const first = (await w.start()).run.grant;
  const second = (await w.start()).run.grant;
  assert.deepEqual([...w.live], [first, second]);
  const said = t.mock.method(console, "log", () => undefined);
  assert.equal((await w.ask("/runner/end", { grants: [first] })).body.ok, true);
  const lines = said.mock.calls.map((call) => call.arguments[0]);
  said.mock.restore();
  assert.match(lines.at(-1), /"event":"end".*"grants":1,"ended":"ended"/);
  assert.equal(lines.join().includes(first), false);
  assert.deepEqual([...w.live], [second]);
});

test("a transcript, an alert and a refused start each end their own grant, never a running run's", async () => {
  const w = world();
  const running = (await w.start()).run.grant;
  assert.equal((await w.ask("/runner/transcript", { startedAt: 1, endedAt: 2, exit: 0, asks: [], events: [] })).body.ok, true);
  assert.deepEqual([...w.live], [running], "transcript");
  assert.equal((await w.ask("/runner/alert", { why: "failing" })).body.ok, true);
  assert.deepEqual([...w.live], [running], "alert");
  w.state.bound = { error: "refused" };
  assert.equal((await w.start()).skip, "not bound");
  assert.deepEqual([...w.live], [running], "refused start");
});

test("an end from a runner that names none still ends the bot's grants; a malformed list ends nothing", async () => {
  const w = world();
  await w.start();
  for (const grants of [[], "x", ["short"], [7], Array.from({ length: 9 }, () => "a".repeat(64))]) assert.equal((await w.ask("/runner/end", { grants })).status, 400);
  assert.equal(w.live.size, 1);
  await w.ask("/runner/end");
  assert.deepEqual(w.ends, [undefined]);
  assert.equal(w.live.size, 0);
});
