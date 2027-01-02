import { describe, expect, test } from "@jest/globals";
import { botStatusAt, dayWindow, eventsPerHour, replayAt, stepDay, dayStart, firstDay, type OrgReplay } from "../../../../../packages/organization/screens/office/officeReplay";
import { nextLiveAskMs, orgLiveUrl, readOrgLive, readOrgReplay } from "../../../../../packages/organization/screens/office/orgLiveClient";

const FROM = Date.UTC(2026, 11, 15, 5, 0);
const MIN = 60_000;
const owe = (working: number, waiting: number) => ({ open: working + waiting, working, waiting, overdue: 0 });

const base: OrgReplay = {
  from: FROM,
  to: FROM + 24 * 60 * MIN,
  positions: [
    { id: "pos-1", title: "Lead", areas: [], parent: null, holder: { handle: "ada", kind: "human" }, obligations: owe(0, 1) },
    { id: "pos-2", title: "Builder", areas: ["engineering"], parent: "pos-1", holder: { handle: "forge", kind: "bot", status: "never" }, obligations: owe(1, 0) },
  ],
  bots: [{ handle: "forge", position: "pos-2", status: "never", lastCheckAt: null, lastActivityAt: null, offlineAfterMs: 60 * MIN, idleAfterMs: 30 * MIN }],
  events: [
    { kind: "checkin", at: FROM + 10 * MIN, bot: "forge" },
    { kind: "mail", at: FROM + 20 * MIN, from: "pos-1", to: "pos-2" },
    { kind: "opened", at: FROM + 20 * MIN, key: "o1", position: "pos-2" },
    { kind: "started", at: FROM + 30 * MIN, key: "o1", position: "pos-2" },
    { kind: "cleared", at: FROM + 40 * MIN, key: "o0", position: "pos-1" },
    { kind: "cleared", at: FROM + 50 * MIN, key: "o1", position: "pos-2" },
    { kind: "cleared", at: FROM + 55 * MIN, key: "o9", position: "pos-2" },
  ],
  truncated: false,
};

const seat = (t: number, id: string) => replayAt(base, t).positions.find((p) => p.id === id)!;

describe("folding a past day forward", () => {
  test("at the start it is the office as it stood then", () => {
    expect(seat(FROM, "pos-2").obligations).toEqual(owe(1, 0));
    expect(seat(FROM, "pos-2").holder).toEqual({ handle: "forge", kind: "bot", status: "never" });
    expect(replayAt(base, FROM).mail).toEqual([]);
  });

  test("an ask opens as waiting, moves to working when started, and leaves when cleared", () => {
    expect(seat(FROM + 25 * MIN, "pos-2").obligations).toEqual(owe(1, 1));
    expect(seat(FROM + 35 * MIN, "pos-2").obligations).toEqual(owe(2, 0));
    expect(seat(FROM + 52 * MIN, "pos-2").obligations).toEqual(owe(1, 0));
  });

  test("one open at the start and cleared later comes off waiting first, then working", () => {
    expect(seat(FROM + 45 * MIN, "pos-1").obligations).toEqual(owe(0, 0));
    expect(seat(FROM + 56 * MIN, "pos-2").obligations).toEqual(owe(0, 0));
  });

  test("counts never go below nothing, whatever the events say", () => {
    const odd: OrgReplay = { ...base, events: [{ kind: "cleared", at: FROM + MIN, key: "x", position: "pos-1" }, { kind: "cleared", at: FROM + 2 * MIN, key: "y", position: "pos-1" }] };
    expect(replayAt(odd, FROM + 3 * MIN).positions[0].obligations).toEqual(owe(0, 0));
  });

  test("mail rides in the snapshot newest first, and the snapshot is timed at the scrubber", () => {
    const snap = replayAt(base, FROM + 21 * MIN);
    expect(snap.at).toBe(FROM + 21 * MIN);
    expect(snap.mail).toEqual([{ from: "pos-1", to: "pos-2", at: FROM + 20 * MIN }]);
  });

  test("a bot comes online at its check-in and goes offline when it misses the next", () => {
    expect(seat(FROM + 5 * MIN, "pos-2").holder?.status).toBe("never");
    expect(seat(FROM + 35 * MIN, "pos-2").holder?.status).toBe("online");
    expect(seat(FROM + 75 * MIN, "pos-2").holder?.status).toBe("offline");
  });
});

describe("a bot's status at a moment", () => {
  const bot = { handle: "b", position: "pos-2", status: "online" as const, lastCheckAt: 0, lastActivityAt: 0, offlineAfterMs: null, idleAfterMs: 30 * MIN };
  test("online with nothing owed and nothing done lately is idle", () => {
    expect(botStatusAt(bot, 40 * MIN, 0)).toBe("idle");
    expect(botStatusAt(bot, 40 * MIN, 1)).toBe("online");
    expect(botStatusAt({ ...bot, lastActivityAt: 20 * MIN }, 40 * MIN, 0)).toBe("online");
  });
  test("a bot Context runs never goes offline by its check-ins; a paused one stays paused", () => {
    expect(botStatusAt({ ...bot, lastActivityAt: 10 * 60 * MIN }, 10 * 60 * MIN, 0)).toBe("online");
    expect(botStatusAt({ ...bot, status: "paused" }, 5 * MIN, 3)).toBe("paused");
  });
});

describe("days", () => {
  const now = new Date(2026, 11, 16, 9, 30).getTime();
  test("today's window runs to now, a past day's to the next midnight", () => {
    const today = dayStart(now);
    expect(dayWindow(today, now)).toEqual({ from: today, to: now });
    const yesterday = stepDay(today, -1, now);
    expect(dayWindow(yesterday, now).to).toBe(today);
  });
  test("the picker stays between 29 days back and today", () => {
    expect(stepDay(dayStart(now), 1, now)).toBe(dayStart(now));
    expect(stepDay(firstDay(now), -1, now)).toBe(firstDay(now));
  });
  test("the timeline counts events per hour", () => {
    const counts = eventsPerHour(base);
    expect(counts).toHaveLength(24);
    expect(counts[0]).toBe(7);
  });
});

describe("reading the gateway's answers", () => {
  test("the address is the gateway's origin and the workspace's slug, or nothing", () => {
    expect(orgLiveUrl("https://gw.example/mcp", "acme")).toBe("https://gw.example/@acme/files/org-live");
    expect(orgLiveUrl("https://gw.example/mcp", "../x")).toBeNull();
    expect(orgLiveUrl("javascript:alert(1)", "acme")).toBeNull();
  });

  test("a live answer keeps good rows and drops malformed ones", () => {
    const snap = readOrgLive({
      served: true,
      at: 5,
      positions: [
        { id: "pos-1", title: "", areas: ["x", 3], parent: null, holder: { handle: "q", kind: "bot", status: "weird" }, obligations: { open: 2, working: -1, waiting: 2, overdue: 0, closed7d: 4 } },
        { title: "no id" },
      ],
      mail: [{ from: "pos-1", to: "pos-2", at: 1 }, { to: "pos-2" }],
    });
    expect(snap).toEqual({
      at: 5,
      positions: [{ id: "pos-1", title: null, areas: ["x"], parent: null, holder: { handle: "q", kind: "bot" }, obligations: { open: 2, working: 0, waiting: 2, overdue: 0, closed7d: 4 } }],
      mail: [{ from: "pos-1", to: "pos-2", at: 1 }],
      bots: [],
    });
    expect(readOrgLive({ served: false })).toBeNull();
  });

  test("a replay answer keeps its events oldest first and drops ones of an unknown kind", () => {
    const replay = readOrgReplay({
      served: true,
      replay: {
        from: 1,
        to: 9,
        positions: [],
        bots: [{ handle: "b", status: "online", position: "pos-1", lastCheckAt: 1, lastActivityAt: null, offlineAfterMs: null, idleAfterMs: 5 }],
        events: [{ kind: "checkin", at: 5, bot: "b" }, { kind: "mail", at: 3, from: null, to: "pos-1" }, { kind: "secret", at: 4 }],
        truncated: true,
      },
    });
    expect(replay?.events.map((e) => e.kind)).toEqual(["mail", "checkin"]);
    expect(replay?.bots[0]).toEqual({ handle: "b", position: "pos-1", status: "online", lastCheckAt: 1, lastActivityAt: null, offlineAfterMs: null, idleAfterMs: 5 });
    expect(replay?.truncated).toBe(true);
  });
});

describe("nextLiveAskMs", () => {
  test("asks every minute while answers come, and sooner after a failure", () => {
    expect(nextLiveAskMs(0)).toBe(60_000);
    expect(nextLiveAskMs(1)).toBe(10_000);
    expect(nextLiveAskMs(2)).toBe(20_000);
    expect(nextLiveAskMs(3)).toBe(40_000);
    expect(nextLiveAskMs(4)).toBe(60_000);
    expect(nextLiveAskMs(9)).toBe(60_000);
  });
});
