import { describe, expect, test, vi } from "vitest";
import { sessionSaid } from "./tokenSession.helpers";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { DREAMS_CLIENT_ID, HEARTBEAT_CLIENT_ID } from "../functions/lib/texJobClients";
import { HOUSEKEEPING_CLIENT_ID } from "../functions/lib/texJobClients";
import { asUser, createUser, createWorkspace, setupTest } from "./fixtures.helpers";

/**
 * TEX'S OWN JOBS ON TEX'S OWN SCHEDULE: THE GRANT CONTEXT STILL HANDS OUT.
 *
 * Through the real `/agent-texts/jobs/*` routes. Tex decides when a job is
 * due; Context decides whether the person may be acted for, mints the job's
 * own short-lived grant on their personal workspace, audits it, and ends it.
 */
/*
 * ## Sabotage record (2026-11-30, run as temporary local edits and reverted)
 *
 *   `grantTexJobHandler` not asking `texJobWorkspace`
 *     → "a paused or unlinked person gets no grant" fails
 *   `TEX_JOBS.housekeeping.clientId` set to the dreams client
 *     → "each job's grant is its own client's, audited" fails
 *   `agentJobGrantHandler` skipping the secret (route not behind `agentWorkerRoute`)
 *     → "every route refuses a caller without the texting secret" fails
 *
 * ## Sabotage record (2026-12-05, run as temporary local edits and reverted)
 *
 *   `resolveGrantUserId` accepting any workspace kind (no `kind !== "personal"`)
 *   AND not asking that the owner's personal workspace is the id named
 *     → "a shared workspace id gets no grant, nothing minted" fails
 *   (either guard alone still refuses a shared workspace: 13 of 13 passed
 *   with only the kind check removed; the two are layered on purpose)
 */

vi.setConfig({ testTimeout: 20_000 });

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550100";

type T = ReturnType<typeof setupTest>;

async function agentPost(t: T, path: string, body: unknown, secret = AGENT_SECRET) {
  const response = await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

async function linked(t: T, slug = "ada", phone = PHONE) {
  const userId = await createUser(t, `${slug}@example.invalid`);
  const workspaceId = await createWorkspace(t, userId, slug, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  await agentPost(t, "/agent-texts/link", { phone, code });
  return { userId, workspaceId };
}

async function session(t: T, accessToken: string) {
  const response = await sessionSaid(t, { accessToken });
  return ((await response.json()) as { session: Record<string, unknown> | null }).session;
}

async function grantsFor(t: T, userId: Id<"users">) {
  return await t.run((ctx) =>
    ctx.db
      .query("oauthGrants")
      .filter((q) => q.eq(q.field("userId"), userId))
      .collect(),
  );
}

describe("granting a job", () => {
  test("each job's grant is its own client's, on the personal workspace, audited", async () => {
    const t = setupTest();
    const { userId, workspaceId } = await linked(t);
    const { status, body } = await agentPost(t, "/agent-texts/jobs/grant", { userId, job: "housekeeping" });
    expect(status).toBe(200);
    const grant = body.grant as { accessToken: string; workspaceId: string; timeZone: string; phones: string[] };
    expect(grant.workspaceId).toBe(workspaceId);
    expect(grant.phones).toEqual([PHONE]);
    expect(typeof grant.timeZone).toBe("string");
    expect(await session(t, grant.accessToken)).not.toBeNull();
    const grants = await grantsFor(t, userId);
    expect(grants.some((g) => g.clientId === HOUSEKEEPING_CLIENT_ID && g.status === "active")).toBe(true);
    expect(grants.some((g) => g.clientId === DREAMS_CLIENT_ID)).toBe(false);
    const audits = await t.run((ctx) => ctx.db.query("auditEvents").collect());
    expect(audits.some((a) => a.action === "housekeeping.run" && a.actorClientId === HOUSEKEEPING_CLIENT_ID)).toBe(true);
  });

  test("ending a job ends its grant", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    const { body } = await agentPost(t, "/agent-texts/jobs/grant", { userId, job: "dream" });
    const token = (body.grant as { accessToken: string }).accessToken;
    expect((await agentPost(t, "/agent-texts/jobs/end", { userId, job: "dream" })).body.status).toBe("ended");
    expect(await session(t, token)).toBeNull();
  });

  test("a paused or unlinked person gets no grant", async () => {
    const t = setupTest();
    const userId = await createUser(t, "bo@example.invalid");
    await createWorkspace(t, userId, "bo", { kind: "personal" });
    expect((await agentPost(t, "/agent-texts/jobs/grant", { userId, job: "dream" })).body).toEqual({ grant: null });
    expect((await agentPost(t, "/agent-texts/jobs/grant", { userId: "not-an-id", job: "dream" })).body).toEqual({ grant: null });
  });

  test("an unknown job is refused", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    expect((await agentPost(t, "/agent-texts/jobs/grant", { userId, job: "routine" })).status).toBe(400);
  });

  test("every route refuses a caller without the texting secret", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    for (const path of ["/agent-texts/jobs/grant", "/agent-texts/jobs/end", "/agent-texts/jobs/linked", "/agent-texts/jobs/person"]) {
      expect((await agentPost(t, path, { userId, job: "dream" }, "wrong-secret")).status).toBe(401);
    }
  });
});

/**
 * Two runs of one job for one person at once (a check-in and a new-mail look, or two deployments of Tex). The person
 * had one grant row, so a second run's token replaced the first's, and either run's end expired whichever token was
 * there: the other run's reads and saves were refused partway through (SB-105).
 */
describe("two runs of one job at once", () => {
  async function run(t: T, userId: Id<"users">) {
    const { body } = await agentPost(t, "/agent-texts/jobs/grant", { userId, job: "heartbeat" });
    return (body.grant as { accessToken: string }).accessToken;
  }
  const end = (t: T, userId: Id<"users">, accessToken?: string) =>
    agentPost(t, "/agent-texts/jobs/end", { userId, job: "heartbeat", ...(accessToken === undefined ? {} : { accessToken }) });

  test("a second run starting leaves the first one's access alone", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    const first = await run(t, userId);
    const second = await run(t, userId);
    expect(await session(t, first)).not.toBeNull();
    expect(await session(t, second)).not.toBeNull();
  });

  test("a run that ends, ends its own access and no other run's", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    const first = await run(t, userId);
    const second = await run(t, userId);
    expect((await end(t, userId, first)).body.status).toBe("ended");
    expect(await session(t, first)).toBeNull();
    expect(await session(t, second)).not.toBeNull();
    await end(t, userId, second);
    expect(await session(t, second)).toBeNull();
  });

  test("an end naming no run ends them all; one naming another person's run ends nothing", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    const other = await linked(t, "bo", "+15555550101");
    const first = await run(t, userId);
    const second = await run(t, userId);
    await end(t, other.userId, second);
    expect(await session(t, second)).not.toBeNull();
    await end(t, userId);
    expect(await session(t, first)).toBeNull();
    expect(await session(t, second)).toBeNull();
  });

  test("runs one after another keep using one grant row", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    for (let i = 0; i < 3; i += 1) await end(t, userId, await run(t, userId));
    expect((await grantsFor(t, userId)).filter((g) => g.clientId === HEARTBEAT_CLIENT_ID)).toHaveLength(1);
  });
});

describe("who has a linked phone", () => {
  test("lists linked people with their zones and nobody else, never a phone", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    await t.run((ctx) => ctx.db.insert("accountTimeZones", { userId, timeZone: "Europe/London", updatedAt: Date.now() }));
    await createUser(t, "cy@example.invalid");
    const { body } = await agentPost(t, "/agent-texts/jobs/linked", {});
    expect(body.people).toEqual([{ userId, timeZone: "Europe/London" }]);
    expect(body.cursor).toBeNull();
    expect(JSON.stringify(body)).not.toContain(PHONE);
  });

  test("says whose a phone is, and null for one nobody linked", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    expect((await agentPost(t, "/agent-texts/jobs/person", { phone: PHONE })).body.person).toMatchObject({ userId });
    expect((await agentPost(t, "/agent-texts/jobs/person", { phone: "+15555550199" })).body).toEqual({ person: null });
  });
});

describe("the check-in's grant", () => {
  test("a delivery of pings is audited apart from a look; any other kind is a look", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    expect((await agentPost(t, "/agent-texts/jobs/grant", { userId, job: "heartbeat", kind: "attention" })).status).toBe(200);
    expect((await agentPost(t, "/agent-texts/jobs/grant", { userId, job: "heartbeat", kind: "anything" })).status).toBe(200);
    const actions = (await t.run((ctx) => ctx.db.query("auditEvents").collect())).map((a) => a.action);
    expect(actions.filter((a) => a === "attention.run")).toHaveLength(1);
    expect(actions.filter((a) => a === "heartbeat.run")).toHaveLength(1);
  });

  test("a look's grant marks it running until its end; a delivery's does not", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    const state = () => t.run((ctx) => ctx.db.query("texCheckInState").withIndex("by_user", (q) => q.eq("userId", userId)).first());
    await agentPost(t, "/agent-texts/jobs/grant", { userId, job: "heartbeat", kind: "attention" });
    expect((await state())?.lookGrantedAt).toBeUndefined();
    await agentPost(t, "/agent-texts/jobs/grant", { userId, job: "heartbeat" });
    expect(typeof (await state())?.lookGrantedAt).toBe("number");
    expect((await agentPost(t, "/agent-texts/jobs/end", { userId, job: "heartbeat", texted: true })).body).toEqual({ status: "ended" });
    expect((await state())?.lookGrantedAt).toBeUndefined();
  });
});

describe("a personal workspace id names its owner", () => {
  test("grants on that workspace with the owner's own phones, a session of the owner's", async () => {
    const t = setupTest();
    const { userId, workspaceId } = await linked(t);
    const { status, body } = await agentPost(t, "/agent-texts/jobs/grant", { userId: workspaceId, job: "heartbeat" });
    expect(status).toBe(200);
    const grant = body.grant as { accessToken: string; workspaceId: string; phones: string[] } | null;
    expect(grant).not.toBeNull();
    expect(grant!.workspaceId).toBe(workspaceId);
    expect(grant!.phones).toEqual([PHONE]);
    const live = await session(t, grant!.accessToken);
    expect(live).not.toBeNull();
    expect(live!.actorUserId).toBe(userId);
    expect((await grantsFor(t, userId)).some((g) => g.status === "active")).toBe(true);
    expect((await agentPost(t, "/agent-texts/jobs/end", { userId: workspaceId, job: "heartbeat" })).body).toEqual({ status: "ended" });
    expect(await session(t, grant!.accessToken)).toBeNull();
  });

  test("a shared workspace id gets no grant, nothing minted", async () => {
    const t = setupTest();
    const { userId } = await linked(t);
    const shared = await createWorkspace(t, userId, "ada-team", { kind: "shared" });
    const before = (await grantsFor(t, userId)).length;
    expect((await agentPost(t, "/agent-texts/jobs/grant", { userId: shared, job: "dream" })).body).toEqual({ grant: null });
    expect((await agentPost(t, "/agent-texts/jobs/end", { userId: shared, job: "dream" })).body).toEqual({ status: "unknown" });
    expect((await grantsFor(t, userId)).length).toBe(before);
  });

  test("an unknown or malformed id gets the same null", async () => {
    const t = setupTest();
    const { workspaceId } = await linked(t);
    await t.run((ctx) => ctx.db.delete(workspaceId));
    for (const userId of [workspaceId, "not-an-id"]) {
      expect((await agentPost(t, "/agent-texts/jobs/grant", { userId, job: "dream" })).body).toEqual({ grant: null });
    }
  });

  test("a paused or unlinked person's personal workspace gets no grant", async () => {
    const t = setupTest();
    const userId = await createUser(t, "bo@example.invalid");
    const workspaceId = await createWorkspace(t, userId, "bo", { kind: "personal" });
    expect((await agentPost(t, "/agent-texts/jobs/grant", { userId: workspaceId, job: "dream" })).body).toEqual({ grant: null });
    expect(await grantsFor(t, userId)).toEqual([]);
  });
});
