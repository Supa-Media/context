import { expect, test, type Page } from "@playwright/test";

/** Run on the web export made after removing Organization. */
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

/** The export deliberately points at an unreachable server. */
function watch(page: Page): string[] {
  const wrong: string[] = [];
  page.on("pageerror", (error) => wrong.push(error.message));
  page.on("console", (line) => {
    if (line.type() === "error" && !/Failed to load resource|WebSocket|ERR_/.test(line.text())) wrong.push(line.text());
  });
  return wrong;
}

test("the shared organization folder shows its files and the rail omits Organization", async ({ page }) => {
  const wrong = watch(page);
  await page.goto("/e2e-fixture?screen=console-sidebar-nav&at=organization");
  const rows = page.getByTestId("folder-row");
  await expect(rows.filter({ hasText: /positions/i })).toBeVisible();
  await expect(rows.filter({ hasText: /charter/i })).toBeVisible();
  await expect(page.getByTestId("organization-browser-page")).toHaveCount(0);
  await expect(page.getByTestId("aside-strip-mail")).toBeVisible();
  await expect(page.getByTestId("aside-strip-org")).toHaveCount(0);
  expect(wrong).toEqual([]);
});

for (const [screen, id] of [
  ["bots-page&tex=on", "areas-bot-Pipeline"],
  ["projects&redesign=1&comments=1&open=Harbor", "project-comment-input"],
  ["agent-mail&at=busy", "agent-mail-list"],
  ["console-sidebar-nav", "explorer-tree"],
] as const) {
  test(`${screen} opens`, async ({ page }) => {
    const wrong = watch(page);
    await page.goto(`/e2e-fixture?screen=${screen}`);
    await expect(page.getByTestId(id)).toBeVisible();
    expect(wrong).toEqual([]);
  });
}
