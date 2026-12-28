/** The views' chunk is handed over only once it has landed (SUPA-430). */
import { expect, test } from "@jest/globals";
import { workspaceViewsArrived, workspaceViewsNow } from "../features/console/files/workspaceViewsNow";

test("nothing before it lands, then the chunk", () => {
  const views = {} as Parameters<typeof workspaceViewsArrived>[0];
  expect(workspaceViewsNow()).toBeNull();
  expect(workspaceViewsArrived(views)).toBe(views);
  expect(workspaceViewsNow()).toBe(views);
});
