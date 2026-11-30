import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { EMAIL_PROOF_SEND_LIMIT, EMAIL_PROOF_SEND_WINDOW_MS, emailProofSendKey } from "../functions/lib/emailProof";
import { tryConsumeRateLimit } from "../functions/lib/rateLimit";
import { asUser, captureError, createUser, errorCode, setupTest, type TestConvex } from "./fixtures.helpers";

/**
 * A PERSON'S "CHECK IT'S YOU" CODES (Dev, 2026-11-28): an agent pressing Approve five times used
 * up somebody's hour of codes. Staff see how many went out this hour from the People panel and can
 * give the hour back; nobody else can do either, and each reset is in the staff trail.
 */

const STAFF = "staff@supa.media";

afterEach(() => vi.unstubAllEnvs());

async function world(t: TestConvex) {
  vi.stubEnv(ADMIN_EMAILS_ENV_VAR, STAFF);
  const staff = await createUser(t, STAFF);
  const kayla = await createUser(t, "kayla@home.example");
  return { staff, kayla };
}

/** Mail `n` codes' worth of the real limit: the same key, limit and window `startEmailProof` spends. */
const send = (t: TestConvex, userId: Id<"users">, n: number) =>
  t.run(async (ctx) => {
    const sent: boolean[] = [];
    for (let i = 0; i < n; i++) {
      sent.push(await tryConsumeRateLimit(ctx, { key: emailProofSendKey(userId), limit: EMAIL_PROOF_SEND_LIMIT, windowMs: EMAIL_PROOF_SEND_WINDOW_MS }));
    }
    return sent;
  });

const read = (t: TestConvex, by: Id<"users">, userId: Id<"users">) =>
  asUser(t, by).query(api.functions.admin.personCodeLimit, { userId });
const reset = (t: TestConvex, by: Id<"users">, userId: Id<"users">) =>
  asUser(t, by).mutation(api.functions.admin.resetPersonCodeLimit, { userId });

describe("a person's code limit", () => {
  test("shows none before any code went out", async () => {
    const t = setupTest();
    const { staff, kayla } = await world(t);
    expect(await read(t, staff, kayla)).toEqual({ sent: 0, limit: 5, resetsAt: null });
  });

  test("counts the hour's codes, and a reset lets the next one go out at once", async () => {
    const t = setupTest();
    const { staff, kayla } = await world(t);
    expect(await send(t, kayla, 6)).toEqual([true, true, true, true, true, false]);
    const used = await read(t, staff, kayla);
    expect(used.sent).toBe(5);
    expect(used.resetsAt).toBeGreaterThan(Date.now());

    expect(await reset(t, staff, kayla)).toEqual({ status: "reset" });
    expect(await read(t, staff, kayla)).toEqual({ sent: 0, limit: 5, resetsAt: null });
    expect(await send(t, kayla, 1)).toEqual([true]);

    const trail = await t.run((ctx) => ctx.db.query("adminAuditEvents").collect());
    expect(trail.filter((row) => row.action === "person.code_limit_reset")).toHaveLength(1);
  });

  test("resets only that person", async () => {
    const t = setupTest();
    const { staff, kayla } = await world(t);
    const other = await createUser(t, "other@home.example");
    await send(t, kayla, 5);
    await send(t, other, 5);
    await reset(t, staff, kayla);
    expect((await read(t, staff, other)).sent).toBe(5);
  });

  test("a reset with nothing sent changes nothing and leaves no trail", async () => {
    const t = setupTest();
    const { staff, kayla } = await world(t);
    expect(await reset(t, staff, kayla)).toEqual({ status: "nothing_sent" });
    expect(await t.run((ctx) => ctx.db.query("adminAuditEvents").collect())).toHaveLength(0);
  });

  test("nobody but staff can read or reset it, their own included", async () => {
    const t = setupTest();
    const { kayla } = await world(t);
    await send(t, kayla, 5);
    expect(errorCode(await captureError(() => read(t, kayla, kayla)))).toBeDefined();
    expect(errorCode(await captureError(() => reset(t, kayla, kayla)))).toBeDefined();
    const left = await t.run((ctx) =>
      ctx.db.query("rateLimits").withIndex("by_key", (q) => q.eq("key", emailProofSendKey(kayla))).unique(),
    );
    expect(left?.count).toBe(5);
  });
});
