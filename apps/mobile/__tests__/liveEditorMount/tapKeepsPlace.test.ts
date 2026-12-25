/**
 * @jest-environment jsdom
 */

/**
 * A TAP INTO A NOTE KEEPS ITS PLACE WHEN THE SHARED DOCUMENT ARRIVES.
 *
 * SUPA-343, fix 1. A phone shows the body, then takes the whole file about a
 * second later. The caret used to go back to the first line at that moment.
 *
 * SABOTAGE: `replaceDocument` in place of `refreshNote` in `LiveEditor.web.tsx`
 * fails the "whole file" cases; in `sharedBinding.ts`, the "room" case;
 * dropping `Math.max(…, start)` in `sameNote.ts` fails the first-line case;
 * dropping `runsAround` there fails the merge cases, and dropping `placeOf`
 * the ones where somebody else wrote at the caret; `head` for its `null`
 * fails the short note, and `given` for `text` the Windows lines (SUPA-368).
 */

import { describe, expect, test } from "@jest/globals";
import { undo } from "@codemirror/commands";
import { Compartment } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { bindSharedDocument } from "../../features/console/files/liveEditorWeb/sharedBinding";
import { refreshNote, runsAround, singleRun } from "../../features/console/files/liveEditorWeb/sameNote";
import { UnseenWords } from "../../features/console/collaboration/unseenWords";
import { engageEditor, editorEngaged } from "../../features/console/files/livePreview/engagement";
import { createSharedDoc, type SharedDoc } from "../../features/console/presence/sharedDoc";
import { mount, renderedText, viewIn } from "./fixtures";

const FRONT = "---\nstarter: web\n---\n";
const BODY = "Put what is on your plate here.\n\n- [ ] Something\n- [ ] Another\n";

function tap(view: EditorView, at: number) {
  view.dispatch({ selection: { anchor: at }, userEvent: "select.pointer" });
}
const caretLine = (view: EditorView) => view.state.doc.lineAt(view.state.selection.main.head).text;

describe("the whole file arriving under a tap", () => {
  test("a middle line keeps the caret, at the same character", () => {
    const m = mount({ value: BODY, editable: true, notePath: "work.md" });
    const view = viewIn(m.container);
    tap(view, BODY.indexOf("Something") + 4);
    m.update({ value: FRONT + BODY });
    expect(view.state.doc.toString()).toBe(FRONT + BODY);
    expect(view.state.selection.main.head).toBe((FRONT + BODY).indexOf("Something") + 4);
    m.unmount();
  });

  test("the first line keeps the caret, and the settings stay folded", () => {
    // The second body opens on a blank line, which is folded away with the settings.
    for (const body of [BODY, `\n${BODY}`]) {
      const m = mount({ value: body, editable: true, notePath: "work.md" });
      const view = viewIn(m.container);
      tap(view, 0);
      m.update({ value: FRONT + body });
      expect(caretLine(view)).toBe("Put what is on your plate here.");
      expect(renderedText(m.container)).not.toContain("starter: web");
      m.unmount();
    }
  });

  test("it is not an edit: nothing is reported and undo does not take it back", () => {
    const m = mount({ value: BODY, editable: true, notePath: "work.md" });
    tap(viewIn(m.container), 3);
    m.update({ value: FRONT + BODY });
    undo(viewIn(m.container));
    expect(viewIn(m.container).state.doc.toString()).toBe(FRONT + BODY);
    expect(m.changes).toEqual([]);
    m.unmount();
  });

  test("another note opened after it still starts at its own beginning", () => {
    const m = mount({ value: BODY, editable: true, notePath: "work.md" });
    const view = viewIn(m.container);
    tap(view, BODY.indexOf("Another"));
    m.update({ value: `${FRONT}Someone else's words\n\n- one\n`, notePath: "people.md" });
    expect(caretLine(view)).toBe("Someone else's words");
    expect(view.state.field(editorEngaged)).toBe(false);
    m.unmount();
  });
});

test("the room's text arriving keeps the place too", () => {
  const collab = new Compartment();
  const view = new EditorView({ doc: BODY, extensions: [collab.of([]), editorEngaged], parent: document.body });
  view.dispatch({ effects: engageEditor(true), selection: { anchor: BODY.indexOf("Another") } });
  const shared = createSharedDoc({});
  shared.doc.transact(() => shared.text.insert(0, FRONT + BODY), "server");
  const bound: { current: SharedDoc | null } = { current: null };
  const cleanup = bindSharedDocument({
    view: { current: view },
    collab: { current: collab },
    bound,
    bindIfWaiting: { current: null },
    latestValue: { current: BODY },
    settledRef: { current: true },
    presence: { shared, settled: true, collaboration: { ready: true } } as never,
  });
  expect(bound.current).toBe(shared);
  expect(view.state.doc.toString()).toBe(FRONT + BODY);
  expect(caretLine(view)).toBe("- [ ] Another");
  // The room was read from, never written to.
  expect(shared.text.toString()).toBe(FRONT + BODY);
  cleanup?.();
  view.destroy();
  shared.destroy();
});

describe("somebody else's words merged in while typing goes on", () => {
  const NOTE = `${FRONT}# Plan\n\nFirst line.\n\nLast line.\n`;
  // On the preview the caret went to the title here, and the rest of the sentence with it.
  const cases = [
    ["their words above, a letter of mine not drawn yet", `${NOTE}GOzz`, `${NOTE.replace("# Plan", "# Plan PEER")}GOz`],
    ["their words above, a letter of mine put back", `${NOTE}GOz`, `${NOTE.replace("# Plan", "# Plan PEER")}GOzz`],
    ["their words above and below the title", `${NOTE}GOz`, `${NOTE.replace("# Plan", "# PEER Plan").replace("First", "Very first")}GOz`],
    ["their words taken out above, others added", `${NOTE}GOz`, `${NOTE.replace("First ", "").replace("# Plan", "# Plan PEER")}GOz`],
  ] as const;
  for (const [name, before, after] of cases) test(name, () => {
    const m = mount({ value: before, editable: true, notePath: "work.md" });
    const view = viewIn(m.container);
    tap(view, before.length);
    m.update({ value: after });
    expect(view.state.doc.toString()).toBe(after);
    expect(view.state.selection.main.head).toBe(after.length);
    expect(m.changes).toEqual([]);
    m.unmount();
  });

  test("a text with little of the note left still starts at its beginning", () => {
    const m = mount({ value: NOTE, editable: true, notePath: "work.md" });
    const view = viewIn(m.container);
    tap(view, NOTE.length);
    m.update({ value: `${FRONT}Quite another text, about something else altogether.\n` });
    expect(view.state.selection.main.head).toBe(FRONT.length);
    m.unmount();
  });
});

describe("somebody else's words merged in right at the caret", () => {
  const HEAD = "# T\n\nSome text here.";
  /** The note's sync, answered: `sent` is in the shared document with `theirs` after or before it, and `now` is on screen. */
  function merged(sent: string, theirs: string, now: string, theirsFirst: boolean) {
    const unseen = new UnseenWords();
    const shared = createSharedDoc({});
    // A name each for the note, this person's send and the other person, as the server gives them.
    const put = (at: number, text: string) => {
      const own = createSharedDoc({});
      own.applyRemote(shared.snapshot());
      own.text.insert(at, text);
      shared.applyRemote(own.snapshot());
      own.destroy();
    };
    put(0, HEAD);
    put(HEAD.length, sent);
    put(HEAD.length + (theirsFirst ? 0 : sent.length), theirs);
    const { all } = unseen.answered({ baseline: HEAD, sent: HEAD + sent, answer: shared.markdown(), now: HEAD + now, shared: shared.text });
    shared.placeOf = unseen.placeOf;
    return { all, unseen, shared };
  }
  function editorWith(text: string) {
    const view = new EditorView({ doc: text, extensions: [editorEngaged], parent: document.body });
    view.dispatch({ effects: engageEditor(true), selection: { anchor: text.length } });
    return view;
  }
  const PAIRS = [[" Call Bob today.", " Call Ann today."], [" Call Bob today. ", " Call Ann today."], [" Monday works.", " Can Ola come?"], [" aaa", " aaaa"]] as const;

  for (const [mine, theirs] of PAIRS) for (const theirsFirst of [false, true]) for (const since of ["", " And"]) for (const ahead of ["", " ", "x", " C"]) {
    test(`${JSON.stringify(mine + since + ahead)} with ${JSON.stringify(theirs)} ${theirsFirst ? "before" : "after"} it: the caret stays at the end of this person's words`, () => {
      const { all, unseen, shared } = merged(mine, theirs, mine + since, theirsFirst);
      expect(all).toBe(theirsFirst ? HEAD + theirs + mine + since : HEAD + mine + since + theirs);
      // `ahead` was typed before the merge was drawn, and comes back with the next one.
      const view = editorWith(HEAD + mine + since + ahead);
      refreshNote(view, all, shared);
      const mineEnds = (words: string) => HEAD.length + (theirsFirst ? theirs.length : 0) + words.length;
      expect(view.state.doc.toString()).toBe(all);
      expect(view.state.selection.main.head).toBe(mineEnds(mine + since));
      if (ahead !== "") {
        const next = unseen.over(all, undefined, HEAD + mine + since + ahead);
        refreshNote(view, next, shared);
        expect(view.state.doc.toString()).toBe(theirsFirst ? HEAD + theirs + mine + since + ahead : HEAD + mine + since + ahead + theirs);
        expect(view.state.selection.main.head).toBe(mineEnds(mine + since + ahead));
      }
      view.destroy();
      shared.destroy();
    });
  }
});

test("in a short note, where they add more than it held, typing goes on in this person's sentence", () => {
  const base = "# Plan\n\n", sent = `${base}Call Bob`, now = `${base}Call Bob to`;
  const shared = createSharedDoc({}), unseen = new UnseenWords();
  shared.placeOf = unseen.placeOf;
  const put = (write: (text: SharedDoc["text"]) => void) => {
    const own = createSharedDoc({});
    own.applyRemote(shared.snapshot());
    write(own.text);
    shared.applyRemote(own.snapshot());
    own.destroy();
  };
  put((text) => text.insert(0, base));
  put((text) => text.insert(base.length, "Call Bob"));
  put((text) => {
    text.insert(text.length, "\n\nOla: I can bring chairs, cups and the big table.\n");
    text.insert(6, " for Friday, with everybody who can make it");
  });
  const { all } = unseen.answered({ baseline: base, sent, answer: shared.markdown(), now, shared: shared.text });
  const view = new EditorView({ doc: now, extensions: [editorEngaged], parent: document.body });
  view.dispatch({ effects: engageEditor(true), selection: { anchor: now.length } });
  refreshNote(view, all, shared);
  view.dispatch({ changes: { from: view.state.selection.main.head, insert: "day." } });
  expect(view.state.doc.toString()).toContain("Call Bob today.");
  view.destroy();
  shared.destroy();
});

describe("a note whose lines end the Windows way", () => {
  const NOTE = "# Title\r\n\r\nFirst line here.\r\nSecond line here.\r\nThird line here.\r\n";
  const lf = (text: string) => text.replace(/\r\n/g, "\n");

  test("a newer version gains no blank lines, and neither does what is saved", () => {
    const m = mount({ value: NOTE, editable: true, notePath: "a.md" });
    const view = viewIn(m.container);
    tap(view, lf(NOTE).indexOf("Second") + 3);
    const newer = NOTE.replace("First line", "First new line");
    m.update({ value: newer });
    expect(view.state.doc.toString()).toBe(lf(newer));
    expect(view.state.selection.main.head).toBe(lf(newer).indexOf("Second") + 3);
    view.dispatch({ changes: { from: view.state.doc.length, insert: "x" }, userEvent: "input.type" });
    expect(m.changes.at(-1)).toBe(`${lf(newer)}x`);
    m.unmount();
  });

  test("connecting to the very same text gains none either", () => {
    const collab = new Compartment();
    const view = new EditorView({ doc: NOTE, extensions: [collab.of([]), editorEngaged], parent: document.body });
    view.dispatch({ effects: engageEditor(true), selection: { anchor: lf(NOTE).indexOf("Third") } });
    const shared = createSharedDoc({});
    shared.doc.transact(() => shared.text.insert(0, NOTE), "server");
    const cleanup = bindSharedDocument({
      view: { current: view },
      collab: { current: collab },
      bound: { current: null },
      bindIfWaiting: { current: null },
      latestValue: { current: NOTE },
      settledRef: { current: true },
      presence: { shared, settled: true, collaboration: { ready: true } } as never,
    });
    expect(view.state.doc.toString()).toBe(lf(NOTE));
    expect(caretLine(view)).toBe("Third line here.");
    expect(shared.text.toString()).toBe(NOTE);
    cleanup?.();
    view.destroy();
    shared.destroy();
  });
});

describe("runsAround", () => {
  test("rebuilds the new text, whatever changed around the caret", () => {
    const before = "one two three four five six seven 😀 end";
    for (const after of ["one PEER two three four five six seven 😀 end more", "zero one three four five SIX seven 😎 end", "one two four five six seven 😀 end!"]) {
      const runs = runsAround(before, after, 0)!;
      let text = before;
      for (const run of [...runs].reverse()) text = text.slice(0, run.from) + run.insert + text.slice(run.to);
      expect(text).toBe(after);
    }
  });
  test("a caret inside words that went has no place", () => {
    expect(runsAround("keep this, drop these words, and keep the rest here", "Keep this, and keep the rest here!", 20)).toBeNull();
  });
});

describe("singleRun", () => {
  test("finds the one run added or taken out", () => {
    for (const [before, after] of [[BODY, FRONT + BODY], [FRONT + BODY, BODY], ["one three", "one two three"], ["aaa", "aaaa"], [BODY, `${BODY}more`]] as const) {
      const run = singleRun(before, after)!;
      expect(before.slice(0, run.from) + run.insert + before.slice(run.to)).toBe(after);
    }
  });
  test("two different texts have none", () => {
    expect(singleRun("first note", "second note entirely")).toBeNull();
    expect(singleRun("", "a note arriving")).toBeNull();
    expect(singleRun("a note", "")).toBeNull();
  });
});

test("an untouched note is put on screen as it always was", () => {
  const m = mount({ value: BODY, editable: true });
  refreshNote(viewIn(m.container), FRONT + BODY);
  expect(viewIn(m.container).state.selection.main.head).toBe(FRONT.length);
  m.unmount();
});
