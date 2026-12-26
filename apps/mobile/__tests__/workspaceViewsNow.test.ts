/** The views' chunk is handed over only once it has landed and only with `app.no-empty-frame` on (SUPA-430). */
import { expect, test } from "@jest/globals";
import { drawArrivedViewsAtOnce, workspaceViewsArrived, workspaceViewsNow } from "../features/console/files/workspaceViewsNow";

test("nothing before it lands, nothing with the flag off, and the chunk with it on", () => {
  const views = {} as Parameters<typeof workspaceViewsArrived>[0];
  drawArrivedViewsAtOnce(true);
  expect(workspaceViewsNow()).toBeNull();
  drawArrivedViewsAtOnce(false);
  expect(workspaceViewsArrived(views)).toBe(views);
  expect(workspaceViewsNow()).toBeNull();
  drawArrivedViewsAtOnce(true);
  expect(workspaceViewsNow()).toBe(views);
  drawArrivedViewsAtOnce(false);
  expect(workspaceViewsNow()).toBeNull();
});
