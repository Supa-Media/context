/**
 * @jest-environment jsdom
 */

/**
 * One bot panel everywhere (Seyi, 2026-12-24: "can we use the same bot panel as the /mail page?"): what the Bots page
 * says of a bot, drawn by the panel Agent Mail opens beside its chat.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { describe, expect, test } from "@jest/globals";
import { act } from "react";
import { botsOf } from "../features/console/files/folderPage/bots/bots";
import type { ListNote } from "../features/console/files/listBlock/model";
import type { MailParty } from "../../../packages/mail/screens/app/data/types";
import { botFiles, filesOf, seatsOf } from "../../../packages/mail/screens/app/live/botFiles";
import { seatOf } from "../../../packages/mail/screens/app/parts/Details";
import type { BotView } from "../../../packages/mail/screens/app/ports";
import type { BotPanelOrg } from "../features/console/files/folderPage/bots/botPanelOrg";
import { CARD, fakeIO, notesWith, page, panel, status } from "./botRunner/fixtures";
import { all, one, press, strip } from "./projectPage/fixtures";

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const seat = (folder: string, properties: Record<string, string>): ListNote => ({ path: `organization/positions/${folder}/about.md`, properties });

describe("the positions a bot holds", () => {
  const bot = botsOf("areas", notesWith(CARD), "@nora")[0]!;

  test("by the card a position names, in the chart's order, each with its files", () => {
    const notes = [
      seat("operations", { title: "Operations lead", pos: "pos-16", holder: "Steve Jobs", actor: "[[bots/steve-jobs/about]]" }),
      seat("product", { title: "Product lead", pos: "pos-3", holder: "Steve Jobs", actor: "[[bots/steve-jobs/about|Steve Jobs]]" }),
      { path: "organization/positions/product/memory.md", properties: {} },
      seat("support", { title: "Support lead", pos: "pos-5", holder: "Muse", actor: "[[bots/muse/about]]" }),
    ];
    const seats = seatsOf(bot, notes);
    expect(seats.map((each) => each.title)).toEqual(["Product lead", "Operations lead"]);
    expect(filesOf(bot, seats, notes).map((group) => [group.of, group.what, group.rows[1]!.path])).toEqual([
      ["Product lead", "the position", "organization/positions/product/memory.md"],
      ["Operations lead", "the position", null],
      ["Steve Jobs", "the bot", null],
    ]);
  });

  test("a position that names another bot's card is never this one's, whatever its holder says", () => {
    expect(seatsOf(bot, [seat("product", { title: "Product lead", holder: "Steve Jobs", actor: "[[bots/wren/steve-jobs/about]]" })])).toEqual([]);
    expect(seatsOf(bot, [seat("product", { title: "Product lead", holder: "Steve Jobs" })])).toHaveLength(1);
  });

  test("Agent Mail shows them too where the chat names no position, and never a position as its own line", () => {
    const party: MailParty = { id: "steve-jobs", name: "Steve Jobs", seat: "", kind: "bot" };
    const notes = [seat("product", { title: "Product lead", pos: "pos-3", holder: "Steve Jobs" }), seat("support", { title: "Support lead", pos: "pos-5", holder: "Muse" })];
    const view = { seat: "Product lead" } as BotView;
    expect(botFiles(party, bot, notes).map((group) => group.of)).toEqual(["Product lead", "Steve Jobs"]);
    expect(botFiles({ ...party, seat: "Support lead" }, bot, notes).map((group) => group.of)).toEqual(["Support lead", "Steve Jobs"]);
    expect(seatOf(party, view)).toBe("Product lead");
    expect(seatOf({ ...party, seat: "Support lead" }, view)).toBe("Support lead");
    expect(seatOf({ ...party, name: "Product lead" }, view)).toBe("");
    expect(seatOf(party, undefined)).toBe("");
  });
});

describe("the panel from the Bots page", () => {
  test("says how it is doing and what it runs on, as Agent Mail does", async () => {
    const { container } = await panel({ run: fakeIO(status("idle", 1)), props: { ...CARD, fallback_model: "claude-haiku-5-5", fallback: "claude" } });
    expect(strip(one("agent-mail-bot-status", container).textContent)).toBe("StatusFree");
    expect(strip(one("agent-mail-bot-model", container).textContent)).toContain("ModelSonnet 5.5");
  });

  test("a bot that is paused says so, and Resume clears it", async () => {
    const { container, writes } = await panel({ run: fakeIO(status("idle", 1)), props: { ...CARD, paused: "true" } });
    expect(strip(one("agent-mail-bot-status", container).textContent)).toBe("StatusPaused");
    expect(all("bot-panel-wake", container)).toHaveLength(0);
    await press(one("bot-panel-pause", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["paused", null]]]]);
  });

  test("its fix under More settings opens the row it is about", async () => {
    const words = "It can't run: it has no model sign-in for its billing, so connect one under Billing in its panel.";
    const container = await page(fakeIO(status("idle", 0, { ok: false, why: "no sign-in", words })));
    await press(one("areas-bot-Steve Jobs", container));
    await settle();
    expect(all("bot-run-editor-billing")).toHaveLength(0);
    await press(one("bot-run-health-fix"));
    await settle();
    expect(all("bot-run-editor-billing")).toHaveLength(1);
  });

  test("someone else's bot never shows the end of its key", async () => {
    const { container } = await panel({ run: fakeIO(status("idle", 1)), me: "@tess" });
    expect(container.textContent).not.toContain("x7Qa");
    expect(strip(one("bot-panel-hint", container).textContent)).toBe("Only @nora changes its setup.");
  });

  test("someone else's bot says its day and what is wrong, with nothing to change", async () => {
    const words = "It can't run: it has no model sign-in for its billing, so connect one under Billing in its panel.";
    const { container } = await panel({ run: fakeIO(status("idle", 4, { ok: false, why: "no sign-in", words })), me: "@tess" });
    expect(strip(one("bot-spend-amount", container).textContent)).toBe("$4");
    expect(strip(one("bot-spend-limit", container).textContent)).toContain("$10");
    expect(strip(one("bot-run-health-reason", container).textContent)).toBe("Needs @nora: No model sign-in");
    for (const gone of ["bot-spend-raise", "bot-spend-limit-edit", "bot-run-health-fix", "bot-panel-wake", "bot-panel-pause", "bot-run-row-keys"]) expect(all(gone, container)).toHaveLength(0);
  });

  test("a day that couldn't be read is said, never $0 or turned off", async () => {
    const answer = status("idle", 0);
    if (!answer.on) throw new Error("on");
    const { container } = await panel({ run: fakeIO({ ...answer, run: { ...answer.run, state: "off", unread: true } }), me: "@tess" });
    expect(strip(one("bot-spend-unread", container).textContent)).toBe("Can’t read today’s spend right now");
    expect(container.textContent).toContain("No answer from the runner");
    expect(container.textContent).not.toMatch(/\$0 ?of|Turned off|Online/);
    expect(strip(one("bot-spend-limit", container).textContent)).toContain("$10");
  });

  test("on its own page the page's title is its name; in the office the panel says it, and closes", async () => {
    const own = await page(fakeIO(status("idle", 1)), { only: "bots/steve-jobs" });
    expect(all("bot-panel-close", own)).toHaveLength(0);
    expect(strip(one("bot-panel", own).textContent)).not.toMatch(/^Steve Jobs/);
    const org: BotPanelOrg = { seats: null, mailSeats: [], mailSeat: async () => ({ error: "" }) };
    const office = await page(fakeIO(status("idle", 1)), { only: "bots/steve-jobs", org });
    expect(all("bot-panel-close", office)).toHaveLength(1);
    expect(strip(one("bot-panel", office).textContent)).toMatch(/^Steve Jobs/);
  });
});
