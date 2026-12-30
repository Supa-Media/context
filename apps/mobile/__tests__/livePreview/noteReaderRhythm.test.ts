/**
 * THE QUICK COPY SPACES A NOTE AS THE EDITOR DOES.
 *
 * `public/note-reader-text.js` reads a note's lines by itself, with no grammar, and puts the air between them that
 * `livePreview/rhythm.ts` would. A gap it gets wrong moves every line below it when the editor takes over, so the two
 * are compared here on the same notes, line by line: the air, and where each list line's words start.
 */

import { describe, expect, test } from "@jest/globals";
import { hangingIndents } from "../../features/console/files/livePreview/lists";
import { rhythmLines } from "../../features/console/files/livePreview/rhythm";
import { titleRange } from "../../features/console/files/livePreview/titleRange";
import { stateFor } from "./fixtures";

const reader = require("../../public/note-reader-text.js") as { textHtml(body: string): string };

function editor(note: string) {
  const state = stateFor(note, 0);
  return {
    air: rhythmLines(state, 0, titleRange(state)?.to ?? null).map((line) => `${line.kind}-${line.size}`),
    // A blank line's own indent has nothing on it to move.
    hang: hangingIndents(state).filter((line) => state.doc.lineAt(line.from).text.trim() !== "").map((line) => `${line.indent} ${line.marker > 0 ? `${line.marker}px` : `${line.lead / 4}em`}`),
  };
}

function copy(note: string) {
  const html = reader.textHtml(note);
  return {
    air: [...html.matchAll(/nr-((?:gap|space)-\d+)/g)].map((match) => match[1]),
    hang: [...html.matchAll(/data-hang="([^"]+)"/g)].map((match) => match[1]),
  };
}

const NOTES: Record<string, string> = {
  "headings and paragraphs": "# Title\n\nOne\ntwo\n\n\nThree\n\n## Second\n\nFour\n\n### Third\n\nFive\n\n#### Fourth\n\n- a\n",
  "headings with no blank line": "# Title\nOne\n## Second\nTwo\n### Third\nThree\n## Fourth\n### Fifth\n",
  "a title and then a heading": "\n# Title\n\n## Second\n\nWords",
  "no title": "Words\n\n# Late title\n\nMore",
  "a list, tight and loose": "Intro\n\n- a\n- b\n  - c\n  - d\n- e\n\n- f\n\n\n- g\n\nAfter",
  "a list right under words": "Intro\n- a\n- b\nafter\n\nAfter",
  "a list item wrapped by hand": "- a\n b\n\n1. c\n  d\n- e\n  - f\n   g\n  h\ni",
  "numbers": "1. a\n2. b\n   - inner\n   carried on\n\n   more of b\n3. c\n10. d\n\nAfter",
  "tasks": "- [ ] a\n- [x] b\n  - [ ] c\n- plain\n\nAfter",
  "bullets, then numbers": "- a\n- b\n\n1. c\n2. d",
  "a quote and a callout": "One\n\n> q\n> r\n\nTwo\n\n> [!note] A\n> b\n\n## H\n\n> s\n\n- a",
  "a rule": "One\n\n---\n\nTwo\n\n***\n\n## H",
  "code": "One\n\n```js\nlet a;\n\nlet b;\n```\n\nTwo\n```\nx\n```\nThree\n\n## H\n\n```\ny\n```",
  "a table": "One\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nTwo\n\n## H\n\n| a |\n|---|\n| 1 |\n\n## I\n\n> q\n\n| a |\n|---|\n| 1 |\n",
  "code in a list": "- a\n\n  words\n- b\n\nAfter\n",
};

describe("the air between a note's blocks, and its lists' indents", () => {
  for (const [name, note] of Object.entries(NOTES)) {
    test(name, () => expect(copy(note)).toEqual(editor(note)));
  }
});
