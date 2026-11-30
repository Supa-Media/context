/**
 * A GOOGLE CALENDAR SHARED WITH ONE GROUP CHAT (`lib/textGroupCalendar.ts`, `personCalendar.ts` `chatCalendarRead`).
 *
 * "Tex, share my calendar here" from the calendar's own person, in a chat they are one of the people of, lets that
 * chat's turns read it live through `/gateway/calendar/days` with the chat's own grant, the same way mail shared with a
 * chat is read (`textGroupMailHomes.test.ts`). A turn an account holder asked for also reads their own calendars, on
 * their own grant (Dev2, 2026-11-26). A group turn reads no one's calendar otherwise.
 *
 * Sabotage (run by hand, each must fail a test here):
 *  - drop `ownCalendar` from `shareCalendar`: "someone else's address is refused" fails;
 *  - drop `inChat` from `shareCalendar`: "a non-member cannot share" fails;
 *  - drop the `speaksUpOf` check in `liveCalendarShares`: "a muted chat reads nothing" fails;
 *  - ignore `account` in `chatCalendarRead`: "an account not shared is refused" fails;
 *  - read every share instead of this chat's: "a chat never reads a calendar shared into another chat" fails;
 *  - return a read with no share instead of `not_allowed`: "a group grant with no share is refused" fails;
 *  - drop the `reachFor` check in `askerOf`: "a turn nobody asked for reads none of the asker's own" fails;
 *  - drop `inChat` from `askerCalendars`: "the asker's own calendars stop when they leave the chat" fails;
 *  - `calendarSharesNamedForGrant` naming no asker (as the Lab's test chats once did): "a Lab test chat, which runs on a
 *    grant it finds, is told off that grant ..." fails, and so does "an own tag, someone else's tag and a routine are
 *    each told exactly the calendars their grant reads";
 *  - delete the row in `unshareCalendar` instead of ending it: "a second stop says it was already stopped" fails;
 *  - drop the `endedAt` filter in `liveCalendarShares`: "unsharing stops reads" fails;
 *  - mark every row `whole` in `chatCalendarClearance`: "a guest's ask and another member's both read when it is busy"
 *    and "a turn nobody asked for reads it as free and busy" fail.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { addMember, asUser, createUser, createWorkspace, gatewayPost, seedGoogleConnection } from "./fixtures.helpers";
import { encryptSecret, hashToken, requireKeyset } from "../functions/lib/crypto";
import { calendarSharesNamedForGrant, shareCalendar } from "../functions/lib/textGroupCalendar";
import { migrate, pinnedWorld, type PinnedWorld } from "./pinnedReaders.helpers";
import { bodyOf } from "./controlPlane/fixtures.helpers";

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "5A1B2C3D-4E5F-4061-8728-394A5B6C7D8E";
const OTHER_GROUP = "6B2C3D4E-5F60-4172-8839-4A5B6C7D8E9F";
const SEYI = "+15555550120";
const DAD = "+15555550131";
const GUEST = "+15555550144";
const WORK = "seyi@work.example";
const HOUR = 60 * 60 * 1000;
const DATE = "2026-10-23";

type T = PinnedWorld["t"];

/** Google Calendar holding one dinner; anything else goes to the fetch already stubbed. */
function calendar() {
  const before = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("https://www.googleapis.com/calendar/")) return await before(input, init);
    return new Response(
      JSON.stringify({
        timeZone: "America/New_York",
        items: [{ id: "e1", summary: "Dinner with Ada", start: { dateTime: `${DATE}T19:00:00-04:00` }, end: { dateTime: `${DATE}T21:00:00-04:00` } }],
      }),
      { headers: { "content-type": "application/json" } },
    );
  });
}

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` }, body: JSON.stringify(body) });
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  const workspaceId = await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await agentPost(t, "/agent-texts/link", { phone, code })).status).toBe("linked");
  return { userId, workspaceId };
}

/** Seyi's Google calendar, connected to Seyi's own personal workspace and readable by AI. */
async function connectCalendar(t: T, workspaceId: Id<"workspaces">, userId: Id<"users">, address: string) {
  const id = await seedGoogleConnection(t, { workspaceId, boundBy: userId, address, googleAccountId: `id-${address}` });
  const encryptedAccessToken = await encryptSecret("ya29.fake-access-token", requireKeyset(), { workspaceId });
  await t.run((ctx) =>
    ctx.db.patch(id, {
      products: ["calendar"],
      scopes: ["https://www.googleapis.com/auth/calendar.events.readonly"],
      encryptedAccessToken,
      accessTokenExpiresAt: Date.now() + HOUR,
    }),
  );
  return id;
}

/** The pinned world; Seyi and Dad are both in the chat; Seyi's work calendar is connected to Seyi's own workspace. */
async function world() {
  const w = await pinnedWorld();
  await migrate(w);
  const seyi = await texter(w.t, "seyi", SEYI);
  const dad = await texter(w.t, "dad", DAD);
  const care = await createWorkspace(w.t, seyi.userId, "harbor-care", { kind: "shared" });
  await addMember(w.t, care, dad.userId, "editor");
  await connectCalendar(w.t, seyi.workspaceId, seyi.userId, WORK);
  const turn = async (sender: string, extra: Record<string, unknown> = {}) =>
    await agentPost(w.t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender, participants: [SEYI, DAD, LINE], mint: true, ...extra });
  return { w, t: w.t, seyi, dad, turn };
}

/** A command on a chat's own grant, as the agent's tools make it. */
const command = async (t: T, token: string, cmd: Record<string, unknown>) =>
  t.mutation(internal.functions.texCommands.applyTexCommand, { hashedAccessToken: await hashToken(token), command: cmd as never });

/** One read of a day's calendars on a grant, as the gateway route answers it. */
const days = async (t: T, accessToken: string, workspaceId: Id<"workspaces">, extra: Record<string, unknown> = {}) =>
  await bodyOf(await gatewayPost(t, "/gateway/calendar/days", { accessToken, expectedWorkspaceId: workspaceId, date: DATE, ...extra }));

describe("a calendar shared with a group chat is read by that chat", () => {
  test("the owner shares it, and the chat's grant reads that calendar", async () => {
    const { w, t, turn } = await world();
    calendar();
    const seyiTurn = await turn(SEYI);
    expect(seyiTurn).toMatchObject({ status: "ready" });
    expect(await command(t, seyiTurn.accessToken as string, { kind: "share_calendar", address: WORK })).toEqual({ status: "done", addresses: [WORK] });
    const ready = await turn(DAD);
    expect(ready.calendar).toEqual([{ handle: "seyi", address: WORK, reads: "free_busy" }]);
    const answer = await days(t, ready.accessToken as string, w.pinned, { days: 1 });
    expect(answer).toMatchObject({ ok: true, days: [expect.objectContaining({ address: WORK, events: 1 })] });
  });

  test("a share with no address shares every calendar the person has connected", async () => {
    const { w, t, seyi, turn } = await world();
    await connectCalendar(t, seyi.workspaceId, seyi.userId, "seyi@home.example");
    const token = (await turn(SEYI)).accessToken as string;
    expect(await command(t, token, { kind: "share_calendar" })).toEqual({ status: "done", addresses: [WORK, "seyi@home.example"] });
  });

  test("only the calendar's own person shares it: someone else's address is refused", async () => {
    const { t, turn } = await world();
    const dadToken = (await turn(DAD)).accessToken as string;
    expect(await command(t, dadToken, { kind: "share_calendar", address: WORK })).toEqual({ status: "calendar_refused" });
    const seyiToken = (await turn(SEYI)).accessToken as string;
    expect(await command(t, seyiToken, { kind: "share_calendar", address: "dad@other.example" })).toEqual({ status: "calendar_refused" });
    expect(await command(t, seyiToken, { kind: "share_calendar", address: "not an address" })).toEqual({ status: "calendar_refused" });
  });

  test("a non-member cannot share", async () => {
    const { w, t, seyi, turn } = await world();
    const token = (await turn(SEYI)).accessToken as string;
    await t.run(async (ctx) => {
      const chat = (await ctx.db.query("textGroups").collect())[0]!;
      await ctx.db.patch(chat._id, { homeUsers: (chat.homeUsers ?? []).filter((id) => id !== seyi.userId) });
    });
    expect(await command(t, token, { kind: "share_calendar", address: WORK })).toEqual({ status: "calendar_refused" });
    const shared = await t.run(async (ctx) => await shareCalendar(ctx, (await ctx.db.query("textGroups").collect())[0]!, seyi.userId, WORK, Date.now()));
    expect(shared).toBeNull();
    void w;
  });

  test("unsharing stops reads, and names only the sender's own shares", async () => {
    const { w, t, turn } = await world();
    calendar();
    const seyiToken = (await turn(SEYI)).accessToken as string;
    await command(t, seyiToken, { kind: "share_calendar", address: WORK });
    const token = (await turn(DAD)).accessToken as string;
    expect(await days(t, token, w.pinned)).toMatchObject({ ok: true });
    // A fresh turn of the sharer's own: each turn mints its grant for the one who spoke.
    const seyiFresh = (await turn(SEYI)).accessToken as string;
    expect(await command(t, seyiFresh, { kind: "unshare_calendar" })).toMatchObject({ status: "done", count: 1, unshared: { stopped: [WORK] } });
    expect(await days(t, token, w.pinned)).toEqual({ ok: false, refused: "not_allowed" });
    expect((await turn(DAD)).calendar).toBeUndefined();
  });

  test("a muted chat reads nothing", async () => {
    const { w, t, turn } = await world();
    calendar();
    const seyiToken = (await turn(SEYI)).accessToken as string;
    await command(t, seyiToken, { kind: "share_calendar", address: WORK });
    const token = (await turn(DAD)).accessToken as string;
    expect(await days(t, token, w.pinned)).toMatchObject({ ok: true });
    await command(t, seyiToken, { kind: "mute" });
    expect(await days(t, token, w.pinned)).toEqual({ ok: false, refused: "not_allowed" });
  });

  test("a group grant with no share is refused, never another person's calendar", async () => {
    const { w, t, turn } = await world();
    calendar();
    const token = (await turn(DAD)).accessToken as string;
    expect(await days(t, token, w.pinned)).toEqual({ ok: false, refused: "not_allowed" });
  });

  test("an account the chat was not shown is refused, and a shared one reads", async () => {
    const { w, t, turn } = await world();
    calendar();
    const seyiToken = (await turn(SEYI)).accessToken as string;
    await command(t, seyiToken, { kind: "share_calendar", address: WORK });
    const token = (await turn(DAD)).accessToken as string;
    expect(await days(t, token, w.pinned, { account: "other@work.example" })).toEqual({ ok: false, refused: "other_calendar" });
    expect(await days(t, token, w.pinned, { account: WORK })).toMatchObject({ ok: true, days: [expect.objectContaining({ address: WORK })] });
  });

  test("the settings answer lists whose calendar is shared here", async () => {
    const { t, turn } = await world();
    const seyiToken = (await turn(SEYI)).accessToken as string;
    await command(t, seyiToken, { kind: "share_calendar", address: WORK });
    const dadToken = (await turn(DAD)).accessToken as string;
    expect(await command(t, dadToken, { kind: "settings" })).toMatchObject({ status: "done", calendar: [{ handle: "seyi", address: WORK }] });
  });

  test("a chat's grant never reads a calendar shared into a different chat", async () => {
    const { w, t, turn } = await world();
    calendar();
    const seyiHere = (await turn(SEYI)).accessToken as string;
    const seyiThere = (await turn(SEYI, { groupId: OTHER_GROUP })).accessToken as string;
    await command(t, seyiThere, { kind: "share_calendar", address: WORK });
    const readHere = (await turn(DAD)).accessToken as string;
    expect(await days(t, readHere, w.pinned)).toEqual({ ok: false, refused: "not_allowed" });
    const readThere = (await turn(DAD, { groupId: OTHER_GROUP })).accessToken as string;
    expect(await days(t, readThere, w.pinned)).toMatchObject({ ok: true });
    void seyiHere;
  });
});

describe("a calendar share is the calendar's own person's, and is audited on their workspace", () => {
  test("the share lands on the sharer's personal workspace, with one audit row", async () => {
    const { t, seyi, turn } = await world();
    const token = (await turn(SEYI)).accessToken as string;
    await command(t, token, { kind: "share_calendar", address: WORK });
    const rows = await t.run(async (ctx) => (await ctx.db.query("chatCalendarShares").collect()) as Doc<"chatCalendarShares">[]);
    expect(rows).toEqual([expect.objectContaining({ userId: seyi.userId, workspaceId: seyi.workspaceId, address: WORK })]);
    const audits = await t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((row) => row.action === "calendar.shared_with_chat"));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ workspaceId: seyi.workspaceId });
  });
});

describe("the asker's own calendar, on a turn they asked for (Dev2, 2026-11-26)", () => {
  test("their own tag reads their own calendar with nothing shared, and the turn is told whose it is", async () => {
    const { w, t, turn } = await world();
    calendar();
    const ready = await turn(SEYI);
    expect(ready.calendar).toEqual([{ handle: "seyi", address: WORK, reads: "events" }]);
    expect(await days(t, ready.accessToken as string, w.pinned, { days: 1 })).toMatchObject({ ok: true, days: [expect.objectContaining({ address: WORK, events: 1 })] });
    // Never stored as a share: nothing of it outlives the turn.
    expect(await t.run(async (ctx) => await ctx.db.query("chatCalendarShares").collect())).toEqual([]);
  });

  test("someone else's tag never reads it", async () => {
    const { w, t, turn } = await world();
    calendar();
    await turn(SEYI);
    const dad = await turn(DAD);
    expect(dad.calendar).toBeUndefined();
    expect(await days(t, dad.accessToken as string, w.pinned)).toEqual({ ok: false, refused: "not_allowed" });
    expect(await days(t, dad.accessToken as string, w.pinned, { account: WORK })).toEqual({ ok: false, refused: "not_allowed" });
  });

  test("a turn nobody asked for reads none of the asker's own", async () => {
    const { w, t, turn } = await world();
    calendar();
    await turn(SEYI);
    const routine = await turn(SEYI, { routine: true });
    expect(routine.calendar).toBeUndefined();
    expect(await days(t, routine.accessToken as string, w.pinned)).toEqual({ ok: false, refused: "not_allowed" });
  });

  test("a shared calendar and their own are one row each", async () => {
    const { w, t, turn } = await world();
    calendar();
    const token = (await turn(SEYI)).accessToken as string;
    await command(t, token, { kind: "share_calendar", address: WORK });
    const again = await turn(SEYI);
    expect(again.calendar).toEqual([{ handle: "seyi", address: WORK, reads: "events" }]);
    expect(await days(t, again.accessToken as string, w.pinned, { days: 1 })).toMatchObject({ ok: true, days: [expect.objectContaining({ address: WORK })] });
  });

  test("the asker's own calendars stop when they leave the chat", async () => {
    const { w, t, seyi, turn } = await world();
    calendar();
    const token = (await turn(SEYI)).accessToken as string;
    expect(await days(t, token, w.pinned)).toMatchObject({ ok: true });
    await t.run(async (ctx) => {
      const chat = (await ctx.db.query("textGroups").collect())[0]!;
      await ctx.db.patch(chat._id, { homeUsers: (chat.homeUsers ?? []).filter((id) => id !== seyi.userId) });
    });
    expect(await days(t, token, w.pinned)).toEqual({ ok: false, refused: "not_allowed" });
  });
});

describe("what a turn is told it reads is what it reads (Dev2, 2026-11-27, \"Stop Tex parts drifting out of sync\")", () => {
  // One rule (`askerOf`) both names a turn's calendars and clears its reads, so a change to either moves both.
  const told = (ready: Record<string, unknown>) => ((ready.calendar as { address: string }[] | undefined) ?? []).map((row) => row.address).sort();
  const read = async (t: T, ready: Record<string, unknown>, workspaceId: Id<"workspaces">) => {
    const answer = (await days(t, ready.accessToken as string, workspaceId, { days: 1 })) as { ok: boolean; days?: { address: string }[] };
    return answer.ok ? [...new Set((answer.days ?? []).map((day) => day.address))].sort() : [];
  };

  test("a Lab test chat, which runs on a grant it finds, is told off that grant: its asker's own calendar on their own", async () => {
    // The Lab's old test-chat code once named a test chat's calendars with no asker, while its reads on the asker's grant read
    // their own calendar: the brunch test chat was told it could read none (2026-11-27).
    const { t, turn } = await world();
    calendar();
    const own = await turn(SEYI);
    const dad = await turn(DAD);
    const named = async (accessToken: string) =>
      await t.run(async (ctx) => {
        const grant = (await ctx.db.query("oauthGrants").withIndex("by_access_token", (q) => q.eq("hashedAccessToken", accessToken)).unique())!;
        return await calendarSharesNamedForGrant(ctx, grant.texGroup!.groupId, grant);
      });
    expect(await named(await hashToken(own.accessToken as string))).toEqual({ calendar: [{ handle: "seyi", address: WORK, reads: "events" }] });
    expect(await named(await hashToken(dad.accessToken as string))).toEqual({});
  });

  test("an own tag, someone else's tag and a routine are each told exactly the calendars their grant reads", async () => {
    const { w, t, turn } = await world();
    calendar();
    for (const [who, extra] of [[SEYI, {}], [DAD, {}], [SEYI, { routine: true }]] as const) {
      const ready = await turn(who, extra);
      expect(told(ready), `${who} ${JSON.stringify(extra)}`).toEqual(await read(t, ready, w.pinned));
    }
    // And once a share exists, the room's turns are told it and read it too.
    await command(t, (await turn(SEYI)).accessToken as string, { kind: "share_calendar", address: WORK });
    for (const who of [SEYI, DAD]) {
      const ready = await turn(who);
      expect(told(ready), who).toEqual([WORK]);
      expect(await read(t, ready, w.pinned), who).toEqual([WORK]);
    }
  });
});

describe("how much of a calendar a turn is told it sees is how much it reads (Dev2, 2026-11-28: \"we are solving the wrong issues\")", () => {
  // One rule (`turnCalendars`) marks a row `whole` for the reads and names it `reads` for the turn's reach fact
  // (Tex's `gateway/agent/turnReach.js`), so a turn is never told it sees events it reads as free and busy.
  test("its own person's ask, another member's, a guest's and a routine are each told what their read returns", async () => {
    const { w, t, turn } = await world();
    calendar();
    const everyone = { participants: [SEYI, DAD, GUEST, LINE] };
    await command(t, (await turn(SEYI, everyone)).accessToken as string, { kind: "share_calendar", address: WORK });
    for (const [who, extra] of [[SEYI, everyone], [DAD, everyone], [GUEST, everyone], [SEYI, { routine: true }]] as const) {
      const ready = await turn(who, extra);
      const told = ((ready.calendar as { address: string; reads: string }[] | undefined) ?? []).find((row) => row.address === WORK);
      const read = (await days(t, ready.accessToken as string, w.pinned)) as { ok: boolean; days: { text: string }[] };
      expect(read.ok, `${who} ${JSON.stringify(extra)}`).toBe(true);
      const freeBusy = read.days[0]!.text.includes('"free_busy_only":true');
      expect(told?.reads, `${who} ${JSON.stringify(extra)}`).toBe(freeBusy ? "free_busy" : "events");
    }
  });
});

describe("stopping a share says what it found (Dev2, 2026-11-27)", () => {
  test("a second stop says it was already stopped, and when, never that it was not shared", async () => {
    const { w, t, turn } = await world();
    calendar();
    await command(t, (await turn(SEYI)).accessToken as string, { kind: "share_calendar", address: WORK });
    const first = await command(t, (await turn(SEYI)).accessToken as string, { kind: "unshare_calendar", address: WORK });
    expect(first).toMatchObject({ status: "done", count: 1, unshared: { stopped: [WORK], alreadyStopped: [], neverShared: [], stillShared: [] } });
    const again = await command(t, (await turn(SEYI)).accessToken as string, { kind: "unshare_calendar", address: WORK });
    expect(again).toMatchObject({ status: "done", count: 0, unshared: { stopped: [], alreadyStopped: [{ address: WORK, at: expect.any(Number) }], neverShared: [] } });
    void w;
  });

  test("an address never shared here says so, and the rest still shared are named", async () => {
    const { w, t, seyi, turn } = await world();
    calendar();
    const HOME = "seyi@home.example";
    await connectCalendar(t, seyi.workspaceId, seyi.userId, HOME);
    await command(t, (await turn(SEYI)).accessToken as string, { kind: "share_calendar", address: WORK });
    await command(t, (await turn(SEYI)).accessToken as string, { kind: "share_calendar", address: HOME });
    const one = await command(t, (await turn(SEYI)).accessToken as string, { kind: "unshare_calendar", address: HOME });
    expect(one).toMatchObject({ unshared: { stopped: [HOME], stillShared: [WORK] } });
    const never = await command(t, (await turn(SEYI)).accessToken as string, { kind: "unshare_calendar", address: "seyi@other.example" });
    expect(never).toMatchObject({ count: 0, unshared: { stopped: [], alreadyStopped: [], neverShared: ["seyi@other.example"], stillShared: [WORK] } });
    void w;
  });

  test("a stopped share shared again reads again", async () => {
    const { w, t, turn } = await world();
    calendar();
    await command(t, (await turn(SEYI)).accessToken as string, { kind: "share_calendar", address: WORK });
    await command(t, (await turn(SEYI)).accessToken as string, { kind: "unshare_calendar" });
    expect(await days(t, (await turn(DAD)).accessToken as string, w.pinned)).toEqual({ ok: false, refused: "not_allowed" });
    await command(t, (await turn(SEYI)).accessToken as string, { kind: "share_calendar", address: WORK });
    expect(await days(t, (await turn(DAD)).accessToken as string, w.pinned)).toMatchObject({ ok: true });
  });
});

describe("a shared calendar reads whole only on its own person's ask (Dev2, 2026-11-27)", () => {
  // "guest and context members are not really different ... they should be treated the same relatively".
  test("a guest's ask and another member's both read when it is busy, never an event's words; its own person's reads it whole", async () => {
    const { w, t, turn } = await world();
    calendar();
    const everyone = { participants: [SEYI, DAD, GUEST, LINE] };
    await command(t, (await turn(SEYI, everyone)).accessToken as string, { kind: "share_calendar", address: WORK });
    for (const who of [GUEST, DAD]) {
      const ready = await turn(who, everyone);
      const read = (await days(t, ready.accessToken as string, w.pinned)) as { ok: boolean; days: { text: string }[] };
      expect(read.ok, who).toBe(true);
      expect(read.days.map((day) => day.text).join("\n"), who).not.toContain("Dinner with Ada");
      expect(JSON.parse(read.days[0]!.text), who).toMatchObject({ free_busy_only: true, calendar: WORK, date: DATE, busy: [{ from: "19:00", to: "21:00" }] });
    }
    const own = await turn(SEYI, everyone);
    const asOwner = (await days(t, own.accessToken as string, w.pinned)) as { ok: boolean; days: { text: string }[] };
    expect(asOwner.days.map((day) => day.text).join("\n")).toContain("Dinner with Ada");
  });

  test("a turn nobody asked for reads it as free and busy", async () => {
    const { w, t, turn } = await world();
    calendar();
    await command(t, (await turn(SEYI)).accessToken as string, { kind: "share_calendar", address: WORK });
    const routine = await turn(SEYI, { routine: true });
    const read = (await days(t, routine.accessToken as string, w.pinned)) as { ok: boolean; days: { text: string }[] };
    expect(read.ok).toBe(true);
    expect(JSON.parse(read.days[0]!.text)).toMatchObject({ free_busy_only: true });
  });
});
