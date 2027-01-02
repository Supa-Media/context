/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { NoteResume } from "../features/meetings/page/noteRecording";
import { ConsoleDataProvider } from "../features/console/ConsoleDataContext";
import type { ConsoleData } from "../features/console/types";

/**
 * The property chips under a note's name (`noteEditor/chips/`).
 *
 * "it will probably be good to have a dropdown for the frontmatter as well for
 * new notes even if it doesnt exist yet" and, shown the boards, "I like the
 * chips" (owner, 2026-10-14). These mount the real `NoteEditor` with the
 * editor stubbed — the stub keeps the `propertyHost` it is handed, which is
 * the element the web editor puts under the title and the chips are portalled
 * into — and read what reaches `onChange`, because what matters is the file:
 * one front matter line, every other byte where it was.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits, and reverted.
 *
 * 1. **`chipsOn` without `chipsFit`** — "a website page gets no chips"
 *    fails.
 * 2. **`showUnset` ignoring `revealed`/`fresh`** (always true) — "a written-in
 *    note keeps its faint chips out of sight" fails.
 * 3. **`useStatusList` ignoring the folder's own list** (defaults always) —
 *    "the folder's own words" fails.
 */

let lastEditorProps: Record<string, unknown> = {};
jest.mock("../features/console/files/LiveEditor", () => ({
  LiveEditor: (props: Record<string, unknown>) => {
    lastEditorProps = props;
    return null;
  },
}));

const { NoteEditor } =
  require("../features/console/files/NoteEditor") as typeof import("../features/console/files/NoteEditor");
const { emptyEditor } =
  require("../features/console/files/editor") as typeof import("../features/console/files/editor");

type EditorState = import("../features/console/files/editor").EditorState;
type FolderListSource = import("../features/console/files/listBlock/model").FolderListSource;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  lastEditorProps = {};
});

const { askAddProperty } =
  require("../features/console/files/noteEditor/chips/addPropertyAsk") as typeof import("../features/console/files/noteEditor/chips/addPropertyAsk");

function mount({
  width = 1440,
  canEdit = true,
  draft = "",
  path = "projects/cafe/untitled-2026-10-14.md",
  folderLists,
  madeHere = false,
  meetingsOn,
}: { madeHere?: boolean; meetingsOn?: boolean; width?: number; canEdit?: boolean; draft?: string; path?: string; folderLists?: FolderListSource } = {}) {
  const changes: string[] = [];
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 956, configurable: true });
  window.dispatchEvent(new Event("resize"));

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  let state: EditorState = { ...emptyEditor, status: "clean", path, baseline: draft, draft, ...(madeHere ? { madeHere: true as const } : {}) };
  /** In a console, over a meeting that can be carried on, with Meetings' switch as given. */
  const placed = (editor: ReactElement) => meetingsOn === undefined ? editor : createElement(ConsoleDataProvider, {
    value: { demo: false, contexts: [], selectedContextId: "w", contextPlugins: { state: "ready", settingsError: null, plugins: [{ id: "context-app-meetings", enabled: meetingsOn }] } } as unknown as ConsoleData,
    children: createElement(NoteResume.Provider, { value: { link: createElement("button", { "data-testid": "meeting-resume" }), problem: null } }, editor),
  });
  const render = () =>
    root.render(
      placed(createElement(NoteEditor, {
        state,
        canEdit,
        ...(folderLists === undefined ? {} : { folderLists }),
        onChange: (text: string) => {
          changes.push(text);
          state = { ...state, status: "dirty", draft: text };
          render();
        },
        onSave: jest.fn() as () => void,
        onDiscard: jest.fn() as () => void,
        onUseTheirs: jest.fn() as () => void,
        onKeepMine: jest.fn() as () => void,
      })),
    );
  act(render);

  const host = () => (lastEditorProps.propertyHost as HTMLElement | null | undefined) ?? null;
  const chip = (testId: string) => host()?.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? null;
  const anywhere = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? host()?.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? null;
  // A chip measures itself before its menu opens, which takes a frame.
  const press = async (node: HTMLElement | null) => {
    if (node === null) throw new Error("nothing to press");
    act(() => {
      node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  };
  return { changes, host, chip, anywhere, press, container, latest: () => changes.at(-1) };
}

const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

const hidden = (node: HTMLElement | null) => node !== null && getComputedStyle(node).opacity === "0";

/** "Add a property" and one of the rows under it, as the pointer goes there. */
const add = async (app: ReturnType<typeof mount>, row: string) => {
  await app.press(app.chip("note-chip-more"));
  await app.press(app.anywhere(`menu-item-open:${row}`));
};

describe("a new note", () => {
  test("offers one quiet Add a property, with every property under it and nothing written", async () => {
    // A row of empty chips for each until 2026-12-22 (Quiet): four offers above the first word.
    const app = mount();
    expect(app.host()).not.toBeNull();
    const more = app.chip("note-chip-more")!;
    expect(more.textContent).toBe("Add a property");
    expect(hidden(more)).toBe(false);
    await app.press(more);
    for (const key of ["status", "owner", "priority", "due", "tags"]) {
      expect(app.anywhere(`menu-item-open:${key}`)).not.toBeNull();
    }
    expect(app.changes).toEqual([]);
  });

  test("picking a status gives a note with no front matter its first line", async () => {
    const app = mount();
    await add(app, "status");
    // The default list, in its groups.
    expect(app.anywhere("menu-item-set:status:to do")).not.toBeNull();
    expect(app.anywhere("menu-item-set:status:finished")).not.toBeNull();
    await app.press(app.anywhere("menu-item-set:status:in progress"));
    expect(app.latest()).toBe("---\nstatus: in progress\n---\n");
    // Said in the lists' words: never a bare "In progress" (UI guide 7).
    expect(app.chip("note-chip-status")!.textContent).toBe("On track");
  });

  test("keeps the body exactly as it was", async () => {
    const draft = "# Order the espresso machine\n";
    const app = mount({ draft });
    await add(app, "priority");
    await app.press(app.anywhere("menu-item-set:priority:p1"));
    expect(app.latest()).toBe(`---\npriority: p1\n---\n\n${draft}`);
    expect(app.chip("note-chip-priority")!.textContent).toContain("P1");
  });

  test("Other property… opens the Properties card on its Add row", async () => {
    const app = mount();
    await app.press(app.chip("note-chip-more"));
    await app.press(app.anywhere("menu-item-other"));
    expect(app.anywhere("note-properties-adding")).not.toBeNull();
  });
});

/*
  M10 (SUPA-343): on a phone the line has nothing on it in a new note, and its
  height was a hole between the title and the first line.

  SABOTAGE: `keepsRoom` always true fails the first test; always false on a
  phone fails the second.
*/
describe("the line's room when it is empty, on a phone", () => {
  test("none on a note just made, until it has something to say", async () => {
    const app = mount({ width: 390, madeHere: true, draft: "# \n\n" });
    expect(app.host()).not.toBeNull();
    // What the editor's own sheet looks for to take the box's padding away.
    expect(app.host()!.matches(":empty")).toBe(true);
    act(() => askAddProperty());
    expect(app.anywhere("note-properties-adding")).not.toBeNull();
  });

  test("kept on any other note, where who changed it last can still arrive", () => {
    const app = mount({ width: 390, draft: "# Plan\n\nTwo quotes.\n" });
    expect(app.host()!.matches(":empty")).toBe(false);
  });

  test("and a new note on a wide screen still offers Add a property", () => {
    expect(mount({ madeHere: true, draft: "# \n\n" }).chip("note-chip-more")).not.toBeNull();
  });
});

describe("a note with properties", () => {
  const TASK = "---\nupdated: 2026-10-01\nstatus: to do\npriority: p0\n---\n\n# Order the machine\n\nTwo quotes.\n";

  test("shows each in plain words", async () => {
    const app = mount({ draft: TASK });
    expect(app.chip("note-chip-status")!.textContent).toContain("To do");
    expect(app.chip("note-chip-priority")!.textContent).toContain("P0");
  });

  test("the line holds three values, and the rest are counted", async () => {
    const draft = "---\nstatus: to do\nowner: Alpha Morgan\ndue: 2026-10-15\npriority: p1\ntags: [launch]\n---\n\n# Plan\n";
    const app = mount({ draft });
    const shown = [...app.host()!.querySelectorAll('[data-testid^="note-chip-"]')].map((node) => node.getAttribute("data-testid"));
    expect(shown.filter((id) => ["note-chip-owner", "note-chip-due", "note-chip-status"].includes(id ?? ""))).toHaveLength(3);
    expect(app.chip("note-chip-priority")).toBeNull();
    expect(app.chip("note-properties")!.textContent).toBe("2 more");
    await app.press(app.chip("note-properties"));
    expect(app.anywhere("note-properties-open")!.textContent).toContain("Priority");
    // A list reads as its words.
    expect(app.anywhere("note-properties-open")!.textContent).not.toContain("[launch]");
  });

  test("a written-in note keeps Add a property out of sight until pointed at", async () => {
    const app = mount({ draft: TASK });
    expect(hidden(app.chip("note-chip-more"))).toBe(true);
    act(() => {
      app.host()!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    });
    // Detached in this test, the host has no box; pointing at the box itself is what counts.
    const box = document.createElement("div");
    document.body.appendChild(box);
    act(() => {
      box.appendChild(app.host()!);
      app.host()!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    });
    expect(hidden(app.chip("note-chip-more"))).toBe(false);
  });

  test("changing one changes its line and nothing else", async () => {
    const app = mount({ draft: TASK });
    await app.press(app.chip("note-chip-status"));
    await app.press(app.anywhere("menu-item-set:status:finished"));
    expect(app.latest()).toBe(TASK.replace("status: to do", "status: finished"));
  });

  test("taking one off removes its line", async () => {
    const app = mount({ draft: TASK });
    await app.press(app.chip("note-chip-priority"));
    await app.press(app.anywhere("menu-item-clear:priority"));
    expect(app.latest()).toBe(TASK.replace("priority: p0\n", ""));
    expect(app.chip("note-chip-priority")).toBeNull();
  });

  test("somebody who can only read sees the values and nothing to press", async () => {
    const app = mount({ draft: TASK, canEdit: false });
    expect(app.chip("note-chip-status")!.textContent).toContain("To do");
    expect(app.chip("note-chip-status")!.getAttribute("role")).not.toBe("button");
    expect(app.chip("note-chip-more")).toBeNull();
  });
});

// The menu dismisses itself after a choice, which took the box the choice had just opened with it (#1657).
describe("a choice that opens a box", () => {
  const DUE = "---\nstatus: to do\ndue: 2026-10-15\n---\n\n# Order the machine\n";

  test("Pick a date… opens the date box, and the menu is gone", async () => {
    const app = mount({ draft: DUE });
    await app.press(app.chip("note-chip-due"));
    await app.press(app.anywhere("menu-item-pick:due"));
    expect(app.anywhere("menu-root")).toBeNull();
    expect(app.anywhere("quick-add-due-panel")).not.toBeNull();
    expect(app.changes).toEqual([]);
  });

  test("Escape, or a saved day, gives the focus back to the date", async () => {
    const app = mount({ draft: DUE });
    document.body.appendChild(app.host()!);
    const open = async () => {
      await app.press(app.chip("note-chip-due"));
      await app.press(app.anywhere("menu-item-pick:due"));
      return app.anywhere("quick-add-due-field") as HTMLInputElement;
    };
    const key = (field: HTMLElement, name: string) => act(() => void field.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
    key(await open(), "Escape");
    expect(app.anywhere("quick-add-due-panel")).toBeNull();
    expect(document.activeElement).toBe(app.chip("note-chip-due"));
    const field = await open();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "2026-11-03");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    key(field, "Enter");
    expect(app.latest()).toContain("due: 2026-11-03");
    expect(document.activeElement).toBe(app.chip("note-chip-due"));
  });

  test("Tags, under Add a property, opens the tag box", async () => {
    const app = mount();
    await add(app, "tags");
    expect(app.anywhere("menu-root")).toBeNull();
    expect(app.anywhere("quick-add-tag-panel")).not.toBeNull();
  });

  test("Owner, under Add a property, opens the people list", async () => {
    const app = mount({ folderLists: { load: async () => null, searchOwners: async () => ({ people: [], agents: [], truncated: false }) } });
    await add(app, "owner");
    expect(app.anywhere("owner-picker")).not.toBeNull();
  });

  test("a press outside still closes the menu", async () => {
    const app = mount({ draft: DUE });
    await app.press(app.chip("note-chip-due"));
    expect(app.anywhere("menu-root")).not.toBeNull();
    act(() => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(app.anywhere("menu-root")).toBeNull();
  });
});

test("the folder's own words, in their groups", async () => {
  const folderLists: FolderListSource = {
    load: async () => null,
    loadFront: async (folders) => {
      expect(folders).toEqual(["projects/cafe", "projects"]);
      return [
        {
          path: "projects/cafe/about.md",
          properties: { "statuses-not-started": ["idea"], "statuses-in-progress": ["waiting on supplier"], "statuses-done": ["open"] },
        },
      ];
    },
  };
  const app = mount({ folderLists });
  await flush();
  await add(app, "status");
  expect(app.anywhere("menu-item-set:status:waiting on supplier")).not.toBeNull();
  expect(app.anywhere("menu-item-set:status:to do")).toBeNull();
});

test("on a device that answers first, the words the server has instead are offered when they land", async () => {
  let word = "waiting";
  let tell: () => void = () => {};
  const folderLists: FolderListSource & { onDevice: unknown } = {
    onDevice: {},
    load: async () => null,
    loadFront: async () => [{ path: "projects/cafe/about.md", properties: { "statuses-in-progress": [word] } }],
    subscribe: (listener) => {
      tell = listener;
      return () => {};
    },
  };
  const app = mount({ folderLists });
  await flush();
  word = "tasting";
  act(() => tell());
  await flush();
  await add(app, "status");
  expect(app.anywhere("menu-item-set:status:tasting")).not.toBeNull();
  expect(app.anywhere("menu-item-set:status:waiting")).toBeNull();
});

test("a website page gets no chips", async () => {
  mount({ path: "website/about.md", draft: "# About\n" });
  expect(lastEditorProps.propertyHost ?? null).toBeNull();
});

test("on a phone a written-in note draws no Add a property: ••• has it", async () => {
  const app = mount({ width: 390, draft: "# Notes\n\nSome words.\n" });
  expect(app.chip("note-chip-more")).toBeNull();
  act(() => askAddProperty());
  expect(app.anywhere("note-properties-adding")).not.toBeNull();
});

/*
 * Outside the Projects folder a note is just a page (owner, 2026-10-18,
 * picking board A of `loose-note-chips`): "this note is not in the project
 * folder, so I don't know why it's showing up". No task property is offered by
 * name over any note now (Quiet, 2026-12-22); a value a loose note already has
 * still shows, and ••• → Add property is a phone's way in.
 */
describe("a loose note", () => {
  test("a new loose note gets the same one line as any other", async () => {
    // It named no task properties here while each was a chip of its own; one quiet line names none.
    const app = mount({ path: "inbox/untitled-2026-10-18.md" });
    expect(app.host()!.textContent).toBe("Add a property");
  });

  test("on a phone a loose note draws nothing over its name", async () => {
    const app = mount({ width: 390, path: "inbox/untitled-2026-10-18.md" });
    expect(app.chip("note-chip-more")).toBeNull();
    expect(app.host()?.textContent ?? "").toBe("");
  });

  test("a value it already has still shows, and can be changed", async () => {
    const draft = "---\nstatus: in progress\n---\n\n# Call the landlord\n";
    const app = mount({ width: 390, path: "2-areas/home/landlord.md", draft });
    expect(app.chip("note-chip-status")!.textContent).toBe("On track");
    expect(app.chip("note-chip-more")).toBeNull();
    await app.press(app.chip("note-chip-status"));
    await app.press(app.anywhere("menu-item-set:status:finished"));
    expect(app.latest()).toBe(draft.replace("in progress", "finished"));
  });

  test("••• Add property opens the Properties card on its Add row", async () => {
    const app = mount({ width: 390, path: "inbox/untitled-2026-10-18.md" });
    expect(app.anywhere("note-properties-adding")).toBeNull();
    act(() => askAddProperty());
    expect(app.anywhere("note-properties-adding")).not.toBeNull();
  });
});

/** The mock approved on 2026-12-27: a meeting's facts are one quiet line, not seven chips. SABOTAGE: `facts` always null fails both. */
describe("a meeting's note", () => {
  const draft = '---\ntype: meeting\nstarted: 2026-12-18T15:02:00.000Z\nduration: 32m\nattendees: [Mara, Jonah]\n---\n\n# Pricing sync\n';

  test.each([1440, 390])("says when, how long and who at %i, with no chip for each", (width) => {
    const app = mount({ width, path: "meetings/pricing.md", draft });
    expect(app.chip("note-meeting-facts")!.textContent).toMatch(/ · 32 min · Mara, Jonah$/);
    expect(app.chip("note-chip-type")).toBeNull();
    expect(app.changes).toEqual([]);
  });

  test.each([[true, true], [false, false]])("offers Resume with Meetings on %s", (meetingsOn, offered) => {
    const app = mount({ path: "meetings/pricing.md", draft, meetingsOn });
    expect(app.chip("note-meeting-facts")).not.toBeNull();
    expect(app.chip("meeting-resume") !== null).toBe(offered);
  });
});
