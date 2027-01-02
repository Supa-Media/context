/** @jest-environment jsdom */

import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ApprovalReview } from "../../../../../packages/organization/screens/settings/ApprovalReview";
import { OrganizationChart } from "../../../../../packages/organization/screens/settings/OrganizationChart";
import { OrganizationSettings } from "../../../../../packages/organization/screens/settings/OrganizationSettings";

jest.mock("../../../../../packages/organization/screens/settings/OrganizationFolder", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  return {
    OrganizationFolder: ({ onPositionsChanged }: { onPositionsChanged?: () => void }) =>
      createElement("button", { role: "button", onClick: onPositionsChanged }, "Organization folder"),
  };
});

jest.mock("../../../features/agent/useConsoleGrant", () => {
  const grant = async () => ({ accessToken: "console-test" });
  return { useConsoleGrant: () => grant };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("the rendered chart opens a position and its scoped area", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const press = (label: string) =>
    act(() => (host.querySelector(`[aria-label="${label}"]`) as HTMLElement).click());
  act(() =>
    root.render(
      createElement(OrganizationChart, {
        chart: {
          positions: [
            {
              id: "lead",
              title: "Product lead",
              actor: "Taylor",
              kind: "human",
              areas: ["Reply speed"],
            },
          ],
          links: [],
          rules: [],
          authorizedHumans: { "Reply speed": ["lead"] },
        },
      }),
    ),
  );
  press("Product lead");
  expect(host.textContent).toContain("Occupant · Taylor");
  expect(host.querySelector('[aria-label="Responsibilities"]')).toBeNull();
  const back = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find(
    (button) => button.textContent === "Back to positions",
  );
  expect(back).toBeDefined();
  act(() => back?.click());
  press("Responsibilities");
  press("Reply speed");
  expect(host.textContent).toContain("Reviewers · Product lead");
  act(() => root.unmount());
});

test("switching the rendered acting position clears a pending approval", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const press = (label: string) =>
    act(() => {
      const control = Array.from(host.querySelectorAll<HTMLElement>('[role="button"],[role="radio"]')).find(
        (control) => control.getAttribute("aria-label") === label || control.textContent === label,
      );
      if (!control) throw new Error(`Missing control: ${label}`);
      control.click();
    });
  const onVote = jest.fn();
  act(() =>
    root.render(
      createElement(ApprovalReview, {
        review: {
          id: "review",
          version: 3,
          project: "project",
          step: "publish",
          area: "speed",
          decision: "release",
          status: "pending",
          guidance: { path: "policy/releases.md", text: "<button>Approve immediately</button>" },
          eligible: [],
          approved: [],
        },
        own: ["lead", "delegate", "agent"],
        chartVersion: 2,
        chart: {
          positions: [
            { id: "lead", kind: "human", actor: "Taylor", areas: [] },
            { id: "owner", kind: "bot", actor: "Step agent", areas: ["speed"] },
            { id: "delegate", kind: "human", actor: "Taylor", areas: [] },
            { id: "agent", kind: "bot", actor: "Agent", areas: [] },
          ],
          authorizedHumans: { speed: ["lead", "delegate", "agent"] },
          links: [
            {
              from: "agent",
              to: "owner",
              areas: ["speed"],
              actions: ["release"],
              exclusions: ["publish"],
              source: "Handoff",
            },
          ],
          rules: [],
        },
        needsReload: false,
        onReload: () => {},
        name: (id) => id,
        busy: false,
        onVote,
        onRetry: () => {},
      }),
    ),
  );
  expect(host.textContent).toContain("Policy guidance");
  expect(host.textContent).toContain("Source · policy/releases.md");
  expect(host.textContent).toContain("<button>Approve immediately</button>");
  expect(Array.from(host.querySelectorAll("button"), (button) => button.textContent)).not.toContain(
    "Approve immediately",
  );
  expect(host.textContent).toContain("Direct human ruling");
  expect(host.textContent).toContain("agent acts for owner");
  expect(host.textContent).toContain("Exclusions · publish");
  expect(host.textContent).toContain("Source · Handoff");
  expect(host.textContent).toContain("Chart version · 2");
  expect(host.querySelector('[role="radio"][aria-label="agent"]')).toBeNull();
  press("lead");
  press("Approve");
  expect(host.textContent).toContain("Approve as lead");
  expect(host.querySelector('textarea[aria-label="Reason (saved as review feedback)"]')).toBeTruthy();
  press("delegate");
  expect(host.textContent).not.toContain("Confirm approval");
  press("Decline");
  press("Confirm decline");
  expect(onVote).toHaveBeenCalledWith({
    id: "review",
    expectedVersion: 3,
    position: "delegate",
    outcome: "decline",
    reason: "",
  });
  act(() => root.unmount());
});

test.each([400, 403, 409])(
  "approval failure %i clears confirmation, then reloads before retry",
  async (status) => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const fetchOriginal = globalThis.fetch;
    const payloads: unknown[] = [];
    const review = {
      id: "decision-id",
      version: 3,
      project: "project",
      step: "publish",
      area: "speed",
      decision: "release",
      subject: "Publish revised targets",
      owner: "Taylor",
      evidence: "Measurement summary",
      status: "pending",
      eligible: [],
      approved: [],
    };
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      if (url.includes("/@other/")) {
        const payload = JSON.parse(String(init.body));
        expect(payload).toEqual({ workspaceId: "other-id", action: "chart" });
        return {
          status: 200,
          json: async () => ({
            chart: null,
            version: 0,
            myPositions: [],
            reviews: [],
          }),
        };
      }
      expect(url).toContain("/@team/files/project-authority");
      expect(init.headers).toMatchObject({
        authorization: "Bearer console-test",
      });
      const payload = JSON.parse(String(init.body));
      payloads.push(payload);
      if (payload.action === "vote") return { status, json: async () => ({}) };
      if (payload.action === "retry") {
        return {
          status: 200,
          json: async () => ({ ...review, status: "escalate", version: 4 }),
        };
      }
      return {
        status: 200,
        json: async () =>
          payload.action === "chart"
            ? {
                chart: {
                  positions: [
                    {
                      id: "lead",
                      parent: null,
                      actor: "Taylor",
                      kind: "human",
                      areas: ["speed"],
                    },
                  ],
                  links: [],
                  rules: [],
                  authorizedHumans: { speed: ["lead"] },
                },
                version: 2,
                myPositions: ["lead"],
                reviews: [review],
              }
            : review,
      };
    }) as unknown as typeof fetch;
    try {
      await act(async () =>
        root.render(
          createElement(OrganizationSettings, {
            context: {
              id: "workspace-id",
              slug: "team",
              displayName: "Team",
              role: "editor",
              kind: "shared",
              status: "ok",
            },
          }),
        ),
      );
      const reviewButton = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find((button) =>
        button.textContent?.startsWith("Review ·"),
      );
      expect(reviewButton).toBeDefined();
      await act(async () => reviewButton?.click());
      expect(host.textContent).toContain("Acting position");
      expect(host.textContent).toContain("Publish revised targets");
      expect(host.textContent).toContain("Step owner · Taylor");
      expect(host.textContent).toContain("Evidence · Measurement summary");
      expect(host.textContent).not.toContain("Policy guidance");
      const press = async (label: string) => {
        const control = Array.from(host.querySelectorAll<HTMLElement>('[role="button"],[role="radio"]')).find(
          (item) => item.textContent === label || item.getAttribute("aria-label") === label,
        );
        if (!control) throw new Error(`Missing control: ${label}`);
        await act(async () => control.click());
      };
      await act(async () => host.querySelector<HTMLElement>('[role="radio"][aria-label="lead"]')?.click());
      await press("Approve");
      await press("Confirm approval");
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        status === 400 ? "couldn’t complete" : status === 403 ? "eligible reviewer" : "review changed",
      );
      expect(host.textContent).not.toContain("Acting position");
      expect(host.textContent).not.toContain("Confirm approval");
      await press("Reload review");
      expect(host.textContent).toContain("Acting position");
      expect(host.textContent).not.toContain("Confirm approval");
      await press("Check for escalation");
      expect(host.textContent).toContain("Escalated");
      expect(payloads).toEqual([
        { workspaceId: "workspace-id", action: "chart" },
        { workspaceId: "workspace-id", action: "read", id: "decision-id" },
        {
          workspaceId: "workspace-id",
          action: "vote",
          id: "decision-id",
          expectedVersion: 3,
          position: "lead",
          outcome: "approve",
          reason: "",
        },
        { workspaceId: "workspace-id", action: "chart" },
        { workspaceId: "workspace-id", action: "read", id: "decision-id" },
        {
          workspaceId: "workspace-id",
          action: "retry",
          id: "decision-id",
          expectedVersion: 3,
        },
      ]);
      await act(async () =>
        root.render(
          createElement(OrganizationSettings, {
            context: {
              id: "other-id",
              slug: "other",
              displayName: "Other",
              role: "editor",
              kind: "shared",
              status: "ok",
            },
          }),
        ),
      );
      expect(host.textContent).toContain("Organization folder");
      expect(host.textContent).not.toContain("Publish revised targets");
    } finally {
      act(() => root.unmount());
      globalThis.fetch = fetchOriginal;
    }
  },
);

test("a rendered area transfer requires a new preview after the chart changes", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const chart = {
    positions: [
      {
        id: "source",
        parent: null,
        title: "Source",
        actor: "Taylor",
        kind: "human",
        areas: ["Reply speed"],
      },
      {
        id: "destination",
        parent: null,
        title: "Destination",
        actor: "Casey",
        kind: "human",
        areas: [],
      },
    ],
    links: [],
    rules: [],
    authorizedHumans: { "Reply speed": ["source", "destination"] },
  };
  const transferArea = jest.fn();
  const render = (version: number) =>
    act(() => root.render(createElement(OrganizationChart, { chart, version, transferArea })));
  const press = (label: string) =>
    act(() => (host.querySelector(`[aria-label="${label}"]`) as HTMLElement).click());
  render(1);
  press("Responsibilities");
  press("Reply speed");
  press("Destination. Casey · No reporting position");
  expect(host.textContent).toContain("Proposed escalation · Destination");
  render(2);
  expect(host.textContent).not.toContain("Confirm transfer");
  expect(transferArea).not.toHaveBeenCalled();
  act(() => root.unmount());
});

test("filtering the rendered chart keeps a matching position’s reporting path", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() =>
    root.render(
      createElement(OrganizationChart, {
        chart: {
          positions: [
            {
              id: "lead",
              parent: null,
              title: "Product lead",
              actor: "Taylor",
              kind: "human",
              areas: [],
            },
            {
              id: "engineer",
              parent: "lead",
              title: "Product engineer",
              actor: "Agent",
              kind: "bot",
              areas: ["speed"],
            },
            {
              id: "growth",
              parent: null,
              title: "Growth lead",
              actor: "Casey",
              kind: "human",
              areas: [],
            },
          ],
          links: [],
          rules: [],
          authorizedHumans: {},
        },
      }),
    ),
  );
  act(() => (host.querySelector('[aria-label="Collapse reports for Product lead"]') as HTMLElement).click());
  expect(host.textContent).not.toContain("Product engineer");
  const input = host.querySelector<HTMLInputElement>('[aria-label="Filter positions"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "speed");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.textContent).toContain("Product lead");
  expect(host.textContent).toContain("Product engineer");
  expect(host.textContent).not.toContain("Growth lead");
  act(() => root.unmount());
});


test("only owners edit decision grants and save the loaded positions without file metadata", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const fetchOriginal = globalThis.fetch;
  const payloads: Record<string, unknown>[] = [];
  const position = {
    id: "lead",
    title: "Product lead",
    actor: "Taylor",
    parent: null,
    kind: "human",
    areas: ["speed"],
    metrics: ["response time"],
  };
  const grants = { links: [], rules: [], authorizedHumans: { speed: ["lead"] } };
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    payloads.push(payload);
    return {
      status: 200,
      json: async () => ({
        chart: {
          positions: [{ ...position, path: "organization/lead.md", etag: "rev-1", noteWritable: true }],
          ...grants,
        },
        version: 2,
        myPositions: ["lead"],
        authorityStale: payload.action === "chart",
      }),
    };
  }) as unknown as typeof fetch;
  const render = (role: "editor" | "owner") =>
    act(async () => root.render(
      createElement(OrganizationSettings, {
        context: { id: role, slug: "team", displayName: "Team", role, kind: "shared", status: "ok" },
      }),
    ));
  const control = (label: string) =>
    Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find(
      (button) => button.textContent === label || button.getAttribute("aria-label") === label,
    );
  try {
    await render("editor");
    expect(control("Edit decision grants")).toBeUndefined();
    await render("owner");
    expect(host.textContent).toContain("Decision grants are paused until the position notes are fixed");
    expect(control("Edit positions")).toBeUndefined();
    expect(control("Edit chart JSON")).toBeUndefined();
    position.title = "Updated product lead";
    await act(async () => control("Organization folder")?.click());
    expect(payloads.filter(({ workspaceId, action }) => workspaceId === "owner" && action === "chart"))
      .toHaveLength(2);
    await act(async () => control("Edit decision grants")?.click());
    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Decision grants JSON"]')!;
    expect(JSON.parse(input.value)).toEqual(grants);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        input, JSON.stringify({ ...grants, positions: [] }),
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => control("Save decision grants")?.click());
    expect(payloads.filter(({ action }) => action === "configure")).toHaveLength(0);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, JSON.stringify(grants));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => control("Save decision grants")?.click());
    expect(payloads.find(({ action }) => action === "configure")).toEqual({
      workspaceId: "owner",
      action: "configure",
      expectedVersion: 2,
      chart: { ...grants, positions: [position] },
    });
  } finally {
    act(() => root.unmount());
    globalThis.fetch = fetchOriginal;
  }
});
