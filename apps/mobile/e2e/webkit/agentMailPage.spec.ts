import { expect, test } from "@playwright/test";
import { handOver, SHRINK_PAGE } from "../../../../packages/mail/screens/app/parts/shrinkPage";

/*
  A page opened in Agent Mail over another note drew "Image not found" for every
  picture (Dev, 2026-12-24): each was asked for in the name of the note under it.
  `AgentMailPageFixture` hands a picture over only for the note that names it.
*/
test("a page open in Agent Mail over another note shows its pictures", async ({ page }) => {
  await page.goto("/e2e-fixture?screen=agent-mail-page");
  const pictures = page.getByTestId("agent-mail-page").locator(".cm-lp-image-img");
  await expect(pictures).toHaveCount(2, { timeout: 15_000 });
  for (const picture of await pictures.all()) await expect(picture).toHaveJSProperty("naturalWidth", 320);
  await expect(page.getByText("Image not found")).toHaveCount(0);
  await page.screenshot({ path: "e2e/webkit/test-results/agent-mail-page.png" });
});

/*
  An ask made in a comment on a sheet said "This page didn't load" (Dev, 2026-12-24): only Markdown was opened here.
  It opens on the comment. A middle column, since a phone's columns narrow once the grid knows its width and the last
  column hides a cell that slid away; wrapped rows and a long sheet, since the grid draws only the rows near the screen.
*/
for (const [open, name, cell] of [
  ["sheet", "wrapped rows, a middle column", "70\tprompt"],
  ["sheet-long", "300 rows", "250\tstate"],
] as const) {
  test(`an ask in a comment on a sheet opens the sheet at that comment: ${name}`, async ({ page }) => {
    await page.goto(`/e2e-fixture?screen=agent-mail-page&open=${open}`);
    await expect(page.getByText("Can this wait until early January?")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("This page didn’t load")).toHaveCount(0);
    // Still there once everything has settled, not only as the comment opened.
    await page.waitForTimeout(1_000);
    await expect(page.locator(`[data-sheet-cell="${cell}"]`)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `e2e/webkit/test-results/agent-mail-${open}.png` });
  });
}

/*
  The page the phone app gives a big photo to (SUPA-388), in the engine an iPhone draws it with. Everything round the
  page is `phoneAttach.test.ts`; here it is only the page: a photo over the store's 5 MB comes back a JPEG under it, and
  what is not a picture comes back as nothing.
*/
test("the phone app's page makes a big photo small enough to send", async ({ page }) => {
  await page.goto("about:blank");
  const photo = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [4032, 3024];
    const context = canvas.getContext("2d")!;
    const grain = context.createImageData(canvas.width, canvas.height);
    // Grain, so it is as heavy as a photo; the same every run.
    for (let i = 0, seed = 1; i < grain.data.length; i += 1) grain.data[i] = i % 4 === 3 ? 255 : (seed = (seed * 48271) % 2147483647) % 256;
    context.putImageData(grain, 0, 0);
    return canvas.toDataURL("image/jpeg", 0.9).split(",")[1]!;
  });
  expect(photo.length * 0.75).toBeGreaterThan(5_000_000);
  const said: string[] = [];
  await page.exposeFunction("said", (text: string) => void said.push(text));
  await page.addInitScript(() => Object.assign(window, { ReactNativeWebView: { postMessage: (text: string) => (window as unknown as { said: (text: string) => void }).said(text) } }));
  await page.goto("about:blank");
  await page.setContent(SHRINK_PAGE);
  await page.evaluate(handOver("image/jpeg", photo));
  await expect.poll(() => said.length, { timeout: 20_000 }).toBe(1);
  const bytes = Buffer.from(said[0]!, "base64");
  expect(bytes.length).toBeGreaterThan(10_000);
  expect(bytes.length).toBeLessThanOrEqual(5_000_000);
  const size = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${base64}`;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  }, said[0]!);
  expect(size[0]! / size[1]!).toBeCloseTo(4 / 3, 1);
  await page.evaluate(handOver("image/jpeg", Buffer.from("not a picture").toString("base64")));
  await expect.poll(() => said, { timeout: 20_000 }).toEqual([said[0], ""]);
});

/* Pressing a read chat drew its name bold, the sign for new mail (Seyi, 2026-12-25). It has the highlighter alone. */
test("pressing a read chat highlights its name and never makes it bold", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/e2e-fixture?screen=agent-mail&at=busy");
  const list = page.getByTestId("agent-mail-list");
  const read = list.getByText("Buoy", { exact: true });
  await expect(list.getByText("Night Owl", { exact: true })).toHaveCSS("font-weight", "600", { timeout: 15_000 });
  await expect(read).toHaveCSS("font-weight", "400");
  await read.click();
  await expect(page.getByText("Your week", { exact: true })).toBeVisible();
  await expect(read).toHaveCSS("font-weight", "400");
  await page.screenshot({ path: "e2e/webkit/test-results/agent-mail-read-chat-open.png" });
});
