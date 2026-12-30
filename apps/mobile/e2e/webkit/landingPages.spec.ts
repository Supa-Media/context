import { expect, test, type Page } from "@playwright/test";

/*
  The landing pages (Dev, 2026-10-11): `/` is page a and `/a` to `/c` are the
  three versions under test. a is the homepage (Dev2, 2026-12-30): "Less chaos."
  over shelves of drawings, then what Context does, and the sign-up again; b is
  the landing page `/` showed until 2026-10-11, kept as it was; c is the
  console's own shell, which every page of the website (`/?page=…`) still is.
  `/d` and `/e`, retired, send a visit to `/`.
*/

/** Bring a part of page a, its own scroller, into view. */
const show = (page: Page, part: string) => page.locator(part).evaluate((el) => el.scrollIntoView({ block: "center" }));

test("/ is page a: it says less chaos, asks for an email, and shows meetings, sheets and people with AI", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator("[data-landing=a]")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Less chaos." })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#tp-email")).toHaveAttribute("type", "email");
  await expect(page.locator("#end-email")).toBeAttached();
  await expect(page.getByRole("button", { name: "Sign up" })).toHaveCount(2);
  for (const [part, heading, picture] of [
    [".sp-two", "Meetings that write themselves up.", "A finished meeting"],
    [".sp-three", "Sheets, right beside your notes.", "A sheet in Context"],
  ] as const) {
    await show(page, part);
    await expect(page.getByRole("heading", { name: heading })).toBeInViewport();
    const drawn = page.getByRole("img", { name: picture });
    await expect.poll(() => drawn.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.getByRole("link", { name: "Connect a tool" })).toHaveAttribute("href", "/?page=connect");
});

test("the opening settles by itself, at once when somebody does anything, and plays once a visit", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".sp[data-opening=play]")).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Shift");
  const moving = () => page.locator(".sp-one").evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length);
  await expect.poll(moving, { timeout: 1_000 }).toBe(0);
  await expect(page.locator(".sp-front ellipse")).toHaveCount(2);
  await expect(page.locator(".sp[data-opening=done]")).toBeVisible();
  await page.reload();
  await expect(page.locator(".sp[data-opening=done]")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".sp-front ellipse")).toHaveCount(2);
});

test("a homepage nobody is touching asks for no frames", async ({ page }) => {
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
});

test("the note demo waits to be seen, can be stopped, and under reduce motion only plays when asked", async ({ page }) => {
  await page.goto("/");
  const button = page.locator(".sp-replay");
  await expect(button).toHaveText("Play", { timeout: 15_000 });
  await show(page, ".sp-four .sp-ui");
  await expect(button).toHaveText("Pause", { timeout: 15_000 });
  await button.click();
  await expect(button).toHaveText("Play");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(page.locator(".sp video")).toHaveAttribute("poster", /-last\.webp$/, { timeout: 15_000 });
  await show(page, ".sp-four .sp-ui");
  await page.waitForTimeout(500);
  await expect(button).toHaveText("Play");
  await button.click();
  await expect(button).toHaveText("Pause", { timeout: 15_000 });
});

test("a note demo that could not be fetched says Play, and plays once it can be", async ({ page, context, baseURL }) => {
  // `static-server.mjs` refuses it: WebKit does not show a video's own requests to `page.route`.
  await context.addCookies([{ name: "e2e-no-clips", value: "1", url: baseURL! }]);
  await page.goto("/");
  await show(page, ".sp-four .sp-ui");
  await expect(page.locator(".sp video")).toHaveAttribute("poster", /-last\.webp$/, { timeout: 15_000 });
  const button = page.locator(".sp-replay");
  await expect(button).toHaveText("Play");
  await context.clearCookies();
  await button.click();
  await expect(button).toHaveText("Pause", { timeout: 15_000 });
});

test("words whose faces come late during the opening still get shelves measured for them", async ({ page }) => {
  let hold = true;
  await page.route("**/*.woff2", async (route) => {
    while (hold) await new Promise((done) => setTimeout(done, 50));
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator(".sp[data-opening=play]")).toBeVisible({ timeout: 15_000 });
  hold = false;
  // How far each shelf stands from the foot of its own section, which is what a visitor sees.
  const floor = (tab: Page) =>
    tab.locator(".sp").evaluate((el) =>
      [...el.querySelectorAll<SVGElement>(".sp-shelf")]
        .map((shelf) => Math.round((shelf.parentElement as HTMLElement).offsetHeight - parseFloat(shelf.style.top)))
        .join(),
    );
  await page.evaluate(() => document.fonts.ready);
  // In another tab of the visit the opening is over, so its shelves are measured once, with every face there.
  const settled = await page.context().newPage();
  await settled.addInitScript(() => sessionStorage.setItem("context-home-opened", "1"));
  await settled.goto("/");
  await expect(settled.locator(".sp[data-opening=done]")).toBeVisible({ timeout: 15_000 });
  await settled.evaluate(() => document.fonts.ready);
  const TEMP = (tab: Page) => tab.locator(".sp").evaluate((el) => JSON.stringify({ tops: [...el.querySelectorAll<SVGElement>(".sp-shelf")].map((s) => s.style.top), boxes: [".sp-one", ".sp-two", ".sp-three", ".sp-two h2", ".sp-two .sp-lead", ".sp-two .sp-txt", ".sp-two .sp-ui", ".sp-three h2", ".sp-three .sp-lead"].map((q) => [q, (el.querySelector(q) as HTMLElement).offsetWidth, (el.querySelector(q) as HTMLElement).offsetHeight]), fonts: [...document.fonts].filter((f) => f.status !== "unloaded").map((f) => f.family + f.status) }));
  console.log("TEMP late", await TEMP(page));
  console.log("TEMP settled", await TEMP(settled));
  await page.waitForTimeout(2000);
  console.log("TEMP late+2s", await TEMP(page));
  console.log("TEMP settled+2s", await TEMP(settled));
  await expect.poll(() => floor(page), { timeout: 5_000 }).toBe(await floor(settled));
});

test("a sign-up mistake is said on a card over the drawings, and moves nothing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("#tp-email")).toBeVisible({ timeout: 15_000 });
  const place = () => page.locator(".sp-one .sp-ui").evaluate((el) => (el as HTMLElement).offsetTop);
  const before = await place();
  await page.locator("#tp-email").fill("nope");
  await page.locator("#tp-email").press("Enter");
  const said = page.locator(".sp-one").getByRole("alert");
  await expect(said).toContainText("you@example.com");
  expect(await said.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  expect(await place()).toBe(before);
  // One line round the field, and it is the red one, while the caret is still in it.
  const lines = await page.locator(".sp-one .tp-row").evaluate((el) => {
    const { borderTopColor, outlineColor } = getComputedStyle(el);
    return [borderTopColor, outlineColor, getComputedStyle(document.querySelector(".sp-one .tp-err")!).color];
  });
  expect(new Set(lines).size).toBe(1);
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
    const join = await page.getByRole("button", { name: "Sign up" }).first().evaluate((el) => el.getBoundingClientRect());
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
