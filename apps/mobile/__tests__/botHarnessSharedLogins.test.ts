/**
 * @jest-environment jsdom
 */

/**
 * SUPA-361 (projects/backlog/bot-harness-shared-logins): the Harness screen's shared-login states, behind
 * `bots.shared-harness` — own sign-in keeps today's path, a missing shared login says so, a shared-login limit says
 * when to try again, and a refused save keeps the chosen provider and model while reloading the Current line.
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

import { runSettings } from "@context/shared/src/botRunner.cjs";
import { CARD, fakeIO, panel, status } from "./botRunner/fixtures";
import { all, one, press, strip } from "./projectPage/fixtures";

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
});
