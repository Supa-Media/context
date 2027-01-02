/**
 * @jest-environment jsdom
 *
 * The Organization chart as somebody uses it: what each card says, what a press opens, what a drag changes, and what a
 * reader who can't edit is never offered.
 *
 * SABOTAGE: light a card `canDrop` says no to, or drop the Escape key's handler, and the carrying tests fail. Let a
 * press on a card ask for it to be shown, and the test of the still chart fails. Slide the cards for any new plan, and
 * the test of news that arrives fails. Draw projects as they come, and the test that they move no card fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ORG_HOME, type OrgAddress } from "../../../../../packages/organization/screens/app/orgAddress";
import { ChartCanvas } from "../../../../../packages/organization/screens/app/chart/ChartCanvas.web";
import { forgetOrgDrafts } from "../../../../../packages/organization/screens/app/draft";
import { OrgUiContext, useOrgUi, type OrgUi } from "../../../../../packages/organization/screens/app/orgUi";
import type { OrgProjects } from "../../../../../packages/organization/screens/app/orgProjects";
import { areaIn, seatIn } from "../../../../../packages/organization/screens/app/model";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, COMPANY_PROJECTS, companyReading } from "../../../features/e2e/organization/orgAppCompany";

let mockReduced = true;
jest.mock("../../../features/design/components/Reveal", () => ({
  ...(jest.requireActual("../../../features/design/components/Reveal") as object),
  useSharedReducedMotion: () => mockReduced,
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let ui: OrgUi;
/** Every card asks for its numbers when it is drawn, so this counts how much is. */
const reading = jest.fn(companyReading);

let setModel: (model: typeof COMPANY) => void;
let setProjects: (projects: OrgProjects) => void;

function Chart({ canEdit, compact }: { canEdit: boolean; compact: boolean }) {
  const [address, go] = useState<OrgAddress>(ORG_HOME);
  const [model, set] = useState(COMPANY);
  setModel = set;
  const [projects, setMine] = useState<OrgProjects>(COMPANY_PROJECTS);
  setProjects = setMine;
  ui = useOrgUi({
    model, live: COMPANY_LIVE, holders: COMPANY_HOLDERS, projects, reading, metricNames: [], workspace: { id: "ws", name: "Lumio" }, me: null,
    address, go, canEdit, compact, now: COMPANY_NOW,
  });
  return createElement(OrgUiContext.Provider, { value: ui }, createElement(ChartCanvas));
}
const draw = (canEdit = true, compact = false) => act(async () => root.render(createElement(Chart, { canEdit, compact })));
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const label = (id: string) => at(id)?.getAttribute("aria-label");
const point = (target: EventTarget, type: string, x = 0, y = 0) => act(() => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: type === "contextmenu" ? 2 : 0 })));
/** Picks up one thing and holds it over another. */
function carry(from: string, over: string) {
  document.elementFromPoint = () => at(over);
  point(at(from)!, "pointerdown", 10, 10);
  point(window, "pointermove", 40, 40);
  point(window, "pointermove", 60, 60);
}

beforeEach(() => {
  forgetOrgDrafts();
  for (const [key, size] of [["clientWidth", 1120], ["clientHeight", 844]] as const) Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => size });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

test("cards and pills say in words everything they draw", async () => {
  await draw();
  expect(label("org-seat-pos-18")).toBe("Product & Growth, @grace");
  expect(label("org-area-areas/growth")).toBe("Growth, off target. New people a week, 8, target at least 10");
  expect(label("org-area-areas/operations")).toBe("Operations, no metric yet");
  expect(label("org-rest-pos-1")).toBe("1 other without an area: Executive assistant to @ada");
  expect(at("org-loose")?.textContent).toContain("Support");
  act(() => ui.toggleShow("waiting"));
  expect(label("org-seat-pos-3")).toBe("CTO, Pipeline, 33 waiting, oldest 33 hours, more than usual");
  expect(label("org-seat-pos-8")).toBe("Evaluations lead, Pipeline, Counted with CTO, more than usual");
  expect(label("org-seat-pos-1")).toBe("Company lead, @ada, Nothing waiting");
});

test("a card says how many projects its holder has, once for all their positions, and names the most urgent", async () => {
  await draw();
  act(() => ui.toggleShow("projects"));
  expect(label("org-seat-pos-3")).toBe("CTO, Pipeline, 2 projects, 2 started");
  expect(label("org-seat-pos-8")).toBe("Evaluations lead, Pipeline, Projects are on CTO");
  expect(label("org-seat-pos-1")).toBe("Company lead, @ada, No projects");
  expect(at("org-card-pos-3")!.textContent).not.toContain("Limits on long jobs");
  act(() => ui.toggleShow("titles"));
  expect(at("org-card-pos-3")!.textContent).toContain("Move the store to one serviceP0");
  expect(at("org-card-pos-8")!.textContent).not.toContain("Limits on long jobs");
  // Eight projects: five by name, and the rest counted.
  const longest = [...host.querySelectorAll<HTMLElement>('[data-testid^="org-card-"]')].find((card) => card.textContent!.includes("Shorter replies"))!;
  expect(longest.textContent).toContain("3 more");
  expect(longest.textContent).not.toContain("Fewer questions");
  // Any line of a card opens the card.
  act(() => [...longest.querySelectorAll<HTMLElement>("div")].filter((each) => each.textContent === "3 more").at(-1)!.click());
  expect(ui.open).toEqual({ kind: "seat", id: longest.dataset.seat });
  act(() => setProjects({ kind: "failed" }));
  act(() => ui.toggleShow("titles"));
  expect(label("org-seat-pos-1")).toBe("Company lead, @ada, Projects couldn’t be read");
});

test("projects that arrive while their names are read move no card", async () => {
  await draw();
  act(() => ui.toggleShow("projects"));
  act(() => ui.toggleShow("titles"));
  const where = () => [...host.querySelectorAll<HTMLElement>("[data-node]")].map((card) => `${card.dataset.node} ${card.style.left} ${card.style.top} ${card.style.height}`);
  const was = where();
  if (COMPANY_PROJECTS.kind !== "ready") throw new Error("the fixture has projects");
  const { of } = COMPANY_PROJECTS;
  const [holder, mine] = [...of][0]!;
  act(() => setProjects({ kind: "ready", of: new Map([...of, [holder, mine.slice(1)]]) }));
  expect(where()).toEqual(was);
  expect(at("org-card-pos-3")!.textContent).toContain(mine[0]!.name);
  // As tall as before, it is drawn at once.
  act(() => setProjects({ kind: "ready", of: new Map([...of, [holder, mine.map((each) => ({ ...each, name: `New ${each.name}` }))]]) }));
  expect(at("org-card-pos-3")!.textContent).toContain(`New ${mine[0]!.name}`);
  expect(where()).toEqual(was);
});

test("a press on a card leaves the chart still; the same card asked for from the list comes out from behind the panel", async () => {
  jest.useFakeTimers();
  try {
    await draw();
    const where = () => at("org-world")!.style.transform;
    const was = where();
    // The panel now covers the right of the chart, where this card is.
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 600 });
    point(at("org-seat-pos-11")!, "pointerdown", 10, 10);
    act(() => at("org-seat-pos-11")!.click());
    expect(ui.open).toEqual({ kind: "seat", id: "pos-11" });
    act(() => void jest.advanceTimersByTime(2000));
    expect(where()).toBe(was);
    act(() => ui.openPanel({ kind: "seat", id: "pos-11" }));
    act(() => void jest.advanceTimersByTime(2000));
    expect(where()).not.toBe(was);
  } finally {
    jest.useRealTimers();
  }
});

test("the second of two presses is kept from the panel that opened under it, and the keyboard comes back to the card", async () => {
  await draw();
  const under = document.createElement("button");
  const took = jest.fn();
  under.addEventListener("click", took);
  document.body.append(under);
  const press = (target: EventTarget, x: number) => ["pointerdown", "mousedown", "pointerup", "mouseup", "click"].forEach((type) => point(target, type, x, 10));
  press(at("org-seat-pos-11")!, 700);
  press(under, 700);
  expect(took).not.toHaveBeenCalled();
  expect((at("org-card-name") as HTMLInputElement).value).toBe("CFO");
  act(() => void at("org-card-name")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await act(async () => void (await new Promise((done) => setTimeout(done, 5))));
  expect(document.activeElement).toBe(at("org-seat-pos-11"));
  // Somewhere else is a press of its own.
  press(at("org-seat-pos-11")!, 700);
  press(under, 760);
  expect(took).toHaveBeenCalledTimes(1);
  under.remove();
});

test("a press draws the card it is on again, and not the others", async () => {
  await draw();
  // Every card and the list have asked by now.
  expect(reading.mock.calls.length).toBeGreaterThan(12);
  reading.mockClear();
  act(() => at("org-seat-pos-3")!.click());
  act(() => at("org-seat-pos-18")!.click());
  // CTO runs one area and Product & Growth two: CTO is drawn as it opens and as it shuts.
  expect(reading.mock.calls.length).toBeLessThanOrEqual(8);
  expect(new Set(reading.mock.calls.map(([metric]) => metric.id.split("#")[0]))).toEqual(new Set(["areas/architecture", "areas/growth", "areas/product"]));
});

test("news slides nothing: only what the reader does here does", async () => {
  const slides = jest.fn();
  mockReduced = false;
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: slides });
  try {
    await draw();
    slides.mockClear();
    // Somebody else moved a position away.
    act(() => setModel({ ...COMPANY, seats: COMPANY.seats.filter((seat) => seat.id !== "pos-19") }));
    expect(at("org-seat-pos-19")).toBeNull();
    expect(slides).not.toHaveBeenCalled();
    act(() => ui.toggleFold("pos-3"));
    expect(slides).toHaveBeenCalled();
  } finally {
    mockReduced = true;
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
  }
});

test("folding a team keeps its card where it was pressed", async () => {
  await draw();
  const onScreen = () => {
    const [x, y, k] = at("org-world")!.style.transform.match(/-?[\d.]+/g)!.map(Number) as [number, number, number];
    const card = at("org-world")!.querySelector<HTMLElement>('[data-node="seat:pos-3"]')!;
    return [x + parseFloat(card.style.left) * k, y + parseFloat(card.style.top) * k].map(Math.round);
  };
  const was = onScreen();
  point(at("org-fold-pos-3")!, "pointerdown", 10, 10);
  act(() => at("org-fold-pos-3")!.click());
  expect(at("org-seat-pos-5")).toBeNull();
  expect(onScreen()).toEqual(was);
});

test("a press opens a position, an area or a supporting metric; two rename it on its card", async () => {
  await draw();
  act(() => at("org-seat-pos-3")!.click());
  expect(ui.open).toEqual({ kind: "seat", id: "pos-3" });
  act(() => at("org-area-areas/devops")!.click());
  expect(ui.open).toEqual({ kind: "area", id: "areas/devops" });
  act(() => ui.toggleShow("every"));
  act(() => at("org-metric-areas/devops#Failed deploys")!.click());
  expect(ui.open).toEqual({ kind: "metric", id: "areas/devops#Failed deploys" });
  const twice = () => {
    act(() => at("org-seat-pos-3")!.click());
    point(at("org-seat-pos-3")!, "dblclick");
  };
  const write = (title: string) => act(() => {
    const field = at("org-card-name") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, title);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const press = (key: string) => act(() => void at("org-card-name")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  twice();
  expect((at("org-card-name") as HTMLInputElement).value).toBe("CTO");
  expect(document.activeElement).toBe(at("org-card-name"));
  write("Head of engineering");
  press("Enter");
  expect(seatIn(ui.model, "pos-3")?.title).toBe("Head of engineering");
  expect(at("org-card-name")).toBeNull();
  expect(ui.edits).toHaveLength(1);
  // Escape, and an empty name, leave it as it was.
  twice();
  write("Something else");
  press("Escape");
  twice();
  write("  ");
  act(() => at("org-card-name")!.blur());
  expect(at("org-card-name")).toBeNull();
  expect(seatIn(ui.model, "pos-3")?.title).toBe("Head of engineering");
  expect(ui.edits).toHaveLength(1);
});

test("a card carried onto another reports to it, and Escape puts it back", async () => {
  await draw();
  const plain = at("org-card-pos-11")!.className;
  carry("org-seat-pos-13", "org-card-pos-11");
  expect(at("org-card-pos-11")!.className).not.toBe(plain);
  point(window, "pointerup");
  expect(seatIn(ui.model, "pos-13")?.parent).toBe("pos-11");
  expect(ui.toasts[0]?.message).toBe("Growth lead now reports to CFO.");
  act(() => ui.undo());

  carry("org-seat-pos-13", "org-card-pos-11");
  act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  point(window, "pointerup");
  // Its own team can't lead it, and doesn't light up.
  const own = at("org-card-pos-7")!.className;
  carry("org-seat-pos-13", "org-card-pos-7");
  expect(at("org-card-pos-7")!.className).toBe(own);
  point(window, "pointerup");
  expect(ui.edits).toHaveLength(0);
  expect(document.querySelectorAll('body > [aria-hidden="true"]')).toHaveLength(0);
});

test("an area nobody runs is given to whoever it is dropped on", async () => {
  await draw();
  carry("org-area-areas/support", "org-card-pos-8");
  point(window, "pointerup");
  expect(areaIn(ui.model, "areas/support")?.seat).toBe("pos-8");
  expect(at("org-loose")).toBeNull();
});

test("a reader is offered no menu and can carry nothing", async () => {
  await draw(false);
  expect(at("org-more-pos-3")).toBeNull();
  point(at("org-card-pos-3")!, "contextmenu", 5, 5);
  expect(ui.menu).toBeNull();
  carry("org-seat-pos-13", "org-card-pos-11");
  expect(document.querySelectorAll('body > [aria-hidden="true"]')).toHaveLength(0);
  point(window, "pointerup");
  expect(ui.edits).toHaveLength(0);

  await draw(true);
  point(at("org-area-areas/growth")!, "contextmenu", 5, 6);
  expect(ui.menu).toEqual({ subject: { kind: "area", id: "areas/growth" }, anchor: { x: 5, y: 6 } });
});

test("on a phone it is the same chart, with no small button under a thumb and no renaming on the card", async () => {
  await draw(true, true);
  expect(at("org-world")).not.toBeNull();
  expect(at("org-loose")?.textContent).toContain("Support");
  expect(at("org-key")?.textContent).toContain("On target");
  expect(host.querySelector('[data-testid^="org-more-"]')).toBeNull();
  act(() => at("org-seat-pos-3")!.click());
  expect(ui.open).toEqual({ kind: "seat", id: "pos-3" });
  point(at("org-seat-pos-3")!, "dblclick");
  expect(ui.naming).toBeNull();
  act(() => at("org-fold-pos-3")!.click());
  expect(at("org-seat-pos-6")).toBeNull();
});

test("two presses offer no field to somebody who can only read", async () => {
  await draw(false);
  act(() => at("org-seat-pos-3")!.click());
  point(at("org-seat-pos-3")!, "dblclick");
  expect(at("org-card-name")).toBeNull();
});
