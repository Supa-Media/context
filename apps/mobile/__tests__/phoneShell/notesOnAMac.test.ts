/**
 * @jest-environment jsdom
 */

/** Home, for a workspace on a Mac: its notes have no days, and the Mac may not answer. */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { PhoneNotes } from "../../features/console/phoneShell/PhoneNotes";
import { archiveFolderNow, inboxFolderNow, setJobFoldersNow } from "../../features/console/files/jobIcons/jobFoldersNow";

const undo: (() => void)[] = [];
afterEach(() => undo.splice(0).forEach((each) => each()));
const none: never[] = [];
const isMe = () => true;
function home(source: object, ready = true) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  undo.push(() => (act(() => root.unmount()), container.remove()));
  const draw = (source: object, ready: boolean) => act(() => root.render(createElement(PhoneNotes, { source: { notes: [], folders: [], shared: new Set(), ...source }, pins: none, recents: none, entries: none, isMe, ready, opening: null, onOpen: () => {} } as never)));
  draw(source, ready);
  return Object.assign((id: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)], { draw });
}

test("a long list comes in parts, and the keyboard goes on to the first new note", () => {
  const notes = Array.from({ length: 60 }, (_, n) => ({ path: `n${String(n).padStart(2, "0")}.md`, title: `Note ${String(n).padStart(2, "0")}`, lede: null, tags: [] }));
  const find = home({ notes, undated: true });
  expect(find("phone-note-row")).toHaveLength(50);
  act(() => find("phone-notes-show-more")[0]!.click());
  expect(find("phone-note-row")).toHaveLength(60);
  expect(find("phone-notes-show-more")).toHaveLength(0);
  expect(document.activeElement).toBe(find("phone-note-row")[50]);
});

test("a computer that did not answer is said, with a way to ask again", () => {
  const retry = jest.fn();
  const find = home({ retry }, false);
  expect(find("phone-notes-empty")).toHaveLength(0);
  act(() => find("phone-notes-retry")[0]!.click());
  expect(retry).toHaveBeenCalledTimes(1);
  // The button stays under the keyboard while the Mac is asked, and its answer moves the keyboard to the notes.
  const button = () => find("phone-notes-retry")[0]!;
  button().focus();
  find.draw({ retry, asking: true }, false);
  expect(document.activeElement).toBe(button());
  expect(button().textContent).toBe("Trying again…");
  act(() => button().click());
  expect(retry).toHaveBeenCalledTimes(1);
  find.draw({ notes: [{ path: "a.md", title: "A", lede: null, tags: [] }], undated: true }, true);
  expect(document.activeElement).toBe(find("phone-note-row")[0]);
});

test("the Archive's own name arriving with the folders takes its notes off the list", () => {
  const was = { inbox: inboxFolderNow(), archive: archiveFolderNow() };
  undo.push(() => setJobFoldersNow(was));
  // The same notes both times: only the folders' facts are new.
  const notes = [{ path: "Old stuff/a.md", title: "A", lede: null, tags: [] }];
  const find = home({ notes, undated: true, folderFacts: new Map() });
  expect(find("phone-note-row")).toHaveLength(1);
  setJobFoldersNow({ ...was, archive: "Old stuff" });
  find.draw({ notes, undated: true, folderFacts: new Map() }, true);
  expect(find("phone-note-row")).toHaveLength(0);
});
