import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import type { FirstDayConnection } from "../functions/lib/firstDayConnections";
import { newPhoneAccount } from "../functions/phoneSignIn";
import { createUser, createWorkspace, seedGrant, setupTest, type TestConvex } from "./fixtures.helpers";

/**
 * Accounts that connected an AI app within 24 hours (`functions/lib/firstDayConnections.ts`, SUPA-349), as the usage
 * export names them. Tests move the clock, because an account's and a grant's times are when their rows were made.
 *
 * Sabotage record (2026-12-24; each applied, the named test seen failing, reverted):
 * 1. The grants read back two days: "one just inside 24 hours ..." fails.
 * 2. Every client counted: "Tex, the app and a bot runner are not an AI connection ..." fails.
 * 3. Test accounts kept: "a test account is left out ..." fails.
 */

const START = Date.parse("2026-12-20T12:00:00Z");
const MINUTE = 60_000;
const DAY = 86_400_000;

let hashes = 0;
async function connect(t: TestConvex, workspaceId: Id<"workspaces">, userId: Id<"users">, clientId: string, at: number) {
  vi.setSystemTime(at);
  hashes += 1;
  return await seedGrant(t, workspaceId, userId, clientId, hashes.toString(16).padStart(64, "0"));
}

async function firstDay(t: TestConvex, now: number) {
  vi.setSystemTime(now);
  // `since` is now: an account's first day is exported however little else the run asked for.
  const out = await t.query(internal.functions.usagePeople.exportRows, { since: now, at: now });
  return new Map<string, FirstDayConnection>(out.firstDay.map((row: FirstDayConnection) => [row.userId, row]));
}

describe("a new account's first AI connection", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(START);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  test("one just inside 24 hours is named with its time, and one just outside is not", async () => {
    const t = setupTest();
    const inside = await createUser(t, "in@example.test");
    const outside = await createUser(t, "out@example.test");
    const a = await createWorkspace(t, inside, "inside", { kind: "personal" });
    const b = await createWorkspace(t, outside, "outside", { kind: "personal" });
    await connect(t, a, inside, "client-claude", START + DAY - MINUTE);
    await connect(t, a, inside, "client-chatgpt", START + DAY - MINUTE / 2);
    await connect(t, b, outside, "client-claude", START + DAY + MINUTE);
    const rows = await firstDay(t, START + 3 * DAY);
    expect(rows.get(inside)!.aiAt! - rows.get(inside)!.at).toBe(DAY - MINUTE);
    expect(rows.get(outside)).toBeDefined();
    expect(rows.get(outside)!.aiAt).toBeUndefined();
  });

  test("Tex, the app and a bot runner are not an AI connection, and a revoked one still is", async () => {
    const t = setupTest();
    const texter = await createUser(t, "tex-only@example.test");
    const left = await createUser(t, "left@example.test");
    const a = await createWorkspace(t, texter, "texter", { kind: "personal" });
    const b = await createWorkspace(t, left, "left", { kind: "personal" });
    for (const client of ["context_texts", "context_console", "context_dreams", "context_bot_runner_x"]) await connect(t, a, texter, client, START + MINUTE);
    const grant = await connect(t, b, left, "client-claude", START + 5 * MINUTE);
    await t.run(async (ctx) => await ctx.db.patch(grant, { status: "revoked" }));
    const rows = await firstDay(t, START + 2 * DAY);
    expect(rows.get(texter)!.aiAt).toBeUndefined();
    expect(rows.get(left)!.aiAt! - rows.get(left)!.at).toBe(5 * MINUTE);
  });

  test("a test account is left out, a staff account is there and named in staffPeople", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "staff@context.invalid");
    const t = setupTest();
    const staff = await createUser(t, "staff@context.invalid");
    const fake = await t.run(async (ctx) => await newPhoneAccount(ctx, "+12125550177"));
    vi.setSystemTime(START + DAY);
    const out = await t.query(internal.functions.usagePeople.exportRows, { since: START, at: START + DAY });
    expect(out.firstDay.map((row: FirstDayConnection) => row.userId)).toEqual([staff]);
    expect(out.testPeople).toEqual([fake]);
    expect(out.staffPeople).toContain(staff);
  });

  test("an account older than the export's month is not read, and a row says ids and times only", async () => {
    const t = setupTest();
    await createUser(t, "old@example.test");
    vi.setSystemTime(START + 32 * DAY);
    const recent = await createUser(t, "new@example.test");
    const w = await createWorkspace(t, recent, "newcomer", { kind: "personal" });
    await connect(t, w, recent, "client-claude", START + 32 * DAY + MINUTE);
    const rows = await firstDay(t, START + 32 * DAY + DAY);
    expect([...rows.keys()]).toEqual([recent]);
    expect(Object.keys(rows.get(recent)!).sort()).toEqual(["aiAt", "at", "userId"]);
  });
});
