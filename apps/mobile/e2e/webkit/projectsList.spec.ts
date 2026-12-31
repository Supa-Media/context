import { expect, test, type Page } from "@playwright/test";

/**
 * A PROJECTS FOLDER'S LIST, LAID OUT BY A REAL ENGINE.
 *
 * Since 2026-10-10 the List is the listing's rows with three thin extras (a
 * status dot, a grey "2/3", the owners' faces; the owner chose board 11 after
 * calling the older List "pretty cluttered"), and since 2026-10-14 there is no
 * Notes view beside it. jsdom has no layout, so only a browser
 * can hold what matters about it: the extras sit on the row's one line, after
 * the name, and the name keeps its room. The side peek a writer types in still
 * exists, and opens from a Board card. `?screen=projects` is the real
 * `FolderView` on an in-memory folder (`features/e2e/projects/`).
 */

const PAGE = "/e2e-fixture?screen=projects";

test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

async function open(page: Page, query = "") {
  await page.goto(`${PAGE}${query}`);
  await page.getByTestId("folder-row").first().waitFor();
}

async function openBoard(page: Page, query = "") {
  await open(page, query);
  await page.getByTestId("folder-view-board").click();
  await page.getByTestId("folder-card").first().waitFor();
}

const cardNamed = (page: Page, name: string) => page.getByTestId("folder-card").filter({ hasText: name }).first();

test("the List is the Notes rows: one line each, extras after the name, and nothing above them", async ({ page }) => {
  await open(page);
  for (const gone of ["folder-groups", "folder-show-bar", "folder-add-task", "folder-item"]) {
    await expect(page.getByTestId(gone)).toHaveCount(0);
  }
  const rows = page.getByTestId("folder-row");
  expect(await rows.count()).toBeGreaterThanOrEqual(5);
  let withExtras = 0;
  for (const row of await rows.all()) {
    const box = (await row.boundingBox())!;
    // A Notes row's height: the extras never push it onto a second line.
    expect(box.height).toBeLessThan(48);
    const extras = row.getByTestId("folder-row-extras");
    if ((await extras.count()) === 0) continue;
    withExtras += 1;
    const trail = (await extras.boundingBox())!;
    // At the row's end, inside it, and leaving the name most of the row.
    expect(trail.x + trail.width).toBeLessThanOrEqual(box.x + box.width + 1);
    expect(trail.width).toBeLessThan(box.width / 3);
    expect(trail.y).toBeGreaterThanOrEqual(box.y - 1);
    expect(trail.y + trail.height).toBeLessThanOrEqual(box.y + box.height + 1);
  }
  expect(withExtras).toBeGreaterThan(0);
});

test("a folder with an emoji keeps its arrow, and the title has its row to itself", async ({ page }) => {
  await open(page);
  const row = page.getByTestId("folder-row").filter({ hasText: "backlog" }).first();
  await row.getByTestId("folder-row-emoji").waitFor();
  // Both boxes in one read: the page's head eases to its height as it loads, so the list
  // moves between two reads and the pair measured 7px apart in one run (2026-12-24).
  const { chevron, emoji } = await row.evaluate((node) => {
    const box = (id: string) => {
      const { x, y, width, height } = node.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
      return { x, y, width, height };
    };
    return { chevron: box("folder-row-chevron"), emoji: box("folder-row-emoji") };
  });
  // Side by side on one line, the arrow first.
  expect(chevron.x + chevron.width).toBeLessThanOrEqual(emoji.x + 1);
  expect(Math.abs(chevron.y + chevron.height / 2 - (emoji.y + emoji.height / 2))).toBeLessThan(4);
  // No chaos line under the title (Dev, 2026-11-24: "remove this line anywhere and everywhere it is").
  await expect(page.getByTestId("folder-chaos")).toHaveCount(0);
  const task = page.getByTestId("folder-row").filter({ hasText: "togather" }).first();
  // A task keeps its emoji too: its status is words at the row's end, not a dot in the
  // icon's place (the approved pages mock, 2026-12-09, #674).
  await expect(task.getByTestId("folder-row-emoji")).toHaveCount(1);
  await expect(task.getByTestId("folder-row-extras").getByTestId("folder-row-status")).toContainText("On track");
});

test("a folder's arrow opens it in place, and the row still opens its page", async ({ page }) => {
  await open(page);
  await page.getByLabel("Open togather here").click();
  await expect(page.getByTestId("folder-row-children")).toContainText("launch-plan");
  await expect(page.getByTestId("folder-head-row")).toContainText("Projects");
  await page.getByLabel("Close togather").click();
  await expect(page.getByTestId("folder-row-children")).toHaveCount(0);
});

test("a writer types in the side peek opened from a Board card, and it is saved", async ({ page }) => {
  await openBoard(page);
  await cardNamed(page, "Togather").click();
  const editor = page.getByTestId("task-panel").locator(".cm-content");
  await expect(editor).toHaveAttribute("contenteditable", "true");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Typed beside the board.");
  await expect(page.getByTestId("fixture-save-mark")).toContainText("Saved");
  await page.getByTestId("task-panel-close").click();
  await cardNamed(page, "Togather").click();
  await expect(page.getByTestId("task-panel")).toContainText("Typed beside the board.");
});

test("a member reads the side peek and cannot type in it", async ({ page }) => {
  await openBoard(page, "&role=member");
  await cardNamed(page, "Togather").click();
  await expect(page.getByTestId("task-panel-body")).toBeVisible();
  const editor = page.getByTestId("task-panel").locator(".cm-content");
  await expect(editor).not.toHaveAttribute("contenteditable", "true");
});

/**
 * The Projects redesign (`redesign=1`, the plan's steps 6 to 10 and 12): the List grouped P0 to P4,
 * the Board, Lanes, and a project's panel. The fixture's folder is `redesignSeed` in
 * `features/e2e/projects/projectsStore.ts`: seven projects with a priority, four with none, fake names only.
 */

const REDESIGN = "/e2e-fixture?screen=projects&redesign=1";

async function openRedesign(page: Page, query = "") {
  await page.goto(`${REDESIGN}${query}`);
  await page.getByTestId("projects-ranked").waitFor();
}

test("the redesign's List is grouped P0 to P4, then No priority", async ({ page }) => {
  await openRedesign(page);
  const heads = page.getByTestId("projects-group-head");
  await expect(heads.first()).toContainText("P0 · 2");
  await expect(heads.nth(4)).toContainText("P4 · 1");
  await expect(heads.nth(5)).toContainText("No priority");
  // A stalled project says it is blocked and why (#674), and a risk says so.
  await expect(page.getByTestId("projects-health").filter({ hasText: "Blocked: no reason written" })).toHaveCount(1);
  await expect(page.getByTestId("projects-health").filter({ hasText: "At risk" })).toHaveCount(1);
  // Whose turn it is, beside the owner (Dev2, 2026-12-26: in place of when it last changed).
  await expect(page.getByTestId("projects-assignee").filter({ hasText: "Lint Bot" })).toHaveCount(1);
  // The owners are people and bots by their names, never a handle in lower case.
  await expect(page.getByTestId("projects-owner").filter({ hasText: "Lint Bot" })).toHaveCount(1);
  // Mail Bot owns two in the fixture: the newsletter and the till training.
  await expect(page.getByTestId("projects-owner").filter({ hasText: "Mail Bot" })).toHaveCount(2);
  // No proposal or rank lines under any row (Dev, 2026-12-08).
  await expect(page.getByText(/proposes|changed rank/)).toHaveCount(0);
});

/** Seyi, 2026-12-23: a long step name ran on under "Waiting on ...", and neither could be read. */
for (const width of [1440, 1100]) {
  test(`at ${width} wide a long step is cut before the health words, never under them`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openRedesign(page, "&lifecycle=1");
    const step = page.getByTestId("projects-row-step").first();
    const nameWidth = () => step.evaluate((node) => node.parentElement!.firstElementChild!.getBoundingClientRect().width);
    const before = await nameWidth();
    // The page's own row and styles, with the step he saw in it.
    await step.evaluate((node) => (node.textContent = "W2 own-workspace search boost (flag off, staff first), then live"));
    // The name gives nothing up for the step: a fraction of a pixel is enough to draw "Harb…".
    expect(await nameWidth()).toBe(before);
    expect(await step.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
    expect((await step.boundingBox())!.width).toBeGreaterThan(20);
    for (const each of await page.getByTestId("projects-row").all()) {
      const health = await each.getByTestId("projects-trail").boundingBox();
      for (const words of await each.getByTestId("projects-row-step").all()) {
        const box = (await words.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(health!.x);
      }
    }
  });
}

/** A-H27: a long name took the whole cell and its status word was drawn 0 wide. */
for (const lifecycle of ["", "&lifecycle=1"]) {
  test(`a status word is whole and clear of the health words beside a long name${lifecycle === "" ? "" : " and a long step"}`, async ({ page }) => {
    await openRedesign(page, lifecycle);
    if (lifecycle !== "") {
      // The page's own row and styles, with a long name and a long step in it.
      const row = page.getByTestId("projects-row").filter({ has: page.getByTestId("projects-row-step") }).first();
      await row.getByTestId("projects-row-step").evaluate((node) => {
        node.textContent = "W2 own-workspace search boost (flag off, staff first), then live";
        node.parentElement!.firstElementChild!.textContent = "Renew the supplier contracts for every site and every seasonal menu before the autumn review";
      });
    }
    let words = 0;
    for (const row of await page.getByTestId("projects-row").all()) {
      const health = (await row.getByTestId("projects-trail").boundingBox())!;
      for (const status of await row.getByTestId("projects-status").all()) {
        words += 1;
        expect(await status.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        const box = (await status.boundingBox())!;
        expect(box.width).toBeGreaterThan(20);
        expect(box.x + box.width).toBeLessThan(health.x);
      }
      for (const step of await row.getByTestId("projects-row-step").all()) {
        const box = (await step.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(health.x);
      }
    }
    expect(words).toBeGreaterThan(5);
  });
}

/** Nothing in it is cut: the words' own box is asked too, since the box round them shrinks with them and never overflows. */
const isWhole = (node: Element) => [node, ...node.querySelectorAll("*")].every((each) => each.scrollWidth <= each.clientWidth);
const LONG_STATUS = "Waiting on the landlord and the council before work can start";

/** The List's widths: the table, the middle row (a tablet, or a laptop with the panel open), with the steps on and off. */
for (const [width, query, layout] of [
  [1440, "", "table"],
  [1100, "", "table"],
  [900, "", "middle"],
  [768, "", "middle"],
  [1440, "&open=ledger", "table"],
  [1100, "&open=ledger", "middle"],
] as const) {
  for (const lifecycle of ["", "&lifecycle=1"]) {
    const where = `at ${width}${query === "" ? "" : " with the panel open"}${lifecycle === "" ? "" : ", steps on"}`;
    /** The List draws the table first and settles on its own width up to a second later; only the table names an owner. */
    const settled = async (page: Page) => {
      const owners = page.getByTestId("projects-owner");
      if (layout === "table") await expect(owners).not.toHaveCount(0);
      else await expect(owners).toHaveCount(0);
    };

    // A-H28: beside a long name in the middle width "Not started" was drawn "Not …".
    test(`${where} short health words are whole beside a long name, and a long blocker leaves the name its room`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openRedesign(page, `${lifecycle}${query}`);
      await settled(page);
      const row = page.locator('[data-testid="projects-row"], [data-testid="projects-row-open"]').filter({ hasText: "Renew the supplier" });
      const health = row.getByTestId("projects-health");
      // An on-track row says no health in the middle width, on purpose (`RankedTrail`).
      if (lifecycle === "" && layout === "middle") {
        await expect(health).toHaveCount(0);
        return;
      }
      await expect(health).toHaveText(lifecycle === "" ? "On track" : "Not started");
      expect(await health.evaluate(isWhole)).toBe(true);
      await health.evaluate((node) => {
        const words = [...node.querySelectorAll("*"), node].find((each) => each.childElementCount === 0 && each.textContent !== "")!;
        words.textContent = "Blocked: the council has not answered the second letter about the terrace";
      });
      const name = (await row.getByText("Renew the supplier").boundingBox())!;
      expect(name.width).toBeGreaterThanOrEqual(120);
      const box = (await row.boundingBox())!;
      const trail = (await row.getByTestId("projects-trail").boundingBox())!;
      expect(trail.x + trail.width).toBeLessThanOrEqual(box.x + box.width + 1);
    });

    // A-P40: a status of 59 characters took the whole cell and "Harbor" was 0 wide.
    test(`${where} a very long status ends in "…" and the name stays whole`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openRedesign(page, `${lifecycle}${query}`);
      await settled(page);
      const status = page.getByTestId("projects-row").filter({ hasText: "Harbor" }).getByTestId("projects-status");
      await status.evaluate((node, words) => (node.textContent = words), LONG_STATUS);
      expect(await status.evaluate(isWhole)).toBe(false);
      const name = status.locator("xpath=preceding-sibling::*[1]");
      await expect(name).toContainText("Harbor");
      expect(await name.evaluate(isWhole)).toBe(true);
      expect((await name.boundingBox())!.width).toBeGreaterThan(30);
    });
  }
}

test("Lanes draws one column per owner, bots by name, nobody's last", async ({ page }) => {
  await page.goto(`${REDESIGN}&view=lanes`);
  const columns = page.getByTestId("folder-board-column");
  await expect(columns).toHaveCount(5);
  await expect(columns.filter({ hasText: "Lint Bot" })).toHaveCount(1);
  await expect(columns.last()).toContainText("No owner");
});

test("a narrow page opens a row as the panel in place of the list, and Back returns to the list", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await openRedesign(page);
  await page.getByTestId("folder-row").filter({ hasText: "courtyard" }).first().click();
  await expect(page.getByTestId("projects-phone-panel")).toBeVisible();
  await page.getByTestId("task-panel-back").click();
  await expect(page.getByTestId("projects-ranked")).toBeVisible();
});

test("open= opens a project's panel at once, with its priority as words and no percent", async ({ page }) => {
  await page.goto(`${REDESIGN}&view=board&open=ledger`);
  // The priority is one row of words that opens the priority menu (`PanelProjectRows`), not a row of P0 to P4 pills.
  const priority = page.getByTestId("task-panel-project-priority");
  await expect(priority).toBeVisible();
  await expect(priority).toContainText("P0");
  await expect(page.getByTestId("task-panel-priority-button")).toHaveAttribute("aria-label", "Change priority, P0");
  // The guide draws no percent: the step track says how far along a project is, so the old Done row is gone.
  await expect(page.getByTestId("task-panel-percent")).toHaveCount(0);
});

// Both versions of the panel's links until the old one goes (SUPA-542). `rebuilt=1` draws the one in the Projects app.
for (const version of ["", "&rebuilt=1"]) {
  test(`the panel lists a project's pull requests, mail and notes, and opens a note${version === "" ? "" : ", rebuilt"}`, async ({ page }) => {
    // Without GitHub each line says what the note and the sheet say.
    await page.route("https://api.github.com/**", (route) => route.abort());
    await page.goto(`${REDESIGN}&view=list&lifecycle=1&open=Harbor${version}`);
    await expect(page.getByTestId("task-panel-health")).toHaveText("Waiting on Ada and Grace");
    const pulls = page.getByTestId("task-panel-pr");
    await expect(pulls).toHaveCount(6);
    await expect(pulls.nth(1)).toHaveText(/#14\s*Oven placement on the floor plan\s*Live/);
    await expect(page.getByTestId("task-panel-thread")).toHaveCount(2);
    const note = page.getByTestId("task-panel-folder-note");
    await note.scrollIntoViewIfNeeded();
    await note.click();
    await expect(page.getByTestId("task-panel-title")).toHaveText(/kitchen plan/i);
  });
}
