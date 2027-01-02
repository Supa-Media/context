/** @jest-environment jsdom */

import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { OrgPersonPanel } from "../../../../../packages/organization/screens/page/OrgPersonPanel";
import { OrgSidePanelView } from "../../../../../packages/organization/screens/page/OrgSidePanel";
import { usePanelOpener } from "../../../../../packages/organization/screens/page/usePanelOpener";
import type { KnownHolder } from "../../../../../packages/organization/screens/page/orgPanelFacts";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const seat = (id: string, title: string, open: number, overdue: number, waiting: number) => ({
  id,
  title,
  parent: null,
  areas: [],
  holder: { kind: "human", handle: "@ada" },
  obligations: { open, overdue, working: 1, waiting },
});
const known = {
  id: "@ada",
  name: "Ada",
  kind: "human",
  seats: [seat("pos-1", "Company lead", 4, 2, 3), seat("pos-2", "Acting treasurer", 1, 0, 0)],
  open: 5,
  overdue: 2,
  waiting: 3,
  closed7d: null,
  assistants: [{ id: "@hermes", name: "Hermes" }, { id: "@quill", name: "Quill" }],
} as unknown as KnownHolder;

let root: Root | null = null;
let host: HTMLElement;
const onPick = jest.fn();
const draw = () => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const memberOf = (id: string) => (id === "@hermes" ? ({ id, name: "Hermes", status: "idle" } as never) : null);
  const seats = (lead: ReactNode, tail: ReactNode) => createElement("div", null, lead, tail);
  act(() => root?.render(createElement(OrgPersonPanel, { known, head: null, memberOf, onPick, seats })));
};
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(() => find(id)?.click());

afterEach(() => {
  act(() => root?.unmount());
  host.remove();
  onPick.mockClear();
});

test("an assistant is one button that opens it, with no second button inside", () => {
  draw();
  const row = find("org-panel-assistant-@hermes");
  expect(row?.getAttribute("role")).toBe("button");
  expect(row?.getAttribute("aria-label")).toBe("Hermes, Holds assistant powers for them");
  expect(row?.querySelectorAll('[role="button"], [role="link"], button, a')).toHaveLength(0);
  press("org-panel-assistant-@hermes");
  expect(onPick.mock.calls).toEqual([[{ kind: "actor", id: "@hermes" }]]);
});

test("what a person waits on and owes are lines, not buttons", () => {
  draw();
  expect(host.textContent).toContain("Company lead");
  expect(host.textContent).toContain("3 waiting");
  expect(host.textContent).not.toContain("Acting treasurer");
  press("org-person-tab-owes");
  const owes = find("org-person-owes");
  expect(owes?.textContent).toContain("4 open · 1 working · 3 waiting");
  expect(owes?.textContent).toContain("2 overdue");
  expect(owes?.textContent).toContain("Acting treasurer");
  expect(owes?.querySelectorAll('[role="button"]')).toHaveLength(0);
});

test("a bot's row says its state aloud, and one with no figure is still named", () => {
  draw();
  press("org-person-tab-bots");
  expect(find("org-panel-bot-@hermes")?.getAttribute("aria-label")).toBe("Hermes, Idle, answers its mail");
  expect(find("org-panel-bot-@quill")?.getAttribute("aria-label")).toBe("Quill, Assistant");
  press("org-panel-bot-@quill");
  expect(onPick.mock.calls).toEqual([[{ kind: "actor", id: "@quill" }]]);
});

test("a panel picked from inside another one holds the keyboard; one opened from the page leaves it be", () => {
  const io = { data: null, card: null, error: "", busy: false, owner: false, reload: async () => {}, moveSeat: async () => {}, setPower: async () => {}, setCardFields: async () => {} };
  const panel = (takeFocus: boolean) => {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    act(() => root?.render(createElement(OrgSidePanelView, { selection: { kind: "actor", id: "@ada" }, snapshot: null, people: new Map(), onPick, onClose: () => {}, takeFocus, io })));
  };
  panel(false);
  expect(document.activeElement).toBe(document.body);
  act(() => root?.unmount());
  host.remove();
  panel(true);
  expect(document.activeElement).toBe(find("org-side-panel"));
});

test("Escape closes the panel, and leaves a key something nearer has answered", () => {
  const io = { data: null, card: null, error: "", busy: false, owner: false, reload: async () => {}, moveSeat: async () => {}, setPower: async () => {}, setCardFields: async () => {} };
  const onClose = jest.fn();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root?.render(createElement(OrgSidePanelView, { selection: { kind: "actor", id: "@ada" }, snapshot: null, people: new Map(), onPick, onClose, io })));
  const escape = () => new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  const answered = escape();
  answered.preventDefault();
  act(() => void document.body.dispatchEvent(answered));
  expect(onClose).not.toHaveBeenCalled();
  act(() => void document.body.dispatchEvent(escape()));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("closing gives the keyboard back to what opened the panel", () => {
  (globalThis as { CSS?: unknown }).CSS ??= { escape: (value: string) => value };
  let remember = () => {};
  function Page({ open }: { open: boolean }) {
    remember = usePanelOpener(open);
    return createElement("button", { "data-testid": "opener" }, "Ada");
  }
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const draw = (open: boolean) => act(() => root?.render(createElement(Page, { open })));
  draw(false);
  find("opener")?.focus();
  remember();
  draw(true);
  (document.activeElement as HTMLElement).blur();
  draw(false);
  expect(document.activeElement).toBe(find("opener"));
});

test("with nothing to go back to, closing leaves the keyboard on the office floor, not lost", () => {
  function Page({ open }: { open: boolean }) {
    usePanelOpener(open);
    return createElement("div", { "data-testid": "office-floor" });
  }
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root?.render(createElement(Page, { open: true })));
  act(() => root?.render(createElement(Page, { open: false })));
  expect(document.activeElement).toBe(find("office-floor"));
});

test("switching tabs keeps the keyboard on the picked tab", () => {
  draw();
  for (const tab of ["owes", "bots", "overview"]) {
    find(`org-person-tab-${tab}`)?.focus();
    press(`org-person-tab-${tab}`);
    expect(document.activeElement).toBe(find(`org-person-tab-${tab}`));
  }
});
