/**
 * @jest-environment jsdom
 */

/**
 * A new note takes its title's name a few seconds after it is typed, and the
 * address with it, which mounts a new screen. A link pressed in that moment was
 * dropped, and an open picker closed (SUPA-341). `key` is the router's part here.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { LinkedNote } from "../features/console/files/useLinkedNote";

jest.mock("../features/flags/useFlag", () => ({ useFlagWhereConnected: () => true }));

import { useLinkedNote } from "../features/console/files/useLinkedNote";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OLD = "untitled-2026-12-24.md";
const NEW = "sunday.md";
const TIED = ["a/Plan.md", "b/Plan.md"];

let root: Root;
let linked: LinkedNote;
let remounts = false;
let answer: (paths: string[]) => void;
const createLinkedNote = jest.fn(async (_folder: string, _name: string, _opened: (path: string) => void) => {});

const select = jest.fn();

function Probe({ from, renamed, contextId, selected }: { from: string; renamed: FileBrowser["renamed"]; contextId: string; selected: string }) {
  linked = useLinkedNote({
    files: {
      contextId,
      renamed,
      selectedPath: selected,
      listings: {},
      say: () => {},
      select,
      readNotePaths: () => new Promise((resolve) => (answer = resolve)),
      createLinkedNote,
    } as unknown as FileBrowser,
    from,
    allowed: true,
  });
  return null;
}

const show = (from: string, renamed: { from: string; to: string } | null = null, contextId = "home", selected = from) =>
  act(async () => root.render(createElement(Probe, { key: remounts ? selected + contextId : "one", from, contextId, selected, renamed: renamed === null ? null : { id: 1, ...renamed } })));
const reply = (paths: string[]) => act(async () => answer(paths));

describe.each([
  ["on the same screen", false],
  ["on the new screen the address brings", true],
])("%s", (_, mounting) => {
  beforeEach(async () => {
    remounts = mounting;
    createLinkedNote.mockClear();
    select.mockClear();
    root = createRoot(document.createElement("div"));
    await show(OLD);
  });
  afterEach(() => act(async () => root.unmount()));

  test("a press the rename lands on still asks which note", async () => {
    linked.press!("Plan");
    await show(NEW, { from: OLD, to: NEW });
    await reply([NEW, ...TIED]);
    expect(linked.asked?.paths).toEqual(TIED);
  });

  test("a press the rename lands on still makes the note, once", async () => {
    linked.press!("Romans 8");
    await show(NEW, { from: OLD, to: NEW });
    await reply([NEW]);
    expect(createLinkedNote).toHaveBeenCalledTimes(1);
  });

  test("a picker already open stays open through the rename", async () => {
    linked.press!("Plan");
    await reply([OLD, ...TIED]);
    await show(NEW, { from: OLD, to: NEW });
    expect(linked.asked?.paths).toEqual(TIED);
  });

  test("going to another note still drops the press and closes the picker", async () => {
    linked.press!("Plan");
    await reply([OLD, ...TIED]);
    await show("other.md");
    expect(linked.asked).toBeNull();
    linked.press!("Romans 8");
    await show("third.md", { from: OLD, to: NEW });
    await reply(["third.md"]);
    expect(createLinkedNote).not.toHaveBeenCalled();
  });

  test("nothing is made for a press whose note is no longer showing, in another workspace or in settings", async () => {
    linked.press!("Romans 8");
    await show(OLD, null, "work");
    await reply([OLD]);
    linked.press!("Romans 9");
    await act(async () => root.render(null));
    await reply([OLD]);
    expect(createLinkedNote).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });

  test("nothing is made while the note they went to is still loading", async () => {
    linked.press!("Romans 8");
    await show(OLD, null, "home", "other.md");
    await reply([OLD, "other.md"]);
    expect(createLinkedNote).not.toHaveBeenCalled();
  });

  test("somebody who leaves while the note is being made is not taken to it", async () => {
    linked.press!("Romans 8");
    await reply([OLD]);
    const opened = createLinkedNote.mock.calls[0]![2];
    await show(OLD, null, "home", "other.md");
    opened("Romans 8.md");
    expect(select).not.toHaveBeenCalled();
    await show(OLD);
    opened("Romans 8.md");
    expect(select).toHaveBeenCalledWith("Romans 8.md");
  });

  test("an answered picker does not come back with the note", async () => {
    linked.press!("Plan");
    await reply([OLD, ...TIED]);
    await show("other.md");
    await show(OLD);
    expect(linked.asked).toBeNull();
  });
});
