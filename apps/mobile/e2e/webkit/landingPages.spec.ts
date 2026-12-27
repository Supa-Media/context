import { expect, test, type Page } from "@playwright/test";

/*
  The landing pages (Dev, 2026-10-11): `/` is page a and `/a` to `/c` are the
  three versions under test. a is the homepage (Dev, 2026-12-27): one blue page
  that scrolls through what Context does and ends on the sign-up again; b is
  the landing page `/` showed until 2026-10-11, kept as it was; c is the
  console's own shell, which every page of the website (`/?page=…`) still is.
  `/d` and `/e`, retired, send a visit to `/`.
*/

/** Scroll page a to one of its parts: 0 is the opening, 7 the name it closes on. */
const scrollTo = (page: Page, part: number) =>
  page.locator(".sp").evaluate((el, at) => {
    const track = el.querySelector<HTMLElement>(".sp-track")!;
    const pin = el.querySelector<HTMLElement>(".sp-pin")!;
    el.scrollTo(0, ((track.offsetHeight - pin.clientHeight) * at) / 7.12);
  }, part);

test("/ is page a: it says what Context is, asks for an email, and each part shows as you scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator("[data-landing=a]")).toBeVisible({ timeout: 15_000 });
  const headline = page.getByRole("heading", { level: 1, name: "Your notes, sheets and meetings, in one place you can share." });
  await expect(headline).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#tp-email")).toHaveAttribute("type", "email");
  await expect(page.getByRole("button", { name: "Get started" })).toHaveCount(1);
  for (const [part, heading, picture] of [
    [1.05, "Record your meetings.", "The note Context wrote"],
    [2.12, "Write notes together.", "Two people typing"],
    [3.05, "Track things in sheets.", "A sheet of monthly bills"],
    [4.05, "Share with anyone.", "Sharing a note"],
    [5.05, "Find anything.", "Searching for the word"],
  ] as const) {
    await scrollTo(page, part);
    await expect(page.getByRole("heading", { name: heading })).toHaveCSS("opacity", "1");
    await expect(page.getByRole("img", { name: picture })).toBeVisible();
  }
  await scrollTo(page, 6.1);
  await expect(page.getByRole("link", { name: "Connect a tool" }).first()).toHaveAttribute("href", "/?page=connect");
  await scrollTo(page, 7.12);
  await expect(page.locator("#end-email")).toBeVisible();
  await expect(page.locator("#tp-email")).toBeHidden();
  await expect(page.getByRole("heading", { name: "What is Context.LC?" })).toBeAttached();
});

test("a homepage nobody is scrolling asks for no frames, and scrolling wakes it", async ({ page }) => {
  await page.addInitScript(() => {
    const ask = window.requestAnimationFrame.bind(window);
    const counted = window as unknown as { asked: number };
    counted.asked = 0;
    window.requestAnimationFrame = (run) => {
      counted.asked += 1;
      return ask(run);
    };
  });
  await page.goto("/");
  await expect(page.locator("#tp-email")).toBeVisible({ timeout: 15_000 });
  const inASecond = () =>
    page.evaluate(async () => {
      const counted = window as unknown as { asked: number };
      const before = counted.asked;
      await new Promise((done) => setTimeout(done, 1000));
      return counted.asked - before;
    });
  await expect.poll(inASecond, { timeout: 15_000 }).toBeLessThan(5);
  await scrollTo(page, 3.05);
  await expect(page.getByRole("heading", { name: "Track things in sheets." })).toHaveCSS("opacity", "1");
  await expect.poll(inASecond, { timeout: 15_000 }).toBeLessThan(5);
});

test("under reduce motion each part is simply there, and nothing flies", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("#tp-email")).toBeVisible({ timeout: 15_000 });
  await scrollTo(page, 3.05);
  await expect(page.getByRole("img", { name: "A sheet of monthly bills" })).toHaveCSS("opacity", "1");
});

test("the sign-up is in the first screen, on a laptop and on a phone, and nothing is wider than the screen", async ({ page }) => {
  for (const [width, height] of [
    [1280, 720],
    [1440, 900],
    [375, 667],
    [390, 844],
    [430, 932],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.locator("#tp-email")).toBeVisible({ timeout: 15_000 });
    const wide = await page.locator(".sp").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(wide).toBeLessThanOrEqual(1);
    const join = await page.getByRole("button", { name: "Get started" }).evaluate((el) => el.getBoundingClientRect());
    expect(join.bottom).toBeLessThanOrEqual(height);
    if (width < 600) {
      // Under 16px on screen, an iPhone zooms the page in when the field is tapped.
      const drawn = await page.locator("#tp-email").evaluate(
        (el) => parseFloat(getComputedStyle(el).fontSize) * (el.getBoundingClientRect().width / (el as HTMLElement).offsetWidth),
      );
      expect(drawn).toBeGreaterThanOrEqual(15.9);
    }
  }
});

test("/b is the page / showed before, with the map and the real editor playing a demo", async ({ page }) => {
  await page.goto("/b");
  await expect(page.locator("[data-landing=b]")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1, name: /^Less chaos/ })).toBeVisible();
  await expect(page.locator("[data-landing=b] canvas").first()).toBeAttached();
  await expect(page.getByLabel("Phone number")).toHaveCount(1);
  const section = page.getByRole("region", { name: /A Markdown editor/ });
  await section.scrollIntoViewIfNeeded({ timeout: 15_000 });
  const stage = page.frameLocator(".lp-editor iframe");
  await expect(stage.getByText("Launch plan").first()).toBeVisible({ timeout: 20_000 });
});

test("page b's statement is centred on a wide screen", async ({ page }) => {
  // A reset with more weight than `.lp-stmt` once dropped its `margin: 0 auto`,
  // pinning the statement to the left edge (Dev2, 2026-10-09).
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/b");
  const statement = page.locator(".lp-stmt");
  await expect(statement).toBeAttached({ timeout: 15_000 });
  const box = await statement.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: window.innerWidth - r.right };
  });
  expect(Math.abs(box.left - box.right)).toBeLessThan(24);
});

test("/c is the console's own shell, its home page in visitor mode", async ({ page }) => {
  await page.goto("/c");
  await expect(page.locator(".cm-content").first()).toContainText("Notes for your team", { timeout: 15_000 });
  await expect(page.locator("[data-landing]")).toHaveCount(0);
});

for (const letter of ["d", "e"]) {
  test(`/${letter}, retired, lands on page a`, async ({ page }) => {
    await page.goto(`/${letter}`);
    await expect(page.locator("[data-landing=a]")).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/$/);
  });
}

test("the website's pages, its home page too, are still the console's frame", async ({ page }) => {
  await page.goto("/?page=index");
  await expect(page.locator(".cm-content").first()).toContainText("Notes for your team", { timeout: 15_000 });
  await expect(page.locator("[data-landing]")).toHaveCount(0);
  await page.goto("/?page=your-files");
  await expect(page.locator(".cm-content").first()).toContainText("Your files", { timeout: 15_000 });
  await expect(page.locator("[data-landing]")).toHaveCount(0);
});
