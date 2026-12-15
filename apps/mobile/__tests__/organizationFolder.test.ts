/** @jest-environment jsdom */

import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { OrganizationFolder } from "../features/console/settings/organization/OrganizationFolder";
import type { ConsoleContext } from "../features/console/types";

jest.mock("../features/agent/useConsoleGrant", () => {
  const mint = async ({ workspaceId }: { workspaceId: string }) => ({
    accessToken: `token-${workspaceId}`,
  });
  return { useConsoleGrant: () => mint };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const context: ConsoleContext = {
  id: "workspace-id",
  slug: "team",
  displayName: "Team",
  role: "owner",
  kind: "shared",
  status: "ok",
};
const response = (status: number, body: object) => ({ status, json: async () => body }) as Response;
const chart = {
  positions: [{ id: "lead", title: "Product lead", actor: "Taylor", kind: "human", areas: ["Reply speed"] }],
  links: [],
  rules: [{ project: "private project", step: "publish", area: "Reply speed", decision: "release" }],
  authorizedHumans: {},
};

test("the folder loads the signed-in chart and exposes only chart browsing even for an owner", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const fetchOriginal = globalThis.fetch;
  let attempt = 0;
  globalThis.fetch = async (url, init) => {
    expect(url).toEqual(expect.stringContaining("/@team/files/project-authority"));
    expect(init?.headers).toMatchObject({ authorization: "Bearer token-workspace-id" });
    expect(JSON.parse(String(init?.body))).toEqual({ workspaceId: "workspace-id", action: "chart" });
    return ++attempt === 1 ? response(403, {}) : response(200, { chart, version: 3 });
  };
  try {
    await act(async () => root.render(createElement(OrganizationFolder, { context })));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("eligible reviewer");
    const retry = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find(
      (control) => control.textContent === "Retry",
    );
    expect(retry).toBeDefined();
    await act(async () => retry?.click());
    expect(host.textContent).toContain("Product lead");
    const press = (label: string) => {
      const control = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
      if (!control) throw new Error(`Missing control: ${label}`);
      act(() => control.click());
    };
    press("Responsibilities");
    press("Reply speed");
    expect(host.textContent).toContain("Reply speed");
    expect(host.textContent).not.toMatch(/Transfer area|Edit positions|Approvals|private project/);
    expect(attempt).toBe(2);
  } finally {
    act(() => root.unmount());
    globalThis.fetch = fetchOriginal;
  }
});

test("an old workspace chart cannot replace a new workspace's empty state", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const fetchOriginal = globalThis.fetch;
  let resolveOld: (value: Response) => void = () => {};
  const old = new Promise<Response>((resolve) => {
    resolveOld = resolve;
  });
  globalThis.fetch = async (url) =>
    String(url).includes("/@team/") ? old : response(200, { chart: null, version: 0 });
  try {
    await act(async () => root.render(createElement(OrganizationFolder, { context })));
    expect(host.textContent).toContain("Loading organization");
    await act(async () =>
      root.render(createElement(OrganizationFolder, { context: { ...context, id: "new-id", slug: "new" } })),
    );
    expect(host.textContent).toContain("No chart yet");
    await act(async () => resolveOld(response(200, { chart, version: 3 })));
    expect(host.textContent).toContain("No chart yet");
    expect(host.textContent).not.toContain("Product lead");
  } finally {
    act(() => root.unmount());
    globalThis.fetch = fetchOriginal;
  }
});
