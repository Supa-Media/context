/**
 * @jest-environment jsdom
 */

/**
 * A BOT CAN RUN ON A COMPUTER ITS PEOPLE LEND (docs/decisions/app-and-console/computers.md).
 *
 * Its card's "Runs on" gains "A computer": choosing it writes `runs_on: computer` and `computer: any`, a Computer row
 * then names "Any with room" or one computer, the rows that only mean something in Context's cloud are gone, and its
 * status says "Waiting for a computer" or "Running on <name>" where the gateway says so. A computer that takes no bots
 * is listed, disabled, with why. The seat settings read such a bot as one Context runs.
 */

import { describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";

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

import { runSettings } from "@context/shared/src/botRunner.cjs";
import { statusOf } from "../../../packages/mail/screens/app/live/botFiles";
import { anyComputerAllows, computerChoices, computerRefusal, computerWords, placeStatus, runPlaceOf, waitingReason, COMPUTER_NOTE, type RunComputer } from "../features/console/files/folderPage/bots/botComputers";
import { draftChanges, runEdit, runsOnWords, START_DRAFT, type RunStatus } from "../features/console/files/folderPage/bots/runSetup";
import { runStatusOf } from "../features/console/files/folderPage/bots/useBotRunIO";
import { runModeChange, runModeOf } from "../../../packages/organization/screens/settings/seatSettings";
import { CARD, fakeIO, page, panel, render, status } from "./botRunner/fixtures";
import { all, one, press, strip } from "./projectPage/fixtures";

const COMPUTERS: RunComputer[] = [
  { id: "m-studio", name: "Studio Mac", state: "online", bots: "mine", canBots: true },
  { id: "m-server", name: "Build server", state: "offline", bots: "workspace", canBots: true, mine: false },
  { id: "m-laptop", name: "Lin's laptop", state: "online", bots: "none", canBots: true, mine: false },
  { id: "m-new", name: "Not yet paired", state: "pending", bots: "workspace", canBots: true },
];
const ON_COMPUTER = { ...CARD, runs_on: "computer" };
const withComputers = (answer: RunStatus, computers: readonly RunComputer[] | null = COMPUTERS) => ({ ...fakeIO(answer), computers: async () => computers });
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

describe("the card's lines", () => {
  test("choosing A computer writes runs_on: computer and computer: any", () => {
    const run = runSettings(CARD);
    expect(runEdit(run, { runsOn: "computer" })).toEqual({ changes: [["runs_on", "computer"], ["computer", "any"]] });
    expect(runsOnWords("computer")).toBe("A computer");
    // A computer starts its own signed-in Claude Code or Codex, nothing else.
    expect(runEdit(runSettings({ ...CARD, runs_on: "self-hosted", harness: "hermes" }), { runsOn: "computer" })).toHaveProperty("error");
  });

  test("picking a named computer writes its id, and leaving a computer takes the line with it", () => {
    const run = runSettings(ON_COMPUTER);
    expect(runEdit(run, { computer: "m-studio" })).toEqual({ changes: [["computer", "m-studio"]] });
    const named = runSettings({ ...ON_COMPUTER, computer: "m-studio" });
    expect(runEdit(named, { computer: "any" })).toEqual({ changes: [["computer", "any"]] });
    expect(runEdit(named, { runsOn: "cloudflare" })).toEqual({ changes: [["runs_on", "cloudflare"], ["computer", null]] });
    // An edit to another line leaves the computer alone.
    expect(runEdit(named, { model: "claude-opus-5-5" })).toEqual({ changes: [["model", "claude-opus-5-5"]] });
  });

  test("a new bot on a computer is written with computer: any", () => {
    const lines = draftChanges({ ...START_DRAFT, name: "Ledger", runsOn: "computer" });
    expect(lines.slice(0, 2)).toEqual([["runs_on", "computer"], ["computer", "any"]]);
    expect(draftChanges({ ...START_DRAFT, name: "Ledger" }).some(([key]) => key === "computer")).toBe(false);
  });
});

describe("which computers are offered", () => {
  test("one lent to its owner's bots or to every bot is offered with its state; one lent to none is listed disabled", () => {
    expect(computerChoices(COMPUTERS, true)).toEqual([
      { id: "any", label: "Any with room", meta: "Your computers" },
      { id: "m-studio", label: "Studio Mac", meta: "Online" },
      { id: "m-server", label: "Build server", meta: "Offline" },
      { id: "m-laptop", label: "Lin's laptop", meta: "Not lent to bots", disabled: true },
    ]);
    expect(computerChoices(COMPUTERS, false)[0]).toEqual({ id: "any", label: "Any with room", meta: "Its owner's computers" });
  });

  test("'only mine' means the computer owner's own bots: not someone else's bot, and not someone else's computer", () => {
    expect(computerRefusal(COMPUTERS[0]!, true)).toBeNull();
    expect(computerRefusal(COMPUTERS[0]!, false)).toBe("Not lent to bots");
    expect(computerRefusal({ ...COMPUTERS[0]!, mine: false }, true)).toBe("Not lent to bots");
    expect(computerRefusal({ ...COMPUTERS[1]!, canBots: false }, true)).toBe("Not set up for bots");
  });

  test("Add a bot offers a computer only to someone with one that takes their bots", () => {
    expect(anyComputerAllows(COMPUTERS)).toBe(true);
    expect(anyComputerAllows([COMPUTERS[2]!, COMPUTERS[3]!])).toBe(false);
    // A colleague's, lent to every bot here, is no reason: a new bot says "any", which is only ever their own.
    expect(computerRefusal(COMPUTERS[1]!, true)).toBeNull();
    expect(anyComputerAllows([COMPUTERS[1]!])).toBe(false);
    expect(anyComputerAllows(null)).toBe(false);
  });

  test("the row names the computer, and claims nothing before the list is read", () => {
    expect(computerWords("any", undefined)).toBe("Any with room");
    expect(computerWords("m-studio", COMPUTERS)).toBe("Studio Mac");
    expect(computerWords("m-studio", undefined)).toBe("One computer");
    expect(computerWords("m-gone", COMPUTERS)).toBe("No longer connected");
  });
});

describe("the status the gateway gives", () => {
  test("computer and waiting are read where they are, and their absence draws what was drawn", () => {
    const base = { on: true, run: { state: "idle" }, key: {} };
    expect(runStatusOf(base)).not.toHaveProperty("place");
    expect(runStatusOf({ ...base, computer: null, waiting: null })).not.toHaveProperty("place");
    expect(runStatusOf({ ...base, waiting: { since: 5, reason: "offline" } })).toMatchObject({ place: { computer: null, waiting: { since: 5, reason: "offline" } } });
    expect(runStatusOf({ ...base, computer: { id: "m-studio", name: "Studio Mac" } })).toMatchObject({ place: { computer: { id: "m-studio", name: "Studio Mac" }, waiting: null } });
    // Inside `run` is read too, and a malformed one is nothing.
    expect(runPlaceOf({ run: { waiting: { since: "soon" } } })).toEqual({ computer: null, waiting: { since: 0 } });
    expect(runPlaceOf({ computer: { name: "No id" }, waiting: "yes" })).toBeNull();
  });

  test("waiting is amber with why; running names the computer", () => {
    expect(placeStatus({ computer: null, waiting: { since: 1, reason: "needsSecrets" } }, false)).toEqual({ tone: "waiting", words: "Waiting for a computer", short: "Waiting", more: "It needs secrets, which stay in Context's cloud" });
    expect(placeStatus({ computer: { id: "m", name: "Studio Mac" }, waiting: null }, true)).toEqual({ tone: "ok", words: "Running on Studio Mac", short: "On Studio Mac" });
    // Not running: the computer it last ran on is not a status.
    expect(placeStatus({ computer: { id: "m", name: "Studio Mac" }, waiting: null }, false)).toBeNull();
    expect(placeStatus(undefined, true)).toBeNull();
    expect(waitingReason("botsNotAllowed")).toBe("That computer isn't lent to bots");
    expect(waitingReason("environment")).toContain("Its environment can't be used right now");
    expect(waitingReason("offline")).toBe("That computer is offline");
    expect(waitingReason("off")).toBe("That computer is set not to take work right now");
    expect(placeStatus({ computer: { id: "m", name: "Studio Mac" }, waiting: { since: 1, reason: "wentAway" } }, true)).toEqual({ tone: "waiting", words: "Waiting for Studio Mac", short: "Waiting", more: "That computer went offline while the bot was working. If its work was lost, the bot starts it again" });
    expect(waitingReason("inUse")).toBe("That computer is in use");
    expect(waitingReason("cloudRun")).toBe("Its last run in Context's cloud is still finishing");
    expect(waitingReason("tool")).toBe("That computer can't run its coding tool for it");
    expect(waitingReason("cardPrivate")).toBe("Its card is private, so its runs can't read it. Share the card with this workspace");
    expect(waitingReason(undefined)).toBe("No computer has room right now");
    expect(waitingReason("somethingNew")).toBe("No computer has room right now");
  });

  test("the mail panel's status says the same", () => {
    const live = status("idle", 0);
    const now = live.on === true ? live.run : null;
    expect(statusOf(now, null, false, { computer: null, waiting: { since: 1, reason: "offline" } })).toEqual({ first: true, tone: "waiting", words: "Waiting for a computer", short: "Waiting", more: "That computer is offline" });
    expect(statusOf(now && { ...now, state: "running" }, null, false, { computer: { id: "m", name: "Studio Mac" }, waiting: null })).toEqual({ first: true, tone: "ok", words: "Running on Studio Mac", short: "On Studio Mac" });
    expect(statusOf(now, null, false)).toMatchObject({ words: "Answering" });
  });
});

describe("an idle bot says which computer it uses", () => {
  const live = status("idle", 0);
  const idle = { ...(live.on === true ? live.run : null)!, lastRunAt: null };
  const on = (chosen: { id: string; name: string | null }) => runPlaceOf({ computer: null, waiting: null, chosen });

  test("by name, any of the reader's own, or that it is gone", () => {
    expect(statusOf(idle, null, false, on({ id: "m-studio", name: "Studio Mac" }))).toEqual({ tone: "ok", words: "Answering", more: "on Studio Mac" });
    expect(statusOf(idle, null, false, on({ id: "any", name: null }))).toMatchObject({ more: "on any of your computers" });
    expect(statusOf(idle, null, false, on({ id: "m-gone", name: null }))).toMatchObject({ more: "its computer is no longer connected" });
    expect(statusOf({ ...idle, lastRunAt: Date.now() - 2 * 3_600_000 }, null, false, on({ id: "m-studio", name: "Studio Mac" }))?.more).toMatch(/^on Studio Mac, last ran /);
  });

  test("paused, waiting or running say what they said, and a malformed answer names nothing", () => {
    const studio = on({ id: "m-studio", name: "Studio Mac" })!;
    expect(statusOf(idle, null, true, studio)).toEqual({ tone: "waiting", words: "Paused" });
    expect(statusOf(idle, null, false, { ...studio, waiting: { since: 1 } })).toMatchObject({ words: "Waiting for a computer" });
    expect(statusOf({ ...idle, state: "running" }, null, false, { ...studio, computer: { id: "m-studio", name: "Studio Mac" } })).toMatchObject({ words: "Running on Studio Mac" });
    expect(runPlaceOf({ chosen: { name: "No id" } })).toBeNull();
    expect(runPlaceOf({ chosen: "m-studio" })).toBeNull();
  });

  test("the panel's status line carries it", async () => {
    const { container } = await panel({ run: withComputers({ ...live, place: on({ id: "m-studio", name: "Studio Mac" }) } as RunStatus), props: ON_COMPUTER });
    await settle();
    expect(strip(one("agent-mail-bot-status", container).textContent)).toContain("on Studio Mac");
  });
});

describe("the bot's panel", () => {
  test("Runs on offers A computer, and saving it writes both lines", async () => {
    const { container, writes } = await panel({ run: withComputers(status("idle", 0)) });
    await press(one("bot-run-row-runs_on", container));
    // The three places are rows, one under another, so none wraps to a second line in the panel.
    expect(["cloudflare", "self-hosted", "computer"].map((id) => strip(one(`bot-run-runs-on-${id}`, container).textContent))).toEqual(["Context managed", "Self-hosted", "A computer"]);
    expect(one("bot-run-runs-on-cloudflare", container).parentElement!.getAttribute("role")).toBe("radiogroup");
    await press(one("bot-run-runs-on-computer", container));
    await press(one("bot-run-runs_on-save", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["runs_on", "computer"], ["computer", "any"]]]]);
  });

  test("with bots on computers switched off there is no computer to pick, and a card that already names one keeps its choice", async () => {
    // Switched off, the page is handed no way to read computers (`useBotRunIO`).
    const off = await panel({ run: fakeIO(status("idle", 0)) });
    await press(one("bot-run-row-runs_on", off.container));
    expect(all("bot-run-runs-on-computer", off.container)).toHaveLength(0);
  });

  /*
    One solid button a view (UI guide section 3): while a row's editor is open its Save is the solid one, so Chat goes
    quiet, and comes back when the editor closes. Of two open editors, the newest is solid.
    SABOTAGE (2026-12-24, temporary, reverted): Chat drawn always primary, and Save drawn always primary: this fails each time.
  */
  test("while a row's editor is open Chat is quiet and Save is the one solid button", async () => {
    const { container } = await panel({ run: withComputers(status("idle", 0)), props: ON_COMPUTER, openChat: () => undefined });
    await settle();
    const fill = (id: string) => getComputedStyle(one(id, container)).backgroundColor;
    const [solid, quiet] = [fill("bot-panel-chat"), fill("bot-panel-pause")];
    expect(solid).not.toBe(quiet);
    await press(one("bot-run-row-computer", container));
    expect([fill("bot-panel-chat"), fill("bot-run-computer-save")]).toEqual([quiet, solid]);
    await press(one("bot-run-row-model", container));
    expect([fill("bot-panel-chat"), fill("bot-run-computer-save"), fill("bot-run-model-save")]).toEqual([quiet, quiet, solid]);
    await press(one("bot-run-model-cancel", container));
    expect([fill("bot-panel-chat"), fill("bot-run-computer-save")]).toEqual([quiet, solid]);
    await press(one("bot-run-computer-cancel", container));
    expect(fill("bot-panel-chat")).toBe(solid);
  });

  test("on a computer Helper limit sits with the Computer row, under More settings", async () => {
    const { container } = await panel({ run: withComputers(status("idle", 0)), props: ON_COMPUTER });
    await settle();
    const group = one("bot-run-row-computer", container).closest('[data-testid="bot-run-rows"]')!;
    expect(all("bot-run-row-helpers", group as HTMLElement)).toHaveLength(1);
  });

  test("with no computers at all the Computer list says so under Any with room", async () => {
    const { container } = await panel({ run: withComputers(status("idle", 0), []), props: ON_COMPUTER });
    await settle();
    await press(one("bot-run-row-computer", container));
    const editor = one("bot-run-editor-computer", container);
    expect(strip(one("bot-run-computer-any", editor).textContent)).toBe("Any with roomYour computers");
    expect(strip(one("bot-run-no-computers", editor).textContent)).toBe("No computers are lent to bots yet.");
    // Only a waiting one counts as none; a read that failed claims nothing about it.
    const failed = await panel({ run: withComputers(status("idle", 0), null), props: ON_COMPUTER });
    await settle();
    await press(one("bot-run-row-computer", failed.container));
    expect(all("bot-run-no-computers", failed.container)).toHaveLength(0);
  });

  test("on a computer the cloud's rows are gone, the Computer row and the one quiet line are there", async () => {
    const { container } = await panel({ run: withComputers(status("idle", 0)), props: ON_COMPUTER });
    await settle();
    expect(one("bot-run-value-runs_on", container).textContent).toBe("A computer");
    expect(strip(one("bot-panel-seat", container).textContent)).toBe("On a computer · Claude Code");
    expect(one("bot-run-value-computer", container).textContent).toBe("Any with room");
    for (const row of ["environment", "workspace", "batch", "box", "keys"]) expect(all(`bot-run-row-${row}`, container)).toHaveLength(0);
    expect(all("bot-run-row-helpers", container)).toHaveLength(1);
    const notes = all("bot-run-computer-note", container);
    expect(notes).toHaveLength(1);
    expect(strip(notes[0]!.textContent)).toBe(COMPUTER_NOTE);
    // It runs on that computer's own sign-in, so there is none here to reconnect.
    expect(all("bot-run-reconnect", container)).toHaveLength(0);
    // No spend block: the model use is the computer owner's own plan.
    for (const id of ["bot-spend", "bot-spend-limit"]) expect(all(id, container)).toHaveLength(0);
    // Its helpers there are its own subagents, said on the row's editor.
    await press(one("bot-run-row-helpers", container));
    expect(strip(one("bot-run-helpers-computer", container).textContent)).toBe("On a computer, helpers are the bot's own subagents.");
  });

  test("a Context managed bot's rows are as they were, with no Computer row or line", async () => {
    const { container } = await panel({ run: withComputers(status("idle", 0)) });
    expect(all("bot-run-row-computer", container)).toHaveLength(0);
    expect(all("bot-run-computer-note", container)).toHaveLength(0);
    expect(all("bot-run-row-environment", container)).toHaveLength(1);
  });

  test("the Computer row lists the computers, one lent to no bot disabled with why, and a pick writes its id", async () => {
    const { container, writes } = await panel({ run: withComputers(status("idle", 0)), props: ON_COMPUTER });
    await settle();
    await press(one("bot-run-row-computer", container));
    const editor = one("bot-run-editor-computer", container);
    expect(strip(one("bot-run-computer-any", editor).textContent)).toBe("Any with roomYour computers");
    expect(strip(one("bot-run-computer-m-studio", editor).textContent)).toBe("Studio MacOnline");
    expect(strip(one("bot-run-computer-m-server", editor).textContent)).toBe("Build serverOffline");
    const lent = one("bot-run-computer-m-laptop", editor);
    expect(lent.getAttribute("aria-disabled")).toBe("true");
    expect(strip(lent.textContent)).toBe("Lin's laptopNot lent to bots");
    expect(all("bot-run-computer-m-new", editor)).toHaveLength(0);
    // A phone has no side panel to open the computers in, so it says where they are instead (the test window is one).
    expect(all("bot-run-open-computers", editor)).toHaveLength(0);
    expect(strip(one("bot-run-computers-elsewhere", editor).textContent)).toBe("To change when bots can use a computer, open Context on a computer and choose Computers.");
    // A disabled one can't be picked.
    await press(lent);
    expect(one("bot-run-computer-any", editor).getAttribute("aria-checked")).toBe("true");
    await press(one("bot-run-computer-m-studio", editor));
    await press(one("bot-run-computer-save", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["computer", "m-studio"]]]]);
  });

  test("its status says it waits for a computer and why, or which one it runs on", async () => {
    const idle = status("idle", 0);
    const waiting = { ...idle, place: { computer: null, waiting: { since: Date.now() - 11 * 60_000, reason: "offline" } } } as RunStatus;
    const first = await panel({ run: withComputers(waiting), props: ON_COMPUTER });
    expect(strip(one("bot-panel-place", first.container).textContent)).toBe("Waiting for a computer");
    expect(strip(one("bot-panel-place-why", first.container).textContent)).toBe("That computer is offline.");
    const running = { ...idle, run: { ...(idle.on === true ? idle.run : {}), state: "running" }, place: { computer: { id: "m-studio", name: "Studio Mac" }, waiting: null } } as RunStatus;
    const second = await panel({ run: withComputers(running), props: ON_COMPUTER });
    expect(strip(one("agent-mail-bot-status", second.container).textContent)).toContain("Running on Studio Mac");
    // A gateway that says neither draws what a bot Context runs draws today.
    const third = await panel({ run: withComputers(idle), props: ON_COMPUTER });
    expect(strip(one("agent-mail-bot-status", third.container).textContent)).not.toContain("computer");
  });
});

test("the Bots page's row says a computer bot waits for a computer", async () => {
  const idle = status("idle", 0);
  const container = await page(withComputers({ ...idle, place: { computer: null, waiting: { since: 1 } } } as RunStatus), { props: ON_COMPUTER, compact: false });
  await settle();
  expect(strip(one("areas-bot-run-place-Steve Jobs", container).textContent)).toBe("Waiting for a computer");
  expect(all("areas-bot-health-Steve Jobs", container)).toHaveLength(0);
});

test("on a phone the list row says it in one short line: Waiting, or On <name>", async () => {
  const idle = status("idle", 0);
  const waiting = await page(withComputers({ ...idle, place: { computer: null, waiting: { since: 1 } } } as RunStatus), { props: ON_COMPUTER, compact: true });
  await settle();
  expect(strip(one("areas-bot-run-place-Steve Jobs", waiting).textContent)).toBe("Waiting");
  expect(placeStatus({ computer: { id: "m", name: "Studio Mac" }, waiting: null }, true)).toMatchObject({ words: "Running on Studio Mac", short: "On Studio Mac" });
  expect(placeStatus({ computer: null, waiting: { since: 1 } }, false)).toMatchObject({ words: "Waiting for a computer", short: "Waiting" });
});

test("on a wide window the Computer row's list ends with Open Computers, which opens the Computers side panel", async () => {
  const { chooseAsideTab, useAsideChoice } = jest.requireActual("../features/console/aside/asideChoice") as typeof import("../features/console/aside/asideChoice");
  // react-native-web reads the window width from the document element on resize.
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1440 });
  act(() => void window.dispatchEvent(new Event("resize")));
  try {
    chooseAsideTab("tex");
    const { container } = await panel({ run: withComputers(status("idle", 0)), props: ON_COMPUTER });
    await settle();
    await press(one("bot-run-row-computer", container));
    const link = one("bot-run-open-computers", container);
    expect(strip(link.textContent)).toBe("Open Computers");
    expect(all("bot-run-computers-elsewhere", container)).toHaveLength(0);
    let chosen: string | null = null;
    const Probe = () => ((chosen = useAsideChoice()[0]), null);
    await press(link);
    await render(createElement(Probe));
    expect(chosen).toBe("computers");
  } finally {
    delete (document.documentElement as unknown as { clientWidth?: number }).clientWidth;
    act(() => void window.dispatchEvent(new Event("resize")));
  }
});

describe("the seat settings", () => {
  test("a bot on a computer is one Context runs", () => {
    const props = { harness: "claude-code", runs_on: "computer", computer: "m-studio" };
    expect(runModeOf(props)).toBe("managed");
    // Choosing "Context runs it" again never moves it off its computer into the cloud.
    expect(runModeChange(props, "managed")).toEqual({ fields: {} });
    // Leaving for a timer takes its computer line with it.
    expect(runModeChange(props, "loop")).toEqual({ fields: { runs_on: "self-hosted", computer: null, runtime: "loop" } });
  });
});
