import { expect, test, type Page } from "@playwright/test";

/**
 * THE NOTE PAGE, IN A REAL ENGINE (UI guide 12; Quiet, approved 2026-12-22).
 *
 * What jsdom cannot see: it lays nothing out and paints nothing, so a column
 * that is too wide, a line that wraps and a window that dims all pass
 * there. `?screen=note-page&state=…` is the whole console over fixed notes.
 */
const open = async (page: Page, state: string, size: { width: number; height: number }) => {
  await page.setViewportSize(size);
  await page.goto(`/e2e-fixture?screen=note-page&state=${state}`);
  await page.locator(".cm-content").waitFor();
};
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;

test("the words, the title and the details line share one 640 column", async ({ page }) => {
  await open(page, "note", DESKTOP);
  const line = await box(page, '.cm-line:has-text("Small teams")');
  expect(line.width).toBeLessThanOrEqual(640);
  expect(line.width).toBeGreaterThan(600);
  const title = await box(page, '.cm-line:has-text("Pulse launch brief")');
  const details = await box(page, '[data-testid="note-chips"]');
  expect(Math.abs(title.x - line.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(details.x - line.x)).toBeLessThanOrEqual(1);
});

test("the details line is one line on a phone, and the rest are counted", async ({ page }) => {
  await open(page, "long", PHONE);
  expect((await box(page, '[data-testid="note-chips"]')).height).toBeLessThanOrEqual(24);
  await expect(page.getByTestId("note-properties")).toHaveText("3 more");
});

test("a table ends on the column's own right edge", async ({ page }) => {
  await open(page, "note", DESKTOP);
  for (const cell of ["th", "td"]) await expect(page.locator(`${cell}.cm-lp-grid-last`).first()).toHaveCSS("padding-right", "0px");
});

test("on a phone, a note with no heading has its name on the same edge as its words", async ({ page }) => {
  await open(page, "untitled", PHONE);
  // Where the ink starts, not the box: a margin made of padding is still a margin.
  const ink = (node: Element) => {
    const style = getComputedStyle(node);
    return node.getBoundingClientRect().left + Number.parseFloat(style.paddingLeft);
  };
  const words = await page.locator('.cm-line:has-text("Small teams")').first().evaluate(ink);
  // `layout.noteMargin`, the phone's one margin.
  expect(words).toBe(16);
  expect(await page.getByTestId("note-inline-title").first().evaluate(ink)).toBe(words);
});

test("a note with no heading keeps its details line, under its name", async ({ page }) => {
  await open(page, "untitled", DESKTOP);
  const name = await box(page, '[data-testid="note-inline-title"]');
  const details = await box(page, '[data-testid="note-chips"]');
  const words = await box(page, '.cm-line:has-text("Small teams")');
  expect(details.y - (name.y + name.height)).toBeLessThanOrEqual(16);
  expect(words.y - (details.y + details.height)).toBeGreaterThan(details.y - (name.y + name.height));
});

test("a note with no heading has its name in the column from the first frame it is drawn", async ({ page }) => {
  // Every frame's answer, kept from before the page has drawn anything: the
  // name used to be placed by a width measured after the first paint, so it
  // was drawn once at the far left and moved into the column a frame later.
  await page.addInitScript(() => {
    const seen: number[] = [];
    (window as unknown as { nameLefts: number[] }).nameLefts = seen;
    const look = () => {
      const name = document.querySelector('[data-testid="note-inline-title"]');
      if (name !== null) seen.push(Math.round(name.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(name).paddingLeft)));
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await open(page, "untitled", DESKTOP);
  const words = Math.round((await box(page, '.cm-line:has-text("Small teams")')).x);
  await expect.poll(() => page.evaluate(() => (window as unknown as { nameLefts: number[] }).nameLefts.length)).toBeGreaterThan(5);
  const lefts = await page.evaluate(() => [...new Set((window as unknown as { nameLefts: number[] }).nameLefts)]);
  expect(lefts).toEqual([words]);
});

test("nothing round the note fades while somebody types", async ({ page }) => {
  await open(page, "note", DESKTOP);
  const round = ["note-bar", "frame-explorer-column", "frame-column-head", "aside-strip"];
  /** As painted: a fade on any element above dims these too. */
  const opacity = (id: string) =>
    page.getByTestId(id).evaluate((node) => {
      let shown = 1;
      for (let at: Element | null = node; at !== null; at = at.parentElement) shown *= Number(getComputedStyle(at).opacity);
      return shown;
    });
  await page.locator('.cm-line:has-text("Small teams")').click();
  await page.keyboard.type(" more");
  await expect(page.locator('.cm-line:has-text("Small teams")')).toContainText("more");
  // Longer than a layout transition, so a fade that had started would show.
  await page.waitForTimeout(600);
  for (const id of round) expect(`${id}: ${await opacity(id)}`).toBe(`${id}: 1`);
});

/**
 * The name is on its own line above the value since #1508 (2026-12-24): beside it, a long
 * heading ran over the value. One line of each is 18 + 26, and 4 of room above.
 */
test("a table on a phone stacks, with each value on one line under its name", async ({ page }) => {
  await open(page, "note", PHONE);
  const cell = page.locator('td[data-lp-row="0"][data-lp-column="1"]').first();
  await cell.scrollIntoViewIfNeeded();
  const at = (await cell.boundingBox())!;
  expect(at.height).toBeLessThanOrEqual(48);
  // The name is in the flow above the value, never hung over it.
  expect(await cell.evaluate((node) => getComputedStyle(node, "::before").display)).toBe("block");
  expect(at.width).toBeGreaterThan(300);
});

test("nothing is drawn at the foot of a note on a phone", async ({ page }) => {
  await open(page, "note", PHONE);
  await expect(page.getByTestId("note-share")).toBeVisible();
  await expect(page.getByTestId("notes-bar-search")).toHaveCount(0);
  await expect(page.getByTestId("note-durability")).toHaveCount(0);
});

test("a new note says where the title and the first words go", async ({ page }) => {
  await open(page, "fresh", DESKTOP);
  await expect(page.locator(".cm-untitled-body")).toHaveText("Start writing, or press / for headings, lists and tasks");
});

for (const [state, words] of [
  ["offline", "Offline"],
  ["tex", "Tex is writing"],
  ["view", "You can read this. Alpha Morgan can let you edit."],
] as const) {
  test(`the bar says so when there is something to know: ${state}`, async ({ page }) => {
    await open(page, state, DESKTOP);
    await expect(page.getByTestId("note-says")).toContainText(words);
  });
}
