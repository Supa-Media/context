import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * PICKING SEVERAL ROWS IN THE FILE TREE, WITH A REAL POINTER.
 *
 * `__tests__/treeInteractions.test.ts` dispatches synthetic clicks in jsdom,
 * which proves the capture listener wins the race to react-native-web's
 * `Pressable` there. It cannot show what a real engine does with a real
 * modified click: whether the browser's own reaction to a shift-click (a text
 * selection from the last click to this one) is stopped, and whether the
 * picked rows are actually drawn selected. That is this file.
 *
 * `ControlOrMeta` is Playwright's name for the key `isApplePlatform` picks:
 * ⌘ on a Mac and ctrl everywhere else, including CI's Linux runner.
 *
 * `?screen=app-frame-visual` mounts the real `Explorer` over the demo tree,
 * with `canEdit` on and every mutating method a no-op, so a menu can be opened
 * and read and nothing can be written anywhere.
 */

const FRAME = "/e2e-fixture?screen=app-frame-visual";

test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

/** Every row that can be picked up: the file and folder rows, in tree order. */
function rows(page: Page): Locator {
  return page.getByTestId("explorer-tree").locator('[draggable="true"]');
}

/** Whether any row's text is selected in the page. */
async function textSelected(page: Page): Promise<string> {
  return await page.evaluate(() => window.getSelection()?.toString() ?? "");
}

test.beforeEach(async ({ page }) => {
  await page.goto(FRAME);
  await page.getByTestId("explorer-tree").waitFor();
  expect(await rows(page).count()).toBeGreaterThanOrEqual(3);
});

/** The row drawing exactly this name. */
function row(page: Page, name: string): Locator {
  return rows(page).filter({ has: page.getByText(name, { exact: true }) });
}

/*
  The demo tree's top level is the five main folders (inbox, projects, areas,
  resources, archive), and a main folder cannot be archived or trashed: one in
  a selection takes "Move N items to trash" off the whole menu
  (`builtInLocks` in `menuBuiltIn.ts`). So the trash item is read from a pick of
  plain notes, the ones inside the open `projects` folder.
*/

test("⌘/ctrl-clicking two rows picks both, and right-clicking one offers the plural menu", async ({
  page,
}) => {
  await row(page, "context-lc").click({ modifiers: ["ControlOrMeta"] });
  await row(page, "dc-chapter").click({ modifiers: ["ControlOrMeta"] });
  await row(page, "dc-chapter").click({ button: "right" });

  await expect(page.getByText("Move 2 items to trash")).toBeVisible();
  await expect(page.getByText("Move 2 items to…")).toBeVisible();
});

test("shift-click picks the range between, and starts no text selection", async ({ page }) => {
  // Three notes side by side in the open `projects` folder, so nothing in the
  // range is inside anything else in it.
  await row(page, "context-lc").click({ modifiers: ["ControlOrMeta"] });
  await row(page, "summer-sing-2026-rider").click({ modifiers: ["Shift"] });

  expect(await textSelected(page)).toBe("");

  await row(page, "dc-chapter").click({ button: "right" });
  await expect(page.getByText("Move 3 items to trash")).toBeVisible();
});

test("a note inside a picked folder travels with it rather than counting twice", async ({
  page,
}) => {
  // `projects` is open and holds `context-lc`. Picking the folder, that note
  // and `activity` is two moves: the folder (the note goes with it) and
  // `activity`. `projects` is a main folder, so no trash item is offered.
  await row(page, "projects").click({ modifiers: ["ControlOrMeta"] });
  await row(page, "context-lc").click({ modifiers: ["ControlOrMeta"] });
  await row(page, "activity").click({ modifiers: ["ControlOrMeta"] });
  await row(page, "activity").click({ button: "right" });

  await expect(page.getByText("Move 2 items to…")).toBeVisible();
  await expect(page.getByText("Move 3 items to…")).toHaveCount(0);
  await expect(page.getByText("Move 2 items to trash")).toHaveCount(0);
});

test("Escape puts the pick down", async ({ page }) => {
  await rows(page).nth(0).click({ modifiers: ["ControlOrMeta"] });
  await rows(page).nth(1).click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Escape");
  await rows(page).nth(1).click({ button: "right" });

  await expect(page.getByText("Move to trash", { exact: true })).toBeVisible();
  await expect(page.getByText("Move 2 items to trash")).toHaveCount(0);
});
