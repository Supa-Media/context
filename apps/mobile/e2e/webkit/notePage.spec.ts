import { expect, test, type Page } from "@playwright/test";

/**
 * THE NOTE PAGE, IN A REAL ENGINE (UI guide 12; Quiet, approved 2026-12-22).
 *
 * What jsdom cannot see: it lays nothing out and paints nothing, so a column
 * that is too wide, a line that wraps and a window that stays dim all pass
 * there. `?screen=note-page&state=…` is the whole console over fixed notes.
 */
const open = async (page: Page, state: string, size: { width: number; height: number }) => {
  await page.setViewportSize(size);
  await page.goto(`/e2e-fixture?screen=note-page&state=${state}`);
  await page.locator(".cm-content").waitFor();
};
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;

test("the words, the title and the details line share one 640 column", async ({ page }) => {
  await open(page, "note", DESKTOP);
  const line = await box(page, '.cm-line:has-text("Small teams")');
  expect(line.width).toBeLessThanOrEqual(640);
  expect(line.width).toBeGreaterThan(600);
  const title = await box(page, '.cm-line:has-text("Pulse launch brief")');
  const details = await box(page, '[data-testid="note-chips"]');
  expect(Math.abs(title.x - line.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(details.x - line.x)).toBeLessThanOrEqual(1);
});

test("the details line is one line on a phone, and the rest are counted", async ({ page }) => {
  await open(page, "long", PHONE);
  expect((await box(page, '[data-testid="note-chips"]')).height).toBeLessThanOrEqual(24);
  await expect(page.getByTestId("note-properties")).toHaveText("3 more");
});

test("typing fades the window and moving the pointer brings it back", async ({ page }) => {
  await open(page, "note", DESKTOP);
  const bar = page.getByTestId("note-bar");
  await page.locator('.cm-line:has-text("Small teams")').click();
  await expect(bar).toHaveCSS("opacity", "1");
  await page.keyboard.type(" more");
  await expect(bar).toHaveCSS("opacity", "0.35");
  await page.mouse.move(700, 500);
  await expect(bar).toHaveCSS("opacity", "1");
});

test("a table on a phone stacks, with each value on one line beside its name", async ({ page }) => {
  await open(page, "note", PHONE);
  const cell = page.locator('td[data-lp-row="0"][data-lp-column="1"]').first();
  await cell.scrollIntoViewIfNeeded();
  const at = (await cell.boundingBox())!;
  expect(at.height).toBeLessThanOrEqual(32);
  expect(at.width).toBeGreaterThan(300);
});

test("nothing is drawn at the foot of a note on a phone", async ({ page }) => {
  await open(page, "note", PHONE);
  await expect(page.getByTestId("note-share")).toBeVisible();
  await expect(page.getByTestId("notes-bar-search")).toHaveCount(0);
  await expect(page.getByTestId("note-durability")).toHaveCount(0);
});

test("a new note says where the title and the first words go", async ({ page }) => {
  await open(page, "fresh", DESKTOP);
  await expect(page.locator(".cm-untitled-body")).toHaveText("Start writing, or press / for headings, lists and tasks");
});

for (const [state, words] of [
  ["offline", "Offline"],
  ["tex", "Tex is writing"],
  ["view", "You can read this. Alpha Morgan can let you edit."],
] as const) {
  test(`the bar says so when there is something to know: ${state}`, async ({ page }) => {
    await open(page, state, DESKTOP);
    await expect(page.getByTestId("note-says")).toContainText(words);
  });
}
