import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { insertTurn } from "../functions/lib/agentTurnMark";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { guestOwnChatStretch, guestOwnChatWeeks, MAX_USAGE_ROWS, type GuestWeek } from "../functions/lib/guestOwnChats";
import { recordGroupUsage } from "../functions/lib/textGroupUsage";
import type { UsageExport } from "../functions/usagePeople";
import { createUser, createWorkspace, gatewayPost, seedGrant, setupTest, type TestConvex } from "./fixtures.helpers";

/**
 * Group-chat guests who start their own chat (`functions/lib/guestOwnChats.ts`, SUPA-348). Every person is made up;
 * their numbers are written with a 555 exchange no carrier assigns, outside the 555-01XX range the count leaves out.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `hidden` answering the count itself: "a count under 5 is null, zero included" fails.
 * 2. The window one day longer: "the last day to text is the 7th after the first tag" fails.
 * 3. `isOwnText` taking any kind: "a group turn is not a text of their own" fails.
 * 4. No staff check, or no fictional-number check: "staff and fictional numbers are left out" fails.
 * 5. A later tag taking the first one's place: "the 7 days run from the first tag ..." fails.
 * 6. The simulator's chats kept: "a simulator's chat is left out ..." fails.
 * 7. `exportRows` counting without being asked: "the export carries the count only when asked" fails.
 * 8. The rows' limit kept for each chat, not shared: "the rows read are limited across all the chats ..." fails.
 * 9. No stop on the calls made: "1,000 chats of 4 guests stay inside the calls ..." fails (5,001 calls, not cut).
 * 10. `exportRows` not passing on its own calls: "the export passes on what its other lists spent ..." fails.
 *
 * And of the total over three weeks:
 * 11. A later day taking the first one's place: "a guest is counted once ..." and "a guest back in the third week ..." fail.
 * 12. Answered from day 27, or until day 31: "there is a total on day 28 and 29 only" fails.
 * 13. No end to the days read: "a guest from the fourth week ..." fails.
 * 14. A cut total answered: "a total cut by any limit is not answered ..." fails.
 * 15. No staff check: "left out of the total ..." fails.
 * 16. The total answered as counted: "4 read the same as none, and 5 as 5" fails.
 * 17. The weeks' rows not taken off its limit: "it reads on what the weeks left ..." fails.
 */

const DAY = 86_400_000;
/** A Monday, and a "now" just over three weeks on, so it is the oldest week answered and is final. */
const MONDAY = Date.parse("2026-11-30T00:00:00Z");
const NOW = MONDAY + 22 * DAY + 3_600_000;
const phoneOf = (n: number) => `+1212555${String(2000 + n)}`;

const newChat = (t: TestConvex, key: string): Promise<Id<"textGroups">> =>
  t.run(async (ctx) => await ctx.db.insert("textGroups", { groupKey: key, lastSeenAt: Date.now() + 365 * DAY } as never));

const tags = (t: TestConvex, chat: Id<"textGroups">, phones: string[], day: number) =>
  t.run(async (ctx) => {
    for (const phone of phones) await recordGroupUsage(ctx, chat, `phone:${phone}`, 100, MONDAY + day * DAY + 5_000);
  });

/** The number's holder makes an account and texts Tex at `at` (days after the Monday). */
async function starts(t: TestConvex, n: number, at: number, kind: "one" | "group" = "one", email = `guest${n}@example.test`) {
  const userId = await createUser(t, email);
  const own = await createWorkspace(t, userId, `guest-${n}`, { kind: "personal" });
  const grant = await seedGrant(t, own, userId, "context_texts", `hash-${n}`);
  await t.run(async (ctx) => {
    await ctx.db.insert("phoneLinks", { userId, phone: phoneOf(n), linkedAt: MONDAY });
    await insertTurn(ctx, {
      workspaceId: own, grantId: grant, client: "texts", kind, provider: "builtin", model: "fake-model", outcome: "answered",
      at: MONDAY + at * DAY, ms: 1, modelMs: 1, toolMs: 0, rounds: 1, inputTokens: 1, outputTokens: 1, trace: [{ kind: "model", ok: true, ms: 1 }],
    });
  });
  return userId;
}

async function weeksAt(t: TestConvex, at = NOW): Promise<GuestWeek[]> {
  const exported: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since: at, guestChats: true, at });
  return exported.guestChats!;
}
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

/** The three weeks' total as the export answers it, `at` days after the Monday. */
const DUE = 28;
async function totalAt(t: TestConvex, at = DUE, start = "2026-11-30") {
  const now = MONDAY + at * DAY;
  const { guestStretch, guestStretchCut }: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since: now, guestChats: true, guestStretch: start, at: now });
  return guestStretchCut === true ? "cut" : guestStretch;
}
const total = (ownChat: number | null) => ({ start: "2026-11-30", ownChat });

/** The calls Convex allows one query (docs.convex.dev/production/state/limits): each `db.get` and each `db.query` is one. */
const CONVEX_CALLS = 4096;

/** `chats` chats seen this week, each with `each` guests of its own, none with an account. */
const crowd = (t: TestConvex, chats: number, each: number) =>
  t.run(async (ctx) => {
    for (const n of range(0, chats)) {
      const groupId = await ctx.db.insert("textGroups", { groupKey: `crowd-${n}`, lastSeenAt: NOW } as never);
      for (const m of range(0, each)) await ctx.db.insert("textGroupUsage", { groupId, who: `phone:${phoneOf(n * each + m)}`, day: "2026-12-21", turns: 1, costMicroUsd: 100, updatedAt: NOW });
    }
  });

/** The count, and the calls it made, counted here rather than by the code under test. */
const counted = (t: TestConvex, before = 0) =>
  t.run(async (ctx) => {
    let calls = 0;
    const db = Object.assign(Object.create(ctx.db) as object, {
      get: (...args: unknown[]) => ((calls += 1), (ctx.db.get as (...a: unknown[]) => unknown)(...args)),
      query: (table: "users") => ((calls += 1), ctx.db.query(table)),
    });
    const { weeks, cut } = await guestOwnChatWeeks({ ...ctx, db } as never, NOW, new Set(), undefined, before);
    return { weeks, cut, calls };
  });

describe("group-chat guests who start their own chat", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("a week counts each guest once, and who texted Tex themselves, across chats and days", async () => {
    const t = setupTest();
    const [one, two] = [await newChat(t, "chat-one"), await newChat(t, "chat-two")];
    const phones = range(0, 8).map(phoneOf);
    await tags(t, one, phones, 1);
    await tags(t, two, phones.slice(0, 3), 2);
    await tags(t, one, phones.slice(0, 3), 4);
    for (const n of range(0, 6)) await starts(t, n, 3);
    expect(await weeksAt(t)).toEqual([
      { week: "2026-11-30", guests: 8, ownChat: 6, final: true },
      { week: "2026-12-07", guests: null, ownChat: null, final: true },
      { week: "2026-12-14", guests: null, ownChat: null, final: false },
      { week: "2026-12-21", guests: null, ownChat: null, final: false },
    ]);
  });

  test("a count under 5 is null, zero included, so four people read the same as none", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 6).map(phoneOf), 0);
    await tags(t, chat, range(0, 4).map(phoneOf), 7);
    for (const n of range(0, 4)) await starts(t, n, 1);
    const [first, second, third] = await weeksAt(t);
    expect([first!.guests, first!.ownChat]).toEqual([6, null]);
    expect([second!.guests, third!.guests]).toEqual([null, null]);
  });

  test("the last day to text is the 7th after the first tag, and a text before that day is not counted", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 15).map(phoneOf), 2);
    for (const n of range(0, 5)) await starts(t, n, 2 + 8 - 0.001);
    expect((await weeksAt(t))[0]!.ownChat).toBe(5);
    for (const n of range(5, 10)) await starts(t, n, 2 + 8);
    for (const n of range(10, 15)) await starts(t, n, 1);
    expect((await weeksAt(t))[0]!.ownChat).toBe(5);
  });

  test.each([[0, 5], [5, 0]])("the 7 days run from the first tag of the week, whichever chat it was in (days %i and %i)", async (first, second) => {
    const t = setupTest();
    const phones = range(0, 6).map(phoneOf);
    await tags(t, await newChat(t, "chat-one"), phones, first);
    await tags(t, await newChat(t, "chat-two"), phones, second);
    for (const n of range(0, 6)) await starts(t, n, 10);
    expect((await weeksAt(t))[0]).toMatchObject({ guests: 6, ownChat: null });
  });

  test("a week is final only once its Sunday's guests have had 7 days", async () => {
    const t = setupTest();
    expect((await weeksAt(t, MONDAY + 14 * DAY - 1)).find((row) => row.week === "2026-11-30")!.final).toBe(false);
    expect((await weeksAt(t, MONDAY + 14 * DAY)).find((row) => row.week === "2026-11-30")!.final).toBe(true);
  });

  test("a group turn is not a text of their own, and an account holder who tags is not a guest", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 6).map(phoneOf), 0);
    const users: Id<"users">[] = [];
    for (const n of range(0, 6)) users.push(await starts(t, n, 1, "group"));
    await t.run(async (ctx) => {
      for (const userId of users) await recordGroupUsage(ctx, chat, `user:${userId}`, 100, MONDAY + 8 * DAY);
      await recordGroupUsage(ctx, chat, "guest", 100, MONDAY + 8 * DAY);
    });
    const [first, second] = await weeksAt(t);
    expect([first!.guests, first!.ownChat]).toEqual([6, null]);
    expect(second!.guests).toBeNull();
  });

  test("staff and fictional numbers are left out", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "staff@context.invalid");
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 6).map(phoneOf), 0);
    await tags(t, chat, ["+12125550142", "+12125550143"], 0);
    await starts(t, 0, 1, "one", "staff@context.invalid");
    expect((await weeksAt(t))[0]!.guests).toBe(5);
    await tags(t, chat, [phoneOf(6)], 0);
    expect((await weeksAt(t))[0]!.guests).toBe(6);
  });

  test("a simulator's chat is left out, and so is a chat not seen in those weeks", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 6).map(phoneOf), 0);
    expect((await weeksAt(t))[0]!.guests).toBe(6);
    await t.run(async (ctx) => await ctx.db.patch(chat, { staging: true }));
    expect((await weeksAt(t))[0]!.guests).toBeNull();
    await t.run(async (ctx) => await ctx.db.patch(chat, { staging: undefined, lastSeenAt: MONDAY - DAY }));
    expect((await weeksAt(t))[0]!.guests).toBeNull();
  });

  test("the rows read are limited across all the chats together, and past the limit the count says it was cut", async () => {
    const t = setupTest();
    for (const n of range(0, 3)) await tags(t, await newChat(t, `chat-${n}`), range(n * 5, n * 5 + 5).map(phoneOf), 0);
    const read = (rows: number) => t.run(async (ctx) => await guestOwnChatWeeks(ctx, NOW, new Set(), rows));
    const [whole, short] = [await read(15), await read(14)];
    expect([whole.weeks[0]!.guests, whole.cut]).toEqual([15, false]);
    expect([short.weeks, short.cut]).toEqual([[], true]);
  });

  test("past the most chats one count reads, no week is answered", async () => {
    const t = setupTest();
    await tags(t, await newChat(t, "oldest"), range(0, 6).map(phoneOf), 0);
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...fields } = (await ctx.db.query("textGroups").first())!;
      for (const n of range(0, 2000)) await ctx.db.insert("textGroups", { ...fields, groupKey: `later-${n}` });
    });
    const { weeks, cut } = await t.run(async (ctx) => await guestOwnChatWeeks(ctx, NOW, new Set()));
    expect([weeks, cut]).toEqual([[], true]);
  }, 60_000);

  test("1,000 chats of 4 guests stay inside the calls one query may make, and the count says it was cut", async () => {
    const t = setupTest();
    await crowd(t, 1000, 4);
    const { weeks, cut, calls } = await counted(t);
    expect(calls).toBeLessThan(CONVEX_CALLS);
    expect(cut).toBe(true);
    // The week the calls ran out in is not answered, so a part-counted week never reads as a small one.
    expect(weeks.map((row) => row.week)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"]);
  }, 60_000);

  test("the export passes on what its other lists spent, and says a cut guest count apart from them", async () => {
    const t = setupTest();
    // 3,751 calls: inside the limit alone, past it with ten accounts' onboarding read first.
    await crowd(t, 750, 4);
    const read = async (): Promise<UsageExport> => await t.query(internal.functions.usagePeople.exportRows, { since: NOW, guestChats: true, at: NOW });
    const alone = await read();
    expect([alone.guestChatsCut, alone.guestChats!.at(-1)!.guests]).toEqual([false, 3000]);
    for (const n of range(0, 10)) await createWorkspace(t, await createUser(t, `new${n}@example.test`), `new-${n}`, { kind: "personal" });
    const after = await read();
    expect([after.guestChatsCut, after.cut, after.guestChats!.length]).toEqual([true, false, 3]);
  }, 60_000);

  test("the calls the rest of the export made count too, and with none left no week is answered", async () => {
    const t = setupTest();
    await crowd(t, 20, 4);
    const [whole, late, none] = [await counted(t), await counted(t, 3_750), await counted(t, 4_000)];
    expect([whole.cut, whole.weeks.at(-1)!.guests, whole.calls]).toEqual([false, 80, 101]);
    expect([late.cut, late.weeks.length]).toEqual([true, 3]);
    expect(3_750 + late.calls).toBeLessThan(CONVEX_CALLS);
    expect([none.cut, none.weeks, none.calls]).toEqual([true, [], 0]);
  });

  test("the gateway is told of a cut guest count, and that no other list was cut", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    await t.run(async (ctx) => {
      for (const n of range(0, MAX_USAGE_ROWS + 1)) await ctx.db.insert("textGroupUsage", { groupId: chat, who: `user:${n}`, day, turns: 1, costMicroUsd: 1, updatedAt: now });
    });
    const answer = async () => (await (await gatewayPost(t, "/gateway/usage/export", { since: now, guestChats: true })).json()) as Record<string, unknown>;
    expect(await answer()).toMatchObject({ cut: true, guestChatsCut: true, listsCut: false });
    await t.run(async (ctx) => await ctx.db.delete((await ctx.db.query("textGroupUsage").first())!._id));
    expect(await answer()).toMatchObject({ cut: false, guestChatsCut: false, listsCut: false });
  });

  test("the export carries the count only when asked, and never a number, an account or a chat", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    const now = Date.now();
    const users: string[] = [];
    for (const n of range(0, 6)) users.push(await starts(t, n, (now - MONDAY) / DAY));
    await t.run(async (ctx) => {
      for (const n of range(0, 6)) await recordGroupUsage(ctx, chat, `phone:${phoneOf(n)}`, 100, now);
    });
    const plain = (await (await gatewayPost(t, "/gateway/usage/export", { since: now })).json()) as Record<string, unknown>;
    expect(plain).not.toHaveProperty("guestChats");
    const asked = (await (await gatewayPost(t, "/gateway/usage/export", { since: now, guestChats: true })).json()) as { guestChats: Record<string, unknown>[] };
    expect(asked.guestChats).toHaveLength(4);
    expect(asked.guestChats.at(-1)).toMatchObject({ guests: 6, ownChat: 6, final: false });
    for (const row of asked.guestChats) expect(Object.keys(row).sort()).toEqual(["final", "guests", "ownChat", "week"]);
    const counts = JSON.stringify(asked.guestChats);
    for (const secret of [...range(0, 6).map(phoneOf), ...users, chat as string]) expect(counts).not.toContain(secret);
    expect(JSON.stringify(asked)).not.toContain("+1212555");
    expect((await gatewayPost(t, "/gateway/usage/export", { since: now, guestChats: true }, { secret: "wrong" })).status).not.toBe(200);
  });
});

describe("their total over three weeks", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("a guest is counted once, however many weeks and chats they were in, and small weeks add up", async () => {
    const t = setupTest();
    const [one, two] = [await newChat(t, "chat-one"), await newChat(t, "chat-two")];
    for (const [week, from] of [[0, 0], [1, 2], [2, 4]] as const) await tags(t, one, range(from, from + 2).map(phoneOf), week * 7);
    await tags(t, two, range(0, 6).map(phoneOf), 15);
    for (const n of range(0, 6)) await starts(t, n, Math.floor(n / 2) * 7 + 1);
    expect(await totalAt(t)).toEqual(total(6));
    // No week shows any of them.
    expect((await weeksAt(t, MONDAY + DUE * DAY)).map((row) => row.ownChat)).toEqual([null, null, null, null]);
  });

  test("a guest back in the third week who only then texts Tex is not counted: their days ran from the first", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 6).map(phoneOf), 1);
    await tags(t, chat, range(0, 6).map(phoneOf), 15);
    await tags(t, chat, range(6, 11).map(phoneOf), 15);
    for (const n of range(0, 11)) await starts(t, n, 16);
    expect(await totalAt(t)).toEqual(total(5));
  });

  test("a text on the 7th day after the first counts, and one on the 8th or before it does not", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 15).map(phoneOf), 3);
    for (const n of range(0, 5)) await starts(t, n, 3 + 8 - 0.001);
    for (const n of range(5, 10)) await starts(t, n, 3 + 8);
    for (const n of range(10, 15)) await starts(t, n, 2.9);
    expect(await totalAt(t)).toEqual(total(5));
  });

  test("a guest from the fourth week, or the week before, is in no total of these three", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 5).map(phoneOf), 20);
    await tags(t, chat, [phoneOf(5)], 21);
    await tags(t, chat, [phoneOf(6)], -1);
    for (const n of range(0, 5)) await starts(t, n, 27.99);
    await starts(t, 5, 21.5);
    await starts(t, 6, 1);
    expect(await totalAt(t)).toEqual(total(5));
  });

  test("4 read the same as none, and 5 as 5", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 9).map(phoneOf), 0);
    expect(await totalAt(t)).toEqual(total(null));
    for (const n of range(0, 4)) await starts(t, n, 1);
    expect(await totalAt(t)).toEqual(total(null));
    await starts(t, 4, 1);
    expect(await totalAt(t)).toEqual(total(5));
  });

  test("left out of the total: staff, test accounts, fictional numbers, the simulator's chats, account holders and group turns", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "staff@context.invalid");
    const t = setupTest();
    const [chat, pretend] = [await newChat(t, "chat-one"), await newChat(t, "chat-two")];
    await t.run(async (ctx) => await ctx.db.patch(pretend, { staging: true }));
    await tags(t, chat, range(0, 8).map(phoneOf), 0);
    await tags(t, chat, ["+12125550142"], 0);
    await tags(t, pretend, [phoneOf(8)], 0);
    for (const n of range(0, 5)) await starts(t, n, 1);
    await starts(t, 5, 1, "one", "staff@context.invalid");
    const tester = await starts(t, 6, 1);
    await t.run(async (ctx) => await ctx.db.patch(tester, { phone: "+12125550143" }));
    await starts(t, 7, 1, "group");
    await starts(t, 8, 1);
    const holder = await starts(t, 9, 1);
    const fictional = await starts(t, 10, 1);
    await t.run(async (ctx) => {
      await recordGroupUsage(ctx, chat, `user:${holder}`, 100, MONDAY);
      const link = await ctx.db.query("phoneLinks").filter((q) => q.eq(q.field("userId"), fictional)).first();
      await ctx.db.patch(link!._id, { phone: "+12125550142" });
    });
    expect(await totalAt(t)).toEqual(total(5));
  });

  test("there is a total on day 28 and 29 only, and only from a Monday", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 5).map(phoneOf), 0);
    for (const n of range(0, 5)) await starts(t, n, 1);
    const hour = 1 / 24;
    for (const at of [0, 21, 27, DUE - hour, 30, 31, 49]) expect(await totalAt(t, at), String(at)).toBeUndefined();
    for (const at of [DUE, 29, 30 - hour]) expect(await totalAt(t, at), String(at)).toEqual(total(5));
    for (const start of ["2026-12-01", "2026-11-29", "2026-13-99", "soon", ""]) expect(await totalAt(t, DUE + 1, start), start).toBeUndefined();
  });

  test("in the last hour of day 29 every mark it needs is still there after the job that deletes old ones", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 5).map(phoneOf), 0);
    for (const n of range(0, 5)) await starts(t, n, 0.0001);
    await starts(t, 5, -1);
    const marks = () => t.run(async (ctx) => (await ctx.db.query("agentTurnMarks").collect()).length);
    const purgeAt = async (at: number) => {
      const clock = vi.spyOn(Date, "now").mockReturnValue(MONDAY + at * DAY);
      await t.mutation(internal.functions.agentTurns.purgeOldAgentTurns, {});
      clock.mockRestore();
    };
    await purgeAt(30 - 1 / 24);
    // The job did run: the mark from the day before the Monday is gone, and none of the three weeks'.
    expect(await marks()).toBe(5);
    expect(await totalAt(t, 30 - 1 / 24)).toEqual(total(5));
    await purgeAt(30.01);
    expect(await marks()).toBe(0);
  });

  test("a total cut by any limit is not answered at all, and leaves the weeks as they were", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 6).map(phoneOf), 0);
    for (const n of range(0, 6)) await starts(t, n, 1);
    const at = MONDAY + DUE * DAY;
    const read = (rows?: number, before = 0) => t.run(async (ctx) => await guestOwnChatStretch(ctx, "2026-11-30", at, new Set(), rows, before));
    expect(await read(6)).toEqual({ stretch: total(6) });
    expect(await read(5)).toEqual({ cut: true });
    // From none left to enough for all: never a part of the total.
    const answers = [];
    for (const before of range(3_740, 3_801)) answers.push(await read(undefined, before));
    const whole = answers.filter((answer) => answer !== null && "stretch" in answer);
    const cut = answers.filter((answer) => answer !== null && "cut" in answer);
    expect([whole.length > 0, cut.length > 0, whole.length + cut.length]).toEqual([true, true, answers.length]);
    for (const answer of whole) expect(answer).toEqual({ stretch: total(6) });
  });

  test("it reads on what the weeks left, and says it was cut apart from them", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    const at = MONDAY + DUE * DAY;
    await t.run(async (ctx) => {
      for (const n of range(0, MAX_USAGE_ROWS)) await ctx.db.insert("textGroupUsage", { groupId: chat, who: `user:${n}`, day: "2026-12-28", turns: 1, costMicroUsd: 1, updatedAt: at });
    });
    await tags(t, chat, [phoneOf(0)], 0);
    const exported: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since: at, guestChats: true, guestStretch: "2026-11-30", at });
    expect([exported.guestStretchCut, exported.guestStretch, exported.guestChatsCut, exported.cut]).toEqual([true, undefined, false, false]);
  }, 60_000);

  test("the gateway is answered a Monday and a count, only when it asks, and never a number, an account or a chat", async () => {
    const t = setupTest();
    const chat = await newChat(t, "chat-one");
    await tags(t, chat, range(0, 6).map(phoneOf), 0);
    const users: string[] = [];
    for (const n of range(0, 6)) users.push(await starts(t, n, 1));
    vi.spyOn(Date, "now").mockReturnValue(MONDAY + DUE * DAY + 60_000);
    const ask = async (body: object) => (await (await gatewayPost(t, "/gateway/usage/export", { since: MONDAY + DUE * DAY, guestChats: true, ...body })).json()) as Record<string, unknown>;
    for (const plain of [{}, { guestStretch: true }, { guestStretch: 7 }]) expect(await ask(plain)).not.toHaveProperty("guestStretch");
    const asked = await ask({ guestStretch: "2026-11-30" });
    expect(asked.guestStretch).toEqual(total(6));
    expect(asked).toMatchObject({ cut: false, guestChatsCut: false });
    for (const secret of [...range(0, 6).map(phoneOf), ...users, chat as string]) expect(JSON.stringify([asked.guestStretch, asked.guestChats])).not.toContain(secret);
  });
});
