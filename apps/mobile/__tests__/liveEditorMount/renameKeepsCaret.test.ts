/**
 * @jest-environment jsdom
 */
/**
 * A note named while somebody types keeps their letters and the caret, though the app's copy is a letter behind the
 * editor (SUPA-442). The app says it is a rename: the texts can't, so a different note opens fresh however alike.
 */
import { expect, test } from "@jest/globals";
import type { EditorView } from "@codemirror/view";
import { editorReducer, emptyEditor, type EditorAction } from "../../features/console/files/editor";
import { carriedDraft } from "../../features/console/files/fileBrowser/carriedDraft";
import { editorEngaged } from "../../features/console/files/livePreview/engagement";
import { mount, viewIn } from "./fixtures";

const TEXT = "# Title\nw000 w001 w002";
const OLD = "inbox/untitled.md";
/** What the app sends down when the note at `OLD` gets its name. */
const NAMED = { notePath: "inbox/Title.md", earlierPaths: [OLD] };

const start = (value = TEXT) => {
  const m = mount({ value, editable: true, notePath: OLD });
  const view = viewIn(m.container);
  view.dispatch({ selection: { anchor: value.length }, userEvent: "select.pointer" });
  return { m, view };
};
const type = (view: EditorView, s: string) => {
  const at = view.state.selection.main.head;
  view.dispatch({ changes: { from: at, insert: s }, selection: { anchor: at + s.length }, userEvent: "input.type" });
};
const seen = (view: EditorView) => ({ text: view.state.doc.toString(), caret: view.state.selection.main.head });
const atEnd = (text: string) => ({ text, caret: text.length });

test("the letter the app has not drawn stays, and the caret after it", () => {
  const { m, view } = start();
  type(view, "x");
  m.update(NAMED);
  expect(seen(view)).toEqual(atEnd(`${TEXT}x`));
  m.update({ value: `${TEXT}x` });
  expect(seen(view)).toEqual(atEnd(`${TEXT}x`));
  m.unmount();
});

test("the next letter goes after it, and both are reported", () => {
  const { m, view } = start();
  type(view, "x");
  m.update(NAMED);
  type(view, "y");
  m.update({ value: m.changes[m.changes.length - 1] });
  expect(seen(view)).toEqual(atEnd(`${TEXT}xy`));
  expect(m.changes).toEqual([`${TEXT}x`, `${TEXT}xy`]);
  m.unmount();
});

test("a name that comes with an older copy takes no letter out", () => {
  const { m, view } = start();
  type(view, "x");
  type(view, "y");
  m.update({ value: `${TEXT}x`, ...NAMED });
  expect(seen(view)).toEqual(atEnd(`${TEXT}xy`));
  type(view, "z");
  m.update({ value: `${TEXT}xyz` });
  expect(seen(view)).toEqual(atEnd(`${TEXT}xyz`));
  m.unmount();
});

test("letters typed in two places keep the caret", () => {
  const { m, view } = start();
  type(view, "x");
  view.dispatch({ changes: { from: 2, insert: "Q" }, userEvent: "input.type" });
  const before = seen(view);
  m.update(NAMED);
  expect(seen(view)).toEqual(before);
  m.unmount();
});

test("words from somewhere else that come with the name are still put in", () => {
  const { m, view } = start();
  m.update({ value: `${TEXT} theirs`, ...NAMED });
  expect(view.state.doc.toString()).toBe(`${TEXT} theirs`);
  m.unmount();
});

test.each([
  ["a stretch longer", `${TEXT} and more`],
  ["a stretch shorter", TEXT.slice(0, -5)],
  ["nothing like it", "Something else entirely"],
])("a different note, %s, opens at its beginning", (_, value) => {
  const { m, view } = start();
  m.update({ value, notePath: "inbox/copy.md" });
  expect(seen(view)).toEqual({ text: value, caret: 0 });
  expect(view.state.field(editorEngaged)).toBe(false);
  m.unmount();
});

test("a different note opens as itself when the first one's letter has not reached the app", () => {
  const { m, view } = start("");
  type(view, "x");
  m.update({ value: "", notePath: "inbox/untitled-2.md" });
  expect(seen(view)).toEqual({ text: "", caret: 0 });
  m.unmount();
});

test("a second blank note opens blank after typing the app has drawn", () => {
  const { m, view } = start("");
  type(view, "x");
  m.update({ value: "x" });
  m.update({ value: "", notePath: "inbox/untitled-2.md" });
  expect(seen(view)).toEqual({ text: "", caret: 0 });
  m.unmount();
});

test("somebody else putting back what was typed here a moment ago is shown", () => {
  const { m, view } = start();
  for (const c of ["x", "y"]) {
    type(view, c);
    m.update({ value: m.changes[m.changes.length - 1] });
  }
  m.update({ value: `${TEXT}x`, ...NAMED });
  expect(view.state.doc.toString()).toBe(`${TEXT}x`);
  m.unmount();
});

const note = (path: string) => ({ path, text: TEXT, etag: "1", readOnly: false, visibility: "team" as const, inherited: "team" as const, exception: false });

/** The editor with the app's own reducer behind it. `go` runs the actions and draws once, as one render does. */
const withApp = () => {
  let app = editorReducer(emptyEditor, { type: "opened", note: note(OLD) });
  const { m, view } = start();
  const go = (...actions: EditorAction[]) => {
    app = actions.reduce(editorReducer, app);
    m.update({ value: app.draft, notePath: app.path, earlierPaths: app.earlierPaths });
  };
  return { m, view, go, app: () => app };
};

test("the name and the reread after it, drawn at once, keep the letter and the caret", () => {
  const { m, view, go } = withApp();
  type(view, "x");
  go({ type: "renamed", from: OLD, to: "a.md" }, { type: "opened", note: note("a.md") });
  expect(seen(view)).toEqual(atEnd(`${TEXT}x`));
  m.unmount();
});

test.each([["after others", "x"], ["and nothing else", ""]])("a letter typed as the reread lands, %s, is in what the app saves", (_, before) => {
  const { m, view, go, app } = withApp();
  if (before !== "") type(view, before);
  go({ type: "edited", text: TEXT + before });
  go({ type: "renamed", from: OLD, to: "a.md" });
  const restored = carriedDraft(OLD, note("a.md"), app(), new Set());
  type(view, "y");
  go({ type: "edited", text: `${TEXT}${before}y` }, { type: "opened", note: note("a.md"), restored });
  expect(seen(view)).toEqual(atEnd(`${TEXT}${before}y`));
  expect([app().draft, app().status]).toEqual([`${TEXT}${before}y`, "dirty"]);
  m.unmount();
});

test("work the queue holds, and a note nobody renamed, are opened as they are", () => {
  const dirty = editorReducer(editorReducer(emptyEditor, { type: "opened", note: note("a.md") }), { type: "edited", text: "typed" });
  expect(editorReducer(dirty, { type: "opened", note: note("a.md") }).draft).toBe(TEXT);
  const renamed = editorReducer(dirty, { type: "renamed", from: "a.md", to: "b.md" });
  expect(editorReducer(renamed, { type: "opened", note: note("b.md"), restored: { text: "queued", status: "queued" } }).draft).toBe("queued");
});

test("the app counts a note's earlier names from a rename, and none for a note it opens", () => {
  const opened = editorReducer(emptyEditor, { type: "opened", note: note(OLD) });
  const once = editorReducer(opened, { type: "renamed", from: OLD, to: "a.md" });
  const twice = editorReducer(once, { type: "renamed", from: "a.md", to: "b.md" });
  expect(twice.earlierPaths).toEqual([OLD, "a.md"]);
  expect(editorReducer(twice, { type: "opened", note: note("c.md") }).earlierPaths).toBeUndefined();
});
