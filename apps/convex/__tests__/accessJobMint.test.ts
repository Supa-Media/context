/**
 * The sign-in of one of Tex's scheduled turns (a check-in, a nightly job, a routine) for a switched person: minted
 * through the texting Worker's routes, kept by the person's own object behind the gateway's real door, and answered from
 * the one list of workspaces that object keeps (`functions/lib/accessHandOff/jobMint.ts`). Every value is fake.
 *
 * Sabotage, each confirmed to fail here: mint a token Convex answers for a switched person; skip `keepConnection`; skip
 * `endJobGrants` on either route; hand out a token the object refused; leave the lease on a routine that got no token, or its slot used; ask the object once;
 * drop the call's time limit; forget an end the object missed, or reuse its row;
 * keep a row whose token nobody was given; only drop, not queue, a row used again;
 * put the scheduled clients back in `NEVER_HELD_CLIENTS`.
 */
import { afterEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { hashToken } from "../functions/lib/crypto";
import { objectHolding } from "../functions/lib/accessHandOff/heldGrants";
import { ONE_OFF_RETRY_EVERY_MS } from "../functions/lib/routines/model";
import { consoleWorld } from "./consoleWorld.helpers";
import { opOf } from "./workspaceObjectWorld.helpers";
import { drainScheduled } from "./fixtures.helpers";
import { AGENT_SECRET, agentPost, due, linkPhone, rowAt } from "./routines.helpers";

const PUT = "person.connections.put";
const isPut = (init: RequestInit) => opOf(init) === PUT;
const PATH = "routines/standup.md";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function world() {
  const w = await consoleWorld();
  vi.stubEnv("AGENT_WORKER_SECRET", AGENT_SECRET);
  await linkPhone(w.t, w.alice, "+15555550100");
  const grants = (clientId: string) => w.t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).filter((grant) => grant.clientId === clientId));
  const routine = (workspaceId = w.personal, writerUserId = w.alice) =>
    w.t.run((ctx) => ctx.db.insert("routines", { workspaceId, path: PATH, writerUserId, writerSource: "signal", cadence: { unit: "day", every: 1 }, at: { hour: 7, minute: 30 }, paused: false, send: "text", to: [], nextRunAt: Date.now() - 1000, updatedAt: 1 }));
  return { ...w, grants, routine };
}

const CLIENTS = { heartbeat: "context_heartbeat", dream: "context_dreams", housekeeping: "context_housekeeping" };

test.each(Object.entries(CLIENTS))("a %s's session is its person object's, and is over there once the job ends", async (job, clientId) => {
  const { t, alice, personal, shared, grants, sessionOf } = await world();
  const { status, body } = await agentPost(t, "/agent-texts/jobs/grant", { userId: alice, job });
  expect(status).toBe(200);
  expect(Object.keys(body.grant as object).sort()).toEqual(["accessToken", "phones", "timeZone", "workspaceId"]);
  const { accessToken } = body.grant as { accessToken: string };
  const [grant] = await grants(clientId);
  // The token names the object, which is where the gateway takes it: Convex builds no session for it.
  expect(accessToken).toContain(personal);
  const session = await sessionOf(accessToken);
  expect(session).toMatchObject({ grantId: grant!._id, clientId, actorUserId: alice, defaultWorkspaceId: personal });
  expect(session!.workspaces.map((row) => row.workspaceId)).toEqual([personal, shared]);
  // Convex keeps the hash alone, for the routes it still answers by token.
  expect(grant!.hashedAccessToken).toBe(await hashToken(accessToken));
  expect(JSON.stringify(grant)).not.toContain(accessToken.split(".").at(-1)!);
  // Removing this grant, or its account, now has an object to tell.
  expect(await t.run((ctx) => objectHolding(ctx, grant!))).toBe(personal);

  expect((await agentPost(t, "/agent-texts/jobs/end", { userId: alice, job, accessToken })).body).toEqual({ status: "ended" });
  expect(await sessionOf(accessToken)).toBeNull();
});

test("no job token is handed out that the object did not take", async () => {
  const { t, alice, fail, grants } = await world();
  fail([PUT]);
  expect(await agentPost(t, "/agent-texts/jobs/grant", { userId: alice, job: "heartbeat" })).toEqual({ status: 503, body: { error: "connection_not_kept" } });
  // Nobody was given its token, so an object that stays down leaves no pile of rows.
  expect(await grants(CLIENTS.heartbeat)).toEqual([]);
});

test("a routine's run is its writer's object's too, and ends with its result", async () => {
  const { t, alice, personal, grants, routine, sessionOf } = await world();
  await routine();
  const [run] = await due(t);
  expect(Object.keys(run!).sort()).toEqual(["accessToken", "nextRunAt", "path", "phones", "runId", "send", "timeZone"]);
  expect(await sessionOf(run!.accessToken)).toMatchObject({ clientId: "context_routines", actorUserId: alice, defaultWorkspaceId: personal });
  expect(run!.accessToken).toContain(personal);
  expect((await agentPost(t, "/agent-texts/routines/result", { runId: run!.runId, outcome: "finished" })).body).toEqual({ status: "recorded" });
  expect(await sessionOf(run!.accessToken)).toBeNull();
  expect(await grants("context_routines")).toHaveLength(1);
});

test("one put that fails costs nobody their run", async () => {
  const { t, alice, sessionOf } = await world();
  const through = globalThis.fetch;
  let failed = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (failed === 0 && isPut(init)) {
      failed += 1;
      throw new Error("cut off");
    }
    return await through(url, init);
  });
  const { body } = await agentPost(t, "/agent-texts/jobs/grant", { userId: alice, job: "dream" });
  expect(failed).toBe(1);
  expect(await sessionOf((body.grant as { accessToken: string }).accessToken)).not.toBeNull();
});

test("an end the object did not take is queued until it has, and its row is not used for the next run meanwhile", async () => {
  const { t, alice, fail, grants, sessionOf } = await world();
  const grant = async () => ((await agentPost(t, "/agent-texts/jobs/grant", { userId: alice, job: "heartbeat" })).body.grant as { accessToken: string }).accessToken;
  const first = await grant();
  fail([PUT, "person.connections.revoke"]);
  expect((await agentPost(t, "/agent-texts/jobs/end", { userId: alice, job: "heartbeat", accessToken: first })).body).toEqual({ status: "ended" });
  const jobs = await t.run((ctx) => ctx.db.query("accessTakeAways").collect());
  expect(jobs).toHaveLength(1);
  expect(await sessionOf(first)).not.toBeNull();
  // Still ending: the next run gets a row of its own.
  await t.run((ctx) => ctx.db.patch(jobs[0]!._id, { attempt: 5 }));
  fail([]);
  const second = await grant();
  await t.action(internal.functions.accessTakeAway.run, { id: jobs[0]!._id, attempt: 5 });
  expect(await sessionOf(first)).toBeNull();
  expect(await sessionOf(second)).not.toBeNull();
  expect((await grants(CLIENTS.heartbeat)).map((row) => row.status)).toEqual(["revoked", "active"]);
});

test("a run that starts while the last one's end is still being tried, and fails too, still ends the last one", async () => {
  const { t, alice, fail, grants, sessionOf } = await world();
  const ask = async () => await agentPost(t, "/agent-texts/jobs/grant", { userId: alice, job: "heartbeat" });
  const first = ((await ask()).body.grant as { accessToken: string }).accessToken;
  const [row] = await grants(CLIENTS.heartbeat);
  // Convex has ended the first run and its object has not heard; the next run takes the row up again.
  await t.run((ctx) => ctx.db.patch(row!._id, { accessTokenExpiresAt: Date.now() }));
  fail([PUT]);
  expect((await ask()).status).toBe(503);
  for (const job of await t.run((ctx) => ctx.db.query("accessTakeAways").collect())) await t.action(internal.functions.accessTakeAway.run, { id: job._id, attempt: job.attempt });
  expect(await sessionOf(first)).toBeNull();
  expect((await grants(CLIENTS.heartbeat)).map((grant) => grant.status)).toEqual(["revoked"]);
});

test("a routine whose sign-in the object did not take is no run: it is recorded as failed and is due again soon", async () => {
  const { t, personal, fail, routine } = await world();
  await routine();
  fail([PUT]);
  expect(await due(t)).toEqual([]);
  const row = await rowAt(t, personal, PATH);
  expect(row).toMatchObject({ lastOutcome: "failed" });
  expect(row!.claimedAt).toBeUndefined();
  expect(row!.nextRunAt! - Date.now()).toBeLessThanOrEqual(ONE_OFF_RETRY_EVERY_MS);
});

test("one person's store that never answers holds up nobody else's routine for longer than Tex waits", async () => {
  const { t, personal, mallory, others, routine } = await world();
  await routine();
  await linkPhone(t, mallory, "+15555550101");
  await routine(others, mallory);
  await t.action(internal.functions.workspaceObjectsMove.advance, { workspaceId: others });
  await drainScheduled(t);
  const through = globalThis.fetch;
  vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
    !isPut(init) || !new TextDecoder().decode(init.body as ArrayBuffer).includes(personal) ? through(url, init) : new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")))));
  // The waits it sits out, run forty times faster.
  const waits: number[] = [];
  const real = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (run: () => void, ms = 0) => ms < 1000 ? real(run, ms) : real(() => (waits.push(ms), run()), ms / 40));
  expect(await due(t)).toHaveLength(1);
  expect(waits.length).toBeGreaterThan(0);
  expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThan(20_000);
});
