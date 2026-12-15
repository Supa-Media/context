/** @jest-environment jsdom */

import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import {
  PositionEditor,
  proposePosition,
} from "../features/console/settings/organization/PositionEditor";
import type { Chart } from "../features/console/settings/organization/projectAuthority";

const chart: Chart = {
  positions: [
    {
      id: "lead",
      actor: "human-id",
      kind: "human",
      parent: null,
      areas: ["areas"],
      metrics: ["Active users"],
    },
    {
      id: "bot",
      actor: "bot-id",
      kind: "bot",
      parent: "lead",
      areas: ["areas/replies"],
    },
  ],
  links: [],
  rules: [],
  authorizedHumans: { areas: ["lead"] },
};
const draft = {
  id: "lead",
  title: "Product lead",
  actor: "human-id",
  parent: null,
  kind: "human",
  areas: "areas",
  metrics: "Active users",
} as const;

test("adds, replaces and vacates positions while keeping stable chart references", () => {
  const added = proposePosition(chart, null, {
    ...draft,
    id: "new",
    parent: "lead",
    areas: "areas/other",
    metrics: "Target 20\nReply rate",
  });
  expect(added).toMatchObject({
    chart: {
      positions: [
        chart.positions[0],
        chart.positions[1],
        { id: "new", metrics: ["Target 20", "Reply rate"] },
      ],
    },
  });
  const replaced = proposePosition(chart, "lead", {
    ...draft,
    title: "New lead",
    actor: "next-id",
  });
  expect(replaced).toMatchObject({
    chart: {
      authorizedHumans: chart.authorizedHumans,
      positions: [{ id: "lead", actor: "next-id" }, chart.positions[1]],
    },
  });
  const vacated = proposePosition({ ...chart, authorizedHumans: {} }, "lead", {
    ...draft,
    actor: "",
  });
  expect(vacated).toMatchObject({
    chart: { positions: [{ actor: null }, chart.positions[1]] },
  });
});

test("rejects duplicate IDs, area claims and reporting cycles", () => {
  expect(proposePosition(chart, null, draft)).toMatchObject({
    error: expect.stringMatching(/already exists/),
  });
  expect(
    proposePosition(chart, "lead", { ...draft, areas: "areas\nareas/replies" }),
  ).toMatchObject({ error: expect.stringMatching(/belongs to/) });
  expect(
    proposePosition(chart, "lead", { ...draft, areas: "areas\nareas" }),
  ).toMatchObject({ error: expect.stringMatching(/once/) });
  expect(
    proposePosition(chart, "lead", { ...draft, parent: "bot" }),
  ).toMatchObject({ error: expect.stringMatching(/cycle/) });
});

test("rejects removing an area required by a reviewer", () => {
  expect(proposePosition(chart, "lead", { ...draft, areas: "" })).toMatchObject(
    { error: expect.stringMatching(/reviewers/) },
  );
});

test("blocks a vacancy that would remove the only eligible human from a gated area", () => {
  const gated = {
    ...chart,
    rules: [
      { project: "north", step: "plan", area: "areas", decision: "signoff" },
    ],
  };
  expect(proposePosition(gated, "lead", { ...draft, actor: "" })).toMatchObject(
    { error: expect.stringMatching(/occupied human reviewer/) },
  );
});

test("vacancy is previewed before submitting the proposed chart", () => {
  (
    globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  const save = jest.fn();
  const press = (label: string) => {
    const control = Array.from(
      host.querySelectorAll<HTMLElement>('[role="button"],[role="radio"]'),
    ).find(
      (item) =>
        item.textContent === label || item.getAttribute("aria-label") === label,
    );
    if (!control) throw new Error(`Missing control: ${label}`);
    act(() => control.click());
  };
  act(() =>
    root.render(
      createElement(PositionEditor, { chart, busy: false, onSave: save }),
    ),
  );
  press("lead. human-id · No reporting parent · lead");
  press("Vacate position");
  press("Preview position");
  expect(host.textContent).toContain("Occupant · Vacant");
  expect(save).not.toHaveBeenCalled();
  press("Save position");
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      positions: [
        expect.objectContaining({ id: "lead", actor: null }),
        chart.positions[1],
      ],
    }),
  );
  act(() => root.unmount());
});

test("reporting parent choices distinguish repeated position titles", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const withAssistants = {
    ...chart,
    positions: [
      ...chart.positions,
      {
        id: "assistant-taylor",
        title: "Executive assistant",
        actor: "Taylor",
        kind: "human",
        areas: [],
      },
      {
        id: "assistant-casey",
        title: "Executive assistant",
        actor: "Casey",
        kind: "human",
        areas: [],
      },
    ],
  };
  const press = (selector: string) => {
    const control = host.querySelector<HTMLElement>(selector);
    if (!control) throw new Error(`Missing control: ${selector}`);
    act(() => control.click());
  };
  act(() =>
    root.render(
      createElement(PositionEditor, {
        chart: withAssistants,
        busy: false,
        onSave: jest.fn(),
      }),
    ),
  );
  press('[aria-label="bot. bot-id · Reports to lead · bot"]');
  const button = Array.from(
    host.querySelectorAll<HTMLElement>('[role="button"]'),
  ).find((control) => control.textContent === "Choose reporting parent");
  expect(button).toBeDefined();
  act(() => button?.click());
  const picker = '[role="radiogroup"][aria-label="Reporting parent"]';
  expect(
    host.querySelector(
      `${picker} [aria-label="Executive assistant. Taylor · No reporting parent · assistant-taylor"]`,
    ),
  ).not.toBeNull();
  press(
    `${picker} [aria-label="Executive assistant. Casey · No reporting parent · assistant-casey"]`,
  );
  expect(host.querySelector(picker)).toBeNull();
  expect(host.textContent).toContain(
    "Reporting parent · Executive assistant · assistant-casey",
  );
  act(() => root.unmount());
});
