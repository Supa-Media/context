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
