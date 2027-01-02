import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { insertTurn } from "../functions/lib/agentTurnMark";
import { activityDays, joinActivity, personNotes, personNotesQuery } from "../functions/lib/adminFns/peopleActivity";
import { dayKey } from "../functions/lib/usage";
import { asUser, createUser, createWorkspace, seedGrant, setupTest } from "./fixtures.helpers";

/**
 * WHO USES CONTEXT THE MOST (`functions/consolePeopleActivity.ts`, `lib/adminFns/peopleActivity.ts`): each account's
 * last 30 days for the staff console's People page. Counts only; every id, address and token here is invented.
 *
 * Sabotage record (temporary local edits, reverted, 2026-11-28):
 *   counting a group chat's turn as its sponsor's text           "texts are a person's own 1:1 texts" fails
 *   crediting a shared workspace's calls to its creator          "texts are a person's own 1:1 texts" fails
 *   a 1 MB cap on Cloudflare's answer (live 2027-01-01: 1.4 MB)   "a month as large as the query's own row limit" fails
 *   dropping the staff check from peopleActivity                 "staff only" fails
 */

const DAY = 86_400_000;
const ENV = { CLOUDFLARE_ANALYTICS_TOKEN: "fixture-token-not-real", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "0123456789abcdef0123456789abcdef" };

afterEach(() => {
  delete process.env[ADMIN_EMAILS_ENV_VAR];
});

function turn(workspaceId: Id<"workspaces">, grantId: Id<"oauthGrants">, at: number, kind: "one" | "group" | "routine") {
  return { workspaceId, grantId, client: "texts" as const, kind, provider: "builtin", model: "fake-model", outcome: "answered" as const, at, ms: 1000, modelMs: 600, toolMs: 400, rounds: 1, inputTokens: 1, outputTokens: 1, trace: [{ kind: "model" as const, ok: true, ms: 600 }] };
}

describe("a person's last 30 days", () => {
  test("texts are only what the person sent (no heartbeat, routine, group or unmarked turn), calls and active days their personal workspace's", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const own = await createWorkspace(t, ada, "ada", { kind: "personal" });
    const team = await createWorkspace(t, ada, "crew-ada", { kind: "shared" });
    const grant = await seedGrant(t, own, ada, "context_texts", "hash-ada");
    const now = Date.now();
    await t.run(async (ctx) => {
      await insertTurn(ctx, turn(own, grant, now - 3000, "one"));
      await insertTurn(ctx, turn(own, grant, now - 2 * DAY, "one"));
      await insertTurn(ctx, turn(own, grant, now - 1000, "group"));
      await insertTurn(ctx, turn(own, grant, now - 900, "routine"));
      await insertTurn(ctx, { ...turn(own, grant, now - 800, "one"), kind: undefined });
      await insertTurn(ctx, turn(own, grant, now - 40 * DAY, "one"));
      await ctx.db.insert("usageDaily", { day: dayKey(now - 5 * DAY), metric: "mcp.tool_call", workspaceId: own, count: 12, updatedAt: now });
      await ctx.db.insert("usageDaily", { day: dayKey(now), metric: "mcp.tool_call", workspaceId: team, count: 99, updatedAt: now });
      await ctx.db.insert("usageActiveDaily", { day: dayKey(now - 9 * DAY), workspaceId: own, surface: "app", at: now });
      await ctx.db.insert("usageActiveDaily", { day: dayKey(now - 7 * DAY), workspaceId: team, surface: "app", at: now });
    });
    const rows = await t.query(internal.functions.consolePeopleActivity.activityRows, { at: now });
    const out = joinActivity(rows, [], now);
    expect(out.people).toHaveLength(1);
    const a = out.people[0];
    expect(a.userId).toBe(ada);
    expect({ texts: a.texts, calls: a.calls, activeDays: a.activeDays }).toEqual({ texts: 2, calls: 12, activeDays: 4 });
    expect(a.daily).toHaveLength(30);
    expect(a.daily[29]).toBe(1);
    expect(out.truncated).toBe(false);
  });

  test("AI client calls split over shard rows are summed per person and day", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const own = await createWorkspace(t, ada, "ada", { kind: "personal" });
    const now = Date.now();
    await t.run(async (ctx) => {
      const day = dayKey(now - DAY);
      // A row from before the split (shard 0, no field) beside two shard rows of the same day.
      await ctx.db.insert("usageDaily", { day, metric: "mcp.tool_call", workspaceId: own, count: 5, updatedAt: now });
      await ctx.db.insert("usageDaily", { day, metric: "mcp.tool_call", workspaceId: own, shard: 3, count: 4, updatedAt: now });
      await ctx.db.insert("usageDaily", { day, metric: "mcp.tool_call", workspaceId: own, shard: 7, count: 2, updatedAt: now });
    });
    // Since 2027-01-02 the counts come from Analytics Engine, by workspace; a shared workspace's and a gone one's are nobody's.
    const team = await createWorkspace(t, ada, "crew", { kind: "shared" });
    const counted = [
      { workspaceId: own, days: [{ day: dayKey(now), calls: 16 }, { day: dayKey(now - 3 * DAY), calls: 0 }] },
      { workspaceId: team, days: [{ day: dayKey(now), calls: 500 }] },
      { workspaceId: "not-an-id", days: [{ day: dayKey(now), calls: 500 }] },
    ];
    const rows = await t.query(internal.functions.consolePeopleActivity.activityRows, { at: now, counted });
    const days = rows.people.find((p) => p.userId === ada)?.days ?? [];
    expect(days.find((d) => d.day === dayKey(now - DAY))?.calls).toBe(11);
    expect(days.find((d) => d.day === dayKey(now))?.calls).toBe(16);
    expect(joinActivity(rows, [], now).people).toHaveLength(1);
    // A day with a count that is no tool call is an active day all the same.
    expect(joinActivity(rows, [], now).people[0]).toMatchObject({ calls: 27, activeDays: 3 });
    expect(rows.truncated).toBe(false);
  });

  test("notes and tokens come from the gateway's points by account id, split app and AI, and a failure is said", async () => {
    const now = Date.UTC(2026, 10, 28, 18);
    const days = activityDays(now);
    expect(days).toHaveLength(30);
    expect(days[29]).toBe("2026-11-28");
    const rows = { people: [{ userId: "u_ada" as Id<"users">, days: [{ day: "2026-11-28", texts: 3, calls: 0, active: true }] }], truncated: false };
    const at = (d: string) => `${d} 00:00:00`;
    const notes = [
      { user: "u_ada", kind: "person-note", what: "created", by: "app", day: at("2026-11-28"), n: "2" },
      { user: "u_ada", kind: "person-note", what: "created", by: "ai", day: at("2026-11-28"), n: 1 },
      { user: "u_ada", kind: "person-note", what: "edited", by: "app", day: at("2026-11-27"), n: 5 },
      { user: "u_ada", kind: "person-read", what: "note", by: "ai", day: at("2026-11-26"), n: 9 },
      { user: "u_ada", kind: "person-read", what: "note", by: "app", day: at("2026-11-26"), n: 4 },
      { user: "u_ada", kind: "person-tokens", what: "in", by: "ai", day: at("2026-11-26"), n: 1200 },
      { user: "u_ada", kind: "person-tokens", what: "out", by: "ai", day: at("2026-11-26"), n: 5400 },
      { user: "u_bo", kind: "person-note", what: "created", by: "app", day: at("2026-11-01"), n: 1 },
      { user: "u_bo", kind: "person-note", what: "created", by: "app", day: at("2026-09-01"), n: 7 },
      { user: "u_bo", kind: "person-note", what: "deleted", by: "app", day: at("2026-11-02"), n: 4 },
      { user: "u_bo", kind: "person-note", what: "created", by: "robot", day: at("2026-11-03"), n: 4 },
    ];
    const out = joinActivity(rows, notes, now);
    const ada = out.people.find((p) => p.userId === "u_ada")!;
    expect(ada).toMatchObject({ texts: 3, activeDays: 3, created: { app: 2, ai: 1 }, edited: { app: 5, ai: 0 }, read: { app: 4, ai: 9 }, tokensIn: 1200, tokensOut: 5400 });
    expect(ada.daily.slice(-3)).toEqual([0, 5, 6]);
    const bo = out.people.find((p) => p.userId === "u_bo")!;
    expect({ created: bo.created, activeDays: bo.activeDays }).toEqual({ created: { app: 1, ai: 0 }, activeDays: 1 });
    expect(out.notesError).toBeNull();
    expect(joinActivity(rows, "Cloudflare answered 500", now).notesError).toBe("Cloudflare answered 500");
  });

  test("the notes query is fixed text and a number, staging reads its twin, and no token means not configured", async () => {
    const now = Date.UTC(2026, 10, 28, 18);
    const asked: string[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      asked.push(String(init.body));
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await personNotes(ENV, now, fetchImpl)).toEqual([]);
    expect(await personNotes({ ...ENV, APP_ENV: "staging" }, now, fetchImpl)).toEqual([]);
    expect(asked[0]).toBe(personNotesQuery("context_calls", Date.UTC(2026, 9, 30)));
    expect(asked[0]).toContain("blob1 IN ('person-note', 'person-read', 'person-tokens')");
    expect(asked[1]).toContain("FROM context_calls_staging ");
    expect(await personNotes({}, now, fetchImpl)).toBe("Analytics is not configured");
  });

  test("a month as large as the query's own row limit is read, not refused as too large", async () => {
    const row = (i: number) => ({ user: `u_${String(i).padStart(30, "0")}`, kind: "person-tokens", what: "created", by: "app", day: "2026-11-26 00:00:00", n: 123456 });
    const body = JSON.stringify({ data: Array.from({ length: 50_000 }, (_, i) => row(i)) }, null, "\t");
    expect(body.length).toBeGreaterThan(8_000_000);
    const fetchImpl = (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
    expect(await personNotes(ENV, Date.UTC(2026, 10, 28, 18), fetchImpl)).toHaveLength(50_000);
  });

  test("workspace counts refused, the notes that did come back still show, and the page says so", async () => {
    const t = setupTest();
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "staff@example.invalid");
    vi.stubEnv("CLOUDFLARE_ANALYTICS_TOKEN", "t");
    vi.stubEnv("CLOUDFLARE_ANALYTICS_ACCOUNT_ID", "0".repeat(32));
    const staff = await createUser(t, "staff@example.invalid");
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) =>
      String(init.body).includes("person-note")
        ? new Response(JSON.stringify({ data: [{ user: staff, kind: "person-note", what: "created", by: "app", day: `${dayKey(Date.now())} 00:00:00`, n: 3 }] }))
        : new Response("no", { status: 403 }));
    const out = await asUser(t, staff).action(api.functions.consolePeopleActivity.peopleActivity, {});
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    expect(out.people[0].created.app).toBe(3);
    expect(out.notesError).toMatch(/could not be read/);
  });

  test("staff only", async () => {
    const t = setupTest();
    process.env[ADMIN_EMAILS_ENV_VAR] = "staff@example.invalid";
    const ada = await createUser(t, "ada@example.invalid");
    await expect(asUser(t, ada).action(api.functions.consolePeopleActivity.peopleActivity, {})).rejects.toThrow();
  });
});
