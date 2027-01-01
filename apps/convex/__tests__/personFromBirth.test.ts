/**
 * Somebody new is on their own object from the minute their workspace is made, with no storage yet
 * (`functions/workspaceObjectsMove.ts`, `functions/lib/accessHandOff/objectMint.ts`): who they are and what they reach has
 * one answer from their first sign-in. Real objects behind the gateway's real door; every value is fake.
 *
 * Sabotage, each confirmed to fail here: start no run as the workspace is made; stop a run where there is no storage; open
 * the workspace's own access with the person's; mint without putting them there first; give up at a held lease; wait out
 * every try for an object that fails; wait for ever on one that never answers; copy over an object that another run has
 * just made the one that decides; send no flags; leave one out of the hourly sweep.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { asUser, createUser, captureError, createWorkspace, errorCode } from "./fixtures.helpers";
import { workspaceClient } from "../../mcp/src/workspaceStore/api.js";
import { accessOntoObject } from "../functions/accessObjects";
import { opOf, world } from "./workspaceObjectWorld.helpers";

vi.setConfig({ testTimeout: 30_000 });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const REACH = "person.reach.snapshot";

/** Somebody whose workspace was just made, before the run it started has done anything. */
async function newcomer() {
  const w = await world();
  const person = await createUser(w.t, "person-from-birth@example.com");
  const personal = await createWorkspace(w.t, person, "person-from-birth");
  const access = workspaceClient(w.env as never, String(personal))!.access as unknown as { session(hash: string): Promise<Record<string, unknown> | null> };
  const record = () => w.t.run((ctx) => ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", personal)).unique());
  const jobs = () => w.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("workspaceObjectsMove") && job.args[0]?.workspaceId === personal));
  const mint = () => asUser(w.t, person).action(api.functions.agentGrant.mintConsoleGrant, { workspaceId: personal });
  const sessionOf = async (token: string) => await access.session(await hashToken(token));
  const advance = (workspaceId: Id<"workspaces"> = personal) => w.t.action(internal.functions.workspaceObjectsMove.advance, { workspaceId });
  return { ...w, person, personal, record, jobs, mint, sessionOf, advance };
}

describe("somebody new", () => {
  test("is put on their object by the run their workspace starts, and nothing of the workspace itself is", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const w = await newcomer();
    expect((await w.jobs()).map((job) => job.args[0])).toEqual([{ workspaceId: w.personal }]);
    await w.advance();
    expect(await w.record()).toMatchObject({ home: "bucket", personAccess: "object", texting: "object" });
    expect((await w.record())!.access ?? "convex").toBe("convex");
    expect(w.ops().filter((op) => !op.startsWith("person."))).toEqual([]);
    const token = (await w.mint()).accessToken;
    expect(token.startsWith(`cat1.${w.personal}.`)).toBe(true);
    expect(await w.sessionOf(token)).toMatchObject({ actorUserId: w.person, defaultWorkspaceId: w.personal });
  });

  test("who signs in before that run is put there by the sign-in", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const w = await newcomer();
    const token = (await w.mint()).accessToken;
    expect(token.startsWith(`cat1.${w.personal}.`)).toBe(true);
    expect(await w.sessionOf(token)).toMatchObject({ actorUserId: w.person });
  });

  test("who signs in while that run is at it waits for it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const w = await newcomer();
    expect(await w.t.mutation(internal.functions.accessObjectPush.claim, { workspaceId: w.personal, now: Date.now() })).toBe(true);
    const minting = w.mint();
    await vi.advanceTimersByTimeAsync(200);
    expect(w.ops()).not.toContain(REACH);
    await w.t.mutation(internal.functions.accessObjectPush.release, { workspaceId: w.personal });
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      expect(w.ops()).toContain("person.connections.put");
    }, { timeout: 15_000 });
    expect((await minting).accessToken.startsWith(`cat1.${w.personal}.`)).toBe(true);
  });

  test("whose object never answers is not kept waiting past five seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const w = await newcomer();
    const through = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      opOf(init) !== REACH ? through(url, init) : new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")))));
    // Only the sign-in's own try: the workspace's run would hold the lease, which is the case above.
    for (const job of await w.jobs()) await w.t.run((ctx) => ctx.scheduler.cancel(job._id));
    const from = Date.now();
    let done = 0;
    const minting = captureError(w.mint).then((error) => ((done = Date.now()), error));
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(100);
      expect(done).toBeGreaterThan(0);
    }, { timeout: 15_000, interval: 5 });
    expect(errorCode(await minting)).toBe("NOT_READY");
    expect(done - from).toBeLessThan(6_000);
    // The lease went with it, so the next run is not turned away once the push that follows every copy is through.
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(10);
      expect(await w.t.mutation(internal.functions.accessObjectPush.claim, { workspaceId: w.personal, now: Date.now() })).toBe(true);
    }, { timeout: 5_000, interval: 5 });
    expect(Date.now() - from).toBeLessThan(10_000);
  });

  test("who is on their object already is never copied over by a run that looked before they were", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const w = await newcomer();
    await w.advance();
    const before = w.ops().filter((op) => op === REACH).length;
    await w.t.action(async (ctx) => {
      // What the late run read: not decided by the object yet. Everything after the lease reads what is true.
      let claimed = false;
      const late = {
        ...ctx,
        scheduler: ctx.scheduler,
        runMutation: async (ref: never, args: never) => ((claimed = true), await ctx.runMutation(ref, args)),
        runQuery: async (ref: never, args: never) => {
          const answer: unknown = await ctx.runQuery(ref, args);
          return !claimed && answer === "object" ? "dual" : answer;
        },
      };
      await accessOntoObject(late as never, w.personal, { only: "person" });
    });
    expect(w.ops().filter((op) => op === REACH)).toHaveLength(before);
    expect(await w.record()).toMatchObject({ personAccess: "object" });
  });

  test("waits out a push that is running for a moment, and does not open seconds late", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const w = await newcomer();
    expect(await w.t.mutation(internal.functions.accessObjectPush.claim, { workspaceId: w.personal, now: Date.now() })).toBe(true);
    let asked = 0;
    await w.t.action(async (ctx) => {
      const counted = { ...ctx, scheduler: ctx.scheduler, runQuery: ctx.runQuery, runMutation: async (ref: never, args: never) => ((asked += 1), await ctx.runMutation(ref, args)) };
      const opening = accessOntoObject(counted as never, w.personal, { only: "person" });
      await vi.waitFor(() => expect(asked).toBe(1), { timeout: 2_000, interval: 5 });
      await ctx.runMutation(internal.functions.accessObjectPush.release, { workspaceId: w.personal });
      const settled = opening.then(() => "opened", (error: unknown) => String(error));
      let done: string | undefined;
      void settled.then((how) => (done = how));
      await vi.waitFor(async () => {
        await vi.advanceTimersByTimeAsync(10);
        expect(done).toBe("opened");
      }, { timeout: 5_000, interval: 5 });
    });
    expect(await w.record()).toMatchObject({ personAccess: "object" });
  });

  test("has their flags sent with them", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const w = await newcomer();
    await w.advance();
    const sent = await w.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("flagObjects")).map((job) => job.args[0]));
    expect(sent).toEqual([{ userIds: [w.person] }]);
  });

  test("whose object fails is told so at once, given no token nobody would answer, and the run tries again by itself", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const w = await newcomer();
    w.fail([REACH]);
    expect(errorCode(await captureError(w.mint))).toBe("NOT_READY");
    expect(await w.t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).length)).toBe(0);
    expect(w.ops().filter((op) => op === REACH)).toHaveLength(1);
    await w.advance();
    expect((await w.jobs()).map((job) => job.args[0].attempt ?? 0).sort()).toEqual([0, 1]);
    w.fail([]);
    await w.advance();
    expect(await w.record()).toMatchObject({ personAccess: "object", texting: "object" });
    expect((await w.mint()).accessToken.startsWith(`cat1.${w.personal}.`)).toBe(true);
  });
});
