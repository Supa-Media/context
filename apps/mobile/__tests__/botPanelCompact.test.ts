/**
 * @jest-environment jsdom
 */

/**
 * THE COMPACT BOT PANEL (projects/bot-runner panel mock v3, approved by Dev 2026-12-12).
 *
 * Under its name the panel says what the bot is and how Context reaches it, never "Cloudflare" as a type (Dev,
 * 2026-12-12: "cloudflare is not really a bot type, its just a way we host Context Managed bots, but inside it could be
 * any harness"); then one status line, which while the runner has not answered says it is checking rather than drawing
 * the old setup first; then three tabs, Activity, Mail and Setup.
 */

import { describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../features/design/clipboard", () => ({ writeClipboard: async () => true }));
jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No gateway in a test");
  },
}));
import { botKindLine } from "../features/console/files/folderPage/areas/botKindLine";
import { shortWhy } from "../features/console/files/folderPage/areas/BotPanelStatus";
import type { BotHealth } from "../features/console/files/folderPage/areas/botHealth";
import { BOT_APPS } from "@context/shared/src/botApps.cjs";
import { CARD, fakeIO, panel, render, status } from "./botRunner/fixtures";
import { act, createElement } from "react";
import { SetupRow } from "../features/console/files/folderPage/areas/SetupRow";
import { all, one, strip } from "./projectPage/fixtures";

describe("what the bot is, under its name", () => {
  const line = (bot: string, extra: Partial<Parameters<typeof botKindLine>[0]> = {}) => botKindLine({ bot, reach: null, managed: null, whose: null, ...extra });

  test("a bot in its own app reads its app and how Context reaches it", () => {
    expect(line("grok")).toBe("Grok · woken by its webhook");
    expect(line("poke")).toBe("Poke · mail arrives in its chat");
    expect(line("muse")).toBe("Muse · checks in every 15 min");
    expect(line("instinct", { checksEvery: 30 })).toBe("Instinct · checks in every 30 min");
    expect(line("hermes")).toBe("Hermes · checks in when a routine runs");
    expect(line("antigravity")).toBe("Antigravity · checks in on a schedule");
    // A saved webhook reaches it whatever its app's default.
    expect(line("muse", { hooked: true })).toBe("Muse · woken by its webhook");
    // A type of the card's own stays as written, starting upper case.
    expect(line("Codex thread", { reach: "mail" })).toBe("Codex thread · checks in every 15 min");
    expect(line("claude", { hooked: true })).toBe("Claude · woken by its webhook");
  });

  test("a bot Context runs reads Context managed and its harness, never Cloudflare; someone else's says whose", () => {
    expect(line("grok", { managed: "Claude Code" })).toBe("Context managed · Claude Code");
    expect(line("grok", { managed: "Claude Code", whose: "@wren" })).toBe("Context managed · Claude Code · @wren’s");
    expect(line("muse", { whose: "@wren" })).toBe("Muse · checks in every 15 min · @wren’s");
  });

  test("Claude Projects are no longer offered as an app (Dev, 2026-12-12)", () => {
    expect(Object.keys(BOT_APPS)).not.toContain("claude");
    expect(Object.values(BOT_APPS).map((app) => app.label)).not.toContain("Claude Project");
  });
});

describe("the status line's reason", () => {
  const health = (state: BotHealth["state"], word: string, why: string): BotHealth => ({ state, word, why, tone: "ok", routines: null, bad: false, via: "webhook" });

  test("a webhook that took its last call says when, without its status code", () => {
    // Today at 2:04 PM local, so the label stays a bare time on any day the suite runs.
    const today204 = new Date();
    today204.setHours(14, 4, 0, 0);
    const why = shortWhy(health("reachable", "Reachable", "Webhook took the last call (200) · today 1:56 pm. No routines this week."), today204.getTime());
    expect(why).toMatch(/^its webhook took a call at \d{1,2}:04\s?PM$/);
    expect(why).not.toContain("200");
  });

  test("any other reason reads on from its word, lower case, without saying the word twice", () => {
    expect(shortWhy(health("checking", "Online", "Last check 4 min ago"), null)).toBe("last check 4 min ago");
    expect(shortWhy(health("paused", "Paused", "Paused. It isn't expected to check in."), null)).toBe("it isn't expected to check in");
  });
});

describe("the panel", () => {
  test("a Context managed bot says so under its name, with its spend above three tabs", async () => {
    const { container } = await panel({ run: fakeIO(status("idle", 1)) });
    expect(strip(one("bot-panel-kind", container).textContent)).toBe("Context managed · Claude Code");
    expect(strip(one("bot-panel", container).textContent)).not.toContain("Cloudflare ·");
    expect(all("bot-spend", container)).toHaveLength(1);
    expect(["activity", "mail", "setup"].map((tab) => all(`bot-panel-tab-${tab}`, container).length)).toEqual([1, 1, 1]);
    expect(strip(one("bot-panel-whose", container).textContent)).toBe("Changes apply on its next run.");
  });

  test("the panel fills the column it is in, up to its width, so a phone's Setup values are never cut at the screen edge (A-B4)", async () => {
    // On a 390 phone the page column is 308 wide but the in-place width came from the screen (358), and the page cannot
    // scroll sideways, so every value lost its end ("$1" for $10). Option A (Sayo, 2026-12-13): one line, value ellipsized.
    const { container } = await panel({ run: fakeIO(status("idle", 1)) });
    const style = (one("bot-panel", container) as HTMLElement).style;
    expect(style.width).toBe("100%");
    expect(style.maxWidth).toBe("360px");
  });

  test("on a phone a Setup row is 44px tall for touch and keeps its value on one line; desktop keeps 32px rows (A-B4)", async () => {
    const row = async (width: number) => {
      // react-native-web reads the window width from the document element on resize.
      Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
      act(() => void window.dispatchEvent(new Event("resize")));
      const container = await render(createElement(SetupRow, { label: "Daily limit", value: "$10", testID: "row" }));
      return one("row", container) as HTMLElement;
    };
    try {
      const phone = await row(390);
      expect(getComputedStyle(phone).minHeight).toBe("44px");
      expect(strip(phone.textContent)).toBe("Daily limit$10");
      expect(getComputedStyle(await row(1440)).minHeight).toBe("32px");
    } finally {
      delete (document.documentElement as unknown as { clientWidth?: number }).clientWidth;
      act(() => void window.dispatchEvent(new Event("resize")));
    }
  });

  test("a card that says Context managed is drawn so even when the runner can't be read, never as its old webhook (Dev, 2026-12-13: Urkel)", async () => {
    const io = { ...fakeIO(status("idle", 0)), status: async () => null };
    const { container } = await panel({ run: io, props: { ...CARD, reach: "webhook" } });
    expect(strip(one("bot-panel-kind", container).textContent)).toBe("Context managed · Claude Code");
    expect(strip(one("bot-panel-status", container).textContent)).toBe("No answer from the runner. New mail still starts a run.");
    expect(all("bot-setup-reach", container)).toHaveLength(0);
    expect(all("bot-setup-hook", container)).toHaveLength(0);
    expect(all("bot-setup-steps", container)).toHaveLength(0);
  });

  test("a runner read that failed names why in the status line (Seyi, 2026-12-13: the settings looked gone)", async () => {
    const io = { ...fakeIO(status("idle", 0)), status: async () => ({ on: false as const, failed: "HTTP 401" }) };
    const { container } = await panel({ run: io });
    expect(strip(one("bot-panel-status", container).textContent)).toBe("No answer from the runner (HTTP 401). New mail still starts a run.");
  });

  test("a bot in its own app has one row each for how it is reached, its webhook and its prompt; Poke, whose chat is its webhook, has none", async () => {
    const self = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, bot: "grok", runs_on: "self-hosted" } });
    expect(strip(one("bot-setup-reach", self.container).textContent)).toBe("Reached byWebhook");
    expect(strip(one("bot-setup-copy", self.container).textContent)).toBe("Setup promptCopy");
    const poke = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, bot: "poke", runs_on: "self-hosted" } });
    expect(all("bot-setup-reach", poke.container)).toHaveLength(0);
    expect(all("bot-setup-copy", poke.container)).toHaveLength(0);
  });

  test("while the runner has not answered it says it is checking, and draws no setup", async () => {
    const io = { ...fakeIO(status("idle", 0)), status: () => new Promise<never>(() => undefined) };
    const { container } = await panel({ run: io });
    expect(strip(one("bot-panel-loading", container).textContent)).toBe("Checking on Steve Jobs…");
    expect(all("bot-run-rows", container)).toHaveLength(0);
    expect(all("bot-spend", container)).toHaveLength(0);
  });
});
