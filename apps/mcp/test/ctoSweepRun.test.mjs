// The CTO sweep's hourly run (SUPA-266). Sabotage: send without the seat's grant, skip ending the grant, mail a key the
// ledger already holds, or write the ledger on a quiet hour, and a test fails.
import assert from "node:assert/strict";
import test from "node:test";

import { ledgerKeys, ledgerNote, routePrs, scheduledCtoSweep, sweepSeatOf } from "../src/orient/ctoSweepRun.js";

const NOW = Date.parse("2026-12-20T07:07:00Z");
const SEAT = "ws_fake_1 @owner cto-bot pos-3";

test("the seat value: workspace, owner, bot and position, or null", () => {
  assert.deepEqual(sweepSeatOf({ CONTEXT_CTO_SWEEP_SEAT: SEAT }), { workspaceId: "ws_fake_1", owner: "owner", bot: "cto-bot", seat: "pos-3" });
  assert.equal(sweepSeatOf({ CONTEXT_CTO_SWEEP_SEAT: "ws_fake_1 owner cto-bot" }).seat, "pos-3");
  assert.equal(sweepSeatOf({}), null);
  assert.equal(sweepSeatOf({ CONTEXT_CTO_SWEEP_SEAT: "ws_fake_1 @owner" }), null);
  assert.equal(sweepSeatOf({ CONTEXT_CTO_SWEEP_SEAT: "ws/../x @owner bot" }), null);
});

test("the ledger keeps keys inside 24 hours and survives a round trip", () => {
  const note = ledgerNote({ a: NOW - 1000, b: NOW - 25 * 3600 * 1000 }, NOW);
  assert.deepEqual(ledgerKeys(note, NOW), { a: NOW - 1000 });
  assert.deepEqual(ledgerKeys("not json", NOW), {});
  assert.deepEqual(ledgerKeys("```json\n{oops\n```", NOW), {});
});

test("a PR routes to the seat of the bot its branch names, else the PR checks seat", () => {
  const owners = { seat: "role:pos-3", prs: "role:pos-6", byBot: { workhorse: "role:pos-23" } };
  assert.deepEqual(routePrs([{ branch: "workhorse/x" }, { branch: "someone/y" }, {}], owners).map((p) => p.owner), ["role:pos-23", "role:pos-6", "role:pos-6"]);
});

function harness({ office, ledger = null, github = null, sendFails = false } = {}) {
  const calls = [];
  const ended = [];
  const notes = { "bots/owner/cto-bot/cto-sweep-sent.md": ledger };
  const store = {
    objectBots: { orgLive: async () => office, obligationLog: async () => ({ bots: [] }) },
    get: async (path) => (notes[path] == null ? null : { text: async () => notes[path] }),
  };
  const deps = {
    now: NOW,
    log: () => {},
    controlPlane: {
      botRunGrant: async (workspaceId, where) => (calls.push({ grant: workspaceId, where }), { grant: { accessToken: "t", workspaceId: "ws_fake_1" } }),
      botRunEnd: async (workspaceId) => ended.push(workspaceId),
    },
    resolve: async () => ({ workspaceId: "ws_fake_1" }),
    openStore: async () => store,
    attach: () => {},
    findCard: async () => ({ path: "bots/owner/cto-bot/about.md", name: "CTO Bot", owner: "@owner", mine: true }),
    bind: async () => ({ ok: true }),
    github: async () => github,
    callTool: async (params) => {
      calls.push(params);
      if (params.name === "search") return { content: [{ text: "" }] };
      if (params.name === "write" && params.arguments.action === "mail" && sendFails) return { isError: true };
      return { content: [{ text: "ok" }] };
    },
  };
  return { deps, calls, ended };
}

const office = {
  positions: [
    { id: "pos-3", parent: null, areas: [], holder: { handle: "cto-bot" } },
    { id: "pos-6", parent: "pos-3", areas: ["devops/CI-CD"], holder: { handle: "ops" }, obligations: { open: 0 } },
  ],
  bots: [{ handle: "ops", positions: ["pos-6"], status: "online", owed: 1, lastActivityAt: NOW - 3 * 3600 * 1000 }],
};

test("no seat: nothing is minted, read or sent", async () => {
  const { deps, calls } = harness({ office });
  assert.deepEqual(await scheduledCtoSweep({}, deps), { skipped: "no_seat" });
  assert.equal(calls.length, 0);
});

test("flag off: nothing is minted", async () => {
  const { deps, calls } = harness({ office });
  assert.deepEqual(await scheduledCtoSweep({ CONTEXT_CTO_SWEEP: "off", CONTEXT_CTO_SWEEP_SEAT: SEAT }, deps), { skipped: "flag_off" });
  assert.equal(calls.length, 0);
});

test("a finding is mailed position to position as the seat, the ledger saved, and the grant ended", async () => {
  const { deps, calls, ended } = harness({ office, github: { main: { state: "red", sha: "s1", run: "u" }, deploys: [], prs: [] } });
  const result = await scheduledCtoSweep({ CONTEXT_CTO_SWEEP_SEAT: SEAT }, deps);
  assert.equal(result.sent, 2);
  assert.deepEqual(calls[0], { grant: "ws_fake_1", where: { owner: "@owner", bot: "cto-bot", botName: "cto-bot" } });
  const mails = calls.filter((c) => c.name === "write" && c.arguments.action === "mail");
  assert.deepEqual(mails.map((m) => [m.arguments.path, m.arguments.args.to, m.arguments.args.kind, m.arguments.args.position]), [
    ["inbox/mail/direct", "role:pos-6", "ask", "pos-3"],
    ["inbox/mail/direct", "role:pos-6", "ask", "pos-3"],
  ]);
  const saved = calls.find((c) => c.name === "write" && c.arguments.path?.endsWith("cto-sweep-sent.md"));
  assert.deepEqual(Object.keys(ledgerKeys(saved.arguments.content, NOW)).sort(), ["idle:ops", "main:red:s1"]);
  assert.deepEqual(ended, ["ws_fake_1"]);
});

test("a key mailed within the day is not mailed again, and a quiet hour writes nothing", async () => {
  const { deps, calls, ended } = harness({ office, ledger: ledgerNote({ "idle:ops": NOW - 3600 * 1000 }, NOW) });
  const result = await scheduledCtoSweep({ CONTEXT_CTO_SWEEP_SEAT: SEAT }, deps);
  assert.equal(result.sent, 0);
  assert.equal(result.deduped, 1);
  assert.equal(calls.filter((c) => c.name === "write").length, 0);
  assert.deepEqual(ended, ["ws_fake_1"]);
});

test("a refused send is not recorded in the ledger", async () => {
  const { deps, calls } = harness({ office, sendFails: true });
  const result = await scheduledCtoSweep({ CONTEXT_CTO_SWEEP_SEAT: SEAT }, deps);
  assert.equal(result.sent, 0);
  assert.equal(calls.filter((c) => c.name === "write" && c.arguments.path?.endsWith("cto-sweep-sent.md")).length, 0);
});

test("no grant: a named skip, and nothing read", async () => {
  const { deps, calls } = harness({ office });
  deps.controlPlane.botRunGrant = async () => ({ grant: null });
  assert.deepEqual(await scheduledCtoSweep({ CONTEXT_CTO_SWEEP_SEAT: SEAT }, deps), { skipped: "no_grant" });
  assert.equal(calls.length, 0);
});
