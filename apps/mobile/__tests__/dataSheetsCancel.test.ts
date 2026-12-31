/**
 * @jest-environment jsdom
 */

/**
 * A cancelled sheet read is not an answer: it must not cache a null sheet over the one already shown.
 *
 * SABOTAGE: make `readSheet` in `data/useData.ts` cache null on `ReadCancelled` → after the stamp
 * changes the drawn sheet becomes "none" and this fails.
 */

import { afterEach, expect, test } from "@jest/globals";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useSheets } from "../features/console/files/data/useData";
import { ReadCancelled } from "../features/console/files/folderReadQueue";
import type { FolderListSource } from "../features/console/files/listBlock/model";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let roots: { root: Root; node: HTMLElement }[] = [];
afterEach(() => {
  for (const { root, node } of roots) {
    act(() => root.unmount());
    node.remove();
  }
  roots = [];
});

test("a cancelled sheet re-read keeps the sheet already shown instead of caching null", async () => {
  let calls = 0;
  const readBody: NonNullable<FolderListSource["readBody"]> = async () => {
    calls += 1;
    if (calls === 1) return { text: "a,b\n1,2\n", encrypted: false };
    throw new ReadCancelled();
  };
  const Probe = ({ stamp }: { stamp: number }) => {
    const sheets = useSheets(readBody, new Map([["data/s.csv", stamp]]));
    const sheet = sheets.get("data/s.csv");
    return h("div", null, sheet === null || sheet === undefined ? "none" : `${sheet.columns.length}:${sheet.rows.length}`);
  };
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  roots.push({ root, node });

  await act(async () => {
    root.render(h(Probe, { stamp: 1 }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1));
  });
  expect(node.textContent).toBe("2:1");

  await act(async () => {
    root.render(h(Probe, { stamp: 2 }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1));
  });
  expect(calls).toBe(2);
  expect(node.textContent).toBe("2:1");
});
