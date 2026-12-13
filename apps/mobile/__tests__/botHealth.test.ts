/**
 * A BOT'S HEALTH READS AT A GLANCE, WHOEVER LOOKS.
 *
 * Dev, 2026-11-27: "I can see the health of each bot at a glance, even if I dont own the bot", and, the same day,
 * "as long as the agent is pinging every 5 minutes it can be in good standing". A bot is reached by its webhook or
 * by checking in; each has its good and bad words.
 */

import { describe, expect, test } from "@jest/globals";
import { botHealth, botLookups, CHECK_STALE_MS, mailWords } from "../features/console/files/folderPage/areas/botHealth";
import { readRoutineState } from "../features/console/files/folderPage/areas/areaRoutines";
import type { HookRow } from "../features/console/files/folderPage/areas/PanelBotHook";

const NOW = Date.UTC(2026, 10, 27, 17, 0);
const MIN = 60_000;
const ROW: HookRow = { bot: "grok-bot", host: "bot.example.com", headerEnds: "1234", setByName: "nora", lastCallAt: NOW - 5 * MIN, lastCallOk: true, lastCallStatus: 200, canReplace: true };
const answered = { lastAt: NOW - 3 * 60 * MIN, outcome: "sent" as const, answeredAt: NOW - 2 * 60 * MIN };
const unanswered = { lastAt: NOW - 2 * 60 * MIN, outcome: "sent" as const, answeredAt: null };

describe("a webhook bot", () => {
  test("answering, failing, not answering, not tried", () => {
    expect(botHealth(ROW, [answered], NOW)).toMatchObject({ state: "answering", tone: "ok", via: "webhook", routines: "1 of 1 routine answered this week" });
    expect(botHealth({ ...ROW, lastCallOk: false, lastCallStatus: 503 }, [], NOW)).toMatchObject({ state: "webhook failing", tone: "crit", bad: true });
    expect(botHealth({ ...ROW, lastCallOk: false, lastCallStatus: 0 }, [], NOW).why).toContain("didn't reach");
    expect(botHealth(ROW, [answered, unanswered], NOW)).toMatchObject({ state: "not answering", tone: "warn", routines: "1 of 2 routines answered this week" });
    // Sent minutes ago is not yet missed, and not yet answered: a call that landed is not an answer (Dev, 2026-11-27).
    expect(botHealth(ROW, [{ ...unanswered, lastAt: NOW - 10 * MIN }], NOW)).toMatchObject({ state: "reachable", bad: false, why: expect.stringContaining("No answer yet.") });
    expect(botHealth(ROW, [], NOW)).toMatchObject({ state: "reachable", why: expect.stringContaining("No routines this week.") });
    // Its own check-in counts as answering, as for a bot with no webhook.
    expect(botHealth(ROW, [], NOW, { checkedAt: NOW - 2 * MIN })).toMatchObject({ state: "answering", why: "Checks every 15 min · last check 2 min ago" });
    expect(botHealth({ ...ROW, lastCallAt: null, lastCallOk: null, lastCallStatus: null }, [], NOW)).toMatchObject({ state: "not tried", bad: false });
  });

  test("no webhook and no check-ins is not set up", () => {
    expect(botHealth(null, [], NOW)).toMatchObject({ state: "not set up", via: null, bad: true });
    expect(botHealth(null, [], NOW, { reach: "webhook" }).state).toBe("not set up");
  });
});

describe("a bot that checks in", () => {
  test("online until three missed checks, offline after, not checking before the first", () => {
    // Agent mail v2, change 7 (Seyi, 2026-12-05): every check is a heartbeat; three missed checks is offline.
    expect(botHealth(null, [], NOW, { reach: "mail", checkedAt: NOW - 4 * MIN })).toMatchObject({ state: "checking", word: "Online", tone: "ok", via: "check", why: "Last check 4 min ago" });
    expect(botHealth(null, [], NOW, { reach: "mail", checkedAt: NOW - 14 * MIN }).word).toBe("Online");
    expect(CHECK_STALE_MS).toBe(45 * MIN);
    expect(botHealth(null, [], NOW, { reach: "mail", checkedAt: NOW - CHECK_STALE_MS - MIN })).toMatchObject({ state: "stopped checking", word: "Offline", tone: "crit", bad: true, why: expect.stringMatching(/^Missed 3 checks · last check /) });
    expect(botHealth(null, [], NOW, { reach: "mail" })).toMatchObject({ state: "not checking", bad: true, via: "check" });
    expect(botHealth(null, [unanswered], NOW, { reach: "mail", checkedAt: NOW - MIN })).toMatchObject({ state: "not answering", via: "check" });
  });

  test("its card's cadence sets when it goes offline: three of its own checks", () => {
    expect(botHealth(null, [], NOW, { reach: "mail", minutes: 15, checkedAt: NOW - 40 * MIN })).toMatchObject({ word: "Online", why: "Last check 40 min ago" });
    expect(botHealth(null, [], NOW, { reach: "mail", minutes: 15, checkedAt: NOW - 46 * MIN }).word).toBe("Offline");
    expect(botHealth(null, [], NOW, { reach: "mail", minutes: 60, checkedAt: NOW - 2 * 60 * MIN }).word).toBe("Online");
  });

  test("a paused bot is paused, never offline and never a bad state", () => {
    expect(botHealth(null, [], NOW, { reach: "mail", paused: true, checkedAt: NOW - 30 * 24 * 60 * MIN })).toMatchObject({ state: "paused", word: "Paused", tone: "quiet", bad: false });
    expect(botHealth(null, [], NOW, { reach: "mail", paused: true })).toMatchObject({ state: "paused", why: "Paused. It isn't expected to check in." });
    expect(botHealth({ ...ROW, lastCallOk: false, lastCallStatus: 503 }, [], NOW, { paused: true })).toMatchObject({ state: "paused", via: "webhook" });
  });

  test("a check-in counts even where the card says nothing of its reach; a webhook row wins", () => {
    expect(botHealth(null, [], NOW, { checkedAt: NOW - MIN }).state).toBe("checking");
    expect(botHealth(ROW, [], NOW, { reach: "mail", checkedAt: NOW - CHECK_STALE_MS * 3 }).via).toBe("webhook");
  });

  test("the lookups match a bot by its mail name, in the hook list and the check-ins", () => {
    const state = { week: "2026-11-23", routines: [], usage: [], checks: [{ bot: "muse-bot", at: NOW - 2 * MIN }] };
    const lookups = botLookups([ROW], state, NOW);
    expect(lookups.hookRowOf("Grok Bot")).toEqual(ROW);
    expect(lookups.healthOf("Grok Bot")?.state).toBe("reachable");
    expect(lookups.healthOf("Muse Bot", "mail")?.state).toBe("checking");
    expect(lookups.healthOf("Instinct", "mail")?.state).toBe("not checking");
    expect(botLookups(undefined, state, NOW).healthOf("Grok Bot")).toBeUndefined();
  });
});

// projects/legible-messaging-state (Seyi, 2026-12-01): "being able to see in the chart and the bot page how many unread
// or unreplied things". Sabotage: drop `inbox` from `readRoutineState` → the first test fails.
describe("a bot's mail waiting", () => {
  test("the gateway's counts are read by mail name, unread never above unreplied, unknown from an older gateway", () => {
    const state = readRoutineState({ served: true, week: "2026-11-30", routines: [], usage: [], checks: [], inbox: [{ bot: "grok-bot", count: 5, asks: 1, unread: 2 }, { bot: "muse-bot", count: 1, asks: 0, unread: 9 }, { bot: "old-bot", count: 3, asks: 0 }] });
    const lookups = botLookups([ROW], state, NOW);
    expect(lookups.mailOf?.("Grok Bot")).toEqual({ unreplied: 5, unread: 2 });
    expect(lookups.mailOf?.("Muse Bot")).toEqual({ unreplied: 1, unread: 1 });
    expect(lookups.mailOf?.("Old Bot")).toEqual({ unreplied: 3, unread: -1 });
    expect(lookups.mailOf?.("Instinct")).toEqual({ unreplied: 0, unread: 0 });
    expect(botLookups([ROW], "loading", NOW).mailOf?.("Grok Bot")).toBeUndefined();
  });

  test("the words say unread first, only unreplied when all were read or reads aren't known, and nothing for none", () => {
    expect(mailWords({ unreplied: 5, unread: 2 })).toBe("2 unread · 5 unreplied");
    expect(mailWords({ unreplied: 5, unread: 0 })).toBe("5 unreplied");
    expect(mailWords({ unreplied: 3, unread: -1 })).toBe("3 unreplied");
    expect(mailWords({ unreplied: 0, unread: 0 })).toBeNull();
    expect(mailWords(undefined)).toBeNull();
  });
});

// Dev, 2026-12-13: "steve jobs is now context managed bot, so it shouldnt matter how often it checks its mail, it should
// just be that it didnt miss its schedule". Sabotage: drop the managed branch in `botHealth` and the quiet hour reads
// Offline again.
describe("a bot Context runs", () => {
  const managed = { reach: "mail", managedBatch: 15 } as const;

  test("a quiet hour is Online, whatever its old webhook says", () => {
    expect(botHealth(null, [], NOW, { ...managed, checkedAt: NOW - 52 * MIN })).toMatchObject({ state: "checking", word: "Online", bad: false });
    expect(botHealth({ ...ROW, lastCallOk: false, lastCallStatus: 400 }, [], NOW, { ...managed, checkedAt: NOW - 3 * 60 * MIN })).toMatchObject({ word: "Online" });
    expect(botHealth(null, [], NOW, { ...managed, checkedAt: null }).why).toBe("Runs when mail arrives.");
    // Relative within a day, then a clock time (UI guide 8-copy; Urkel's review): never "180 min ago".
    expect(botHealth(null, [], NOW, { ...managed, checkedAt: NOW - 5 * MIN }).why).toBe("Runs when mail arrives · last run 5 min ago");
    expect(botHealth(null, [], NOW, { ...managed, checkedAt: NOW - 3 * 60 * MIN }).why).toBe("Runs when mail arrives · last run 3 hr ago");
    // Never "0 hr ago" just under the hour (Urkel's re-score).
    expect(botHealth(null, [], NOW, { ...managed, checkedAt: NOW - 59.7 * MIN }).why).toBe("Runs when mail arrives · last run 60 min ago");
    expect(botHealth(null, [], NOW, { ...managed, checkedAt: NOW - 60 * MIN }).why).toBe("Runs when mail arrives · last run 1 hr ago");
    const dayOld = botHealth(null, [], NOW, { ...managed, checkedAt: NOW - 26 * 60 * MIN }).why;
    expect(dayOld).not.toMatch(/min ago|hr ago/);
    expect(dayOld).toMatch(/^Runs when mail arrives · last run (yesterday|[A-Z][a-z]{2} \d+)/);
  });

  test("mail unread past its batch window and a run is Offline; an unanswered routine is Not answering", () => {
    expect(botHealth(null, [], NOW, { ...managed, checkedAt: NOW - 90 * MIN, unreadSince: NOW - 44 * MIN }).word).toBe("Online");
    expect(botHealth(null, [], NOW, { ...managed, checkedAt: NOW - 90 * MIN, unreadSince: NOW - 46 * MIN })).toMatchObject({ word: "Offline", tone: "crit", why: expect.stringContaining("Missed a run") });
    expect(botHealth(null, [unanswered], NOW, { ...managed, checkedAt: NOW - 5 * MIN })).toMatchObject({ word: "Not answering" });
  });

  test("the page's lookups pass the oldest unread mail on", () => {
    const state = readRoutineState({ served: true, week: "2026-W48", routines: [], usage: [], checks: [{ bot: "steve-jobs", at: NOW - 90 * MIN }], inbox: [{ bot: "steve-jobs", count: 1, unread: 1, unreadSince: NOW - 50 * MIN }] });
    const health = botLookups([], state, NOW).healthOf("steve-jobs", "mail", { managedBatch: 15 });
    expect(health).toMatchObject({ word: "Offline" });
  });
});
