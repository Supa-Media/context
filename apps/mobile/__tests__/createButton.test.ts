/**
 * @jest-environment jsdom
 */

import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockShown = false;
jest.mock("../features/meetings/shownMeeting", () => ({ useMeetingShown: () => mockShown }));
jest.mock("../features/observability/client", () => ({ trackButton: () => {} }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { CreateButton } from "../features/console/CreateButton";
import { useMakes } from "../features/console/phoneShell/useMakes";
import type { Makes } from "../features/console/phoneShell/makeMenu";
import type { ConsoleData } from "../features/console/types";

/** The big + in the corner (Seyi, 2026-12-30): what each row makes, through the same `useMakes` the console hands it. */
let made: string[] = [];
const undo: (() => void)[] = [];
afterEach(() => {
  undo.splice(0).forEach((each) => each());
  made = [];
  mockShown = false;
});

interface Props {
  canEdit: boolean;
  record: boolean;
  /** Home of a workspace somebody else owns, whose Inbox is not shared. */
  privateHome?: boolean;
  /** The path on screen; `null` is the workspace root. Defaults to `projects`, or the root for a private home. */
  at?: string | null;
}

const dataFor = ({ canEdit, privateHome = false, at }: Props) =>
  ({
    contexts: [{ id: "w1", role: privateHome ? "editor" : "owner" }],
    selectedContextId: "w1",
    files: {
      canEdit,
      selectedPath: at === undefined ? (privateHome ? null : "projects") : at,
      listings: { "": { path: "", folderDefault: privateHome ? "private" : "team", entries: [{ kind: "folder", path: "projects", name: "projects", visibility: "team" }] } },
      editor: { path: null, status: "clean" },
      createUntitled: (folder: string, kind: string) => void made.push(`${kind} in ${folder}`),
      ensureListing: () => {},
    },
  }) as unknown as ConsoleData;

/** Every field of a raised dialog, empty strings included, so a target of `""` cannot pass unnoticed. */
const dialogWords = (dialog: unknown): string => {
  if (dialog === null || typeof dialog !== "object") return String(dialog);
  return Object.entries(dialog as Record<string, unknown>)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => (key === "kind" ? String(value) : `${key}=${JSON.stringify(value)}`))
    .join(" ");
};

function Corner(props: Props) {
  const makes: Makes = useMakes({
    data: dataFor(props),
    setBarDialog: (dialog) => void made.push(`asks ${dialogWords(dialog)}`),
    onRecord: props.record ? () => void made.push("meeting") : null,
  });
  return createElement(CreateButton, { makes });
}

function mount(props: Props) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(createElement(Corner, props)));
  undo.push(() => {
    act(() => root.unmount());
    host.remove();
  });
}
const find = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(() => find(id)!.click());
const rows = () => [...document.body.querySelectorAll("[role=menuitem]")].map((row) => row.textContent);

test("each row makes its thing, in the folder on screen", () => {
  mount({ canEdit: true, record: true });
  press("console-create");
  expect(rows()).toEqual(["New note", "New table", "New drawing", "New meeting", "New folder"]);
  for (const [at, id] of ["note", "csv", "drawing", "record", "folder"].entries()) {
    if (at > 0) press("console-create");
    press(`create-${id}`);
    expect(rows()).toEqual([]);
  }
  expect(made).toEqual(["note in projects", "sheet in projects", "drawing in projects", "meeting", 'asks newFolder folder="projects"']);
});

test("New folder opens in the folder on screen, and at the root from the root", () => {
  mount({ canEdit: true, record: true, at: "projects/2026" });
  press("console-create");
  press("create-folder");
  expect(made).toEqual(['asks newFolder folder="projects/2026"']);

  undo.splice(0).forEach((each) => each());
  made = [];
  mount({ canEdit: true, record: true, at: null });
  press("console-create");
  press("create-folder");
  expect(made).toEqual(['asks newFolder folder=""']);
});

test("a reader is offered only the meeting, and nobody a + with nothing behind it", () => {
  mount({ canEdit: false, record: true });
  press("console-create");
  expect(rows()).toEqual(["New meeting"]);
  undo.splice(0).forEach((each) => each());

  mount({ canEdit: false, record: false });
  expect(find("console-create")).toBeNull();
});

test("it stands down on the page a meeting is being recorded on, where the recorder floats", () => {
  mockShown = true;
  mount({ canEdit: true, record: true });
  expect(find("console-create")).toBeNull();
});

test("where the Inbox is somebody else's, a table and a drawing ask where, as a note does", () => {
  mount({ canEdit: true, record: true, privateHome: true });
  for (const id of ["note", "csv", "drawing"]) {
    press("console-create");
    press(`create-${id}`);
  }
  expect(made).toEqual(["asks newNoteWhere", 'asks newNoteWhere make="sheet"', 'asks newNoteWhere make="drawing"']);
});
