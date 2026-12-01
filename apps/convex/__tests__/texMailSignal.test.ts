import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { asUser, createUser, createWorkspace, seedGoogleConnection, setupTest } from "./fixtures.helpers";

/**
 * NEW MAIL TELLS TEX, WHOSE CHECK-IN SCHEDULE MAY BRING THE NEXT LOOK FORWARD.
 *
 * The owner, 2026-10-19, chose "Yes, on new mail": an email that needs them
 * should not wait for the next slot. When the look comes, and the three texts
 * a day, are Tex's own schedule's (since 2026-12-01); this holds Context's
 * half, through the real Gmail pass record.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-12-01).
 *
 *   `recordGoogleForwardSyncPass` not calling `tellTexOfMail`
 *     → "a Gmail pass that wrote mail tells Tex" fails
 */

vi.setConfig({ testTimeout: 20_000 });

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550100";

type T = ReturnType<typeof setupTest>;

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: JSON.parse(await response.text()) as Record<string, unknown> };
}

/** A person with a linked phone, a check-in row (armed by their first text) and Gmail connected. */
async function withMail(t: T) {
  const userId = await createUser(t, "ada@example.invalid");
  const workspaceId = await createWorkspace(t, userId, "ada", { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone: PHONE });
  await agentPost(t, "/agent-texts/link", { phone: PHONE, code });
  expect((await agentPost(t, "/agent-texts/session", { phone: PHONE })).body.status).toBe("linked");
  const connectionId = await seedGoogleConnection(t, { workspaceId, boundBy: userId });
  return { userId, workspaceId, connectionId };
}

async function gmailPass(t: T, connectionId: Id<"googleConnections">, extra: Record<string, unknown> = {}) {
  await t.mutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
    connectionId,
    product: "gmail",
    status: "synced",
    historyId: "200",
    daysTouched: 1,
    bytesWritten: 100,
    ...extra,
  });
}

/** The mail signals queued for Tex's check-in schedule (`lib/texCheckIn.ts`), by person. */
async function mailSignals(t: ReturnType<typeof setupTest>): Promise<string[]> {
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs
    .filter((job) => job.name.includes("texCheckIns"))
    .map((job) => (job.args[0] as { signal: { signal: string; userId: string } }).signal)
    .filter((signal) => signal.signal === "mail")
    .map((signal) => signal.userId);
}

describe("a Gmail pass", () => {
  test("a Gmail pass that wrote mail tells Tex, whose check-in schedule may bring the next look forward", async () => {
    const t = setupTest();
    const { userId, connectionId } = await withMail(t);
    await gmailPass(t, connectionId);
    expect(await mailSignals(t)).toEqual([userId]);
  });

  test("a pass that read no mail, or only set its cursor, tells Tex nothing", async () => {
    const t = setupTest();
    const { connectionId } = await withMail(t);
    await gmailPass(t, connectionId, { daysTouched: 0 });
    await gmailPass(t, connectionId, { baseline: true });
    expect(await mailSignals(t)).toEqual([]);
  });

  test("someone who does not text Tex is left alone", async () => {
    const t = setupTest();
    const userId = await createUser(t, "bo@example.invalid");
    const workspaceId = await createWorkspace(t, userId, "bo", { kind: "personal" });
    const connectionId = await seedGoogleConnection(t, { workspaceId, boundBy: userId });
    await gmailPass(t, connectionId);
    expect(await mailSignals(t)).toEqual([]);
  });
});
