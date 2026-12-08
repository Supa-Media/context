/**
 * @jest-environment jsdom
 */

import { describe, expect, test } from "@jest/globals";
import { createElement } from "react";
import { useFoldTree } from "../../features/console/files/folderPage/panel/useFoldTree";
import { mountFrame } from "./fixtures";

/** The side panel, as far as the tree is concerned: beside the list (`fold`), or in place of it. */
function Panel({ fold }: { fold: boolean }) {
  useFoldTree(fold);
  return createElement("span", { "data-testid": "panel" }, "panel");
}

describe("the side panel and the file tree", () => {
  test("beside the list, the tree folds while the panel is open", () => {
    const app = mountFrame(1440, createElement(Panel, { fold: true }));
    expect(app.find("explorer")).toBeNull();
    app.unmount();
  });

  test("in place of a narrow list, the tree stays: folding it widened the page and the panel flipped forever", () => {
    // Dev, 2026-12-07: a project pressed in a List under 880 wide folded the tree, which widened the page past
    // 880, which moved the panel beside the list and gave the tree back, which narrowed the page, and round.
    const app = mountFrame(1440, createElement(Panel, { fold: false }));
    expect(app.find("explorer")).not.toBeNull();
    app.unmount();
  });
});
