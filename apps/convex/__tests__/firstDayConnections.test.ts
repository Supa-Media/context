import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { firstDayConnections, type FirstDayConnection } from "../functions/lib/firstDayConnections";
import { countCalls } from "../functions/lib/guestOwnChats";
import { DESKTOP_SOFTWARE_ID } from "../functions/lib/machineGrant";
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
 * 2026-12-25 (SUPA-347):
 * 4. Installs from before the software id not read by name: "our desktop app is not an AI connection ..." fails.
 * 5. The claim taken without its loopback bound: "an app that only borrows ..." fails.
 * 6. The desktop registrations read once per account: "telling the desktop app apart ..." fails.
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

/** Registers a client as the gateway does: a random id, and what the client says of itself. */
async function register(t: TestConvex, clientId: string, clientName: string, more: { softwareId?: string; redirectUris?: string[] } = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("oauthClients", { clientId, clientName, redirectUris: ["http://127.0.0.1/callback"], hashedClientSecret: null, createdAt: Date.now(), ...more });
  });
}
const AI_APP = { redirectUris: ["https://ai.example.invalid/callback"] };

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

  test("our desktop app is not an AI connection, by its software id or an older install's name", async () => {
    const t = setupTest();
    const only = await createUser(t, "desktop-only@example.test");
    const older = await createUser(t, "older-install@example.test");
    const both = await createUser(t, "both@example.test");
    const a = await createWorkspace(t, only, "only", { kind: "personal" });
    const b = await createWorkspace(t, older, "older", { kind: "personal" });
    const c = await createWorkspace(t, both, "both", { kind: "personal" });
    await register(t, "cid-new", "My computer", { softwareId: DESKTOP_SOFTWARE_ID });
    await register(t, "cid-old", "Context on a-laptop");
    await register(t, "cid-claude", "Claude", AI_APP);
    await connect(t, a, only, "cid-new", START + 3 * MINUTE);
    await connect(t, b, older, "cid-old", START + 4 * MINUTE);
    await connect(t, c, both, "cid-new", START + 5 * MINUTE);
    await connect(t, c, both, "cid-claude", START + 60 * MINUTE);
    const rows = await firstDay(t, START + 2 * DAY);
    expect(rows.get(only)!.aiAt).toBeUndefined();
    expect(rows.get(older)!.aiAt).toBeUndefined();
    expect(rows.get(both)!.aiAt! - rows.get(both)!.at).toBe(60 * MINUTE);
    // When the desktop app came first, so the run can tell a 1 it caused.
    expect(rows.get(only)!.desktopAt! - rows.get(only)!.at).toBe(3 * MINUTE);
    expect(rows.get(both)!.desktopAt! - rows.get(both)!.at).toBe(5 * MINUTE);
  });

  test("an app that only borrows the desktop app's name and id still counts, and an AI app that came first leaves no desktop time", async () => {
    const t = setupTest();
    const borrowed = await createUser(t, "borrowed@example.test");
    const aiFirst = await createUser(t, "ai-first@example.test");
    const a = await createWorkspace(t, borrowed, "borrowed", { kind: "personal" });
    const b = await createWorkspace(t, aiFirst, "aifirst", { kind: "personal" });
    await register(t, "cid-borrows", "Context on the web", { softwareId: DESKTOP_SOFTWARE_ID, ...AI_APP });
    await register(t, "cid-desktop", "Context on a-laptop", { softwareId: DESKTOP_SOFTWARE_ID });
    await connect(t, a, borrowed, "cid-borrows", START + 2 * MINUTE);
    await connect(t, b, aiFirst, "cid-unregistered", START + 6 * MINUTE);
    await connect(t, b, aiFirst, "cid-desktop", START + 7 * MINUTE);
    const rows = await firstDay(t, START + 2 * DAY);
    expect(rows.get(borrowed)!.aiAt! - rows.get(borrowed)!.at).toBe(2 * MINUTE);
    expect(rows.get(aiFirst)!.aiAt! - rows.get(aiFirst)!.at).toBe(6 * MINUTE);
    expect(rows.get(aiFirst)!.desktopAt).toBeUndefined();
  });

  test("telling the desktop app apart costs no database call per account", async () => {
    const t = setupTest();
    const calls = async () =>
      await t.run(async (ctx) => {
        const counted = countCalls(ctx as unknown as QueryCtx);
        await firstDayConnections(counted.ctx, Date.now(), () => false);
        return counted.made();
      });
    const before = await calls();
    for (const n of [1, 2, 3]) {
      vi.setSystemTime(START);
      const user = await createUser(t, `many${n}@example.test`);
      const w = await createWorkspace(t, user, `many${n}`, { kind: "personal" });
      await register(t, `cid-desktop-${n}`, `Context on laptop-${n}`, { softwareId: DESKTOP_SOFTWARE_ID });
      await register(t, `cid-ai-${n}`, "Claude", AI_APP);
      await connect(t, w, user, `cid-desktop-${n}`, START + MINUTE);
      await connect(t, w, user, `cid-ai-${n}`, START + 2 * MINUTE);
    }
    // One each: the read of the account's own first-day grants, which was there before.
    expect((await calls()) - before).toBe(3);
  });
});
