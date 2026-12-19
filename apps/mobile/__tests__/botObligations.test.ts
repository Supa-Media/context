/**
 * A BOT'S OBLIGATIONS, FROM THE GATEWAY'S OBLIGATION LOG, READ FIELD BY FIELD (SUPA-255).
 *
 * Seyi, 2026-12-18: "we need to tell who's more overloaded than who, and which bots might need to have their
 * environment fixed, and which bots need their work split up". The panel shows the log's numbers and its flags as
 * hints; nothing is reassigned by them.
 */

import { describe, expect, test } from "@jest/globals";
import { FLAG_WORDS, obligationRows, obligationsOf, readObligations, spanWords } from "../features/console/files/folderPage/areas/botObligations";
import { readRoutineState } from "../features/console/files/folderPage/areas/areaRoutines";
import { botLookups } from "../features/console/files/folderPage/areas/botHealth";

const HOUR = 3_600_000;
const ROW = { bot: "ada-bot", positions: ["pos-1"], opened: 4, fulfilled: 3, cleared: 1, reassigned: 0, stale: 0, open_backlog: 2, oldest_open_ms: 30 * HOUR, median_ms: HOUR, p95_ms: 5 * HOUR, flags: ["stalled", "made-up"] };

describe("reading the gateway's obligation log", () => {
  test("each field is checked, an unknown flag dropped, a bad row skipped", () => {
    const read = readObligations({ "24h": [ROW, { bot: "" }, null, { bot: "kit-bot", opened: -1, median_ms: "soon" }], "7d": [] });
    expect(read?.day).toHaveLength(2);
    expect(read?.day[0]).toEqual({ bot: "ada-bot", opened: 4, fulfilled: 3, cleared: 1, reassigned: 0, stale: 0, open: 2, oldestOpenMs: 30 * HOUR, medianMs: HOUR, p95Ms: 5 * HOUR, flags: ["stalled"] });
    expect(read?.day[1]).toMatchObject({ bot: "kit-bot", opened: 0, medianMs: null });
    expect(read?.week).toEqual([]);
  });

  test("an older gateway that sends none says nothing", () => {
    expect(readObligations(undefined)).toBeUndefined();
    expect(readObligations([])).toBeUndefined();
    expect(readRoutineState({ served: true, week: "w", routines: [], usage: [], checks: [] })?.obligations).toBeUndefined();
  });

  test("the routine state carries it, and a bot's lookup finds its own rows by its mail name", () => {
    const state = readRoutineState({ served: true, week: "w", routines: [], usage: [], checks: [], obligations: { "24h": [ROW], "7d": [{ ...ROW, opened: 9 }] } });
    expect(state?.obligations?.week[0].opened).toBe(9);
    const found = botLookups([], state ?? null, 0).obligationsOf?.("Ada Bot");
    expect(found).toBeDefined();
    expect(obligationsOf(found?.windows, "day", found?.same ?? (() => false))?.fulfilled).toBe(3);
    expect(obligationsOf(found?.windows, "day", () => false)).toBeUndefined();
  });

  test("the panel's rows and flag words", () => {
    const entry = readObligations({ "24h": [ROW] })!.day[0];
    expect(obligationRows(entry)).toEqual([
      { label: "Fulfilled", value: "3" },
      { label: "Opened", value: "4" },
      { label: "Still open", value: "2 (oldest 30h)" },
      { label: "Time to fulfil", value: "1h typical · 5h p95" },
      { label: "Cleared · handed on · stale", value: "1 · 0 · 0" },
    ]);
    expect(spanWords(null)).toBe("–");
    expect(spanWords(5 * 60_000)).toBe("5m");
    expect(spanWords(72 * HOUR)).toBe("3d");
    expect(Object.keys(FLAG_WORDS).sort()).toEqual(["overloaded", "silent", "split", "stalled"]);
  });
});
