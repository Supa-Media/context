import { expect, test } from "@playwright/test";

/*
 * One # to a page while it loads, in a real browser: which part has it turns on
 * what is laid out and how wide it is, and jsdom lays nothing out.
 */
test.use({ viewport: { width: 1280, height: 860 } });

test("Agent Mail waits with one #, in the thread and not in the list beside it", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=agent-mail&at=waiting");
  const waits = page.locator('[role="status"][aria-busy="true"]');
  await expect(waits).toHaveCount(2);
  await expect(waits.locator("svg")).toHaveCount(1);
  await expect(page.getByRole("status", { name: "Loading asks" }).locator("svg")).toHaveCount(1);

  await page.getByText("Closed for you").first().click();
  await expect(page.getByRole("status", { name: "Loading your mail" }).locator("svg")).toHaveCount(0);
  await expect(waits.locator("svg")).toHaveCount(1);
});

test("a staff page waits with one #, and folding its section passes it on", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=staff-console");
  await page.locator('.rowi[data-p="usage"]').click();
  const marks = page.locator(".sc .hash");
  await expect(marks.nth(1)).toBeAttached();
  const shown = () =>
    marks.evaluateAll((all) =>
      all.flatMap((mark, at) => {
        const { display, opacity } = getComputedStyle(mark);
        return display !== "none" && Number(opacity) > 0 ? [at] : [];
      }),
    );
  await expect.poll(shown).toEqual([0]);
  await page.locator(".pn .tg").first().click();
  await expect.poll(shown).toEqual([1]);
});
