import { describe, expect, test } from "@jest/globals";
import { Text } from "@codemirror/state";
import { footnoteAt } from "../../features/console/files/livePreview/footnotes";

/** A footnote is a small raised number, and a link is still a link (UI guide 12). */
const at = (source: string, mark: string) => {
  const from = source.indexOf(mark);
  const found = footnoteAt(Text.of(source.split("\n")), from, from + mark.length);
  return found === null ? null : { hidden: found.hidden.map(({ from: a, to: b }) => source.slice(a, b)), answers: found.answers };
};

describe("which links are footnotes", () => {
  test("a mark in a sentence hides its caret and starts no line", () => {
    expect(at("Interviews are recorded.[^1] Always.", "[^1]")).toEqual({ hidden: ["^"], answers: null });
    expect(at("See[^note-a].", "[^note-a]")).toEqual({ hidden: ["^"], answers: null });
  });

  test("the line that answers it hides its colon too", () => {
    expect(at("Body.[^1]\n\n[^1]: Only when everyone agrees.", "[^1]: ".slice(0, 4))).toEqual({ hidden: ["^"], answers: null });
    const source = "Body.\n\n[^1]: Only when everyone agrees.";
    expect(at(source, "[^1]")).toEqual({ hidden: ["^", ":"], answers: 7 });
  });

  test("a link, a wiki link and a caret with words are not footnotes", () => {
    expect(at("[roadmap](roadmap.md)", "[roadmap](roadmap.md)")).toBeNull();
    expect(at("[[^1]]", "[[^1]]")).toBeNull();
    expect(at("[^two words]", "[^two words]")).toBeNull();
  });
});
