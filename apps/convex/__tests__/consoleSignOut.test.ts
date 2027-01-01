/**
 * Signing out ends the app's own token at once, not at the end of its hour (`functions/lib/accessHandOff/signedOut.ts`).
 * Each case reads with the token as a page would: a switched person's against their real object, the rest through the
 * control plane's `/gateway/session`. Every value is fake (example.com).
 *
 * Sabotage, each confirmed to fail a case here: skip `endSessionGrants` in the auth store; skip it in `signOutSession`;
 * end every grant of the person rather than the session's; mint without reading the session again; finish the queued
 * revoke when the object does not hold the grant yet; write no session on the grant. For phones (SUPA-376): queue
 * nothing when the session has no token left; leave `signIn` off the connection row; leave `phones` off the account step; tell the
 * phones nothing once a revoke fails; leave a refused renewal's session unended; leave `signInEnds` off the row.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { runTakeAway, type TakeAwayObject } from "../functions/accessTakeAway";
import { hashToken } from "../functions/lib/crypto";
import { captureError, errorCode, gatewayPost, provenSessionFor, type TestConvex } from "./fixtures.helpers";
import { consoleWorld } from "./consoleWorld.helpers";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const HOUR = 3_600_000;
const signedInAs = (t: TestConvex, userId: Id<"users">, sessionId: Id<"authSessions">) => t.withIdentity({ subject: `${userId}|${sessionId}`, issuer: "https://test.invalid" });
const jobs = (t: TestConvex) => t.run((ctx) => ctx.db.query("accessTakeAways").collect());
const grantOf = async (t: TestConvex, token: string) => {
  const hash = await hashToken(token);
  return await t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).find((grant) => grant.hashedAccessToken === hash)!);
};
/** What a sign-out queued, run as the scheduler would. */
const drain = async (t: TestConvex) => {
  for (const job of await jobs(t)) await t.action(internal.functions.accessTakeAway.run, { id: job._id });
};

/** `consoleWorld`, with Alice signed in on two devices and a page open on each. */
async function world() {
  const base = await consoleWorld();
  const { t, alice, shared } = base;
  const here = await provenSessionFor(t, alice);
  const there = await t.run((ctx) => ctx.db.insert("authSessions", { userId: alice, expirationTime: Date.now() + 24 * HOUR }));
  const mintOn = async (sessionId: Id<"authSessions">, consoleInstanceId: string) =>
    (await signedInAs(t, alice, sessionId).action(api.functions.agentGrant.mintConsoleGrant, { workspaceId: shared, consoleInstanceId })).accessToken;
  return { ...base, here, there, tokenHere: await mintOn(here, "page-here"), tokenThere: await mintOn(there, "page-there") };
}

/** A person whose connections the control plane decides: their object could not take them yet. */
async function unswitched() {
  const base = await consoleWorld();
  const { t, personal, alice, shared } = base;
  await t.run(async (ctx) => {
    for (const home of await ctx.db.query("workspaceObjectHomes").collect()) if (home.workspaceId === personal) await ctx.db.delete(home._id);
  });
  base.fail(["person.reach.snapshot"]);
  const token = (await base.mint(shared)).accessToken;
  const read = async () => ((await (await gatewayPost(t, "/gateway/session", { accessToken: token })).json()) as { session?: unknown }).session ?? null;
  return { ...base, here: await provenSessionFor(t, alice), token, read };
}

describe("signing out of this device", () => {
  test("a switched person's token opens nothing on the next read, and the other device keeps its own", async () => {
    const { t, alice, here, tokenHere, tokenThere, sessionOf } = await world();
    expect(await sessionOf(tokenHere)).not.toBeNull();
    await signedInAs(t, alice, here).action(api.auth.signOut, {});
    await drain(t);
    expect(await sessionOf(tokenHere)).toBeNull();
    expect(await sessionOf(tokenThere)).not.toBeNull();
    const [ended, kept] = [await grantOf(t, tokenHere), await grantOf(t, tokenThere)];
    expect(ended.status).toBe("revoked");
    expect(ended.accessTokenExpiresAt!).toBeGreaterThan(Date.now());
    expect(kept.status).toBe("active");
    expect(await jobs(t)).toEqual([]);
  });

  test("the control plane refuses an unswitched person's token in the same moment, with nothing queued", async () => {
    const { t, alice, here, token, read } = await unswitched();
    expect(token).toMatch(/^cat_/);
    expect(await read()).not.toBeNull();
    await signedInAs(t, alice, here).action(api.auth.signOut, {});
    expect(await read()).toBeNull();
    expect(await jobs(t)).toEqual([]);
  });
});

describe("signing out of others", () => {
  test("signing out one other device ends its page and not this one", async () => {
    const { t, alice, here, there, tokenHere, tokenThere, sessionOf } = await world();
    await signedInAs(t, alice, here).mutation(api.functions.emailProof.signOutOthers, { session: there });
    await drain(t);
    expect(await sessionOf(tokenThere)).toBeNull();
    expect(await sessionOf(tokenHere)).not.toBeNull();
  });

  test("signing out everywhere ends every page, and leaves an AI client's connection alone", async () => {
    const { t, alice, personal, here, tokenHere, tokenThere, access, sessionOf } = await world();
    const hash = "e".repeat(64);
    await access.connections.put([
      { grantId: "gClient", clientId: "claude-ai", clientName: "Claude", workspaceId: String(personal), scopes: ["context:read"], tokenHash: hash, refreshHash: "f".repeat(64), expiresAt: Date.now() + HOUR, status: "active", at: 1 },
    ]);
    await signedInAs(t, alice, here).mutation(api.functions.emailProof.signOutEverywhere, {});
    await drain(t);
    expect(await sessionOf(tokenHere)).toBeNull();
    expect(await sessionOf(tokenThere)).toBeNull();
    expect((await access.session(hash))!.grantId).toBe("gClient");
  });
});

describe("phones that get alerts (SUPA-376)", () => {
  const phone = (name: string) => `ExponentPushToken[${name.padEnd(12, "0")}]`;
  type Phones = Record<"save" | "state", (fields: { tokenHash: string; address: string; platform?: string }) => Promise<{ saved: boolean }>>;

  /** `world`, with alerts on on both of Alice's phones. */
  async function phones() {
    const base = await world();
    const kept = (base.access as unknown as { phones: Phones }).phones;
    const [here, there] = [{ tokenHash: await hashToken(base.tokenHere), address: phone("here"), platform: "ios" }, { tokenHash: await hashToken(base.tokenThere), address: phone("there"), platform: "ios" }];
    expect(await kept.save(here)).toEqual({ saved: true });
    expect(await kept.save(there)).toEqual({ saved: true });
    const person = base.stores.get(`workspace:${base.personal}`)!.person as unknown as { phones: { addresses(): string[] } };
    const addresses = () => person.phones.addresses();
    return { ...base, addresses };
  }

  test("signing out ends that phone's alerts and leaves the other's", async () => {
    const { t, alice, here, addresses } = await phones();
    await signedInAs(t, alice, here).action(api.auth.signOut, {});
    await drain(t);
    expect(addresses()).toEqual([phone("there")]);
  });

  test("a phone idle for longer than its token lives still stops when it signs out", async () => {
    const { t, alice, here, addresses } = await phones();
    await t.run(async (ctx) => {
      for (const grant of await ctx.db.query("oauthGrants").collect()) await ctx.db.patch(grant._id, { accessTokenExpiresAt: Date.now() - 1 });
    });
    await signedInAs(t, alice, here).action(api.auth.signOut, {});
    await drain(t);
    expect(addresses()).toEqual([phone("there")]);
  });

  test("a gateway from before phones still ends the token at once, and the phone goes when the new one is out", async () => {
    // Production deploys Convex first, so for some minutes the object doesn't know the call.
    const { t, alice, here, tokenHere, sessionOf, access, addresses } = await phones();
    const { connections } = access as unknown as TakeAwayObject["access"];
    const before = () => ({ access: { connections, phones: { signedOut: async () => ({ error: "unknown_op" }) } } }) as unknown as TakeAwayObject;
    await signedInAs(t, alice, here).action(api.auth.signOut, {});
    const [job] = await jobs(t);
    expect(await t.action(async (ctx) => await runTakeAway(ctx, job!._id, before))).toBe("failed");
    expect(await sessionOf(tokenHere)).toBeNull();
    expect(addresses()).toHaveLength(2);
    await drain(t);
    expect(addresses()).toEqual([phone("there")]);
    expect(await jobs(t)).toEqual([]);
  });

  test("a sign-in that ran out ends its phone's when the app tries to renew it, with nobody signed in to say so", async () => {
    const { t, here, addresses } = await phones();
    const refresh = await t.run(async (ctx) => {
      await ctx.db.patch(here, { expirationTime: Date.now() - 1 });
      return await ctx.db.insert("authRefreshTokens", { sessionId: here, expirationTime: Date.now() + HOUR });
    });
    const answer = (await t.action(api.auth.signIn, { refreshToken: `${refresh}|${here}` })) as { tokens?: unknown };
    expect(answer.tokens).toBeNull();
    await drain(t);
    expect(addresses()).toEqual([phone("there")]);
  });

  test("a token the object never held doesn't keep the phone on", async () => {
    const { t, alice, here, access, addresses } = await phones();
    const { phones: kept } = access as unknown as TakeAwayObject["access"];
    const never = () => ({ access: { connections: { revoke: async () => ({ revoked: false }) }, phones: kept } }) as unknown as TakeAwayObject;
    await signedInAs(t, alice, here).action(api.auth.signOut, {});
    const [job] = await jobs(t);
    // Still queued for the token, with the phone gone already.
    expect(await t.action(async (ctx) => await runTakeAway(ctx, job!._id, never))).toBe("failed");
    expect(addresses()).toEqual([phone("there")]);
  });

  test("the phone is kept with the time its sign-in runs out", async () => {
    const { t, here } = await phones();
    const session = await t.run((ctx) => ctx.db.get(here));
    const grant = await t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).find((each) => each.authSessionId === here)!);
    const row = (await t.query(internal.functions.accessConnections.connectionOf, { grantId: grant._id })) as { signIn: string; signInEnds: number };
    expect(row).toMatchObject({ signIn: String(here), signInEnds: session!.expirationTime });
  });

  test("signing out everywhere ends every phone's", async () => {
    const { t, alice, here, addresses } = await phones();
    await signedInAs(t, alice, here).mutation(api.functions.emailProof.signOutEverywhere, {});
    await drain(t);
    expect(addresses()).toEqual([]);
  });

  test("deleting the account forgets every phone, with no connection left to revoke", async () => {
    const { t, alice, addresses } = await phones();
    await t.run(async (ctx) => {
      for (const grant of await ctx.db.query("oauthGrants").collect()) if (grant.userId === alice) await ctx.db.delete(grant._id);
      const id = await ctx.db.insert("accessTakeAways", { kind: "account", userId: alice, at: Date.now(), attempt: 0 });
      return id;
    });
    await drain(t);
    expect(addresses()).toEqual([]);
  });
});

describe("around the edges", () => {
  test("a mint already past the sign-in check when the session ends gets no token", async () => {
    const { t, alice, shared, there } = await world();
    const args = { actorUserId: alice, authSessionId: there, workspaceId: shared, consoleInstanceId: "page-late", hashedAccessToken: await hashToken("cat_fake-late-access-0001"), hashedRefreshToken: await hashToken("unissued_fake-late-0001"), expiresAt: Date.now() + HOUR };
    await t.run((ctx) => ctx.db.delete(there));
    expect(errorCode(await captureError(() => t.mutation(internal.functions.agentGrant.applyConsoleGrantBehind, args)))).toBe("NOT_AUTHENTICATED");
  });

  test("a session of somebody else's mints nothing", async () => {
    const { t, alice, mallory, shared } = await world();
    const args = { actorUserId: alice, authSessionId: await provenSessionFor(t, mallory), workspaceId: shared, hashedAccessToken: await hashToken("cat_fake-other-access-0001"), hashedRefreshToken: await hashToken("unissued_fake-other-0001"), expiresAt: Date.now() + HOUR };
    expect(errorCode(await captureError(() => t.mutation(internal.functions.agentGrant.applyConsoleGrantBehind, args)))).toBe("NOT_AUTHENTICATED");
  });

  test("a sign-out finishing after a console row was reused leaves the new session alone", async () => {
    const { t, alice, here, there, shared, tokenHere } = await world();
    const before = await grantOf(t, tokenHere);
    await signedInAs(t, alice, here).action(api.auth.signOut, {});
    const [job] = await jobs(t);
    const next = await signedInAs(t, alice, there).action(api.functions.agentGrant.mintConsoleGrant, {
      workspaceId: shared,
      consoleInstanceId: "page-here",
    });
    expect((await grantOf(t, next.accessToken))._id).toBe(before._id);
    await t.mutation(internal.functions.accessTakeAway.finish, { id: job!._id, signedOutIds: [before._id] });
    expect((await grantOf(t, next.accessToken)).status).toBe("active");
  });

  test("expiry after the object revokes still records that revocation in the copy", async () => {
    const { t, alice, here, tokenHere, tokenThere } = await world();
    await signedInAs(t, alice, here).action(api.auth.signOut, {});
    const [job] = await jobs(t);
    const grant = await grantOf(t, tokenHere);
    const revoke = async () => {
      vi.setSystemTime(grant.accessTokenExpiresAt! + 1);
      return { revoked: true };
    };
    const open = () => ({ access: { connections: { revoke }, phones: { signedOut: async () => ({ removed: true }) } } }) as unknown as TakeAwayObject;
    expect(await t.action(async (ctx) => await runTakeAway(ctx, job!._id, open))).toBe("done");
    expect((await grantOf(t, tokenHere)).status).toBe("revoked");
    expect((await grantOf(t, tokenThere)).status).toBe("active");
  });

  test("an object that does not answer, or does not hold the token yet, is asked again until it has ended it", async () => {
    const { t, alice, here, tokenHere, hold } = await world();
    hold(true);
    await signedInAs(t, alice, here).action(api.auth.signOut, {});
    await drain(t);
    const [job] = await jobs(t);
    expect(job).toMatchObject({ kind: "signout" });
    const asked: string[] = [];
    const answering = (revoked: boolean) => () => ({ access: { connections: { revoke: async (grantId: string) => (asked.push(grantId), { revoked }) }, phones: { signedOut: async () => ({ removed: true }) } } }) as unknown as TakeAwayObject;
    expect(await t.action(async (ctx) => await runTakeAway(ctx, job!._id, answering(false)))).toBe("failed");
    expect((await grantOf(t, tokenHere)).status).toBe("active");
    expect(await t.action(async (ctx) => await runTakeAway(ctx, job!._id, answering(true)))).toBe("done");
    expect(asked).toEqual([String((await grantOf(t, tokenHere))._id), String((await grantOf(t, tokenHere))._id)]);
    expect((await grantOf(t, tokenHere)).status).toBe("revoked");
    expect(await jobs(t)).toEqual([]);
  });
});
