/**
 * THE @ LIST SAYS WHERE A MENTION GOES, AND WHO CAN'T GET IT (projects/doc-collaboration, part 1).
 *
 * Tex, then people, then bots, then whoever can't open the note, who can't be picked; a person whose card names a
 * delegate reads "Goes to Grok Bot first"; a mention typed by hand of someone who can't open the note is refused by
 * name; a delegate's reply reads "Billy for Tess".
 *
 * Sabotage: dropping the `cantOpen` filter from `refusedMentions` fails "a hand-typed mention of someone who can't
 * open the note is refused by name".
 */

import { describe, expect, test } from "@jest/globals";
import { delegateLabel, filterRows, mentionRows, refusalCopy, refusedMentions, stepActive } from "../features/console/files/comments/mentions";
import { mentionDelegatesOf, withDelegates } from "../features/console/files/comments/tex/mentionBots";
import type { Mentionable } from "../features/console/files/comments/tex/contract";

const PEOPLE: Mentionable[] = [
  { handle: "@ada", name: "Ada", cantOpen: true },
  { handle: "@nora", name: "Nora", delegate: "Grok Bot" },
  { handle: "@muse-wren", name: "Wren's Muse", kind: "bot" },
  { handle: "@tess", name: "Tess", delegate: "Billy" },
];

describe("the mention list", () => {
  test("Tex, then people, then bots, then who can't open the note, last and not pickable", () => {
    const rows = mentionRows(PEOPLE, true);
    expect(rows.map((row) => row.name)).toEqual(["Tex", "Nora", "Tess", "Wren's Muse", "Ada"]);
    expect(rows.map((row) => row.hint?.text ?? null)).toEqual([null, "Goes to Grok Bot first", "Goes to Billy first", null, "Can't open this note"]);
    expect(rows.find((row) => row.name === "Ada")).toMatchObject({ disabled: true, hint: { kind: "locked" } });
    expect(rows.find((row) => row.name === "Wren's Muse")?.bot).toBe(true);
  });

  test("typing narrows by handle or name; arrow keys skip a row that can't be picked", () => {
    const rows = mentionRows(PEOPLE, true);
    expect(filterRows(rows, "tes").map((row) => row.name)).toEqual(["Tess"]);
    expect(filterRows(rows, "muse").map((row) => row.name)).toEqual(["Wren's Muse"]);
    const tail = filterRows(rows, "");
    const last = tail.length - 1;
    // From the bot, down wraps past Ada (disabled) to Tex.
    expect(stepActive(tail, last - 1, 1)).toBe(0);
    expect(stepActive(tail, 0, -1)).toBe(last - 1);
    expect(stepActive(filterRows(rows, "ada"), -1, 1)).toBe(-1);
  });
});

describe("the refusal at write time", () => {
  test("a hand-typed mention of someone who can't open the note is refused by name", () => {
    expect(refusedMentions("@Ada does this match the brief?", PEOPLE)).toEqual(["Ada"]);
    expect(refusedMentions("@nora and @tess, thoughts?", PEOPLE)).toEqual([]);
    expect(refusedMentions("mail ada@example.test", PEOPLE)).toEqual([]);
    expect(refusalCopy(["Ada"])).toEqual({ lead: "Ada can't open this note.", hint: "Share the note with Ada first, or take the mention out." });
    expect(refusalCopy(["Ada", "Bo"])?.lead).toBe("Ada and Bo can't open this note.");
    expect(refusalCopy([])).toBeNull();
  });
});

describe("delegates", () => {
  test("a delegate's reply reads as the bot, for the person", () => {
    expect(delegateLabel("Billy for @tess")).toEqual({ name: "Billy", forWhom: "Tess" });
    expect(delegateLabel("Grok Bot for @nora")).toEqual({ name: "Grok Bot", forWhom: "Nora" });
    expect(delegateLabel("@john")).toEqual({ name: "@john", forWhom: null });
    expect(delegateLabel("Ready for launch")).toEqual({ name: "Ready for launch", forWhom: null });
  });

  test("a person card's delegate names the bot as its card draws it", () => {
    const note = (path: string, properties: Record<string, string>) => ({ path, properties });
    const delegates = mentionDelegatesOf(
      "areas",
      [note("areas/people/nora.md", { kind: "person", delegate: "grok-bot" }), note("areas/people/tess.md", { delegate: "billy" }), note("areas/people/ada.md", {}), note("areas/people/x/deep.md", { delegate: "grok-bot" })],
      [{ handle: "@grok-bot", name: "Grok Bot", kind: "bot" }],
    );
    expect([...delegates]).toEqual([
      ["nora", "Grok Bot"],
      ["tess", "billy"],
    ]);
    const people = withDelegates([{ handle: "@nora", name: "Nora" }, { handle: "@ada", name: "Ada" }], delegates);
    expect(people.map((each) => each.delegate ?? null)).toEqual(["Grok Bot", null]);
  });
});
