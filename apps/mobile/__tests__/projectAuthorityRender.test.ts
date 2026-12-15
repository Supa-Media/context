/** @jest-environment jsdom */

import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ApprovalReview } from "../features/console/settings/organization/ApprovalReview";
import { OrganizationChart } from "../features/console/settings/organization/OrganizationChart";
import { OrganizationSettings } from "../features/console/settings/organization/OrganizationSettings";

jest.mock("../features/agent/useConsoleGrant", () => {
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
            { id: "lead", title: "Product lead", actor: "Taylor", kind: "human", areas: ["Reply speed"] },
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
  expect(host.querySelector('[aria-label="Areas"]')).toBeNull();
  const back = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]'))
    .find((button) => button.textContent === "Back to positions");
  expect(back).toBeDefined();
  act(() => back?.click());
  press("Areas");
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
          eligible: [],
          approved: [],
        },
        own: ["lead", "delegate"],
        authorizedHumans: ["lead", "delegate"],
        name: (id) => id,
        busy: false,
        onVote,
        onRetry: () => {},
      }),
    ),
  );
  press("lead");
  press("Approve");
  expect(host.textContent).toContain("Approve as lead");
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

test("the organization settings opens a pending review using the signed-in workspace grant", async () => {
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
    expect(url).toContain("/@team/files/project-authority");
    expect(init.headers).toMatchObject({ authorization: "Bearer console-test" });
    const payload = JSON.parse(String(init.body));
    payloads.push(payload);
    return {
      status: 200,
      json: async () =>
        payload.action === "chart"
          ? {
              chart: {
                positions: [{ id: "lead", parent: null, actor: "Taylor", kind: "human", areas: ["speed"] }],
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
    expect(payloads).toEqual([
      { workspaceId: "workspace-id", action: "chart" },
      { workspaceId: "workspace-id", action: "read", id: "decision-id" },
    ]);
  } finally {
    act(() => root.unmount());
    globalThis.fetch = fetchOriginal;
  }
});

test("a rendered area transfer requires a new preview after the chart changes", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const chart = {
    positions: [
      { id: "source", parent: null, title: "Source", actor: "Taylor", kind: "human", areas: ["Reply speed"] },
      { id: "destination", parent: null, title: "Destination", actor: "Casey", kind: "human", areas: [] },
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
  press("Areas");
  press("Reply speed");
  press("Destination");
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
            { id: "lead", parent: null, title: "Product lead", actor: "Taylor", kind: "human", areas: [] },
            {
              id: "engineer",
              parent: "lead",
              title: "Product engineer",
              actor: "Agent",
              kind: "bot",
              areas: ["speed"],
            },
            { id: "growth", parent: null, title: "Growth lead", actor: "Casey", kind: "human", areas: [] },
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
