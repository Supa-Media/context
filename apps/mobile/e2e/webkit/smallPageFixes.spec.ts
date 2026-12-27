import { expect, test, type Page } from "@playwright/test";

/*
  Three faults of Dec 25, 2026 that only a browser can show (SUPA-451): an
  empty Mail tab on a phone said "Chats" and nothing else, a short Notes list
  ended in a strip of another colour, and a new member's welcome card began at
  the pane's edge while the folder page under it began at its column.
*/

const FIXTURE = "/e2e-fixture?screen=";

/** Where a box is once it has stopped moving: pages slide in. */
async function settled(page: Page, testID: string) {
  const target = page.getByTestId(testID).first();
  await target.waitFor({ timeout: 15_000 });
  let box = await target.boundingBox();
  await expect
    .poll(async () => {
      const was = box;
      box = await target.boundingBox();
      return JSON.stringify(was) === JSON.stringify(box);
    })
    .toBe(true);
  return box!;
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`a phone's lists, ${colorScheme}`, () => {
    test.use({ colorScheme });

    test("a short Notes list is one colour down to the bottom of the screen", async ({ page }) => {
      await page.goto(`${FIXTURE}phone-shell&fixes=on&notes=5`);
      await expect(page.getByTestId("phone-note-row")).toHaveCount(5);
      const list = await settled(page, "phone-notes");
      // WebKit lays out in 64ths of a pixel, so the bottom can be 843.98.
      expect(list.y + list.height).toBeGreaterThan(843.5);
    });

    test("a long Notes list still scrolls its last note clear of the bar", async ({ page }) => {
      await page.goto(`${FIXTURE}phone-shell&fixes=on&notes=13`);
      await expect(page.getByTestId("phone-note-row")).toHaveCount(13);
      await settled(page, "phone-notes");
      await page.getByTestId("browse-scroll").evaluate((scroller) => void (scroller.scrollTop = scroller.scrollHeight));
      const last = page.getByTestId("phone-note-row").last();
      const bar = await page.getByTestId("phone-tab-bar").boundingBox();
      await expect.poll(async () => (await last.boundingBox())!.y + (await last.boundingBox())!.height).toBeLessThanOrEqual(bar!.y);
    });
  });
}

test("Mail with nothing in it says so, in place of Chats", async ({ page }) => {
  await page.goto(`${FIXTURE}phone-shell&fixes=on&at=mail&mail=none`);
  await expect(page.getByTestId("phone-mail-empty")).toHaveText("No mail yet");
  await expect(page.getByTestId("agent-mail-rows")).not.toContainText("Chats");
});

test("an empty Mail being read again still says so", async ({ page }) => {
  await page.goto(`${FIXTURE}phone-shell&fixes=on&at=mail&mail=again`);
  await expect(page.getByTestId("phone-mail-empty")).toHaveText("No mail yet");
  // The second read starts a second after it opens, and never ends.
  await page.waitForTimeout(2_000);
  await expect(page.getByTestId("phone-mail-empty")).toHaveText("No mail yet");
  await expect(page.getByTestId("agent-mail-rows")).not.toContainText("Chats");
});

test("Mail still loading, or that did not load, is never called empty", async ({ page }) => {
  await page.goto(`${FIXTURE}phone-shell&fixes=on&at=mail&mail=failed`);
  await expect(page.getByTestId("agent-mail-rows")).toContainText("Chats", { timeout: 15_000 });
  await expect(page.getByTestId("agent-mail-rows")).toContainText("load");
  await expect(page.getByTestId("phone-mail-empty")).toHaveCount(0);
  await page.goto(`${FIXTURE}phone-shell&fixes=on&at=mail&mail=slow`);
  await expect(page.getByTestId("agent-mail-rows")).toContainText("Chats", { timeout: 15_000 });
  await expect(page.getByTestId("phone-mail-empty")).toHaveCount(0);
});

test.describe("the welcome card on a computer", () => {
  test.use({ isMobile: false, hasTouch: false });

  for (const width of [1440, 1024]) {
    test(`starts where the folder page under it does, at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${FIXTURE}app-frame-visual&fixes=on&at=welcome-folder`);
      const card = await settled(page, "browse-context-intro");
      const column = await settled(page, "folder-column");
      expect(Math.abs(card.x - column.x)).toBeLessThanOrEqual(1);
    });
  }
});


test("the small-page fixes are off by default", async ({ page }) => {
  await page.goto(`${FIXTURE}phone-shell&at=mail&mail=none`);
  await expect(page.getByTestId("agent-mail-rows")).toContainText("Chats", { timeout: 15_000 });
  await expect(page.getByTestId("phone-mail-empty")).toHaveCount(0);
});

test("Escape in a chat on a phone goes back a page, and the keyboard is never nowhere", async ({ page }) => {
  await page.goto(`${FIXTURE}phone-shell&fixes=on&at=mail`);
  const somewhere = () => expect.poll(() => page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body)).toBe(true);
  await page.locator('[data-testid^="agent-mail-chat-"]').first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("phone-pushed")).toBeVisible();
  await somewhere();
  // One step from an open thread, two from a chat's topics.
  for (let steps = 0; steps < 3 && (await page.getByTestId("phone-pushed").count()) > 0; steps += 1) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(700);
    await somewhere();
  }
  await expect(page.getByTestId("phone-pushed")).toHaveCount(0);
});

test("a half-written message to Tex is still there after leaving Mail's Tex on a phone", async ({ page }) => {
  await page.goto(`${FIXTURE}phone-shell&fixes=on&at=mail`);
  await page.getByTestId("phone-mail-tex").click();
  const box = page.getByTestId("tex-composer").locator("textarea");
  await box.fill("Half for Tex");
  await page.getByTestId("agent-mail-to-list").click();
  await expect(box).toHaveCount(0);
  await page.getByTestId("phone-mail-tex").click();
  await expect(box).toHaveValue("Half for Tex");
});
