/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useTaskActions, type TaskControls } from "../features/console/files/folderPage/tasks/useTaskActions";
import type { TaskHost } from "../features/console/files/folderPage/tasks/taskHost";
import type { Planned } from "../features/console/files/folderPage/tasks/taskWrites";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A task page asks before it moves a task (`FileBrowser.mayMove`), and before its Undo moves it back. */

const plan = (from: string, to: string): Planned => ({ ok: true, plan: { steps: [{ kind: "move", from, to }], path: to, touched: ["work"], message: "Moved." } }) as never;
const status = { ok: true, plan: { steps: [{ kind: "set", path: "work/a.md", changes: [] }], path: "work/a.md", touched: ["work"], message: "Changed." } } as never as Planned;

let page: TaskControls | null;
let unmount: () => void;
let answers: boolean[];
const move = jest.fn(async (_from: string, to: string) => ({ to }));
const mayMove = jest.fn(async (..._args: unknown[]) => answers.shift() ?? true);
const say = jest.fn((_message: string, _undo?: () => void) => {});

beforeEach(() => {
  answers = [];
  for (const mock of [move, mayMove, say]) mock.mockClear();
  const host = { io: { create: async () => ({}), move, setProperties: async () => null }, say, mayMove, refresh: () => {} } as never as TaskHost;
  const loaded = { canEdit: true, chooseMany: async () => null } as never;
  const record = { known: () => [], created: () => {}, moved: () => {}, removed: () => {} } as never;
  const none: never[] = [];
  function Probe() {
    page = useTaskActions({ host, loaded, folder: "work", notes: none, rows: none, items: none, list: { "not-started": ["To do"], "in-progress": ["Doing"], done: ["Done"] } as never, record, owners: undefined, projectsHere: false, onRemember: undefined });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
  unmount = () => act(() => root.unmount());
});
afterEach(() => unmount());

describe("a task moved on its page", () => {
  test("a no moves nothing and says nothing; a composer is told why it kept the words", async () => {
    answers = [false, false, false];
    let said: (string | null)[] = [];
    await act(async () => {
      said = [await page!.perform(plan("work/a.md", "work/b/a.md")), await page!.perform(plan("work/a.md", "work/b/a.md"), { quiet: true }), await page!.performMany([plan("work/a.md", "work/b/a.md"), plan("work/c.md", "work/b/c.md")], () => "Moved.")];
    });
    expect(said).toEqual([null, "Nothing was changed.", null]);
    expect(mayMove.mock.calls[2]![0]).toEqual([{ from: "work/a.md", to: "work/b/a.md" }, { from: "work/c.md", to: "work/b/c.md" }]);
    expect(move).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
  });

  test("its Undo is asked about the other way round, and a no leaves it where it is", async () => {
    answers = [true, false];
    await act(async () => void (await page!.perform(plan("work/a.md", "work/b/a.md"))));
    expect(move.mock.calls).toEqual([["work/a.md", "work/b/a.md"]]);
    await act(async () => say.mock.calls[0]![1]!());
    expect(mayMove.mock.calls[1]).toEqual([[{ from: "work/b/a.md", to: "work/a.md" }], { undo: true }]);
    expect(move).toHaveBeenCalledTimes(1);
  });

  test("a change that moves nothing asks nothing", async () => {
    await act(async () => void (await page!.perform(status)));
    expect(mayMove).not.toHaveBeenCalled();
  });
});
