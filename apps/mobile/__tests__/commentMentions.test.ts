/**
 * THE @ LIST SAYS WHERE A MENTION GOES, AND WHO CAN'T GET IT (projects/doc-collaboration, part 1).
 *
 * Tex, then people, then bots, then whoever can't open the note, who can't be picked; a person whose card names a
 * delegate reads "Goes to Grok Bot first"; a mention typed by hand of someone who can't open the note is refused by
 * name; a delegate's reply reads "Billy for Sayo".
 *
 * Sabotage: dropping the `cantOpen` filter from `refusedMentions` fails "a hand-typed mention of someone who can't
 * open the note is refused by name".
 */

import { describe, expect, test } from "@jest/globals";
import { delegateLabel, filterRows, lockedHandles, mentionRows, refusalCopy, refusedMentions, stepActive, withAccess } from "../features/console/files/comments/mentions";
import { mentionDelegatesOf, withDelegates } from "../features/console/files/comments/tex/mentionBots";
import type { Mentionable } from "../features/console/files/comments/tex/contract";

const PEOPLE: Mentionable[] = [
  { handle: "@ada", name: "Ada", cantOpen: true },
  { handle: "@seyi", name: "Seyi", delegate: "Grok Bot" },
  { handle: "@muse-shyoh", name: "Shyoh's Muse", kind: "bot" },
  { handle: "@sayo", name: "Sayo", delegate: "Billy" },
];

describe("the mention list", () => {
  test("Tex, then people, then bots, then who can't open the note, last and not pickable", () => {
    const rows = mentionRows(PEOPLE, true);
    expect(rows.map((row) => row.name)).toEqual(["Tex", "Seyi", "Sayo", "Shyoh's Muse", "Ada"]);
    expect(rows.map((row) => row.hint?.text ?? null)).toEqual([null, "Goes to Grok Bot first", "Goes to Billy first", null, "Can't open this note"]);
    expect(rows.find((row) => row.name === "Ada")).toMatchObject({ disabled: true, hint: { kind: "locked" } });
    expect(rows.find((row) => row.name === "Shyoh's Muse")?.bot).toBe(true);
  });

  test("typing narrows by handle or name; arrow keys skip a row that can't be picked", () => {
    const rows = mentionRows(PEOPLE, true);
    expect(filterRows(rows, "sa").map((row) => row.name)).toEqual(["Sayo"]);
    expect(filterRows(rows, "muse").map((row) => row.name)).toEqual(["Shyoh's Muse"]);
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
    expect(refusedMentions("@seyi and @sayo, thoughts?", PEOPLE)).toEqual([]);
    expect(refusedMentions("mail ada@example.test", PEOPLE)).toEqual([]);
    expect(refusalCopy(["Ada"])).toEqual({ lead: "Ada can't open this note.", hint: "Share the note with Ada first, or take the mention out." });
    expect(refusalCopy(["Ada", "Bo"])?.lead).toBe("Ada and Bo can't open this note.");
    expect(refusalCopy([])).toBeNull();
  });

  test("the gateway's mention check marks the people it refused, and only people", () => {
    const answer = { served: true, names: [{ name: "@ada", kind: "person", ok: false }, { name: "@seyi", kind: "person", ok: true }, { name: "@grok-bot", kind: "bot", ok: false }] };
    const locked = lockedHandles(answer);
    expect([...locked]).toEqual(["ada"]);
    const marked = withAccess([{ handle: "@ada", name: "Ada" }, { handle: "@seyi", name: "Seyi" }], locked);
    expect(marked.map((each) => each.cantOpen === true)).toEqual([true, false]);
    expect(lockedHandles(null).size).toBe(0);
    expect(lockedHandles({ names: "no" }).size).toBe(0);
  });
});

describe("delegates", () => {
  test("a delegate's reply reads as the bot, for the person", () => {
    expect(delegateLabel("Billy for @sayo")).toEqual({ name: "Billy", forWhom: "Sayo" });
    expect(delegateLabel("Grok Bot for @seyi")).toEqual({ name: "Grok Bot", forWhom: "Seyi" });
    expect(delegateLabel("@john")).toEqual({ name: "@john", forWhom: null });
    expect(delegateLabel("Ready for launch")).toEqual({ name: "Ready for launch", forWhom: null });
  });

  test("a person card's delegate names the bot as its card draws it", () => {
    const note = (path: string, properties: Record<string, string>) => ({ path, properties });
    const delegates = mentionDelegatesOf(
      "areas",
      [note("areas/people/seyi.md", { kind: "person", delegate: "grok-bot" }), note("areas/people/sayo.md", { delegate: "billy" }), note("areas/people/ada.md", {}), note("areas/people/x/deep.md", { delegate: "grok-bot" })],
      [{ handle: "@grok-bot", name: "Grok Bot", kind: "bot" }],
    );
    expect([...delegates]).toEqual([
      ["seyi", "Grok Bot"],
      ["sayo", "billy"],
    ]);
    const people = withDelegates([{ handle: "@seyi", name: "Seyi" }, { handle: "@ada", name: "Ada" }], delegates);
    expect(people.map((each) => each.delegate ?? null)).toEqual(["Grok Bot", null]);
  });
});
