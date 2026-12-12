/**
 * @jest-environment jsdom
 */

/**
 * A BOT'S RUN AND SPEND FOLD INTO ITS PANEL, BEHIND THE BOT RUNNER FLAG.
 *
 * `projects/bot-runner` (SUPA-208): the status card shows what the bot spent today against its daily limit, in dollars
 * only, with Raise for today and the tokens read-only; Setup gets Harness, Model, Billing, Runs on and Keys, each
 * edited in place and written to the card; "+ Add a bot" opens its steps in the panel. With the flag off (no run IO
 * handed in), the panel draws nothing new.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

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

import { BotPanel } from "../features/console/files/folderPage/areas/BotPanel";
import { BotsPage } from "../features/console/files/folderPage/areas/BotsPage";
import { BotLookupsScope, botLookups } from "../features/console/files/folderPage/areas/botHealth";
import { botsOf } from "../features/console/files/folderPage/areas/bots";
import { runEdit, spendOf, type RunHealth, type RunStatus } from "../features/console/files/folderPage/areas/runSetup";
import { botRunIOOver, runStatusOf, type BotRunIO } from "../features/console/files/folderPage/areas/useBotRunIO";
import type { ListNote } from "../features/console/files/listBlock/model";
import type { PropertyChanges } from "../features/console/files/folderPage/useFolderPage";
import { runSettings } from "@context/shared/src/botRunner.cjs";
import { all, one, press, strip, type } from "./projectPage/fixtures";

const unmounts: Array<() => void> = [];
afterEach(() => {
  while (unmounts.length > 0) unmounts.pop()!();
});

const CARD = { holder: "Steve Jobs", kind: "agent", bot: "claude", belongs_to: "@nora", runs_on: "cloudflare", harness: "claude-code", model: "claude-sonnet-5-5", billing: "subscription", plan: "max-20x", daily_limit: "10" };
const notesWith = (props: Record<string, string>): ListNote[] => [
  { path: "areas/about.md", properties: { agents: ["Steve Jobs"] } },
  { path: "bots/steve-jobs/about.md", properties: props },
];

const status = (state: "idle" | "paused", spentUsd: number, health: RunHealth = { ok: true }): RunStatus => ({
  on: true,
  run: { state, spentUsd, raisedUsd: 0, tokensIn: 1_200_000, tokensOut: 80_000, runsToday: 3, lastRunAt: null, lastError: null, health },
  key: { saved: true, billing: "subscription", ends: "x7Qa" },
});

function fakeIO(answer: RunStatus): BotRunIO & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    status: async (bot) => (calls.push(["status", bot]), answer),
    raise: async (bot) => (calls.push(["raise", bot]), { raisedUsd: 5 }),
    key: async (bot, billing, secret) => (calls.push(["key", bot, billing, secret]), { ends: secret.slice(-4) }),
    loginStart: async (bot) => (calls.push(["login-start", bot]), { loginId: "l1", url: "about:blank" }),
    loginFinish: async (bot, loginId, code) => (calls.push(["login-finish", bot, loginId, code]), { ends: "abcd" }),
    secrets: async (bot, environment) => (calls.push(["secrets", bot, environment]), { secrets: [{ environment, host: "registry.npmjs.org", header: "Authorization", scheme: "Bearer" }] }),
    saveSecret: async (bot, secret) => (calls.push(["secret", bot, secret]), { host: secret.host }),
    removeSecret: async (bot, environment, host) => (calls.push(["secret-remove", bot, environment, host]), { removed: true }),
  };
}

async function render(element: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const lookups = botLookups([], { week: "2026-12-07", routines: [], usage: [], checks: [] }, Date.now());
  await act(async () => root.render(createElement(BotLookupsScope, { lookups, children: element })));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return container;
}

async function panel(options: { run?: BotRunIO; props?: Record<string, string>; me?: string } = {}) {
  const writes: Array<[string, PropertyChanges]> = [];
  const notes = notesWith(options.props ?? CARD);
  const bot = botsOf("areas", notes, options.me ?? "@nora")[0]!;
  const container = await render(
    createElement(BotPanel, {
      bot,
      root: "areas",
      notes,
      conversations: [],
      threads: new Map(),
      width: 360,
      canEdit: true,
      me: options.me ?? "@nora",
      faceOf: () => ({ kind: "person" as const, name: "Nora" }),
      label: (owner: string) => owner,
      chooseMany: async (target: string, changes: PropertyChanges) => (writes.push([target, changes]), null),
      open: () => undefined,
      onClose: () => undefined,
      ...(options.run === undefined ? {} : { run: options.run }),
    }),
  );
  return { container, writes };
}

describe("the gateway's answers", () => {
  test("a status is read as the page draws it, and on: false draws nothing new", () => {
    expect(runStatusOf({ on: false })).toEqual({ on: false });
    expect(runStatusOf({ nope: true })).toBeNull();
    const read = runStatusOf({ on: true, run: { state: "paused", spentUsd: 10, raisedUsd: 0, tokensIn: 5, tokensOut: 1, runsToday: 2, lastRunAt: null, lastError: null }, key: { saved: true, billing: "anthropic-key", ends: "k2Lm" } });
    expect(read).toMatchObject({ on: true, run: { state: "paused", spentUsd: 10 }, key: { saved: true, ends: "k2Lm" } });
    // A runner from before health reads ok; one that says it is not keeps its why and its words.
    expect(read?.on === true && read.run.health).toEqual({ ok: true });
    const sick = runStatusOf({ on: true, run: { state: "idle", health: { ok: false, why: "failing", words: "Its last 3 runs failed." } }, key: {} });
    expect(sick?.on === true && sick.run.health).toEqual({ ok: false, why: "failing", words: "Its last 3 runs failed." });
  });

  test("each op posts its body, and a refusal says the gateway's words", async () => {
    const bodies: unknown[] = [];
    const io = botRunIOOver(async (body) => {
      bodies.push(body);
      return body.op === "key" ? { status: 409, body: { error: "refused", message: "That key was refused by Anthropic." } } : { status: 200, body: { ok: true, raisedUsd: 5 } };
    });
    expect(await io.raise("steve-jobs")).toEqual({ raisedUsd: 5 });
    expect(await io.key("steve-jobs", "anthropic-key", "sk-test")).toEqual({ error: "That key was refused by Anthropic." });
    expect(bodies).toEqual([{ op: "raise", bot: "steve-jobs" }, { op: "key", bot: "steve-jobs", billing: "anthropic-key", secret: "sk-test" }]);
  });

  test("an environment's network secrets are listed by host, saved and removed through the gateway", async () => {
    const bodies: unknown[] = [];
    const io = botRunIOOver(async (body) => {
      bodies.push(body);
      if (body.op === "secrets") return { status: 200, body: { secrets: [{ environment: "web", host: "api.example.com", header: "x-api-key", scheme: "", value: "never-read" }] } };
      if (body.op === "secret") return { status: 200, body: { ok: true, host: "api.example.com", header: "Authorization", scheme: "Bearer" } };
      return { status: 200, body: { ok: true, removed: true } };
    });
    expect(await io.secrets("steve-jobs", "web")).toEqual({ secrets: [{ environment: "web", host: "api.example.com", header: "x-api-key", scheme: "" }] });
    expect(await io.saveSecret("steve-jobs", { environment: "web", host: "api.example.com", secret: "net-value" })).toEqual({ host: "api.example.com" });
    expect(await io.removeSecret("steve-jobs", "web", "api.example.com")).toEqual({ removed: true });
    expect(bodies).toEqual([
      { op: "secrets", bot: "steve-jobs", environment: "web" },
      { op: "secret", bot: "steve-jobs", environment: "web", host: "api.example.com", secret: "net-value" },
      { op: "secret-remove", bot: "steve-jobs", environment: "web", host: "api.example.com" },
    ]);
  });
});

describe("spend, in dollars only", () => {
  test("a subscription's spend is estimated; a raise is today's only", () => {
    const run = runSettings(CARD);
    const now = status("idle", 4.2).on === true ? (status("idle", 4.2) as Extract<RunStatus, { on: true }>).run : null;
    const spend = spendOf(run, now!);
    expect(spend).toMatchObject({ spent: "$4.20", of: "of $10 today, estimated", limit: "$10", pct: 42, atLimit: false, tokens: "1.2M in · 80K out · read-only, input + output" });
    const raised = spendOf(run, { ...now!, raisedUsd: 5 });
    expect(raised).toMatchObject({ of: "of $15 today, estimated", limit: "$15 today, then $10", raised: true });
    expect(spendOf({ ...run, billing: "anthropic-key" }, now!).of).toBe("of $10 today");
  });

  test("Runs on refuses Cloudflare for any harness but Claude Code", () => {
    const run = runSettings({ ...CARD, runs_on: "self-hosted" });
    expect(runEdit(run, { harness: "hermes", runsOn: "cloudflare" })).toHaveProperty("error");
    expect(runEdit(run, { runsOn: "cloudflare" })).toEqual({ changes: [["runs_on", "cloudflare"]] });
    // A key billing drops the plan and moves to a model it pays for.
    expect(runEdit(run, { billing: "deepseek-key" })).toEqual({ changes: [["model", "deepseek-flash"], ["billing", "deepseek-key"], ["plan", null]] });
  });
});

describe("the panel", () => {
  test("with the flag off it draws nothing new", async () => {
    const { container } = await panel();
    expect(all("bot-spend", container)).toHaveLength(0);
    expect(all("bot-run-rows", container)).toHaveLength(0);
  });

  test("with the runner off on the server it draws nothing new either", async () => {
    const io = fakeIO({ on: false });
    const { container } = await panel({ run: io });
    expect(io.calls).toEqual([["status", "steve-jobs"]]);
    expect(all("bot-spend", container)).toHaveLength(0);
    expect(all("bot-run-rows", container)).toHaveLength(0);
  });

  test("the spend block says today's amounts, and Raise for today raises it", async () => {
    const io = fakeIO(status("idle", 4.2));
    const { container } = await panel({ run: io });
    expect(strip(one("bot-spend-amount", container).textContent)).toBe("$4.20");
    expect(strip(one("bot-spend-of", container).textContent)).toBe("of $10 today, estimated");
    expect(strip(one("bot-spend-tokens", container).textContent)).toBe("1.2M in · 80K out · read-only, input + output");
    await press(one("bot-spend-raise", container));
    expect(io.calls).toContainEqual(["raise", "steve-jobs"]);
    expect(strip(one("bot-spend-raised", container).textContent)).toBe("Raised for today");
    expect(strip(one("bot-spend-limit", container).textContent)).toBe("Daily limit$15 today, then $10");
  });

  test("paused at its limit, it says so; someone else's bot reads its spend without Raise or Setup rows", async () => {
    const { container } = await panel({ run: fakeIO(status("paused", 10)) });
    expect(strip(one("bot-run-paused", container).textContent)).toBe("Paused at limit, owner mailed");
    const theirs = await panel({ run: fakeIO(status("idle", 1)), me: "@tess" });
    expect(all("bot-spend", theirs.container)).toHaveLength(1);
    expect(all("bot-spend-raise", theirs.container)).toHaveLength(0);
    expect(all("bot-run-rows", theirs.container)).toHaveLength(0);
  });

  test("the daily limit is edited in place and written to the card", async () => {
    const { container, writes } = await panel({ run: fakeIO(status("idle", 4.2)) });
    await press(one("bot-spend-limit-edit", container));
    await type(one("bot-spend-limit-field", container), "25");
    await press(one("bot-spend-limit-save", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["daily_limit", "25"]]]]);
  });

  test("Mail batch shows the card's window (15 min when it has none) and writes batch_minutes; out of range is refused", async () => {
    const { container, writes } = await panel({ run: fakeIO(status("idle", 0)) });
    expect(strip(one("bot-run-value-batch", container).textContent)).toBe("15 min");
    await press(one("bot-run-row-batch", container));
    expect(strip(one("bot-run-editor-batch", container).textContent)).toContain("A message from a person starts the run at once.");
    await type(one("bot-run-batch-field", container), "45");
    await press(one("bot-run-batch-save", container));
    expect(writes).toEqual([]);
    expect(strip(one("bot-run-editor-batch", container).textContent)).toContain("Use a whole number from 1 to 30.");
    // The field itself carries the error: red edge, aria-invalid, and the message once.
    expect(one("bot-run-batch-field", container).getAttribute("aria-invalid")).toBe("true");
    expect(strip(one("bot-run-editor-batch", container).textContent).split("Use a whole number").length).toBe(2);
    await type(one("bot-run-batch-field", container), "5");
    await press(one("bot-run-batch-save", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["batch_minutes", "5"]]]]);

    const set = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, batch_minutes: "5" } });
    expect(strip(one("bot-run-value-batch", set.container).textContent)).toBe("5 min");
    // A self-hosted bot batches nothing here, so it has no such row.
    const self = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, runs_on: "self-hosted" } });
    expect(all("bot-run-row-batch", self.container)).toHaveLength(0);
  });

  test("picking a model and saving writes the card's model line", async () => {
    const { container, writes } = await panel({ run: fakeIO(status("idle", 4.2)) });
    expect(strip(one("bot-run-value-model", container).textContent)).toBe("Claude Sonnet 5.5");
    await press(one("bot-run-row-model", container));
    expect(strip(one("bot-run-editor-model", container).textContent)).toContain("Price per 1M tokens, in / out");
    await press(one("bot-run-model-claude-opus-5-5", container));
    await press(one("bot-run-model-save", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["model", "claude-opus-5-5"]]]]);
  });

  test("Runs on offers Cloudflare only to Claude Code", async () => {
    const { container } = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, runs_on: "self-hosted", harness: "hermes" } });
    await press(one("bot-run-row-runs_on", container));
    expect(one("bot-run-runs-on-cloudflare", container).getAttribute("aria-disabled")).toBe("true");
    expect(strip(one("bot-run-cloud-only", container).textContent)).toBe("Cloudflare runs Claude Code only for now");
  });

  test("a new key goes to the gateway, never to the card", async () => {
    const io = fakeIO(status("idle", 0));
    const { container, writes } = await panel({ run: io });
    await press(one("bot-run-row-keys", container));
    await type(one("bot-run-key-field", container), "sk-ant-new-key-9Zz1");
    await press(one("bot-run-keys-save", container));
    expect(io.calls).toContainEqual(["key", "steve-jobs", "subscription", "sk-ant-new-key-9Zz1"]);
    expect(writes).toEqual([]);
    expect(strip(one("bot-run-value-keys", container).textContent)).toBe("••••9Zz1");
  });

  test("a bot that needs its person says why in one plain line; a healthy one says nothing new", async () => {
    const words = "It can't run: it has no model sign-in for its billing, so connect one under Billing in its panel.";
    const { container } = await panel({ run: fakeIO(status("idle", 0, { ok: false, why: "no sign-in", words })) });
    expect(strip(one("bot-run-health", container).textContent)).toBe(words);
    const fine = await panel({ run: fakeIO(status("idle", 0)) });
    expect(all("bot-run-health", fine.container)).toHaveLength(0);
  });

  test("Environment names the card's environment, writes its line, and its network secrets go to the gateway, never the card", async () => {
    const io = fakeIO(status("idle", 0));
    const { container, writes } = await panel({ run: io });
    expect(strip(one("bot-run-value-environment", container).textContent)).toBe("None");
    await press(one("bot-run-row-environment", container));
    await type(one("bot-run-environment-name", container), "web");
    await press(one("bot-run-environment-save", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["environment", "web"]]]]);

    const set = await panel({ run: io, props: { ...CARD, environment: "web" } });
    expect(strip(one("bot-run-value-environment", set.container).textContent)).toBe("web");
    await press(one("bot-run-row-environment", set.container));
    expect(io.calls).toContainEqual(["secrets", "steve-jobs", "web"]);
    expect(strip(one("bot-run-environment-secrets", set.container).textContent)).toContain("registry.npmjs.org");
    await type(one("bot-run-environment-host", set.container), "api.example.com");
    await type(one("bot-run-environment-value", set.container), "net-value-123456789012345");
    await press(one("bot-run-environment-save", set.container));
    expect(io.calls).toContainEqual(["secret", "steve-jobs", { environment: "web", host: "api.example.com", secret: "net-value-123456789012345" }]);
    expect(set.writes).toEqual([]);
    await press(one("bot-run-row-environment", set.container));
    await press(one("bot-run-environment-remove-registry.npmjs.org", set.container));
    expect(io.calls).toContainEqual(["secret-remove", "steve-jobs", "web", "registry.npmjs.org"]);

    // A bad name is refused before anything is written; a self-hosted bot has no such row.
    const bad = await panel({ run: io });
    await press(one("bot-run-row-environment", bad.container));
    await type(one("bot-run-environment-name", bad.container), "Web Env");
    await press(one("bot-run-environment-save", bad.container));
    expect(bad.writes).toEqual([]);
    const self = await panel({ run: io, props: { ...CARD, runs_on: "self-hosted" } });
    expect(all("bot-run-row-environment", self.container)).toHaveLength(0);
  });

  test("on Cloudflare its webhook and setup prompt are left out", async () => {
    const { container } = await panel({ run: fakeIO(status("idle", 0)) });
    expect(all("bot-setup-way-webhook", container)).toHaveLength(0);
    const self = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, runs_on: "self-hosted" } });
    expect(all("bot-setup-way-webhook", self.container)).toHaveLength(1);
  });
});

describe("the Bots page list", () => {
  const page = (io: BotRunIO, me = "@nora") =>
    render(
      createElement(BotsPage, {
        root: "areas",
        notes: notesWith(CARD),
        compact: true,
        canEdit: true,
        me,
        faceOf: () => ({ kind: "person" as const, name: "Nora" }),
        label: (owner: string) => owner,
        chooseMany: async () => null,
        open: () => undefined,
        run: io,
      }),
    );

  test("its own Cloudflare bot that needs it says Needs you under its name", async () => {
    const container = await page(fakeIO(status("idle", 0, { ok: false, why: "failing", words: "Its last 3 runs failed." })));
    expect(strip(one("areas-bot-needs-Steve Jobs", container).textContent)).toBe("Needs you");
    expect(one("areas-bot-Steve Jobs", container).getAttribute("aria-label")).toContain("Needs you");
  });

  test("a healthy bot, or someone else's, has no such line and asks the runner nothing", async () => {
    expect(all("areas-bot-needs-Steve Jobs", await page(fakeIO(status("idle", 0))))).toHaveLength(0);
    const io = fakeIO(status("idle", 0, { ok: false, why: "failing", words: "x" }));
    expect(all("areas-bot-needs-Steve Jobs", await page(io, "@tess"))).toHaveLength(0);
    expect(io.calls).toEqual([]);
  });
});

describe("Add a bot in the panel", () => {
  test("its steps write the card's run lines through addBot, then seal its key for the new mail name", async () => {
    const io = fakeIO(status("idle", 0));
    const added: unknown[][] = [];
    const container = await render(
      createElement(BotsPage, {
        root: "areas",
        notes: notesWith(CARD),
        compact: true,
        canEdit: true,
        me: "@nora",
        faceOf: () => ({ kind: "person" as const, name: "Nora" }),
        label: (owner: string) => owner,
        chooseMany: async () => null,
        open: () => undefined,
        addBot: async (name: string, whose: string, app: string, extra?: PropertyChanges) => (added.push([name, whose, app, extra]), null),
        run: io,
      }),
    );
    await press(one("bots-add", container));
    expect(strip(one("add-bot-step-count", container).textContent)).toBe("Step 1 of 8");
    await type(one("add-bot-name", container), "Ledger");
    await press(one("add-bot-next", container));
    await press(one("add-bot-next", container)); // Harness: Claude Code
    await press(one("add-bot-next", container)); // Model: Sonnet
    await press(one("add-bot-billing-anthropic-key", container));
    await press(one("add-bot-next", container));
    expect(strip(one("add-bot-step-name", container).textContent)).toBe("Anthropic API key");
    await type(one("add-bot-key", container), "sk-ant-ledger-4242");
    await press(one("add-bot-next", container));
    await press(one("add-bot-next", container)); // $10 a day
    await press(one("add-bot-next", container)); // Cloudflare
    await press(one("add-bot-create", container));
    expect(added).toEqual([
      ["Ledger", "@nora", "Claude Code", [["runs_on", "cloudflare"], ["harness", "claude-code"], ["model", "claude-sonnet-5-5"], ["billing", "anthropic-key"], ["plan", null], ["daily_limit", "10"], ["role", null]]],
    ]);
    expect(io.calls).toContainEqual(["key", "ledger", "anthropic-key", "sk-ant-ledger-4242"]);
    expect(strip(one("add-bot-created", container).textContent)).toBe("Ledger is added.");
  });

  test("with the flag off, + Add a bot opens today's inline form", async () => {
    const container = await render(
      createElement(BotsPage, {
        root: "areas",
        notes: notesWith(CARD),
        compact: true,
        canEdit: true,
        me: "@nora",
        faceOf: () => ({ kind: "person" as const, name: "Nora" }),
        label: (owner: string) => owner,
        chooseMany: async () => null,
        open: () => undefined,
        addBot: async () => null,
      }),
    );
    await press(one("bots-add", container));
    expect(all("area-panel-add-bot", container)).toHaveLength(1);
    expect(all("add-bot-panel", container)).toHaveLength(0);
  });
});

describe("Add a bot keeps its created step across a reload", () => {
  test("remembers the step without the secret, and forgets it on close", () => {
    const { addMemoryOf, rememberAdd } = require("../features/console/files/folderPage/areas/addBotMemory");
    const { START_DRAFT } = require("../features/console/files/folderPage/areas/runSetup");
    rememberAdd("bots", { open: true });
    rememberAdd("bots", { draft: { ...START_DRAFT, name: "Scout", secret: "sk-test-not-real" }, done: { mail: "scout", connected: true, problem: null } });
    expect(addMemoryOf("bots").done?.mail).toBe("scout");
    expect(addMemoryOf("bots").draft?.secret).toBe("");
    rememberAdd("bots", { open: false, draft: null, done: null });
    expect(addMemoryOf("bots").open).toBe(false);
    expect(addMemoryOf("bots").done).toBeNull();
  });
});
