import { describe, expect, test } from "@jest/globals";
import { TRANSCRIPT_CAVEAT, TRANSCRIPT_PLACEHOLDER } from "@context/meetings";
import { lacking } from "@context/meetings/saving";
import { fakeSegment } from "../../../features/meetings/capture/fake";

describe("which phrases a finished transcript lacks", () => {
  const row = (id: string, startMs: number, text: string) => fakeSegment(id, startMs, text);
  const all = [row("a", 0, "yes"), row("b", 4_000, "yes exactly that"), row("c", 9_000, "  that is  fine"), row("d", 60_000, "yes")];
  const turns = (...words: string[]) => words.map((text, index) => `**[00:0${index}] Speaker** — ${text}`).join("\n\n");
  test.each<[string, string, string[] | null]>([
    ["none, however the turns were split", turns("yes yes", "exactly that that is", "fine yes"), []],
    ["the short one another begins with", turns("yes exactly that that is fine yes"), ["a"]],
    ["the one in the middle", turns("yes that is fine", "yes"), ["b"]],
    ["the last, said before too", turns("yes yes exactly that that is fine"), ["d"]],
    ["every one, as the app says it", TRANSCRIPT_PLACEHOLDER, ["a", "b", "c", "d"]],
    ["none, among the app's own lines", `${TRANSCRIPT_CAVEAT}\n\n> [!flag] 00:01\n\n${turns("yes yes exactly that that is fine yes")}`, []],
    ["every one, when only a flag was written", "> [!flag] 00:01 — Budget", ["a", "b", "c", "d"]],
    ["nobody can tell: the words were all taken out", "", null],
    ["nobody can tell: the words were taken out around a flag", `${TRANSCRIPT_CAVEAT}\n\n> [!flag] 00:01`, null],
    ["nobody can tell: a line was split", `${turns("yes yes exactly that")}\n\nthat is fine yes`, null],
    ["nobody can tell: a turn was unmarked", `${turns("yes yes exactly that")}\n\n[00:09] Speaker — that is fine yes`, null],
    ["nobody can tell: a word was changed", turns("yes yes exactly this that is fine"), null],
    ["nobody can tell: words were added", turns("yes yes exactly that that is fine yes", "and more"), null],
  ])("%s", (_which, text, ids) => {
    expect(lacking(text, { transcript: all })).toEqual(ids);
  });
  test("of two the same, the one the note never had is missing", () => {
    const twice = { transcript: [row("a", 0, "yes"), row("b", 4_000, "no"), row("c", 9_000, "yes")] };
    expect(lacking(turns("yes"), twice, ["a"])).toEqual(["b", "c"]);
    expect(lacking(turns("yes"), twice, ["c"])).toEqual(["a", "b"]);
    expect(lacking(turns("yes no"), twice, ["a", "b"])).toEqual(["c"]);
  });
  test("one the note had and somebody took out is not named", () => {
    expect(lacking(turns("yes", "that is fine"), { transcript: all }, ["a", "b", "c"])).toEqual(["d"]);
  });
  test("a long meeting of repeated words is read at once", () => {
    const many = Array.from({ length: 3_000 }, (_, n) => row(`s${n}`, n * 1_000, n % 2 ? "yes" : "yes yes"));
    const began = Date.now();
    expect(lacking(turns(many.slice(0, -40).map(({ text }) => text).join(" ")), { transcript: many })).toHaveLength(40);
    expect(Date.now() - began).toBeLessThan(2_000);
  });
});
