import { expect, test } from "@playwright/test";

/**
 * A ROW OF THE FILE TREE CAN BE DRAGGED INTO A FOLDER, IN WEBKIT.
 *
 * WebKitGTK ends a drag that carries nothing the moment it starts, and a tree row carried nothing: no `drop` ever
 * reached the folder. `rowInteractions.web.ts` now gives the drag a type of the app's own.
 *
 * A real pointer, not dispatched events: the engine deciding to end the drag is the failure.
 */
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

test("a row dragged over a folder is dropped there", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=rail-frame");
  const rows = page.locator("[draggable=true]");
  await expect(rows.nth(3)).toBeVisible();
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    for (const kind of ["dragstart", "drop", "dragend"]) document.addEventListener(kind, () => seen.push(kind), true);
  });
  await rows.nth(3).dragTo(rows.nth(0));
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { seen: string[] }).seen))
    .toEqual(["dragstart", "drop", "dragend"]);
});
