/**
 * What a comment thread waits on, as the card, the phone sheet and a project's panel say it (`comments/askState.ts`).
 * Fake names only.
 *
 * Sabotage: letting anyone resolve (`mayResolve` answering true) fails "only whoever asked may resolve it"; reading
 * `untagged` without `commentRoles` fails "a comment that names nobody".
 */

import { describe, expect, test } from "@jest/globals";
import { parseComments } from "@context/shared/src/comments.cjs";
import { askLine, mayResolve, untagged } from "../features/console/files/comments/askState";

const PEOPLE: Record<string, string> = { "@nora": "Nora", "@marlow": "Marlow", "@deckhand-bot": "Deckhand Bot" };
const thread = (...lines: string[]) => parseComments(["Words <!--c:ab12-->here<!--/c:ab12-->.", "", "```comments", 'ab12 "here"', ...lines.map((line, at) => `- 2026-12-27T09:0${at}:00Z ${line}`), "```", ""].join("\n")).threads[0]!;
const says = (viewer: string | null, ...lines: string[]) => askLine(thread(...lines), viewer, (author) => PEOPLE[author] ?? author);

describe("what a thread waits on", () => {
  const ASKED = "@nora: @marlow is the slip free on Friday?";
  const ANSWERED = "@marlow: Yes, all day.";

  test("a tag waits for whoever it names", () => {
    expect(says("@nora", ASKED)).toBe("Waiting on Marlow");
    expect(says("@marlow", ASKED)).toBe("Waiting on you");
    expect(says(null, ASKED)).toBe("Waiting on Marlow");
  });

  test("with no names of its own the line says who as the thread does", () => {
    expect(askLine(thread(ASKED, ANSWERED), "@nora")).toBe("@marlow answered. Resolve it, or ask again.");
  });

  test("two tags wait for both", () => {
    expect(says("@nora", "@nora: @marlow @deckhand-bot can you both look?")).toBe("Waiting on Marlow and Deckhand Bot");
  });

  test("an answer waits for whoever asked", () => {
    expect(says("@nora", ASKED, ANSWERED)).toBe("Marlow answered. Resolve it, or ask again.");
    expect(says("@marlow", ASKED, ANSWERED)).toBe("Waiting for Nora to accept the answer");
  });

  test("asking again waits for the same one", () => {
    expect(says("@marlow", ASKED, ANSWERED, "@nora: And Saturday?")).toBe("Waiting on you");
  });

  test("nothing is said where nobody owes anything", () => {
    expect(says("@nora", "@nora: The slip was painted.")).toBeNull();
    expect(says("@nora", ASKED, ANSWERED, "@nora resolved")).toBeNull();
  });
});

describe("who may resolve", () => {
  const asked = thread("@nora: @marlow is the slip free on Friday?", "@marlow: Yes, all day.");

  test("only whoever asked may resolve it, or an owner", () => {
    expect(mayResolve(asked, "@nora", false)).toBe(true);
    expect(mayResolve(asked, "@marlow", false)).toBe(false);
    expect(mayResolve(asked, "@marlow", true)).toBe(true);
    expect(mayResolve(asked, null, false)).toBe(false);
  });

  test("anyone may resolve one that asks nobody", () => {
    expect(mayResolve(thread("@nora: The slip was painted."), "@marlow", false)).toBe(true);
  });
});

test("a comment that names nobody", () => {
  expect(untagged("Looks good")).toBe(true);
  expect(untagged("Write to nora@example.test")).toBe(true);
  expect(untagged("  ")).toBe(false);
  expect(untagged("@marlow look")).toBe(false);
  expect(untagged("@role:pos-3 look")).toBe(false);
  expect(untagged("@Tex shorten this")).toBe(false);
});
