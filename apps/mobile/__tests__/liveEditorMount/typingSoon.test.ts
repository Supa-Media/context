/**
 * @jest-environment jsdom
 */

/**
 * A note about to be typed in is drawn as one from the start.
 *
 * It opens read-only while its shared document is fetched, and used to be
 * drawn as a reader's until then: a csv block, a form and the tip under a long
 * table each changed size when typing was let in, moving everything below.
 *
 * Sabotage: a `drawnForTyping` that is only `!readOnly` fails every "looks the
 * same" case; wiring the cells by `live` instead of `canEdit` fails "nothing
 * can be typed into it yet".
 */
import { describe, expect, test } from "@jest/globals";
import { mount, viewIn } from "./fixtures";

const CSV = "Before.\n\n```csv\nName,Owner\nAlpha,Ada\n```\n\nAfter.\n";
const FORM = "Before.\n\n```form\nid: ideas\nresponses: ideas-responses.md\nsubmit: member\nfields:\n  - { name: title, type: line, max: 120, required: true }\n```\n";
const PIPES = "Before.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| short |\n";
const LONG = `Before.\n\n| a | b |\n|---|---|\n${Array.from({ length: 60 }, (_, i) => `| ${i} | x |`).join("\n")}\n`;

/** The note's elements, without what only says it can be typed into. */
const shape = (box: HTMLElement) => {
  const copy = box.querySelector(".cm-content")!.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("*").forEach((el) => {
    for (const name of ["contenteditable", "spellcheck", "aria-label", "tabindex"]) el.removeAttribute(name);
    el.classList.remove("cm-lp-grid-soon", "cm-lp-grid-cell");
  });
  return copy.innerHTML.replace(/ class=""/g, "");
};

describe("a note about to be typed in", () => {
  test.each([["a csv block", CSV], ["a form", FORM], ["a table", PIPES], ["a long table and its tip", LONG]])(
    "%s looks the same before and after typing is let in",
    (_name, value) => {
      const m = mount({ value, editable: false, typingSoon: true });
      const before = shape(m.container);
      m.update({ editable: true, typingSoon: false });
      expect(shape(m.container)).toBe(before);
      m.unmount();
    },
  );

  test("a reader's csv block and form are drawn as they always were", () => {
    const csv = mount({ value: CSV, editable: false });
    expect(csv.container.querySelector(".cm-lp-csv-fence")).not.toBeNull();
    csv.unmount();
    const form = mount({ value: FORM, editable: false });
    expect(form.container.querySelector(".cm-lp-form")).not.toBeNull();
    // Told a moment later that this person may type here: the form gives way at once.
    form.update({ typingSoon: true });
    expect(form.container.querySelector(".cm-lp-form")).toBeNull();
    form.unmount();
  });

  test("nothing can be typed into it yet, in a cell or outside one", () => {
    const m = mount({ value: CSV, editable: false, typingSoon: true });
    expect(m.container.querySelectorAll('td[contenteditable="true"], th[contenteditable="true"]')).toHaveLength(0);
    const view = viewIn(m.container);
    view.dispatch({ changes: { from: 0, insert: "lost" } });
    expect(view.state.doc.toString()).toBe(CSV);
    expect(m.changes).toEqual([]);

    m.update({ editable: true, typingSoon: false });
    expect(m.container.querySelectorAll('td[contenteditable="true"]')).toHaveLength(2);
    m.unmount();
  });
});
