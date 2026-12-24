import { expect, test } from "@playwright/test";

/*
  A page opened in Agent Mail over another note drew "Image not found" for every
  picture (Dev, 2026-12-24): each was asked for in the name of the note under it.
  `AgentMailPageFixture` hands a picture over only for the note that names it.
*/
test("a page open in Agent Mail over another note shows its pictures", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=agent-mail-page");
  const pictures = page.getByTestId("agent-mail-page").locator(".cm-lp-image-img");
  await expect(pictures).toHaveCount(2, { timeout: 15_000 });
  for (const picture of await pictures.all()) await expect(picture).toHaveJSProperty("naturalWidth", 320);
  await expect(page.getByText("Image not found")).toHaveCount(0);
  await page.screenshot({ path: "e2e/webkit/test-results/agent-mail-page.png" });
});

/*
  An ask made in a comment on a sheet said "This page didn't load" (Dev, 2026-12-24): only Markdown was opened here.
  It opens on the comment. A middle column, since a phone's columns narrow once the grid knows its width and the last
  column hides a cell that slid away; wrapped rows and a long sheet, since the grid draws only the rows near the screen.
*/
for (const [open, name, cell] of [
  ["sheet", "wrapped rows, a middle column", "70\tprompt"],
  ["sheet-long", "300 rows", "250\tstate"],
] as const) {
  test(`an ask in a comment on a sheet opens the sheet at that comment: ${name}`, async ({ page }) => {
    await page.goto(`/e2e-fixture?screen=agent-mail-page&open=${open}`);
    await expect(page.getByText("Can this wait until early January?")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("This page didn’t load")).toHaveCount(0);
    // Still there once everything has settled, not only as the comment opened.
    await page.waitForTimeout(1_000);
    await expect(page.locator(`[data-sheet-cell="${cell}"]`)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `e2e/webkit/test-results/agent-mail-${open}.png` });
  });
}
