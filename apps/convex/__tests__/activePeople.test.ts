import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { insertTurn } from "../functions/lib/agentTurnMark";
import { ACTIVE_TURN_SCAN, ACTIVE_WRITER_CAP, activeRange, activeWriters, activeWritersQuery, writersOf } from "../functions/lib/adminFns/activePeople";
import { dayKey } from "../functions/lib/usage";
import { newPhoneAccount } from "../functions/phoneSignIn";
import { asUser, createUser, createWorkspace, seedGrant, setupTest, type TestConvex } from "./fixtures.helpers";

/**
 * ACTIVE PEOPLE (`lib/adminFns/activePeople.ts`, the staff console's Active people page; Sayo through Billy, 2026-12-08,
 * SUPA-188): who texted Tex themselves or saved a note in the app on each day of the window, marked staff or not, so
 * leaving staff out gives Active humans (non-staff). Every id, address and handle here is invented.
 *
 * Sabotage record (temporary local edits, each seen failing the named test, reverted, 2026-12-09):
 *   counting a group chat's turn as its sponsor's text       "a person's own texts and app saves" fails
 *   not marking staff (staff: false for everyone)            "staff are marked, test accounts left out" fails
 *   dropping the staff check from peopleActivity             "staff only" fails
 */

const DAY = 86_400_000;
const STAFF = "staff@context.invalid";

afterEach(() => vi.unstubAllEnvs());

function turn(workspaceId: Id<"workspaces">, grantId: Id<"oauthGrants">, at: number, kind: "one" | "group") {
  return { workspaceId, grantId, client: "texts" as const, kind, provider: "builtin", model: "fake-model", outcome: "answered" as const, at, ms: 1000, modelMs: 600, toolMs: 400, rounds: 1, inputTokens: 1, outputTokens: 1, trace: [{ kind: "model" as const, ok: true, ms: 600 }] };
}

async function texter(t: TestConvex, email: string, handle: string) {
  const user = await createUser(t, email);
  const own = await createWorkspace(t, user, handle, { kind: "personal" });
  const grant = await seedGrant(t, own, user, "context_texts", `hash-${handle}`);
  return { user, own, grant };
}

const active = (t: TestConvex, at: number, window: number, writers: { userId: string; day: string; at: number }[] = []) =>
  t.query(internal.functions.consolePeopleActivity.activityRows, { at, active: { window, writers } });

describe("active people", () => {
  test("a window is whole UTC days ending today, at most 30", () => {
    const now = Date.parse("2026-12-09T15:00:00Z");
    expect(activeRange(7, now)).toEqual({ from: "2026-12-03", to: "2026-12-09", days: 7 });
    expect(activeRange(1, now)).toEqual({ from: "2026-12-09", to: "2026-12-09", days: 1 });
    expect(activeRange(90, now)).toEqual({ from: "2026-11-10", to: "2026-12-09", days: 30 });
    expect(activeRange(0, now).days).toBe(1);
  });

  test("a person's own texts and app saves, each day once, inside the window", async () => {
    const t = setupTest();
    const ada = await texter(t, "ada@example.invalid", "ada");
    const bo = await texter(t, "bo@example.invalid", "bo");
    const now = Date.parse("2026-12-09T15:00:00Z");
    await t.run(async (ctx) => {
      await insertTurn(ctx, turn(ada.own, ada.grant, now - 1000, "one"));
      await insertTurn(ctx, turn(ada.own, ada.grant, now - 2000, "one"));
      await insertTurn(ctx, turn(ada.own, ada.grant, now - 2 * DAY, "one"));
      await insertTurn(ctx, turn(ada.own, ada.grant, now - 9 * DAY, "one"));
      // A group's turn runs on its sponsor's grant: it says nothing about who texted.
      await insertTurn(ctx, turn(bo.own, bo.grant, now - DAY, "group"));
    });
    const writers = [
      { userId: ada.user, day: dayKey(now - 3 * DAY), at: now - 3 * DAY },
      { userId: ada.user, day: dayKey(now - 2 * DAY), at: now - 2 * DAY },
      { userId: bo.user, day: dayKey(now - 8 * DAY), at: now - 8 * DAY },
      { userId: "not-an-id", day: dayKey(now), at: now },
    ];
    const rows = await active(t, now, 7, writers);
    expect(rows.people).toEqual([]);
    expect(rows.active?.people).toEqual([{ userId: ada.user, handle: "ada", lastAt: now - 1000, activeDays: 3, staff: false }]);
    expect(rows.active?.truncated).toBe(false);
    expect(rows.active?.wholeFrom).toBe(rows.active?.from);
  });

  test("staff are marked, test accounts left out, as the usage sheet does", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, STAFF);
    const t = setupTest();
    const staff = await texter(t, STAFF, "crew");
    const someone = await texter(t, "someone@example.invalid", "someone");
    const signup = await texter(t, "sam@example.invalid", "signupqzx");
    const test = await t.run(async (ctx) => await newPhoneAccount(ctx, "+12125550177"));
    const now = Date.parse("2026-12-09T15:00:00Z");
    const today = dayKey(now);
    const writers = [staff.user, someone.user, signup.user, test].map((userId) => ({ userId, day: today, at: now }));
    const rows = await active(t, now, 7, writers);
    const people = rows.active?.people ?? [];
    expect(people.map((p) => [p.handle, p.staff])).toEqual([
      ["crew", true],
      ["signupqzx", true],
      ["someone", false],
    ]);
    // Left out, the count is Active humans (non-staff): one.
    expect(people.filter((p) => !p.staff)).toHaveLength(1);
  });

  test("the app saves are read by account id from the app's own points only", () => {
    const sql = activeWritersQuery("context_calls", Date.parse("2026-12-03T00:00:00Z"));
    expect(sql).toContain("blob1 = 'person-note' AND blob3 = 'app'");
    expect(sql).toContain("toDateTime(1796256000)");
    expect(sql).toContain("max(timestamp) AS last");
    const last = "2026-12-08 01:10:07";
    expect(writersOf([{ user: "u1", day: "2026-12-08 00:00:00", last, n: 2 }, { user: "u2", day: "bad", last, n: 1 }, { user: "u3", day: "2026-12-08", last, n: 0 }, { user: "u4", day: "2026-12-08", n: 1 }])).toEqual([
      { userId: "u1", day: "2026-12-08", at: Date.parse("2026-12-08T01:10:07Z") },
    ]);
  });

  test("more app saves than the cap are cut to one past it before they are passed on", async () => {
    const data = Array.from({ length: 9_000 }, (_, i) => ({ user: `u_${i}`, day: "2026-12-08 00:00:00", last: "2026-12-08 01:10:07", n: 1 }));
    const env = { CLOUDFLARE_ANALYTICS_TOKEN: "fixture-token-not-real", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "0123456789abcdef0123456789abcdef" };
    const fetchImpl = (async () => new Response(JSON.stringify({ data }), { status: 200 })) as unknown as typeof fetch;
    expect(await activeWriters(env, "2026-12-03", fetchImpl)).toHaveLength(ACTIVE_WRITER_CAP + 1);
  });

  /** Past the cap it was the newest texts that were dropped, so whoever was on now read as gone. */
  test("a window with more texts than one read takes keeps the newest", async () => {
    const t = setupTest();
    const ada = await texter(t, "ada@example.invalid", "ada");
    const bo = await texter(t, "bo@example.invalid", "bo");
    const now = Date.parse("2026-12-09T15:00:00Z");
    await t.run(async (ctx) => {
      for (let n = 0; n < ACTIVE_TURN_SCAN + 5; n += 1) await insertTurn(ctx, turn(ada.own, ada.grant, now - 2 * DAY + n, "one"));
      await insertTurn(ctx, turn(bo.own, bo.grant, now - 1000, "one"));
    });
    const rows = await active(t, now, 7);
    expect(rows.active?.truncated).toBe(true);
    // The oldest day read is part read, so the days are whole from the one after it.
    expect(rows.active?.wholeFrom).toBe(dayKey(now - DAY));
    expect(rows.active?.people.find((p) => p.handle === "bo")?.lastAt).toBe(now - 1000);
  });

  test("staff only", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    await expect(asUser(t, ada).action(api.functions.consolePeopleActivity.peopleActivity, { window: 7 })).rejects.toThrow();
  });
});
