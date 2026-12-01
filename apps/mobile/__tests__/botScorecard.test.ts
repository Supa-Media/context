/**
 * A BOT'S SCORECARD READS IN ITS PANEL, NUMBER BY NUMBER, WITH NO COMBINED SCORE.
 *
 * Seyi, 2026-12-01 (projects/bot-scorecard): "Keep the main Bots page minimal, with detailed statistics and feedback in
 * the selected bot's panel. Do not introduce a combined performance score yet."
 */

import { describe, expect, test } from "@jest/globals";
import { detailRows, feedbackCounts, feedbackIn, headline, readFeedback, readScorecards, spanWords } from "../features/console/files/folderPage/areas/botScorecard";
import { readRoutineState } from "../features/console/files/folderPage/areas/areaRoutines";
import { botLookups } from "../features/console/files/folderPage/areas/botHealth";

const MIN = 60_000;
const NOW = Date.UTC(2026, 11, 1, 17, 0);
const WINDOW = { days: 1, requests: 3, answers: 2, requestsPerDay: 3, answersPerDay: 2, answered: 2, closed: 0, waiting: 1, averageMs: 20 * MIN, medianMs: 10 * MIN, p90Ms: 30 * MIN, notes: 4, routines: 1 };
const CARD = { bot: "grok-bot", open: 1, oldestAt: NOW - 120 * MIN, windows: [WINDOW, { ...WINDOW, days: 7, requestsPerDay: 0.4 }], days: [{ day: "2026-12-01", requests: 3, answers: 2 }] };

describe("reading the gateway's cards", () => {
  test("each field is checked, and a bad one is dropped or zeroed", () => {
    const cards = readScorecards([CARD, { bot: "" }, null, { bot: "speed", open: -2, windows: [{ days: 0 }, { days: 30, medianMs: "soon" }], days: [{ day: "yesterday" }] }]);
    expect(cards).toHaveLength(2);
    expect(cards?.[0]).toEqual(CARD);
    expect(cards?.[1]).toMatchObject({ bot: "speed", open: 0, days: [] });
    expect(cards?.[1].windows).toHaveLength(1);
    expect(cards?.[1].windows[0].medianMs).toBeNull();
  });

  test("an older gateway that sends none says nothing, rather than an empty card", () => {
    expect(readScorecards(undefined)).toBeUndefined();
    const state = readRoutineState({ served: true, week: "w", routines: [], usage: [], checks: [] });
    expect(state && "scorecards" in state).toBe(false);
    const withCards = readRoutineState({ served: true, week: "w", routines: [], usage: [], checks: [], scorecards: [CARD] });
    expect(withCards?.scorecards).toEqual([CARD]);
  });

  test("a bot's card is found by its mail name, whatever its spelling", () => {
    const state = readRoutineState({ served: true, week: "w", routines: [], usage: [], checks: [], scorecards: [CARD] });
    const lookups = botLookups([], state, NOW);
    expect(lookups.scorecardOf?.("Grok Bot")).toEqual(CARD);
    expect(lookups.scorecardOf?.("speed")).toBeUndefined();
  });
});

describe("the words", () => {
  test("spans read as one short word", () => {
    expect(spanWords(null)).toBe("–");
    expect(spanWords(20_000)).toBe("under 1m");
    expect(spanWords(12 * MIN)).toBe("12m");
    expect(spanWords(3 * 60 * MIN)).toBe("3h");
    expect(spanWords(3 * 24 * 60 * MIN)).toBe("3d");
  });

  test("the lead is one number and one line, for the period picked (option D, Dev 2026-12-01)", () => {
    expect(headline(CARD, "day")).toEqual({ typical: "10m", line: "2 of 3 answered today · 1 waiting" });
    expect(headline(CARD, "week").line).toBe("2 of 3 answered this week · 1 waiting");
    // No 30-day window sent: nothing is made up.
    expect(headline(CARD, "month")).toEqual({ typical: "–", line: "No asks this month · 1 waiting" });
    expect(headline({ ...CARD, open: 0, windows: [{ ...WINDOW, requests: 0 }] }, "day")).toEqual({ typical: "–", line: "No asks today" });
  });

  test("the details behind the tap, and no combined score anywhere", () => {
    const rows = detailRows(CARD, "day", NOW);
    expect(rows.map((row) => row.label)).toEqual(["Asks a day", "Average reply", "Slowest 1 in 10", "Closed without reply", "Oldest waiting", "Notes and routines (not scored)"]);
    expect(rows.map((row) => row.value)).toEqual(["3", "20m", "30m", "0", "2h", "5"]);
    expect(detailRows(CARD, "week", NOW)[0].value).toBe("0.4");
    expect(detailRows(CARD, "month", NOW)).toEqual([]);
    expect(rows.some((row) => /score$|rating|overall/i.test(row.label))).toBe(false);
  });
});

describe("kudos and critiques, for the people who run the workspace", () => {
  const GIVEN = { giver: "speed", recipient: "grok-bot", day: "2026-12-01", kind: "kudos", reason: "Fixed it fast", evidence: "areas/ops/mail/speed.md", link: "https://ci.example.test/1", at: 3 };

  test("each field is checked; a bad kind or a link that isn't https is dropped", () => {
    expect(readFeedback(undefined)).toBeUndefined();
    const read = readFeedback([GIVEN, { ...GIVEN, kind: "stars" }, { ...GIVEN, giver: "lee", link: "javascript:alert(1)" }, { ...GIVEN, reason: "" }]);
    expect(read).toHaveLength(2);
    expect(read?.[0]).toEqual(GIVEN);
    expect(read?.[1].link).toBeNull();
  });

  test("a bot's panel gets only what it was given, and a reader the gateway sends none to gets nothing", () => {
    const state = readRoutineState({ served: true, week: "w", routines: [], usage: [], checks: [], feedback: [GIVEN, { ...GIVEN, recipient: "speed", giver: "grok-bot" }] });
    expect(botLookups([], state, NOW).feedbackOf?.("Grok Bot")).toEqual([GIVEN]);
    const reader = readRoutineState({ served: true, week: "w", routines: [], usage: [], checks: [] });
    expect(botLookups([], reader, NOW).feedbackOf?.("Grok Bot")).toBeUndefined();
  });

  test("counted by kind for the period picked, never added into a score", () => {
    const critique = { ...GIVEN, kind: "critique" as const, giver: "lee", at: NOW - 3 * 24 * 60 * MIN };
    const old = { ...GIVEN, giver: "kim", at: NOW - 20 * 24 * 60 * MIN };
    const items = readFeedback([{ ...GIVEN, at: NOW - MIN }, critique, old]) ?? [];
    expect(feedbackCounts(feedbackIn(items, "day", NOW))).toEqual({ kudos: 1, critiques: 0 });
    expect(feedbackCounts(feedbackIn(items, "week", NOW))).toEqual({ kudos: 1, critiques: 1 });
    expect(feedbackIn(items, "month", NOW).map((each) => each.giver)).toEqual(["speed", "lee", "kim"]);
  });
});
