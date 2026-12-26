/**
 * @jest-environment jsdom
 */

/**
 * SUPA-367: the bots list under `bots.on-tex`. Tex is first, the reader's bots follow with where each one runs, and a
 * bot Context doesn't run says "Runs elsewhere". With the flag off nothing here is drawn and every row is today's.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { createElement, type ReactNode } from "react";
import { FrameContext, useFrame } from "../features/app/appFrame/context";
import { chooseAsideTab, forgetAsideChoice } from "../features/console/aside/asideChoice";
import { botPlaceWords } from "../features/console/files/folderPage/areas/botPlace";
import { addBotAsked, askToAddBot } from "../features/console/files/folderPage/areas/addBotMemory";
import { BotsPage, type BotsPageProps } from "../features/console/files/folderPage/areas/BotsPage";
import { forgetWentToTex } from "../features/console/files/folderPage/areas/TexFirst";
import type { ListNote } from "../features/console/files/listBlock/model";
import { CARD, fakeIO, render, status } from "./botRunner/fixtures";
import { all, one, press, strip } from "./projectPage/fixtures";

const mockOpened: string[] = [];
jest.mock("../features/console/aside/openPanelApp", () => {
  const open = (tab: string) => void mockOpened.push(tab);
  return { useOpenPanelApp: () => open };
});

beforeEach(() => {
  mockOpened.length = 0;
  forgetWentToTex();
  forgetAsideChoice();
});

const card = (slug: string, name: string, whose: string, props: Record<string, string>): ListNote => ({
  path: `bots/${slug}/about.md`,
  properties: { holder: name, kind: "agent", bot: "claude", belongs_to: whose, ...props },
});
const NOTES: ListNote[] = [
  { path: "areas/about.md", properties: { agents: [] } },
  card("steve-jobs", "Steve Jobs", "@nora", CARD),
  card("ledger", "Ledger", "@nora", { reach: "webhook", bot: "grok" }),
  card("socials", "Socials", "@lin", { reach: "mail" }),
];

/** The console on a computer, with its right panel open or shut. */
function OnComputer({ open, children }: { open: boolean; children?: ReactNode }) {
  const frame = useFrame();
  return createElement(FrameContext.Provider, { value: { ...frame, density: "wide", state: { ...frame.state, asideOpen: open, asideFolded: false } } }, children);
}

async function list(options: Partial<BotsPageProps> = {}, panel?: "open" | "shut") {
  const props: BotsPageProps = {
    root: "areas",
    notes: NOTES,
    compact: true,
    canEdit: true,
    me: "@nora",
    faceOf: () => ({ kind: "person", name: "Nora" }),
    label: (owner) => owner,
    chooseMany: async () => null,
    open: () => undefined,
    run: fakeIO(status("idle", 0)),
    addBot: async () => null,
    complete: true,
    ...options,
  };
  const page = createElement(BotsPage, props);
  return render(panel === undefined ? page : createElement(OnComputer, { open: panel === "open" }, page));
}

const words = (container: HTMLElement) => strip(container.textContent);

describe("where a bot runs", () => {
  test("a bot Context doesn't run says it runs elsewhere, however it is reached", () => {
    expect(botPlaceWords({ reach: "webhook" }, true)).toBe("Runs elsewhere");
    expect(botPlaceWords({ reach: "mail" }, true)).toBe("Runs elsewhere");
    expect(botPlaceWords({ runs_on: "self-hosted", harness: "claude-code" }, true)).toBe("Runs elsewhere");
    expect(botPlaceWords(undefined, true)).toBe("Runs elsewhere");
  });

  test("a cloud bot, a computer's and our models' each say so", () => {
    expect(botPlaceWords({ runs_on: "cloudflare", harness: "claude-code" }, true)).toBe("On Context cloud");
    expect(botPlaceWords({ runs_on: "computer", harness: "codex", computer: "mac-1" }, true)).toBe("On your computer");
    expect(botPlaceWords({ runs_on: "computer", harness: "codex", computer: "any" }, true)).toBe("On any of your computers");
    expect(botPlaceWords({ system: "tex", harness: "pi" }, true)).toBe("On Tex's models");
  });

  test("someone else's computer is never called yours, and a line naming none claims none", () => {
    expect(botPlaceWords({ runs_on: "computer", harness: "codex", computer: "mac-1" }, false)).toBe("On its owner's computer");
    expect(botPlaceWords({ runs_on: "computer", harness: "codex", computer: "Lin's Mac!" }, true)).toBe("No computer chosen");
  });

  test("a card still on the runner is not said to answer on Tex's models", () => {
    expect(botPlaceWords({ harness: "pi", runs_on: "cloudflare" }, true)).toBe("On Context cloud");
  });
});

describe("the bots list", () => {
  test("flag off: no Tex, no places, and today's heading", async () => {
    const container = await list();
    expect(all("bots-tex", container)).toHaveLength(0);
    expect(words(container)).toContain("Yours · @nora");
    expect(words(container)).not.toContain("Runs elsewhere");
    expect(words(container)).not.toContain("On Context cloud");
    expect(mockOpened).toEqual([]);
  });

  test("flag off: an empty list stays put", async () => {
    await list({ notes: NOTES.slice(0, 1) });
    expect(mockOpened).toEqual([]);
  });

  test("Tex is first, then your bots with where each runs and Add a bot, then other people's", async () => {
    const container = await list({ onTex: { tex: true } });
    const said = words(container);
    const order = ["Your assistant", "Your bots", "Add a bot", "@lin's"].map((each) => said.indexOf(each));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(strip(one("areas-bot-place-Steve Jobs", container).textContent)).toBe("On Context cloud");
    expect(strip(one("areas-bot-place-Ledger", container).textContent)).toBe("Runs elsewhere");
    expect(one("areas-bot-Ledger", container).getAttribute("aria-label")).toContain("Runs elsewhere");
    expect(all("bots-add", container)).toHaveLength(1);
  });

  test("Tex's row opens Tex, and only when it is pressed", async () => {
    const container = await list({ onTex: { tex: true } });
    expect(mockOpened).toEqual([]);
    await press(one("bots-tex", container));
    expect(mockOpened).toEqual(["tex"]);
  });

  test("Tex's row is the open one only while the right panel shows Tex", async () => {
    const current = (container: HTMLElement) => one("bots-tex", container).getAttribute("aria-current");
    expect(current(await list({ onTex: { tex: true } }, "open"))).toBeNull();
    chooseAsideTab("tex");
    expect(current(await list({ onTex: { tex: true } }, "open"))).toBe("true");
    expect(current(await list({ onTex: { tex: true } }, "shut"))).toBeNull();
  });

  test("what needs its person still comes before where a bot runs", async () => {
    const container = await list({ onTex: { tex: true }, run: fakeIO(status("idle", 0, { ok: false, why: "no sign-in", words: "It can't run." })) });
    expect(all("areas-bot-needs-Steve Jobs", container)).toHaveLength(1);
    expect(all("areas-bot-place-Steve Jobs", container)).toHaveLength(0);
  });

  test("only a bot that runs elsewhere can be missing its webhook", async () => {
    const mac = card("trip", "Trip", "@nora", { system: "tex", harness: "codex", runs_on: "computer", computer: "any" });
    const container = await list({ onTex: { tex: true }, notes: [...NOTES, mac] });
    expect(strip(one("areas-bot-place-Trip", container).textContent)).toBe("On any of your computers");
    expect(all("areas-bot-health-Trip", container)).toHaveLength(0);
    expect(strip(one("areas-bot-health-Ledger", container).textContent)).toBe("Not set up");
  });

  test("a reader with no Tex gets the places and no Tex row", async () => {
    const container = await list({ onTex: { tex: false }, notes: NOTES });
    expect(all("bots-tex", container)).toHaveLength(0);
    expect(all("areas-bot-place-Ledger", container)).toHaveLength(1);
  });

  test("an owner's own folder lists their bots without Tex", async () => {
    const notes = [NOTES[0]!, { ...NOTES[3]!, path: "bots/lin/socials/about.md" }];
    const container = await list({ onTex: { tex: true }, notes, only: "bots/lin" });
    expect(all("areas-bot-Socials", container)).toHaveLength(1);
    expect(all("bots-tex", container)).toHaveLength(0);
    expect(words(container)).not.toContain("Your bots");
  });
});

describe("someone with only Tex", () => {
  const none = { onTex: { tex: true }, notes: NOTES.slice(0, 1) };

  test("goes straight to the chat once, so Back finds the list with Add a bot", async () => {
    await list(none);
    expect(mockOpened).toEqual(["tex"]);
    const again = await list(none);
    expect(mockOpened).toEqual(["tex"]);
    expect(all("bots-add", again)).toHaveLength(1);
  });

  test("sent from Agent Mail to add a bot, the page opens on that, once, and not on Tex", async () => {
    askToAddBot("ws-other");
    await list({ ...none, workspaceId: "ws-elsewhere" });
    expect(mockOpened).toEqual(["tex"]);
    mockOpened.length = 0;
    askToAddBot("ws-1");
    const container = await list({ ...none, workspaceId: "ws-1" });
    expect(mockOpened).toEqual([]);
    expect(one("bots-add", container).getAttribute("aria-current")).toBe("true");
    expect(addBotAsked("ws-1")).toBe(false);
  });

  test("a list still being read sends nobody away", async () => {
    await list({ ...none, complete: false });
    expect(mockOpened).toEqual([]);
  });

  test("a colleague's bot is a list worth showing", async () => {
    await list({ onTex: { tex: true }, notes: [NOTES[0]!, NOTES[3]!] });
    expect(mockOpened).toEqual([]);
  });
});
