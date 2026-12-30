/** @jest-environment jsdom */
import { expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { livePreview, markdownLanguage } from "../../features/console/files/livePreview";
import { writingKeys } from "../../features/console/files/writing/writingKeys";
import { markdownShown } from "../../features/console/files/livePreview/symbols";

function editor(doc: string, words: string, shown = false) {
  const head = doc.indexOf(words);
  const state = EditorState.create({
    doc, selection: { anchor: head + words.length, head },
    extensions: [writingKeys(), markdownLanguage(), livePreview(), markdownShown.init(() => shown), history()],
  });
  return new EditorView({ state, parent: document.body });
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
