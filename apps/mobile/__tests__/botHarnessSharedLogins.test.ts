/**
 * @jest-environment jsdom
 */

/**
 * SUPA-361 (projects/backlog/bot-harness-shared-logins): the Harness screen's shared-login states, behind
 * `bots.shared-harness` — own sign-in keeps today's path, a missing shared login says so, a shared-login limit says
 * when to try again, and a refused save keeps the chosen provider and model while reloading the Current line.
 */

import { describe, expect, jest, test } from "@jest/globals";
import { act } from "react";
import type { SetupAnswer } from "../features/console/files/folderPage/areas/useBotRunIO";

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
import { CARD, fakeIO, panel, status } from "./botRunner/fixtures";
import { all, one, press, strip } from "./projectPage/fixtures";

const choose = (container: HTMLElement, id: string) => press(one(`managed-choice-${id}`, container).querySelector<HTMLElement>('[role="radio"], [role="button"], button, [tabindex]')!);

describe("Harness on shared logins", () => {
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
      if (data.op === "switch") return { error: "This bot’s setup changed. Check the current provider, then test again." };
      return { error: "unexpected" };
    } } });
    await press(one("bot-run-row-harness", container));
    await press(one("managed-model-gpt-5.4-mini", container));
    await press(one("managed-apply", container));
    await press(one("managed-apply", container));
    expect(strip(container.textContent)).toContain("Current · Codex · GPT-5.4 mini");
    expect(one("managed-error", container).textContent).toBe("This bot’s setup changed. Check the current provider, then test again.");
    expect(one("managed-model-gpt-5.4-mini", container).getAttribute("aria-checked")).toBe("true");
    expect(one("managed-apply", container).textContent).toBe("Test connection");
    expect(strip(container.textContent)).not.toContain("Uses the shared ChatGPT logins");
    expect(strip(container.textContent)).not.toContain("Testing uses a small amount");
  });

  test("a passed test draws a numbered list in the app's text with Cancel beside Use, no raw ol or li", async () => {
    const io = fakeIO(status("idle", 0));
    const current = runSettings(CARD);
    const shared = { claude: { count: 2, healthy: 2, nextAt: null }, codex: { count: 2, healthy: 2, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
    const own = { claude: false, codex: false, google: false };
    const { container } = await panel({ props: { ...CARD, environment: "bot-dev" }, run: { ...io, managed: async data => {
      if (data.op === "status") return { revision: "r1", connected: false, current, previous: "claude-sonnet-5-5", shared, own, environment: "bot-dev", canChange: true };
      if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
      if (data.op === "test") return { testId: "demo", revision: "r1", harness: "codex", model: data.model, tries: [{ id: "codex", name: "Codex", harness: "codex", model: data.model }, { id: "claude", name: "Claude Code", harness: "claude-code" }, { id: "google", name: "Google", harness: "antigravity" }], cardHadFallbacks: false, sharedOnly: true, oldMain: "claude", newMain: "codex" };
      return { ok: true, current: runSettings({ ...CARD, harness: "codex", model: "gpt-5.4", billing: "subscription" }) };
    } } });
    await press(one("bot-run-row-harness", container));
    await press(one("managed-apply", container));
    expect(container.querySelector("ol")).toBeNull();
    expect(one("managed-tries").getAttribute("role")).toBe("list");
    expect(one("managed-tries").textContent).toContain("1.");
    expect(one("managed-try-claude").textContent).toBe("Claude Code");
    expect(one("managed-backup-note").textContent).toBe("Claude Code becomes the backup: if Codex can’t run, this bot tries it next.");
    expect(one("managed-apply").textContent).toBe("Use GPT-5.4");
    expect(one("managed-close").textContent).toBe("Cancel");
  });

  test("a shared Google target shows its model picker and tests the chosen model", async () => {
    const io = fakeIO(status("idle", 0));
    const current = runSettings(CARD);
    const shared = { claude: { count: 2, healthy: 2, nextAt: null }, codex: { count: 1, healthy: 1, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium", "gemini-3-pro"] } };
    const own = { claude: false, codex: false, google: false };
    const tested: string[] = [];
    const { container } = await panel({ props: { ...CARD, environment: "bot-dev" }, run: { ...io, managed: async data => {
      if (data.op === "status") return { revision: "r1", connected: false, current, previous: "claude-sonnet-5-5", shared, own, environment: "bot-dev", canChange: true };
      if (data.op === "test") {
        tested.push(String(data.model));
        return { testId: "agy-demo", revision: "r1", harness: "antigravity", model: data.model, tries: [{ id: "google", name: "Google", harness: "antigravity", model: data.model }, { id: "claude", name: "Claude Code", harness: "claude-code" }], cardHadFallbacks: true, sharedOnly: true, oldMain: "claude", newMain: "antigravity" };
      }
      return { error: "unexpected" };
    } } });
    await press(one("bot-run-row-harness", container));
    await choose(container, "antigravity");
    expect(strip(container.textContent)).toContain("Uses the shared Google logins in bot-dev (1). AI credit overages are off.");
    expect(one("managed-model-gemini-4-neon-medium").parentElement!.getAttribute("aria-label")).toBe("Model");
    expect(one("managed-model-gemini-4-neon-medium").getAttribute("aria-checked")).toBe("true");
    await press(one("managed-model-gemini-3-pro", container));
    expect(one("managed-model-gemini-3-pro").getAttribute("aria-checked")).toBe("true");
    expect(one("managed-apply").textContent).toBe("Test model");
    await press(one("managed-apply", container));
    expect(tested).toEqual(["gemini-3-pro"]);
  });

  test("a same-provider test or a legacy backup never shows a false backup sentence", async () => {
    const io = fakeIO(status("idle", 0));
    const current = runSettings(CARD);
    const shared = { claude: { count: 2, healthy: 2, nextAt: null }, codex: { count: 2, healthy: 2, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
    const own = { claude: false, codex: false, google: false };
    // Same provider: Codex -> Codex on a shared-only card with no fallbacks line.
    const same = await panel({ props: { ...CARD, harness: "codex", model: "gpt-5.4", environment: "bot-dev" }, run: { ...io, managed: async data => {
      if (data.op === "status") return { revision: "r1", connected: false, current: runSettings({ ...CARD, harness: "codex", model: "gpt-5.4" }), previous: "claude-sonnet-5-5", shared, own, environment: "bot-dev", canChange: true };
      if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
      if (data.op === "test") return { testId: "demo", revision: "r1", harness: "codex", model: data.model, tries: [{ id: "codex", name: "Codex", harness: "codex", model: data.model }], cardHadFallbacks: false, sharedOnly: true, oldMain: "codex", newMain: "codex" };
      return { error: "unexpected" };
    } } });
    await press(one("bot-run-row-harness", same.container));
    await press(one("managed-apply", same.container));
    expect(all("managed-backup-note", same.container)).toHaveLength(0);
    expect(strip(same.container.textContent)).not.toContain("becomes the backup");

    // Own sign-in with a legacy fallback keeps a real second row, so no "No backups" sentence.
    const legacyOwn = { claude: true, codex: true, google: false };
    const legacy = await panel({ props: { ...CARD, environment: "bot-dev" }, run: { ...io, managed: async data => {
      if (data.op === "status") return { revision: "r1", connected: true, current, previous: "claude-sonnet-5-5", shared, own: legacyOwn, environment: "bot-dev", canChange: true };
      if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
      if (data.op === "test") return { testId: "demo", revision: "r1", harness: "codex", model: data.model, tries: [{ id: "codex", name: "Codex", harness: "codex", model: data.model }, { id: "claude", name: "Claude Code", harness: "claude-code" }], cardHadFallbacks: false, sharedOnly: false, oldMain: "claude", newMain: "codex" };
      return { error: "unexpected" };
    } } });
    await press(one("bot-run-row-harness", legacy.container));
    await press(one("managed-apply", legacy.container));
    expect(one("managed-try-claude", legacy.container).textContent).toBe("Claude Code");
    expect(all("managed-backup-note", legacy.container)).toHaveLength(0);
  });

  test("an API-key bot stays on the legacy Harness screen", async () => {
    const io = fakeIO(status("idle", 0));
    const current = runSettings({ ...CARD, harness: "codex", model: "gpt-5.4", billing: "anthropic-key" });
    const { container } = await panel({ props: { ...CARD, billing: "anthropic-key", environment: "bot-dev" }, run: { ...io, managed: async data => {
      if (data.op === "status") return { revision: "r1", connected: true, current, previous: "claude-sonnet-5-5" };
      if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
      return { error: "unexpected" };
    } } });
    await press(one("bot-run-row-harness", container));
    expect(strip(container.textContent)).toContain("ChatGPT connected");
    expect(strip(container.textContent)).not.toContain("Uses the shared ChatGPT logins");
    expect(one("managed-close").textContent).toBe("Cancel");
    expect(one("managed-apply").textContent).toBe("Test connection");
  });

  test("changing target while a test is in flight drops the old answer and keeps Testing/Saving minimal", async () => {
    const io = fakeIO(status("idle", 0));
    const current = runSettings(CARD);
    const shared = { claude: { count: 2, healthy: 2, nextAt: null }, codex: { count: 2, healthy: 2, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
    const own = { claude: false, codex: false, google: false };
    const queuedTests: Array<(value: SetupAnswer) => void> = [];
    const queuedSwitches: Array<(value: SetupAnswer) => void> = [];
    const { container } = await panel({ props: { ...CARD, environment: "bot-dev" }, run: { ...io, managed: async data => {
      if (data.op === "status") return { revision: "r1", connected: false, current, previous: "claude-sonnet-5-5", shared, own, environment: "bot-dev", canChange: true };
      if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
      if (data.op === "test") return await new Promise<SetupAnswer>((resolve) => { queuedTests.push(resolve); });
      if (data.op === "switch") return await new Promise<SetupAnswer>((resolve) => { queuedSwitches.push(resolve); });
      return { error: "unexpected" };
    } } });
    await press(one("bot-run-row-harness", container));
    await press(one("managed-apply", container));
    // Testing shows the choices and Cancel, with no editable model list or primary action.
    expect(one("managed-busy").textContent).toBe("Testing in a fresh box…");
    expect(all("managed-model-gpt-5.4", container)).toHaveLength(0);
    expect(all("managed-apply", container)).toHaveLength(0);
    expect(one("managed-close").textContent).toBe("Cancel");
    // Switching target cancels the pending test.
    await choose(container, "antigravity");
    expect(all("managed-busy", container)).toHaveLength(0);
    await act(async () => {
      queuedTests[0]!({ testId: "old", revision: "r1", tries: [{ id: "codex", name: "Codex", harness: "codex", model: "gpt-5.4" }], cardHadFallbacks: true, sharedOnly: true, oldMain: "claude", newMain: "codex" });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(all("managed-try-codex", container)).toHaveLength(0);
    expect(strip(container.textContent)).toContain("Uses the shared Google logins in bot-dev (1).");
    expect(one("managed-apply").textContent).toBe("Test model");

    // A passing test then Saving hides Ways and the passed list until Save answers.
    await choose(container, "codex");
    await press(one("managed-apply", container));
    await act(async () => {
      queuedTests[1]!({ testId: "demo", revision: "r1", tries: [{ id: "codex", name: "Codex", harness: "codex", model: "gpt-5.4" }, { id: "claude", name: "Claude Code", harness: "claude-code" }], cardHadFallbacks: true, sharedOnly: true, oldMain: "claude", newMain: "codex" });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(one("managed-apply").textContent).toBe("Use GPT-5.4");
    await press(one("managed-apply", container));
    expect(one("managed-busy").textContent).toBe("Saving…");
    expect(all("managed-choice-codex", container)).toHaveLength(0);
    expect(all("managed-try-codex", container)).toHaveLength(0);
    expect(all("managed-apply", container)).toHaveLength(0);
    await act(async () => {
      queuedSwitches[0]!({ ok: true, current: runSettings({ ...CARD, harness: "codex", model: "gpt-5.4", billing: "subscription" }) });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(one("managed-done").textContent).toBe("Codex · GPT-5.4 on the next run.");
    expect(one("managed-close").textContent).toBe("Done");
  });
});

describe("Harness review fixes", () => {
  test("a saved key-backed previous gets the shared Claude target and tests that Anthropic model", async () => {
    const io = fakeIO(status("idle", 0));
    const current = runSettings({ ...CARD, harness: "codex", model: "gpt-5.4", claude_model: "z-ai/glm-5.4", claude_billing: "openrouter-key" });
    const shared = { claude: { count: 2, healthy: 2, nextAt: null, models: ["claude-opus-5-6", "claude-sonnet-5-5", "claude-haiku-5-5"] }, codex: { count: 2, healthy: 2, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
    const own = { claude: false, codex: false, google: false };
    const tested: string[] = [];
    const { container } = await panel({ props: { ...CARD, harness: "codex", model: "gpt-5.4", claude_model: "z-ai/glm-5.4", claude_billing: "openrouter-key", environment: "bot-dev" }, run: { ...io, managed: async data => {
      if (data.op === "status") return { revision: "r1", connected: false, current, previous: "z-ai/glm-5.4", claudeTarget: "claude-haiku-5-5", shared, own, environment: "bot-dev", canChange: true };
      if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
      if (data.op === "test") {
        tested.push(String(data.model));
        return { testId: "demo", revision: "r1", tries: [{ id: "claude", name: "Claude Code", harness: "claude-code", model: data.model }, { id: "codex", name: "Codex", harness: "codex" }], cardHadFallbacks: true, sharedOnly: true, oldMain: "codex", newMain: "claude" };
      }
      return { ok: true, current: runSettings({ ...CARD, harness: "claude-code", model: "claude-haiku-5-5", billing: "subscription" }) };
    } } });
    await press(one("bot-run-row-harness", container));
    await choose(container, "claude-code");
    expect(strip(container.textContent)).toContain("with Claude Haiku 5.5.");
    expect(one("managed-apply").textContent).toBe("Test connection");
    await press(one("managed-apply", container));
    expect(tested).toEqual(["claude-haiku-5-5"]);
    expect(one("managed-try-claude").textContent).toBe("Claude Code · Claude Haiku 5.5");
  });

  test("a save warning is shown for shared and legacy saves", async () => {
    const warning = "Saved. The runner couldn’t confirm the handoff. Check its activity.";
    // Shared save.
    const io = fakeIO(status("idle", 0));
    const current = runSettings(CARD);
    const shared = { claude: { count: 2, healthy: 2, nextAt: null, models: ["claude-haiku-5-5"] }, codex: { count: 2, healthy: 2, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
    const own = { claude: false, codex: false, google: false };
    const sharedPanel = await panel({ props: { ...CARD, environment: "bot-dev" }, run: { ...io, managed: async data => {
      if (data.op === "status") return { revision: "r1", connected: false, current, previous: "claude-sonnet-5-5", claudeTarget: "claude-sonnet-5-5", shared, own, environment: "bot-dev", canChange: true };
      if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
      if (data.op === "test") return { testId: "demo", revision: "r1", tries: [{ id: "codex", name: "Codex", harness: "codex", model: data.model }, { id: "claude", name: "Claude Code", harness: "claude-code" }], cardHadFallbacks: true, sharedOnly: true, oldMain: "claude", newMain: "codex" };
      return { ok: true, current: runSettings({ ...CARD, harness: "codex", model: "gpt-5.4", billing: "subscription" }), warning };
    } } });
    await press(one("bot-run-row-harness", sharedPanel.container));
    await press(one("managed-apply", sharedPanel.container));
    await press(one("managed-apply", sharedPanel.container));
    expect(one("managed-done", sharedPanel.container).textContent).toBe(warning);

    // Legacy own-sign-in save.
    const legacyCurrent = runSettings({ ...CARD, harness: "codex", model: "gpt-5.4", billing: "subscription" });
    const legacyPanel = await panel({ props: { ...CARD, harness: "codex", model: "gpt-5.4" }, run: { ...io, managed: async data => {
      if (data.op === "status") return { revision: "r1", connected: true, current: legacyCurrent, previous: "claude-sonnet-5-5" };
      if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
      if (data.op === "test") return { testId: "demo", revision: "r1" };
      return { ok: true, current: legacyCurrent, warning };
    } } });
    await press(one("bot-run-row-harness", legacyPanel.container));
    expect(one("managed-apply", legacyPanel.container).textContent).toBe("Test connection");
    await press(one("managed-apply", legacyPanel.container));
    await press(one("managed-apply", legacyPanel.container));
    expect(strip(legacyPanel.container.textContent)).toContain(warning);
  });
});

describe("own Claude credential target", () => {
  test("own Claude credential keeps the saved key-backed previous as the Claude target", async () => {
    const io = fakeIO(status("idle", 0));
    const current = runSettings({ ...CARD, harness: "codex", model: "gpt-5.4", claude_model: "z-ai/glm-5.4", claude_billing: "openrouter-key" });
    const shared = { claude: { count: 2, healthy: 2, nextAt: null, models: ["claude-opus-5-6", "claude-sonnet-5-5", "claude-haiku-5-5"] }, codex: { count: 2, healthy: 2, nextAt: null }, google: { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] } };
    const own = { claude: true, codex: true, google: false };
    const tested: string[] = [];
    const { container } = await panel({ props: { ...CARD, harness: "codex", model: "gpt-5.4", claude_model: "z-ai/glm-5.4", claude_billing: "openrouter-key", environment: "bot-dev" }, run: { ...io, managed: async data => {
      if (data.op === "status") return { revision: "r1", connected: true, current, previous: "z-ai/glm-5.4", claudeTarget: "claude-haiku-5-5", shared, own, environment: "bot-dev", canChange: true };
      if (data.op === "models") return { models: ["gpt-5.4", "gpt-5.4-mini"] };
      if (data.op === "test") {
        tested.push(String(data.model));
        return { testId: "demo", revision: "r1", tries: [{ id: "claude", name: "Claude Code", harness: "claude-code", model: data.model }, { id: "codex", name: "Codex", harness: "codex" }], cardHadFallbacks: true, sharedOnly: false, oldMain: "codex", newMain: "claude" };
      }
      return { error: "unexpected" };
    } } });
    await press(one("bot-run-row-harness", container));
    await choose(container, "claude-code");
    expect(strip(container.textContent)).toContain("Restore z-ai/glm-5.4 with the previous account.");
    expect(one("managed-apply").textContent).toBe("Test connection");
    await press(one("managed-apply", container));
    expect(tested).toEqual(["z-ai/glm-5.4"]);
  });
});
