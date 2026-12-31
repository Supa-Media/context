import { expect, test, type Page } from "@playwright/test";

/**
 * CONTEXT WITHOUT AREAS OPENS, AND THE AREAS FOLDER IS ITS FILES.
 *
 * Run on an export made after `scripts/without-app.mjs areas`, never on the ordinary one: the first test fails there
 * (docs/decisions/app-and-console/app-removal.md).
 */

test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

/** Everything the page said went wrong. A request to the unreachable server is not the page's fault. */
function watch(page: Page): string[] {
  const wrong: string[] = [];
  page.on("pageerror", (error) => wrong.push(error.message));
  page.on("console", (line) => {
    if (line.type() === "error" && !/Failed to load resource|WebSocket|ERR_/.test(line.text())) wrong.push(line.text());
  });
  return wrong;
}

test("the Areas folder is its folders, with no seats, chart or metrics", async ({ page }) => {
  const wrong = watch(page);
  await page.goto("/e2e-fixture?screen=bot-picker");
  await page.getByTestId("folder-row").first().waitFor();
  await expect(page.getByTestId("folder-row").filter({ hasText: "finance" })).toBeVisible();
  for (const drawn of ["areas-list", "areas-chart", "areas-waiting", "folder-view-chart"]) await expect(page.getByTestId(drawn)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/Net burn|No metric yet|Add area/);
  expect(wrong).toEqual([]);
});

for (const screen of ["console-sidebar-nav", "projects&redesign=1", "org-app", "org-page", "bots-page&tex=on", "dialogs&at=metric", "area-mail"]) {
  test(`${screen} opens`, async ({ page }) => {
    const wrong = watch(page);
    await page.goto(`/e2e-fixture?screen=${screen}`);
    if (screen === "area-mail" || screen.startsWith("dialogs")) await page.waitForLoadState("networkidle");
    else await expect.poll(async () => (await page.locator("body").innerText()).trim().length).toBeGreaterThan(80);
    expect(wrong).toEqual([]);
  });
}
