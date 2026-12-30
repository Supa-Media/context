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
import { asTyped, delegateLabel, filterRows, mentionQuery, mentionRows, refusalCopy, refusedMentions, stepActive, unlistedMentions, unreachedCopy } from "../features/console/files/comments/mentions";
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

describe("a name nobody here has", () => {
  test("the word being typed keeps its dashes and inner dots, and ends at a space or a full stop", () => {
    expect(mentionQuery("ask @")).toBe("");
    expect(mentionQuery("ask @grok-")).toBe("grok-");
    expect(mentionQuery("ask @grok-bot")).toBe("grok-bot");
    expect(mentionQuery("ask @j.lin")).toBe("j.lin");
    expect(mentionQuery("(@nor")).toBe("nor");
    expect(mentionQuery("ask @-")).toBeNull();
    expect(mentionQuery("ask @nora.")).toBeNull();
    expect(mentionQuery("ask @nora ")).toBeNull();
    expect(mentionQuery("mail ada@example")).toBeNull();
  });

  test("only finished tags that aren't in the list are asked about", () => {
    const at = (text: string) => unlistedMentions(text, PEOPLE, text.length);
    expect(at("@steve")).toEqual([]);
    expect(at("@steve hi")).toEqual(["steve"]);
    expect(at("@nora and @Tex and @muse-wren, hi")).toEqual([]);
    expect(at("@muse same with @ste")).toEqual(["muse"]);
    // Typed after a bracket, or on the way to a position, it is not finished either.
    expect(at("(@ste")).toEqual([]);
    expect(at("@role:")).toEqual([]);
    expect(at("@role:cto hi")).toEqual([]);
  });

  test("the line names each as typed", () => {
    expect(asTyped("hi @j.lin, look", "j-lin")).toBe("j.lin");
    expect(unreachedCopy([], PEOPLE)).toBeNull();
    expect(unreachedCopy(["steve"], PEOPLE)).toBe("No one here is called @steve.");
    expect(unreachedCopy(["steve", "jo"], PEOPLE)).toBe("No one here is called @steve or @jo.");
  });

  test("part of a name is answered with the tag that reaches them, never with nobody alone", () => {
    expect(unreachedCopy(["muse"], PEOPLE)).toBe("No one here is called @muse. Did you mean @muse-wren?");
    expect(unreachedCopy(["steve", "Wren"], PEOPLE)).toBe("No one here is called @steve or @Wren. Did you mean @muse-wren?");
    // A long list of matches never passes for the whole of it.
    const many = ["a", "b", "c", "d"].map((each) => ({ handle: `@steve-${each}`, name: `Steve ${each}` }));
    expect(unreachedCopy(["steve"], many.slice(0, 3))).toBe("No one here is called @steve. Did you mean @steve-a, @steve-b or @steve-c?");
    expect(unreachedCopy(["steve"], many)).toBe("No one here is called @steve. Did you mean @steve-a, @steve-b, @steve-c or someone else?");
    // Never someone who can't open the note.
    expect(unreachedCopy(["ad"], PEOPLE)).toBe("No one here is called @ad.");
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
