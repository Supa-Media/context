/** @jest-environment jsdom */

/**
 * The Organization app's one read of the project index.
 *
 * SABOTAGE: let a failed read replace projects already drawn, or drop `AGAIN_AFTER`, and these fail.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AGAIN_AFTER, useOrgProjects } from "../../../../../packages/organization/screens/app/useOrgProjects";
import type { FolderListSource, ListNote } from "../../../features/console/files/listBlock/model";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const HOLDERS = [{ id: "bolt", name: "Bolt", kind: "bot" as const }];
const NOTE: ListNote = { path: "projects/a/about.md", properties: { id: "ACME-1", status: "in progress", assignee: "Bolt" } };

let root: Root;
let read: ReturnType<typeof useOrgProjects>;
let changed: () => void;
const loadProjects = jest.fn<() => Promise<readonly ListNote[] | null>>();
const Probe = ({ source }: { source: FolderListSource }) => ((read = useOrgProjects(source, HOLDERS)), null);
const draw = () => {
  const source = { loadProjects, subscribe: (listener: () => void) => ((changed = listener), () => undefined) } as unknown as FolderListSource;
  return act(async () => root.render(createElement(Probe, { source })));
};
beforeEach(() => {
  jest.useFakeTimers();
  loadProjects.mockReset();
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
});

test("reads once, again at most once a minute after a change, and a failure empties nothing", async () => {
  loadProjects.mockResolvedValue([NOTE]);
  await draw();
  expect(read.projects.kind === "ready" && read.projects.of.get("bolt")).toHaveLength(1);
  await act(async () => (changed(), changed()));
  expect(loadProjects).toHaveBeenCalledTimes(1);
  loadProjects.mockResolvedValue(null);
  jest.setSystemTime(Date.now() + AGAIN_AFTER);
  await act(async () => changed());
  expect(loadProjects).toHaveBeenCalledTimes(2);
  expect(read.projects.kind).toBe("ready");
});

test("a first read that fails says so, and Try again reads it", async () => {
  loadProjects.mockRejectedValueOnce(new Error("offline"));
  await draw();
  expect(read.projects.kind).toBe("failed");
  loadProjects.mockResolvedValue([NOTE]);
  await act(async () => read.again());
  expect(read.projects.kind).toBe("ready");
});

test.each(["folder_query_refused", "query_budget_exceeded"])("a %s refresh drops the previous chart records", async (message) => {
  loadProjects.mockResolvedValueOnce([NOTE]).mockRejectedValueOnce(new Error(message));
  await draw();
  expect(read.projects.kind).toBe("ready");
  jest.setSystemTime(Date.now() + AGAIN_AFTER);
  await act(async () => changed());
  expect(read.projects.kind).toBe("failed");
});

test("a superseded request cannot refill the chart cache after a refusal", async () => {
  let finish!: (notes: ListNote[]) => void;
  loadProjects.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockRejectedValueOnce(new Error("folder_query_refused")).mockResolvedValue(null);
  await draw();
  await act(async () => read.again());
  await act(async () => finish([NOTE]));
  expect(read.projects.kind).toBe("failed");
  jest.setSystemTime(Date.now() + AGAIN_AFTER);
  await act(async () => changed());
  expect(read.projects.kind).toBe("failed");
});
