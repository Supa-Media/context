import { expect, test, type Page } from "@playwright/test";

/**
 * Writing a list by hand, in a real browser: where a press on a drawn bullet or
 * the phone's bar leaves the caret is a question only a laid-out page answers.
 * `writingKeys.test.ts` holds every rule; these are the ones it cannot see.
 */

/** An empty line under the open note's title, with the caret in it. */
async function startWriting(page: Page) {
  await page.goto("/e2e-fixture");
  const line = page.locator(".cm-line", { hasText: "Tenancy is bucket-level" });
  await line.waitFor();
  await line.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
}

const lastLines = (page: Page, count: number) =>
  page.locator(".cm-line").evaluateAll((lines, n) => lines.slice(-n).map((line) => (line as HTMLElement).innerText.replace(/\n/g, "")), count);

test("the phone's Checklist key leaves the caret in the new item", async ({ page }) => {
  await startWriting(page);
  await page.getByLabel("Checklist", { exact: true }).last().click();
  await page.keyboard.type("milk");
  await page.keyboard.press("Enter");
  await page.keyboard.type("eggs");
  await expect(page.locator(".cm-line", { has: page.getByRole("checkbox") }).filter({ hasText: /^eggs$/ })).toHaveCount(1);
  expect(await lastLines(page, 2)).toEqual(["milk", "eggs"]);
});

test.describe("with a pointer", () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

  test("a click on a bullet, then a letter, keeps the bullet", async ({ page }) => {
    await startWriting(page);
    await page.keyboard.type("- one");
    await page.keyboard.press("Enter");
    await page.keyboard.type("two");
    await page.locator(".cm-lp-bullet").last().click();
    await page.keyboard.type("X");
    expect(await lastLines(page, 2)).toEqual(["•one", "•Xtwo"]);
  });
});
