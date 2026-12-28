import { describe, expect, test } from "@jest/globals";
import { headingsIn } from "../../features/console/files/liveEditorWeb/reach";
import { noteLine } from "../../features/console/phoneShell/noteLine";
import { openThreads, withEvent } from "../../features/console/phoneShell/noteThreads";
import { changedWords, howLongAgo, underDay } from "../../features/console/phoneShell/when";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(24, 14, 0);

describe("when a note changed, on a phone", () => {
  test("under a day's heading it is the clock, by twelve hours", () => {
    expect(underDay(at(24, 11, 20), NOW)).toBe("11:20 AM");
    expect(underDay(at(24, 0, 5), NOW)).toBe("12:05 AM");
    expect(underDay(at(23, 16, 30), NOW)).toBe("4:30 PM");
  });
  test("earlier in the week it is the day, and before that the date", () => {
    expect(underDay(at(21, 9), NOW)).toBe("Mon");
    expect(underDay(at(10, 9), NOW)).toBe("Dec 10");
    expect(underDay(new Date(2025, 5, 3).getTime(), NOW)).toBe("Jun 3, 2025");
  });
  test("a pinned note, with no heading over it, says how long ago", () => {
    expect(howLongAgo(NOW - 20_000, NOW)).toBe("now");
    expect(howLongAgo(NOW - 2 * 60_000, NOW)).toBe("2m");
    expect(howLongAgo(at(24, 12, 55), NOW)).toBe("1h");
    expect(howLongAgo(at(23, 23, 50), NOW)).toBe("Yesterday");
    expect(howLongAgo(at(18, 9), NOW)).toBe("Dec 18");
  });
  test("an open note says the day and the clock", () => {
    expect(changedWords(at(24, 13, 5), NOW)).toBe("Changed today, 1:05 PM");
    expect(changedWords(at(23, 9), NOW)).toBe("Changed yesterday, 9:00 AM");
    expect(changedWords(at(2, 9), NOW)).toBe("Changed Dec 2");
  });
});

describe("the line under an open note's name", () => {
  test("says where it is kept, then when it changed", () => {
    expect(noteLine("1-projects/harbor-refit/Plan.md", at(24, 13, 5), NOW)).toBe("projects / harbor-refit · Changed today, 1:05 PM");
  });
  test("leaves out what is not known", () => {
    expect(noteLine("Plan.md", undefined, NOW)).toBe("");
    expect(noteLine("areas/Rota.md", undefined, NOW)).toBe("areas");
    expect(noteLine("Plan.md", at(24, 13, 5), NOW)).toBe("Changed today, 1:05 PM");
  });
});

const NOTE = [
  "# Plan",
  "",
  "We keep <!--c:bb22-->about $400 of room<!--/c:bb22--> and found <!--c:aa11-->rot in four beams<!--/c:aa11-->.",
  "",
  "```comments",
  'aa11 "rot in four beams"',
  "- 2026-12-24T16:48:00Z @lin: Is the fifth safe?",
  "",
  'bb22 "about $400 of room"',
  "- 2026-12-23T16:48:00Z @sam: Keep some for fixings.",
  "```",
  "",
].join("\n");

describe("the comments on an open note", () => {
  test("are listed in the order their words come in the note", () => {
    expect(openThreads(NOTE).map((thread) => thread.id)).toEqual(["bb22", "aa11"]);
  });
  test("a reply is added to its thread", () => {
    const next = withEvent(NOTE, "aa11", "@ada", "It is, I checked.");
    expect(typeof next).toBe("object");
    expect((next as { text: string }).text).toContain("@ada: It is, I checked.");
    expect(openThreads((next as { text: string }).text)).toHaveLength(2);
  });
  test("a resolved thread leaves the list", () => {
    const next = withEvent(NOTE, "aa11", "@ada", null) as { text: string };
    expect(openThreads(next.text).map((thread) => thread.id)).toEqual(["bb22"]);
  });
  test("a thread that is not there is refused in words", () => {
    expect(typeof withEvent(NOTE, "zz", "@ada", "Hello")).toBe("string");
  });
});

describe("a note's outline", () => {
  const lines = (text: string) => {
    let from = 0;
    return text.split("\n").map((line) => {
      const row = { text: line, from };
      from += line.length + 1;
      return row;
    });
  };
  test("is its headings, with their marks taken off", () => {
    expect(headingsIn(lines("# Plan\n\n## Why *now*\ntext\n### `Costs` ##"))).toEqual([
      { text: "Plan", level: 1, at: 0 },
      { text: "Why now", level: 2, at: 8 },
      { text: "Costs", level: 3, at: 26 },
    ]);
  });
  test("leaves out a heading inside a code block", () => {
    expect(headingsIn(lines("## One\n```\n# not this\n```\n~~~\n## nor this\n~~~\n## Two")).map((heading) => heading.text)).toEqual(["One", "Two"]);
  });
});
