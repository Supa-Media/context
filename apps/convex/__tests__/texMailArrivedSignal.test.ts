import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { MAIL_ARRIVED_FLAG } from "@context/shared/src/texContract/mailArrived.cjs";
import { turnOnFlagFor } from "./featureFlags.helpers";
import { asUser, createUser, createWorkspace, seedGoogleConnection, setupTest } from "./fixtures.helpers";

/**
 * TEX LOOK-AHEAD: EACH NEW MESSAGE REACHES TEX AS TYPED FACTS (Steve Jobs's brief
 * `projects/backlog/tex-look-ahead/brief.md` in @supa; approved (Seyi, 2026-12-09)).
 *
 * Context's half, through the real pass record and the real pass job: with `tex.mail-arrived` on for the mailbox's
 * owner and a linked phone, the job asks the pass for arrivals and the record sends one `mailArrived` signal per
 * message carrying exactly the contract's fields; with the flag off, or for someone who does not text Tex, the job
 * asks for nothing and nothing is sent. Tex's half (`mailArrived`, `mailSkip`, `lookAhead`) is in Tex's repository.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-12-09).
 *
 *   `recordGoogleForwardSyncPass` not calling `signalMailArrived`  → "flag on … one mailArrived signal" fails
 *   `mailArrivedRecipient` skipping the flag check                 → "flag off" fails
 *   `googleForwardSyncJob` not asking for arrivals                 → "the pass job asks for arrivals" fails
 */

vi.setConfig({ testTimeout: 20_000 });

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550143";

type T = ReturnType<typeof setupTest>;

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: JSON.parse(await response.text()) as Record<string, unknown> };
}

async function world(t: T, { texting = true }: { texting?: boolean } = {}) {
  vi.stubEnv("AGENT_WORKER_SECRET", AGENT_SECRET);
  vi.stubEnv("MAIL_CONNECT_ENABLED", "true");
  const userId = await createUser(t, "ada-look@example.invalid");
  const workspaceId = await createWorkspace(t, userId, "ada-look", { kind: "personal" });
  if (texting) {
    const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone: PHONE });
    await agentPost(t, "/agent-texts/link", { phone: PHONE, code });
    expect((await agentPost(t, "/agent-texts/session", { phone: PHONE })).body.status).toBe("linked");
  }
  const connectionId = await seedGoogleConnection(t, { workspaceId, boundBy: userId });
  return { userId, workspaceId, connectionId };
}

const UNREAD = { messageId: "m1", threadId: "t1", internalDate: 1765292400000, read: false, fromSelf: false, startedByPerson: true, senderLastReplyAt: 1765000000000 };
const READ = { messageId: "m0", threadId: "t0", internalDate: 1765292300000, read: true, fromSelf: false, startedByPerson: null, senderLastReplyAt: null };

async function gmailPass(t: T, connectionId: Id<"googleConnections">, extra: Record<string, unknown> = {}) {
  await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
    connectionId,
    product: "gmail",
    status: "synced",
    historyId: "200",
    daysTouched: 1,
    bytesWritten: 100,
    arrived: [UNREAD, READ],
    ...extra,
  });
}

type Sent = { signal: string; userId: string; timeZone: string; mail?: Record<string, unknown> };

async function arrivedSignals(t: T): Promise<Sent[]> {
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs
    .filter((job) => job.name.includes("texCheckIns"))
    .map((job) => (job.args[0] as { signal: Sent }).signal)
    .filter((signal) => signal.signal === "mailArrived");
}

describe("Tex look-ahead's new-mail signal", () => {
  test("flag on, texting: one mailArrived signal per message, oldest first, exactly the contract's fields", async () => {
    const t = setupTest();
    const { userId, connectionId } = await world(t);
    await turnOnFlagFor(t, MAIL_ARRIVED_FLAG, userId);
    await gmailPass(t, connectionId);
    const sent = await arrivedSignals(t);
    expect(sent.map((signal) => signal.userId)).toEqual([userId, userId]);
    expect(sent.map((signal) => signal.mail)).toEqual([READ, UNREAD]);
    expect(Object.keys(sent[0]!).sort()).toEqual(["mail", "signal", "timeZone", "userId"]);
  });

  test("flag on: the pass job asks for arrivals", async () => {
    const t = setupTest();
    const { userId, workspaceId, connectionId } = await world(t);
    await turnOnFlagFor(t, MAIL_ARRIVED_FLAG, userId);
    const job = await t.query(internal.functions.googleSync.googleForwardSyncJob, { workspaceId, connectionId });
    expect(job).toMatchObject({ kind: "run", product: "gmail", mailArrived: true });
  });

  test("flag off: the job asks for nothing and nothing is sent", async () => {
    const t = setupTest();
    const { userId, workspaceId, connectionId } = await world(t);
    await t.run((ctx) => ctx.db.insert("featureFlags", { flagId: MAIL_ARRIVED_FLAG, mode: "off", updatedAt: 0, updatedBy: userId }));
    const job = await t.query(internal.functions.googleSync.googleForwardSyncJob, { workspaceId, connectionId });
    expect(job).not.toHaveProperty("mailArrived");
    await gmailPass(t, connectionId);
    expect(await arrivedSignals(t)).toEqual([]);
  });

  test("someone who does not text Tex gets nothing, flag or not", async () => {
    const t = setupTest();
    const { userId, connectionId } = await world(t, { texting: false });
    await turnOnFlagFor(t, MAIL_ARRIVED_FLAG, userId);
    await gmailPass(t, connectionId);
    expect(await arrivedSignals(t)).toEqual([]);
  });

  test("a baseline pass, and anything off the contract's shape, sends nothing", async () => {
    const t = setupTest();
    const { userId, connectionId } = await world(t);
    await turnOnFlagFor(t, MAIL_ARRIVED_FLAG, userId);
    await gmailPass(t, connectionId, { baseline: true });
    await gmailPass(t, connectionId, { arrived: [{ ...UNREAD, messageId: "../x" }] });
    expect(await arrivedSignals(t)).toEqual([]);
  });
});
