import { expect, test, type Page } from "@playwright/test";

/**
 * NUMBERED NOTES SORT AS NUMBERS, AND A NOTE DRAGGED BETWEEN TWO OTHERS STAYS THERE, IN A REAL ENGINE.
 *
 * A real pointer in small steps, not dispatched events: the rows make way under the pointer while it moves, and that
 * is what a synthetic drop never meets.
 */
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

const row = (page: Page, name: string) => page.getByTestId("explorer-tree").locator(`[data-row-path="2 Kings/${name}.md"]`);

async function chapters(page: Page): Promise<string[]> {
  return await page
    .getByTestId("explorer-tree")
    .locator('[data-row-path^="2 Kings/"]')
    .evaluateAll((rows) => rows.map((each) => each.getAttribute("data-row-path")!.replace("2 Kings/2 Kings ", "").replace(".md", "")));
}

async function dragRow(page: Page, from: string, to: string, fraction: number) {
  const start = (await row(page, from).boundingBox())!;
  const end = (await row(page, to).boundingBox())!;
  await page.mouse.move(start.x + 80, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + 80, end.y + end.height * fraction, { steps: 25 });
  await page.waitForTimeout(300);
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/e2e-fixture?screen=console-sidebar-nav");
  await page.getByTestId("explorer-tree").locator('[data-row-path="2 Kings"]').click();
  await expect(row(page, "2 Kings 12")).toBeVisible();
});

test("chapter 10 comes after chapter 9", async ({ page }) => {
  expect(await chapters(page)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"]);
});

test("a drag puts the folder in Custom order, and Name, A to Z puts it back", async ({ page }) => {
  const menu = async () => {
    await page.getByTestId("explorer-tree").locator('[data-row-path="2 Kings"]').click({ button: "right" });
    await page.getByTestId("menu-item-sort").click();
  };
  await menu();
  await expect(page.getByTestId("menu-item-sortNameAsc")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await dragRow(page, "2 Kings 2", "2 Kings 5", 0.8);
  await menu();
  await expect(page.getByTestId("menu-item-sortCustom")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("menu-item-sortNameAsc").click();
  await expect.poll(() => chapters(page)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"]);
});

test("a note dragged down, then up, lands where it was let go", async ({ page }) => {
  await dragRow(page, "2 Kings 2", "2 Kings 5", 0.8);
  await expect.poll(() => chapters(page)).toEqual(["1", "3", "4", "5", "2", "6", "7", "8", "9", "10", "11", "12"]);
  await dragRow(page, "2 Kings 9", "2 Kings 1", 0.2);
  await expect.poll(() => chapters(page)).toEqual(["9", "1", "3", "4", "5", "2", "6", "7", "8", "10", "11", "12"]);
});
