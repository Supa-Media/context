/** The facts line of a meeting's note, as values (`meetings/page/meetingFacts.ts`). `apps/meetings/words.test.ts` has the list's. */

import { describe, expect, test } from "@jest/globals";
import { noteFacts, peopleLine, startedLine } from "../features/meetings/page/meetingFacts";

const NOW = new Date(2026, 11, 27, 15, 0).getTime();
describe("the line under a meeting's title", () => {
  const started = new Date(2026, 11, 27, 10, 2).toISOString();
  const written = (type: string) => ["---", `type: ${type}`, `started: ${started}`, "duration: 32m", "attendees: [Mara, Jonah]", "---", "", "# Pricing sync"].join("\n");

  test("says when, how long and who, from the note itself", () => {
    expect(noteFacts(written("meeting"), NOW, "en-US")!.replace(/\u202f/g, " ")).toBe("Today, 10:02 AM · 32 min · Mara, Jonah");
  });

  test("and nothing for a note that is not a recorded meeting's", () => {
    expect(noteFacts(written("note"), NOW)).toBeNull();
    expect(noteFacts("---\ntype: meeting\n---\n", NOW)).toBeNull();
    expect(noteFacts("# A note", NOW)).toBeNull();
  });

  test("days and people are said as somebody would", () => {
    expect(startedLine(new Date(2026, 11, 26, 16, 30).toISOString(), NOW, "en-US")).toMatch(/^Yesterday, 4:30/);
    expect(startedLine("not a time", NOW)).toBe("");
    expect(peopleLine(["Mara", " ", "Jonah", "Ife", "Lu", "Sam"])).toBe("Mara, Jonah, Ife and 2 more");
  });
});
