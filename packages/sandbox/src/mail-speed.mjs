#!/usr/bin/env node
/**
 * Times Agent Mail in the whole signed-in app on a pull request's preview, press to words on screen, and fails when it
 * is over budget (SUPA-292; Seyi, 2026-12-22: "clicking through the app is not as fast as I'd like things to be"):
 *
 *   node packages/sandbox/src/mail-speed.mjs [--state FILE] [--phone] [--workspace lumio] [--rest 60] [--out FILE]
 *
 * Sign in as `alpha` and fill Lumio first (`mail-shape-seed.mjs`; `docs/preview-sandbox.md`, step 7). Each press is
 * timed in the page itself, from the pointer going down to the frame its words are in. `--rest` is how long the pointer
 * is on a row before the press, in ms. The first load waits
 * for the server by its nature, so it has a budget of its own: the middle of three, each in a browser with nothing kept. Run it more than once: a preview's network varies. The part that must hold whatever the
 * network does is checked on every pull request (`apps/mobile/__tests__/agentMail/speed.test.ts`).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { sessionOf } from "./mail-shape-seed.mjs";

/** 95 of every 100 presses show within this. */
export const BUDGET_MS = 200;
/** The first load, to the first chat on screen: 2.2 to 2.9 seconds in four runs on 2026-12-23. Bring it down as the load gets faster. */
export const FIRST_LOAD_MS = 3_000;
const FIRST_LOADS = 3;
const SHARE = 0.95;
const GIVE_UP_MS = 20_000;

/** The time that `share` of the presses are within. One that never showed counts as the slowest there is. */
export function within(times, share = SHARE) {
  const sorted = times.map((each) => each ?? Infinity).sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)];
}

/** Whether the first loads miss their budget. One that never showed is over. */
export const slowFirst = (times) => times.length === 0 || within(times, 0.5) > FIRST_LOAD_MS;

/** `{ rows, over }`: each surface's middle and slowest time, and whether the presses together miss the budget. */
export function judge(results) {
  const names = [...new Set(results.map((each) => each.name))];
  const rows = names.map((name) => {
    const mine = results.filter((each) => each.name === name);
    return { name, budget: mine[0].budget, presses: mine.length, middle: within(mine.map((each) => each.ms), 0.5), slowest: within(mine.map((each) => each.ms), 1) };
  });
  const pressed = results.filter((each) => each.budget).map((each) => each.ms);
  // Nothing timed is a page that did not open, never a fast one, and one press that never showed is broken, not slow.
  return { rows, over: pressed.length === 0 || pressed.includes(null) || within(pressed) > BUDGET_MS };
}

const id = (name) => `[data-testid="${name}"]`;
const starting = (name) => `[data-testid^="${name}"]`;

/**
 * Press, then how long until what `selector` finds says something else, by the page's own clock. The chat's name counts
 * with it: two chats with nothing open say the same words.
 */
async function time(page, press, selector) {
  await page.evaluate((selector) => {
    window.__shown = () => {
      const found = [...document.querySelectorAll(selector)].map((each) => `${each.dataset.testid} ${each.textContent}`);
      return found.length === 0 ? "" : [document.querySelector('[data-testid="agent-mail-who"]')?.textContent, ...found].join("\n");
    };
    window.__before = window.__shown();
    window.__pressed = null;
    document.addEventListener("pointerdown", () => (window.__pressed = performance.now()), { once: true, capture: true });
  }, selector);
  await press();
  return page.evaluate(
    async (giveUp) => {
      const from = window.__pressed ?? performance.now();
      const frame = () => new Promise((done) => requestAnimationFrame(done));
      while (["", window.__before].includes(window.__shown())) {
        if (performance.now() - from > giveUp) return null;
        await frame();
      }
      await frame();
      return Math.round(performance.now() - from);
    },
    GIVE_UP_MS,
  );
}

async function measure(page, origin, { phone, rest, workspace }) {
  const results = [];
  const add = (name, ms, budget = true) => results.push({ name, ms, budget });
  const LIST = starting("agent-mail-chat-");
  const ASKS = starting("agent-mail-ask-");
  /** A chat opens on its topics, on its one thread, or on a line saying there is nothing. */
  const CHAT = `${starting("agent-mail-topic-")},${id("agent-mail-log")},${id("agent-mail-none-open")},${id("agent-mail-none-yet")}`;
  const press = (selector) => async () => {
    const row = page.locator(selector).first();
    await row.scrollIntoViewIfNeeded();
    await row.hover();
    await page.waitForTimeout(rest);
    await row.click();
  };
  const ids = (selector) => page.$$eval(selector, (all) => all.map((each) => each.dataset.testid));
  const listed = async (go) => {
    const from = Date.now();
    await go();
    return page.waitForSelector(LIST, { timeout: 60_000 }).then(() => Date.now() - from, () => null);
  };
  /** On a phone each level covers the last, so step back to the list. */
  const back = async () => {
    const key = page.locator(`${id("agent-mail-to-topics")},${id("agent-mail-to-list")}`).first();
    while (phone && (await key.count()) > 0) {
      await key.click();
      await page.waitForTimeout(150);
    }
  };

  await page.goto(`${origin}/console/${workspace}?mail=1`, { waitUntil: "commit" });
  await page.waitForSelector(LIST, { timeout: 60_000 });
  await page.waitForTimeout(4_000);

  if (!phone) {
    // A row's own keys (Answer, Close) carry its name too. An ask made on a page opens that page.
    for (const ask of (await ids(ASKS)).filter((each) => !/-(answer|close|more|pick)$/.test(each)).slice(0, 6)) {
      const opened = await time(page, press(id(ask)), `${id("agent-mail-log")},${id("agent-mail-page")}`);
      add((await page.locator(id("agent-mail-page")).count()) > 0 ? "An ask's page" : "An ask", opened);
      await page.waitForTimeout(400);
    }
  }
  const chats = await ids(LIST);
  // The top ones, and some further down that nothing has asked for yet.
  for (const chat of [...chats.slice(0, 6), ...chats.slice(12, 16)]) {
    add(chats.indexOf(chat) < 6 ? "A top chat" : "A chat further down", await time(page, press(id(chat)), CHAT));
    const topics = await ids(starting("agent-mail-topic-"));
    if (topics.length > 0) {
      await page.waitForTimeout(400);
      add("A thread", await time(page, press(id(topics[0])), id("agent-mail-log")));
    }
    await back();
    await page.waitForTimeout(400);
  }
  add("The same chat again", await time(page, press(id(chats[0])), CHAT));
  await back();
  if (!phone) add("Asks", await time(page, press(id("agent-mail-asks")), ASKS));

  const turn = (label) => () => page.locator(id("agent-mail-view")).getByText(label, { exact: true }).first().click();
  for (const label of ["Team", "Inbox", "Team", "Inbox"]) {
    add(`${label} list`, await time(page, turn(label), LIST));
    await page.waitForTimeout(400);
  }
  add("New message", await time(page, press(id(phone ? "agent-mail-key-new" : "agent-mail-new")), `${starting("agent-mail-to-")}:not(${id("agent-mail-to-tex")}):not(${id("agent-mail-to-list")}):not(${id("agent-mail-to-topics")})`));
  await page.locator(id("agent-mail-find-close")).click();
  await page.locator(id(phone ? "agent-mail-key-search" : "agent-mail-find")).click();
  add("Search, three letters", await time(page, () => page.keyboard.type("the", { delay: 20 }), starting("agent-mail-hit-")));
  await page.locator(id("agent-mail-find-close")).click();
  await page.waitForTimeout(500);
  add("First list after a reload", await listed(() => page.reload({ waitUntil: "commit" })), false);
  return results;
}

/** How long the page takes to show its first chat, by its own clock, in a browser with nothing kept but the sign-in. */
async function firstLoad(open, address) {
  const context = await open();
  try {
    const page = await context.newPage();
    await page.addInitScript((list) => {
      const look = () => (document.querySelector(list) ? (window.__listed = Math.round(performance.now())) : requestAnimationFrame(look));
      look();
    }, starting("agent-mail-chat-"));
    await page.goto(address, { waitUntil: "commit" });
    return await page.waitForFunction(() => window.__listed, null, { timeout: 30_000 }).then((found) => found.jsonValue(), () => null);
  } finally {
    await context.close();
  }
}

async function main(args) {
  const flag = (name, otherwise) => (args.includes(name) ? args[args.indexOf(name) + 1] : otherwise);
  const file = flag("--state", join(tmpdir(), "context-agent-sign-in-state.json"));
  const state = JSON.parse(readFileSync(file, "utf8"));
  const { origin } = sessionOf(state);
  const phone = args.includes("--phone");
  // Playwright is the app's dev dependency; resolve it from there.
  const { chromium } = createRequire(new URL("../../../apps/mobile/package.json", import.meta.url))("@playwright/test");
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  try {
    const open = () => browser.newContext({ storageState: state, hasTouch: phone, viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
    const workspace = flag("--workspace", "lumio");
    const first = [];
    for (let n = 0; n < FIRST_LOADS; n += 1) first.push(await firstLoad(open, `${origin}/console/${workspace}?mail=1`));
    const results = await measure(await (await open()).newPage(), origin, { phone, rest: Number(flag("--rest", 60)), workspace });
    for (const ms of first) results.push({ name: "First load, nothing kept", ms, budget: false });
    const { rows, over } = judge(results);
    for (const row of rows) console.log(`${row.name.padEnd(28)} ${String(row.middle).padStart(6)} ms middle  ${String(row.slowest).padStart(6)} ms slowest  ${row.presses}x${row.budget ? "" : "  not one of the 100"}`);
    if (args.includes("--out")) writeFileSync(flag("--out"), JSON.stringify({ phone, results }, null, 1));
    console.log(over ? `Over budget: 95 of 100 presses take up to ${within(results.filter((each) => each.budget).map((each) => each.ms))} ms, and may take ${BUDGET_MS}.` : `Within budget: 95 of 100 presses show in ${BUDGET_MS} ms.`);
    const slow = slowFirst(first);
    console.log(`First load: ${slow ? "over" : "within"} its own budget of ${FIRST_LOAD_MS} ms (middle ${within(first, 0.5)} ms).`);
    if (over || slow) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    // Playwright's messages can hold the preview's address, which names the account.
    console.error(`mail-speed: ${String(error.message).split("\n")[0].replace(/https?:\/\/\S+/g, "the preview")}`);
    process.exitCode = 1;
  });
}
