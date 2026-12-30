import { expect, test, type Page } from "@playwright/test";

/**
 * Writing a list by hand, in a real browser: where a press on a drawn bullet or
 * the phone's bar leaves the caret is a question only a laid-out page answers.
 * `writingKeys.test.ts` holds every rule; these are the ones it cannot see.
 */

/** An empty line under the open note's title, with the caret in it. */
async function startWriting(page: Page) {
  await page.goto("/e2e-fixture");
  const line = page.locator(".cm-line", { hasText: "Tenancy is bucket-level" });
  await line.waitFor();
  await line.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
}

const lastLines = (page: Page, count: number) =>
  page.locator(".cm-line").evaluateAll((lines, n) => lines.slice(-n).map((line) => (line as HTMLElement).innerText.replace(/\n/g, "")), count);

test("the phone's Checklist key leaves the caret in the new item", async ({ page }) => {
  await startWriting(page);
  await page.getByLabel("Checklist", { exact: true }).last().click();
  await page.keyboard.type("milk");
  await page.keyboard.press("Enter");
  await page.keyboard.type("eggs");
  await expect(page.locator(".cm-line", { has: page.getByRole("checkbox") }).filter({ hasText: /^ eggs$/ })).toHaveCount(1);
  expect(await lastLines(page, 2)).toEqual([" milk", " eggs"]);
});

test.describe("with a pointer", () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

  test("a click on a bullet, then a letter, keeps the bullet", async ({ page }) => {
    await startWriting(page);
    await page.keyboard.type("- one");
    await page.keyboard.press("Enter");
    await page.keyboard.type("two");
    await page.locator(".cm-lp-bullet").last().click();
    await page.keyboard.type("X");
    expect(await lastLines(page, 2)).toEqual(["• one", "• Xtwo"]);
  });
});

for (const prefix of ["- ", "1. ", "- [ ] "]) {
  test(`the caret after ${prefix} sits on the same line as the first letter`, async ({ page }) => {
    await startWriting(page);
    await page.keyboard.type(prefix);
    const line = page.locator(".cm-line").last();
    const caret = await line.evaluate((row) => {
      const selection = window.getSelection()!;
      if (!row.contains(selection.anchorNode)) throw new Error("Caret left the item");
      const space = row.lastChild;
      if (!selection.isCollapsed || space?.nodeType !== Node.TEXT_NODE || space.textContent !== " ") {
        throw new Error("Expected a caret and an editable space after the list marker");
      }
      // WebKit can report the same insertion point as (line, childCount)
      // or (space, 1). A collapsed range on an element has no text box.
      // Measure its equivalent text position without moving the selection.
      const range = selection.getRangeAt(0).cloneRange();
      if (range.startContainer === row && range.startOffset === row.childNodes.length) {
        range.setStart(space, 1);
        range.collapse(true);
      }
      if (range.startContainer !== space || range.startOffset !== 1) {
        throw new Error("Caret did not land after the editable space");
      }
      const rect = range.getBoundingClientRect();
      return { x: rect.left, center: rect.top + rect.height / 2, height: rect.height };
    });
    expect(caret.height).toBeGreaterThan(0);
    await page.keyboard.type("x");
    const letter = await line.evaluate((row) => {
      const text = row.lastChild!;
      const range = document.createRange();
      range.setStart(text, text.textContent!.length - 1);
      range.setEnd(text, text.textContent!.length);
      const rect = range.getBoundingClientRect();
      return { x: rect.left, center: rect.top + rect.height / 2 };
    });
    expect(Math.abs(caret.x - letter.x)).toBeLessThan(2);
    expect(Math.abs(caret.center - letter.center)).toBeLessThan(3);
  });
}
