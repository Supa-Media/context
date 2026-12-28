import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { growthTotalsOf, type GrowthSignup } from "../functions/lib/adminFns/growthTotals";
import { insertTurn } from "../functions/lib/agentTurnMark";
import { dayKey } from "../functions/lib/usage";
import { asUser, createUser, createWorkspace, seedGrant, setupTest } from "./fixtures.helpers";

/**
 * The Growth page's counts (`lib/adminFns/growthTotals.ts`, SUPA-364). Every account here is made up.
 */

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-24T15:00:00Z"); // A Thursday.
const KEPT = "2026-11-25";
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const person = (id: string, day: string, channel?: GrowthSignup["channel"]): GrowthSignup => ({ id, day: at(day), channel });
const activeDays = (of: Record<string, string[]>) => new Map(Object.entries(of).map(([id, days]) => [id, new Set(days)]));

afterEach(() => vi.unstubAllEnvs());

describe("the headline week", () => {
  test("is the last 7 full days, beside the 7 before, and today is in neither", () => {
    const { week } = growthTotalsOf(NOW, [person("a", "2026-12-24"), person("b", "2026-12-23"), person("c", "2026-12-17"), person("d", "2026-12-16"), person("e", "2026-12-10"), person("f", "2026-12-09")], new Map(), KEPT);
    expect(week).toMatchObject({ from: "2026-12-17", to: "2026-12-23", people: 2, before: 2 });
  });

  test("active on the first day is the sign-up day or the day after, never the third", () => {
    const people = [person("same", "2026-12-18"), person("next", "2026-12-18"), person("third", "2026-12-18"), person("never", "2026-12-18")];
    const { week } = growthTotalsOf(NOW, people, activeDays({ same: ["2026-12-18"], next: ["2026-12-19"], third: ["2026-12-20"] }), KEPT);
    expect(week.firstDay).toMatchObject({ count: 2, of: 4 });
  });

  test("the first-day figure's 7 days end a day earlier, on both sides, so nobody in it still has a day to go", () => {
    // Everyone was active the day after signing up, except yesterday's, whose day after is today.
    const joined = ["2026-12-23", "2026-12-22", "2026-12-16", "2026-12-15", "2026-12-09", "2026-12-08"];
    const people = joined.map((day) => person(day, day));
    const active = activeDays(Object.fromEntries(joined.slice(1).map((day) => [day, [dayKey(at(day) + DAY)]])));
    const { week } = growthTotalsOf(NOW, people, active, KEPT);
    expect(week).toMatchObject({ from: "2026-12-17", to: "2026-12-23", people: 2 });
    expect(week.firstDay).toEqual({ from: "2026-12-16", to: "2026-12-22", count: 2, of: 2 });
    expect(week.firstDayBefore).toEqual({ from: "2026-12-09", to: "2026-12-15", count: 2, of: 2 });
  });

  test("came back needs another active day in the 7 before, which may be before the week", () => {
    const { week } = growthTotalsOf(NOW, [], activeDays({
      twice: ["2026-12-18", "2026-12-20"],
      once: ["2026-12-19"],
      across: ["2026-12-10", "2026-12-17"],
      tooFar: ["2026-12-09", "2026-12-17"],
      gone: ["2026-12-15", "2026-12-16"],
    }), KEPT);
    expect(week.cameBack).toEqual({ count: 2, of: 4 });
  });

  test("a comparison is given only as far back as days are kept", () => {
    const from = (kept: string) => growthTotalsOf(NOW, [], new Map(), kept).week;
    expect(from("2026-12-03").cameBackBefore).toEqual({ count: 0, of: 0 });
    expect(from("2026-12-04").cameBackBefore).toBeNull();
    expect(from("2026-12-09").firstDayBefore).toMatchObject({ count: 0, of: 0 });
    expect(from("2026-12-10").firstDayBefore).toBeNull();
  });
});

describe("weeks", () => {
  test("are 8 finished ones, Monday to Sunday, and the table is the newest 4 of the same", () => {
    const totals = growthTotalsOf(NOW, [person("a", "2026-12-14"), person("b", "2026-12-20"), person("c", "2026-12-21"), person("d", "2026-10-26"), person("e", "2026-10-25")], new Map(), KEPT);
    expect(totals.weeks).toHaveLength(8);
    expect(totals.weeks[0]).toEqual({ from: "2026-10-26", to: "2026-11-01", people: 1 });
    expect(totals.weeks[7]).toEqual({ from: "2026-12-14", to: "2026-12-20", people: 2 });
    expect(totals.stay.map((w) => [w.from, w.people])).toEqual(totals.weeks.slice(-4).reverse().map((w) => [w.from, w.people]));
  });

  test("a week that ended yesterday counts on Monday, and its first day is too early until Tuesday", () => {
    const monday = growthTotalsOf(at("2026-12-21"), [], new Map(), KEPT).stay[0]!;
    expect([monday.from, monday.firstDay]).toEqual(["2026-12-14", { is: "early" }]);
    expect(growthTotalsOf(at("2026-12-22"), [], new Map(), KEPT).stay[0]!.firstDay).toEqual({ is: "under" });
  });

  test("the second week is days 8 to 14, too early until they are over, and a first day no longer kept says so", () => {
    const people: GrowthSignup[] = [];
    const active: Record<string, string[]> = {};
    for (let n = 0; n < 5; n += 1) {
      people.push(person(`in${n}`, "2026-11-30"), person(`out${n}`, "2026-11-30"));
      active[`in${n}`] = [n % 2 ? "2026-12-08" : "2026-12-14"];
      active[`out${n}`] = [n % 2 ? "2026-12-07" : "2026-12-15"];
    }
    const { stay } = growthTotalsOf(NOW, people, activeDays(active), KEPT);
    expect(stay.map((w) => [w.from, w.firstDay.is, w.secondWeek.is])).toEqual([
      ["2026-12-14", "under", "early"],
      ["2026-12-07", "under", "early"],
      ["2026-11-30", "under", "count"],
      ["2026-11-23", "gone", "under"],
    ]);
    expect(stay[2]!.secondWeek).toEqual({ is: "count", count: 5 });
  });

  test("a count under 5 never leaves the server, not even as a number", () => {
    const people = [1, 2, 3, 4].map((n) => person(`p${n}`, "2026-12-15"));
    const { stay } = growthTotalsOf(NOW, people, activeDays(Object.fromEntries(people.map((p) => [p.id, ["2026-12-15"]]))), KEPT);
    expect(stay[0]!.firstDay).toEqual({ is: "under" });
  });
});

describe("where they come from", () => {
  test("every channel lands in a group, and one with none is said, so the groups add up", () => {
    const channels = ["tex", "direct", "other", "agent", "invite", "invitation", "referral", "guest_pass", "search", "ai", "social", undefined] as const;
    const { sources } = growthTotalsOf(NOW, channels.map((c, n) => person(`p${n}`, "2026-12-10", c)), new Map(), KEPT);
    expect(sources).toEqual({ from: "2026-11-28", to: "2026-12-23", people: 12, tex: 1, direct: 1, other: 2, invited: 4, found: 3, unknown: 1 });
  });

  test("starts on Nov 28 until 30 days exist, then covers the last 30 full days", () => {
    const from = (day: string) => growthTotalsOf(at(day), [], new Map(), KEPT).sources.from;
    expect([from("2026-12-28"), from("2026-12-29"), from("2027-01-10")]).toEqual(["2026-11-28", "2026-11-29", "2026-12-11"]);
  });
});

test("with the app's saves unread, activity says so and is never a low number", () => {
  const { week, stay } = growthTotalsOf(NOW, [person("a", "2026-12-18")], null, KEPT);
  expect([week.people, week.firstDay, week.cameBack]).toEqual([1, null, null]);
  expect(stay[0]!.firstDay).toEqual({ is: "unread" });
});

describe("the read", () => {
  test("counts real people only, joins texts, saves and channels, and names nobody", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "staff@context.invalid");
    const t = setupTest();
    const now = Date.now();
    const yesterday = now - DAY;
    const made: Record<string, Id<"users">> = {};
    for (const [name, email] of Object.entries({ staff: "staff@context.invalid", tagged: "staff+one@context.invalid", archived: "old@example.invalid", ada: "ada@example.invalid", bo: "bo@example.invalid" })) made[name] = await createUser(t, email);
    const own = await createWorkspace(t, made.ada!, "ada", { kind: "personal" });
    const grant = await seedGrant(t, own, made.ada!, "context_texts", "hash-ada");
    await t.run(async (ctx) => {
      await ctx.db.insert("archivedAccounts", { userId: made.archived!, archivedBy: made.staff!, archivedAt: now });
      await ctx.db.insert("signupChannels", { userId: made.ada!, channel: "tex", at: now });
      await insertTurn(ctx, { workspaceId: own, grantId: grant, client: "texts", kind: "one", provider: "builtin", model: "fake", outcome: "answered", at: now, ms: 1, modelMs: 1, toolMs: 0, rounds: 1, inputTokens: 1, outputTokens: 1, trace: [] });
    });
    // Accounts here were made today, so tomorrow is when they count.
    const tomorrow = now + DAY;
    const writers = [
      { userId: made.bo as string, day: dayKey(now), at: now },
      { userId: made.bo as string, day: dayKey(yesterday), at: yesterday },
      { userId: made.staff as string, day: dayKey(now), at: now },
      { userId: made.archived as string, day: dayKey(now), at: now },
      { userId: "not-an-id", day: dayKey(now), at: now },
    ];
    const answer = await t.query(internal.functions.consolePeopleActivity.activityRows, { at: tomorrow, totals: { writers } });
    expect(answer.people).toEqual([]);
    expect(answer.totals!.week).toMatchObject({ people: 2, firstDay: { count: 0, of: 0 }, cameBack: { count: 1, of: 2 } });
    // Their first day is over a day later, and only then are they in that figure.
    const after = await t.query(internal.functions.consolePeopleActivity.activityRows, { at: tomorrow + DAY, totals: { writers } });
    expect(after.totals!.week.firstDay).toMatchObject({ count: 2, of: 2 });
    expect(answer.totals!.sources).toMatchObject({ people: 2, tex: 1, unknown: 1 });
    const said = JSON.stringify(answer);
    for (const id of [...Object.values(made), "ada", "bo@"]) expect(said).not.toContain(id);
  });

  test("staff only: a customer, and a staff address with a +tag, are refused", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "staff@context.invalid");
    const t = setupTest();
    for (const email of ["ada@example.invalid", "staff+one@context.invalid"]) {
      const user = await createUser(t, email);
      await expect(asUser(t, user).action(api.functions.consolePeopleActivity.peopleActivity, { totals: true })).rejects.toThrow();
    }
  });

  test("where Analytics is not set up, the action gives sign-ups and no activity", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "staff@context.invalid");
    vi.stubEnv("CLOUDFLARE_ANALYTICS_TOKEN", "");
    const t = setupTest();
    const staff = await createUser(t, "staff@context.invalid");
    const answer = await asUser(t, staff).action(api.functions.consolePeopleActivity.peopleActivity, { totals: true });
    expect(answer.notesError).toBe("Analytics is not configured");
    expect(answer.totals!.week.firstDay).toBeNull();
    expect(answer.totals!.weeks).toHaveLength(8);
  });
});
