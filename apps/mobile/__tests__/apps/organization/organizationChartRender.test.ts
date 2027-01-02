/** @jest-environment jsdom */

import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { OrganizationChart } from "../../../../../packages/organization/screens/settings/OrganizationChart";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("a chart position exposes the exact scope and provenance of its direct grant", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        createElement(OrganizationChart, {
          version: 5,
          chart: {
            positions: [
              { id: "lead", title: "Product lead", actor: "Taylor", kind: "human", areas: ["Product"] },
              { id: "delegate", title: "Product delegate", actor: "Casey", kind: "human", areas: ["Reply speed"], metrics: ["First text p95"] },
            ],
            links: [{ from: "delegate", to: "lead", areas: ["Reply speed"], actions: ["approve"], exclusions: ["Pricing"] }],
            rules: [],
            authorizedHumans: {},
          },
        }),
      ),
    );
    expect(host.querySelector('[aria-label="Product delegate"]')?.textContent).toBe("Product delegateCasey");
    act(() => host.querySelector<HTMLElement>('[aria-label="Product delegate"]')?.click());
    expect(host.textContent).toContain("Acts for Product lead");
    expect(host.textContent).toContain("Source · Direct chart grant");
    expect(host.textContent).toContain("Areas · Reply speed");
    expect(host.textContent).toContain("Actions · approve");
    expect(host.textContent).toContain("Excludes · Pricing");
    expect(host.textContent).toContain("Expires · No expiry set");
    expect(host.textContent).toContain("Chart version · 5");
    expect(host.textContent).toContain("First text p95 · Reading unavailable");
  } finally {
    act(() => root.unmount());
  }
});

test("transfer choices distinguish two seats with the same title and occupant", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const press = (label: string) => {
    const button = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    expect(button).not.toBeNull();
    act(() => button?.click());
  };
  const move = jest.fn();
  try {
    act(() => root.render(createElement(OrganizationChart, {
      chart: {
        positions: [
          { id: "product", title: "Product", actor: "Taylor", kind: "human", areas: ["Reply speed"] },
          { id: "growth", title: "Growth", actor: "Riley", kind: "human", areas: [] },
          { id: "product-assistant", parent: "product", title: "Assistant", actor: "Casey", kind: "human", areas: [] },
          { id: "growth-assistant", parent: "growth", title: "Assistant", actor: "Casey", kind: "human", areas: [] },
        ],
        links: [],
        rules: [],
        authorizedHumans: {},
      },
      version: 5,
      transferArea: move,
    })));
    press("Responsibilities");
    press("Reply speed");
    press("Assistant. Casey · Reports to Growth · growth-assistant");
    expect(host.textContent).toContain("Proposed escalation · Assistant → Growth");
    const confirm = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]'))
      .find((control) => control.textContent === "Confirm transfer");
    expect(confirm).toBeDefined();
    act(() => confirm?.click());
    expect(move).toHaveBeenCalledWith("Reply speed", "growth-assistant");
  } finally {
    act(() => root.unmount());
  }
});
