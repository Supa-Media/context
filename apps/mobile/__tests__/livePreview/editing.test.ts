/** @jest-environment jsdom */
import { expect, test } from "@jest/globals";
import { forceParsing } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { livePreview, livePreviewStyles, markdownLanguage } from "../../features/console/files/livePreview";
import { writingKeys } from "../../features/console/files/writing/writingKeys";
import { markdownShown } from "../../features/console/files/livePreview/symbols";

function editor(doc: string, words: string, shown = false) {
  const head = doc.indexOf(words);
  const state = EditorState.create({
    doc, selection: { anchor: head + words.length, head },
    extensions: [writingKeys(), markdownLanguage(), livePreview(), markdownShown.init(() => shown), history()],
  });
  const view = new EditorView({ state, parent: document.body });
  forceParsing(view, doc.length, 10_000);
  return view;
}

function send(view: EditorView, type: string, text = "") {
  view.focus();
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: {
    clearData() {},
    setData(format: string, data: string) { if (format === "text/plain" || format === "Text") text = data; },
    getData() { return text; },
    files: [],
  } });
  view.contentDOM.dispatchEvent(event);
  return text;
}

test.each([
  ["### Hello there", "Hello there"],
  ["- Hello there", "Hello there"],
  ["12. Hello there", "Hello there"],
  ["- [x] Hello there", "Hello there"],
  ["> Hello there", "Hello there"],
  ["### **Hello there**", "Hello there"],
  ["**Hello** and *there*", "Hello** and *there"],
  ["[Hello](url)", "Hello"],
  ["~~Hello~~", "Hello"],
  ["`Hello`", "Hello"],
  ["- **Hello**", "Hello"],
  ["[[notes/path|Hello]]", "Hello"],
  ["### Hello\n- **there**", "Hello\n- **there"],
])("copy and cut carry the complete formatting of %s", (source, words) => {
  const view = editor(source, words);
  try {
    expect(send(view, "copy")).toBe(source);
    expect(view.state.doc.toString()).toBe(source);
    const text = send(view, "cut");
    expect(text).toBe(source);
    expect(view.state.doc.toString()).toBe("");
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(source);
    send(view, "cut");
    send(view, "paste", text);
    expect(view.state.doc.toString()).toBe(source);
  } finally { view.destroy(); }
});

test.each([
  ["### Hello there", "Hello", false, "###  there"],
  ["**Hello there**", "there", false, "**Hello** "],
  ["### Hello there", "Hello there", true, "### "],
  ["```\n- Hello\n```", "Hello", false, "```\n- \n```"],
])("literal selections in %s", (doc, words, shown, remaining) => {
  const view = editor(doc, words, shown);
  try {
    expect(send(view, "cut")).toBe(words);
    expect(view.state.doc.toString()).toBe(remaining);
  } finally { view.destroy(); }
});

test.each(["- ", "1. ", "- [ ] "])("the space in %s remains editable outside the marker", (prefix) => {
  const view = editor("Above\n" + prefix, "");
  try {
    const line = view.contentDOM.lastElementChild!;
    expect(line.lastChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(line.lastChild?.textContent).toBe(" ");
  } finally { view.destroy(); }
});

test("a drag and an already copied menu cut keep their exact source range", () => {
  const view = editor("- [x] Done", "Done");
  try {
    const dragged = view.state.facet(EditorView.clipboardOutputFilter)
      .reduce((text, filter) => filter(text, view.state), "Done");
    expect(dragged).toBe("Done");
    view.dispatch({ changes: { from: 6, to: 10 }, userEvent: "delete.cut" });
    expect(view.state.doc.toString()).toBe("- [x] ");
  } finally { view.destroy(); }
});

test.each(["### Hello", "- Hello", "- [x] Hello", "1. Hello", "> Hello", "**Hello**", "[Hello](url)"])(
  "pasting over the same selection does not double the formatting in %s", (doc) => {
    const view = editor(doc, "Hello");
    try {
      send(view, "paste", send(view, "copy"));
      expect(view.state.doc.toString()).toBe(doc);
    } finally { view.destroy(); }
  },
);

test.each([
  ["1. One\n2. Two", "1. One", "1. One\n2. One"],
  ["- [ ] Two", "- [x] One", "- [x] One"],
  ["### Two", "## One", "## One"],
  ["### **Two**", "**One**", "### **One**"],
])("a whole formatted line pasted over %s replaces the marker once", (doc, paste, expected) => {
  const view = editor(doc, "Two");
  try {
    send(view, "paste", paste);
    expect(view.state.doc.toString()).toBe(expected);
  } finally { view.destroy(); }
});

test("the editable space fits all three marker widths without a host theme", () => {
  const view = editor("1. One", "One");
  try {
    const number = view.contentDOM.querySelector(".cm-lp-number");
    expect(number?.getAttribute("style")).toContain("calc(24px - 0.239em)");
    expect(livePreviewStyles).toContain(".cm-lp-bullet-spaced { width: calc(24px - 0.239em)");
    expect(livePreviewStyles).toContain(".cm-lp-task-spaced { width: calc(28px - 0.239em)");
  } finally { view.destroy(); }
});
