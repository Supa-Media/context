import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * CLICKING FOLDERS UNDER CLEAN URLS KEEPS THE LEFT FILE TREE VISIBLE (SUPA-261).
 *
 * `/e2e-fixture?screen=console-sidebar-nav` mounts the real `ConsoleFrame` ->
 * `consoleExplorer` -> `AppFrame` shell and routes every folder click through
 * `noteHref(..., { cleanUrls: true })` and `routeForPath(pathname, { cleanUrls: true })`.
 *
 * If clean `/console/<workspace>/<folder>` addresses (without `@`) ever stop
 * resolving to a browse route, `browsing` flips false, `explorer-tree` and
 * `frame-toggle-explorer` vanish, and the account button falls into the bottom
 * status bar. This PR-gated WebKit guard catches that regression before merge.
 */

const SCREEN = "/e2e-fixture?screen=console-sidebar-nav";

test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

function folderRow(page: Page, name: string): Locator {
  return page
    .getByTestId("explorer-tree")
    .locator('[draggable="true"]')
    .filter({ has: page.getByText(new RegExp(`^${name}$`, "i")) })
    .first();
}

async function assertSidebarIntact(page: Page) {
  const tree = page.getByTestId("explorer-tree");
  await expect(tree).toBeVisible();
  const box = await tree.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(200);
  await expect(page.getByTestId("frame-toggle-explorer")).toBeVisible();
  await expect(page.getByTestId("status-toggle-explorer")).toBeVisible();
}

test("clicking inbox, bots, projects, and areas under Clean URLs keeps the sidebar and toggle visible", async ({
  page,
}) => {
  await page.goto(SCREEN);
  await assertSidebarIntact(page);

  const folders = [
    { label: "inbox", expectedPath: /\/console\/ada\/(0-)?inbox$/ },
    { label: "bots", expectedPath: /\/console\/ada\/bots$/ },
    { label: "projects", expectedPath: /\/console\/ada\/(1-)?projects$/ },
    { label: "areas", expectedPath: /\/console\/ada\/(2-)?areas$/ },
  ];

  for (const { label, expectedPath } of folders) {
    const row = folderRow(page, label);
    await expect(row).toBeVisible();
    await row.click();

    await expect(page.getByTestId("fixture-console-pathname")).toHaveText(expectedPath);
    await assertSidebarIntact(page);
  }
});
