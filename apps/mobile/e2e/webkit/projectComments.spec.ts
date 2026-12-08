import { expect, test, type Page } from "@playwright/test";

/**
 * A PROJECT'S COMMENT BOX KEEPS THE CURSOR.
 *
 * The production check of project comments (Bug Basher for Urkel, 2026-12-07) found that picking an @name, by a
 * click, a tap or Enter, and pressing Reply each left the cursor outside the box: what was typed next went nowhere
 * until the box was clicked again. `?screen=projects&comments=1` is the real panel over the Harbor refit's threads
 * in memory (`features/e2e/projects/`).
 *
 * Sabotage: dropping the `focus()` after a pick fails the first test; dropping `blurOnSubmit={false}` from
 * `CommentBox` fails the second; dropping the `focus()` in Reply fails the third.
 */

const PAGE = "/e2e-fixture?screen=projects&redesign=1&comments=1&open=Harbor";

test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

async function box(page: Page) {
  await page.goto(PAGE);
  const input = page.getByTestId("project-comment-input");
  await input.waitFor();
  return input;
}

test("a clicked @name leaves the cursor in the box, after the name", async ({ page }) => {
  const input = await box(page);
  await input.click();
  await page.keyboard.type("hi @li");
  await page.getByTestId("project-comment-mention-lint-bot").click();
  await page.keyboard.type("please look");
  await expect(input).toHaveValue("hi @lint-bot please look");
  await expect(input).toBeFocused();
});

test("an @name picked with Enter leaves the cursor in the box", async ({ page }) => {
  const input = await box(page);
  await input.click();
  await page.keyboard.type("hi @ma");
  await expect(page.getByTestId("project-comment-mention-mail-bot")).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.type("please look");
  await expect(input).toHaveValue("hi @mail-bot please look");
  await expect(input).toBeFocused();
});

test("Reply puts the cursor in the box, ready for the reply", async ({ page }) => {
  const input = await box(page);
  await page.getByTestId("project-comment-reply").first().click();
  await expect(input).toBeFocused();
  await page.keyboard.type("On it");
  await expect(input).toHaveValue("On it");
});
