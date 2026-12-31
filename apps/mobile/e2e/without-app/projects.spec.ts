import { expect, test, type Page } from "@playwright/test";

/**
 * CONTEXT WITHOUT PROJECTS OPENS, AND EVERY FOLDER IS ITS FILES.
 *
 * Run on an export made after `scripts/without-app.mjs projects`, never on the ordinary one: the first test fails there
 * (docs/decisions/app-and-console/app-removal.md).
 */

test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

const note = (title: string, front: readonly string[], words: string) => ["---", ...front, "---", `# ${title}`, "", words, ""].join("\n");
const FILES = [
  ["projects/harbor/about.md", note("Harbor refit", ["id: DEMO-30", "status: in progress", "priority: p0", "owner: '@ada'"], "Refit the kitchen.")],
  ["projects/harbor/lifecycle.csv", "id,step,type,owner,state\nbrief,Write the brief,blocking,Ada,active"],
  ["projects/menu-costing.md", note("Menu costing", ["id: DEMO-31", "status: to do"], "Price every dish.")],
  ["recipes/bread.md", note("Bread", ["status: draft", "owner: '@ada'"], "Flour, water, salt.")],
  ["recipes/soups/leek.md", note("Leek soup", ["tags: [winter]"], "Leeks and potatoes.")],
];

/** Everything the page said went wrong. A request to the unreachable server is not the page's fault. */
function watch(page: Page): string[] {
  const wrong: string[] = [];
  page.on("pageerror", (error) => wrong.push(error.message));
  page.on("console", (line) => {
    if (line.type() === "error" && !/Failed to load resource|WebSocket|ERR_/.test(line.text())) wrong.push(line.text());
  });
  return wrong;
}

async function openFolder(page: Page, query: string) {
  await page.addInitScript((files) => Object.assign(globalThis, { __PROJECTS_MOCK__: { files } }), FILES);
  await page.goto(`/e2e-fixture?screen=projects&redesign=1&rebuilt=1&lifecycle=1&${query}`);
  await page.getByTestId("folder-row").first().waitFor();
}

for (const view of ["list", "board", "lanes", "areas"]) {
  test(`the Projects folder is its files, though it was last left in ${view}`, async ({ page }) => {
    const wrong = watch(page);
    await openFolder(page, `view=${view}`);
    await expect(page.getByTestId("folder-row")).toHaveCount(2);
    await expect(page.getByTestId("folder-row").filter({ hasText: "harbor" })).toBeVisible();
    for (const drawn of ["folder-view-board", "folder-card", "projects-loops", "folder-load-failed"]) {
      await expect(page.getByTestId(drawn)).toHaveCount(0);
    }
    expect(wrong).toEqual([]);
  });
}

test("a project's own folder is its files", async ({ page }) => {
  const wrong = watch(page);
  await openFolder(page, "at=projects");
  await page.getByTestId("folder-row").filter({ hasText: "harbor" }).click();
  await expect(page.getByTestId("folder-row").filter({ hasText: "lifecycle" })).toBeVisible();
  expect(wrong).toEqual([]);
});

test("an ordinary folder opens, and so does the folder in it", async ({ page }) => {
  const wrong = watch(page);
  await openFolder(page, "at=recipes");
  await expect(page.getByTestId("folder-row")).toHaveCount(2);
  await page.getByTestId("folder-row").filter({ hasText: "soups" }).click();
  await expect(page.getByTestId("folder-row").filter({ hasText: /leek/i })).toBeVisible();
  expect(wrong).toEqual([]);
});

for (const screen of ["console-sidebar-nav", "org-app", "org-page", "bots-page&tex=on"]) {
  test(`${screen} opens`, async ({ page }) => {
    const wrong = watch(page);
    await page.goto(`/e2e-fixture?screen=${screen}`);
    await expect.poll(async () => (await page.locator("body").innerText()).trim().length).toBeGreaterThan(80);
    expect(wrong).toEqual([]);
  });
}
