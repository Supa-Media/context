import { expect, test, type Page } from "@playwright/test";

/**
 * THE FILE TREE'S HEADER DOES NOT CHANGE WHEN A POINTER ARRIVES.
 *
 * It used to: entering the column faded `Notes` out, boxed an invisible filter
 * field under it and faded in two more buttons, so the header redrew every
 * time somebody reached for a note. The owner asked for it to stay the same
 * (2026-09-26), and the header is now `Notes` plus New and View, drawn once —
 * see `ExplorerToolbar.tsx`. The filter magnifier went when search became one
 * bar (2026-10-17); `paletteResults.spec.ts` holds ⌘K's Tab that replaced it.
 *
 * This is here and not in the unit suite because the claim is about a real
 * pointer: `View`'s `onPointerEnter` is a pointer event and jsdom defines no
 * `PointerEvent`, so only an engine can show that hovering the column leaves
 * the header exactly as it was. `__tests__/explorerChrome.test.ts` holds the
 * structure and the presses.
 *
 * `?screen=app-frame-visual` mounts the real `Explorer` inside the real
 * `AppFrame` (`features/e2e/AppFrameVisualFixture.tsx`). Nothing here can
 * reach an account or a bucket.
 */

const FRAME = "/e2e-fixture?screen=app-frame-visual";

/*
  A pointer context, declared rather than resized into: the suite's default is
  a phone with touch emulation, and hover on a surface the engine believes is a
  touchscreen is the behaviour under test.
*/
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

/** Every node in the header: its box, its opacity and its text. */
async function header(page: Page): Promise<string> {
  return await page.evaluate(() => {
    const root = document.querySelector('[data-testid="explorer-header"]');
    if (root === null) throw new Error("no explorer header on this screen");
    return [root, ...root.querySelectorAll("*")]
      .map((node) => {
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return [
          node.getAttribute("data-testid") ?? node.tagName,
          Math.round(box.x),
          Math.round(box.y),
          Math.round(box.width),
          Math.round(box.height),
          style.opacity,
          node.children.length === 0 ? (node.textContent ?? "") : "",
        ].join(" ");
      })
      .join("\n");
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto(FRAME);
  await page.getByTestId("explorer-tree").waitFor();
  // Park the pointer somewhere that is not the column, so "at rest" is a state
  // rather than wherever the previous action left it.
  await page.mouse.move(1200, 500);
});

test("at rest the tools are two lit buttons in the title row over the tree", async ({ page }) => {
  // Up in the row over the column, beside the tree's toggle (owner, 2026-09-28),
  // with no `Notes` label: the tree under it says what it is.
  await expect(page.getByTestId("frame-column-head").getByTestId("explorer-header")).toBeVisible();
  await expect(page.getByTestId("explorer-header")).not.toContainText("Notes");
  for (const id of ["explorer-new", "explorer-view"]) {
    expect(await page.getByTestId(id).isVisible()).toBe(true);
  }
  // One search bar: the tree has no magnifier and no field of its own.
  expect(await page.getByTestId("explorer-filter-toggle").count()).toBe(0);
  expect(await page.getByTestId("explorer-header").locator("input").count()).toBe(0);
});

test("the pointer entering the column leaves the header exactly as it was", async ({ page }) => {
  const before = await header(page);

  await page.getByTestId("explorer-tree").hover();
  // Longer than any fade this header ever had, so a transition in flight
  // cannot pass for a header that did not move.
  await page.waitForTimeout(300);
  expect(await header(page)).toBe(before);

  await page.mouse.move(1200, 500);
  await page.waitForTimeout(300);
  expect(await header(page)).toBe(before);
});

/**
 * The row over the tree is exactly the column's width (owner, 2026-09-28), and
 * the open notes sit in the top of the note card, which is inset from the tree
 * (Dev2, 2026-11-20, the in-app Tex mock; `noteCardStyles.ts`): the tab row and
 * the page under it start at the same x, `CARD_LEFT` (8) past the column, and
 * the first tab starts inside that card by its padding (`space.x2`, 8). It used
 * to claim the first tab started at the column's edge, which was the design
 * before the card and failed every night from then on. The tab keeps its
 * rounded top-left corner: the inner 6 of the owner's radius family (Dec 4,
 * 2026, Radius A: 6, 10, 16), no longer the 8 it was before that.
 */
test("the first tab starts inside the note card, and keeps its rounded corner", async ({ page }) => {
  const column = await page.getByTestId("explorer").boundingBox();
  const head = await page.getByTestId("frame-column-head").boundingBox();
  const cardTop = await page.getByTestId("frame-note-card-top").boundingBox();
  const card = await page.getByTestId("frame-note-card").boundingBox();
  const strip = await page.getByTestId("tab-strip").boundingBox();
  if (column === null || head === null || cardTop === null || card === null || strip === null) {
    throw new Error("no box");
  }
  expect(Math.round(head.width)).toBe(Math.round(column.width));
  // One card: its top (the tabs) and its body (the note) share a left edge.
  expect(Math.round(cardTop.x)).toBe(Math.round(card.x));
  expect(Math.round(card.x)).toBe(Math.round(column.x + column.width + 8));
  expect(Math.round(strip.x)).toBe(Math.round(card.x + 8));
  const radius = await page.evaluate(() => {
    const tab = document.querySelector('[data-testid^="tab-1-projects/"]');
    return tab === null ? null : getComputedStyle(tab).borderTopLeftRadius;
  });
  expect(radius).toBe("6px");
});
