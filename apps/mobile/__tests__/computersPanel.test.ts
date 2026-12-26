/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { ComputersList } from "../features/console/computers/ComputersList";
import { computersActionsOf, type ComputersActions } from "../features/console/computers/computersActions";
import { addedLine, botsLine, computerSentence, computerStatus, computersCountLine, keptLine, pairingCodeOf, sameCode, whenLine } from "../features/console/computers/computersFormat";
import { machineFixtureSource } from "../features/tex/page/texMachineFixture";
import type { Read } from "../features/tex/page/texPageSource";
import type { Machine, MachineAction, MachinesPage, Pairing } from "../features/tex/page/texMachineTypes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The Computers side panel (docs/decisions/app-and-console/computers.md): one
 * row per computer with one sentence and its status in words, one question
 * under the row whose answer saves at once, and Add, which looks a typed code
 * up once and asks before it approves.
 *
 * ## Sabotage record (2026-12-24, temporary local edits, reverted)
 *
 *   "Whose bots?" drawn for a computer that is not the reader's own      1 failing
 *   the `canAway` check dropped, so an old runner is offered "away"      1 failing
 *   the code looked up while typing as well as on the press              2 failing
 *   the check approving at once, before the computer is named            2 failing
 *   `notYours` drawing the empty page                                    1 failing
 */

const AT = new Date(2026, 11, 24, 21, 12).getTime();

const machine = (extra: Partial<Machine> = {}): Machine => ({
  id: "m1",
  name: "Ada's MacBook Pro",
  kind: "mac",
  os: "macOS",
  state: "online",
  slots: 2,
  recommended: 2,
  most: 4,
  running: [],
  usedMin: 0,
  limitMin: 240,
  othersPerDay: 0,
  pauseNearPlan: true,
  tools: { claude: "signedIn", codex: "missing" },
  folders: [],
  computerUse: false,
  chats: [],
  when: "always",
  bots: "none",
  canAway: true,
  canBots: true,
  ...extra,
});

const PAIRING: Pairing = { code: "KQ7-4MP", name: "build-box", os: "Linux", tools: [], at: new Date(2026, 11, 24, 14, 14).getTime() };

/** Fake actions over a list the test owns: `machine.set` changes it, as the gateway would. */
function fakes(machines: Machine[], options: { read?: Read<MachinesPage>; pairing?: Pairing | null } = {}) {
  const acts: MachineAction[] = [];
  const looks: string[] = [];
  const actions: ComputersActions = {
    machines: async () => options.read ?? { kind: "ok", value: { machines: machines.map((m) => ({ ...m })), cloud: { slots: 0, busy: 0 }, pairing: null } },
    async act(action) {
      acts.push(action);
      if (action.type === "machine.set") Object.assign(machines.find((m) => m.id === action.id) ?? {}, action.values);
      if (action.type === "machine.disconnect") machines.splice(machines.findIndex((m) => m.id === action.id), 1);
      if (action.type === "machine.pair" && action.approve) machines.push(machine({ id: "m-new", name: PAIRING.name, kind: "cli", os: "Linux" }));
      return { ok: true };
    },
    async findPairing(code) {
      looks.push(code);
      return options.pairing ?? null;
    },
  };
  return { actions, acts, looks };
}

describe("the words", () => {
  test("one sentence per computer, for each state", () => {
    expect(computerSentence(machine({ when: "away" }))).toBe("Yours. Helps when you're away");
    expect(computerSentence(machine())).toBe("Yours. Ready any time");
    expect(computerSentence(machine({ mine: false }))).toBe("Ready any time");
    expect(computerSentence(machine({ when: "never" }))).toBe("Nothing runs here");
    expect(computerSentence(machine({ running: [{ job: "j", title: "Fix it", startedAt: AT }] }))).toBe("Running 1 job");
    expect(computerSentence(machine({ state: "offline", since: AT }))).toBe("Offline since 9:12 PM");
    expect(computerSentence(machine({ state: "offline" }))).toBe("Offline");
    expect(computerSentence(machine({ state: "paused", paused: "limit" }))).toBe("Daily limit reached. Back at midnight");
    expect(computerSentence(machine({ state: "notReady" }))).toBe("Sign in to Claude Code or Codex there");
  });

  test("status in words: only what needs the person waits", () => {
    expect(computerStatus(machine())).toEqual({ tone: "ok", words: "Online" });
    expect(computerStatus(machine({ state: "offline" }))).toEqual({ tone: "quiet", words: "Offline" });
    expect(computerStatus(machine({ state: "paused" }))).toEqual({ tone: "quiet", words: "Paused" });
    expect(computerStatus(machine({ state: "notReady" })).tone).toBe("waiting");
  });

  test("the count, each answer's sentence, and a code tidied", () => {
    expect(computersCountLine(1)).toBe("1 computer");
    expect(computersCountLine(2)).toBe("2 computers");
    expect(whenLine("never")).toBe("Nothing runs here.");
    expect(whenLine("away")).toBe("Nothing new starts while you are using it, or on battery.");
    expect(whenLine("always")).toBe("Work can start any time, within its limits.");
    expect(botsLine("workspace")).toBe("Other people's bots use this computer and its Claude sign-in.");
    expect(pairingCodeOf(" kq7-4mp ")).toBe("KQ7-4MP");
    expect(pairingCodeOf("not a code!")).toBeNull();
    expect(sameCode("kq74mp", "KQ7-4MP")).toBe(true);
  });

  test("no copy carries an em-dash", () => {
    const all = [whenLine("never"), whenLine("away"), whenLine("always"), botsLine("none"), botsLine("mine"), botsLine("workspace")].join(" ");
    expect(all).not.toMatch(/—/);
  });
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (id: string) => find(id)?.textContent ?? null;
function press(id: string) {
  const el = find(id);
  if (el === null) throw new Error(`no ${id}`);
  act(() => el.click());
}
function type(id: string, value: string) {
  const field = find(id);
  if (field === null) throw new Error(`no field called ${id}`);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => void (await Promise.resolve()));
}
async function draw(actions: ComputersActions, props: Partial<Parameters<typeof ComputersList>[0]> = {}) {
  act(() => root.render(createElement(ComputersList, { actions, pollMs: 0, onOpenSettings: () => {}, ...props })));
  await flush();
}

describe("the list", () => {
  test("a row per computer: its name, one sentence and its status in words", async () => {
    const { actions } = fakes([
      machine({ when: "away" }),
      machine({ id: "m2", name: "team-night-vm", kind: "cli", os: "Linux", state: "offline", since: AT }),
      machine({ id: "m3", name: "Studio Mac mini", state: "paused", paused: "limit" }),
    ]);
    await draw(actions);
    expect(text("computers-count")).toBe("3 computers");
    expect(text("computer-line-m1")).toBe("Yours. Helps when you're away");
    expect(text("computer-status-m1")).toBe("Online");
    expect(text("computer-line-m2")).toBe("Offline since 9:12 PM");
    expect(text("computer-status-m2")).toBe("Offline");
    expect(text("computer-line-m3")).toBe("Daily limit reached. Back at midnight");
    expect(text("computer-status-m3")).toBe("Paused");
    // Closed until pressed: no question on the page yet.
    expect(find("computer-detail-m1")).toBeNull();
  });

  test("never a zero before the answer arrives", async () => {
    let answer: (read: Read<MachinesPage>) => void = () => {};
    const { actions } = fakes([]);
    actions.machines = () => new Promise((resolve) => (answer = resolve));
    await draw(actions);
    expect(text("computers-count")).toBe("Reading…");
    expect(find("computers-empty")).toBeNull();
    await act(async () => answer({ kind: "ok", value: { machines: [], cloud: { slots: 0, busy: 0 }, pairing: null } }));
    await flush();
    expect(find("computers-empty")).not.toBeNull();
  });

  test("empty: one line and the way to add one", async () => {
    const { actions } = fakes([]);
    await draw(actions);
    expect(find("computers-empty")?.textContent).toContain("No computers yet");
    press("computers-add");
    expect(find("computers-add-view")).not.toBeNull();
  });

  test("a gateway with no computers to offer draws nothing at all", async () => {
    const { actions } = fakes([], { read: { kind: "notYours" } });
    await draw(actions);
    expect(container.textContent).toBe("");
    expect(find("computers-add")).toBeNull();
    expect(find("computers-empty")).toBeNull();
  });

  test("a failed read says so beside the list and offers to try again", async () => {
    const { actions } = fakes([], { read: { kind: "failed" } });
    await draw(actions);
    expect(text("computers-failed")).toBe("Your computers can't be reached right now.");
    expect(find("computers-retry")).not.toBeNull();
    expect(find("computers-empty")).toBeNull();
  });
});

describe("one question per computer", () => {
  test("choosing When I'm away saves it at once, and the sentence under it follows", async () => {
    const { actions, acts } = fakes([machine()]);
    await draw(actions);
    press("computer-row-m1");
    await flush();
    expect(find("computer-detail-m1")?.textContent).toContain("When can bots use this computer?");
    expect(text("computer-when-line-m1")).toBe("Work can start any time, within its limits.");
    expect(find("computer-when-m1-always")?.getAttribute("aria-checked")).toBe("true");
    press("computer-when-m1-away");
    await flush();
    expect(acts).toEqual([{ type: "machine.set", id: "m1", values: { when: "away" } }]);
    expect(find("computer-when-m1-away")?.getAttribute("aria-checked")).toBe("true");
    expect(text("computer-when-line-m1")).toBe("Nothing new starts while you are using it, or on battery.");
    // The answer already in force saves nothing.
    press("computer-when-m1-away");
    await flush();
    expect(acts).toHaveLength(1);
  });

  test("whose bots: its own owner picks, and lending to everyone says what that shares", async () => {
    const { actions, acts } = fakes([machine()]);
    await draw(actions, { startAt: { open: "m1" } });
    expect(find("computer-detail-m1")?.textContent).toContain("Whose bots?");
    press("computer-bots-m1-workspace");
    await flush();
    expect(acts).toEqual([{ type: "machine.set", id: "m1", values: { bots: "workspace" } }]);
    expect(text("computer-bots-line-m1")).toBe("Other people's bots use this computer and its Claude sign-in.");
  });

  test("kept just for bots: asked with the switch, of the owner's own computer, for their bots alone; it saves at once", async () => {
    const { actions, acts } = fakes([machine({ bots: "mine" })]);
    await draw(actions, { startAt: { open: "m1" }, offerKept: true });
    expect(find("computer-detail-m1")?.textContent).toContain("Kept just for bots?");
    expect(text("computer-kept-line-m1")).toBe(keptLine(false));
    press("computer-kept-m1-no");
    press("computer-kept-m1-yes");
    await flush();
    expect(acts).toEqual([{ type: "machine.set", id: "m1", values: { dedicated: true } }]);
    expect(find("computer-kept-m1-yes")?.getAttribute("aria-checked")).toBe("true");
    expect(text("computer-kept-line-m1")).toBe(keptLine(true));
  });

  test("kept just for bots is not asked without the switch, of a lent computer, or of somebody else's", async () => {
    for (const [extra, offerKept] of [
      [{ bots: "mine" }, false],
      [{ bots: "workspace" }, true],
      [{ bots: "none" }, true],
      [{ bots: "mine", mine: false }, true],
      [{ bots: "mine", canBots: false }, true],
    ] as const) {
      const { actions } = fakes([machine(extra)]);
      await draw(actions, { startAt: { open: "m1" }, offerKept });
      expect(find("computer-kept-m1-yes")).toBeNull();
      act(() => root.render(null));
    }
    // One already kept can always be taken back, the switch off too.
    const { actions, acts } = fakes([machine({ bots: "mine", dedicated: true })]);
    await draw(actions, { startAt: { open: "m1" } });
    press("computer-kept-m1-no");
    await flush();
    expect(acts).toEqual([{ type: "machine.set", id: "m1", values: { dedicated: false } }]);
  });

  test("a server that gives each run its own box can be kept for every bot here, and says what that means", async () => {
    const { actions, acts } = fakes([machine({ bots: "workspace", canKeepAll: true })]);
    await draw(actions, { startAt: { open: "m1" }, offerKept: true });
    expect(text("computer-bots-line-m1")).toBe("Every bot in this workspace can run here.");
    press("computer-kept-m1-yes");
    await flush();
    expect(acts).toEqual([{ type: "machine.set", id: "m1", values: { dedicated: true } }]);
    expect(text("computer-kept-line-m1")).toBe("Everyone's bots here can bring their own repositories and logins, and work for up to two hours. Keep nothing personal here.");
  });

  test("whose bots is not asked about a computer that is not the reader's own", async () => {
    const { actions } = fakes([machine({ mine: false })]);
    await draw(actions, { startAt: { open: "m1" } });
    expect(find("computer-when-m1-away")).not.toBeNull();
    expect(find("computer-bots-m1-mine")).toBeNull();
    expect(find("computer-detail-m1")?.textContent).not.toContain("Whose bots?");
  });

  test("a runner too old for an answer: the pick is off and says to update", async () => {
    const { actions, acts } = fakes([machine({ canAway: false, canBots: false })]);
    await draw(actions, { startAt: { open: "m1" } });
    expect(find("computer-when-m1-away")?.hasAttribute("disabled") || find("computer-when-m1-away")?.getAttribute("aria-disabled") === "true").toBe(true);
    expect(text("computer-when-update-m1")).toBe("When I'm away: Needs an update first. To update it, update the Context app on Ada's MacBook Pro. Without the app, run context-machine update on it.");
    expect(text("computer-bots-line-m1")).toBe("Not set up for bots yet. To set it up, press Add and run the command on Ada's MacBook Pro. A Mac with the Context app needs this too.");
    press("computer-when-m1-away");
    press("computer-bots-m1-mine");
    press("computer-bots-m1-workspace");
    await flush();
    expect(acts).toEqual([]);
    // Each says how for its own case only.
    expect(find("computer-detail-m1")?.textContent?.match(/To set it up|To update it/g)).toHaveLength(2);
    // Never and Always, and no bots at all, need nothing new from the runner.
    press("computer-when-m1-never");
    await flush();
    expect(acts).toEqual([{ type: "machine.set", id: "m1", values: { when: "never" } }]);
  });

  test("a save that fails says so and shows what is really in force", async () => {
    const { actions } = fakes([machine()]);
    actions.act = async () => ({ ok: false, error: "forbidden" });
    await draw(actions, { startAt: { open: "m1" } });
    press("computer-when-m1-never");
    await flush();
    expect(text("computers-problem")).toBe("That didn't save. Try again.");
    expect(find("computer-when-m1-always")?.getAttribute("aria-checked")).toBe("true");
  });

  test("All settings opens the computer's own page; Disconnect asks once, naming it", async () => {
    const { actions, acts } = fakes([machine()]);
    const opened: string[] = [];
    await draw(actions, { startAt: { open: "m1" }, onOpenSettings: (id) => opened.push(id) });
    press("computer-settings-m1");
    expect(opened).toEqual(["m1"]);
    press("computer-disconnect-m1");
    expect(acts).toEqual([]);
    expect(text("computer-disconnect-ask-m1")).toContain("Disconnect Ada's MacBook Pro?");
    press("computer-disconnect-no-m1");
    expect(find("computer-disconnect-ask-m1")).toBeNull();
    press("computer-disconnect-m1");
    press("computer-disconnect-yes-m1");
    await flush();
    expect(acts).toEqual([{ type: "machine.disconnect", id: "m1" }]);
    expect(text("computers-notice")).toContain("Disconnected Ada's MacBook Pro.");
    // The last one gone: the plain line, never "No computers yet" beside "Disconnected".
    expect(text("computers-none")).toBe("No computers");
    expect(container.textContent).not.toContain("No computers yet");
    expect(find("computers-empty")).toBeNull();
    expect(find("computers-add")).not.toBeNull();
  });
});

/*
  A computer that asked to connect offers its yes in its own row (the approved mock's "Let it help" and "No thanks"),
  sent as the same approve or decline Add sends, on the code the computer carries.
  SABOTAGE (2026-12-24, temporary, reverted): the pending branch dropped from ComputerDetail, so the settings
  questions are drawn for it: all 4 tests here fail.
*/
describe("a computer waiting for its yes", () => {
  const waiting = () => machine({ id: "m9", name: "build-box", kind: "cli", os: "Linux", state: "pending", code: "KQ7-4MP" });
  const solid = (id: string) => getComputedStyle(find(id)!).backgroundColor !== getComputedStyle(find("computer-ask-no-m9")!).backgroundColor;

  test("its row opens on the two answers, one solid, and never on the settings questions", async () => {
    const { actions, acts } = fakes([machine(), waiting()]);
    await draw(actions);
    expect(text("computer-status-m9")).toBe("Needs your yes");
    press("computer-row-m9");
    expect(text("computer-ask-m9")).toBe("Let build-box run your bots?");
    expect(text("computer-ask-yes-m9")).toBe("Let it help");
    expect(text("computer-ask-no-m9")).toBe("No thanks");
    expect(find("computer-when-m9-always")).toBeNull();
    expect(find("computer-disconnect-m9")).toBeNull();
    // One solid button a view: the yes is it, and Add stands back while it is open.
    expect(solid("computer-ask-yes-m9")).toBe(true);
    expect(solid("computers-add")).toBe(false);
    expect(acts).toEqual([]);
  });

  test("Let it help approves by its code, and the notice agrees with the list", async () => {
    const machines = [machine(), waiting()];
    const { actions, acts } = fakes(machines);
    const act0 = actions.act;
    actions.act = async (action) => {
      const result = await act0(action);
      // As the gateway would: the waiting computer is connected, and nothing new is listed.
      if (action.type === "machine.pair") {
        machines.splice(machines.findIndex((m) => m.id === "m-new"), 1);
        Object.assign(machines.find((m) => m.id === "m9")!, { state: "online", code: undefined });
      }
      return result;
    };
    await draw(actions, { startAt: { open: "m9" } });
    press("computer-ask-yes-m9");
    await flush();
    expect(acts).toEqual([{ type: "machine.pair", code: "KQ7-4MP", approve: true }]);
    expect(text("computer-status-m9")).toBe("Online");
    expect(text("computers-notice")).toBe("Added build-box. Choose whose bots can use it.");
    expect(find("computer-detail-m9")).toBeNull();
  });

  test("No thanks declines it", async () => {
    const machines = [machine(), waiting()];
    const { actions, acts } = fakes(machines);
    const act0 = actions.act;
    actions.act = async (action) => {
      const result = await act0(action);
      machines.splice(machines.findIndex((m) => m.id === "m9"), 1);
      return result;
    };
    await draw(actions, { startAt: { open: "m9" } });
    press("computer-ask-no-m9");
    await flush();
    expect(acts).toEqual([{ type: "machine.pair", code: "KQ7-4MP", approve: false }]);
    expect(text("computers-notice")).toBe("Declined build-box.");
    expect(find("computer-row-m9")).toBeNull();
  });

  test("one the list carries no code for sends its person to Add, and offers no yes", async () => {
    const { actions } = fakes([machine({ id: "m9", name: "build-box", state: "pending" })]);
    await draw(actions, { startAt: { open: "m9" } });
    expect(find("computer-ask-yes-m9")).toBeNull();
    press("computer-ask-add-m9");
    expect(find("computers-add-view")).not.toBeNull();
  });
});

describe("adding a computer", () => {
  test("the two ways in: a Mac with the app, and the command for anything else", async () => {
    const { actions } = fakes([machine()]);
    await draw(actions);
    press("computers-add");
    expect(find("computers-add-mac")?.textContent).toContain("A Mac with the Context app");
    expect(find("computers-add-mac")?.textContent).toContain("turn that off and run the command below instead");
    // Outside the Mac app there is no switch that could do anything.
    expect(find("computers-add-this-mac")).toBeNull();
    expect(find("computers-add-other")?.textContent).toContain("A server, or any other computer");
    expect(find("computers-add-command")?.textContent).toContain("--service=system");
    // The whole command, never cut to one line: a person reads what they are about to run.
    const command = find("computers-add-command-value")!;
    expect(command.textContent).toMatch(/^curl -fsSL https:\/\/\S+\/install\.sh \| sudo sh -s -- --service=system$/);
    // Why it wants the password, before anybody types it.
    expect(find("computers-add-other")?.textContent).toContain("asks for the administrator password once");
    expect(getComputedStyle(command).whiteSpace).not.toBe("nowrap");
    expect(find("computers-add-command-copy")).not.toBeNull();
    press("computers-add-back");
    expect(find("computers-list")).not.toBeNull();
  });

  test("inside the Mac app the real switch is offered", async () => {
    const { actions } = fakes([]);
    const setEnabled = jest.fn();
    const thisMac = { status: { enabled: false, state: "off" }, setEnabled, folders: null } as unknown as NonNullable<Parameters<typeof ComputersList>[0]["thisMac"]>;
    await draw(actions, { thisMac, startAt: { add: true } });
    press("computers-add-this-mac");
    expect(setEnabled).toHaveBeenCalledWith(true);
    expect(find("computers-add-this-mac-line")).toBeNull();
    // The switch or the command, never both: the Mac would be listed twice.
    expect(text("computers-add-mac-how")).toContain("turn this off and run the command below instead");
  });

  test("inside the Mac app, a switch that can't work says why beside it", async () => {
    const { actions } = fakes([]);
    const message = "This Mac is already set up for Tex and bots, so you can leave this off.";
    const thisMac = { status: { enabled: true, state: "error", message }, setEnabled: jest.fn(), folders: null } as unknown as NonNullable<Parameters<typeof ComputersList>[0]["thisMac"]>;
    await draw(actions, { thisMac, startAt: { add: true } });
    expect(text("computers-add-this-mac-line")).toBe(message);
    expect(find("computers-add-mac-how")).toBeNull();
  });

  test("the code is looked up once, on the press, then approved by name", async () => {
    const { actions, acts, looks } = fakes([machine()], { pairing: PAIRING });
    await draw(actions, { startAt: { add: true } });
    type("computers-add-code", "kq7");
    type("computers-add-code", "kq7-4mp");
    await flush();
    // Typing spends no attempt.
    expect(looks).toEqual([]);
    press("computers-add-check");
    await flush();
    expect(looks).toEqual(["KQ7-4MP"]);
    // Nothing is approved until the computer has been named.
    expect(acts).toEqual([]);
    expect(text("computers-add-name")).toBe("build-box");
    expect(text("computers-add-facts")).toBe("Linux · asked 2:14 PM");
    press("computers-add-approve");
    await flush();
    expect(acts).toEqual([{ type: "machine.pair", code: "KQ7-4MP", approve: true }]);
    expect(looks).toHaveLength(1);
    // It is already listed and online, so the notice says only that: never "once it is online" beside "Online".
    expect(text("computers-notice")).toBe("Added build-box. Choose whose bots can use it.");
    expect(text("computer-status-m-new")).toBe("Online");
    expect(text("computers-count")).toBe("2 computers");
  });

  test("a computer let in that is not listed yet says it shows once it is online", async () => {
    const { actions } = fakes([machine()], { pairing: PAIRING });
    const act0 = actions.act;
    // The gateway has not heard from it yet: approved, and not in the list.
    actions.act = async (action) => (action.type === "machine.pair" ? { ok: true } : act0(action));
    await draw(actions, { startAt: { add: true } });
    type("computers-add-code", "KQ7-4MP");
    press("computers-add-check");
    await flush();
    press("computers-add-approve");
    await flush();
    expect(text("computers-notice")).toBe("Added build-box. It shows here once it is online.");
    expect(addedLine("build-box", null)).toBe("Added build-box. It shows here once it is online.");
    expect(addedLine("build-box", [{ name: "build-box", state: "pending" }])).toBe("Added build-box. It shows here once it is online.");
    expect(addedLine("build-box", [{ name: "build-box", state: "offline" }])).toBe("Added build-box.");
    // Set up for bots, and lent to none yet: what is left to choose. Not for one that can't take them.
    expect(addedLine("build-box", [{ name: "build-box", state: "online", bots: "none", canBots: true }])).toBe("Added build-box. Choose whose bots can use it.");
    expect(addedLine("build-box", [{ name: "build-box", state: "online", bots: "none", canBots: false }])).toBe("Added build-box.");
  });

  test("declining answers no, and a code that is not found or not a code says how to fix it", async () => {
    const found = fakes([machine()], { pairing: PAIRING });
    await draw(found.actions, { startAt: { add: true } });
    type("computers-add-code", "KQ7-4MP");
    press("computers-add-check");
    await flush();
    press("computers-add-decline");
    await flush();
    expect(found.acts).toEqual([{ type: "machine.pair", code: "KQ7-4MP", approve: false }]);
    expect(text("computers-notice")).toBe("Declined build-box.");

    act(() => root.unmount());
    root = createRoot(container);
    const none = fakes([machine()]);
    await draw(none.actions, { startAt: { add: true } });
    type("computers-add-code", "not a code!");
    press("computers-add-check");
    await flush();
    // Something that cannot be a code spends no attempt.
    expect(none.looks).toEqual([]);
    expect(container.textContent).toContain("A code looks like KQ7-4MP.");
    type("computers-add-code", "ZZZ-999");
    press("computers-add-check");
    await flush();
    expect(none.looks).toEqual(["ZZZ-999"]);
    expect(container.textContent).toContain("We couldn't find that code.");
    expect(find("computers-add-approve")).toBeNull();
  });
});

describe("on the Tex page's own source", () => {
  test("the offline fixture: the list reads, an answer changes its copy, and the waiting code is found and approved", async () => {
    const codes: (string | null)[] = [];
    const actions = computersActionsOf(machineFixtureSource("offline", { pairing: true }), (code) => codes.push(code));
    await draw(actions, { startAt: { open: "m-vm" } });
    expect(text("computers-count")).toBe("2 computers");
    expect(text("computer-line-m-mbp")).toBe("Running 1 job");
    expect(text("computer-status-m-vm")).toBe("Offline");
    press("computer-when-m-vm-never");
    await flush();
    expect(find("computer-when-m-vm-never")?.getAttribute("aria-checked")).toBe("true");
    const read = await actions.machines();
    expect(read.kind === "ok" ? read.value.machines.find((m) => m.id === "m-vm")?.when : null).toBe("never");

    expect(await actions.findPairing("AAA-111")).toBeNull();
    expect((await actions.findPairing("kq74mp"))?.name).toBe("build-box");
    expect(await actions.act({ type: "machine.pair", code: "KQ7-4MP", approve: true })).toEqual({ ok: true });
    // A computer listed as waiting is answered by its own code: yes connects it, in the fixture as at the gateway.
    const states = computersActionsOf(machineFixtureSource("states"), () => {});
    expect(await states.act({ type: "machine.pair", code: "KQ7-4MP", approve: true })).toEqual({ ok: true });
    const after = await states.machines();
    expect(after.kind === "ok" ? after.value.machines.find((m) => m.id === "m-new")?.state : null).toBe("online");
    // The code is handed to the source for the look, and taken back once answered.
    expect(codes).toEqual(["AAA-111", null, "kq74mp", null]);
  });
});

describe("in a shared workspace", () => {
  const thisMac = { status: { enabled: false }, setEnabled: () => {} } as never;

  test("the panel says whose bots its computers are for, with no way to the personal pages", async () => {
    const { actions } = fakes([machine({ bots: "mine" })]);
    await draw(actions, { sharedName: "Harbor Studio", onOpenSettings: undefined });
    expect(find("computers-shared")?.textContent).toBe("These work for bots in Harbor Studio. Your own are in your personal workspace.");
    press("computer-row-m1");
    expect(container.textContent).not.toContain("All settings");
    await draw(actions, {});
    expect(find("computers-shared")).toBeNull();
  });

  test("Add names the workspace before the yes, and leaves out the Mac app, which adds to the personal one", async () => {
    const { actions } = fakes([], { pairing: PAIRING });
    await draw(actions, { sharedName: "Harbor Studio", thisMac });
    press("computers-add");
    expect(find("computers-add-mac")).toBeNull();
    type("computers-add-code", "KQ7-4MP");
    press("computers-add-check");
    await flush();
    expect(find("computers-add-where")?.textContent).toBe("It will work for bots in Harbor Studio.");
  });
});
