/**
 * THE VIEWING LAYER'S ARITHMETIC — `features/console/activity/activity.ts`.
 *
 * The file's format is proven in the gateway and the control plane. What is
 * proven here is the half a person actually looks at: which row carries a dot,
 * what the foot line says, where the unread marker sits, and what a row reads
 * as.
 *
 * The rules that carry weight are the two that are easy to get subtly wrong and
 * impossible to notice afterwards:
 *
 *  1. **A dot moves inward when a folder is opened.** The obvious
 *     implementation marks every ancestor, which lights the path to the root
 *     permanently and makes the mark mean "this context has notes".
 *  2. **The unread line is a position, not a filter.** Catching up must leave
 *     every row where it was.
 *
 * ## Sabotage record
 *
 * Applied, both activity suites run, reverted. Counts are failing tests across
 * `activity.test.ts` and `activityRender.test.ts` together, 36 in total.
 *
 *   `markedRows` marking every ancestor                   4 failed
 *   `markedRows` marking only the note                    4 failed
 *   `footLabel` ignoring the `counts` fallback            1 failed
 *   `rows` dropping the unread marker                     1 failed
 *   `unseenCount` treating `null` as zero                 1 failed
 *   `targetOf` taking the source of a move                1 failed
 *
 * The two `markedRows` rows are the pair worth reading: the rule has two ways
 * to be wrong and each fails a different four, which is what says the tests
 * describe the rule rather than one side of it.
 */

import { describe, expect, test } from "@jest/globals";
import {
  footLabel,
  hasNewActivity,
  shouldCatchUp,
  markFor,
  markedRows,
  relativeWhen,
  rowText,
  rows,
  targetOf,
  unseenCount,
  unseenNotePaths,
  type ActivityEntry,
} from "../features/console/activity/activity";

const NOW = Date.parse("2026-09-19T17:00:00.000Z");
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

function entry(overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    at: at(-60_000),
    kind: "added",
    paths: ["1-projects/alpha/notes.md"],
    n: 1,
    vis: "team",
    by: "@sayo",
    via: "Claude",
    note: null,
    ...overrides,
  };
}

describe("the dot in the tree", () => {
  const unseen = new Set(["1-projects/alpha/notes.md"]);

  test("marks the nearest collapsed folder", () => {
    expect([...markedRows(unseen, new Set())]).toEqual(["1-projects"]);
  });

  test("moves inward as the tree is opened", () => {
    expect([...markedRows(unseen, new Set(["1-projects"]))]).toEqual([
      "1-projects/alpha",
    ]);
    expect([
      ...markedRows(unseen, new Set(["1-projects", "1-projects/alpha"])),
    ]).toEqual(["1-projects/alpha/notes.md"]);
  });

  test("never lights the whole path at once", () => {
    const marked = markedRows(unseen, new Set(["1-projects"]));
    expect(marked.has("1-projects")).toBe(false);
    expect(marked.size).toBe(1);
  });

  test("a note at the root is marked as itself", () => {
    expect([...markedRows(new Set(["index.md"]), new Set())]).toEqual(["index.md"]);
  });

  test("two notes under one collapsed folder are one dot", () => {
    const marked = markedRows(
      new Set(["1-projects/a.md", "1-projects/b.md"]),
      new Set(),
    );
    expect([...marked]).toEqual(["1-projects"]);
  });
});

describe("what is new to this reader", () => {
  const entries = [entry({ at: at(-60_000) }), entry({ at: at(-7_200_000) })];

  test("everything, for somebody who has never looked", () => {
    expect(unseenCount(entries, null)).toBe(2);
  });

  test("and only what came after, for somebody returning", () => {
    expect(unseenCount(entries, NOW - 600_000)).toBe(1);
  });

  test("nothing, once they have caught up", () => {
    expect(unseenCount(entries, NOW)).toBe(0);
  });

  test("an edit you made in this app is your own hand, not news; your ChatGPT's is", () => {
    const mine = [
      entry({ by: "@seyi", via: "Context (this app)" }),
      entry({ by: "@seyi", via: "ChatGPT" }),
    ];
    expect(unseenCount(mine, null, "@seyi")).toBe(1);
  });

  test("only note paths are offered to the tree", () => {
    const paths = unseenNotePaths(
      [entry({ paths: ["1-projects/triage", "1-projects/backlog/triage"] }), entry()],
      null,
    );
    expect([...paths]).toEqual(["1-projects/alpha/notes.md"]);
  });
});

describe("your own hand", () => {
  const mine = entry({ by: "@me", via: null });
  const myClient = entry({ by: "@me", via: "ChatGPT" });
  const theirs = entry({ by: "@sayo", via: null });

  test("is not news to you, however long ago you last looked", () => {
    expect(unseenCount([mine, theirs], null, "@me")).toBe(1);
  });

  test("but your own client is, because you were not watching it", () => {
    expect(unseenCount([myClient], null, "@me")).toBe(1);
  });

  test("and a console with no name for you counts everything, which is the safe way to be wrong", () => {
    expect(unseenCount([mine, theirs], null, null)).toBe(2);
  });

  test("your own note carries no dot in the tree", () => {
    expect(
      unseenNotePaths([mine], null, "@me").has("1-projects/alpha/notes.md"),
    ).toBe(false);
  });
});

describe("another context's mark", () => {
  test("carries a dot when it moved after you last looked at it", () => {
    expect(hasNewActivity(NOW, NOW - 600_000)).toBe(true);
  });

  test("and none when you are caught up, or it has never moved", () => {
    expect(hasNewActivity(NOW - 600_000, NOW)).toBe(false);
    expect(hasNewActivity(undefined, NOW)).toBe(false);
    expect(hasNewActivity(null, null)).toBe(false);
  });

  test("a context that moved and has never been looked at counts", () => {
    // Somebody was invited and has not opened it. Everything in it is new,
    // which is what an absent marker has to mean — see `unseenCount`.
    expect(hasNewActivity(NOW, undefined)).toBe(true);
  });

  /*
    AND THE HOLE THAT OPENS UNDERNEATH IT.

    `activityAt` is one timestamp for a whole context, so it cannot tell whose
    line it was: a person's own console edit stamps it and lights a dot on
    their own workspace. Inside that context the edit is correctly not news, so
    no foot line appears, so no popover is opened or closed, so `markSeen` is
    never called — and the dot stays lit forever. These are the rule that
    closes it.
  */
  test("being in a context whose newest line is your own catches you up", () => {
    const mine = [entry({ at: at(-60_000), by: "@sayo", via: null })];
    expect(shouldCatchUp(mine, NOW - 600_000, true, "@sayo")).toBe(true);
  });

  test("but one line you have not seen is enough to stay behind", () => {
    const both = [
      entry({ at: at(-60_000), by: "@sayo", via: null }),
      entry({ at: at(-120_000), by: "@morayo", via: "ChatGPT" }),
    ];
    expect(shouldCatchUp(both, NOW - 600_000, true, "@sayo")).toBe(false);
  });

  test("and your own edit through a client is still news to you", () => {
    // The whole point of the feature, in the meeting's words: "ChatGPT changed
    // this and Claude changed this but you don't really see it". A client
    // writing under your name is not your hand on the keyboard.
    const viaClient = [entry({ at: at(-60_000), by: "@sayo", via: "Claude" })];
    expect(shouldCatchUp(viaClient, NOW - 600_000, true, "@sayo")).toBe(false);
  });

  test("a marker already past the newest line writes nothing", () => {
    // Otherwise every visit to a quiet context costs a mutation.
    const mine = [entry({ at: at(-600_000), by: "@sayo", via: null })];
    expect(shouldCatchUp(mine, NOW, true, "@sayo")).toBe(false);
  });

  test("and nothing is decided before the read lands", () => {
    // An empty list is what "not loaded yet" looks like, and treating it as
    // caught up would put out a dot that was telling the truth.
    expect(shouldCatchUp([], NOW - 600_000, true, "@sayo")).toBe(false);
    expect(
      shouldCatchUp([entry({ by: "@sayo", via: null })], NOW - 600_000, false, "@sayo"),
    ).toBe(false);
  });
});

describe("the line at the foot of the tree", () => {
  const counts = "12 notes, 8 folders";

  test("is the note count when there is nothing new", () => {
    expect(footLabel({ unseen: 0, since: NOW, counts, now: NOW })).toBe(counts);
  });

  test("counts one update without pluralising it", () => {
    expect(footLabel({ unseen: 1, since: NOW - 600_000, counts, now: NOW })).toBe(
      "1 update since you looked",
    );
  });

  test("stops counting past fifty", () => {
    expect(footLabel({ unseen: 51, since: NOW - 600_000, counts, now: NOW })).toContain(
      "50+ updates",
    );
  });

  test("names the day for somebody who has been away", () => {
    const since = NOW - 3 * 24 * 60 * 60 * 1000;
    expect(footLabel({ unseen: 4, since, counts, now: NOW })).toBe(
      "4 updates since Wednesday",
    );
  });

  test("says nothing about when, for somebody who has never looked", () => {
    expect(footLabel({ unseen: 4, since: null, counts, now: NOW })).toBe("4 updates");
  });
});

describe("the list", () => {
  const entries = [
    entry({ at: at(-60_000), paths: ["1-projects/new.md"] }),
    entry({ at: at(-26 * 60 * 60 * 1000), paths: ["1-projects/old.md"] }),
  ];

  test("carries a day heading before each day", () => {
    const drawn = rows(entries, null, NOW);
    expect(drawn.filter((row) => row.kind === "day").map((row) => (row as { label: string }).label)).toEqual([
      "Today",
      "Yesterday",
    ]);
  });

  test("labels the marker as a place in the list, not as a time", () => {
    const drawn = rows(entries, NOW - 600_000, NOW);
    const marker = drawn.find((row) => row.kind === "unread");
    expect(marker).toBeDefined();
    expect((marker as { label: string }).label).toBe("Earlier");
  });

  test("puts the unread marker between what is new and what is not", () => {
    const drawn = rows(entries, NOW - 600_000, NOW);
    const kinds = drawn.map((row) => row.kind);
    expect(kinds).toContain("unread");
    // The marker sits after the first entry and before the second — and both
    // entries are still in the list, because catching up is not a filter.
    expect(kinds.indexOf("unread")).toBeGreaterThan(kinds.indexOf("entry"));
    expect(drawn.filter((row) => row.kind === "entry")).toHaveLength(2);
  });

  test("draws no marker when everything is already read", () => {
    expect(rows(entries, NOW, NOW).some((row) => row.kind === "unread")).toBe(false);
  });

  test("draws no marker when everything is new, because it would mark nothing", () => {
    expect(rows(entries, null, NOW).some((row) => row.kind === "unread")).toBe(false);
  });
});

describe("a row", () => {
  test("names the note rather than spending the column on its path", () => {
    const { title, meta } = rowText(entry());
    // Never the app's name (Seyi, 2026-12-03): an unbound client is its person.
    expect(title).toBe("@sayo added notes");
    // The path is not lost, it is demoted: the line above says what, the line
    // below says where, which is the order the tree beside it already uses.
    // And named the way the tree names it: no sort number, no `.md`.
    expect(meta).toBe("projects/alpha");
    expect(title).not.toContain("`");
  });

  test("an edit made in the app reads as the person, never as the app", () => {
    const { title } = rowText(entry({ kind: "revised", by: "@seyi", via: "Context (this app)", paths: ["1-projects/README.md"] }));
    expect(title).toBe("@seyi revised README");
  });

  test("a meeting names the meeting, not the folder it landed in", () => {
    const { title } = rowText(
      entry({ kind: "meeting", paths: ["0-inbox/meetings/2026-09-19-steering.md"], by: null, via: null }),
    );
    expect(title).toBe("A meeting landed: 2026-09-19-steering");
  });

  test("a group of notes names the folder it landed in", () => {
    const { title } = rowText(entry({ n: 3, paths: ["1-projects/fixes/a.md"] }));
    expect(title).toBe("@sayo added 3 notes to fixes");
  });

  test("prefers the agent's own sentence to a folder path", () => {
    expect(rowText(entry({ note: "recorded the rename" })).meta).toBe(
      "recorded the rename",
    );
  });

  test("opens the destination of a move, not the source", () => {
    expect(
      targetOf(entry({ kind: "moved", paths: ["1-projects/a.md", "5-archive/a.md"] })),
    ).toBe("5-archive/a.md");
  });

  test("opens nothing when the thing that changed was a folder", () => {
    expect(targetOf(entry({ kind: "moved", paths: ["1-projects", "5-archive"] }))).toBeNull();
  });

  test("a remembered line counts facts and draws its own mark", () => {
    const row = entry({ kind: "remembered", n: 3, by: "@seyi", via: "Claude", paths: ["3-resources/working-preferences.md"] });
    expect(rowText(row).title).toBe("@seyi remembered 3 facts");
    expect(rowText(entry({ kind: "remembered", n: 1 })).title).toMatch(/remembered 1 fact$/);
    expect(markFor(row)).toBe("remembered");
  });

  test("falls back to a mark it can draw rather than drawing nothing", () => {
    expect(markFor(entry({ kind: "something-a-later-build-invented" }))).toBe("revised");
  });
});

describe("how long ago", () => {
  test("is minutes, then hours, then the weekday, then the date", () => {
    expect(relativeWhen(at(-30_000), NOW)).toBe("just now");
    expect(relativeWhen(at(-4 * 60_000), NOW)).toBe("4 min");
    expect(relativeWhen(at(-5 * 60 * 60_000), NOW)).toBe("5h");
    expect(relativeWhen(at(-3 * 24 * 60 * 60_000), NOW)).toBe("Wed");
    expect(relativeWhen(at(-30 * 24 * 60 * 60_000), NOW)).toBe("20 Aug");
  });
});
