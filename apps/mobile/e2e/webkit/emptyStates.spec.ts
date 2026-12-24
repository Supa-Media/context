import { expect, test, type Page } from "@playwright/test";

/*
  Every line of an empty page sits under its drawing, measured, because jsdom
  lays nothing out. The line under the headline once stretched to a 420px
  maximum and stayed at the left edge, so past that width it sat off to the
  side while the mark and headline were centred: the empty folder, the missing
  note and the empty org chart, all at once. A phone is narrower than 420 and
  never showed it, which is why this sets a desktop window.
*/
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

/** How far the centre of each line of text is from the centre of the mark. */
async function offsets(page: Page, testID: string): Promise<number[]> {
  const block = page.getByTestId(testID);
  await block.waitFor({ timeout: 15_000 });
  return block.evaluate((root) => {
    const centre = (box: DOMRect) => box.left + box.width / 2;
    const mark = root.querySelector('[aria-hidden="true"]');
    if (mark === null) throw new Error("no drawing");
    const middle = centre(mark.getBoundingClientRect());
    const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    // One entry a line: a line can be several boxes (the address's parts, the space a wrap leaves at its end).
    const lines = new Map<number, { left: number; right: number }>();
    while (words.nextNode() !== null) {
      const range = document.createRange();
      range.selectNodeContents(words.currentNode);
      for (const box of Array.from(range.getClientRects())) {
        const row = Math.round(box.top);
        const line = lines.get(row);
        lines.set(row, { left: Math.min(box.left, line?.left ?? box.left), right: Math.max(box.right, line?.right ?? box.right) });
      }
    }
    return Array.from(lines.values(), (line) => Math.abs((line.left + line.right) / 2 - middle));
  });
}

for (const [name, at, testID, lines] of [
  ["a folder nothing in is shared", "screen=app-frame-visual&at=unshared-folder", "folder-empty", 1],
  ["an owner's empty folder", "screen=app-frame-visual&at=empty-folder", "folder-empty", 1],
  ["a note that didn't open", "screen=app-frame-visual&at=note-didnt-open", "note-didnt-open", 3],
  ["an org chart with no positions", "screen=org-page&at=empty", "org-empty", 3],
] as const) {
  test(`${name}: every line is centred under the mark`, async ({ page }) => {
    await page.goto(`/e2e-fixture?${at}`);
    const off = await offsets(page, testID);
    expect(off.length).toBeGreaterThanOrEqual(lines);
    expect(Math.max(...off)).toBeLessThan(4);
  });
}
