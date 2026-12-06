/**
 * WHO CAN READ A MAIL NOTE, SAID BEFORE SENDING (agent mail v2, change 10; Seyi approved 2026-12-05).
 *
 * The words come from the note's own read (`visibility`, `exception`); nothing here evaluates the rules.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - say "Everyone" for a private note and "a private note names owners, never everyone" fails;
 *  - guess an audience for a read that named none and "no answer, no words" fails.
 */

import { describe, expect, test } from "@jest/globals";
import { audienceOfRead, readersLine } from "../features/console/mailPage/readers";

const shared = { slug: "acme", kind: "shared" as const, viewerIsOwner: false };

describe("readersLine", () => {
  test("a team note names the workspace and where the rule came from", () => {
    expect(readersLine({ visibility: "team", exception: false }, shared)).toBe("Everyone in @acme can read this mail · Inherited from its folder");
  });
  test("a private note names owners, never everyone", () => {
    const line = readersLine({ visibility: "private", exception: true }, shared);
    expect(line).toBe("Only the owners of @acme can read this mail · Set on this note");
    expect(line).not.toMatch(/Everyone/);
    expect(readersLine({ visibility: "private", exception: false }, { slug: "nora", kind: "personal", viewerIsOwner: true })).toMatch(/^Only you can read/);
  });
  test("a group or a share list is named as such, with the owners", () => {
    expect(readersLine({ visibility: "@acme-leads", exception: true }, shared)).toBe("Only @acme-leads and the owners can read this mail · Set on this note");
    expect(readersLine({ visibility: "@#list1", exception: true }, shared)).toMatch(/^Only the people it is shared with and the owners/);
  });
  test("an unknown workspace is said without a name", () => {
    expect(readersLine({ visibility: "team", exception: false }, { slug: null, kind: null, viewerIsOwner: false })).toMatch(/^Everyone in this context/);
  });
});

describe("audienceOfRead", () => {
  test("no answer, no words", () => {
    expect(audienceOfRead({})).toBeNull();
    expect(audienceOfRead({ visibility: "" })).toBeNull();
    expect(audienceOfRead({ visibility: 3 })).toBeNull();
    expect(audienceOfRead({ visibility: "team" })).toEqual({ visibility: "team", exception: false });
    expect(audienceOfRead({ visibility: "private", exception: true })).toEqual({ visibility: "private", exception: true });
  });
});
