/** @jest-environment jsdom */

import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { EnvironmentAccounts } from "../features/console/files/folderPage/areas/EnvironmentAccounts";
import type { BotRunIO } from "../features/console/files/folderPage/areas/useBotRunIO";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: (() => void)[] = [];
afterEach(() => { while (roots.length) roots.pop()!(); document.body.innerHTML = ""; });

function mount(managed: NonNullable<BotRunIO["managed"]>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => { act(() => root.unmount()); container.remove(); });
  act(() => root.render(createElement(EnvironmentAccounts, { io: { managed } as BotRunIO, bot: "anvil", environment: "bot-dev" })));
  return container;
}

async function click(host: HTMLElement, id: string) {
  const element = host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  expect(element).not.toBeNull();
  await act(async () => element!.click());
}

test("lists accounts with per-account disconnect and starts sign-in for every harness", async () => {
  const calls: Record<string, string>[] = [];
  const managed = jest.fn<NonNullable<BotRunIO["managed"]>>(async (body) => {
    calls.push(body);
    if (body.op === "environment-status") return { signIns: [{ harness: "codex", accounts: [{ account: "account-2", connected: true, resting: false, restingUntil: null }] }] };
    return { url: "https://example.invalid", loginId: "login" };
  });
  const host = mount(managed);
  await act(async () => {});
  expect(host.textContent).toContain("account-2 · Connected");
  await click(host, "env-account-disconnect-codex-account-2");
  for (const harness of ["claude-code", "codex", "antigravity"]) await click(host, `env-account-add-${harness}`);
  expect(calls).toContainEqual({ op: "environment-disconnect", harness: "codex", account: "account-2", bot: "anvil", environment: "bot-dev" });
  for (const harness of ["claude-code", "codex", "antigravity"]) expect(calls).toContainEqual({ op: "environment-login-start", harness, bot: "anvil", environment: "bot-dev" });
});

test("finishes Antigravity with its one-time code and shows connection as status", async () => {
  const calls: Record<string, string>[] = [];
  const managed = jest.fn<NonNullable<BotRunIO["managed"]>>(async (body) => {
    calls.push(body);
    if (body.op === "environment-status") return { signIns: [] };
    if (body.op === "environment-login-start") return { url: "https://example.invalid", loginId: "login", account: "account-1" };
    return { state: "connected" };
  });
  const host = mount(managed);
  await act(async () => {});
  await click(host, "env-account-add-antigravity");
  const input = host.querySelector<HTMLInputElement>("[data-testid=env-account-code]");
  expect(input?.getAttribute("aria-label")).toContain("One-time Google code");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, "google-code-123");
    input?.dispatchEvent(new Event("input", { bubbles: true }));
    input?.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click(host, "env-account-finish");
  expect(calls).toContainEqual({ op: "environment-login-finish", harness: "antigravity", loginId: "login", account: "account-1", code: "google-code-123", bot: "anvil", environment: "bot-dev" });
  expect(host.querySelector('[data-testid="env-accounts-status"]')?.textContent).toBe("Account connected.");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

test("a failed action keeps its error visible after the status refresh", async () => {
  const managed = jest.fn<NonNullable<BotRunIO["managed"]>>(async (body) => {
    if (body.op === "environment-status") return { signIns: [{ harness: "codex", accounts: [{ account: "account-2", connected: true, resting: true, restingUntil: Date.UTC(2026, 11, 24, 14, 30, 45) }] }] };
    return { error: "Couldn’t reach the gateway." };
  });
  const host = mount(managed);
  await act(async () => {});
  expect(host.textContent).not.toMatch(/Cooldown until .*:\d\d:\d\d/);
  await click(host, "env-account-disconnect-codex-account-2");
  expect(host.textContent).toContain("Couldn’t reach the gateway.");
  await click(host, "env-accounts-refresh");
  expect(host.textContent).not.toContain("Couldn’t reach the gateway.");
});

test("a blocked sign-in window can be opened from the panel, and Cancel says a new code is needed", async () => {
  const opened = jest.spyOn(window, "open").mockReturnValue(null);
  const managed = jest.fn<NonNullable<BotRunIO["managed"]>>(async (body) =>
    body.op === "environment-status" ? { signIns: [] } : { url: "https://example.invalid/start", loginId: "login" });
  const host = mount(managed);
  await act(async () => {});
  await click(host, "env-account-add-claude-code");
  opened.mockClear();
  await click(host, "env-account-reopen");
  expect(opened).toHaveBeenCalledWith("https://example.invalid/start", "_blank", "noopener");
  await click(host, "env-account-cancel");
  expect(host.querySelector('[data-testid="env-account-login"]')).toBeNull();
  expect(host.textContent).toContain("Sign-in closed. Add the account again to get a new code.");
  opened.mockRestore();
});

test("while an action runs every other one is off, a disconnected account can't be disconnected, and pending stays said", async () => {
  jest.spyOn(window, "open").mockReturnValue(null);
  let answer: (value: Awaited<ReturnType<NonNullable<BotRunIO["managed"]>>>) => void = () => {};
  const managed = jest.fn<NonNullable<BotRunIO["managed"]>>((body) =>
    body.op === "environment-status"
      ? Promise.resolve({ signIns: [{ harness: "codex", accounts: [{ account: "account-1", connected: true, resting: false, restingUntil: null }, { account: "account-2", connected: false, resting: false, restingUntil: null }] }] })
      : new Promise((done) => { answer = done; }));
  const host = mount(managed);
  await act(async () => {});
  const off = (id: string) => host.querySelector(`[data-testid="${id}"]`)?.getAttribute("aria-disabled") === "true";
  expect(off("env-account-disconnect-codex-account-2")).toBe(true);
  expect(off("env-account-disconnect-codex-account-1")).toBe(false);
  await click(host, "env-account-add-codex");
  expect(host.textContent).toContain("Starting…");
  for (const id of ["env-account-disconnect-codex-account-1", "env-account-add-claude-code", "env-account-add-antigravity", "env-accounts-refresh"]) expect(off(id)).toBe(true);
  await act(async () => answer({ url: "https://example.invalid", loginId: "login", code: "ABCD-1234" }));
  expect(host.textContent).toContain("ABCD-1234");
  await click(host, "env-account-finish");
  expect(host.textContent).toContain("Checking…");
  await act(async () => answer({ state: "pending" }));
  expect(host.textContent).toContain("Sign-in is still pending. Check again shortly.");
  expect(off("env-account-disconnect-codex-account-1")).toBe(false);
});
