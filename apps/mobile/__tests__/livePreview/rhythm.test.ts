import { describe, expect, test } from "@jest/globals";
import { fenceLines } from "../../features/console/files/livePreview/fences";
import { orderedMarks } from "../../features/console/files/livePreview/lists";
import { GAPS, rhythmLines } from "../../features/console/files/livePreview/rhythm";
import { titleRange } from "../../features/console/files/livePreview/titleRange";
import { decorationsFor, livePreviewStyles, stateFor } from "./fixtures";

/**
 * THE AIR BETWEEN BLOCKS (UI guide 12, Quiet).
 *
 * A blank line used to be a whole line of type wherever it stood, so a heading
 * floated as far from its own text as from the text before it.
 */

/** Every gap and space as `line number: kind size`. */
function rhythm(doc: string, caret = 0): string[] {
  const state = stateFor(doc, caret);
  const title = titleRange(state);
  return rhythmLines(state, 0, title === null ? null : title.to).map(
    (line) => `${state.doc.lineAt(line.from).number}: ${line.kind} ${line.size}`,
  );
}

describe("a blank line is drawn at the gap it stands for", () => {
  test("16 between paragraphs, 32 over a heading and 16 under it", () => {
    expect(rhythm("one\n\ntwo\n\n## Part\n\nthree")).toEqual(["2: gap 16", "4: gap 32", "6: gap 16"]);
  });

  test("a small heading sits closer to what it names than to what came before", () => {
    expect(rhythm("one\n\n### Part\n\ntwo")).toEqual(["2: gap 24", "4: gap 8"]);
  });

  test("a quote and a rule stand 24 clear on both sides", () => {
    expect(rhythm("one\n\n> said\n\ntwo\n\n---\n\nthree")).toEqual([
      "2: gap 24",
      "4: gap 24",
      "6: gap 24",
      "8: gap 24",
    ]);
  });

  test("the title brings a plain gap, because the details line hangs under it", () => {
    expect(rhythm("# Name\n\n## Part")).toEqual(["2: gap 16"]);
  });

  test("only the first blank line of a run is short, so Enter always adds a line", () => {
    expect(rhythm("one\n\n\n\ntwo")).toEqual(["2: gap 16"]);
    expect(rhythm("one\n\n")).toEqual([]);
  });

  test("blocks with no blank line between them get the same air as padding", () => {
    expect(rhythm("one\n\n## Part\ntext")).toEqual(["2: gap 32", "4: space 16"]);
  });

  test("the caret changes nothing: a gap that opened under it would move the page", () => {
    const doc = "one\n\n## Part\n\ntwo\n\n- a\n- b";
    for (let at = 0; at <= doc.length; at += 1) expect(rhythm(doc, at)).toEqual(rhythm(doc));
  });
});

describe("list items sit 8 apart", () => {
  test("as padding when they are on neighbouring lines", () => {
    expect(rhythm("- a\n- b\n  - c")).toEqual(["2: space 8", "3: space 8"]);
  });

  test("and as a short blank line when the author left one, never both", () => {
    expect(rhythm("- a\n\n- b")).toEqual(["2: gap 8"]);
  });

  test("a blank line inside code in a list is the code's own", () => {
    expect(rhythm("- a\n\n  ```\n  x\n\n  y\n  ```")).toEqual(["2: gap 8"]);
  });
});

describe("what the drawing says", () => {
  const classes = (doc: string, caret = 0) => {
    const state = stateFor(doc, caret);
    const out: string[] = [];
    decorationsFor(state).between(0, state.doc.length, (_from, _to, value) => {
      const name = (value.spec as { class?: string }).class;
      if (name !== undefined) out.push(name);
    });
    return out;
  };

  test("every size has a rule in the sheet, for the gap and for the space", () => {
    for (const size of GAPS) {
      expect(livePreviewStyles).toContain(`.cm-lp-gap-${size} { line-height: ${size}px; }`);
      expect(livePreviewStyles).toContain(`.cm-line.cm-lp-space-${size} { padding-top: ${size}px; }`);
    }
  });

  test("the lines carry the classes", () => {
    expect(classes("one\n\ntwo")).toContain("cm-lp-gap cm-lp-gap-16");
    expect(classes("- a\n- b")).toContain("cm-lp-space cm-lp-space-8");
  });

  test("a rule is a hairline until the caret is on it, on a line of one height", () => {
    expect(classes("one\n\n---\n\ntwo")).toContain("cm-lp-hr cm-lp-hr-drawn");
    expect(classes("one\n\n---\n\ntwo", 6)).toContain("cm-lp-hr");
  });

  test("a number's room and its wrapped lines' indent are one sum", () => {
    expect(orderedMarks(stateFor("9. a\n10. b")).map((mark) => mark.width)).toEqual([24, 32]);
  });
});

describe("a code block is one box", () => {
  const box = (doc: string) => fenceLines(stateFor(doc)).map((line) => line.className);

  test("a head, the code and a tail", () => {
    expect(box("```yaml\na: 1\n```")).toEqual([
      "cm-lp-fence-line cm-lp-fence-head",
      "cm-lp-fence-line",
      "cm-lp-fence-line cm-lp-fence-tail",
    ]);
  });

  test("a block still being typed ends on its code, not on a fence it does not have", () => {
    expect(box("```\na")).toEqual(["cm-lp-fence-line cm-lp-fence-head", "cm-lp-fence-line cm-lp-fence-open"]);
  });
});
