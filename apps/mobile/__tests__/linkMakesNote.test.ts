/**
 * @jest-environment jsdom
 */

/**
 * Pressing a link to a note that isn't there makes it, and never a second copy
 * of one that is (SUPA-341). What to do is decided from the server's list
 * (`planLinkedNote`); the editor and the phone's bridge only say what was pressed.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { livePreview, markdownLanguage } from "../features/console/files/livePreview";
import { noteLinks, TAP_MAX_MS, type NoteLinkContext } from "../features/console/files/noteLinks";
import { withoutRemoved } from "../features/console/files/paths";
import { planLinkedNote } from "../features/console/files/linkedNote";
import { followOrMake } from "../features/console/files/useLinkedNote";
import { linkHoldActions } from "../features/console/files/LinkHoldMenu";
import type { HeldLink } from "../features/console/files/linkHold";
import { inWindow, linkRect, type LinkRect } from "../features/console/files/linkRect";
import { PROTOCOL_VERSION } from "../features/console/files/webview/protocol";
import { connect } from "./webviewBridge/fixtures";

const FROM = "bible/study/monday.md";
const plan = (target: string, paths: readonly string[] = [FROM], folders: readonly string[] = []) =>
  planLinkedNote({ target, from: FROM, paths, hasFolder: (folder) => folders.includes(folder) });

describe("what a press does", () => {
  test("a name nothing has is made beside the note it is in", () => {
    expect(plan("Romans 8")).toEqual({ kind: "make", folder: "bible/study", name: "Romans 8.md" });
    expect(plan("  Romans 8 ")).toEqual({ kind: "make", folder: "bible/study", name: "Romans 8.md" });
  });

  test("a note with the name in any folder is opened, whatever its case, spaces or hyphens", () => {
    expect(plan("Romans 8", [FROM, "archive-of-notes/romans-8.md"])).toEqual({ kind: "open", path: "archive-of-notes/romans-8.md" });
    expect(plan("romans 8", [FROM, "x/Romans 8.md"])).toEqual({ kind: "open", path: "x/Romans 8.md" });
  });

  test("two notes equally near are asked about, never added to", () => {
    const paths = [FROM, "a/Romans 8.md", "b/romans-8.md"];
    expect(plan("Romans_8", paths)).toEqual({ kind: "pick", name: "Romans_8", paths: ["a/Romans 8.md", "b/romans-8.md"] });
  });

  test("an old page name opens its page path, or the note it became, never the copy in the archive", () => {
    const copy = "archive/pages/bible/romans-8.page.md";
    expect(plan("romans-8.page", [FROM, copy, "bible/romans-8.md"])).toEqual({ kind: "open", path: "bible/romans-8.page.md" });
    expect(plan("romans-8.page", [FROM, "bible/romans-8.md"])).toEqual({ kind: "open", path: "bible/romans-8.md" });
    expect(plan("romans-8.page", [FROM, "bible/romans-8.page.md", copy])).toEqual({ kind: "open", path: "bible/romans-8.page.md" });
  });

  test("a path is made at the path it names, and only in a folder that is there", () => {
    const there = [FROM, "bible/index.md"];
    expect(plan("bible/romans-8", there)).toEqual({ kind: "make", folder: "bible", name: "romans-8.md" });
    expect(plan("../romans-8", there)).toEqual({ kind: "make", folder: "bible", name: "romans-8.md" });
    expect(plan("empty/romans-8", there, ["empty"])).toEqual({ kind: "make", folder: "empty", name: "romans-8.md" });
    expect(plan("sermons/romans-8", there).kind).toBe("refuse");
    // The same name elsewhere is a different path; the same name there is the note.
    expect(plan("bible/romans-8", [...there, "x/romans-8.md"]).kind).toBe("make");
    expect(plan("bible/romans-8", [...there, "bible/Romans 8.md"])).toEqual({ kind: "open", path: "bible/Romans 8.md" });
  });

  test.each([
    ["above the top", "../../../romans"],
    ["a leading dot", ".hidden"],
    ["a hidden folder", ".context/romans"],
    ["too long", "a".repeat(220)],
    ["a character no file can hold", "a\\b"],
    ["the generated privacy file", "privacy"],
    ["a picture", "map.png"],
    ["nothing", "   "],
  ])("%s is refused with a reason", (_, target) => {
    const answer = plan(target);
    expect(answer.kind).toBe("refuse");
    if (answer.kind === "refuse") expect(answer.message.length).toBeGreaterThan(10);
  });
});

describe("Create on the Not found page", () => {
  const create = (path: string, paths: readonly string[]) =>
    planLinkedNote({ target: `/${path}`, from: path, paths, hasFolder: () => false, anywhere: true });

  test("opens the one note with the name, in whatever folder", () => {
    expect(create("bible/romans-8.md", [FROM, "bible/index.md", "far/away/Romans 8.md"])).toEqual({ kind: "open", path: "far/away/Romans 8.md" });
    expect(create("romans-8.md", [FROM, "far/away/Romans 8.md"])).toEqual({ kind: "open", path: "far/away/Romans 8.md" });
  });

  test("asks which of several, even when one is nearer", () => {
    const paths = ["bible/index.md", "bible/study/Romans 8.md", "far/away/romans-8.md"];
    expect(create("bible/romans-8.md", paths)).toEqual({ kind: "pick", name: "romans-8", paths: paths.slice(1) });
  });

  test("makes it at the address when no note has the name, and opens it if it is there by now", () => {
    expect(create("bible/romans-8.md", [FROM, "bible/index.md"])).toEqual({ kind: "make", folder: "bible", name: "romans-8.md" });
    expect(create("romans-8.md", [FROM])).toEqual({ kind: "make", folder: "", name: "romans-8.md" });
    expect(create("bible/romans-8.md", ["bible/romans-8.md", "x/romans-8.md"])).toEqual({ kind: "open", path: "bible/romans-8.md" });
  });
});

describe("a path link goes to the check only when the whole list has arrived without it", () => {
  const follow = jest.fn();
  const press = jest.fn();
  beforeEach(() => {
    follow.mockClear();
    press.mockClear();
  });
  const go = (files: { linkPaths: readonly string[]; notePathsIndexed?: boolean }, mode: "foreground" | "background" = "foreground") =>
    followOrMake(follow, press, files)!("bible/romans-8.md", mode);

  test("missing, it is checked; known, behind, or not yet listed, it is followed", () => {
    go({ linkPaths: [FROM], notePathsIndexed: true });
    expect(press).toHaveBeenCalledTimes(1);
    expect(follow).not.toHaveBeenCalled();
    go({ linkPaths: [FROM, "bible/romans-8.md"], notePathsIndexed: true });
    go({ linkPaths: [FROM], notePathsIndexed: true }, "background");
    go({ linkPaths: [FROM], notePathsIndexed: false });
    expect(press).toHaveBeenCalledTimes(1);
    expect(follow).toHaveBeenCalledTimes(3);
  });

  test("with nothing to press, following is untouched", () => {
    expect(followOrMake(follow, undefined, { linkPaths: [], notePathsIndexed: true })).toBe(follow);
  });
});

describe("a note put in the trash", () => {
  test("is no longer a name a link finds, nor is anything in a folder that went", () => {
    const indexed = ["a.md", "bible/romans.md", "bible/study/monday.md", "bible-notes.md"];
    expect(withoutRemoved(indexed, "a.md")).toEqual(indexed.slice(1));
    expect(withoutRemoved(indexed, "bible")).toEqual(["a.md", "bible-notes.md"]);
    expect(withoutRemoved(indexed, "bible/")).toEqual(["a.md", "bible-notes.md"]);
    expect(withoutRemoved(indexed, "gone.md")).toBe(indexed);
    expect(withoutRemoved(null, "a.md")).toBeNull();
  });
});

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
  jest.restoreAllMocks();
});

function mounted(context: Partial<NoteLinkContext>, doc = "see [[Romans 8]] today") {
  const ref: { current: NoteLinkContext } = { current: { path: FROM, paths: [FROM], onOpen: () => {}, ...context } };
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [markdownLanguage(), livePreview(), noteLinks(ref)] }),
    parent,
  });
  cleanup = () => (view.destroy(), parent.remove());
  return { view, link: () => view.contentDOM.querySelector(".cm-note-link-unresolved")! };
}

function touch(type: string): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const key of ["touches", "targetTouches", "changedTouches"]) {
    Object.defineProperty(event, key, { value: [{ clientX: 5, clientY: 5 }] });
  }
  return event;
}

const click = (target: Element, how: MouseEventInit = {}) => {
  const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, ...how });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

describe("in the editor", () => {
  test("a plain click says which name; ⌥ and middle clicks do not", () => {
    const onMissing = jest.fn();
    const { link } = mounted({ onMissing });
    expect(click(link())).toBe(true);
    expect(onMissing.mock.calls[0]![0]).toBe("Romans 8");
    click(link(), { altKey: true });
    click(link(), { button: 1 });
    expect(onMissing).toHaveBeenCalledTimes(1);
  });

  test("where notes can't be added, the link looks as it did and opens nothing", () => {
    const onOpen = jest.fn();
    const { link } = mounted({ onOpen });
    click(link());
    expect(onOpen).not.toHaveBeenCalled();
    expect(link().classList.contains("cm-note-link-makes")).toBe(false);
  });

  test("a tap makes; a hold opens the menu, with nothing to open in it, and does not", () => {
    let now = 1_000_000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
    const onMissing = jest.fn();
    const held: HeldLink[] = [];
    const { link } = mounted({ onMissing, onHold: (one) => held.push(one) });

    link().dispatchEvent(touch("touchstart"));
    now += 80;
    link().dispatchEvent(touch("touchend"));
    expect(onMissing).toHaveBeenCalledTimes(1);

    link().dispatchEvent(touch("touchstart"));
    now += TAP_MAX_MS + 100;
    link().dispatchEvent(touch("touchend"));
    expect(onMissing).toHaveBeenCalledTimes(1);
    expect(held).toEqual([{ label: "Romans 8", missing: "Romans 8", removable: true }]);
    expect(linkHoldActions(held[0]!, true)).toEqual(["edit", "remove"]);
  });
});

describe("a link written as a path", () => {
  const paths = [FROM, "bible/Romans 8.md", "bible/study/monday.md"];
  const faded = (doc: string, context: Partial<NoteLinkContext> = {}) =>
    mounted({ paths, whole: true, onMissing: () => {}, ...context }, doc).link();

  test("with no note there, it is faded like a name and a press asks for that path", () => {
    const onMissing = jest.fn();
    const onOpen = jest.fn();
    const link = faded("[[bible/hope]] here", { onMissing, onOpen });
    expect(link.classList.contains("cm-note-link-makes")).toBe(true);
    click(link);
    expect(onMissing.mock.calls[0]![0]).toBe("/bible/hope.md");
    expect(onOpen).not.toHaveBeenCalled();
    expect(plan("/bible/hope.md", paths)).toEqual({ kind: "make", folder: "bible", name: "hope.md" });
    expect(plan("/hope.md", paths)).toEqual({ kind: "make", folder: "", name: "hope.md" });
  });

  test("above the top of the workspace, it is faded and a press asks, so the reason is said", () => {
    for (const doc of ["[[../../../romans]] x", "[a](../../../romans.md) x", "[[../../../romans#v1]] x"]) {
      const onMissing = jest.fn();
      const link = faded(doc, { onMissing, whole: false });
      expect(link.classList.contains("cm-note-link-makes")).toBe(true);
      click(link);
      const target = onMissing.mock.calls[0]![0] as string;
      const answer = plan(target);
      expect(answer.kind === "refuse" && answer.message).toMatch(/above the top of this workspace/);
      cleanup?.();
    }
    // Where notes can't be made, or with the flag off, it is left as it was; so are a picture and a web address.
    expect(faded("[[../../../romans]] x", { onMissing: undefined })).toBeNull();
    for (const doc of ["![[../../../romans]] x", "[a](https://x.com/../../..) x", "[[../../romans]] x"]) expect(faded(doc, { whole: false })).toBeNull();
  });

  test("stays solid for a note or folder that is there, a picture, or a list that isn't whole", () => {
    for (const doc of ["[[bible/romans-8]] x", "[[bible/study]] x", "[a](bible/Romans%208.md) x", "![[bible/hope]] x"]) {
      expect(faded(doc)).toBeNull();
    }
    expect(faded("[[bible/hope]] x", { whole: false })).toBeNull();
    expect(faded("[[bible/hope]] x", { onMissing: undefined })).toBeNull();
  });
});

describe("the menu opens at the link", () => {
  const box = (left: number, right: number, top: number) => ({ left, right, top, bottom: top + 20, width: right - left, height: 20 }) as DOMRect;
  const draw = (...boxes: DOMRect[]) => jest.spyOn(Element.prototype, "getClientRects").mockReturnValue(boxes as unknown as DOMRectList);

  test("a press and a hold both say where the link is drawn", () => {
    let now = 1_000_000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
    const at: (LinkRect | undefined)[] = [];
    const { link } = mounted({ onMissing: (_, where) => at.push(where), onHold: (_, where) => at.push(where) });
    draw(box(140, 210, 300));
    click(link());
    link().dispatchEvent(touch("touchstart"));
    now += TAP_MAX_MS + 100;
    link().dispatchEvent(touch("touchend"));
    const words = { x: 140, y: 300, width: 70, height: 20 };
    expect(at).toEqual([words, words]);
  });

  test("a link that wraps is boxed over both lines, and one off screen has no box", () => {
    const { view } = mounted({});
    draw(box(600, 700, 300), box(40, 90, 324));
    expect(linkRect(view, { from: 4, to: 16 })).toEqual({ x: 40, y: 300, width: 660, height: 44 });
    // The hidden brackets draw an empty box at the end of the line above: not where the words are.
    draw(box(358, 358, 276), box(20, 173, 300));
    expect(linkRect(view, { from: 4, to: 16 })).toEqual({ x: 20, y: 300, width: 153, height: 20 });
    draw();
    expect(linkRect(view, { from: 4, to: 16 })).toBeUndefined();
  });

  test("on a phone it is moved from the web view's corner to the window's", () => {
    expect(inWindow({ x: 10, y: 50, width: 70, height: 20 }, { x: 0, y: 120 })).toEqual({ x: 10, y: 170, width: 70, height: 20 });
  });
});

describe("over the phone's bridge", () => {
  test("the place crosses with the name, and one that is not a box is dropped", () => {
    const at: unknown[] = [];
    const wired = connect({ doc: "see [[Romans 8]] today", editable: true }, { onMissingNote: (_, where) => at.push(where), onLinkHold: (_, where) => at.push(where) });
    cleanup = () => wired.destroy();
    wired.host.setLinks(FROM, [FROM], true);
    const where = { x: 1, y: 2, width: 3, height: 4 };
    const link = { label: "Romans 8", missing: "Romans 8", removable: true };
    const send = (message: object) => wired.fromWebView(JSON.stringify({ v: PROTOCOL_VERSION, ...message }));
    send({ type: "missing-note", target: "Romans 8", at: where });
    send({ type: "link-hold", link, at: where });
    send({ type: "missing-note", target: "Romans 8", at: { ...where, x: "1" } });
    send({ type: "link-hold", link });
    expect(at).toEqual([where, where, undefined, undefined]);
  });

  test("the host is told the name, and only where it said it would answer", () => {
    const asked: string[] = [];
    const wired = connect({ doc: "see [[Romans 8]] today", editable: true }, { onMissingNote: (target) => asked.push(target) });
    cleanup = () => wired.destroy();
    const message = JSON.stringify({ v: PROTOCOL_VERSION, type: "missing-note", target: "Romans 8" });
    const tapped = () =>
      wired.view.contentDOM
        .querySelector(".cm-note-link-unresolved")!
        .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));

    wired.host.setLinks(FROM, [FROM]);
    expect(wired.view.contentDOM.querySelector(".cm-note-link-makes")).toBeNull();
    wired.fromWebView(message);
    expect(asked).toEqual([]);

    wired.host.setLinks(FROM, [FROM], true);
    tapped();
    expect(asked).toEqual(["Romans 8"]);
    wired.fromWebView(JSON.stringify({ v: PROTOCOL_VERSION, type: "missing-note", target: 7 }));
    expect(asked).toEqual(["Romans 8"]);
  });
});
