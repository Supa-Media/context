/**
 * @jest-environment jsdom
 */

/**
 * A NOTE IS DRAWN AS A NOTE FROM ITS FIRST FRAME.
 *
 * CodeMirror gives the grammar 20ms as a note opens. On a page still starting that ran out before the first line, and
 * a note link showed `##` and `- ` for up to a second before it became a note. Here every look at the clock costs 25ms,
 * so the opening parse always runs out.
 *
 * Sabotage: without `forceParsing` in `parseOpening`, the second expectation fails.
 */

import { afterEach, expect, jest, test } from "@jest/globals";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parseOpening } from "../../features/console/files/livePreview/parseOpening";

afterEach(() => {
  jest.restoreAllMocks();
  document.body.innerHTML = "";
});

test("the grammar has read the opening before anything is painted, however busy the page", () => {
  const doc = "# Title\n\nWords\n\n## Second\n\n- a\n- b\n";
  let now = 0;
  const clock = jest.spyOn(Date, "now").mockImplementation(() => (now += 25));
  const view = new EditorView({ state: EditorState.create({ doc, extensions: [markdown()] }), parent: document.body });
  expect(syntaxTree(view.state).length).toBeLessThan(doc.length);
  clock.mockImplementation(() => now);
  parseOpening(view);
  expect(syntaxTree(view.state).length).toBe(doc.length);
  view.destroy();
});
