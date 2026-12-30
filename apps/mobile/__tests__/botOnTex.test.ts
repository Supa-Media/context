/**
 * @jest-environment jsdom
 */

/**
 * THE BOT PANEL FOR A BOT ON TEX'S SYSTEM (SUPA-367).
 *
 * A card still on the bot runner keeps its own page: that is the half which must never break. For one on Tex, the one bot panel says what answers and where, each choice writes card lines both repositories can read, and
 * Work is the work list, which only the bot's person can change.
 */

import { describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../features/design/clipboard", () => ({ writeClipboard: async () => true }));
jest.mock("convex/react", () => {
  const client = { watchQuery: () => ({ localQueryResult: () => [], onUpdate: () => () => undefined }) };
  return {
    useQuery: () => [],
    useAction: () => async () => ({ ok: true, status: 200 }),
    useMutation: () => async () => null,
    useConvex: () => client,
    useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  };
});
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No gateway in a test");
  },
}));

import { act } from "react";
import { engineLinesOf } from "@context/shared/src/texContract/engineChoice.cjs";
import type { RunComputer } from "../features/console/files/folderPage/areas/botComputers";
import { answeringNow, answersEdit, answersOf, STILL_IN_CLOUD, backupWords, placeChoices, placeWords, waitsNow, type AnswersPatch, type OwnComputer } from "../features/console/files/folderPage/areas/botAnswers";
import { pullLink, workFact, workItemsOf, workStatus, workSummary, type WorkAct } from "../features/console/files/folderPage/areas/botWork";
import { botRunIOOver, type BotRunIO } from "../features/console/files/folderPage/areas/useBotRunIO";
import { CARD, fakeIO, panel, status } from "./botRunner/fixtures";
import { all, one, press, strip, type } from "./projectPage/fixtures";

const MAC: OwnComputer = { id: "mac-1", name: "Nora's Mac", state: "online", mine: true };
const TEX_CARD = { ...CARD, system: "tex", runs_on: "computer", computer: "mac-1" };
const THREADS = [
  { id: "t-1", name: "Close the books", state: "working", startedAt: 1_000, lastProgressAt: 9_000, steps: [{ text: "Matched the lines", state: "done" }, { text: "Checking receipts", state: "doing" }] },
  { id: "t-2", name: "Pick a category", state: "waiting", startedAt: 1_000, lastProgressAt: 5_000, say: "Which one?", options: ["Software", "Design"] },
  { id: "t-3", name: "Draft the summary", state: "review", startedAt: 1_000, lastProgressAt: 6_000, endedAt: 6_000, pr: "acme/app#12" },
];

function texIO(threads: unknown[] = THREADS, computers: OwnComputer[] | null = [MAC]) {
  const acts: [string, string, WorkAct][] = [];
  const io: BotRunIO = {
    ...fakeIO(status("idle", 1)),
    computers: async () => computers as readonly RunComputer[] | null,
    work: async () => ({ items: workItemsOf({ threads })! }),
    workAct: async (bot, id, what) => (acts.push([bot, id, what]), { ok: true }),
  };
  return { io, acts };
}
const after = (props: Record<string, unknown>, patch: AnswersPatch) => {
  const next: Record<string, unknown> = { ...props };
  for (const [key, value] of answersEdit(props, patch)) if (value === null) delete next[key]; else next[key] = value;
  return next;
};

describe("who gets the new page", () => {
  test("a bot still on the bot runner keeps the runner's page, and nothing new is asked of the gateway", async () => {
    const { io } = texIO();
    const asked: string[] = [];
    const { container } = await panel({ run: { ...io, computers: async () => (asked.push("computers"), []), work: async () => (asked.push("work"), null) } });
    expect(all("bot-answers", container)).toHaveLength(0);
    expect(all("bot-run-row-harness", container)).toHaveLength(1);
    expect(all("bot-work", container)).toHaveLength(0);
    expect(asked).toEqual([]);
  });

  test("a card that says tex: the new sections, with none of the bot runner's rows, spend or wake", async () => {
    const { container } = await panel({ run: texIO().io, props: TEX_CARD });
    expect(all("bot-answers", container)).toHaveLength(1);
    for (const gone of ["bot-spend", "bot-panel-wake", "bot-run-row-harness", "bot-run-row-keys", "bot-setup"]) expect(all(gone, container)).toHaveLength(0);
    expect(strip(one("agent-mail-bot-status", container).textContent)).toBe("StatusAnswers on Nora's Mac");
    expect(all("bot-panel-pause", container)).toHaveLength(1);
  });
});

describe("its status", () => {
  test("one on Tex's models says what it spent today, to everyone; its person raises it, and nobody else is shown its work", async () => {
    const card = { ...CARD, system: "tex", harness: "pi" };
    const { io } = texIO();
    const own = await panel({ run: io, props: card });
    expect(strip(one("bot-spend-amount", own.container).textContent)).toBe("$1");
    expect(all("bot-spend-raise", own.container)).toHaveLength(1);
    await press(one("bot-tab-overview", own.container));
    expect(all("bot-work", own.container)).toHaveLength(1);
    const theirs = await panel({ run: io, props: card, me: "@tess" });
    expect(strip(one("bot-spend-amount", theirs.container).textContent)).toBe("$1");
    const over = await panel({ run: { ...io, status: async () => status("paused", 10) }, props: card, me: "@tess" });
    expect(over.container.textContent).toContain("Paused at today’s limit");
    expect(over.container.textContent).not.toContain("Answers on Tex");
    for (const gone of ["bot-spend-raise", "bot-spend-limit-edit", "bot-work"]) expect(all(gone, theirs.container)).toHaveLength(0);
  });

  test("a bot that waits has the amber icon its chat has; one that answers is words alone", async () => {
    const icons = (container: HTMLElement) => one("agent-mail-bot-status", container).querySelectorAll("svg").length;
    expect(icons((await panel({ run: texIO().io, props: TEX_CARD })).container)).toBe(0);
    const { container } = await panel({ run: texIO().io, props: { ...TEX_CARD, paused: "true" } });
    expect(strip(one("agent-mail-bot-status", container).textContent)).toBe("StatusPaused");
    expect(icons(container)).toBe(1);
    // On the right, like every other value.
    expect(getComputedStyle(one("agent-mail-bot-status", container).querySelector("svg")!.closest("[data-testid='agent-mail-bot-status'] > div > div")!).alignSelf).toBe("flex-end");
  });
});

describe("one solid button at a time", () => {
  test("Chat goes quiet while a row is being changed, and is solid again after", async () => {
    const { container } = await panel({ run: texIO().io, props: TEX_CARD, openChat: () => undefined });
    const fill = (id: string) => getComputedStyle(one(id, container)).backgroundColor;
    const [solid, quiet] = [fill("bot-panel-chat"), fill("bot-panel-pause")];
    expect(solid).not.toBe(quiet);
    await press(one("bot-answers-place", container));
    expect([fill("bot-panel-chat"), fill("bot-answers-place-save")]).toEqual([quiet, solid]);
    await press(one("bot-answers-place-cancel", container));
    expect(fill("bot-panel-chat")).toBe(solid);
  });

  test("switching from work to settings gives precedence to the current editor", async () => {
    const { container } = await panel({ run: texIO().io, props: TEX_CARD, openChat: () => undefined });
    const fill = (id: string) => getComputedStyle(one(id, container)).backgroundColor;
    const [solid, quiet] = [fill("bot-panel-chat"), fill("bot-panel-pause")];
    await press(one("bot-tab-work", container));
    await press(one("bot-work-t-3", container));
    expect([fill("bot-panel-chat"), fill("bot-work-t-3-looks-good")]).toEqual([quiet, solid]);
    await press(one("bot-tab-settings", container));
    expect(all("bot-work-t-3-looks-good", container)).toHaveLength(0);
    await press(one("bot-answers-place", container));
    expect([fill("bot-panel-chat"), fill("bot-answers-place-save")]).toEqual([quiet, solid]);
    await press(one("bot-answers-place-cancel", container));
    expect(fill("bot-panel-chat")).toBe(solid);
  });
});

describe("How it runs writes lines both sides can read", () => {
  const cards: Record<string, unknown>[] = [
    { system: "tex" },
    { system: "tex", harness: "pi" },
    { system: "tex", harness: "claude-code", runs_on: "cloudflare", model: "claude-opus-5-6" },
    { system: "tex", harness: "codex", runs_on: "computer", computer: "mac-1", only_my_computers: "on", model: "gpt-5.4" },
    { system: "tex", harness: "claude-code", runs_on: "self-hosted", billing: "deepseek-key", model: "deepseek-flash" },
    { system: "tex", harness: "grok", runs_on: "moon", computer: "not an id", only_my_computers: "maybe" },
  ];
  test("from any card, choosing what answers leaves a choice the shared reader accepts", () => {
    for (const card of cards) {
      expect(engineLinesOf(after(card, { with: "tex" }), "bot")).toMatchObject({ problems: [], onlyMine: false, choice: { engine: "pi", place: "worker" } });
      const own = after(after(card, { with: "own" }), { place: "any" });
      expect(engineLinesOf(own, "bot").choice).toMatchObject({ place: "computer", computer: "any" });
      for (const plan of ["claude-code", "codex", "antigravity"] as const) expect(engineLinesOf(after(own, { plan }), "bot").choice).toMatchObject({ engine: plan });
    }
  });

  test("moving to the cloud takes 'only my computers' with it, and moving between computers keeps it", () => {
    const held = { system: "tex", harness: "claude-code", runs_on: "computer", computer: "mac-1", only_my_computers: "on" };
    expect(engineLinesOf(after(held, { place: "any" }), "bot")).toMatchObject({ onlyMine: true, choice: { computer: "any", onlyMine: true } });
    expect(engineLinesOf(after(held, { place: "cloud" }), "bot")).toMatchObject({ onlyMine: false, choice: { place: "box" } });
    expect(answersEdit(held, { onlyMine: false })).toEqual([["only_my_computers", null]]);
    expect(answersEdit({ ...held, only_my_computers: true }, { onlyMine: true })).toEqual([]);
  });

  test("a plan never keeps another company's model, and our models never drop where the bot runs today", () => {
    expect(after({ harness: "claude-code", model: "claude-opus-5-6" }, { plan: "codex" })).toMatchObject({ harness: "codex", model: "gpt-5.4", billing: "subscription" });
    expect(after({ harness: "codex", model: "gpt-9-new" }, { plan: "codex" })).toMatchObject({ model: "gpt-9-new" });
    expect(after({ harness: "codex", model: "gpt-5.4" }, { plan: "claude-code" }).model).toBeUndefined();
    expect(after({ harness: "claude-code", model: "claude-opus-5-6" }, { plan: "antigravity" }).model).toBeUndefined();
    expect(after(TEX_CARD, { with: "tex" })).toMatchObject({ runs_on: "cloudflare" });
  });

  test("pressing through: Computer to Context cloud, saved once, and Cancel writes nothing", async () => {
    const { container, writes } = await panel({ run: texIO().io, props: { ...TEX_CARD, only_my_computers: "on" } });
    await press(one("bot-answers-place", container));
    await press(one("bot-answers-place-cancel", container));
    expect(writes).toEqual([]);
    await press(one("bot-answers-place", container));
    await press(one("bot-answers-place-cloud", container).querySelector("button, [role=button], [tabindex]")!);
    await press(one("bot-answers-place-save", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["runs_on", "cloudflare"], ["computer", null], ["only_my_computers", null]]]]);
  });

  test("the switch writes its line at once, and the screen says what stays in the cloud", async () => {
    const { container, writes } = await panel({ run: texIO().io, props: TEX_CARD });
    await press(one("bot-answers-only-switch", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["only_my_computers", "on"]]]]);
    const held = answersOf({ ...TEX_CARD, only_my_computers: "on" });
    expect(backupWords(held, "Finance", [MAC])).toBe("If Nora's Mac is offline, Finance waits and tells you.");
    expect(backupWords(answersOf(TEX_CARD), "Finance", [MAC])).toBe("If Nora's Mac is offline, Finance uses Context cloud with your Claude sign-in, then Tex's models.");
  });

  test("with 'only my computers' on, what stays in the cloud is always said: on a card that can't be read, and to somebody it is shared with", async () => {
    expect(STILL_IN_CLOUD).toBe("Context's cloud still stores your chats, takes a quick first look at each message, turns voice messages into words, looks at stickers and checks replies.");
    const held = { ...TEX_CARD, only_my_computers: "on" };
    const said = async (props: Record<string, string>, me?: string) => {
      const { container } = await panel({ run: texIO().io, props, ...(me === undefined ? {} : { me }) });
      expect(all("bot-answers-only", container)).toHaveLength(1);
      return all("bot-answers-cloud", container).map((each) => strip(each.textContent));
    };
    expect(await said(held)).toEqual([STILL_IN_CLOUD]);
    expect(await said({ ...held, computer: "not an id" })).toEqual([STILL_IN_CLOUD]);
    expect(await said({ ...held, only_my_computers: "maybe" })).toEqual([STILL_IN_CLOUD]);
    expect(await said(held, "@lin")).toEqual([STILL_IN_CLOUD]);
    expect(await said(TEX_CARD)).toEqual([]);
  });

  test("Codex and Antigravity on Context cloud: said while choosing and after, and never promised as the backup", async () => {
    const onMac = { ...TEX_CARD, harness: "codex" };
    expect(backupWords(answersOf(onMac), "Finance", [MAC])).toBe("If Nora's Mac is offline, Finance uses Tex's models. Codex isn't available on Context cloud yet.");
    expect(backupWords(answersOf({ system: "tex", harness: "antigravity", runs_on: "cloudflare" }), "Finance", [MAC])).toBe("Antigravity isn't available on Context cloud yet. Finance uses Tex's models until it is.");
    expect(backupWords(answersOf({ ...onMac, only_my_computers: "on" }), "Finance", [MAC])).toBe("If Nora's Mac is offline, Finance waits and tells you.");
    const { container } = await panel({ run: texIO().io, props: onMac });
    await press(one("bot-answers-place", container));
    expect(all("bot-answers-not-in-cloud", container)).toHaveLength(0);
    await press(one("bot-answers-place-cloud", container).querySelector("button, [role=button], [tabindex]")!);
    expect(strip(one("bot-answers-not-in-cloud", container).textContent)).toBe("Codex isn't available on Context cloud yet.");
    const claude = (await panel({ run: texIO().io, props: { ...CARD, system: "tex", runs_on: "cloudflare" } })).container;
    await press(one("bot-answers-plan", claude));
    expect(all("bot-answers-not-in-cloud", claude)).toHaveLength(0);
  });

  test("somebody else's bot is read and never changed, and their computer is not looked up in the reader's list", async () => {
    const { container, writes } = await panel({ run: texIO().io, props: { ...TEX_CARD, belongs_to: "@wren" } });
    expect(strip(one("bot-answers-place", container).textContent)).toBe("ComputerOne of their computers");
    expect(strip(one("bot-answers-with", container).textContent)).toBe("Answers withTheir own plan");
    expect(all("bot-answers-only-switch", container)).toHaveLength(0);
    expect(all("bot-panel-pause", container)).toHaveLength(0);
    await press(one("bot-answers-place", container));
    expect(all("bot-answers-place-open", container)).toHaveLength(0);
    expect(writes).toEqual([]);
  });

  test("a colleague's computer, and one still connecting, are never offered; a missing one is said, not guessed", () => {
    const list: OwnComputer[] = [MAC, { id: "wren-1", name: "Wren's PC", state: "online", mine: false }, { id: "new", name: "New Mac", state: "pending", mine: true }];
    expect(placeChoices("mac-1", list).map((each) => each.id)).toEqual(["mac-1", "any", "cloud"]);
    expect(placeWords("gone", list)).toBe("A computer you no longer have");
    expect(placeWords("gone", undefined)).toBe("One computer");
    expect(answeringNow(answersOf({ harness: "claude-code", runs_on: "computer", computer: "mac-1" }), false, [{ ...MAC, state: "offline" }])).toEqual({ tone: "waiting", words: "Nora's Mac is offline" });
  });

  test("a message waits only when nothing may answer it: a backup means it does not", () => {
    const off: OwnComputer[] = [{ ...MAC, state: "offline" }];
    const card = answersOf(TEX_CARD);
    const only = answersOf({ ...TEX_CARD, only_my_computers: "on" });
    expect([waitsNow(card, false, off), waitsNow(only, false, off), waitsNow(only, false, [MAC]), waitsNow(only, false, null), waitsNow(card, true, [MAC]), waitsNow(answersOf({}), false, [MAC])]).toEqual([false, true, false, false, true, true]);
  });

  test("a card written wrong by hand says which setting to choose again", async () => {
    const { container } = await panel({ run: texIO().io, props: { ...TEX_CARD, computer: "not an id" } });
    expect(strip(one("bot-answers-broken", container).textContent)).toBe("Its card can't be read here: Computer. Choose again to fix it.");
    expect(all("bot-answers-next", container)).toHaveLength(0);
  });
});

describe("Work is the work list", () => {
  test("what waits on a person comes first, in words, and a stopped item is not a failed one", () => {
    const items = workItemsOf({ threads: [...THREADS, { id: "t-4", name: "x", state: "failed", reason: "killed-stopped", startedAt: 1 }, { id: "t-5", name: "y", state: "failed", reason: "exit", startedAt: 1 }] })!;
    expect(items.map((each) => each.id).slice(0, 3)).toEqual(["t-2", "t-3", "t-1"]);
    expect(workSummary(items)).toBe("2 waiting on you, 1 working, 1 didn't finish, 1 stopped");
    expect(items.map((each) => workStatus(each).words)).toEqual(["Waiting on you", "Ready to check", "Working", "Stopped", "Didn't finish"]);
    expect(workFact(items[0]!, 5_000)).toMatch(/^Asked /);
    expect(workItemsOf({ on: true })).toBeNull();
    expect(pullLink("acme/app#12")).toEqual({ label: "app #12", url: "https://github.com/acme/app/pull/12" });
  });

  test("words from a bot are bounded and kept to one line", () => {
    const item = workItemsOf({ threads: [{ ...THREADS[1], say: `a\n${"b".repeat(1_900)}`, options: ["Yes", "Yes", "", 4, "c".repeat(81), "d".repeat(80), "two\nlines", "e", "f", "g"] }] })![0]!;
    expect(item.say!.length).toBe(1_000);
    expect(item.say).not.toContain("\n");
    // Too long is left out, never cut: a cut answer sent back is one nobody offered.
    // An answer over two lines is one line in the list itself, wherever it is read (`workList.cjs`), so a tap still sends
    // back the words the list has.
    expect(item.options).toEqual(["Yes", "d".repeat(80), "two lines", "e"]);
  });

  test("answering, approving and stopping each send one act for that item", async () => {
    const { io, acts } = texIO();
    const { container } = await panel({ run: io, props: TEX_CARD });
    await press(one("bot-tab-work", container));
    await press(one("bot-work-t-2", container));
    expect(strip(one("bot-work-t-2-open", container).textContent)).toContain("Which one?");
    await press(one("bot-work-t-2-software", container));
    await press(one("bot-work-t-3", container));
    await press(one("bot-work-t-3-looks-good", container));
    await press(one("bot-work-t-1", container));
    await press(one("bot-work-t-1-stop", container));
    expect(acts).toEqual([
      ["steve-jobs", "t-2", { do: "answer", text: "Software" }],
      ["steve-jobs", "t-3", { do: "approve" }],
      ["steve-jobs", "t-1", { do: "stop" }],
    ]);
  });

  test("a refused act says why on the item and keeps the list", async () => {
    const { io } = texIO();
    const { container } = await panel({ run: { ...io, workAct: async () => ({ error: "It already finished." }) }, props: TEX_CARD });
    await press(one("bot-tab-work", container));
    await press(one("bot-work-t-1", container));
    await press(one("bot-work-t-1-stop", container));
    expect(strip(one("bot-work-t-1-open", container).textContent)).toContain("It already finished.");
  });

  test("somebody else's bot: its work is neither asked for nor drawn, since the gateway gives it to its person alone", async () => {
    const asked: string[] = [];
    const { container } = await panel({ run: { ...texIO().io, work: async (bot) => (asked.push(bot), null) }, props: { ...TEX_CARD, belongs_to: "@wren" } });
    expect(all("bot-work", container)).toHaveLength(0);
    expect(asked).toEqual([]);
  });

  test("nothing in progress, no list to give, and a list that failed are three different things", async () => {
    const shown = async (work: BotRunIO["work"]) => {
      const { container } = await panel({ run: { ...texIO().io, work: work! }, props: TEX_CARD });
      await press(one("bot-tab-work", container));
      await act(async () => undefined);
      return container;
    };
    expect(strip(one("bot-work-empty", await shown(async () => ({ items: [] }))).textContent)).toBe("Nothing in progressWork you give Steve Jobs shows up here.");
    const none = await shown(async () => null);
    expect(all("bot-work-empty", none)).toHaveLength(0);
    expect(all("bot-work", none)).toHaveLength(0);
    await press(one("bot-tab-settings", none));
    expect(all("bot-answers", none)).toHaveLength(1);
    expect(all("bot-work-again", await shown(async () => ({ error: "No answer." })))).toHaveLength(1);
  });

  test("a gateway that does not know the ask gives no list; one that breaks gives an error", async () => {
    const io = (answer: { status: number; body: unknown } | null) => botRunIOOver(async () => answer);
    expect(await io({ status: 400, body: { error: "invalid_request" } }).work!("b")).toBeNull();
    expect(await io({ status: 200, body: { on: false } }).work!("b")).toBeNull();
    expect(await io({ status: 500, body: {} }).work!("b")).toHaveProperty("error");
    expect(await io(null).work!("b")).toHaveProperty("error");
    expect(await io({ status: 200, body: { threads: THREADS } }).work!("b")).toHaveProperty("items");
    expect(await io({ status: 409, body: { error: "refused", message: "It already finished." } }).workAct!("b", "t-1", { do: "stop" })).toEqual({ error: "It already finished." });
    const sent: unknown[] = [];
    await botRunIOOver(async (body) => (sent.push(body), { status: 200, body: { ok: true } })).workAct!("b", "t-2", { do: "answer", text: "Software" });
    expect(sent).toEqual([{ op: "work-act", bot: "b", id: "t-2", do: "answer", text: "Software" }]);
  });
});

test("a server Flash bot exposes its private OpenRouter setup only to its owner", async () => {
  const props = { ...TEX_CARD, only_my_computers: "on", billing: "openrouter-key", model: "deepseek/deepseek-v4.1-flash-1214" };
  const { container } = await panel({ run: texIO().io, props });
  await press(one("bot-run-row-keys", container));
  expect(one("bot-answers-provider", container).textContent).toContain("OpenRouter");
  expect(one("bot-run-key-field", container).getAttribute("type")).toBe("password");
  expect(one("bot-run-value-keys", container).textContent).toBe("None yet");
  await press(one("bot-tab-overview", container));
  expect(one("bot-computer-limit", container).textContent).toContain("Check spend on OpenRouter");
  expect(all("bot-spend-raise", container)).toHaveLength(0);
  const other = await panel({ run: texIO().io, props, me: "@someone" });
  expect(all("bot-run-row-keys", other.container)).toHaveLength(0);
  const plan = await panel({ run: texIO().io, props: TEX_CARD });
  expect(all("bot-run-row-keys", plan.container)).toHaveLength(0);
});

test.each(["tex", "runner"])("the private Flash field on %s validates, retries with Enter and saves without writing the card", async (system) => {
  const props = { ...CARD, ...(system === "tex" ? { system } : {}), runs_on: "computer", computer: "mac-1", only_my_computers: "on", billing: "openrouter-key", model: "deepseek/deepseek-v4.1-flash-1214" };
  const attempts: string[][] = [];
  const run: BotRunIO = {
    ...texIO().io,
    status: async () => ({ ...status("idle", 1), key: { saved: false, billing: null, ends: null } }),
    key: async (bot, billing, value) => {
      attempts.push([bot, billing, value === "fixture" ? "trimmed" : "unexpected"]);
      return attempts.length === 1 ? { error: "Couldn’t save. Try again." } : { ends: "demo" };
    },
  };
  const { container, writes } = await panel({ run, props });
  const click = (id: string) => press(one("bot-run-" + id, container));
  const input = () => one("bot-run-key-field", container) as HTMLInputElement;
  expect(one("bot-run-row-keys", container).textContent).toContain("OpenRouter key");
  if (system === "runner") {
    expect(one("bot-run-value-model", container).textContent).toContain("DeepSeek Flash");
    expect(one("bot-run-computer-note", container).textContent).toContain("off the computer");
  }
  await click("row-keys");
  expect(getComputedStyle(input()).height).toBe("48px");
  await type(input(), "discard");
  await click("keys-cancel");
  await click("row-keys");
  expect(input().value).toBe("");
  await type(input(), "  ");
  await click("keys-save");
  expect(container.textContent).toContain("Paste the new key first.");
  expect(attempts).toHaveLength(0);
  await type(input(), " fixture ");
  await click("keys-save");
  expect(container.textContent).toContain("Couldn’t save. Try again.");
  expect(input().type).toBe("password");
  expect(container.textContent).not.toContain("fixture");
  await act(async () => {
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(attempts).toEqual(Array(2).fill(["steve-jobs", "openrouter-key", "trimmed"]));
  expect(all("bot-run-key-field", container)).toHaveLength(0);
  expect(strip(one("bot-run-value-keys", container).textContent)).toBe("Saved · ••••demo");
  await click("row-keys");
  expect(input().value).toBe("");
  expect(writes).toEqual([]);
});

describe("setup stays in reach", () => {
  test("a hundred finished items stay folded until requested, including a search", async () => {
    const archive = Array.from({ length: 100 }, (_, index) => ({ id: "t-" + index, name: "Landing page " + index, state: "done", startedAt: index + 1, lastProgressAt: index + 2, endedAt: index + 2 }));
    const { container } = await panel({ run: texIO(archive).io, props: TEX_CARD });
    const go = (name: string) => press(one("bot-tab-" + name, container));
    await go("overview");
    expect(all("bot-work-t-0", container)).toHaveLength(0);
    expect(all("bot-work-t-99", container)).toHaveLength(1);
    expect(container.querySelectorAll("[data-testid^=bot-work-t-]")).toHaveLength(3);
    await go("settings");
    expect(all("bot-work", container)).toHaveLength(0);
    expect(all("bot-answers", container)).toHaveLength(1);
    await go("work");
    expect(all("bot-work-t-99", container)).toHaveLength(0);
    await press(one("bot-finished", container));
    expect(all("bot-work-t-99", container)).toHaveLength(1);
    await press(one("bot-finished", container));
    await type(one("bot-work-search", container) as HTMLInputElement, "landing page 42");
    expect(all("bot-work-t-42", container)).toHaveLength(1);
    expect(all("bot-work-t-99", container)).toHaveLength(0);
  });

  test("reselecting a paid card's current tool never resets billing or model", () => {
    const paid = { ...TEX_CARD, billing: "openrouter-key", model: "deepseek/deepseek-v4.1-flash-1214" };
    expect(answersEdit(paid, { plan: "claude-code" })).toEqual([]);
    expect(answersEdit(paid, { with: "own" })).toEqual([]);
  });
});

test("a dedicated computer previews the provider switch before one save", async () => {
  const { io } = texIO([], [{ ...MAC, os: "Linux", bots: "mine", dedicated: true, canBots: true }]);
  const { container, writes } = await panel({ run: io, props: { ...TEX_CARD, environment: "bot-dev" } });
  await press(one("bot-answers-provider", container));
  await press(one("bot-provider-openrouter-key", container));
  expect(writes).toHaveLength(0);
  expect(container.textContent).toContain("Runs only on your computers");
  await press(one("bot-answers-provider-save", container));
  expect(writes).toHaveLength(1);
  expect(writes[0]![1]).toEqual([["harness", "claude-code"], ["billing", "openrouter-key"], ["model", "deepseek/deepseek-v4.1-flash-1214"], ["only_my_computers", "on"], ["plan", null]]);
});

test("an ordinary laptop shows why OpenRouter cannot be chosen", async () => {
  const { container, writes } = await panel({ run: texIO().io, props: TEX_CARD });
  await press(one("bot-answers-provider", container));
  expect(one("bot-provider-openrouter-key", container).getAttribute("aria-disabled")).toBe("true");
  expect(container.textContent).toContain("dedicated Linux computer");
  await press(one("bot-answers-provider-save", container));
  expect(writes).toHaveLength(0);
});

test("legacy Flash billing does not claim OpenRouter is selected", async () => {
  const props = { ...TEX_CARD, only_my_computers: "on", billing: "deepseek-key", model: "deepseek-flash" };
  const { container } = await panel({ run: texIO().io, props });
  expect(one("bot-answers-provider", container).textContent).toContain("Legacy");
  expect(one("bot-run-row-keys", container).textContent).not.toContain("OpenRouter");
});
