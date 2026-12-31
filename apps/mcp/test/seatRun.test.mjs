// What an app that hands work to a seat's subagent is given (`apps/seats.js`), and the ticket of a computer run
// (`apps/seatRun.js`): the ticket is good for what it was given for, and only in a fresh run of the same bot.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkIdentity } from "../src/apps/seatRun.js";
import { seatsAs } from "../src/apps/seats.js";
import { seatCheckHost } from "../src/projects/actions/seatCheck.js";

const AT = "2026-12-01T12:00:00.000Z";
const LATER = Date.parse(AT) + 60_000;
const storeOf = (run) => ({ turnTools: { execution: async () => run } });
const starter = { runId: "run-1", owner: "ana", bot: "scout", startedAt: Date.parse(AT) - 60_000 };
const fresh = { runId: "run-2", owner: "ana", bot: "scout", startedAt: LATER };
const found = { path: "projects/a/lifecycle.csv", seat: { slug: "design-lead" } };

async function started(run = starter) {
  return checkIdentity(storeOf(run), { step: "s1" }, found, "v1", "etag-1", AT);
}
const answer = (ticket, { run = fresh, step = "s1", at = found, version = "v1", etag = "etag-1" } = {}) => checkIdentity(storeOf(run), { step, ticket }, at, version, etag);

test("a fresh run of the same bot is known by the ticket another run was given", async () => {
  const start = await started();
  assert.equal(start.computer, true);
  assert.equal((await answer(start.ticket)).unclaimed, start.hash);
});

test("a ticket is good for nothing it was not given for", async () => {
  const { ticket, hash } = await started();
  const others = {
    "another sheet": { at: { ...found, path: "projects/b/lifecycle.csv" } },
    "another seat": { at: { ...found, seat: { slug: "cto" } } },
    "another step": { step: "s2" },
    "another version": { version: "v2" },
    "another save": { etag: "etag-2" },
    "another person's run": { run: { ...fresh, owner: "ben" } },
    "another bot's run": { run: { ...fresh, bot: "other" } },
  };
  for (const [what, changed] of Object.entries(others)) {
    const got = await answer(ticket, changed);
    assert.ok(got.unclaimed, what);
    assert.notEqual(got.unclaimed, hash, what);
  }
});

test("a run that doesn't say whose it is, or can't be read, is asked again", async () => {
  const { ticket } = await started();
  for (const run of [null, { ...fresh, runId: "" }, { ...fresh, owner: "" }, { ...fresh, bot: "" }, { ...fresh, cloud: true }]) {
    assert.match((await answer(ticket, { run })).error, /Cannot verify/, JSON.stringify(run));
  }
  for (const run of [{ ...starter, owner: "" }, { ...starter, bot: "" }]) assert.match((await started(run)).error, /Cannot verify/);
});

test("only a run started after the ticket answers it, once and on its own", async () => {
  const { ticket } = await started();
  for (const run of [starter, { ...fresh, resumed: true }, { ...fresh, turn: true }, { ...fresh, startedAt: undefined }, { ...fresh, startedAt: Date.parse(AT) - 1 }]) {
    assert.match((await answer(ticket, { run })).error, /fresh independent helper/, JSON.stringify(run));
  }
});

test("who starts a check is the bot whose folder the note is in", async () => {
  const bots = [{ bot: "scout", name: "Scout" }, { bot: "karen", name: "Karen" }];
  const store = { actor: { name: "Ana", grantId: "grant-1" }, objectReading: { client: { mail: { bound: async () => ({ served: true, bots }) } }, home: "object", scope: "private", names: [], workspaceId: "w1" } };
  const seats = seatsAs([store, "private", [], {}]);
  assert.equal((await seats.runner("bots/ana/karen/a/lifecycle.csv")).to, "karen");
  assert.equal((await seats.runner("bots/ana/scout/a/lifecycle.csv")).to, "scout");
});

test("a verdict is recorded with the access the save looks with, not the one the call came with", async () => {
  const named = (workspaceSlug) => ({ actor: { workspaceSlug } });
  const access = (slug) => [named(slug), "private", [], {}];
  const [store, scope, rules, overrides] = access("asked");
  const recordAnswer = async (_ask, plan) => plan("current", access("looked"));
  const host = seatCheckHost({ store, scope, rules, overrides, args: {}, recordAnswer });
  assert.deepEqual(host.here, { context: "@asked" });
  assert.deepEqual(await host.record({}, (_current, inside) => inside.here), { context: "@looked" });
});
