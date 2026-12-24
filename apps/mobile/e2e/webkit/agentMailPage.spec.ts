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
  It opens on the comment, which here is far down in the last column, off the pane both ways.
*/
test("an ask in a comment on a sheet opens the sheet at that comment", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=agent-mail-page&open=sheet");
  await expect(page.getByTestId("sheet-row").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("This page didn’t load")).toHaveCount(0);
  await expect(page.getByText("Can this wait until early January?")).toBeVisible();
  await expect(page.locator('[data-sheet-cell="70\tstate"]')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "e2e/webkit/test-results/agent-mail-sheet.png" });
});
