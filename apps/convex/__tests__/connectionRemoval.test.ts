/**
 * Removing a connection from the app (`functions/grants.ts` `revokeGrant`, `functions/lib/accessHandOff/connection.ts`):
 * whoever decides the connection takes the removal first, Convex follows, and the lists keep showing it until both have.
 * A switched person's token is read against their real object; an unswitched one's through `/gateway/session`.
 * Every value is fake (example.com).
 *
 * Sabotage, each confirmed to fail a case here: write Convex's row in the mutation for a switched person; answer
 * `revoked: true` when it was only queued; finish when the object refused; let a throwing `finish` escape the retry;
 * queue a second job for a second press; leave a pressed job on its old backoff; let an editor queue one; finish a new
 * grant its object does not hold yet; wait for ever on an old one it never held; book no next try after a failed one;
 * book no look back at a try; let a throwing plan escape; let the look back act on an entry that moved on.
 */

import { sessionSaid } from "./tokenSession.helpers";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { runTakeAway, type TakeAwayObject } from "../functions/accessTakeAway";
import { hashToken } from "../functions/lib/crypto";
import { DESKTOP_SOFTWARE_ID } from "../functions/lib/machineGrant";
import { addMember, asUser, captureError, createUser, createWorkspace, errorCode, type TestConvex } from "./fixtures.helpers";
import { consoleWorld } from "./consoleWorld.helpers";

/** Convex itself failing once, inside the real functions: reading the plan, or counting a failed try. */
const faults = vi.hoisted(() => ({ plan: 0, count: 0 }));
vi.mock("../functions/lib/accessHandOff/connection", async (original) => {
  const real = await original<typeof import("../functions/lib/accessHandOff/connection")>();
  return { ...real, connectionSteps: async (...args: Parameters<typeof real.connectionSteps>) => {
    if (faults.plan > 0 && faults.plan--) throw new Error("convex down");
    return await real.connectionSteps(...args);
  } };
});
vi.mock("../functions/lib/accessHandOff/tries", async (original) => {
  const real = await original<typeof import("../functions/lib/accessHandOff/tries")>();
  return { ...real, backoffMs: (attempt: number) => {
    if (faults.count > 0 && faults.count--) throw new Error("convex down");
    return real.backoffMs(attempt);
  } };
});

afterEach(() => {
  faults.plan = faults.count = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const HOUR = 3_600_000;
const jobs = (t: TestConvex) => t.run((ctx) => ctx.db.query("accessTakeAways").collect());
const rowOf = (t: TestConvex, grantId: Id<"oauthGrants">) => t.run((ctx) => ctx.db.get(grantId));
const press = (t: TestConvex, userId: Id<"users">, grantId: Id<"oauthGrants">) => asUser(t, userId).mutation(api.functions.grants.revokeGrant, { grantId });
const listed = async (t: TestConvex, userId: Id<"users">, workspaceId: Id<"workspaces">, grantId: Id<"oauthGrants">) =>
  (await asUser(t, userId).query(api.functions.grants.listGrants, { workspaceId, activeOnly: true })).find((grant) => grant.grantId === grantId);
const audits = (t: TestConvex) => t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((event) => event.action === "grant.revoked"));

/** The queued removal, run once as the scheduler would. */
const drain = async (t: TestConvex) => {
  for (const job of await jobs(t)) await t.action(internal.functions.accessTakeAway.run, { id: job._id });
};
/** An object that answers a removal as told, and what it was asked. */
function answering(answer: () => unknown) {
  const asked: string[] = [];
  const open = () => ({ access: { connections: { revoke: async (grantId: string) => (asked.push(grantId), answer()) } } }) as unknown as TakeAwayObject;
  return { asked, open };
}
const pass = (t: TestConvex, id: Id<"accessTakeAways">, open: () => TakeAwayObject) => t.action(async (ctx) => await runTakeAway(ctx, id, open));

async function connect(t: TestConvex, workspaceId: Id<"workspaces">, userId: Id<"users">, name: string, createdAt = Date.now(), softwareId?: string) {
  const token = `cat_fake-${name}-access-0001`;
  const hashedAccessToken = await hashToken(token);
  const hashedRefreshToken = await hashToken(`crt_fake-${name}-refresh-0001`);
  const clientId = `client-${name}`;
  await t.run((ctx) => ctx.db.insert("oauthClients", { clientId, clientName: name, redirectUris: [], hashedClientSecret: null, createdAt: 1, ...(softwareId ? { softwareId } : {}) }));
  const grantId = await t.run((ctx) =>
    ctx.db.insert("oauthGrants", {
      workspaceId, userId, clientId, scopes: ["context:read"], hashedAccessToken, hashedRefreshToken,
      accessTokenExpiresAt: Date.now() + HOUR, status: "active", createdAt,
    }),
  );
  return { grantId, token, hashedAccessToken, hashedRefreshToken };
}

/** Alice, switched, with two AI apps her real object holds, both on the shared workspace. */
async function world() {
  const base = await consoleWorld();
  const { t, alice, shared, access } = base;
  const claude = await connect(t, shared, alice, "claude");
  const other = await connect(t, shared, alice, "other");
  await access.connections.put(
    [claude, other].map((held) => ({
      grantId: String(held.grantId), clientId: "claude-ai", clientName: "Claude", workspaceId: String(shared), scopes: ["context:read"],
      tokenHash: held.hashedAccessToken, refreshHash: held.hashedRefreshToken, expiresAt: Date.now() + HOUR, status: "active", at: 1,
    })),
  );
  const owner = (await t.run(async (ctx) => (await ctx.db.query("workspaceMembers").collect()).find((row) => row.workspaceId === shared && row.role === "owner")))!.userId;
  const gatewayReads = async (token: string) => ((await (await sessionSaid(t, { accessToken: token })).json()) as { session?: unknown }).session ?? null;
  return { ...base, claude, other, owner, gatewayReads };
}

describe("connection management workspace checks", () => {
  const summaries = (t: TestConvex, viewer: Id<"users">) =>
    asUser(t, viewer).query(api.functions.workspaces.listMyWorkspaces, { connectionChecks: true });

  test("an owner cannot infer another person's app from workspace checks", async () => {
    const { t, alice, shared, personal, owner, claude, other } = await world();
    const ordinary = await asUser(t, alice).query(api.functions.workspaces.listMyWorkspaces, {});
    for (const row of ordinary) expect(row.connectionRemovalPending).toBeUndefined();
    const rows = await summaries(t, alice);
    expect(rows.find(row => row.workspaceId === personal)?.connectionRemovalPending).toBe(false);
    expect(rows.find(row => row.workspaceId === shared)?.connectionRemovalPending).toBeUndefined();
    const owned = async () => (await summaries(t, owner)).find(row => row.workspaceId === shared);
    const before = await owned();
    expect(before).toBeDefined();
    expect(before).not.toHaveProperty("otherGrantHolders");
    await press(t, alice, claude.grantId);
    await press(t, alice, other.grantId);
    expect(await owned()).toEqual(before);
    expect((await summaries(t, alice)).find(row => row.workspaceId === personal)?.removalWorkspaces).toEqual([shared]);
    await drain(t);
    expect((await rowOf(t, claude.grantId))?.status).toBe("revoked");
    expect(await owned()).toEqual(before);
    await connect(t, shared, alice, "reconnected");
    expect(await owned()).toEqual(before);
  });

  test("an unresolved queue or a departed membership discloses no workspace and retains the retry view", async () => {
    const { t, alice, personal, shared, claude } = await world();
    await press(t, alice, claude.grantId);
    const check = async () => (await summaries(t, alice)).find(row => row.workspaceId === personal);
    await t.run(async ctx => {
      const membership = await ctx.db.query("workspaceMembers")
        .withIndex("by_workspace_user", q => q.eq("workspaceId", shared).eq("userId", alice)).unique();
      await ctx.db.delete(membership!._id);
    });
    expect((await check())?.connectionRemovalPending).toBe(true);
    expect((await check())?.removalWorkspaces).toBeUndefined();
    await t.run(async ctx => {
      for (let i = 0; i < 8; i++) {
        await ctx.db.insert("accessTakeAways", { kind: "connection", userId: alice, at: Date.now(), attempt: 0 });
      }
    });
    expect((await check())?.connectionRemovalPending).toBe(true);
    expect((await check())?.removalWorkspaces).toBeUndefined();
  });

  test("a failed removal follows the grant holder until the retry succeeds", async () => {
    const { t, alice, personal, mallory, others, claude, hold } = await world();
    const pending = async () => (await summaries(t, alice)).find((row) => row.workspaceId === personal)?.connectionRemovalPending;
    expect(await pending()).toBe(false);
    await press(t, alice, claude.grantId);
    expect(await pending()).toBe(true);
    expect((await summaries(t, mallory)).find((row) => row.workspaceId === others)?.connectionRemovalPending).toBe(false);
    hold(true);
    await drain(t);
    expect(await pending()).toBe(true);
    hold(false);
    await drain(t);
    expect(await pending()).toBe(false);
  });
});

describe("a person whose object decides", () => {
  test("the removed app's token is refused afterwards, by the object and the control plane, and the other app keeps working", async () => {
    const { t, alice, shared, claude, other, sessionOf, gatewayReads } = await world();
    expect(await sessionOf(claude.token)).not.toBeNull();
    // An older token still opens through the control plane, so its copy has to end too.
    expect(await gatewayReads(claude.token)).not.toBeNull();

    // Only queued: never reported as done, and still listed.
    expect(await press(t, alice, claude.grantId)).toEqual({ revoked: false, pending: true });
    expect((await listed(t, alice, shared, claude.grantId))?.removal).toBe("removing");
    expect((await listed(t, alice, shared, other.grantId))?.removal).toBeUndefined();

    await drain(t);
    expect(await sessionOf(claude.token)).toBeNull();
    expect(await gatewayReads(claude.token)).toBeNull();
    expect(await sessionOf(other.token)).not.toBeNull();
    expect((await rowOf(t, claude.grantId))?.status).toBe("revoked");
    expect(await listed(t, alice, shared, claude.grantId)).toBeUndefined();
    expect(await jobs(t)).toEqual([]);
    expect((await audits(t)).map(({ actorUserId, details }) => ({ actorUserId, details }))).toEqual([{ actorUserId: alice, details: { onBehalfOfSelf: true } }]);

    // Once more on what is gone is a no-op.
    expect(await press(t, alice, claude.grantId)).toEqual({ revoked: false });
    expect(await jobs(t)).toEqual([]);
  });

  test("an object that refuses or does not answer leaves it listed as failing, and a later try ends it", async () => {
    const { t, alice, shared, claude, sessionOf, hold } = await world();
    await press(t, alice, claude.grantId);
    hold(true);
    await drain(t);
    expect((await rowOf(t, claude.grantId))?.status).toBe("active");
    expect((await listed(t, alice, shared, claude.grantId))?.removal).toBe("failing");
    const [job] = await jobs(t);
    expect(await pass(t, job!._id, answering(() => ({ error: "refused" })).open)).toBe("failed");
    expect((await rowOf(t, claude.grantId))?.status).toBe("active");
    hold(false);
    await drain(t);
    expect(await sessionOf(claude.token)).toBeNull();
    expect((await rowOf(t, claude.grantId))?.status).toBe("revoked");
  });

  test("Convex failing after the object took it is tried again, not lost and not reported done", async () => {
    const { t, alice, shared, claude } = await world();
    await press(t, alice, claude.grantId);
    const [job] = await jobs(t);
    const object = answering(() => ({ revoked: true }));
    const failing = await t.action(async (ctx) => {
      const broken = { ...ctx, runMutation: async () => { throw new Error("convex down"); } } as unknown as ActionCtx;
      return await runTakeAway(broken, job!._id, object.open);
    });
    expect(failing).toBe("failed");
    expect((await rowOf(t, claude.grantId))?.status).toBe("active");
    expect((await listed(t, alice, shared, claude.grantId))?.removal).toBe("removing");
    expect(await pass(t, job!._id, object.open)).toBe("done");
    expect(object.asked).toEqual([String(claude.grantId), String(claude.grantId)]);
    expect((await rowOf(t, claude.grantId))?.status).toBe("revoked");
  });

  test("pressing again keeps one removal and tries it now; the try it replaced does nothing", async () => {
    const { t, alice, claude } = await world();
    await press(t, alice, claude.grantId);
    await press(t, alice, claude.grantId);
    const [job, ...more] = await jobs(t);
    expect(more).toEqual([]);
    await t.run((ctx) => ctx.db.patch(job!._id, { attempt: 12 }));
    expect(await press(t, alice, claude.grantId)).toEqual({ revoked: false, pending: true });
    expect((await jobs(t)).map((row) => row.attempt)).toEqual([0]);
    await t.action(internal.functions.accessTakeAway.run, { id: job!._id, attempt: 12 });
    expect((await rowOf(t, claude.grantId))?.status).toBe("active");
    await t.action(internal.functions.accessTakeAway.run, { id: job!._id, attempt: 0 });
    expect((await rowOf(t, claude.grantId))?.status).toBe("revoked");
  });

  test("a connection its object does not hold: a new one is waited for, an old one is ended in Convex", async () => {
    const { t, alice, shared } = await world();
    const fresh = await connect(t, shared, alice, "fresh");
    const old = await connect(t, shared, alice, "old", Date.now() - HOUR);
    await press(t, alice, fresh.grantId);
    await press(t, alice, old.grantId);
    const missing = answering(() => ({ revoked: false }));
    for (const job of await jobs(t)) await pass(t, job._id, missing.open);
    expect((await rowOf(t, fresh.grantId))?.status).toBe("active");
    expect((await rowOf(t, old.grantId))?.status).toBe("revoked");
  });

  test("a removed Mac shows the same in Your Macs", async () => {
    const { t, alice, shared } = await world();
    const mac = await connect(t, shared, alice, "mac", Date.now() - HOUR, DESKTOP_SOFTWARE_ID);
    const macs = () => asUser(t, alice).query(api.functions.authorizations.listMyMachines, {});
    expect((await macs()).map((row) => row.removal)).toEqual([undefined]);
    await press(t, alice, mac.grantId);
    expect((await macs()).map((row) => row.removal)).toEqual(["removing"]);
    await drain(t);
    expect(await macs()).toEqual([]);
  });
});

describe("a try that fails or is lost, with nobody pressing again", () => {
  const MINUTE = 60_000;
  const booked = (t: TestConvex) => t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect())
      .filter((row) => row.state.kind === "pending" && row.name.includes("accessTakeAway"))
      .map((row) => ({ id: row._id, name: row.name.split(":").pop(), attempt: (row.args[0] as { attempt?: number }).attempt, inMs: row.scheduledTime - Date.now() })));
  /** Time passing, with whatever Convex has booked running when it is due. */
  async function wait(t: TestConvex, ms: number) {
    for (let left = ms; left > 0; left -= MINUTE / 2) {
      vi.advanceTimersByTime(Math.min(left, MINUTE / 2));
      await t.finishInProgressScheduledFunctions();
    }
  }
  async function pressed() {
    const made = await world();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    await press(made.t, made.alice, made.claude.grantId);
    const removal = async () => (await listed(made.t, made.alice, made.shared, made.claude.grantId))?.removal;
    const ended = async () => {
      expect((await rowOf(made.t, made.claude.grantId))?.status).toBe("revoked");
      expect(await made.sessionOf(made.claude.token)).toBeNull();
      expect(await jobs(made.t)).toEqual([]);
    };
    return { ...made, removal, ended };
  }

  test("a refusing object: the failed try books the next with its number, and that one ends it", async () => {
    const { t, hold, removal, ended } = await pressed();
    hold(true);
    await wait(t, 1000);
    expect(await removal()).toBe("failing");
    expect((await booked(t)).filter((row) => row.name === "run")).toMatchObject([{ attempt: 1 }]);
    hold(false);
    await wait(t, 2 * MINUTE);
    await ended();
  });

  test("the plan cannot be read once", async () => {
    faults.plan = 1;
    const { t, removal, ended } = await pressed();
    await wait(t, 1000);
    expect(faults.plan).toBe(0);
    expect(await removal()).toBe("failing");
    await wait(t, 2 * MINUTE);
    await ended();
  });

  test("the failed try cannot be counted once: the look back counts it, and it stops reading as under way", async () => {
    const { t, hold, removal, ended } = await pressed();
    hold(true);
    faults.count = 1;
    await wait(t, 1000);
    expect(faults.count).toBe(0);
    hold(false);
    expect((await booked(t)).filter((row) => row.name === "run")).toEqual([]);
    await wait(t, 2 * MINUTE);
    expect(await removal()).toBe("failing");
    await wait(t, 2 * MINUTE);
    await ended();
  });

  test("a booked run that never happens", async () => {
    const { t, removal, ended } = await pressed();
    for (const row of await booked(t)) if (row.name === "run") await t.run((ctx) => ctx.scheduler.cancel(row.id));
    await wait(t, MINUTE);
    expect(await removal()).toBe("removing");
    await wait(t, 1.5 * MINUTE);
    expect(await removal()).toBe("failing");
    await wait(t, 2 * MINUTE);
    await ended();
  });

  test("the look back at a try the entry has moved past does nothing", async () => {
    const { t } = await pressed();
    const [job] = await jobs(t);
    await t.run((ctx) => ctx.db.patch(job!._id, { attempt: 3 }));
    expect(await t.mutation(internal.functions.accessTakeAway.retried, { id: job!._id, attempt: 0 })).toBeNull();
    expect((await jobs(t)).map((row) => row.attempt)).toEqual([3]);
  });

  test("after the last try nothing more is booked, and it is named in the logs", async () => {
    const { t, removal } = await pressed();
    const [job] = await jobs(t);
    await t.run((ctx) => ctx.db.patch(job!._id, { attempt: 11 }));
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await t.mutation(internal.functions.accessTakeAway.retried, { id: job!._id, attempt: 11 })).toBe(12);
    expect(said.mock.calls.flat().join()).toContain("access_take_away_stuck");
    said.mockRestore();
    expect((await booked(t)).filter((row) => row.attempt !== 0)).toEqual([]);
    expect(await removal()).toBe("failing");
  });
});

describe("who may remove it", () => {
  test("the owner cannot list or revoke another person's app by id", async () => {
    const { t, owner, shared, claude, sessionOf } = await world();
    expect(await listed(t, owner, shared, claude.grantId)).toBeUndefined();
    expect(errorCode(await captureError(() => press(t, owner, claude.grantId)))).toBe("GRANT_NOT_FOUND");
    expect(await jobs(t)).toEqual([]);
    expect(await sessionOf(claude.token)).not.toBeNull();
    expect(await audits(t)).toEqual([]);
  });

  test("an editor and a stranger get the same not-found, and nothing is queued", async () => {
    const { t, shared, mallory, claude, sessionOf } = await world();
    const editor = await createUser(t, "removal-editor@example.com");
    await addMember(t, shared, editor, "editor");
    for (const userId of [editor, mallory]) expect(errorCode(await captureError(() => press(t, userId, claude.grantId)))).toBe("GRANT_NOT_FOUND");
    expect(await jobs(t)).toEqual([]);
    await drain(t);
    expect(await sessionOf(claude.token)).not.toBeNull();
  });
});

describe("a person Convex decides", () => {
  test.each([
    ["no record of where their access is read", null],
    ["their notes in an object and their access never set up to follow", {}],
    ["their access said to be Convex's", { personAccess: "convex" as const }],
  ])("%s: it ends in the same moment, with nothing queued", async (_state, homes) => {
    const { t, gatewayReads } = await world();
    const bob = await createUser(t, "removal-bob@example.com");
    const home = await createWorkspace(t, bob, "removal-bob");
    if (homes !== null) await t.run((ctx) => ctx.db.insert("workspaceObjectHomes", { workspaceId: home, home: "object", since: 0, ...homes }));
    const app = await connect(t, home, bob, "bob");
    expect(await gatewayReads(app.token)).not.toBeNull();
    expect(await press(t, bob, app.grantId)).toEqual({ revoked: true });
    expect(await gatewayReads(app.token)).toBeNull();
    expect(await jobs(t)).toEqual([]);
  });

  test("a texting connection of a switched person is Convex's to end", async () => {
    const { t, alice, claude } = await world();
    await t.run((ctx) => ctx.db.patch(claude.grantId, { clientId: "context_texts" }));
    expect(await press(t, alice, claude.grantId)).toEqual({ revoked: true });
    expect(await jobs(t)).toEqual([]);
  });
});
