/**
 * @jest-environment jsdom
 */

/**
 * A new person's workspace opens on "Start here", once (Dev2, 2026-12-30: "the app doesn't start off with it opened?").
 */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";

let mockReads: unknown = [];
const mockMarks: unknown[] = [];
jest.mock("../features/messages/MessagesProvider", () => ({
  useMessages: () => ({ reads: mockReads, mark: (args: unknown) => mockMarks.push(args) }),
}));

let mockShell: unknown = null;
let mockTrash: unknown;
let mockVault: unknown;
jest.mock("../features/console/phoneShell/PhoneShellContext", () => ({ usePhoneShell: () => mockShell }));
jest.mock("../features/console/trash/TrashRouteContext", () => ({ useTrashRoute: () => mockTrash }));
jest.mock("../features/console/vault/route", () => ({ useVaultRoute: () => mockVault }));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { STARTERS } from "@context/shared/src/starterNotes.cjs";
import { FIRST_NOTE, useFirstNote } from "../features/console/panes/browsePane/useFirstNote";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DAY = 24 * 60 * 60 * 1000;
let id = 0;
let opened: string[] = [];

interface Over { selectedPath?: string | null; opening?: string | null; entries?: unknown[]; role?: string; kind?: string; demo?: boolean; visitor?: object; pageOpen?: boolean; refuse?: boolean; console?: string }
const note = (createdAt: number | undefined = Date.now() - 5_000) => ({ kind: "file", path: FIRST_NOTE, name: FIRST_NOTE, createdAt });

/** The hook on a workspace of its own; call the answer again to draw it with something changed. */
function open(): (over?: Over) => void {
  const workspace = `ws-${++id}`;
  const root = createRoot(document.createElement("div"));
  function Pane({ over }: { over: Over }) {
    useFirstNote({
      data: { demo: over.demo ?? false, visitor: over.visitor, selectedContextId: over.console ?? workspace } as never,
      files: {
        contextId: workspace,
        listings: { "": { entries: over.entries ?? [note()] } },
        selectedPath: over.selectedPath ?? null,
        opening: over.opening ?? null,
        select: (path: string) => {
          if (over.refuse === true) return false;
          opened.push(path);
          return true;
        },
      } as never,
      current: { kind: over.kind ?? "personal", role: over.role ?? "owner" } as never,
      pageOpen: over.pageOpen ?? false,
    });
    return null;
  }
  return (over = {}) => act(() => root.render(createElement(Pane, { over })));
}

beforeEach(() => {
  mockReads = [];
  mockMarks.length = 0;
  opened = [];
  mockShell = null;
  mockTrash = undefined;
  mockVault = undefined;
});

describe("a new person's first page", () => {
  test("is the starter note new workspaces are laid with", () => {
    expect(FIRST_NOTE).toBe(STARTERS[0]?.path);
  });

  test("opens as soon as setup puts the note in the sidebar, and is remembered", () => {
    const draw = open();
    draw({ entries: [] });
    expect(opened).toEqual([]);
    draw();
    expect(opened).toEqual([FIRST_NOTE]);
    expect(mockMarks).toEqual([{ message: "first-note", workspaceId: `ws-${id}` }]);
  });

  test("opens once: closing it does not bring it back, even before the account has answered", () => {
    const draw = open();
    draw();
    draw({ selectedPath: FIRST_NOTE });
    draw();
    expect(opened).toEqual([FIRST_NOTE]);
  });

  test("stays shut once the account has seen it, and while the account has not said", () => {
    const seen = open();
    mockReads = [{ message: "first-note", workspaceId: `ws-${id}`, variant: null, seenAt: Date.now() - DAY }];
    seen();
    mockReads = undefined;
    open()();
    mockReads = "unavailable";
    open()();
    expect(opened).toEqual([]);
    expect(mockMarks).toEqual([]);
  });

  test("steps aside for what the person opened first, for good", () => {
    for (const first of [{ selectedPath: "projects" }, { opening: "a.md" }, { pageOpen: true }]) {
      const draw = open();
      draw(first);
      draw();
    }
    expect(opened).toEqual([]);
    expect(mockMarks).toHaveLength(3);
  });

  test("never takes a person out of the trash or the vault", () => {
    mockTrash = { open: true };
    open()();
    mockTrash = undefined;
    mockVault = { open: true };
    open()();
    expect(opened).toEqual([]);
  });

  test("waits on a phone while the files are open over the page", () => {
    const draw = open();
    mockShell = { covered: true };
    draw();
    expect(opened).toEqual([]);
    expect(mockMarks).toEqual([]);
    mockShell = { covered: false };
    draw();
    expect(opened).toEqual([FIRST_NOTE]);
  });

  test("never in somebody else's workspace, a shared one, the demo, a visitor's page, or one being left", () => {
    for (const over of [{ role: "editor" }, { kind: "shared" }, { demo: true }, { visitor: {} }, { console: "ws-other" }]) open()(over);
    expect(opened).toEqual([]);
  });

  test("an old note of that name, or one with no date, is left alone", () => {
    open()({ entries: [note(Date.now() - 8 * DAY)] });
    open()({ entries: [{ kind: "file", path: FIRST_NOTE, name: FIRST_NOTE }] });
    expect(opened).toEqual([]);
  });

  test("a refused open is not counted as seen", () => {
    const draw = open();
    draw({ refuse: true });
    expect(mockMarks).toEqual([]);
    draw();
    expect(opened).toEqual([FIRST_NOTE]);
  });
});
