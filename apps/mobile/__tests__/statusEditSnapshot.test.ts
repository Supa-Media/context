/** @jest-environment jsdom */
import { expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useFolderNotes } from "../features/console/files/folderPage/useFolderPage";
import { useStatusEdits, type StatusEdits } from "../features/console/files/folderPage/useStatusEdits";
import { writeNoteProperty } from "../features/console/files/listBlock/writeProperty";
import type { FolderListSource } from "../features/console/files/listBlock/model";
import { noteProperties } from "@context/sdk";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test.each([false, true])("a status merge keeps a concurrent sibling edit, partial folder %s", async (partial) => {
  const root = createRoot(document.createElement("div"));
  const path = "jobs/other/launch.md";
  const front = { path: "jobs/about.md", properties: { "statuses-in-progress": ["doing"] } };
  let text = "---\nstatus: doing\n---\n# Launch";
  const io = {
    read: async () => ({ text, etag: "latest" }),
    write: async (_path: string, next: string) => { text = next; },
  };
  const source: FolderListSource = {
    load: async (folder, recursive) => ({
      complete: !recursive || !partial,
      ...(recursive && partial ? { missing: [path] } : {}),
      notes: folder === "jobs" ? [front, ...(recursive && !partial ? [{ path, properties: noteProperties(text) }] : [])] : [],
    }),
    setProperty: (...args) => writeNoteProperty(io, ...args),
  };
  const host = { source, workspaceId: "workspace", people: [] };
  let edits!: StatusEdits;
  function Probe() {
    const loaded = useFolderNotes(host, "jobs/here");
    edits = useStatusEdits(loaded, "jobs/here", {
      list: { "not-started": ["todo"], "in-progress": ["doing"], done: ["done"] },
      from: "jobs", note: front.path,
    }, null);
    return null;
  }
  await act(async () => { root.render(createElement(Probe)); });
  try {
    const plan = await edits.planMerge("doing", "done");
    if (partial) {
      expect(typeof plan).toBe("string");
      return;
    }
    if (typeof plan === "string") throw Error(plan);
    expect(plan.paths).toEqual([path]);
    text = text.replace("doing", "cancelled");
    await act(async () => { expect(await edits.apply(plan)).not.toBeNull(); });
    expect(text).toContain("status: cancelled");
  } finally {
    act(() => root.unmount());
  }
});
