import { expect, test } from "@playwright/test";

/**
 * The Bots page's side panel on a computer, in a real browser (Dev, 2026-12-24: "why are we not showing the bot
 * profile on the right side here"): a press shows the bot's profile, Chat fills the panel to its foot, and the list,
 * the profile and the chat say the same status. jsdom has no layout, so the chat's height is only proved here.
 */
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

test("a bot shows its profile, and its chat fills the panel", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=rail-frame&at=bots&chats=seed&offline=1&needs=off");
  await page.getByTestId("areas-bot-Pipeline").click();
  await expect(page.getByTestId("bot-panel")).toBeVisible();
  await expect(page.getByTestId("bot-chat")).toHaveCount(0);
  await expect(page.getByTestId("areas-bot-health-Pipeline")).toHaveText("Offline");
  await expect(page.getByTestId("bot-panel-status")).toHaveText(/^Offline, missed a run/);

  await page.getByTestId("bot-panel-chat").click();
  await expect(page.getByTestId("bot-chat-status")).toHaveText("Offline");
  const panel = (await page.getByTestId("aside-panel").boundingBox())!;
  const chat = (await page.getByTestId("bot-chat").boundingBox())!;
  expect(Math.abs(panel.y + panel.height - (chat.y + chat.height))).toBeLessThan(2);
  expect(Math.abs(panel.width - chat.width)).toBeLessThan(2);

  await page.getByTestId("bot-chat-back").click();
  await expect(page.getByTestId("bot-panel")).toBeVisible();
});
