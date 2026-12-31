import { expect, test } from "@playwright/test";
import { tap } from "./helpers";

/** Settings › Apps as an owner sees it: the question before an app goes off, and the room its words have on a phone. */
test("Projects is turned off after a question, and on in one press", async ({ page }) => {
  await page.goto("/e2e-fixture");
  await page.getByTestId("note-scroll").waitFor();
  await tap(page, "@ada — account menu");
  await page.getByTestId("account-settings").tap();
  const back = page.getByTestId("settings-overlay-back");
  if (await back.count()) await back.tap();
  await page.getByTestId("settings-section-workspaceApps").tap();

  const projects = page.getByTestId("app-switch-context-app-projects");
  await expect(projects).toHaveAttribute("aria-checked", "true");
  await projects.tap();
  const question = page.getByTestId("app-turn-off-context-app-projects");
  await expect(question).toContainText("Your notes, IDs and approvals stay.");
  await expect(projects).toHaveAttribute("aria-checked", "true");
  const box = (await question.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);

  // Answered from a keyboard, the question gives the keyboard back to its switch.
  await page.getByTestId("app-turn-off-no-context-app-projects").press("Enter");
  await expect(question).toHaveCount(0);
  await expect(projects).toBeFocused();
  await projects.tap();

  await page.getByTestId("app-turn-off-yes-context-app-projects").tap();
  await expect(question).toHaveCount(0);
  await expect(projects).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("app-open-context-app-projects")).toHaveCount(0);
  await projects.tap();
  await expect(projects).toHaveAttribute("aria-checked", "true");
});
