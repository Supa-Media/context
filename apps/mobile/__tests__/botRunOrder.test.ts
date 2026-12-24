/**
 * @jest-environment jsdom
 */

/**
 * A BOT'S RUN ORDER IN ITS SETUP (SUPA-359, projects/bot-login-ranking-screen). The list is what the gateway answers,
 * in its order; the main provider never moves; a save sends the backups and the revision that was read; and a bot whose
 * card has no `fallbacks:` line moves to the shared logins by its own button, with the cost said beside it.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let flags: string[] = ["bots.run-order"];
jest.mock("../features/design/clipboard", () => ({ writeClipboard: async () => true }));
const client = { watchQuery: () => ({ localQueryResult: () => flags, onUpdate: () => () => {} }) };
jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => client,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No gateway in a test");
  },
}));

import { act, createElement } from "react";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { BotRunRows } from "../features/console/files/folderPage/areas/BotRunRows";
import { botRunIOOver } from "../features/console/files/folderPage/areas/useBotRunIO";
import { runOrderOf } from "../features/console/files/folderPage/areas/runOrder";
import type { FreshControl } from "../features/console/files/folderPage/areas/WorkspaceRow";
import { CARD, fakeIO, panel, render, status } from "./botRunner/fixtures";
import { one, press } from "./projectPage/fixtures";

afterEach(() => {
  flags = ["bots.run-order"];
});

const RUN: RunSettings = { runsOn: "cloudflare", harness: "claude-code", model: "claude-sonnet-5-5", billing: "subscription", plan: null, dailyLimit: 10, batchMinutes: 10, helperLimit: 2, warmMinutes: 0, system: "runner", onlyMyComputers: false, computer: "any" };
const FRESH = { fresh: "no", freshProblem: null, startFresh: () => {}, undoFresh: () => {} } as unknown as FreshControl;
const NAMES = { claude: "Claude", codex: "Codex", google: "Google" } as const;
type Id = keyof typeof NAMES;
const row = (id: Id, position: number | null, words = "1 shared login") => ({ id, name: NAMES[id], uses: [], words, position });
const gateway = (backups: Id[], more: Record<string, unknown> = {}) => ({
  on: true, mine: true, revision: `r-${backups.join("-")}`, main: row("claude", 1, "2 shared logins"), backups: backups.map((id, i) => row(id, i + 2)),
  available: (["codex", "google"] as const).filter((id) => !backups.includes(id)).map((id) => row(id, null)), drops: [], sharing: true, environment: "bot-dev", sharedLogins: 4, harnessChanges: true, ...more,
});

/** The rows over a gateway that answers `order` and `order-save` with what it is given, and every ask made of it. */
async function rows(answers: { order: unknown | (() => unknown); save?: { status: number; body: unknown } | Promise<{ status: number; body: unknown }>; run?: Partial<RunSettings>; readOnly?: boolean; environments?: string[] }) {
  const asks: Record<string, unknown>[] = [];
  const writes: unknown[] = [];
  const io = botRunIOOver(async (body) => {
    asks.push(body);
    // A browser takes the focus off a button as it goes off or away; jsdom leaves it there.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (body.op === "secrets") return { status: 200, body: { secrets: [] } };
    if (body.op === "order-save") return answers.save ?? { status: 200, body: { on: true, ok: true, dropped: [], order: gateway(body.backups as Id[]) } };
    const said = typeof answers.order === "function" ? (answers.order as (ask: unknown) => unknown)(body) : answers.order;
    return said === null ? null : { status: 200, body: said };
  });
  const page = await render(
    createElement(BotRunRows, {
      slug: "ledger", run: { ...RUN, ...answers.run }, environment: "bot-dev", sealedKey: { saved: false, billing: null, ends: null }, io,
      write: async (changes) => (writes.push(changes), null), onSealed: () => {}, workspace: undefined, fresh: FRESH, readOnly: answers.readOnly === true,
      environments: (answers.environments ?? []).map((name) => ({ name, path: `bots/nora/environments/${name}.md`, network: "full" as const, hosts: [], repos: [] })),
    }),
  );
  const find = (id: string) => page.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = async (id: string) => {
    const at = find(id);
    if (at === null) throw new Error(`no ${id}`);
    await act(async () => at.click());
    await act(() => new Promise((done) => setTimeout(done, 0)));
  };
  /** One key on a control, down (`times` of it, as a held key repeats) and up. True when the page may still act on it, as it scrolls for Space. */
  const key = async (id: string, name: string, times = 1) => {
    const at = find(id)!;
    let left = false;
    await act(async () => {
      for (let i = 0; i < times; i += 1) left = at.dispatchEvent(new KeyboardEvent("keydown", { key: name, repeat: i > 0, bubbles: true, cancelable: true })) || left;
    });
    await act(async () => void (at.isConnected ? at : document).dispatchEvent(new KeyboardEvent("keyup", { key: name, bubbles: true, cancelable: true })));
    await act(() => new Promise((done) => setTimeout(done, 0)));
    return left;
  };
  const list = () => [...page.querySelectorAll('[data-testid="bot-run-order-list"] > *')].map((each) => each.getAttribute("data-testid")!.replace("bot-run-order-", ""));
  return { page, asks, writes, find, press, key, list, text: (id: string) => find(id)?.textContent ?? null, off: (id: string) => find(id)!.getAttribute("aria-disabled") === "true" };
}
const opened = async (answers: Parameters<typeof rows>[0]) => {
  const page = await rows(answers);
  await page.press("bot-run-row-order");
  return page;
};

describe("the row", () => {
  test("shut, it names the providers in the gateway's order; opened, it is an ordered list with the main one fixed", async () => {
    const page = await rows({ order: gateway(["google", "codex"]) });
    expect(page.text("bot-run-value-order")).toBe("Claude, Google, Codex");
    await page.press("bot-run-row-order");
    expect(page.find("bot-run-order-list")!.tagName).toBe("OL");
    expect(page.list()).toEqual(["claude", "google", "codex"]);
    expect(page.text("bot-run-order-claude")).toBe("1ClaudeMain · 2 shared loginsChange the main one in Harness");
    expect(page.find("bot-run-order-claude")!.querySelector('[role="button"], [role="checkbox"]')).toBeNull();
    expect(page.asks).toEqual([{ op: "order", bot: "ledger" }]);
  });

  test("the flag off, an API key, a self-hosted bot: no row, and the gateway is never asked", async () => {
    for (const run of [{ billing: "anthropic-key" as const }, { runsOn: "self-hosted" as const }]) {
      const page = await rows({ order: gateway(["codex"]), run });
      expect([page.find("bot-run-row-order"), page.asks]).toEqual([null, []]);
    }
    flags = [];
    const page = await rows({ order: gateway(["codex"]) });
    expect([page.find("bot-run-row-order"), page.asks]).toEqual([null, []]);
  });

  test("somebody else's bot shows the names and opens nothing", async () => {
    const page = await rows({ order: { on: true, mine: false, names: [{ id: "claude", name: "Claude" }, { id: "codex", name: "Codex" }] }, readOnly: true });
    expect(page.text("bot-run-value-order")).toBe("Claude, Codex");
    await page.press("bot-run-row-order");
    expect(page.find("bot-run-editor-order")).toBeNull();
  });

  test("the bot panel draws it after Harness", async () => {
    const io = Object.assign(fakeIO(status("idle", 1)), { order: async () => ({ error: "Couldn’t load logins. Try again." }) });
    const { container } = (await panel({ run: io, props: { ...CARD, environment: "bot-dev" } })) as unknown as { container: HTMLElement };
    const tab = [...container.querySelectorAll<HTMLElement>('[role="tab"], [role="button"]')].find((each) => each.textContent === "Setup");
    if (tab !== undefined) await act(async () => tab.click());
    const ids = [...container.querySelectorAll("[data-testid^='bot-run-row-']")].map((each) => each.getAttribute("data-testid"));
    expect(ids.slice(0, 3)).toEqual(["bot-run-row-harness", "bot-run-row-order", "bot-run-row-model"]);
  });
});

/*
  One solid button a view (UI guide section 3). Drawn in the whole panel, because Chat is outside this row.
  SABOTAGE (2026-12-25, temporary, reverted): each of the five drawn as a plain primary Button: this fails each time.
*/
describe("one solid button in the bot panel", () => {
  const opens = async (order: () => unknown, save: () => unknown = () => ({ error: "Couldn’t save." })) => {
    const io = Object.assign(fakeIO(status("idle", 1)), { order: async () => order(), saveOrder: async () => save() }) as unknown as ReturnType<typeof fakeIO>;
    const { container } = await panel({ run: io, props: { ...CARD, environment: "bot-dev" }, openChat: () => undefined });
    const fill = (id: string) => getComputedStyle(one(id, container)).backgroundColor;
    const [solid, quiet] = [fill("bot-panel-chat"), fill("bot-panel-pause")];
    expect(solid).not.toBe(quiet);
    await press(one("bot-run-row-order", container));
    /** Chat is quiet, and `id` is the button in its place: off (no fill of its own to compare) or solid. */
    const has = (id: string) => {
      expect([id, fill("bot-panel-chat")]).toEqual([id, quiet]);
      if (one(id, container).getAttribute("aria-disabled") !== "true") expect([id, fill(id)]).toEqual([id, solid]);
    };
    return { container, fill, solid, quiet, has, tap: (id: string) => press(one(id, container)) };
  };
  const read = (backups: Id[], more: Record<string, unknown> = {}) => runOrderOf(gateway(backups, more));

  test("Save, then Try again: Chat is quiet from the row opening until it closes", async () => {
    const at = await opens(() => read(["codex", "google"]));
    at.has("bot-run-order-save");
    await at.tap("bot-run-order-up-google");
    at.has("bot-run-order-save");
    await at.tap("bot-run-order-save");
    expect(one("bot-run-order-save", at.container).textContent).toBe("Try again");
    at.has("bot-run-order-save");
    await at.tap("bot-run-row-order");
    expect(at.fill("bot-panel-chat")).toBe(at.solid);
  });

  test("Reload, on a save refused as out of date", async () => {
    const at = await opens(() => read(["codex", "google"]), () => ({ error: "Changed.", stale: true }));
    await at.tap("bot-run-order-up-google");
    await at.tap("bot-run-order-save");
    at.has("bot-run-order-reload");
  });

  test("Use shared logins, Retry, and Save while the logins load", async () => {
    (await opens(() => read(["codex"], { sharing: false }))).has("bot-run-order-share");
    (await opens(() => ({ error: "Couldn’t load logins. Try again." }))).has("bot-run-order-retry");
    (await opens(() => new Promise(() => {}))).has("bot-run-order-save");
  });

  test("a row opened after it takes the solid button, and gives it back", async () => {
    const at = await opens(() => read(["codex", "google"]));
    await at.tap("bot-run-order-up-google");
    await at.tap("bot-run-row-batch");
    const open = (id: string) => at.container.querySelector(`[data-testid="${id}"]`) !== null;
    // One row of a group is open at a time, so opening the next closes this one or covers it.
    expect([at.fill("bot-panel-chat"), at.fill("bot-run-batch-save"), open("bot-run-order-save") ? at.fill("bot-run-order-save") : at.quiet]).toEqual([at.quiet, at.solid, at.quiet]);
  });
});

describe("ranking", () => {
  test("a save says Saved beside the button and to a screen reader, and the focus stays in the list", async () => {
    const page = await opened({ order: gateway(["codex", "google"]) });
    await page.press("bot-run-order-up-google");
    page.find("bot-run-order-save")!.focus();
    await page.press("bot-run-order-save");
    expect(page.list()).toEqual(["claude", "google", "codex"]);
    expect([page.text("bot-run-order-changed"), page.text("bot-run-order-heard"), page.off("bot-run-order-save")]).toEqual(["Saved", "Saved", true]);
    expect(document.activeElement).toBe(page.find("bot-run-order-use-google"));
    await page.press("bot-run-order-up-codex");
    expect(page.text("bot-run-order-changed")).toBe("Unsaved changes");
  });

  test("a move renumbers, is announced, turns Save on, and leaves the focus on the arrow that still works", async () => {
    const page = await opened({ order: gateway(["codex", "google"]) });
    expect([page.off("bot-run-order-save"), page.text("bot-run-order-changed")]).toEqual([true, "No changes"]);
    expect([page.off("bot-run-order-up-codex"), page.off("bot-run-order-down-google")]).toEqual([true, true]);
    expect(page.find("bot-run-order-up-codex")!.tabIndex).toBe(-1);
    await page.press("bot-run-order-up-google");
    expect(page.list()).toEqual(["claude", "google", "codex"]);
    expect(page.text("bot-run-order-heard")).toBe("Google moved to position 2");
    expect(page.find("bot-run-order-heard")!.getAttribute("aria-live")).toBe("polite");
    expect(document.activeElement).toBe(page.find("bot-run-order-down-google"));
    expect([page.off("bot-run-order-save"), page.text("bot-run-order-changed")]).toEqual([false, "Unsaved changes"]);
    // Back where it was: nothing to save.
    await page.press("bot-run-order-down-google");
    expect(page.off("bot-run-order-save")).toBe(true);
  });

  test("a save sends the backups and the revision it read, and nothing about the main one", async () => {
    const page = await opened({ order: gateway(["codex", "google"]) });
    await page.press("bot-run-order-up-google");
    await page.press("bot-run-order-save");
    expect(page.asks.at(-1)).toEqual({ op: "order-save", bot: "ledger", backups: ["google", "codex"], revision: "r-codex-google" });
    expect([page.text("bot-run-order-changed"), page.text("bot-run-value-order")]).toEqual(["Saved", "Claude, Google, Codex"]);
    expect(page.writes).toEqual([]);
  });

  test("unticking moves a provider to Not used, and with none left it says what that means", async () => {
    const page = await opened({ order: gateway(["codex"], { available: [] }) });
    await page.press("bot-run-order-use-codex");
    expect(page.list()).toEqual(["claude"]);
    expect(page.find("bot-run-order-unused")!.textContent).toContain("Codex");
    expect(page.text("bot-run-order-none")).toBe("No backups. If every Claude login hits its limit, this bot has nothing else to try.");
    expect(document.activeElement).toBe(page.find("bot-run-order-use-codex"));
    await page.press("bot-run-order-save");
    expect(page.asks.at(-1)).toMatchObject({ op: "order-save", backups: [] });
  });
});

describe("the keyboard", () => {
  const ticked = (page: Awaited<ReturnType<typeof opened>>, id: Id) => page.find(`bot-run-order-use-${id}`)!.getAttribute("aria-checked");

  test("Space ticks and unticks a backup once, held or not, without scrolling the page; Enter and a tap still do", async () => {
    const page = await opened({ order: gateway(["codex", "google"]) });
    const box = "bot-run-order-use-codex";
    await act(async () => page.find(box)!.focus());
    expect(await page.key(box, " ")).toBe(false);
    expect([ticked(page, "codex"), page.list()]).toEqual(["false", ["claude", "google"]]);
    expect(document.activeElement).toBe(page.find(box));
    // Held down, the repeats neither tick it back nor scroll.
    expect(await page.key(box, " ", 4)).toBe(false);
    expect([ticked(page, "codex"), page.list()]).toEqual(["true", ["claude", "google", "codex"]]);
    expect(document.activeElement).toBe(page.find(box));
    await page.key(box, "Enter");
    expect(ticked(page, "codex")).toBe("false");
    expect(document.activeElement).toBe(page.find(box));
    await page.press(box);
    expect(ticked(page, "codex")).toBe("true");
  });

  test("while a save is on its way the tick is off: no key or tap changes it", async () => {
    let answer: (said: { status: number; body: unknown }) => void = () => {};
    const page = await opened({ order: gateway(["codex", "google"]), save: new Promise((done) => (answer = done)) });
    await page.press("bot-run-order-up-google");
    await page.press("bot-run-order-save");
    const box = "bot-run-order-use-codex";
    expect([page.off(box), page.find(box)!.tabIndex]).toEqual([true, -1]);
    await page.key(box, " ");
    await page.key(box, "Enter");
    await page.press(box);
    expect([ticked(page, "codex"), page.list()]).toEqual(["true", ["claude", "google", "codex"]]);
    await act(async () => answer({ status: 500, body: {} }));
    expect(page.off(box)).toBe(false);
    await page.key(box, " ");
    expect(ticked(page, "codex")).toBe("false");
  });

  test("the arrows and Save are the browser's own buttons, which it presses with Space without scrolling", async () => {
    const page = await opened({ order: gateway(["codex", "google"]) });
    for (const id of ["bot-run-order-up-google", "bot-run-order-down-codex", "bot-run-order-save"]) expect(page.find(id)!.tagName).toBe("BUTTON");
  });
});

describe("the other states", () => {
  test("no line on the card: today's order, no arrows, the cost, and one button that saves it", async () => {
    const page = await opened({ order: gateway(["codex"], { main: row("claude", 1, "this bot's own sign-in"), sharing: false }) });
    expect(page.text("bot-run-order-claude")).toContain("Main · this bot’s own sign-in");
    expect(page.page.querySelector('[role="checkbox"]')).toBeNull();
    expect([page.find("bot-run-order-up-codex"), page.find("bot-run-order-unused"), page.find("bot-run-order-save")]).toEqual([null, null, null]);
    expect(page.text("bot-run-order-cost")).toBe("If you switch, this bot will use the shared logins first. Its work will count against their plans.");
    await page.press("bot-run-order-share");
    expect(page.asks.at(-1)).toMatchObject({ op: "order-save", backups: ["codex"] });
  });

  test("moving to the shared logins says which backup it takes off, before the button is pressed", async () => {
    const page = await opened({ order: gateway([], { main: row("claude", 1, "this bot's own sign-in"), available: [], drops: [{ id: "codex", name: "Codex" }], sharing: false }) });
    expect(page.text("bot-run-order-drops")).toBe("Saving removes Codex: it has no login in bot-dev.");
    expect(page.find("bot-run-order-share")).not.toBeNull();
  });

  test("only shared logins: no word about Harness, which can't change it yet", async () => {
    const page = await opened({ order: gateway(["codex"], { harnessChanges: false }) });
    expect(page.text("bot-run-order-claude")).toBe("1ClaudeMain · 2 shared logins");
  });

  test("a backup with no login is named before the save that drops it", async () => {
    const page = await opened({ order: gateway(["codex"], { available: [], drops: [{ id: "google", name: "Google" }] }) });
    expect(page.list()).toEqual(["claude", "codex"]);
    expect(page.text("bot-run-order-drops")).toBe("Google has no login in bot-dev, so it is never tried.");
    await page.press("bot-run-order-use-codex");
    expect(page.text("bot-run-order-drops")).toBe("Saving removes Google: it has no login in bot-dev.");
  });

  test("no logins at all: says where to add one, with Save off", async () => {
    const page = await opened({ order: gateway([], { main: row("claude", null, "no login in bot-dev"), available: [], sharedLogins: 0 }) });
    expect(page.find("bot-run-order-list")).toBeNull();
    expect(page.text("bot-run-order-empty")).toBe("No logins in bot-dev yet. Add one in the environment to set a run order.");
    expect([page.off("bot-run-order-save"), page.text("bot-run-value-order")]).toEqual([true, "No logins"]);
    expect(page.page.textContent).not.toContain("Applies on next run");
  });

  test("couldn't load: Retry asks again", async () => {
    let up = false;
    const page = await opened({ order: () => (up ? gateway(["codex"]) : null) });
    expect(page.text("bot-run-order-failed")).toBe("Couldn’t load logins. Try again.");
    await page.press("bot-run-order-retry");
    expect(document.activeElement).toBe(page.find("bot-run-order-retry"));
    up = true;
    await page.press("bot-run-order-retry");
    expect(page.list()).toEqual(["claude", "codex"]);
    expect(document.activeElement).toBe(page.find("bot-run-order-use-codex"));
  });

  test("a save that fails keeps the edits; one refused as stale offers Reload instead of trying again", async () => {
    const failed = await opened({ order: gateway(["codex", "google"]), save: { status: 500, body: {} } });
    await failed.press("bot-run-order-up-google");
    await failed.press("bot-run-order-save");
    expect(failed.text("bot-run-order-problem")).toBe("Couldn’t save. Your changes are still here.");
    expect([failed.list(), failed.text("bot-run-order-save"), failed.off("bot-run-order-save")]).toEqual([["claude", "google", "codex"], "Try again", false]);
    expect(document.activeElement).toBe(failed.find("bot-run-order-save"));

    const stale = await opened({ order: gateway(["codex", "google"]), save: { status: 409, body: { error: "refused", message: "This bot's setup changed since you opened it. Reload to see it now.", stale: true } } });
    await stale.press("bot-run-order-up-google");
    await stale.press("bot-run-order-save");
    expect(stale.find("bot-run-order-save")).toBeNull();
    expect(stale.text("bot-run-order-problem")).toBe("This bot’s setup changed since you opened it. Reload to see it now. Your changes here will be lost.");
    expect(document.activeElement).toBe(stale.find("bot-run-order-reload"));
    await stale.press("bot-run-order-reload");
    expect(stale.list()).toEqual(["claude", "codex", "google"]);
    expect(document.activeElement).toBe(stale.find("bot-run-order-use-codex"));
  });

  test("picking an environment that would lose a backup says which, before it is saved", async () => {
    const page = await rows({
      order: (ask: { environment?: string }) => (ask.environment === "research" ? gateway([], { environment: "research", drops: [{ id: "codex", name: "Codex" }, { id: "google", name: "Google" }] }) : gateway(["codex"])),
      environments: ["bot-dev", "research"],
    });
    await page.press("bot-run-row-environment");
    expect(page.find("bot-run-environment-lost")).toBeNull();
    await page.press("bot-run-environment-research");
    expect(page.text("bot-run-environment-lost")).toBe("Codex has no login in Research, so this bot will stop using it as a backup.");
    expect(page.writes).toEqual([]);
    expect(page.asks.filter((each) => each.op === "order").slice(-2)).toEqual([{ op: "order", bot: "ledger" }, { op: "order", bot: "ledger", environment: "research" }]);
    await page.press("bot-run-environment-save");
    expect(page.writes).toEqual([[["environment", "research"]]]);
  });

  test("a bot on Tex's system: only one whose card is on Cloudflare asks what an environment would lose", async () => {
    flags = ["bots.run-order", "bots.on-tex"];
    for (const [runsOn, asked] of [["computer", 0], ["cloudflare", 2]] as const) {
      const asks: unknown[] = [];
      // The gateway refuses a bot that isn't on Cloudflare (`botOrder/order.js`).
      const order = async (...ask: unknown[]) => (asks.push(ask), runsOn === "cloudflare" ? runOrderOf(gateway(["codex"], { drops: [{ id: "codex", name: "Codex" }] })) : { error: "Run order is only for a bot Context runs." });
      const io = Object.assign(fakeIO(status("idle", 1)), { order, computers: async () => [], work: async () => ({ items: [] }) }) as unknown as ReturnType<typeof fakeIO>;
      const { container } = await panel({ run: io, props: { ...CARD, system: "tex", runs_on: runsOn, environment: "bot-dev" } });
      await press(one("bot-run-row-environment", container));
      await press(one("bot-run-environment--none", container));
      const lost = container.querySelector('[data-testid="bot-run-environment-lost"]')?.textContent ?? null;
      expect([runsOn, asks.length, lost !== null]).toEqual([runsOn, asked, asked > 0]);
      expect(one("bot-run-environment-save", container).getAttribute("aria-disabled")).not.toBe("true");
    }
  });
});
