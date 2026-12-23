import { expect, test } from "@playwright/test";

/*
  The line a delete leaves, measured, because jsdom lays nothing out: Undo is
  on the screen however long the name is, and on a phone it is above the
  toolbar and big enough for a thumb. The line was once drawn behind the
  toolbar, and a long name pushed Undo past the edge of the glass.
*/
for (const [name, width, height] of [["a phone", 390, 844], ["a desktop window", 1440, 900]] as const) {
  test.describe(name, () => {
    const phone = width === 390;
    test.use({ viewport: { width, height }, isMobile: phone, hasTouch: phone });
    for (const line of ["deleted", "long"]) {
      test(`Undo can be reached (${line} name)`, async ({ page }) => {
        await page.goto(`/e2e-fixture?screen=app-frame-visual&line=${line}`);
        const undo = page.getByTestId("toast-undo-fixture");
        await undo.waitFor({ timeout: 15_000 });
        const box = (await undo.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        if (phone) expect(box.height).toBeGreaterThanOrEqual(44);
        await undo.click({ timeout: 3_000 });
        await expect(undo).toHaveCount(0);
      });
    }
  });
}
