/**
 * @jest-environment jsdom
 */

/**
 * A note in the trash, drawn in place (`noteEditor/trashed.tsx`): the
 * editor is read-only whatever `canEdit` says, one line says who moved it and
 * how long it is kept, the words are not dimmed, and a phone gets Restore at
 * its foot with the toolbar put away.
 *
 * Sabotage:
 *  - drop `trashed === undefined` from `editable` and the read-only case fails;
 *  - drop the `toolbarAway` trashed half and the phone case fails;
 *  - drop `TrashedLine` from `flow.tsx`, or `whileOpen` from where it is drawn,
 *    and the phone cases fail;
 *  - drop `trashed === undefined` from `flow.tsx`'s `ManifestNotice` arm and
 *    a trashed note opened by its address (read-only, as `showTrashedInstead`
 *    opens it) carries the privacy.md banner again (Dev2, 2026-10-14).
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

let lastProps: { value: string; editable: boolean } | null = null;
jest.mock("../features/console/files/LiveEditor", () => ({
  LiveEditor: (props: { value: string; editable: boolean }) => {
    lastProps = props;
    return null;
  },
}));

const accessory: boolean[] = [];
jest.mock("../features/app/AppFrame", () => {
  const actual = jest.requireActual("../features/app/AppFrame") as typeof import("../features/app/AppFrame");
  return {
    ...actual,
    useFrame: () => ({
      ...actual.useFrame(),
      setAccessoryOpen: (open: boolean) => void accessory.push(open),
    }),
  };
});

const { NoteEditor } =
  require("../features/console/files/NoteEditor") as typeof import("../features/console/files/NoteEditor");
const { emptyEditor } =
  require("../features/console/files/editor") as typeof import("../features/console/files/editor");
const { trashedLine, trashedViewOf } =
  require("../features/console/files/noteEditor/trashed") as typeof import("../features/console/files/noteEditor/trashed");

type EditorState = import("../features/console/files/editor").EditorState;
type TrashedView = import("../features/console/files/noteEditor/trashed").TrashedView;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATH = "1-projects/offsite-plan.md";
const FILE = ["Three days in Lisbon, the second week of March.", "", "Flights are cheapest on the Tuesday."].join("\n");

function stateFor(readOnly = false): EditorState {
  return { ...emptyEditor, status: "clean", path: PATH, baseline: FILE, draft: FILE, readOnly };
}

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  lastProps = null;
  accessory.length = 0;
});

function mount(width: number, trashed?: TrashedView, readOnly = false): HTMLDivElement {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 900, configurable: true });
  window.dispatchEvent(new Event("resize"));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => {
    root.render(
      createElement(NoteEditor, {
        state: stateFor(readOnly),
        canEdit: true,
        commenter: "@nora",
        trashed,
        onChange: () => {},
        onSave: () => {},
        onDiscard: () => {},
        onUseTheirs: () => {},
        onKeepMine: () => {},
      }),
    );
  });
  return container;
}

const press = (element: Element) =>
  act(() => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

describe("a trashed note on screen", () => {
  test("is read-only even for somebody who may edit, and keeps its text", () => {
    mount(1280, { byYou: true, byName: null, whileOpen: false, at: Date.now() });
    expect(lastProps!.editable).toBe(false);
    expect(lastProps!.value).toContain("Three days in Lisbon");
  });

  test("opened read-only by its address, it carries no privacy.md banner", () => {
    const banner = "generated from your visibility settings";
    expect(mount(1280, { byYou: true, byName: null, whileOpen: false, at: Date.now() }, true).textContent).not.toContain(banner);
    // The banner is still privacy.md's: a read-only note out of the trash keeps it.
    expect(mount(1280, undefined, true).textContent).toContain(banner);
  });

  test("an ordinary note in the same editor is still editable", () => {
    mount(1280);
    expect(lastProps!.editable).toBe(true);
  });

  test("its words are at full strength", () => {
    const view = mount(1280, { byYou: true, byName: null, whileOpen: false, at: Date.now() });
    for (const element of view.querySelectorAll("*")) expect(["", "1"]).toContain(getComputedStyle(element).opacity);
  });

  test("the copy: who, when, and how long it is kept", () => {
    const now = 1_000_000_000;
    const DAY = 24 * 60 * 60 * 1000;
    const say = (byYou: boolean, byName: string | null, at: number, eraseAt: number | null = null) =>
      trashedLine({ byYou, byName, at, eraseAt }, now);
    expect(say(true, null, now, now + 30 * DAY)).toEqual({ said: "In trash\u00a0\u00a0·\u00a0 You, just now", erase: "30 days left", soon: false });
    expect(say(false, "Ana", now - 2 * 60_000)).toEqual({ said: "In trash\u00a0\u00a0·\u00a0 Ana, 2 minutes ago", erase: null, soon: false });
    expect(say(false, null, now, now + 5 * DAY)).toEqual({ said: "In trash\u00a0\u00a0·\u00a0 Someone, just now", erase: "Erased in 5 days", soon: true });
  });

  test("a person is named as the members list names them, and nobody who cannot edit is offered Restore", () => {
    const files = (canEdit: boolean) => ({
      canEdit,
      editor: { path: PATH },
      trashed: { path: PATH, trash: "t", at: 1, byYou: false, byName: "@ana" },
      restoreTrashed: () => {},
    }) as never;
    expect(trashedViewOf(files(true), [{ handle: "ana", name: "Ana Reyes" }])).toMatchObject({ byName: "Ana Reyes", onRestore: expect.any(Function) });
    expect(trashedViewOf(files(false))).toMatchObject({ byName: "ana", onRestore: undefined });
  });

  test("a phone gets Restore at the foot of the note, the toolbar put away, and the line over the title", () => {
    const onRestore = jest.fn();
    const view = mount(390, { byYou: true, byName: null, whileOpen: false, at: Date.now(), onRestore });
    const lines = view.querySelectorAll('[data-testid="trashed-line"]');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe("In trash\u00a0\u00a0·\u00a0 You, just now");
    const restore = view.querySelector('[data-testid="trashed-restore-wide"]')!;
    expect(restore.parentElement!.contains(lines[0]!)).toBe(false);
    // "Saved in your bucket" is not what a note in the trash is.
    expect(view.querySelector('[data-testid="note-durability"]')).toBeNull();
    expect(accessory[accessory.length - 1]).toBe(true);
    press(restore);
    expect(onRestore).toHaveBeenCalledTimes(1);
  });

  test("on a phone, one deleted while being read says so beside Restore, wherever the page is scrolled", () => {
    const view = mount(390, { byYou: false, byName: "Ana", whileOpen: true, at: Date.now(), onRestore: () => {} });
    const lines = view.querySelectorAll('[data-testid="trashed-line"]');
    expect(lines).toHaveLength(1);
    expect(view.querySelector('[data-testid="trashed-restore-wide"]')!.parentElement!.contains(lines[0]!)).toBe(true);
  });

  test("a phone's ordinary note keeps its toolbar and has no Restore", () => {
    const view = mount(390);
    expect(view.querySelector('[data-testid="trashed-restore-wide"]')).toBeNull();
    // All being well is not said at the foot (Quiet, 2026-12-22).
    expect(view.querySelector('[data-testid="note-durability"]')).toBeNull();
    expect(accessory.every((open) => !open)).toBe(true);
  });

  test("somebody who may not restore sees the line and no button", () => {
    const view = mount(390, { byYou: false, byName: "Ana", whileOpen: false, at: Date.now() });
    expect(view.querySelector('[data-testid="trashed-line"]')).not.toBeNull();
    expect(view.querySelector('[data-testid="trashed-restore-wide"]')).toBeNull();
  });
});
