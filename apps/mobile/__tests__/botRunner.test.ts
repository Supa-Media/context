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

import { BotsPage } from "../features/console/files/folderPage/areas/BotsPage";
import { runEdit, runOfCard, spendOf, type RunStatus } from "../features/console/files/folderPage/areas/runSetup";
import { botRunIOOver, runStatusOf, setupTimeout } from "../features/console/files/folderPage/areas/useBotRunIO";
import { forgetOpenRouterModels } from "../features/console/files/folderPage/areas/OpenRouterPicker";
import type { PropertyChanges } from "../features/console/files/folderPage/useFolderPage";
import { CARD, fakeIO, notesWith, page, panel, render, status } from "./botRunner/fixtures";
import { runSettings } from "@context/shared/src/botRunner.cjs";
import { all, one, press, strip, type } from "./projectPage/fixtures";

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

test("Setup shows an unfamiliar saved Codex model without substituting the local default", async () => {
  const props = { ...CARD, harness: "codex", model: "gpt-9.9-example" };
  const { container } = await panel({ props, run: fakeIO(status("idle", 0)) });
  expect(one("bot-run-value-model", container).textContent).toBe(props.model);
  const card = runOfCard(props, "codex");
  expect(runEdit(card, { batchMinutes: 30 })).toEqual({ changes: [["batch_minutes", "30"]] });
  expect(runEdit(card, { model: "gpt-9.9-other" })).toHaveProperty("error");
});

test("Setup uses the saved server model for the heading and test while Claude finishes", async () => {
  const props = { ...CARD, harness: "codex", model: "gpt-5.4" };
  const current = runSettings({ ...props, model: "gpt-6.3-astra" });
  const tested: unknown[] = [];
  const { container, writes } = await panel({ props, run: {
    ...fakeIO(status("idle", 0)),
    managed: async data => {
      if (data.op === "status") return { revision: "r", connected: true, current, active: { harness: "claude-code", model: "claude-haiku-5-5" } };
      if (data.op === "models") return { models: ["gpt-5.4", current.model] };
      tested.push(data.model);
      return { testId: "demo", revision: "r" };
    },
  } });
  await press(one("bot-run-row-model", container));
  expect(one("bot-run-value-model", container).textContent).toBe("GPT-6.3 Astra");
  expect(container.textContent).toContain("Running now · Claude Haiku 5.5");
  await press(one("managed-apply", container));
  expect(tested).toEqual([current.model]);
  expect(writes).toEqual([]);
});

test("Setup keeps Claude active until a successful Codex test is applied", async () => {
  const io = fakeIO(status("idle",0));
  const operations:string[] = [];
  const saved = runSettings({...CARD,harness:"codex",model:"gpt-5.4-mini",billing:"subscription"});
  const {container,writes} = await panel({run:{...io,managed:async data=>{
    operations.push(String(data.op));
    if(data.op==="status") return {revision:"r1",connected:true};
    if(data.op==="models") return {models:["gpt-5.4","gpt-5.4-mini"]};
    if(data.op==="test") {
      expect(data.model).toBe("gpt-5.4-mini");
      return {testId:"demo",revision:"r1"};
    }
    expect(data.testId).toBe("demo");
    return {current:saved};
  }}});
  await press(one("bot-run-row-harness",container));
  await press(one("managed-model-gpt-5.4-mini",container));
  await press(one("managed-apply",container));
  expect(one("bot-run-value-harness",container).textContent).toBe("Claude Code");
  await press(one("managed-apply",container));
  expect(one("bot-run-value-harness",container).textContent).toBe("Codex");
  expect(one("bot-run-value-model",container).textContent).toBe("GPT-5.4 mini");
  expect(one("bot-run-value-billing",container).textContent).toBe("ChatGPT subscription");
  expect(operations).toEqual(["status","models","test","switch"]);
  expect(writes).toEqual([]);
});

test("a shared-only bot tests and switches provider without being asked to sign in with ChatGPT", async () => {
  const io = fakeIO(status("idle", 0));
  const operations: unknown[][] = [];
  const current = runSettings(CARD);
  const saved = runSettings({ ...CARD, harness: "codex", model: "gpt-5.4-mini", billing: "subscription" });
  const shared = { claude: { count: 2, healthy: 2, nextAt: null }, codex: { count: 2, healthy: 2, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
  const own = { claude: false, codex: false, google: false };
  const { container } = await panel({ props: { ...CARD, environment: "bot-dev" }, run: { ...io, managed: async data => {
    operations.push([data.op, data.harness, data.model]);
    if (data.op === "status") return { revision: "r1", connected: false, current, previous: "claude-sonnet-5-5", shared, own, environment: "bot-dev", canChange: true };
    if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
    if (data.op === "test") return { testId: "demo", revision: "r1", harness: "codex", model: data.model, tries: [{ id: "codex", name: "Codex", harness: "codex", model: data.model }, { id: "claude", name: "Claude Code", harness: "claude-code" }], cardHadFallbacks: false, sharedOnly: true, oldMain: "claude", newMain: "codex" };
    return { ok: true, current: saved };
  } } });
  await press(one("bot-run-row-harness", container));
  expect(strip(container.textContent)).not.toContain("Sign in with ChatGPT");
  expect(strip(container.textContent)).toContain("Uses the shared ChatGPT logins in bot-dev (2).");
  expect(strip(container.textContent)).toContain("Testing uses a small amount of a shared ChatGPT plan.");
  await press(one("managed-model-gpt-5.4-mini", container));
  await press(one("managed-apply", container));
  expect(strip(container.textContent)).toContain("Test passed. From the next run, this bot tries:");
  expect(one("managed-try-codex", container).textContent).toBe("Codex · GPT-5.4 mini");
  expect(one("managed-try-claude", container).textContent).toBe("Claude Code");
  expect(one("managed-backup-note", container).textContent).toBe("Claude Code becomes the backup: if Codex can’t run, this bot tries it next.");
  expect(one("managed-plan-note", container).textContent).toBe("Its work will count against the shared ChatGPT plans first.");
  expect(document.activeElement).toBe(one("managed-apply", container));
  await press(one("managed-apply", container));
  expect(one("managed-done", container).textContent).toBe("Codex · GPT-5.4 mini on the next run.");
  expect(operations).toEqual([["status", "codex", undefined], ["models", "codex", undefined], ["test", "codex", "gpt-5.4-mini"], ["switch", undefined, undefined]]);
});

test("with its own sign-in and no fallbacks line, the test lists no backup and no shared line is shown", async () => {
  const io = fakeIO(status("idle", 0));
  const current = runSettings(CARD);
  const shared = { claude: { count: 2, healthy: 2, nextAt: null }, codex: { count: 2, healthy: 2, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
  const own = { claude: true, codex: true, google: false };
  const { container } = await panel({ props: { ...CARD, environment: "bot-dev" }, run: { ...io, managed: async data => {
    if (data.op === "status") return { revision: "r1", connected: true, current, previous: "claude-sonnet-5-5", shared, own, environment: "bot-dev", canChange: true };
    if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
    if (data.op === "test") return { testId: "demo", revision: "r1", harness: "codex", model: data.model, tries: [{ id: "codex", name: "Codex", harness: "codex", model: data.model }], cardHadFallbacks: false, sharedOnly: false, oldMain: "claude", newMain: "codex" };
    return { ok: true, current: runSettings({ ...CARD, harness: "codex", model: "gpt-5.4", billing: "subscription" }) };
  } } });
  await press(one("bot-run-row-harness", container));
  expect(strip(container.textContent)).toContain("ChatGPT connected");
  expect(strip(container.textContent)).not.toContain("Uses the shared ChatGPT logins");
  await press(one("managed-apply", container));
  expect(one("managed-try-codex", container).textContent).toBe("Codex · GPT-5.4");
  expect(one("managed-backup-note", container).textContent).toBe("No backups. Claude Code will no longer be one, so if Codex can’t run, this bot has nothing else to try.");
  expect(all("managed-plan-note", container)).toHaveLength(0);
});

test("with no shared login it says so, and Add one in Environment opens the Environment row", async () => {
  const io = fakeIO(status("idle", 0));
  const current = runSettings(CARD);
  const shared = { claude: { count: 1, healthy: 1, nextAt: null }, codex: { count: 0, healthy: 0, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
  const own = { claude: false, codex: false, google: false };
  const envs = [{ path: "bots/environments/bot-dev.md", properties: { network: "full" } }];
  const { container } = await panel({ props: { ...CARD, environment: "bot-dev" }, notes: envs, run: { ...io, managed: async data =>
    data.op === "status" ? { revision: "r1", connected: false, current, previous: "claude-sonnet-5-5", shared, own, environment: "bot-dev", canChange: true } : { error: "unexpected" }
  } });
  await press(one("bot-run-row-harness", container));
  expect(strip(container.textContent)).toContain("No shared ChatGPT login in bot-dev yet.");
  expect(strip(container.textContent)).not.toContain("Sign in with ChatGPT");
  expect(all("managed-own-signin", container)).toHaveLength(1);
  await press(one("managed-add-environment", container));
  expect(all("bot-run-editor-environment", container)).toHaveLength(1);
});

test("when every shared login has hit its limit, it says when to try again and offers Try again", async () => {
  const io = fakeIO(status("idle", 0));
  const current = runSettings(CARD);
  const retryAt = Date.UTC(2026, 11, 30, 20, 10, 0);
  const shared = { claude: { count: 1, healthy: 1, nextAt: null }, codex: { count: 1, healthy: 0, nextAt: retryAt }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
  const own = { claude: false, codex: false, google: false };
  const { container } = await panel({ props: { ...CARD, environment: "bot-dev" }, run: { ...io, managed: async data => {
    if (data.op === "status") return { revision: "r1", connected: false, current, previous: "claude-sonnet-5-5", shared, own, environment: "bot-dev", canChange: true };
    if (data.op === "models") return { error: "The shared ChatGPT logins have hit their limits.", retryAt };
    return { error: "unexpected" };
  } } });
  await press(one("bot-run-row-harness", container));
  const clock = new Date(retryAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  expect(one("managed-error", container).textContent).toBe(`The shared ChatGPT logins have hit their limits. Try again after ${clock}.`);
  expect(one("managed-apply", container).textContent).toBe("Try again");
  expect(all("managed-model-gpt-5.4", container)).toHaveLength(0);
});

test("a refused save keeps the chosen provider and model and reloads the Current line", async () => {
  const io = fakeIO(status("idle", 0));
  const current = runSettings(CARD);
  const changed = runSettings({ ...CARD, harness: "codex", model: "gpt-5.4-mini" });
  const shared = { claude: { count: 2, healthy: 2, nextAt: null }, codex: { count: 2, healthy: 2, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
  const own = { claude: false, codex: false, google: false };
  let statusCalls = 0;
  const { container } = await panel({ props: { ...CARD, environment: "bot-dev" }, run: { ...io, managed: async data => {
    if (data.op === "status") {
      statusCalls += 1;
      return { revision: statusCalls === 1 ? "r1" : "r2", connected: false, current: statusCalls === 1 ? current : changed, previous: "claude-sonnet-5-5", shared, own, environment: "bot-dev", canChange: true };
    }
    if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
    if (data.op === "test") return { testId: "demo", revision: "r1", harness: "codex", model: data.model, tries: [{ id: "codex", name: "Codex", harness: "codex", model: data.model }], cardHadFallbacks: true, sharedOnly: true, oldMain: "claude", newMain: "codex" };
    if (data.op === "switch") return { error: "This bot's setup changed. Check the current provider, then test again." };
    return { error: "unexpected" };
  } } });
  await press(one("bot-run-row-harness", container));
  await press(one("managed-model-gpt-5.4-mini", container));
  await press(one("managed-apply", container));
  await press(one("managed-apply", container));
  expect(strip(container.textContent)).toContain("Current · Codex · GPT-5.4 mini");
  expect(one("managed-error", container).textContent).toBe("This bot's setup changed. Check the current provider, then test again.");
  expect(one("managed-model-gpt-5.4-mini", container).getAttribute("aria-checked")).toBe("true");
  expect(one("managed-apply", container).textContent).toBe("Test connection");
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

  test("Runs on refuses unsupported Cloudflare harnesses", () => {
    const run = runSettings({ ...CARD, runs_on: "self-hosted" });
    expect(runEdit(run, { harness: "hermes", runsOn: "cloudflare" })).toHaveProperty("error");
    expect(runEdit(run, { runsOn: "cloudflare" })).toEqual({ changes: [["runs_on", "cloudflare"]] });
    // A lent computer is the third place: the card then says which, "any" until one is named (botRunsOnComputer.test.ts).
    expect(runEdit(run, { runsOn: "computer" })).toEqual({ changes: [["runs_on", "computer"], ["computer", "any"]] });
    // A key billing drops the plan and moves to a model it pays for.
    expect(runEdit(run, { billing: "deepseek-key" })).toEqual({ changes: [["model", "deepseek-flash"], ["billing", "deepseek-key"], ["plan", null]] });
  });
});

describe("the panel", () => {
  test("an owner with manual controls sees Wake now, and the request goes once", async () => {
    const live = status("idle", 1);
    if (!live.on) throw new Error();
    const io = fakeIO({ ...live, manual: true });
    const { container } = await panel({ run: io });
    await press(one("bot-panel-wake", container));
    expect(io.calls).toContainEqual(["wake", "steve-jobs"]);
    expect(one("bot-panel-wake", container).textContent).toContain("Waking up");
    const other = await panel({ run: io, me: "@jo" });
    expect(all("bot-panel-wake", other.container)).toHaveLength(0);
    const legacy = await panel({ run: fakeIO(live) });
    expect(all("bot-panel-wake", legacy.container)).toHaveLength(0);
  });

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
    expect(strip(one("bot-spend-of", container).textContent)).toBe("of $10 today");
    // The tokens behind it, and that a subscription's dollars are estimated, show while the limit is being changed.
    expect(all("bot-spend-tokens", container)).toHaveLength(0);
    await press(one("bot-spend-limit-edit", container));
    expect(strip(one("bot-spend-tokens", container).textContent)).toBe("Today: 1.2M in · 80K out · read-only, input + output · estimated");
    await press(one("bot-spend-limit-cancel", container));
    await press(one("bot-spend-raise", container));
    expect(io.calls).toContainEqual(["raise", "steve-jobs"]);
    expect(strip(one("bot-spend-raised", container).textContent)).toBe("Raised for today");
    expect(strip(one("bot-spend-limit", container).textContent)).toBe("Daily limit$15 today, then $10");
  });

  test("paused at its limit, it says so; someone else's bot reads its spend without Raise or Setup rows", async () => {
    const { container } = await panel({ run: fakeIO(status("paused", 10)) });
    expect(strip(one("bot-run-paused", container).textContent)).toBe("Paused at today’s limit, owner mailed");
    expect(strip(one("bot-panel-health", container).textContent)).toBe("Paused at today’s limit, owner mailed");
    const theirs = await panel({ run: fakeIO(status("idle", 1)), me: "@tess" });
    expect(all("bot-spend", theirs.container)).toHaveLength(1);
    expect(all("bot-spend-raise", theirs.container)).toHaveLength(0);
    // Its rows read their values for someone else, and open nothing (UI guide: shown, never hidden without a reason).
    expect(all("bot-run-row-harness", theirs.container)).toHaveLength(1);
    expect(all("bot-run-row-keys", theirs.container)).toHaveLength(0);
    expect(theirs.container.querySelectorAll('[data-testid="bot-run-rows"] [role="button"]')).toHaveLength(0);
  });

  test("its owner can pause it from the head, which writes the card's paused", async () => {
    // Sabotage: write paused anywhere but the bot's own card, or drop the button, and this fails.
    const { container, writes } = await panel({ run: fakeIO(status("idle", 1)) });
    expect(one("bot-panel-pause", container).textContent).toContain("Pause");
    await press(one("bot-panel-pause", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["paused", "true"]]]]);
    const other = await panel({ run: fakeIO(status("idle", 1)), me: "@jo" });
    expect(all("bot-panel-pause", other.container)).toHaveLength(0);
  });

  test("in the office its seat is mailed from the panel, and its seats and powers open in place (Dev2, 2026-12-16: \"position first\")", async () => {
    // Sabotage: send to the bot's id instead of the seat's, and this fails.
    const sent: Array<[string, string]> = [];
    const opened: string[] = [];
    const org = {
      seats: "The seats editor",
      mailSeats: [{ id: "pos-4", title: "DevOps lead" }],
      mailSeat: async (to: string, text: string) => (sent.push([to, text]), { path: "inbox/mail/direct/pos-1--pos-4.md" }),
    };
    const { container } = await panel({ org, run: fakeIO(status("idle", 1)), open: (path) => opened.push(path) });
    await type(one("bot-panel-seat-input", container), "Check the deploy");
    await press(one("bot-panel-seat-send", container));
    expect(sent).toEqual([["pos-4", "Check the deploy"]]);
    await press(one("bot-panel-seat-open", container));
    expect(opened).toEqual(["inbox/mail/direct/pos-1--pos-4.md"]);
    expect(container.textContent).not.toContain("The seats editor");
    await press(one("bot-panel-seats", container));
    expect(container.textContent).toContain("The seats editor");
    // The Bots page hands no org: no seat to mail, and no seats to change.
    const plain = await panel({ run: fakeIO(status("idle", 1)) });
    expect(all("bot-panel-seat-input", plain.container)).toHaveLength(0);
    expect(all("bot-panel-seats", plain.container)).toHaveLength(0);
  });

  test("a seat mail the gateway refuses says why, in words", async () => {
    const org = { seats: null, mailSeats: [{ id: "pos-4", title: "DevOps lead" }], mailSeat: async () => ({ error: "You hold no seat in the published chart, so you can't write as one. Mail the bot directly." }) };
    const { container } = await panel({ org, run: fakeIO(status("idle", 1)) });
    await type(one("bot-panel-seat-input", container), "Hello");
    await press(one("bot-panel-seat-send", container));
    expect(one("bot-panel-seat-problem", container).textContent).toContain("Mail the bot directly");
  });

  test("on a phone every run row (Harness to Keys, and Daily limit among them) is 44px tall for touch, like the Setup rows above it; desktop keeps 36px (A-B4 follow-up)", async () => {
    // Urkel scored #780 at 92 but found Harness through Keys still 32 at 390 while Webhook and Works in were 44, so
    // the Setup tab was spaced unevenly on a phone (t_ifcl, 02:51Z Dec 14).
    const heights = async (width: number, me?: string) => {
      // react-native-web reads the window width from the document element on resize.
      Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
      act(() => void window.dispatchEvent(new Event("resize")));
      const { container } = await panel({ run: fakeIO(status("idle", 1)), ...(me ? { me } : {}) });
      // Daily limit sits between Runs on and Environment at 390 (Mock Verifier, #800 at 61c4bd6), so it is read too.
      const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-testid^="bot-run-row-"], [data-testid="bot-spend-limit"]'));
      expect(rows.some((row) => row.dataset.testid === "bot-spend-limit")).toBe(true);
      expect(rows.length).toBeGreaterThan(0);
      return new Set(rows.map((row) => getComputedStyle(row).minHeight));
    };
    try {
      expect(await heights(390)).toEqual(new Set(["44px"]));
      expect(await heights(390, "@tess")).toEqual(new Set(["44px"]));
      expect(await heights(1440)).toEqual(new Set(["36px"]));
    } finally {
      delete (document.documentElement as unknown as { clientWidth?: number }).clientWidth;
      act(() => void window.dispatchEvent(new Event("resize")));
    }
  });

  test("on a phone every row's words are the phone's size, on a computer the tree's, so the panel is never in two sizes", async () => {
    // Settings, Limits and More stayed at 13 under 16 above them once the phone's rows went back to 16 (#1599's review).
    // A trouble line in place of the status stayed at 13 too.
    const trouble = "It can't run: it has no model sign-in for its billing, so connect one under Billing in its panel.";
    const sizes = async (width: number, health?: { ok: false; why: "no sign-in"; words: string }) => {
      Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
      act(() => void window.dispatchEvent(new Event("resize")));
      const { container } = await panel({ run: fakeIO(status("idle", 1, health)) });
      if (health !== undefined) expect(all("bot-run-health-reason", container)).toHaveLength(1);
      if (all("bot-panel-card", container).length === 0) await press(one("bot-tab-settings", container));
      const rows = ["bot-run-row-", "bot-spend-limit", "bot-spend", "bot-panel-card", "bot-panel-tab-", "agent-mail-bot-status", "bot-panel-health"].map((id) => `[data-testid^="${id}"]`).join(", ");
      const words = Array.from(container.querySelectorAll<HTMLElement>(rows)).flatMap((row) => Array.from(row.querySelectorAll<HTMLElement>("*"))).filter((each) => each.children.length === 0 && strip(each.textContent) !== "");
      expect(words.length).toBeGreaterThan(25);
      return new Set(words.map((each) => getComputedStyle(each).fontSize));
    };
    try {
      expect(await sizes(390)).toEqual(new Set(["16px"]));
      expect(await sizes(390, { ok: false, why: "no sign-in", words: trouble })).toEqual(new Set(["16px"]));
      expect(await sizes(1440)).toEqual(new Set(["13px"]));
    } finally {
      delete (document.documentElement as unknown as { clientWidth?: number }).clientWidth;
      act(() => void window.dispatchEvent(new Event("resize")));
    }
  });

  test("the daily limit is edited in place and written to the card", async () => {
    const { container, writes } = await panel({ run: fakeIO(status("idle", 4.2)) });
    await press(one("bot-spend-limit-edit", container));
    await type(one("bot-spend-limit-field", container), "25");
    await press(one("bot-spend-limit-save", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["daily_limit", "25"]]]]);
  });

  test("Helper limit validates whole numbers, edits just the cap and clears the override", async () => {
    const { container, writes } = await panel({ run: fakeIO(status("idle", 0)) });
    expect(strip(one("bot-run-value-helpers", container).textContent)).toBe("6");
    await press(one("bot-run-row-helpers", container));
    for (const invalid of ["0", "21", "23", "1.5", "1e1"]) {
      await type(one("bot-run-helpers-field", container), invalid);
      await press(one("bot-run-helpers-save", container));
      expect(one("bot-run-helpers-field", container).getAttribute("aria-invalid")).toBe("true");
    }
    expect(writes).toEqual([]);
    await type(one("bot-run-helpers-field", container), "5");
    await press(one("bot-run-helpers-save", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["helper_limit", "5"]]]]);
    const set = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, helper_limit: "1" } });
    expect(strip(one("bot-run-value-helpers", set.container).textContent)).toBe("1");
    await press(one("bot-run-row-helpers", set.container));
    await type(one("bot-run-helpers-field", set.container), "");
    await press(one("bot-run-helpers-save", set.container));
    expect(set.writes).toEqual([["bots/steve-jobs/about.md", [["helper_limit", null]]]]);
    const local = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, runs_on: "self-hosted" } });
    expect(all("bot-run-row-helpers", local.container)).toHaveLength(0);
  });

  test("Box reads today's box, its cost per running hour and the helper limit, above Helper limit, and opens nothing (SUPA-241)", async () => {
    const { container } = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, helper_limit: "1" } });
    const box = one("bot-run-value-box", container);
    expect(strip(box.textContent).split(/ · |\n/).map((item) => item.replace(/\u00a0/g, " "))).toEqual(["Standard-1", "4 GiB memory", "0.5 vCPU", "$0.07 per running hour", "1 helper"]);
    // The flag is off, so no badge; the row is read-only for its owner too.
    expect(all("bot-run-box-larger", container)).toHaveLength(0);
    expect(one("bot-run-row-box", container).getAttribute("role")).not.toBe("button");
    const rows = [...container.querySelectorAll('[data-testid^="bot-run-row-"]')].map((row) => row.getAttribute("data-testid"));
    expect(rows.indexOf("bot-run-row-box")).toBe(rows.indexOf("bot-run-row-helpers") - 1);
    const theirs = await panel({ run: fakeIO(status("idle", 0)), me: "@tess" });
    expect(strip(one("bot-run-value-box", theirs.container).textContent)).toMatch(/6\u00a0helpers$/);
    const local = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, runs_on: "self-hosted" } });
    expect(all("bot-run-row-box", local.container)).toHaveLength(0);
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
    expect(strip(one("bot-run-cloud-only", container).textContent)).toBe("Context runs Claude Code, Codex and Google Antigravity");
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

  test("a bot that needs its person says Needs you, why, and one fix for its cause; a healthy one says nothing new", async () => {
    const words = "It can't run: it has no model sign-in for its billing, so connect one under Billing in its panel.";
    const { container } = await panel({ run: fakeIO(status("idle", 0, { ok: false, why: "no sign-in", words })) });
    // Inside the health block, as one line: the red swipe's words, the reason, the fix.
    expect(one("bot-panel-health", container).contains(one("bot-run-health", container))).toBe(true);
    expect(strip(one("bot-run-health-reason", container).textContent)).toBe("Needs you: No model sign-in");
    expect(strip(one("bot-run-health", container).textContent)).toBe("Needs you: No model sign-inReconnect");
    const fine = await panel({ run: fakeIO(status("idle", 0)) });
    expect(all("bot-run-health", fine.container)).toHaveLength(0);
  });

  test("Environment lists No environment and its person's environments, and picking one writes the card's line", async () => {
    const io = fakeIO(status("idle", 0));
    const envs = [{ path: "bots/environments/web-app.md", properties: { network: "allowlist", repos: ["example-org/web", "example-org/shared"] } }];
    const { container, writes } = await panel({ run: io, notes: envs });
    expect(strip(one("bot-run-value-environment", container).textContent)).toBe("No environment");
    await press(one("bot-run-row-environment", container));
    const editor = strip(one("bot-run-editor-environment", container).textContent);
    expect(editor).toContain("No environmentFull network, no repositories");
    expect(editor).toContain("Web appOnly these hosts · 2 repos");
    expect(editor).toContain("Applies on next run");
    await press(one("bot-run-environment-web-app", container));
    await press(one("bot-run-environment-save", container));
    expect(writes).toEqual([["bots/steve-jobs/about.md", [["environment", "web-app"]]]]);

    // A card that names one reads its name as words; No environment clears the line. Secrets never pass the card.
    const set = await panel({ run: io, props: { ...CARD, environment: "web-app" }, notes: envs });
    expect(strip(one("bot-run-value-environment", set.container).textContent)).toBe("Web app");
    await press(one("bot-run-row-environment", set.container));
    await press(one("bot-run-environment--none", set.container));
    await press(one("bot-run-environment-save", set.container));
    expect(set.writes).toEqual([["bots/steve-jobs/about.md", [["environment", null]]]]);
    expect(io.calls.filter(([op]) => op === "secret")).toEqual([]);

    // A self-hosted bot has no such row.
    const self = await panel({ run: io, props: { ...CARD, runs_on: "self-hosted" } });
    expect(all("bot-run-row-environment", self.container)).toHaveLength(0);
    expect(all("bot-run-row-workspace", self.container)).toHaveLength(0);
  });

  test("on Cloudflare its webhook and setup prompt are left out", async () => {
    const { container } = await panel({ run: fakeIO(status("idle", 0)) });
    expect(all("bot-setup-reach", container)).toHaveLength(0);
    const self = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, runs_on: "self-hosted" } });
    // How it is reached is one row, opened to pick (mock v3).
    await press(one("bot-setup-reach", self.container));
    expect(all("bot-setup-way-webhook", self.container)).toHaveLength(1);
  });
});

describe("the Bots page list", () => {
  test("its own Cloudflare bot that needs it says Needs you and why under its name", async () => {
    const container = await page(fakeIO(status("idle", 0, { ok: false, why: "stuck", words: "Its mail has waited 40 minutes and no run has started." })));
    expect(strip(one("areas-bot-needs-Steve Jobs", container).textContent)).toBe("Needs you: Mail waiting 40 min");
    expect(one("areas-bot-Steve Jobs", container).getAttribute("aria-label")).toContain("Needs you, Mail waiting 40 min");
  });

  test("a healthy bot has no such line; someone else's says whom it needs (Dev, 2026-12-27: everyone sees everything)", async () => {
    expect(all("areas-bot-needs-Steve Jobs", await page(fakeIO(status("idle", 0))))).toHaveLength(0);
    const theirs = await page(fakeIO(status("idle", 0, { ok: false, why: "failing", words: "Its last 3 runs failed." })), { me: "@tess" });
    expect(strip(one("areas-bot-needs-Steve Jobs", theirs).textContent)).toBe("Needs @nora: Last 3 runs failed");
    const answer = status("idle", 0);
    if (!answer.on) throw new Error("on");
    const unread = await page(fakeIO({ ...answer, run: { ...answer.run, state: "off", unread: true } }), { me: "@tess" });
    expect(all("areas-bot-health-Steve Jobs", unread)).toHaveLength(0);
  });
});

describe("Add a bot in the panel", () => {
  test("its steps write the card's run lines through addBot, then seal its key for the new mail name", async () => {
    const io = fakeIO(status("idle", 0));
    const added: unknown[][] = [];
    await render(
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
    await press(one("bots-add"));
    expect(strip(one("add-bot-step-count").textContent)).toBe("Step 1 of 8");
    await type(one("add-bot-name"), "Ledger");
    await press(one("add-bot-next"));
    await press(one("add-bot-next")); // Harness: Claude Code
    await press(one("add-bot-next")); // Model: Sonnet
    await press(one("add-bot-billing-anthropic-key"));
    await press(one("add-bot-next"));
    expect(strip(one("add-bot-step-name").textContent)).toBe("Anthropic API key");
    await type(one("add-bot-key"), "sk-ant-ledger-4242");
    await press(one("add-bot-next"));
    await press(one("add-bot-next")); // $10 a day
    await press(one("add-bot-next")); // Cloudflare
    await press(one("add-bot-create"));
    expect(added).toEqual([
      ["Ledger", "@nora", "Claude Code", [["runs_on", "cloudflare"], ["harness", "claude-code"], ["model", "claude-sonnet-5-5"], ["billing", "anthropic-key"], ["plan", null], ["daily_limit", "10"], ["role", null]]],
    ]);
    expect(io.calls).toContainEqual(["key", "ledger", "anthropic-key", "sk-ant-ledger-4242"]);
    expect(strip(one("add-bot-created").textContent)).toBe("Ledger is added.");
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

test("Google setup keeps an unfamiliar server ID across the heading, test, and unrelated edits while another run finishes", async () => {
  const props={...CARD,harness:"antigravity",model:"other-unknown",billing:"subscription"};
  const current=runSettings({...props,model:"future-ID.9"});
  const tested:unknown[]=[];
  const active={harness:"codex",model:"old-model"};
  const {container,writes}=await panel({props,run:{
    ...fakeIO(status("idle",0)),
    managed:async data=>{
      if(data.op==="status")return {revision:"r",current,active,accountRef:"example",configuredAccount:"example",models:[{id:current.model,label:"Example"}]} as unknown as import("../features/console/files/folderPage/areas/useBotRunIO").SetupAnswer;
      tested.push(data.model);
      return {testId:"demo",revision:"r"};
    },
  }});
  await press(one("bot-run-row-model",container));
  expect(one("bot-run-value-model",container).textContent).toBe(current.model);
  expect(container.textContent).toContain("Running · codex · old-model");
  expect(container.textContent).toContain("Next run · antigravity · future-ID.9");
  await press(one("google-action",container));
  expect(tested).toEqual([current.model]);
  expect(writes).toEqual([]);
  expect(runEdit(current,{batchMinutes:30})).toEqual({changes:[["batch_minutes","30"]]});
  expect(runEdit(current,{model:"something-else"})).toHaveProperty("error");
});

test("Google callback waits for discovery and identifies submission failures without exposing codes", async () => {
  const body={bot:"demo",op:"login-finish",harness:"antigravity",loginId:"a".repeat(32)};
  expect(setupTimeout(body)).toBeGreaterThan(140000);
  expect(setupTimeout({...body,harness:"codex"})).toBe(20000);
  for (const [status, hint] of [[0,"No response"],[400,"accept"],[403,"owner"],[503,"HTTP 503"]] as const) {
    const io=botRunIOOver(async () => status ? {status,body:{error:"secret-fixture"}} : null);
    const result=await io.managed!({...body,code:"secret-fixture"});
    expect(result.error).toContain(hint);
    expect(result.error).not.toContain("secret-fixture");
  }
});

test("an OpenRouter card searches the models in its Model row, says whose host may keep notes, and saves the pick", async () => {
  const models = [
    { id: "z-ai/glm-5.4", name: "GLM 5.4", maker: "Z.ai", private: true, inPerM: 1.4, outPerM: 4.4 },
    { id: "moonshotai/kimi-k3.2-flash", name: "Kimi K3.2 Flash", maker: "MoonshotAI", private: false, inPerM: 0.4, outPerM: 1.9 },
  ];
  forgetOpenRouterModels();
  let answer: typeof models | null = null;
  const { container, writes } = await panel({ props: { ...CARD, billing: "openrouter-key", model: "z-ai/glm-5.4" }, run: { ...fakeIO(status("idle", 0)), openRouterModels: async () => answer } });
  await press(one("bot-run-row-model", container));
  expect(one("bot-run-model-failed", container).textContent).toContain("Models didn’t load.");
  answer = models;
  await press(one("bot-run-model-again", container));
  expect(one("bot-run-value-model", container).textContent).toBe("GLM 5.4");
  expect(one("bot-run-model-note", container).textContent).toContain("keeping nothing");
  await type(one("bot-run-model-search", container), "kimmy");
  await press(one("bot-run-model-none-clear", container));
  expect(document.activeElement).toBe(one("bot-run-model-search", container));
  await type(one("bot-run-model-search", container), "kimi");
  expect(all("bot-run-model-z-ai/glm-5.4", container)).toHaveLength(0);
  const kimi = one("bot-run-model-moonshotai/kimi-k3.2-flash", container);
  expect(kimi.textContent).toContain("Host may keep notes");
  await press(kimi);
  expect(one("bot-run-model-note", container).textContent).toContain("may be outside the US");
  await press(one("bot-run-model-save", container));
  expect(document.activeElement).toBe(one("bot-run-row-model", container));
  expect(JSON.stringify(writes)).toContain("moonshotai/kimi-k3.2-flash");
  // Another bot's row draws the last list at once, and keeps it when it can't be read again.
  answer = null;
  const again = await panel({ props: { ...CARD, billing: "openrouter-key", model: "z-ai/glm-5.4" }, run: { ...fakeIO(status("idle", 0)), openRouterModels: async () => answer } });
  expect(one("bot-run-value-model", again.container).textContent).toBe("GLM 5.4");
});

test("any card can choose OpenRouter as its billing", async () => {
  const { container } = await panel({ run: fakeIO(status("idle", 0)) });
  await press(one("bot-run-row-billing", container));
  expect(one("bot-run-billing-openrouter-key", container).textContent).toContain("OpenRouter API key");
});

test("an OpenRouter card keeps its model through another edit", () => {
  const card = runSettings({ runs_on: "cloudflare", harness: "claude-code", billing: "openrouter-key", model: "z-ai/glm-5.4", daily_limit: "10" });
  expect(card.model).toBe("z-ai/glm-5.4");
  expect(runEdit(card, { dailyLimit: 20 })).toEqual({ changes: [["daily_limit", "20"]] });
  expect(runEdit(card, { billing: "deepseek-key" })).toEqual({ changes: [["model", "deepseek-flash"], ["billing", "deepseek-key"]] });
});
