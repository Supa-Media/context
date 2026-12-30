import { expect, test } from "@playwright/test";

/*
 * One # to a page while it loads, in a real browser: which part has it turns on
 * what is laid out and how wide it is, and jsdom lays nothing out.
 */
test.use({ viewport: { width: 1280, height: 860 } });

test("Agent Mail waits with one #, in the thread and not in the list beside it", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=agent-mail&at=waiting");
  const waits = page.locator('[role="status"][aria-busy="true"]');
  await expect(waits).toHaveCount(2);
  await expect(waits.locator("svg")).toHaveCount(1);
  // Told by where it is, not by what the page calls its parts: those words change.
  const list = (await waits.first().boundingBox())!;
  const mark = (await waits.locator("svg").boundingBox())!;
  expect(mark.x).toBeGreaterThan(list.x + list.width);
});

test("a staff page waits with one #, and folding its section passes it on", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=staff-console");
  await page.locator('.rowi[data-p="usage"]').click();
  const marks = page.locator(".sc .hash");
  await expect(marks.nth(1)).toBeAttached();
  const shown = () =>
    marks.evaluateAll((all) =>
      all.flatMap((mark, at) => {
        const { display, opacity } = getComputedStyle(mark);
        return display !== "none" && Number(opacity) > 0 ? [at] : [];
      }),
    );
  await expect.poll(shown).toEqual([0]);
  await page.locator(".pn .tg").first().click();
  await expect.poll(shown).toEqual([1]);
});

/** Every # drawn on the page: its first stroke, as `hashStrokes.ts` writes it. */
const HASH = 'path[d^="M41 11C38 36"]';

test("setting up the folders has one #, and offers no folders already on their way", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=app-frame-visual&at=setting-up");
  await expect(page.getByText("Setting up your folders")).toBeVisible();
  await expect(page.locator(HASH)).toHaveCount(1);
  await expect(page.getByTestId("browse-main-folders")).toHaveCount(0);
  await expect(page.getByText("Empty", { exact: true })).toHaveCount(0);
});

test("a bot's panel waits for its work and its projects with one #", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=bots-page&tex=on&slow=1");
  await page.getByTestId("areas-bot-Finance").click();
  const panel = page.getByTestId("bot-panel");
  await panel.getByTestId("project-controller-toggle").click();
  await expect(panel.locator('[role="status"][aria-busy="true"]')).toHaveCount(2);
  await expect(panel.locator(HASH)).toHaveCount(1);
});

test("files going up together share one #", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=agent-mail&at=files&slow=1");
  await page.getByText("Ives").first().click();
  await page.getByText("Harbor money for May").first().click();
  const asked = page.waitForEvent("filechooser");
  await page.getByTestId("agent-mail-attach").first().click();
  await (await asked).setFiles(["tides.txt", "berths.txt", "plan.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(name) })));
  const shelf = page.getByTestId("agent-mail-shelf");
  await expect(shelf.getByText("Uploading")).toHaveCount(3);
  await expect(shelf.locator(HASH)).toHaveCount(1);
});
