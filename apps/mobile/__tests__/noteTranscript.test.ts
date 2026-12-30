/**
 * @jest-environment jsdom
 */

/**
 * A meeting note's transcript, folded to one row at the end of the note
 * (`files/transcript/`, the mock approved on 2026-12-27).
 *
 * The words stay in the file, so what these hold to is that nothing folded
 * away is changed unseen, that whatever leads into it opens it, and that a
 * note which is not a meeting's is never folded.
 *
 * SABOTAGE, each applied, run and reverted: `neverDeletedUnseen` dropped fails
 * the two deletes; `selectsInside`, `commentsInside` or `typesInside` returning
 * false fails its own test; `meetingLength` not asking for `type: meeting`
 * fails "a heading somebody typed"; not focusing the row again fails "stays on it"; `ENDS` never matching fails "ends at".
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { deleteCharBackward, deleteCharForward } from "@codemirror/commands";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { comments, setActiveThread } from "../features/console/files/comments/extension";
import { externalDoc } from "../features/console/files/editorSetup";
import { noteTranscript, setMeetingLength, setTranscriptOpen, transcriptFold } from "../features/console/files/transcript/extension";
import { lengthInFrontMatter, lengthWords, transcriptSection } from "../features/console/files/transcript/model";

const FRONT = ["---", "type: meeting", "duration: 32m", "---", ""].join("\n");
const BODY = ["# Pricing sync", "", "We agreed.", "", "## Transcript", "", "**Mara** So the <!--c:k7f2-->plan<!--/c:k7f2--> is", "", "**Jonah** Yes.", "", "## Links", "", "- one", ""].join("\n");
const NOTE = `${FRONT}${BODY}`;

const at = (doc: string, words: string) => doc.indexOf(words);
const stateFor = (doc: string) => EditorState.create({ doc, extensions: [comments({ author: () => "@nora" }), noteTranscript()] });
const opened = (state: EditorState) => state.field(transcriptFold).open;
const after = (doc: string, spec: TransactionSpec) => stateFor(doc).update(spec).state;

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((view) => view.destroy()));
function viewOf(doc: string, caret = 0): EditorView {
  const view = new EditorView({ state: stateFor(doc), parent: document.body });
  views.push(view);
  view.dispatch({ selection: { anchor: caret } });
  return view;
}
const row = (view: EditorView) => view.dom.querySelector<HTMLElement>('[data-testid="note-transcript"]');

describe("what is folded", () => {
  test("the transcript, from its heading to its last words, and it ends at the next section", () => {
    const { doc } = stateFor(NOTE);
    const section = transcriptSection(doc)!;
    expect(doc.sliceString(section.headingFrom, section.to)).toMatch(/^## Transcript[\s\S]*\*\*Jonah\*\* Yes\.$/);
    expect(section.length).toBe("32 min");
  });

  test("a heading somebody typed in a note of their own is left alone", () => {
    expect(transcriptSection(stateFor(BODY).doc)).toBeNull();
    expect(transcriptSection(stateFor(NOTE.replace("type: meeting", "type: note")).doc)).toBeNull();
  });

  test("a phone's editor is told the length its text does not carry, and is not folded until it is", () => {
    expect(lengthInFrontMatter(FRONT.replace("32m", '45s\nduration-ms: "10000"'))).toBe("1 min");
    expect(lengthInFrontMatter(FRONT.replace("32m", '18m\nduration-ms: "1114000"'))).toBe("19 min");
    const told = lengthInFrontMatter(FRONT);
    expect(told).toBe("32 min");
    expect(lengthInFrontMatter("---\nstatus: to do\n---\n")).toBeNull();
    const state = stateFor(BODY);
    expect(state.field(transcriptFold).section).toBeNull();
    const folded = state.update({ effects: setMeetingLength.of(told) }).state;
    expect(folded.field(transcriptFold).section?.length).toBe("32 min");
    expect(folded.update({ effects: setMeetingLength.of(null) }).state.field(transcriptFold).section).toBeNull();
  });

  test("the length is said the way the rest of the app says it", () => {
    expect([lengthWords("32m"), lengthWords("1h 04m"), lengthWords("soon")]).toEqual(["32 min", "1 h 04", ""]);
  });
});

describe("the row", () => {
  test("says Transcript and how long, opens on a press, and never touches the file", () => {
    const view = viewOf(NOTE);
    expect(row(view)!.textContent).toBe("Transcript32 min");
    expect(row(view)!.getAttribute("aria-expanded")).toBe("false");
    expect(view.contentDOM.textContent).not.toContain("Jonah");
    expect(view.contentDOM.textContent).toContain("Links");

    row(view)!.click();
    expect(row(view)!.getAttribute("aria-expanded")).toBe("true");
    expect(view.contentDOM.textContent).toContain("Jonah");
    row(view)!.click();
    expect(view.contentDOM.textContent).not.toContain("Jonah");
    expect(view.state.doc.toString()).toBe(NOTE);
  });
});

describe("what opens it", () => {
  test("a match found inside, but not the whole note selected or a caret beside it", () => {
    const from = at(NOTE, "Yes.");
    expect(opened(after(NOTE, { selection: { anchor: from, head: from + 3 } }))).toBe(true);
    expect(opened(after(NOTE, { selection: { anchor: 0, head: NOTE.length } }))).toBe(false);
    expect(opened(after(NOTE, { selection: { anchor: at(NOTE, "## Transcript") } }))).toBe(false);
  });

  test("a comment inside, and not one elsewhere", () => {
    expect(opened(after(NOTE, { effects: setActiveThread.of("k7f2") }))).toBe(true);
    expect(opened(after(NOTE, { effects: setActiveThread.of("zzzz") }))).toBe(false);
  });

  test("typing inside, and not somebody else's words arriving there", () => {
    const from = at(NOTE, "Yes.");
    expect(opened(after(NOTE, { changes: { from, insert: "Oh. " }, userEvent: "input.type" }))).toBe(true);
    expect(opened(after(NOTE, { changes: { from, insert: "Oh. " } }))).toBe(false);
  });

  test("a delete at either edge, which then deletes nothing", () => {
    const under = viewOf(NOTE, transcriptSection(stateFor(NOTE).doc)!.to);
    deleteCharBackward(under);
    expect(under.state.doc.toString()).toBe(NOTE);
    expect(opened(under.state)).toBe(true);

    const over = viewOf(NOTE, at(NOTE, "## Transcript"));
    deleteCharForward(over);
    expect(over.state.doc.toString()).toBe(NOTE);
    expect(opened(over.state)).toBe(true);

    // Open, it is words like any others.
    deleteCharForward(over);
    expect(over.state.doc.toString()).not.toBe(NOTE);
  });

  test("deleting the whole note is still deleting the whole note", () => {
    const state = after(NOTE, { selection: { anchor: 0, head: NOTE.length } });
    expect(state.update({ ...state.replaceSelection(""), userEvent: "delete" }).state.doc.length).toBe(0);
  });
});

test("it stays open while the note changes, and another note arriving starts folded", () => {
  const open = after(NOTE, { effects: setTranscriptOpen.of(true) });
  const saved = open.update({ changes: { from: at(NOTE, "We agreed."), insert: "Yes: " } }).state;
  expect(opened(saved)).toBe(true);
  const emptied = saved.update({ changes: { from: 0, to: saved.doc.length }, annotations: externalDoc.of(true) }).state;
  expect(opened(emptied.update({ changes: { from: 0, insert: NOTE }, annotations: externalDoc.of(true) }).state)).toBe(false);
});

test("who spoke and when stand over their words, and the file keeps its own way of saying it", () => {
  const doc = `${FRONT}# Sync\n\n## Transcript\n\n**[00:04] Mara** — The yard called.\n\n**[1:02:09] Jonah** — Good.\n`;
  const view = viewOf(doc);
  expect(view.dom.querySelector(".cm-transcript-turn")).toBeNull();
  view.dispatch({ effects: setTranscriptOpen.of(true) });
  expect([...view.dom.querySelectorAll(".cm-transcript-turn")].map((each) => each.textContent)).toEqual(["Mara0:04", "Jonah1:02:09"]);
  expect(view.dom.textContent).toContain("The yard called.");
  expect(view.dom.textContent).not.toContain("**[");
  expect(view.state.doc.toString()).toBe(doc);
});

test("a keyboard that opens the row stays on it, and one that was elsewhere is left there", () => {
  const view = viewOf(NOTE);
  row(view)!.focus();
  row(view)!.click();
  expect(row(view)!.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(row(view));
  row(view)!.blur();
  row(view)!.click();
  expect(document.activeElement).not.toBe(row(view));
});
