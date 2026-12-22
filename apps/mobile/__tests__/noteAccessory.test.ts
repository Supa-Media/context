/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

/*
  The notch and the home indicator, as a number.

  Every screen now clears them through `features/app/Screen.tsx`, which reads
  `useSafeAreaInsets` — and that hook throws outside a `SafeAreaProvider`
  rather than answering zero. Mocking the hook is the same trade
  `appFrameRender.test.ts` makes: the insets are the platform's business, and a
  provider here would be a second thing under test.
*/
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

/**
 * THE KEYBOARD ACCESSORY BAR.
 *
 * The complaint it answers is one sentence long: on a phone, with a note open,
 * "it is also impossible to dismiss the keyboard". The keyboard covers the
 * bottom bar, so while it is up the app has no controls at all — including no
 * way to put it away. Obsidian's answer is a row of keys riding above the
 * keyboard with a dismiss key on the end of it, and this is ours.
 *
 * Two kinds of thing are pinned here, and only one of them is about pixels.
 *
 * **When the bar exists at all.** Three conditions, each of which is a real bug
 * if it inverts: a desktop showing a floating toolbar it has chords for, a bar
 * of write commands over a note the viewer may not write, and a bar hanging
 * over a keyboard that is not up.
 *
 * **What a key actually does to the file**, which is the one that would cost
 * somebody their data. On a phone `NoteEditor` hands the editor the note's
 * *body* and re-attaches the frontmatter in front of every edit before it
 * reaches `onChange`. The accessory bar's keys are the editor's own commands
 * precisely so they travel that same path — press bold and what leaves the
 * component has to be the whole file again. A bar that wrote to the buffer by
 * any other route would silently drop the YAML block of every captured note the
 * first time somebody bolded a word on their phone, with nothing on screen to
 * say so. That is the assertion this file exists for.
 */

/**
 * The editor is stubbed, and — as in `noteProperties.test.ts` — that is the
 * point rather than a shortcut past it.
 *
 * What is under test is a contract between three components: the bar calls a
 * command, the editor turns it into text, and `NoteEditor` puts the frontmatter
 * back. Driving the real editor means typing into CodeMirror's contenteditable
 * under jsdom, which tests CodeMirror's DOM handling far more than it tests any
 * of that — and `liveEditorMount.test.ts` already owns CodeMirror.
 *
 * So the stub is a *real* implementation of `EditorControls` over the value it
 * was handed: `wrap` and `toggleLinePrefix` do the string surgery the native
 * half does and send the result back through the real `onChange` the component
 * built. Undo, redo and blur are counted, because on the two real platforms
 * they are the platform's business and there is nothing here to assert about
 * them beyond "the press reached the editor".
 *
 * Everything the factory touches is `mock`-prefixed: `jest.mock` is hoisted
 * above these declarations, and Jest only permits a factory to reach
 * out-of-scope names under that convention.
 */
type MockControls = {
  wrap(before: string, after: string): void;
  toggleLinePrefix(prefix: string): void;
  lineStyle(prefix: string): void;
  titleHint(text: string | null): void;
  itemHint(text: string | null): void;
  insertLink(ask?: (text: string) => void): void;
  applyLink(link: unknown): void;
  cancelLink(): void;
  undo(): void;
  redo(): void;
  blur(): void;
};

interface MockEditorProps {
  value: string;
  onChange: (text: string) => void;
  onVersionedChange?: (text: string, revision: string) => void;
  controls?: (api: MockControls | null) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onLineState?: (state: { style: "title" | "heading" | "body"; list: "bullet" | "number" | "task" | null; selected?: boolean }) => void;
}

/** The caret/selection the commands act on, in the *body*'s coordinates. */
const mockSelection = { start: 0, end: 0 };
const mockCalls = { undo: 0, redo: 0, blur: 0 };
/** What the Link sheet told the editor: each pick, and each cancel. */
const mockLink: { applied: unknown[]; cancelled: number } = { applied: [], cancelled: 0 };
let mockProps: MockEditorProps | null = null;
/** Each line the note asked to draw under a new note's title (`untitledTitle.ts`). */
const mockHints: (string | null)[] = [];

jest.mock("../features/console/files/LiveEditor", () => ({
  LiveEditor: (props: MockEditorProps) => {
    mockProps = props;
    props.controls?.({
      wrap(before: string, after: string) {
        const text = props.value;
        const { start, end } = mockSelection;
        props.onChange(
          text.slice(0, start) +
            before +
            text.slice(start, end) +
            after +
            text.slice(end),
        );
      },
      toggleLinePrefix(prefix: string) {
        const text = props.value;
        const from = text.lastIndexOf("\n", mockSelection.start - 1) + 1;
        props.onChange(
          text.startsWith(prefix, from)
            ? text.slice(0, from) + text.slice(from + prefix.length)
            : text.slice(0, from) + prefix + text.slice(from),
        );
      },
      lineStyle(prefix: string) {
        // The real command: whatever heading marks the line has, swapped for these.
        const text = props.value;
        const from = text.lastIndexOf("\n", mockSelection.start - 1) + 1;
        const marks = /^#{1,6} /.exec(text.slice(from))?.[0] ?? "";
        props.onChange(text.slice(0, from) + prefix + text.slice(from + marks.length));
      },
      titleHint(text: string | null) {
        mockHints.push(text);
      },
      itemHint() {},
      insertLink(ask?: (text: string) => void) {
        // The real command (`runCommand` in editorSetup.ts): with words
        // selected and a sheet to ask, it saves them and asks, writing
        // nothing; otherwise `[[]]` over the selection, as it always was.
        const text = props.value;
        const { start, end } = mockSelection;
        if (ask !== undefined && end > start) {
          ask(text.slice(start, end));
          return;
        }
        props.onChange(`${text.slice(0, start)}[[]]${text.slice(end)}`);
        mockSelection.start = start + 2;
        mockSelection.end = start + 2;
      },
      applyLink(link: unknown) {
        mockLink.applied.push(link);
      },
      cancelLink() {
        mockLink.cancelled += 1;
      },
      undo() {
        mockCalls.undo += 1;
      },
      redo() {
        mockCalls.redo += 1;
      },
      blur() {
        mockCalls.blur += 1;
      },
    });
    return null;
  },
}));

const { NoteEditor } =
  require("../features/console/files/NoteEditor") as typeof import("../features/console/files/NoteEditor");
const { splitForPhone } =
  require("../features/console/files/frontmatter") as typeof import("../features/console/files/frontmatter");
const { emptyEditor } =
  require("../features/console/files/editor") as typeof import("../features/console/files/editor");

type EditorState = import("../features/console/files/editor").EditorState;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATH = "0-inbox/email/3efac11d4eead8832e5b1236.md";

const FRONTMATTER = [
  "---",
  'captured: "2026-08-29T02:51:47.360Z"',
  'source: "email"',
  'subject: "Re: the storage binding"',
  "---",
].join("\n");

const BODY = ["", "# Notes", "", "The first paragraph of the note itself.", ""].join("\n");

const FILE = `${FRONTMATTER}\n${BODY}`;

/**
 * Every key on the bar, and the name a screen reader reads for it.
 *
 * Written out rather than imported from the component: a table that is the same
 * object the code uses asserts that the code equals itself. `tag` and `attach`
 * are deliberately absent — Context has no tag model and no attachment upload,
 * and the component says so where the row is defined.
 */
const KEYS: [id: string, label: string][] = [
  ["task", "Checklist"],
  ["bullet", "Bulleted list"],
  ["format", "Formatting"],
  ["dismiss", "Done"],
];

/** Behind Aa, row by row (board 3 of `meeting-2026-10-17/phone-inbox/`). */
const PANEL_KEYS: [id: string, label: string][] = [
  ["title", "Title"],
  ["heading", "Heading"],
  ["body", "Body"],
  ["bold", "Bold"],
  ["italic", "Italic"],
  ["underline", "Underline"],
  ["strike", "Strikethrough"],
  ["link", "Insert link"],
  ["list", "Bulleted list"],
  ["number", "Numbered list"],
  ["checklist", "Checklist"],
  ["undo", "Undo"],
  ["redo", "Redo"],
];

function stateFor(over: Partial<EditorState> = {}): EditorState {
  return { ...emptyEditor, status: "clean", path: PATH, baseline: FILE, draft: FILE, ...over };
}

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  mockProps = null;
});

beforeEach(() => {
  mockSelection.start = 0;
  mockSelection.end = 0;
  mockCalls.undo = 0;
  mockCalls.redo = 0;
  mockCalls.blur = 0;
  mockLink.applied = [];
  mockLink.cancelled = 0;
  mockHints.length = 0;
});

/** The editor inside a frame whose `setScrolledAway` the test can watch; with none, the frame's own default. */
function frameAround(setScrolledAway: ((away: boolean) => void) | undefined, editor: ReturnType<typeof createElement>) {
  if (setScrolledAway === undefined) return editor;
  const { FrameContext } = require("../features/app/appFrame/context") as typeof import("../features/app/appFrame/context");
  const Probe = () => {
    const frame = (require("../features/app/appFrame/context") as typeof import("../features/app/appFrame/context")).useFrame();
    return createElement(FrameContext.Provider, { value: { ...frame, setScrolledAway } }, editor);
  };
  return createElement(Probe);
}

/**
 * A phone, mounted for real.
 *
 * react-native-web measures `document.documentElement.clientWidth`, which jsdom
 * reports as 0 — the trap `appFrameRender.test.ts` documents at length. Without
 * the stub every density reads as `compact` by accident, and the pointer test
 * below would pass for the wrong reason.
 */
function mountEditor(
  width: number,
  { state = stateFor(), canEdit = true, presence, notePaths, setScrolledAway }: {
    setScrolledAway?: (away: boolean) => void;
    state?: EditorState;
    canEdit?: boolean;
    notePaths?: readonly string[];
    presence?: import("../features/console/presence/usePresence").Presence;
  } = {},
) {
  const changes: string[] = [];

  Object.defineProperty(document.documentElement, "clientWidth", {
    value: width,
    configurable: true,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    value: 956,
    configurable: true,
  });
  // Inside `act` because a root mounted by an earlier `mountEditor` in the same
  // test is still alive and subscribed: `useWindowDimensions` sets state from
  // this event, and React warns about an update it did not see coming.
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });

  act(() => {
    root.render(
      frameAround(setScrolledAway, createElement(NoteEditor, {
        state,
        canEdit,
        presence,
        notePaths,
        onChange: (text: string) => changes.push(text),
        onSave: jest.fn() as () => void,
        onDiscard: jest.fn() as () => void,
        onUseTheirs: jest.fn() as () => void,
        onKeepMine: jest.fn() as () => void,
      })),
    );
  });

  const find = (testId: string) =>
    container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const press = (node: HTMLElement | null) => {
    if (node === null) throw new Error("nothing to press");
    act(() => {
      node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };

  return {
    container,
    changes,
    find,
    bar: () => find("note-accessory"),
    editor: () => {
      if (mockProps === null) throw new Error("the editor was never rendered");
      return mockProps;
    },
    focus: () => act(() => mockProps?.onFocus?.()),
    blur: () => act(() => mockProps?.onBlur?.()),
    /**
     * A finger dragging the note.
     *
     * Dispatched on the element the real `ScrollView` rendered, so what is
     * exercised is the handler the component actually attached rather than a
     * callback this file invented for itself.
     */
    scroll: (to?: number) => {
      const scroller = find("note-scroll");
      if (scroller === null) throw new Error("the note has no scroller");
      if (to !== undefined) scroller.scrollTop = to;
      act(() => {
        scroller.dispatchEvent(new Event("scroll"));
      });
    },
    press,
    /** Aa: the panel the rest of the keys live in. */
    format: () => press(find("note-accessory-format")),
  };
}

/* -------------------------------------------------------------------------- */

describe("when the bar is on screen", () => {
  test("not until the note is focused, and not once it is let go of again", () => {
    const app = mountEditor(390);
    expect(app.bar()).toBeNull();

    app.focus();
    expect(app.bar()).not.toBeNull();

    app.blur();
    expect(app.bar()).toBeNull();
  });

  /**
   * **A scroll gesture is not an edit intent**, and on a phone it was one.
   *
   * The editable surface at this density *is* the document, so a swipe hands
   * the pan to the note's scroller and then hands the caret to the editor on
   * touch-up. Measured while `LiveEditor` on native was still a `TextInput`;
   * the surface is a `WebView` now and the rule is unchanged, because what
   * raises the bar is the focus that arrives, not what reported it. Verified
   * on an iPhone 16 Pro Max:
   * swiping to read a long note raised the formatting bar, put the frame's own
   * toolbar away, and left no way to read to the end of a note without being
   * dropped into an editor nobody asked for.
   *
   * The rule is `SCROLL_GRACE_MS` in `NoteEditor`: a focus that arrives while
   * the note is still moving is part of the swipe, and the caret goes straight
   * back. `blur` is counted as well as the bar, because a bar that is merely
   * hidden over a focused input is a keyboard covering the note with no way to
   * dismiss it.
   */
  test("never because somebody scrolled the note", () => {
    const app = mountEditor(390);
    app.scroll();
    app.focus();

    expect(app.bar()).toBeNull();
    expect(mockCalls.blur).toBe(1);
  });

  /**
   * And the other half, which is what stops the fix being "the phone cannot be
   * typed into": once the note has come to rest, a press still opens the
   * keyboard. Driven by moving the clock past the grace rather than by waiting,
   * so the test does not spend a quarter of a second proving it.
   */
  test("but a press after the note has come to rest still opens it", () => {
    const app = mountEditor(390);
    app.scroll();

    const settled = Date.now() + 1_000;
    const clock = jest.spyOn(Date, "now").mockReturnValue(settled);
    try {
      app.focus();
    } finally {
      clock.mockRestore();
    }

    expect(app.bar()).not.toBeNull();
    expect(mockCalls.blur).toBe(0);
  });

  /**
   * A pointer already has a keyboard, and the chords that come with it. A
   * floating toolbar over a desktop editor is chrome nobody asked for — and
   * there is no soft keyboard for it to ride above in the first place.
   */
  test("never on a pointer, focused or not", () => {
    const app = mountEditor(1440);
    app.focus();
    expect(app.bar()).toBeNull();
  });

  /**
   * Every key on this bar writes to the note. On `privacy.md`, or in somebody
   * else's context you were invited into as a reader, all of them would fail —
   * and a row of controls that cannot do anything is worse than no row.
   */
  test("never over a note this viewer may not write", () => {
    const readerView = mountEditor(390, { canEdit: false });
    readerView.focus();
    expect(readerView.bar()).toBeNull();

    const manifest = mountEditor(390, { state: stateFor({ readOnly: true }) });
    manifest.focus();
    expect(manifest.bar()).toBeNull();
  });
});

describe("what the keys do", () => {
  test("a phone's collaborative editor preserves full-document coordinates and opaque revisions", () => {
    const changes: string[] = [];
    const versioned: [string, string][] = [];
    const presence = {
      phase: "idle",
      collaboration: {
        ready: true,
        status: "saved",
        onChange: (text: string) => changes.push(text),
        onVersionedChange: (text: string, revision: string) => versioned.push([text, revision]),
      },
    } as unknown as import("../features/console/presence/usePresence").Presence;
    const app = mountEditor(390, { presence });
    expect(app.editor().value).toBe(FILE);
    app.focus();
    mockSelection.start = FILE.indexOf("first");
    mockSelection.end = mockSelection.start + "first".length;
    app.format();
    app.press(app.find("note-accessory-bold"));
    expect(changes).toEqual([FILE.replace("first", "**first**")]);
    app.editor().onVersionedChange?.(FILE, "opaque-yjs-snapshot");
    expect(versioned).toEqual([[FILE, "opaque-yjs-snapshot"]]);
  });
  /**
   * THE ONE THAT WOULD COST SOMEBODY THEIR DATA.
   *
   * The editor is handed the body; what leaves `NoteEditor` has to be the whole
   * file again — for a key press exactly as for a keystroke. If this fails,
   * every captured note loses its `captured:`, `source:` and `subject:` lines
   * the first time anybody bolds a word on their phone.
   */
  test("bold wraps the selection and the frontmatter is still in front of it", () => {
    const app = mountEditor(390);
    app.focus();

    const { held: frontmatter, shown: body } = splitForPhone(FILE);
    // The editor is given the body alone, so the selection is in its
    // coordinates — which is the offset bug this would catch if the two ever
    // stopped agreeing.
    expect(app.editor().value).toBe(body);

    const start = body.indexOf("first");
    mockSelection.start = start;
    mockSelection.end = start + "first".length;

    app.format();
    app.press(app.find("note-accessory-bold"));

    expect(app.changes).toHaveLength(1);
    expect(app.changes[0]).toBe(
      frontmatter +
        body.slice(0, start) +
        "**first**" +
        body.slice(start + "first".length),
    );
    expect(app.changes[0]!.startsWith(FRONTMATTER)).toBe(true);
  });

  test("italic wraps with a single marker, and still carries the block", () => {
    const app = mountEditor(390);
    app.focus();

    const { held: frontmatter, shown: body } = splitForPhone(FILE);
    const start = body.indexOf("first");
    mockSelection.start = start;
    mockSelection.end = start + "first".length;

    app.format();
    app.press(app.find("note-accessory-italic"));
    expect(app.changes[0]).toBe(
      frontmatter + body.slice(0, start) + "*first*" + body.slice(start + "first".length),
    );
  });

  /**
   * The two prefix keys, on the line the caret is on — and off it again, which
   * is what makes a bar with one key per prefix usable at all.
   */
  test.each([
    ["task", "- [ ] ", false],
    ["bullet", "- ", false],
    ["number", "1. ", true],
    ["checklist", "- [ ] ", true],
    ["title", "# ", true],
    ["heading", "## ", true],
  ])("%s puts its prefix on the caret's line", (id, prefix, behindAa) => {
    const app = mountEditor(390);
    app.focus();
    if (behindAa) app.format();

    const { held: frontmatter, shown: body } = splitForPhone(FILE);
    const line = body.indexOf("The first paragraph");
    mockSelection.start = line + 4;
    mockSelection.end = line + 4;

    app.press(app.find(`note-accessory-${id}`));
    expect(app.changes[0]).toBe(
      frontmatter + body.slice(0, line) + prefix + body.slice(line),
    );
    expect(app.changes[0]!.startsWith(FRONTMATTER)).toBe(true);
  });

  /**
   * A2 in the editor-polish sweep, reversing `NoteAccessory.tsx`'s own
   * earlier argument against a link key — see
   * `docs/decisions/app-and-console.md`, "A link key on the accessory bar".
   */
  test("link with nothing selected inserts [[]] at the caret", () => {
    const app = mountEditor(390);
    app.focus();

    const { held: frontmatter, shown: body } = splitForPhone(FILE);
    const start = body.indexOf("first");
    mockSelection.start = start;
    mockSelection.end = start;

    app.format();
    app.press(app.find("note-accessory-link"));

    expect(app.changes[0]).toBe(frontmatter + body.slice(0, start) + "[[]]" + body.slice(start));
    expect(sheet()).toBeNull();
  });



  test("undo and redo reach the editor rather than being reimplemented here", () => {
    const app = mountEditor(390);
    app.focus();

    app.format();
    app.press(app.find("note-accessory-undo"));
    app.press(app.find("note-accessory-redo"));

    expect(mockCalls).toMatchObject({ undo: 1, redo: 1 });
    // Nothing was written: undo is the editor's own history on both platforms,
    // and a bar that emitted text of its own would be a second one.
    expect(app.changes).toEqual([]);
  });

  /** Body is a line style too: it takes a heading's marks off and nothing else. */
  test("title then heading then body swaps the line's marks rather than stacking them", () => {
    const app = mountEditor(390);
    app.focus();
    app.format();
    const { shown: body } = splitForPhone(FILE);
    mockSelection.start = body.indexOf("Notes");
    mockSelection.end = mockSelection.start;

    app.press(app.find("note-accessory-heading"));
    expect(app.changes.at(-1)).toContain("\n## Notes\n");
    app.press(app.find("note-accessory-body"));
    expect(app.changes.at(-1)).toContain("\nNotes\n");
    expect(app.changes.at(-1)!.startsWith(FRONTMATTER)).toBe(true);
  });

  test("Aa opens the panel and closes it again, and Done closes it too", () => {
    const app = mountEditor(390);
    app.focus();
    expect(app.find("note-accessory-panel")).toBeNull();
    app.format();
    expect(app.find("note-accessory-panel")).not.toBeNull();
    expect(app.find("note-accessory-format")?.getAttribute("aria-label")).toBe("Hide formatting");
    app.format();
    expect(app.find("note-accessory-panel")).toBeNull();
    app.format();
    app.press(app.find("note-accessory-dismiss"));
    expect(app.find("note-accessory-panel")).toBeNull();
  });

  /**
   * Board 3: the panel lights what the caret's line already is — its style
   * and its list — as the editor reports it.
   *
   * SABOTAGE: dropping `active` from `NoteAccessory` fails this.
   */
  test("the panel lights the caret line's style and list", () => {
    const app = mountEditor(390);
    app.focus();
    app.format();
    const pressed = (id: string) => app.find(`note-accessory-${id}`)?.getAttribute("aria-pressed");
    expect(pressed("body")).toBe("true");
    expect(pressed("title")).toBe("false");

    act(() => app.editor().onLineState?.({ style: "heading", list: "task" }));
    expect(pressed("heading")).toBe("true");
    expect(pressed("body")).toBe("false");
    expect(pressed("checklist")).toBe("true");
    expect(pressed("list")).toBe("false");
  });

  /**
   * Owner, 2026-11-08: "bold italic, underline when a word is highlighted".
   * Words selected, the list keys and the microphone give way to B I U;
   * nothing selected, they come back.
   *
   * SABOTAGE: always passing `BAR_KEYS` in `NoteAccessory` fails this.
   */
  test("words selected, the bar is bold, italic and underline", () => {
    const app = mountEditor(390);
    app.focus();
    expect(app.find("note-accessory-task")).not.toBeNull();
    expect(app.find("note-accessory-bold")).toBeNull();

    act(() => app.editor().onLineState?.({ style: "body", list: null, selected: true }));
    expect(app.find("note-accessory-task")).toBeNull();
    expect(app.find("note-accessory-bullet")).toBeNull();
    expect(app.find("note-accessory-mic")).toBeNull();
    expect(app.find("note-accessory-bold")?.getAttribute("aria-label")).toBe("Bold");
    expect(app.find("note-accessory-italic")?.getAttribute("aria-label")).toBe("Italic");
    expect(app.find("note-accessory-underline")?.getAttribute("aria-label")).toBe("Underline");
    expect(app.find("note-accessory-format")).not.toBeNull();
    expect(app.find("note-accessory-dismiss")).not.toBeNull();

    act(() => app.editor().onLineState?.({ style: "body", list: null, selected: false }));
    expect(app.find("note-accessory-bold")).toBeNull();
    expect(app.find("note-accessory-task")).not.toBeNull();
  });

  test("underline wraps the selection in <u> tags, and carries the frontmatter", () => {
    const app = mountEditor(390);
    app.focus();
    const { held: frontmatter, shown: body } = splitForPhone(FILE);
    const start = body.indexOf("first");
    mockSelection.start = start;
    mockSelection.end = start + "first".length;

    act(() => app.editor().onLineState?.({ style: "body", list: null, selected: true }));
    app.press(app.find("note-accessory-underline"));

    expect(app.changes[0]).toBe(
      frontmatter + body.slice(0, start) + "<u>first</u>" + body.slice(start + "first".length),
    );
  });

  /** The key the whole bar exists for. */
  test("dismiss releases the editing surface", () => {
    const app = mountEditor(390);
    app.focus();

    app.press(app.find("note-accessory-dismiss"));
    expect(mockCalls.blur).toBe(1);
  });
});

/**
 * THE LINK SHEET, screen 10 of the phone artboards.
 *
 * This used to be the test that pinned "link drops the selected text", and
 * that was the behaviour the owner reported: select words, press the key,
 * lose them. Now the key hands the words to a sheet with one field, and the
 * editor is told what was picked — or that nothing was. The text each pick
 * writes is `linkSelection.test.ts`'s; this is the sheet between the press
 * and the pick.
 *
 * The sheet is a `Modal`, which react-native-web portals to `document.body`,
 * so it is looked up there rather than inside the editor's container.
 */
function sheet(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="link-sheet"]');
}

function typeInto(node: HTMLElement | null, text: string): void {
  if (!(node instanceof HTMLInputElement)) throw new Error("the sheet has no field");
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(node, text);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function rowTitles(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="link-sheet-row-"]')).map(
    (row) => row.getAttribute("aria-label") ?? "",
  );
}

describe("a new note's title", () => {
  /** Board 3: "Your agent will file it" under a note in the Inbox, and nothing elsewhere. */
  test("a note in the Inbox asks for the line under its title, and one elsewhere does not", () => {
    mountEditor(390, { state: stateFor({ path: "inbox/untitled-2026-10-17.md" }) });
    expect(mockHints.at(-1)).toBe("Your agent will file it");

    mountEditor(390, { state: stateFor({ path: "projects/untitled-2026-10-17.md" }) });
    expect(mockHints.at(-1)).toBeNull();
  });
});

describe("the link key over selected words", () => {
  function withWordsSelected(notePaths?: readonly string[]) {
    const app = mountEditor(390, { notePaths });
    app.focus();
    const { shown: body } = splitForPhone(FILE);
    const start = body.indexOf("first paragraph");
    mockSelection.start = start;
    mockSelection.end = start + "first paragraph".length;
    app.format();
    app.press(app.find("note-accessory-link"));
    return app;
  }

  test("opens the sheet on those words and writes nothing", () => {
    const app = withWordsSelected();
    expect(sheet()).not.toBeNull();
    expect(sheet()?.textContent).toContain("Link");
    expect(sheet()?.textContent).toContain("“first paragraph”");
    expect(app.changes).toEqual([]);
    // Nothing typed yet: no rows, the field's placeholder says what to do.
    expect(rowTitles()).toEqual([]);
  });

  test("a web address offers one row, and picking it links the words to that page", () => {
    const app = withWordsSelected();
    typeInto(document.querySelector('[data-testid="link-sheet-field"]'), "example.com/launch");
    expect(rowTitles()).toEqual(["Link to this web page, https://example.com/launch"]);

    app.press(document.querySelector('[data-testid="link-sheet-row-web"]'));
    expect(mockLink.applied).toEqual([{ kind: "url", url: "https://example.com/launch" }]);
    expect(sheet()).toBeNull();
  });

  test("a name offers a link to the name itself, which may not exist yet", () => {
    const app = withWordsSelected();
    typeInto(document.querySelector('[data-testid="link-sheet-field"]'), "launch");
    expect(rowTitles()).toEqual(['Link to "launch", A note that may not exist yet']);

    app.press(document.querySelector('[data-testid="link-sheet-row-free"]'));
    expect(mockLink.applied).toEqual([{ kind: "note", target: "launch" }]);
  });

  test("a name lists the notes it matches, by title and folder, and picks the path `[[` writes", () => {
    const app = withWordsSelected(["1-projects/launch-plan.md", "2-areas/ops/launch-checklist.md", PATH]);
    typeInto(document.querySelector('[data-testid="link-sheet-field"]'), "launch");
    expect(rowTitles()).toEqual([
      "launch-plan, 1-projects",
      "launch-checklist, 2-areas/ops",
      'Link to "launch", A note that may not exist yet',
    ]);

    app.press(document.querySelector('[data-testid="link-sheet-row-note:1-projects/launch-plan"]'));
    expect(mockLink.applied).toEqual([{ kind: "note", target: "1-projects/launch-plan" }]);
  });

  test("the scrim closes it, and the editor is told to put the selection back", () => {
    const app = withWordsSelected();
    app.press(document.querySelector('[aria-label="Close without linking"]'));
    expect(sheet()).toBeNull();
    expect(mockLink).toEqual({ applied: [], cancelled: 1 });
  });

  test("so does Escape in the field", () => {
    withWordsSelected();
    const field = document.querySelector<HTMLElement>('[data-testid="link-sheet-field"]');
    act(() => {
      field?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(sheet()).toBeNull();
    expect(mockLink.cancelled).toBe(1);
  });

  test("Return picks the first row, which is drawn as the default", () => {
    withWordsSelected();
    const field = document.querySelector<HTMLElement>('[data-testid="link-sheet-field"]');
    typeInto(field, "https://example.com");
    act(() => {
      field?.dispatchEvent(new KeyboardEvent("keypress", { key: "Enter", bubbles: true }));
      field?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(mockLink.applied).toEqual([{ kind: "url", url: "https://example.com" }]);
    expect(mockLink.cancelled).toBe(0);
  });
});

/**
 * An icon carries nothing to a screen reader, and on a phone there is no menu
 * and no keymap to reach these commands by instead — so an unlabelled key here
 * is a command that, for one reader, does not exist. `BottomBar`'s rule.
 */
describe("every key says what it is", () => {
  test.each(KEYS)("%s is announced as %s", (id, label) => {
    const app = mountEditor(390);
    app.focus();
    expect(app.find(`note-accessory-${id}`)?.getAttribute("aria-label")).toBe(label);
  });

  test.each(PANEL_KEYS)("behind Aa, %s is announced as %s", (id, label) => {
    const app = mountEditor(390);
    app.focus();
    app.format();
    expect(app.find(`note-accessory-${id}`)?.getAttribute("aria-label")).toBe(label);
  });

  test("and there is nothing on the bar that is not on that list", () => {
    const app = mountEditor(390);
    app.focus();

    const keys = Array.from(
      app.container.querySelectorAll<HTMLElement>('[data-testid^="note-accessory-"]'),
    );
    expect(keys.map((key) => key.getAttribute("data-testid"))).toEqual(
      KEYS.map(([id]) => `note-accessory-${id}`),
    );
    for (const key of keys) {
      expect(key.getAttribute("aria-label")).not.toBe("");
      expect(key.getAttribute("aria-label")).not.toBeNull();
    }
  });
});

describe("the bottom bar while reading on (N-P1)", () => {
  test("scrolling on down a note on a phone puts the bar away, and back up brings it back", () => {
    const calls: boolean[] = [];
    const app = mountEditor(390, { setScrolledAway: (away) => calls.push(away) });
    calls.length = 0;
    // react-native-web drops a scroll event within 16ms of the last (`scrollEventThrottle`), so time moves on.
    let now = Date.now();
    const clock = jest.spyOn(Date, "now").mockImplementation(() => now);
    try {
      app.scroll(400);
      expect(calls.at(-1)).toBe(true);
      now += 100;
      app.scroll(300);
      expect(calls.at(-1)).toBe(false);
    } finally {
      clock.mockRestore();
    }
  });
});
