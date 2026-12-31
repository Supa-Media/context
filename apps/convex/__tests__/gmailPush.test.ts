import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { MAIL_IN_NOTES_FLAG } from "../functions/lib/googleSync/mailCopy";
import { encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { turnOnFlagFor } from "./featureFlags.helpers";
import { enableMailSync } from "./googleSyncLoop/fixtures.helpers";
import { mailboxKeyOf } from "../functions/lib/gatewayRoutes/gmailPush";
import { STALL_MS, isStalled } from "../functions/lib/gmailPush/stalled";
import { markPushPending } from "../functions/lib/googlePush/pending";
import {
  asUser,
  createUser,
  createWorkspace,
  gatewayPost,
  seedGoogleConnection,
  setupTest,
  type TestConvex,
} from "./fixtures.helpers";

/**
 * GMAIL PUSH, THE CONTROL PLANE'S HALF.
 *
 * The gateway's timer and its Pub/Sub door reach three routes here, behind the
 * gateway's secret only. What each may do, and what must stay out of reach:
 *
 *  - `mailboxes` lists only flagged people's connected Gmail, keyed by hash, with no token and no address;
 *  - `landed` pulls a flagged owner's check-in forward, as a Gmail pass that
 *    wrote mail would, and does nothing for anyone else or for a mailbox
 *    whose address does not match its connection;
 *  - `renew` mints the mailbox's token inside Convex and asks Gmail to watch it,
 *    to a topic of the right shape, and answers with no token.
 *
 * Sabotage record (to run): dropping `pushMailboxFor`'s flag check fails
 * "landed for an unflagged person changes nothing"; dropping the topic shape
 * check fails "a topic that is not a Pub/Sub topic is refused before Gmail is
 * asked"; returning the token from `renew` fails "no token comes back".
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550100";
const HOUR = 60 * 60 * 1000;
const TOPIC = "projects/example-project/topics/google-sync-push";
const ACCESS_TOKEN = "ya29.example-access-token-not-real";
// Daytime in every zone these fixtures use: no quiet hour pushes the look to 8 am.
const DAYTIME = Date.UTC(2026, 10, 28, 17, 0);

const realFetch = globalThis.fetch;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(DAYTIME);
  enableMailSync();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type T = TestConvex;

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: JSON.parse(await response.text()) as Record<string, unknown> };
}

/** A personal workspace whose owner has Tex linked (a check-in row exists) and Gmail connected. */
async function person(t: T, email: string, slug: string) {
  const userId = await createUser(t, email);
  const workspaceId = await createWorkspace(t, userId, slug, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone: PHONE });
  await agentPost(t, "/agent-texts/link", { phone: PHONE, code });
  await agentPost(t, "/agent-texts/session", { phone: PHONE });
  const connectionId = await seedGoogleConnection(t, { workspaceId, boundBy: userId, address: email });
  return { userId, workspaceId, connectionId, address: email };
}

/** The mail signals queued for Tex's check-in schedule (`lib/texCheckIn.ts`), by person. */
async function mailSignals(t: T): Promise<string[]> {
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs
    .filter((job) => job.name.includes("texCheckIns"))
    .map((job) => (job.args[0] as { signal: { signal: string; userId: string } }).signal)
    .filter((signal) => signal.signal === "mail")
    .map((signal) => signal.userId);
}

/** A Gmail pass due far in the future, last run long ago: the seed has neither, so the test sets both. */
async function setNextGmailPass(t: T, connectionId: Id<"googleConnections">, at: number) {
  await t.run((ctx) => ctx.db.patch(connectionId, { nextSyncAt: at, lastSyncAt: DAYTIME - 2 * HOUR }));
}

async function gmailRowOf(t: T, connectionId: Id<"googleConnections">) {
  const row = await t.run((ctx) => ctx.db.get(connectionId));
  if (row === null) throw new Error("no connection row");
  return row;
}

/** Gmail's answer for a watch: the expiry, and what was asked. Any other Gmail call is recorded and refused. */
function stubGmail(watchStatus = 200) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("https://gmail.googleapis.com/")) return await realFetch(input, init);
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (watchStatus !== 200) return new Response("{}", { status: watchStatus });
    return new Response(JSON.stringify({ historyId: "200", expiration: String(DAYTIME + 7 * 24 * HOUR) }), {
      headers: { "content-type": "application/json" },
    });
  });
  return calls;
}

/** A connection whose access token is cached, so the mint needs no Google sign-in. */
async function withCachedToken(t: T, connectionId: Id<"googleConnections">, workspaceId: Id<"workspaces">) {
  const encryptedAccessToken = await encryptSecret(ACCESS_TOKEN, requireKeyset(), { workspaceId });
  await t.run((ctx) =>
    ctx.db.patch(connectionId, { encryptedAccessToken, accessTokenExpiresAt: DAYTIME + HOUR }),
  );
}

async function gateway(t: T, path: string, body: unknown, secret?: string | null) {
  const response = await gatewayPost(t, `/gateway/gmail-push/${path}`, body, secret === undefined ? {} : { secret });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("the gateway secret opens every Gmail push route", () => {
  test.each(["mailboxes", "landed", "renew"])("%s without the secret is refused", async (path) => {
    const t = setupTest();
    const response = await gateway(t, path, { connectionId: "x", address: "x@example.invalid", topic: TOPIC }, null);
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });

  test("a wrong secret is refused the same way", async () => {
    const t = setupTest();
    const response = await gateway(t, "landed", { connectionId: "x", address: "x@example.invalid" }, "not-the-secret");
    expect(response.status).toBe(401);
  });
});

describe("mailboxes", () => {
  test("lists only flagged people's connected Gmail, and no token", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await person(t, "bob@example.invalid", "bob");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    const response = await gateway(t, "mailboxes", {});
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ mailboxes: [{ connectionId: ada.connectionId, mailboxKey: await mailboxKeyOf("ada@example.invalid") }] });
    expect(JSON.stringify(response.body)).not.toContain("@");
  });

  test("nobody is listed while the flag names nobody", async () => {
    const t = setupTest();
    await person(t, "ada@example.invalid", "ada");
    expect(await gateway(t, "mailboxes", {})).toEqual({ status: 200, body: { mailboxes: [] } });
  });
});

describe("landed", () => {
  test("flag off: not_flagged, and Tex is not told", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    const response = await gateway(t, "landed", { connectionId: ada.connectionId, address: ada.address });
    expect(response.body).toEqual({ status: "not_flagged" });
    expect(await mailSignals(t)).toEqual([]);
  });

  test("flag on: signalled, and Tex's check-in schedule is told of the mail, as a Gmail pass that wrote mail would", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    const response = await gateway(t, "landed", { connectionId: ada.connectionId, address: "Ada@Example.invalid " });
    expect(response.body).toEqual({ status: "signalled" });
    expect(await mailSignals(t)).toEqual([ada.userId]);
  });

  test("an address that is not the connection's is unknown, and nothing moves", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    const response = await gateway(t, "landed", { connectionId: ada.connectionId, address: "someone@example.invalid" });
    expect(response.body).toEqual({ status: "unknown" });
    expect(await mailSignals(t)).toEqual([]);
  });

  test("a connection that does not exist is unknown", async () => {
    const t = setupTest();
    expect((await gateway(t, "landed", { connectionId: "not-a-connection", address: "x@example.invalid" })).body).toEqual({
      status: "unknown",
    });
  });

  test("a missing or oversize field is unknown without a lookup", async () => {
    const t = setupTest();
    expect((await gateway(t, "landed", { connectionId: "x" })).body).toEqual({ status: "unknown" });
    const long = "a".repeat(321);
    expect((await gateway(t, "landed", { connectionId: long, address: "x@example.invalid" })).body).toEqual({ status: "unknown" });
  });

  test("a person who does not text Tex is no_checkin and tells Tex nothing", async () => {
    const t = setupTest();
    const userId = await createUser(t, "ada@example.invalid");
    const workspaceId = await createWorkspace(t, userId, "ada", { kind: "personal" });
    const connectionId = await seedGoogleConnection(t, { workspaceId, boundBy: userId, address: "ada@example.invalid" });
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, userId);
    expect((await gateway(t, "landed", { connectionId, address: "ada@example.invalid" })).body).toEqual({ status: "no_checkin" });
    expect(await mailSignals(t)).toEqual([]);
  });

  test("flag on: marks push.pending.gmail and brings the mailbox's next pass forward", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    const farOff = DAYTIME + 6 * HOUR;
    await setNextGmailPass(t, ada.connectionId, farOff);
    const response = await gateway(t, "landed", { connectionId: ada.connectionId, address: ada.address });
    expect(response.body).toEqual({ status: "signalled" });
    const row = await gmailRowOf(t, ada.connectionId);
    expect(typeof row.push?.pending?.gmail).toBe("number");
    expect(row.nextSyncAt).toBeLessThan(farOff);
    expect(row.nextSyncAt).toBeLessThanOrEqual(Date.now() + 30_000);
  });

  test("flag off: the mailbox is not marked pending and its next pass does not move", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    const farOff = DAYTIME + 6 * HOUR;
    await setNextGmailPass(t, ada.connectionId, farOff);
    expect((await gateway(t, "landed", { connectionId: ada.connectionId, address: ada.address })).body).toEqual({
      status: "not_flagged",
    });
    const row = await gmailRowOf(t, ada.connectionId);
    expect(row.push?.pending?.gmail).toBeUndefined();
    expect(row.nextSyncAt).toBe(farOff);
  });
});

describe("markPushPending says what it did", () => {
  async function outcome(t: T, connectionId: Id<"googleConnections">, now = DAYTIME) {
    return await t.run(async (ctx) => {
      const row = await ctx.db.get(connectionId);
      if (row === null) throw new Error("connection vanished");
      return await markPushPending(ctx, row, "gmail", now);
    });
  }

  test("marked, then already, then backingOff for a failing mailbox, then skipped for one needing reconnect", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    expect(await outcome(t, ada.connectionId)).toBe("marked");
    // The mark is set and no pass has claimed it: nothing is written.
    expect(await outcome(t, ada.connectionId)).toBe("already");
    // A failing mailbox takes the mark but keeps its backoff.
    await t.run((ctx) => ctx.db.patch(ada.connectionId, { push: { pending: {} }, syncFailures: 2 }));
    const backoff = (await gmailRowOf(t, ada.connectionId)).nextSyncAt;
    expect(await outcome(t, ada.connectionId)).toBe("backingOff");
    expect((await gmailRowOf(t, ada.connectionId)).nextSyncAt).toBe(backoff);
    // Google has refused the grant: nothing is written at all.
    await t.run((ctx) => ctx.db.patch(ada.connectionId, { push: { pending: {} }, health: "reconnect_required" }));
    expect(await outcome(t, ada.connectionId)).toBe("skipped");
    expect((await gmailRowOf(t, ada.connectionId)).push?.pending?.gmail).toBeUndefined();
  });
});

describe("markFlaggedDueNow counts real writes", () => {
  test("counts a mailbox it marked, a failing one it left on its backoff, and one already marked, as different things", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    const bob = await person(t, "bob@example.invalid", "bob");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, bob.userId);
    await t.run((ctx) => ctx.db.patch(bob.connectionId, { syncFailures: 1 }));
    expect(await t.mutation(internal.functions.gmailPush.markFlaggedDueNow, {})).toEqual({
      marked: 1,
      backingOff: 1,
      already: 0,
      skipped: 0,
    });
    // Both are marked now and unclaimed: a second run writes nothing.
    expect(await t.mutation(internal.functions.gmailPush.markFlaggedDueNow, {})).toEqual({
      marked: 0,
      backingOff: 0,
      already: 2,
      skipped: 0,
    });
  });

  test("a skipped copy pass keeps the mark, so a later run finds it already marked and does not pull its pass forward", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    // A push marked the mailbox; the copy pass that claimed it then skipped.
    expect((await t.mutation(internal.functions.gmailPush.markFlaggedDueNow, {})).marked).toBe(1);
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId: ada.connectionId,
      product: "gmail",
      status: "skipped",
      errorCode: "GOOGLE_AI_ACCESS_NEEDED",
    });
    const before = (await gmailRowOf(t, ada.connectionId)).nextSyncAt;
    expect(await t.mutation(internal.functions.gmailPush.markFlaggedDueNow, {})).toEqual({
      marked: 0,
      backingOff: 0,
      already: 1,
      skipped: 0,
    });
    expect((await gmailRowOf(t, ada.connectionId)).nextSyncAt).toBe(before);
  });
});

describe("markFlaggedDueNow", () => {
  test("marks every flagged mailbox's Gmail pending and due now, and leaves an unflagged one alone", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    const bob = await person(t, "bob@example.invalid", "bob");
    const ahead = DAYTIME + 6 * HOUR;
    await setNextGmailPass(t, ada.connectionId, ahead);
    await setNextGmailPass(t, bob.connectionId, ahead);
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    expect(await t.mutation(internal.functions.gmailPush.markFlaggedDueNow, {})).toEqual({
      marked: 1,
      backingOff: 0,
      already: 0,
      skipped: 0,
    });
    const adaRow = await gmailRowOf(t, ada.connectionId);
    expect(adaRow.push?.pending?.gmail).toBe(DAYTIME);
    expect(adaRow.nextSyncAt).toBe(DAYTIME);
    const bobRow = await gmailRowOf(t, bob.connectionId);
    expect(bobRow.push?.pending?.gmail).toBeUndefined();
    expect(bobRow.nextSyncAt).toBe(ahead);
  });
});

describe("stalled", () => {
  /** A pending Gmail mark from `markedAgo` ago, and a pass last started and finished `passAgo` ago. */
  async function pushedAndPassed(t: T, connectionId: Id<"googleConnections">, markedAgo: number, passAgo: number) {
    await t.run((ctx) =>
      ctx.db.patch(connectionId, {
        push: { pending: { gmail: DAYTIME - markedAgo }, lastPushAt: DAYTIME - markedAgo },
        syncStartedAt: undefined,
        lastSyncAt: DAYTIME - passAgo,
      }),
    );
  }

  test("a flagged mailbox with a push unserved for 2 hours and no pass since is stalled; an unflagged one is not counted", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    const bob = await person(t, "bob@example.invalid", "bob");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    await pushedAndPassed(t, ada.connectionId, 3 * HOUR, 5 * HOUR);
    await pushedAndPassed(t, bob.connectionId, 3 * HOUR, 5 * HOUR);
    expect(await t.query(internal.functions.gmailPush.stalled, {})).toEqual({
      flagged: 1,
      stalled: 1,
      reasons: { NO_REASON_RECORDED: 1 },
      dayNotes: {},
    });
  });

  test("a pass in the last 2 hours, or a push newer than 2 hours, is not stalled", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    await pushedAndPassed(t, ada.connectionId, 3 * HOUR, HOUR);
    expect(await t.query(internal.functions.gmailPush.stalled, {})).toEqual({ flagged: 1, stalled: 0, reasons: {}, dayNotes: {} });
    await pushedAndPassed(t, ada.connectionId, HOUR, 5 * HOUR);
    expect(await t.query(internal.functions.gmailPush.stalled, {})).toEqual({ flagged: 1, stalled: 0, reasons: {}, dayNotes: {} });
  });

  test("a mailbox whose copy pass keeps skipping is stalled, and the alert names the skip reason", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    // A push three hours ago and no pass since. The copy pass then skips for a
    // reason a person must clear (AI consent), which keeps the mark.
    await pushedAndPassed(t, ada.connectionId, 3 * HOUR, 5 * HOUR);
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId: ada.connectionId,
      product: "gmail",
      status: "skipped",
      errorCode: "GOOGLE_AI_ACCESS_NEEDED",
    });
    expect((await gmailRowOf(t, ada.connectionId)).push?.pending?.gmail).toBe(DAYTIME - 3 * HOUR);
    expect(await t.query(internal.functions.gmailPush.stalled, {})).toEqual({
      flagged: 1,
      stalled: 1,
      reasons: { GOOGLE_AI_ACCESS_NEEDED: 1 },
      dayNotes: {},
    });
  });

  test("a reason recorded before the mark landed is not reported as the stall's reason", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    await pushedAndPassed(t, ada.connectionId, 3 * HOUR, 5 * HOUR);
    await t.run((ctx) =>
      ctx.db.patch(ada.connectionId, {
        lastSyncFailureAt: DAYTIME - 4 * HOUR,
        lastSyncFailureCode: "GOOGLE_UNAVAILABLE",
      }),
    );
    expect(await t.query(internal.functions.gmailPush.stalled, {})).toEqual({
      flagged: 1,
      stalled: 1,
      reasons: { NO_REASON_RECORDED: 1 },
      dayNotes: {},
    });
  });

  test("a pass that succeeds but leaves a named day empty is named by the alert for 2 hours, and a quiet pass does not hide it", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    const pass = (days: Array<{ date: string; messageCount: number; path: string | null; flat: boolean; named: boolean }>, repairedDays?: string[]) =>
      t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
        connectionId: ada.connectionId,
        product: "gmail",
        status: "synced",
        daysTouched: days.length,
        bytesWritten: 0,
        days,
        ...(repairedDays === undefined ? {} : { repairedDays }),
      });
    await pass([{ date: "2026-11-28", messageCount: 0, path: null, flat: false, named: true }]);
    const row = await gmailRowOf(t, ada.connectionId);
    // Not a failure: the row stays healthy and records no failure code.
    expect(row.health).toBe("active");
    expect(row.lastSyncFailureCode).toBeUndefined();
    expect(row.gmail?.lastPassNote).toEqual({ code: "GMAIL_DAY_EMPTY", at: DAYTIME, days: 1 });
    // The next pass finds no new mail and rebuilds only a quiet reconcile day: the empty day is still missing.
    vi.setSystemTime(DAYTIME + HOUR);
    await pass([{ date: "2026-11-28", messageCount: 0, path: null, flat: false, named: false }]);
    expect(await t.query(internal.functions.gmailPush.stalled, {})).toEqual({
      flagged: 1,
      stalled: 0,
      reasons: {},
      dayNotes: { GMAIL_DAY_EMPTY: 1 },
    });
    // A flat day replaces it; a repair day filed flat does not count.
    await pass([
      { date: "2026-11-29", messageCount: 2, path: "inbox/gmail/2026-11-29.md", flat: true, named: true },
      { date: "2026-09-01", messageCount: 1, path: "inbox/gmail/2026-09-01.md", flat: true, named: false },
    ], ["2026-09-01"]);
    expect((await gmailRowOf(t, ada.connectionId)).gmail?.lastPassNote).toEqual({ code: "GMAIL_DAY_FLAT", at: DAYTIME + HOUR, days: 1 });
    // Out of the window: no longer named.
    vi.setSystemTime(DAYTIME + 3 * HOUR + 1);
    expect((await t.query(internal.functions.gmailPush.stalled, {})).dayNotes).toEqual({});
  });

  test("a day's attachments held back by the byte budget are named as GMAIL_DAY_BYTE_CAP, with each day's Gmail query and count", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    const query = "(in:inbox OR in:sent) -in:spam -in:trash after:1795910400 before:1795996800";
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId: ada.connectionId,
      product: "gmail",
      status: "synced",
      daysTouched: 1,
      bytesWritten: 900,
      days: [{ date: "2026-11-29", messageCount: 3, path: "inbox/gmail/2026/11/2026-11-29.md", flat: false, named: true, query, attachmentsCapped: 2 }],
    });
    const row = await gmailRowOf(t, ada.connectionId);
    // Not a failure: the note was written, and the row stays healthy.
    expect(row.health).toBe("active");
    expect(row.lastSyncFailureCode).toBeUndefined();
    expect(row.gmail?.lastPassNote).toEqual({ code: "GMAIL_DAY_BYTE_CAP", at: DAYTIME, days: 1, detail: [{ query, messageCount: 3 }] });
    expect((await t.query(internal.functions.gmailPush.stalled, {})).dayNotes).toEqual({ GMAIL_DAY_BYTE_CAP: 1 });
    // An empty named day outranks it, and carries its own query.
    vi.setSystemTime(DAYTIME + HOUR);
    await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId: ada.connectionId,
      product: "gmail",
      status: "synced",
      daysTouched: 1,
      bytesWritten: 0,
      days: [{ date: "2026-11-29", messageCount: 0, path: null, flat: false, named: true, query, attachmentsCapped: 1 }],
    });
    expect((await gmailRowOf(t, ada.connectionId)).gmail?.lastPassNote).toEqual({
      code: "GMAIL_DAY_EMPTY",
      at: DAYTIME + HOUR,
      days: 1,
      detail: [{ query, messageCount: 0 }],
    });
  });

  test("isStalled: no mark is never stalled, and a pass still running counts as a pass", () => {
    const now = DAYTIME;
    expect(isStalled({ push: undefined, syncStartedAt: undefined, lastSyncAt: undefined }, now)).toBe(false);
    const old = { push: { pending: { gmail: now - STALL_MS } }, lastSyncAt: now - 2 * STALL_MS };
    expect(isStalled({ ...old, syncStartedAt: undefined }, now)).toBe(true);
    expect(isStalled({ ...old, syncStartedAt: now - 60_000 }, now)).toBe(false);
  });
});

describe("renew", () => {
  test("a topic that is not a Pub/Sub topic is refused before Gmail is asked", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    const calls = stubGmail();
    const response = await gateway(t, "renew", { connectionId: ada.connectionId, topic: "https://example.invalid/hook" });
    expect(response.body).toEqual({ ok: false, why: "bad_topic" });
    expect(calls).toEqual([]);
  });

  test("a mailbox that is not flagged is not_eligible and Gmail is not asked", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    const calls = stubGmail();
    expect((await gateway(t, "renew", { connectionId: ada.connectionId, topic: TOPIC })).body).toEqual({
      ok: false,
      why: "not_eligible",
    });
    expect(calls).toEqual([]);
  });

  test("happy path: Gmail is asked to watch the inbox, and the answer carries no token", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    await withCachedToken(t, ada.connectionId, ada.workspaceId);
    const calls = stubGmail();
    const response = await gateway(t, "renew", { connectionId: ada.connectionId, topic: TOPIC });
    expect(response.body).toEqual({ ok: true, expiresAt: DAYTIME + 7 * 24 * HOUR });
    expect(JSON.stringify(response.body)).not.toContain(ACCESS_TOKEN);
    expect(calls).toEqual([
      {
        url: "https://gmail.googleapis.com/gmail/v1/users/me/watch",
        method: "POST",
        body: { topicName: TOPIC, labelIds: ["INBOX"], labelFilterBehavior: "INCLUDE" },
      },
    ]);
  });

  test("Gmail refusing the watch is answered with its status, as a fixed code", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, ada.userId);
    await withCachedToken(t, ada.connectionId, ada.workspaceId);
    stubGmail(403);
    expect((await gateway(t, "renew", { connectionId: ada.connectionId, topic: TOPIC })).body).toEqual({
      ok: false,
      why: "gmail_403",
    });
  });

  test("a missing field is bad_request", async () => {
    const t = setupTest();
    expect((await gateway(t, "renew", { connectionId: "x" })).body).toEqual({ ok: false, why: "bad_request" });
  });
});

describe("Cloudflare wakes only the pushed Gmail account", () => {
  const wakes = async (t: T) => (await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect()))
    .filter(job => job.name.includes("mailCopy:startFlagged"))
    .map(job => ({ due: job.scheduledTime, args: job.args[0] }));

  test("a burst queues one mailbox, and recovery cannot claim the same pass", async () => {
    const t = setupTest();
    const ada = await person(t, "ada@example.invalid", "ada");
    const bob = await person(t, "bob@example.invalid", "bob");
    for (const p of [ada, bob]) await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, p.userId);
    const { connectionId, address } = ada;
    await setNextGmailPass(t, connectionId, DAYTIME + HOUR);
    for (let i = 0; i < 2; i++) await gateway(t, "landed", { connectionId, address });
    const args = { pushed: { connectionId, markedAt: DAYTIME } };
    expect(await wakes(t)).toEqual([{ due: DAYTIME + 30_000, args }]);
    vi.setSystemTime(DAYTIME + 30_000);
    expect(await t.mutation(internal.functions.mailCopy.startFlagged, args)).toEqual({ started: 1 });
    expect((await gmailRowOf(t, bob.connectionId)).syncStartedAt).toBeUndefined();
    expect(await t.mutation(internal.functions.mailCopy.startFlagged, args)).toEqual({ started: 0 });
    // Bob has no pushes. A broad recovery pass must still find him.
    expect(await t.mutation(internal.functions.mailCopy.startFlagged, {})).toEqual({ started: 1 });
    expect((await gmailRowOf(t, bob.connectionId)).syncStartedAt).toBeDefined();
  });

  test("an unflagged or backing-off mailbox queues nothing", async () => {
    const t = setupTest();
    const { userId, connectionId, address } = await person(t, "ada@example.invalid", "ada");
    await gateway(t, "landed", { connectionId, address });
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, userId);
    await t.run(ctx => ctx.db.patch(connectionId, { syncFailures: 2, nextSyncAt: DAYTIME + HOUR }));
    await gateway(t, "landed", { connectionId, address });
    expect(await wakes(t)).toEqual([]);
    expect((await gmailRowOf(t, connectionId)).nextSyncAt).toBe(DAYTIME + HOUR);
  });

  test("a stale wake and a wake after opt-out start no pass", async () => {
    const t = setupTest();
    const { userId, connectionId, address } = await person(t, "ada@example.invalid", "ada");
    await turnOnFlagFor(t, MAIL_IN_NOTES_FLAG, userId);
    await gateway(t, "landed", { connectionId, address });
    vi.setSystemTime(DAYTIME + 30_000);
    const wake = (markedAt: number) => t.mutation(internal.functions.mailCopy.startFlagged, { pushed: { connectionId, markedAt } });
    expect(await wake(DAYTIME - 1)).toEqual({ started: 0 });
    await t.run(async ctx => {
      const flag = await ctx.db.query("featureFlagPeople")
        .withIndex("by_flag", q => q.eq("flagId", MAIL_IN_NOTES_FLAG)).first();
      await ctx.db.delete(flag!._id);
    });
    expect(await wake(DAYTIME)).toEqual({ started: 0 });
    expect((await gmailRowOf(t, connectionId)).syncStartedAt).toBeUndefined();
  });
});
