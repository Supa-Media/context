/**
 * The sign-in of one of Tex's scheduled turns (a check-in, a nightly job, a routine) for a switched person: minted
 * through the texting Worker's routes, kept by the person's own object behind the gateway's real door, and answered from
 * the one list of workspaces that object keeps (`functions/lib/accessHandOff/jobMint.ts`). Every value is fake.
 *
 * Sabotage, each confirmed to fail here: mint a token Convex answers for a switched person; skip `keepConnection`; skip
 * `endJobGrants` on either route; hand out a token the object refused; leave the lease on a routine that got no token;
 * put the scheduled clients back in `NEVER_HELD_CLIENTS`.
 */
import { afterEach, expect, test, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { objectHolding } from "../functions/lib/accessHandOff/heldGrants";
import { consoleWorld } from "./consoleWorld.helpers";
import { AGENT_SECRET, agentPost, due, linkPhone, rowAt } from "./routines.helpers";

const PUT = "person.connections.put";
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
  const routine = () =>
    w.t.run((ctx) => ctx.db.insert("routines", { workspaceId: w.personal, path: PATH, writerUserId: w.alice, writerSource: "signal", cadence: { unit: "day", every: 1 }, at: { hour: 7, minute: 30 }, paused: false, send: "text", to: [], nextRunAt: Date.now() - 1000, updatedAt: 1 }));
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
  expect((await grants(CLIENTS.heartbeat)).map((grant) => grant.status)).toEqual(["revoked"]);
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

test("a routine whose sign-in the object did not take is no run: it is recorded as failed and its lease goes", async () => {
  const { t, personal, fail, routine } = await world();
  await routine();
  fail([PUT]);
  expect(await due(t)).toEqual([]);
  const row = await rowAt(t, personal as Id<"workspaces">, PATH);
  expect(row).toMatchObject({ lastOutcome: "failed" });
  expect(row!.claimedAt).toBeUndefined();
});
