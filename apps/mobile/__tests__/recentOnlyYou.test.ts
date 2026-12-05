import { describe, expect, test } from "@jest/globals";
import { lastChangeOf } from "../features/console/activity/lastChange";
import type { ActivityEntry } from "../features/console/activity/activity";
import { buildHome, recentLabel, type HomeInput } from "../features/console/home/homeModel";
import { recentItems } from "../features/console/files/palette";

/**
 * Recent shows only what you did (owner, 2026-10-17; boards 1 to 4, option A):
 *
 *  - Each Recent row says what the person did: "You edited 9:12", "You opened Mon".
 *  - ⌘K's untyped search lists the same Recent, saying the same.
 *  - Their agents' work is said on the note instead: "Finance changed this at
 *    9:31" (its bot), else "@nora changed this" (Seyi, 2026-12-05: never the
 *    app's name), only when it was not their own hand.
 *
 * ## Sabotage record
 *
 *  1. `recentLabel` ignores the kind.                → "a row says what they did"
 *  2. `seenKind` dropped in buildHome.               → "Home's recent tiles carry what they did"
 *  3. lastChange speaks for the reader's own edit.   → "their own hand says nothing"
 *  4. lastChange counts a move.                      → "a move is not a change of what it says"
 *  5. lastChange takes the first line, not the newest. → "the newest change speaks"
 */

const at = (h: number, m = 0) => new Date(2026, 9, 17, h, m).getTime();
const NOW = at(12);

function entry(over: Partial<ActivityEntry>): ActivityEntry {
  return { at: new Date(at(9, 31)).toISOString(), kind: "revised", paths: ["a.md"], n: 1, vis: "team", by: "@nora", via: null, note: null, ...over };
}

describe("Recent rows say what you did", () => {
  test("a row says what they did", () => {
    expect(recentLabel("edited", at(9, 12), NOW)).toBe("You edited 9:12");
    expect(recentLabel("opened", at(8, 40), NOW)).toBe("You opened 8:40");
    expect(recentLabel(undefined, at(8, 40), NOW)).toBe("8:40");
  });

  test("Home's recent tiles carry what they did", () => {
    const input: HomeInput = {
      notes: [
        { path: "a.md", updatedAt: NOW, title: "A", lede: null, tags: [] },
        { path: "b.md", updatedAt: NOW, title: "B", lede: null, tags: [] },
      ],
      folders: [],
      shared: new Set(),
      pins: [],
      opened: [],
      recents: [
        { path: "a.md", at: at(9), kind: "edited" },
        { path: "b.md", at: at(8) },
      ],
      tag: null,
      now: NOW,
    } as HomeInput;
    const home = buildHome(input);
    expect(home.recent.map((tile) => [tile.path, tile.seenKind])).toEqual([
      ["a.md", "edited"],
      ["b.md", undefined],
    ]);
  });

  test("⌘K lists the guesses bare, with no line saying when you opened each (owner, 2026-11-04)", () => {
    const items = recentItems(["notes/plan.md", "folder", "todo.md"], []);
    expect(items.map((item) => [item.id, item.snippet])).toEqual([
      ["notes/plan.md", undefined],
      ["todo.md", undefined],
    ]);
  });
});

describe("the note says who changed it last, when it was not you", () => {
  // Seyi, 2026-12-05: their own unbound agent is named as them, never by the app; a bot by its own name.
  test("their own agent is named as its bot, else as them, never by the app", () => {
    expect(lastChangeOf([entry({ via: "Claude" })], "a.md", "@nora", NOW)?.text).toBe("@nora changed this at 9:31");
    expect(lastChangeOf([entry({ via: "Claude", bot: "Finance" })], "a.md", "@nora", NOW)?.text).toBe("Finance changed this at 9:31");
  });

  test("a teammate, or a teammate's AI, is named as theirs", () => {
    expect(lastChangeOf([entry({ by: "@tess" })], "a.md", "@nora", NOW)?.text).toBe("@tess changed this at 9:31");
    // Their AI is named as them, never by the app (Seyi, 2026-12-03).
    expect(lastChangeOf([entry({ by: "@tess", via: "ChatGPT" })], "a.md", "@nora", NOW)?.text).toBe(
      "@tess changed this at 9:31",
    );
  });

  test("their own hand says nothing, the app included", () => {
    expect(lastChangeOf([entry({})], "a.md", "@nora", NOW)).toBeNull();
    expect(lastChangeOf([entry({ via: "Context (this app)" })], "a.md", "@nora", NOW)).toBeNull();
  });

  test("the newest change speaks", () => {
    const older = entry({ via: "Claude", at: new Date(at(8)).toISOString() });
    const mine = entry({ at: new Date(at(10)).toISOString() });
    expect(lastChangeOf([older, mine], "a.md", "@nora", NOW)).toBeNull();
    expect(lastChangeOf([mine, entry({ via: "Tex", at: new Date(at(11)).toISOString() })], "a.md", "@nora", NOW)?.text).toBe(
      "Tex changed this at 11:00",
    );
  });

  test("a move is not a change of what it says, and other notes are not this one", () => {
    expect(lastChangeOf([entry({ via: "Claude", kind: "moved" })], "a.md", "@nora", NOW)).toBeNull();
    expect(lastChangeOf([entry({ via: "Claude", paths: ["b.md"] })], "a.md", "@nora", NOW)).toBeNull();
  });

  test("an earlier day says the day", () => {
    const monday = new Date(2026, 9, 12, 15).toISOString();
    expect(lastChangeOf([entry({ via: "Claude", at: monday })], "a.md", "@nora", NOW)?.text).toBe("@nora changed this on Monday");
  });
});
