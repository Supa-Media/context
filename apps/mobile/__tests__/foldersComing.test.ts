/**
 * A new workspace's sidebar never says "Empty" while its first folders are on their way.
 *
 * @jest-environment jsdom
 */
import { expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { buildTreeRows } from "../features/console/files/tree";
import type { FolderListing } from "../features/console/files/types";
import { useFoldersComing } from "../features/console/useFoldersComing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const empty = (): FolderListing => ({ path: "", folderDefault: "private", entries: [], truncated: false, manifestUsable: false });

test("they are coming until the root is read again after they are written", () => {
  const root = createRoot(document.createElement("div"));
  let coming = false;
  const Probe = ({ writing, listing }: { writing: boolean; listing: FolderListing | undefined }) => {
    coming = useFoldersComing(writing, listing);
    return null;
  };
  const draw = (writing: boolean, listing: FolderListing | undefined) => {
    act(() => root.render(createElement(Probe, { writing, listing })));
    return coming;
  };
  const before = empty();
  expect(draw(false, before)).toBe(false);
  expect(draw(true, before)).toBe(true);
  expect(draw(false, before)).toBe(true);
  expect(draw(false, empty())).toBe(false);
  act(() => root.unmount());
});

test("an empty root draws no row then, and says Empty otherwise", () => {
  const tree = { listings: { "": empty() }, expanded: new Set<string>(), selectedPath: null };
  expect(buildTreeRows({ ...tree, settingUp: true })).toEqual([]);
  expect(buildTreeRows(tree).map((row) => row.kind)).toEqual(["empty"]);
});
