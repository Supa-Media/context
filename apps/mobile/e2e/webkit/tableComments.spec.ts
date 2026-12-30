import { expect, test, type Page } from "@playwright/test";
import { goHome, tapFolderOnHome, tapRow, waitForNote } from "./helpers";

/**
 * Comments in a table's cell, in a real browser (Dev2, 2026-12-30: "i cant comment in a table? whats happenin").
 * `tableCellComments.test.ts` pins the characters; this pins what needs a real selection, focus and layout: the bar
 * over the words, the card beside them, and the highlight while the cell is typed in.
 */

const SHOTS = process.env.E2E_SHOTS;
async function shot(page: Page, name: string) {
  if (SHOTS === undefined) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const cellOf = (page: Page, row: number, column: number) => page.locator(`.cm-lp-grid-live [data-lp-row="${row}"][data-lp-column="${column}"]`);

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

  async function openOrgChart(page: Page) {
    await page.goto(`/e2e-fixture?tex=fake&note=${encodeURIComponent("2-areas/town-choir/org-chart.md")}`);
    await waitForNote(page, "Org chart");
    await cellOf(page, 0, 0).waitFor();
    await page.waitForTimeout(1500);
  }

  test("words in a cell are commented on, answered and typed around", async ({ page }) => {
    await openOrgChart(page);
    const cell = cellOf(page, 1, 0);
    const before = (await cell.innerText()).trim();
    await cell.dblclick({ position: { x: 12, y: 14 } });
    const words = await page.evaluate(() => window.getSelection()!.toString().trim());
    expect(words).not.toBe("");

    const bar = page.locator(".cm-seltool:visible");
    await expect(bar).toHaveCount(1);
    await shot(page, "1-bar");
    await bar.getByRole("button", { name: /Comment/ }).click();
    const card = page.locator(".cm-cw");
    await expect(card.locator(".cm-cwin")).toBeFocused();
    await expect(cell.locator(".cm-cmt-hl-active")).toHaveText(words);
    await card.locator(".cm-cwin").fill("Is this still right?");
    await page.keyboard.press("Enter");
    await expect(card).toContainText("Is this still right?");
    await expect(cell).toHaveText(before);
    await shot(page, "2-card");

    const box = (await cell.locator(".cm-cmt-hl").boundingBox())!;
    const placed = (await card.boundingBox())!;
    if (await card.evaluate((node) => node.classList.contains("cm-cw-margin"))) {
      expect(Math.abs(placed.y - box.y)).toBeLessThan(box.height * 2);
    }

    // Esc puts the card away and the cursor back in the cell, where the words stay marked.
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(cell).toBeFocused();
    await page.keyboard.type(" now");
    await expect(cell).toHaveText(`${before} now`);
    await expect(cell.locator(".cm-cmt-hl")).toHaveText(words);
    await shot(page, "3-typing");
    await cellOf(page, 0, 0).click();
    await expect(cell).toHaveText(`${before} now`);
    await expect(page.locator(".cm-lp-grid-live")).toHaveCount(1);

    await cell.locator(".cm-cmt-hl").click();
    await expect(card).toContainText("Is this still right?");
    await shot(page, "4-reopened");
    await card.getByRole("button", { name: "Resolve" }).click();
    await expect(page.locator(".cm-cmt-hl")).toHaveCount(0);
    await expect(page.locator(".cm-content")).not.toContainText("<!--");
  });

  test("the first row's bar leaves the column's name in sight, and right-click offers Comment", async ({ page }) => {
    await openOrgChart(page);
    const cell = cellOf(page, 0, 0);
    await cell.dblclick({ position: { x: 12, y: 14 } });
    const bar = page.locator(".cm-seltool:visible");
    await expect(bar).toHaveCount(1);
    await shot(page, "5-first-row");
    const head = (await cellOf(page, -1, 0).boundingBox())!;
    expect((await bar.boundingBox())!.y).toBeGreaterThanOrEqual(head.y + head.height);
    await cell.click({ button: "right", position: { x: 12, y: 14 } });
    await shot(page, "6-menu");
    await page.getByRole("menuitem", { name: "Comment" }).click();
    await expect(page.locator(".cm-cw .cm-cwin")).toBeFocused();
    await expect(cell.locator(".cm-cmt-hl-active")).toHaveCount(1);
  });
});

test("on a phone, words in a cell offer the chip and open the sheet", async ({ page }) => {
  await page.goto("/e2e-fixture");
  await page.getByTestId("note-scroll").waitFor();
  await goHome(page);
  await tapFolderOnHome(page, "areas");
  await tapRow(page, "town-choir");
  await tapRow(page, "org-chart");
  await waitForNote(page, "Org chart");
  const cell = cellOf(page, 1, 0);
  await cell.waitFor();
  await page.waitForTimeout(1500);
  await cell.tap();
  await expect(cell).toBeFocused();
  await cell.evaluate((node) => window.getSelection()!.selectAllChildren(node));
  const chip = page.locator(".cm-cmt-float");
  await expect(chip).toBeVisible();
  await shot(page, "7-phone-chip");
  await chip.tap();
  const sheet = page.locator(".cm-cmt-sheet");
  await expect(sheet.locator("textarea")).toBeVisible();
  await sheet.locator("textarea").fill("Is this still right?");
  await sheet.getByRole("button", { name: "Comment", exact: true }).tap();
  await expect(cell.locator(".cm-cmt-hl")).toHaveCount(1);
  await expect(page.locator(".cm-content")).not.toContainText("<!--");
  // The sent words do not come back as a reply being written.
  await expect(sheet.locator("textarea")).toHaveValue("");
  await shot(page, "8-phone-thread");
});
