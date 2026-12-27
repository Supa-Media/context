/**
 * @jest-environment jsdom
 */

/**
 * Comments on a phone (`files/comments/sheet.ts`): a thread opens in a bottom
 * sheet, a visitor reads it and is offered sign-in, and a selection offers a
 * floating Comment chip that opens the same sheet with an empty composer.
 *
 * jsdom lays nothing out, so every pane here is zero pixels wide, which is a
 * phone as far as `hasMargin` is concerned. The wide case stubs the width.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parseComments } from "@context/shared/src/comments.cjs";
import { comments, commentUi, setActiveThread } from "../features/console/files/comments/extension";
import { popover } from "../features/console/files/comments/popover";
import { commentSheet, type SheetPlacement } from "../features/console/files/comments/sheet";
import { commentStyles } from "../features/console/files/comments/styles";
import { hasMargin, quoteLabel } from "../features/console/files/comments/model";
import { texInNoteHost, type TexInNoteHost } from "../features/console/files/comments/tex/contract";
import { darkColors, lightColors } from "../features/design/tokens";
import { liveEditorCss } from "../features/console/files/liveEditorWeb/stylesheet";
import { themeVars } from "../features/console/files/webview/host/document";

const NOTE = [
  "# Pricing",
  "",
  "It is <!--c:k7f2-->free, you cheapo<!--/c:k7f2--> for now.",
  "",
  "```comments",
  'k7f2 "free, you cheapo"',
  "- 2026-09-27T07:30:12Z @maya's Codex: hey, this seems a little unprofessional.",
  "- 2026-09-27T07:31:40Z @jon: eh, I don't really care",
  "```",
  "",
].join("\n");

const RESOLVED = NOTE.replace("```\n", "- 2026-09-27T07:31:45Z @jon resolved\n```\n");

let views: EditorView[] = [];
afterEach(() => {
  for (const view of views) view.destroy();
  views = [];
  document.body.replaceChildren();
});

function mount(
  doc: string,
  options: { author?: string | null; signIn?: () => void; placement?: SheetPlacement; editable?: boolean; host?: TexInNoteHost } = {},
) {
  const parent = document.createElement("div");
  document.body.append(parent);
  const { author = "@dev2", signIn, placement = "viewport", editable = true, host } = options;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        EditorState.readOnly.of(!editable),
        comments({ author: () => author, signIn: () => signIn }),
        popover,
        commentSheet({ placement }),
        ...(host ? [texInNoteHost.of(host)] : []),
      ],
    }),
  });
  views.push(view);
  const open = (id: string | null) => view.dispatch({ effects: setActiveThread.of(id) });
  const layer = () => document.querySelector<HTMLElement>(".cm-cmt-sheet-layer")!;
  const chip = () => view.scrollDOM.querySelector<HTMLButtonElement>(".cm-cmt-float")!;
  return { view, open, layer, chip };
}

describe("the thread sheet", () => {
  test("tapping the highlight opens the thread: quote, messages with author and time, and a reply field", () => {
    const { view, layer } = mount(NOTE);
    expect(layer().hidden).toBe(true);
    const mark = view.contentDOM.querySelector<HTMLElement>("[data-comment='k7f2']")!;
    mark.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(view.state.field(commentUi).active).toBe("k7f2");
    expect(layer().hidden).toBe(false);
    expect(layer().querySelector(".cm-cmt-sheet-title")!.textContent).toBe("On “free, you cheapo”");
    // An older comment signed "@maya's Codex" reads as @maya, never the app (Seyi, 2026-12-05).
    const who = [...layer().querySelectorAll(".cm-cmt-who b")].map((node) => node.textContent);
    expect(who).toEqual(["@maya", "@jon"]);
    expect(layer().querySelectorAll(".cm-cmt-when")).toHaveLength(2);
    expect(layer().querySelector("textarea")!.placeholder).toBe("Reply…");
    // No margin on a phone: the popover draws nothing, so a thread is never shown twice.
    expect(view.scrollDOM.querySelectorAll(".cm-cw")).toHaveLength(0);
  });

  test("it lives on the page, outside the note, so typing a reply is not typing in the note", () => {
    const { view, open, layer } = mount(NOTE);
    open("k7f2");
    expect(view.dom.contains(layer())).toBe(false);
    expect(layer().parentElement).toBe(document.body);
  });

  test("a reply is appended to the file, and resolving marks the thread resolved", () => {
    const { view, open, layer } = mount(NOTE);
    open("k7f2");
    const input = layer().querySelector("textarea")!;
    input.value = "ok, toned down";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const thread = parseComments(view.state.doc.toString()).threads[0]!;
    expect(thread.events.at(-1)).toMatchObject({ author: "@dev2", text: "ok, toned down" });
    const resolve = [...layer().querySelectorAll("button")].find((node) => node.textContent === "Resolve")!;
    resolve.click();
    expect(parseComments(view.state.doc.toString()).threads[0]!.status).toBe("resolved");
  });

  test("who it waits on is said over the reply, and only whoever asked has Resolve", () => {
    const { open, layer } = mount(NOTE.replace("eh, I don't really care", "@dev2 shall I soften it?").replace("```\n", "- 2026-09-27T07:32:00Z @dev2: Please.\n```\n"));
    open("k7f2");
    expect(layer().querySelector(".cm-cmt-waits")!.textContent).toBe("Waiting for @jon to accept the answer");
    expect([...layer().querySelectorAll("button")].map((node) => node.textContent)).not.toContain("Resolve");
  });

  test("the reply box has the margin's @ list, and a mention of someone who can't open the note never sends", () => {
    const people = [
      { handle: "@tess", name: "Tess", delegate: "Billy" },
      { handle: "@ada", name: "Ada", cantOpen: true },
    ];
    const host = { run: async function* () {}, runs: async () => [], note: () => null, people: () => people };
    const { view, open, layer } = mount(NOTE, { host });
    open("k7f2");
    const input = layer().querySelector("textarea")!;
    input.value = "agreed, @";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const list = layer().querySelector<HTMLElement>(".cm-mention")!;
    expect(list.hidden).toBe(false);
    expect(list.textContent).toContain("Goes to Billy first");
    expect(list.textContent).toContain("Can't open this note");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(input.value).toBe("agreed, @Tex ");
    input.value = "agreed, @Ada";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(layer().querySelector(".cm-refusal")!.textContent).toContain("Ada can't open this note.");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    [...layer().querySelectorAll("button")].find((node) => node.textContent === "Reply")!.click();
    expect(parseComments(view.state.doc.toString()).threads[0]!.events).toHaveLength(2);
  });

  test("Escape closes the @ list first, and the words stay", () => {
    const host = { run: async function* () {}, runs: async () => [], note: () => null, people: () => [{ handle: "@tess", name: "Tess" }] };
    const { open, layer } = mount(NOTE, { host });
    open("k7f2");
    const input = layer().querySelector("textarea")!;
    input.value = "agreed, @";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(layer().querySelector<HTMLElement>(".cm-mention")!.hidden).toBe(true);
    expect([layer().hidden, layer().querySelector("textarea")!.value]).toEqual([false, "agreed, @"]);
  });

  test("the keyboard goes back to the note when the sheet closes, by Close or by Resolve", async () => {
    const { view, open, layer } = mount(NOTE);
    const press = (label: string) => {
      const key = [...layer().querySelectorAll("button")].find((node) => node.textContent === label || node.getAttribute("aria-label") === label)!;
      key.focus();
      key.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      key.click();
    };
    for (const label of ["Close", "Resolve"]) {
      open("k7f2");
      press(label);
      await Promise.resolve();
      expect(document.activeElement === view.contentDOM).toBe(true);
      view.contentDOM.blur();
    }
  });

  test("a note with a resolved thread draws no Show resolved line, only the words (Dev2, 2026-11-21 roast)", () => {
    const { view } = mount(RESOLVED);
    expect(view.dom.textContent).not.toMatch(/Show resolved|Hide resolved/);
    expect(view.dom.querySelector(".cm-cmt-hl")).toBeNull();
  });

  test("a resolved thread says so, and keeps its history", () => {
    const { open, layer } = mount(RESOLVED);
    open("k7f2");
    expect(layer().querySelector(".cm-cmt-badge")!.textContent).toBe("Resolved");
    expect(layer().querySelector(".cm-cmt-resolved")!.textContent).toContain("Resolved by @jon");
    expect(layer().querySelectorAll(".cm-cmt-msg")).toHaveLength(2);
    expect(layer().querySelector("textarea")).toBeNull();
  });

  test("a visitor reads the thread, and the field says Sign in to reply", () => {
    const signIn = jest.fn();
    const { open, layer } = mount(NOTE, { author: null, signIn });
    open("k7f2");
    expect(layer().querySelectorAll(".cm-cmt-msg")).toHaveLength(2);
    expect(layer().querySelector("textarea")).toBeNull();
    const field = layer().querySelector<HTMLButtonElement>(".cm-cmt-signin")!;
    expect(field.textContent).toBe("Sign in to reply");
    field.click();
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  test("a signed-in reader who may not write gets no field and no sign-in", () => {
    const { open, layer } = mount(NOTE, { editable: false });
    open("k7f2");
    expect(layer().querySelector("textarea")).toBeNull();
    expect(layer().querySelector(".cm-cmt-signin")).toBeNull();
  });

  test("the scrim and the close button dismiss it without touching the file", () => {
    const { view, open, layer } = mount(NOTE);
    open("k7f2");
    layer().querySelector<HTMLElement>(".cm-cmt-scrim")!.click();
    expect(view.state.field(commentUi).active).toBeNull();
    expect(layer().hidden).toBe(true);
    open("k7f2");
    layer().querySelector<HTMLButtonElement>(".cm-cmt-close")!.click();
    expect(layer().hidden).toBe(true);
    expect(view.state.doc.toString()).toBe(NOTE);
  });

  test("in the iOS web view it opens inside the note, under its line", () => {
    const { view, open, layer } = mount(NOTE, { placement: "inline" });
    open("k7f2");
    expect(view.scrollDOM.contains(layer())).toBe(true);
    expect(layer().querySelector(".cm-cmt-scrim")).toBeNull();
  });

  test("a pane wide enough for the margin shows the thread popover there and no sheet", () => {
    const width = jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
    try {
      const { view, open, layer } = mount(NOTE);
      open("k7f2");
      expect(layer().hidden).toBe(true);
      expect(view.scrollDOM.querySelectorAll(".cm-cw")).toHaveLength(1);
      expect(view.scrollDOM.querySelector(".cm-cw .cm-cwlog")!.textContent).toContain("hey, this seems a little unprofessional.");
    } finally {
      width.mockRestore();
    }
  });
});

describe("starting a comment on a phone", () => {
  test("selecting words shows a Comment chip; tapping it opens the sheet with an empty composer", () => {
    const { view, chip, layer } = mount(NOTE);
    expect(chip().hidden).toBe(true);
    const from = view.state.doc.toString().indexOf("# Pricing") + 2;
    view.dispatch({ selection: { anchor: from, head: from + "Pricing".length } });
    expect(chip().hidden).toBe(false);
    expect(chip().textContent).toBe("Comment");

    chip().dispatchEvent(new Event("pointerdown", { bubbles: true }));
    // The tap can collapse the selection before the click lands; the chip remembers.
    view.dispatch({ selection: { anchor: from } });
    chip().click();
    expect(layer().hidden).toBe(false);
    expect(chip().hidden).toBe(true);
    expect(layer().querySelector(".cm-cmt-sheet-title")!.textContent).toBe("On “Pricing”");
    const input = layer().querySelector("textarea")!;
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("Add a comment…");

    input.value = "call it Plans?";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const threads = parseComments(view.state.doc.toString()).threads;
    expect(threads.map((thread) => thread.quote)).toEqual(["free, you cheapo", "Pricing"]);
    expect(threads[1]!.events[0]).toMatchObject({ author: "@dev2", text: "call it Plans?" });
  });

  test("no chip for somebody who cannot comment, or for whitespace", () => {
    const visitor = mount(NOTE, { author: null, signIn: () => {} });
    visitor.view.dispatch({ selection: { anchor: 2, head: 9 } });
    expect(visitor.chip().hidden).toBe(true);

    const writer = mount(NOTE);
    const blank = NOTE.indexOf("\n\n");
    writer.view.dispatch({ selection: { anchor: blank, head: blank + 2 } });
    expect(writer.chip().hidden).toBe(true);
  });
});

describe("the sheet's rules", () => {
  test("phones get the sheet; a desktop note gets the card, even narrowed by the open Tex panel", () => {
    expect(hasMargin(390)).toBe(false);
    expect(hasMargin(459)).toBe(false);
    expect(hasMargin(460)).toBe(true);
    // A 1440pt window with the tree and the Tex panel open leaves the note about 600pt.
    expect(hasMargin(600)).toBe(true);
  });

  test("a long quote is cut at a word, on one line", () => {
    expect(quoteLabel("free,\n  you cheapo")).toBe("free, you cheapo");
    const long = "Empty 0-inbox, move anything that has become work into 1-projects and the rest into areas";
    const label = quoteLabel(long);
    expect(label.endsWith("…")).toBe(true);
    expect(label.length).toBeLessThanOrEqual(61);
    expect(long.startsWith(label.slice(0, -1))).toBe(true);
  });

  test("every comment field on a phone is at least 16px, so iOS does not zoom on focus", () => {
    const css = commentStyles(darkColors, "system-ui");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1]!.trim(), body: match[2]! }));
    const sheetFields = rules.filter((rule) => rule.selector.includes(".cm-cmt-sheet .cm-cmt-input"));
    expect(sheetFields).toHaveLength(1);
    expect(sheetFields[0]!.body).toMatch(/font-size:\s*16px/);
    expect(sheetFields[0]!.selector).toContain(".cm-cmt-signin");
    // The margin's field, on a touch screen wide enough for a margin (a tablet).
    expect(css).toMatch(/@media \(pointer: coarse\) \{ \.cm-cmt-input \{ font-size: 16px; \} \}/);
  });

  test("the sheet's one solid button is the shared Button's primary: never the accent as a fill on dark", () => {
    const primary = (css: string) => /\.cm-cmt-sheet \.cm-cmt-primary \{ background: ([^;]+); color: ([^;]+);/.exec(css)!.slice(1);
    expect(primary(liveEditorCss(darkColors))).toEqual([darkColors.primaryFill, darkColors.primaryLabel]);
    expect(primary(liveEditorCss(lightColors))).toEqual([lightColors.primaryFill, lightColors.primaryLabel]);
    const dark = themeVars(darkColors, undefined, true);
    expect([dark["--lp-primary-fill"], dark["--lp-primary-label"]]).toEqual([darkColors.primaryFill, darkColors.primaryLabel]);
    expect(themeVars(lightColors, undefined, true)["--lp-primary-fill"]).toBe(lightColors.primaryFill);
  });
});
